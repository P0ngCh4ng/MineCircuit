// Industrial Foregoing の計算プラグイン（docs/industrial-foregoing.md）。機械の速さとできる物、電気が足りるか、レーザードリルの掘る物を出す。

import { transformDirection, type BlockTransform } from '../../domain/blockTransform'
import type { BlockState } from '../../domain/blockState'
import type { Blueprint } from '../../domain/blueprint'
import type { NbtCompound, RawNbt } from '../../domain/nbt'
import type { Vec3 } from '../../domain/vec3'
import type { BlockEntityTransform } from '../../edit/regionTransform'
import { AssumptionLog } from '../assumptionLog'
import type { CalcContext, CalcIssue, CalcPlugin, CalcProbe, CalcResult, CalcSummaryItem } from '../calcPlugin'
import { nbtCompound } from '../nbtValues'
import { resolved, type Provenance } from '../provenance'
import { IF_NAMESPACE, ifBlock } from './ifBlocks'
import type { IfDevice } from './ifDevices'
import { worksPerTick, type IfBase } from './ifLaser'
import { linksOf, PUSH_LIMIT, type IfLink } from './ifLinks'
import type { Amount, Idle } from './ifPlans'
import { evaluateIf, key, type IfEvaluation, type IfNetwork, type Supply } from './ifPower'
import { directionOf, facingOf, SIDES, type Side } from './ifStores'
import { loadIfValues } from './ifValues'

export const IF_PLUGIN_ID = 'industrialforegoing-machines'
export const IF_ITEM_PORT = 'industrialforegoing-items'

export function industrialForegoingPlugin(): CalcPlugin {
  return {
    id: IF_PLUGIN_ID,
    label: 'Industrial Foregoing の機械',
    portKinds: [
      {
        kind: IF_ITEM_PORT,
        label: '溶解室で作る物（Industrial Foregoing）',
        params: [],
        itemParams: [{ key: 'result', label: '作る物' }],
        description: '溶解室に、この物の材料が来続けるとみなして計算します。設計図に入っている物は使いません。',
      },
    ],
    supports: (bp) => bp.namespaces.has(IF_NAMESPACE) && hasBlock(bp),
    run: runIndustrialForegoing,
    transformBlockEntity: transformIfBlockEntity,
  }
}

function hasBlock(bp: Blueprint): boolean {
  let found = false
  bp.forEachBlock((_pos, state) => (found ||= ifBlock(state) !== null))
  return found
}

export async function runIndustrialForegoing(bp: Blueprint, ctx: CalcContext): Promise<CalcResult> {
  const log = new AssumptionLog()
  const values = await loadIfValues(ctx.pack)
  for (const note of values.notes) log.add(note)
  const book = (await ctx.pack?.recipeBook?.()) ?? null
  const made = new Map(ctx.ports.flatMap((p) => (p.kind === IF_ITEM_PORT && p.items?.result ? [[key(p.pos), p.items.result] as const] : [])))
  const e = evaluateIf({ bp, values, book, mode: ctx.mode ?? 'saved', log }, made)
  for (const d of e.devices) {
    if (d.plan?.idle === 'noBook') log.add('Modpack のレシピがないので、この機械が動くかは分からない', d.pos)
    if (book?.itemChanges?.foods && d.make > 0 && bp.get(d.pos)!.id.path === 'mycelial_culinary') log.add('KubeJS の起動のスクリプトが、食べ物の栄養の値を変えている。変えた値は分からないので、Minecraft 本体の値で発電の量を出した', d.pos)
    if (d.plan?.uncertain) log.add('材料に合うレシピが2つ以上あり、ゲームがどれを使うか分からない。1 つを選んだ', d.pos)
  }
  const links = new Map([...e.devices, ...e.bases].map((d) => [key(d.pos), linksOf(bp, d.pos, bp.get(d.pos)!)]))
  const networks = e.networks.filter((n) => n.devices.length > 1 || n.make > 0)
  const numbers = new Map(networks.flatMap((n, i) => n.devices.map((d) => [d, i] as const)))
  return {
    summary: summarize(e, networks, values.source),
    issues: [...e.devices.flatMap((d) => deviceIssues(d, e)), ...e.bases.flatMap(baseIssues), ...e.networks.flatMap((n) => powerIssues(n, e))],
    assumptions: log.list(),
    probes: [
      ...e.devices.map((d): CalcProbe => ({ pos: d.pos, values: [...deviceValues(d, e, values.source), ...linkValues(links.get(key(d.pos))!)], ...(numbers.has(d) ? { network: numbers.get(d)! } : {}) })),
      ...e.bases.map((b): CalcProbe => ({ pos: b.pos, values: [...baseValues(b, e, values.source), ...linkValues(links.get(key(b.pos))!)] })),
    ],
  }
}

const number = (v: number): string => v.toLocaleString('ja-JP', { maximumFractionDigits: 2 })
const rate = (v: number): string => `${number(v)} FE/t`
const seconds = (ticks: number): string => `${number(ticks / 20)} 秒`
const amount = (a: Amount): string => `${a.what} ${number(a.amount)} ${a.unit}`

function summarize({ devices }: IfEvaluation, networks: readonly IfNetwork[], source: Provenance): CalcSummaryItem[] {
  const sum = (f: (d: IfDevice) => number): string => rate(devices.reduce((s, d) => s + f(d), 0))
  return [
    { label: '発電（Industrial Foregoing）', value: resolved(sum((d) => d.make), source) },
    { label: '使用（Industrial Foregoing）', value: resolved(sum((d) => d.use), source) },
    { label: '使用（動くかを決められない機械が動いたとき）', value: resolved(sum((d) => d.unknownUse), source) },
    ...networks.map((n, i): CalcSummaryItem => ({
      label: `Industrial Foregoing の電気 ${i + 1}`,
      value: resolved(`発電 ${rate(n.make)} / 使用 ${rate(n.use)}${n.unknownUse > 0 ? `（ほかの機械が動くと、さらに ${rate(n.unknownUse)}）` : ''}`, source),
      pos: n.devices[0]!.pos,
      network: true,
    })),
  ]
}

const issue = (pos: Vec3, message: string, severity?: CalcIssue['severity']): CalcIssue => ({ pos, message, ...(severity ? { severity } : {}) })

/** 動かない理由と、どうすればよいか。noBook は仮定に出す */
const IDLE_TEXT: Readonly<Record<Exclude<Idle, 'noBook'>, string>> = {
  materials: '材料が足りないので、動きません。',
  noRecipe: '中の材料で動くレシピがありません。材料の種類と数を確かめてください。',
  full: 'できた物の入る所がないので、止まっています。出口から取り出してください。',
  seal: '始めるのに要る量の液体が入っていないので、動きません。液体を足すか、始める量の設定を下げてください。',
  water: '要る所に水源がないので、動きません。水源を置いてください。',
  target: '仕事をする相手のブロックがないので、動きません。向きと位置を確かめてください。',
}

function deviceIssues(d: IfDevice, { stuck, missing }: IfEvaluation): CalcIssue[] {
  if (d.paused) return [issue(d.pos, d.paused === 'once' ? '赤石の設定が「1 回」なので、信号が来るたびに 1 回だけ動きます。' : '赤石の設定で、このブロックは止まっています。', 'warning')]
  const lack = missing.get(key(d.pos))
  if (lack) return [issue(d.pos, `菌糸リアクターが動きません。同じ人が置いた、動いている菌糸の発電機が要ります。足りない種類：${lack.join('・')}`, 'warning')]
  if (d.kind === 'generator') {
    if (d.make === 0) return [issue(d.pos, '燃料がないので、電気を作りません。燃料を入れてください。', 'warning')]
    return stuck.has(key(d.pos)) ? [issue(d.pos, '隣に電気を受け取るブロックがないので、作った電気は満ちるまでたまるだけです。', 'warning')] : []
  }
  const why = d.plan?.idle
  return why && why !== 'noBook' ? [issue(d.pos, IDLE_TEXT[why], why === 'target' || why === 'water' ? undefined : 'warning')] : []
}

const BASE_TEXT: Readonly<Record<Exclude<NonNullable<IfBase['problem']>, 'noBook' | 'noDepth'>, string>> = {
  noDrill: 'この基部に届くレーザードリルがないので、何も掘れません。ドリルの後ろから 2 マス先に、基部を置いてください。',
  noLens: 'レンズがないので、液体が出ません。レンズを入れてください。',
  noRecipe: 'この高さと、中のレンズでは、何も出ません。高さとレンズを確かめてください。',
  full: '出口が満ちているので、出た物が消えます。出口から取り出してください。',
}
const baseIssues = ({ pos, problem }: IfBase): CalcIssue[] =>
  problem && problem !== 'noBook' && problem !== 'noDepth' ? [issue(pos, BASE_TEXT[problem], problem === 'noDrill' ? undefined : 'warning')] : []

/** 電気が足りないとき。毎 tick 使う機械は、進みが始めに戻るので、終わらない（IF-PROCESS-STOP） */
function powerIssues(net: IfNetwork, { supply, received }: IfEvaluation): CalcIssue[] {
  const withSupply = (s: Supply, type?: 'processing' | 'working'): IfDevice[] => net.devices.filter((d) => supply.get(d) === s && (!type || d.spec!.type === type))
  const need = (d: IfDevice): number => d.use + d.unknownUse
  const make = (list: readonly IfDevice[], message: string): CalcIssue[] =>
    list.length === 0 ? [] : [{ ...issue(list[0]!.pos, message, 'warning'), ...(list.length > 1 ? { positions: list.map((d) => d.pos) } : {}) }]
  const [none, stopped, slow, tight, battery] = [withSupply('noSource'), withSupply('short', 'processing'), withSupply('short', 'working'), withSupply('tight'), withSupply('battery')]
  const lack = battery.reduce((s, d) => s + need(d) - received.get(d)!, 0)
  return [
    ...make(none, `機械 ${none.length} 台に電気が来ません。発電機を隣に置くか、電線をつないでください。`),
    ...make(stopped, `電気が足りず、機械 ${stopped.length} 台は、進みが始めに戻るので、仕事が終わりません。発電機を増やしてください。`),
    ...make(slow, `電気が足りず、機械 ${slow.length} 台が遅くなります。発電機を増やしてください。`),
    ...make(tight, `機械 ${tight.length} 台は、電気の合計は足りますが、届かないことがあります。発電機を増やしてください。`),
    ...make(battery, `ためた電気が減り続け、約 ${number(Math.floor(net.stored / lack / 20))} 秒で足りなくなります。発電機を増やしてください。`),
  ]
}

const SUPPLY_TEXT: Readonly<Record<Supply, string>> = {
  enough: '足りる',
  outside: 'ほかの Mod のブロックから足りるだけ来るとみなした',
  tight: '合計は足りる（届かないことがある）',
  battery: 'ためた電気が減り続ける',
  short: '足りない',
  noSource: '出どころがない',
}

function deviceValues(d: IfDevice, { supply }: IfEvaluation, source: Provenance): CalcSummaryItem[] {
  const list: CalcSummaryItem[] = []
  const add = (label: string, value: string, from: Provenance = source, note?: string): void => void list.push({ label, value: resolved(value, from, note) })
  if (d.make > 0) add('発電', rate(d.make))
  if (d.use > 0) add('使用（平均）', rate(d.use))
  else if (d.unknownUse > 0) add('使用（仕事が続いたときの平均）', rate(d.unknownUse), source, d.spec!.needs ? `動くかは、${d.spec!.needs}で決まる` : undefined)
  if (d.holds !== undefined) add('要る電気', `${number(d.holds)} FE`, source, 'たまっていれば動く。動いても減らない')
  add('ためた電気', `${number(d.stored)} / ${number(d.capacity)} FE`, 'blueprint')
  const power = supply.get(d)
  if (power) add('電気', SUPPLY_TEXT[power])
  if (d.burning) {
    const { what, unit, each, ticks, lasts } = d.burning
    add('減る燃料', `${what} ${number(each)} ${unit} で ${seconds(ticks)}`)
    add('今の燃料でもつ時間', seconds(lasts))
  }
  const plan = d.plan
  if (plan) {
    // 水を集める機械と液体抽出機は、電気がないと、遅く、少なくなる（IF-UNPOWERED）
    const weak = power === 'noSource' ? plan.unpowered : undefined
    const cycle = weak ? d.slowCycle! : d.cycle!
    const makes = weak?.makes ?? plan.makes
    add('1 回の時間', seconds(cycle))
    if (d.operations! > 1) add('1 回に行う数', `${d.operations!} 回`)
    if (plan.uses.length > 0) add('1 回に使う物', plan.uses.map(amount).join('、'))
    if (makes.length > 0) {
      add('1 回にできる物', makes.map(amount).join('、'))
      const many = (20 * d.operations!) / cycle
      if (plan.runs > 0 && !(power === 'short' && d.spec!.type === 'processing')) add('1 秒にできる物', makes.map((a) => amount({ ...a, amount: a.amount * many })).join('、'), source, '電気が足りるとき')
    }
    if (plan.runs > 0 && plan.runs < Infinity) add('今の中身で続く回数', `${number(Math.floor(plan.runs))} 回`, 'blueprint')
  }
  if (d.area) {
    const { from, to } = d.area
    add('仕事をする範囲', `${to[0] - from[0] + 1}×${to[1] - from[1] + 1}×${to[2] - from[2] + 1}（x ${from[0]}〜${to[0]}、y ${from[1]}〜${to[1]}、z ${from[2]}〜${to[2]}）`, source, 'この設計図の中の座標')
  }
  return list
}

/** 基部（IF-LASER-RATE） */
function baseValues(b: IfBase, { devices }: IfEvaluation, source: Provenance): CalcSummaryItem[] {
  const list: CalcSummaryItem[] = [{ label: '届くドリル', value: resolved(`${b.drills.length} 台`, 'blueprint') }]
  const works = worksPerTick(devices.filter((d) => b.drills.some((p) => p === d.pos)))
  if (works > 0) list.push({ label: '1 回の時間', value: resolved(seconds(b.works / works), source, 'ドリルに電気が足りるとき') })
  if (b.finds) {
    const text = b.amount === undefined ? b.finds.slice(0, MOST).map((f) => `${f.what} ${number(f.share * 100)}%`).join('、') : `${b.finds[0]!.what} ${number(b.amount)} mB`
    list.push({ label: b.amount === undefined ? '1 回に出る物の確率' : '1 回に出る液体', value: resolved(text, source, b.entity ? `まわりに ${b.entity} が要る` : undefined) })
  }
  return list
}
/** 画面に出す、掘る物の数 */
const MOST = 5

const linkValues = (links: readonly IfLink[]): CalcSummaryItem[] =>
  links.map(({ store, mode, unit, to }) => ({
    label: `${mode === 'PUSH' ? '押し出す先' : '引き込む元'}（${store}）`,
    value: resolved(to ?? 'ブロックがない', 'blueprint', `1 秒に ${PUSH_LIMIT[unit]} ${unit} まで`),
  }))

/** 向きのないブロックと、上か下を向くブロックは、方角で設定が決まる */
const fixed = (state: BlockState): boolean => !('facing' in state.properties || 'subfacing' in state.properties)

/** 回転・反転で、面の設定を移す（IF-NBT-TURN）。設定は向きから見た側で書いてあるので、向きのあるブロックの回転では変わらない */
export function transformIfBlockEntity(state: BlockState, nbt: RawNbt, t: BlockTransform): BlockEntityTransform | null {
  if (state.id.namespace !== IF_NAMESPACE) return null
  const facing = facingOf(state)
  const turned = fixed(state) ? facing : transformDirection(t, facing)
  if (facing === 'up' || facing === 'down') return { nbt, unresolved: false }
  const moved = new Map<string, Side>()
  for (const side of SIDES) {
    const to = transformDirection(t, directionOf(facing, side))
    moved.set(side, SIDES.find((s) => directionOf(turned, s) === to)!)
  }
  const turn = (own: NbtCompound): NbtCompound => {
    const value = new Map(own.value)
    const inner = nbtCompound(own, 'Inventory')
    if (inner) value.set('Inventory', turn(inner))
    const modes = nbtCompound(own, 'FacingModes')
    if (modes) value.set('FacingModes', { type: 'compound', value: new Map([...modes.value].map(([k, v]) => [moved.get(k) ?? k, v])) })
    return { type: 'compound', value }
  }
  return { nbt: { type: 'compound', value: new Map([...nbt.value].map(([k, v]) => [k, v.type === 'compound' ? turn(v) : v])) }, unresolved: false }
}
