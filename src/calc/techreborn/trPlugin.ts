// TechReborn の電気と機械の計算プラグイン（docs/techreborn.md）。電気が足りるかと、機械が動くか、1 回にかかる時間を出す。

import { transformDirection, type BlockTransform } from '../../domain/blockTransform'
import type { BlockState } from '../../domain/blockState'
import type { Blueprint } from '../../domain/blueprint'
import { DIRECTIONS, directionVector } from '../../domain/direction'
import type { NbtTag, RawNbt } from '../../domain/nbt'
import { addVec3, type Vec3 } from '../../domain/vec3'
import type { BlockEntityTransform } from '../../edit/regionTransform'
import { AssumptionLog } from '../assumptionLog'
import type { CalcContext, CalcIssue, CalcPlugin, CalcProbe, CalcResult, CalcSummaryItem } from '../calcPlugin'
import { resolved, type Provenance } from '../provenance'
import { isPowerBlock, MACHINES, TR_NAMESPACE } from './trBlocks'
import type { TrDevice } from './trDevices'
import { cycleTicks, type Stack } from './trMachines'
import { evaluateTr, forEachBlock, type Supply, type TrEvaluation, type TrNetwork } from './trPower'
import { loadTrValues, type TrValues } from './trValues'

export const TR_PLUGIN_ID = 'techreborn-power'
export const MACHINE_ITEMS_PORT = 'machine-items'
/** 仮の入出力で入れた物の数。どの材料も足りる数にする */
const GIVEN_COUNT = 64

export function techRebornPlugin(): CalcPlugin {
  return {
    id: TR_PLUGIN_ID,
    label: 'TechReborn の電気と機械',
    portKinds: [
      {
        kind: MACHINE_ITEMS_PORT,
        label: '機械に入れる物',
        params: [],
        itemParams: [
          { key: 'first', label: '1つ目の材料' },
          { key: 'second', label: '2つ目の材料' },
        ],
        description: 'TechReborn の機械の入力の枠に、この物が 64 個ずつあるとみなして計算します。設計図に入っている物は使いません。',
      },
    ],
    supports: (bp) => bp.namespaces.has(TR_NAMESPACE) && hasPowerBlock(bp),
    run: runTechReborn,
    transformBlockEntity: transformTrBlockEntity,
  }
}

function hasPowerBlock(bp: Blueprint): boolean {
  let found = false
  forEachBlock(bp, (_pos, id) => (found ||= isPowerBlock(id)))
  return found
}

export async function runTechReborn(bp: Blueprint, ctx: CalcContext): Promise<CalcResult> {
  const log = new AssumptionLog()
  const values = await loadTrValues(ctx.pack)
  for (const note of values.notes) log.add(note)
  const book = (await ctx.pack?.recipeBook?.()) ?? null
  const evaluation = evaluateTr({ bp, values, book, mode: ctx.mode ?? 'saved', log, given: givenItems(ctx) })
  if (evaluation.devices.some((d) => d.problem === 'noBook')) log.add('Modpack のレシピがないので、機械が使う電気は分からない。受け取れる上限だけを出した')
  for (const d of evaluation.devices) if (d.job?.uncertain) log.add(`材料に合うレシピが2つ以上あり、ゲームがどれを使うか分からない。${d.job.recipe.id} とみなした`, d.pos)
  const networks = evaluation.networks.filter((n) => n.devices.length > 0)
  return {
    summary: summarize(networks, values.source),
    issues: [...evaluation.devices.flatMap((d) => machineIssues(d)), ...networks.flatMap((n) => networkIssues(n, evaluation)), ...jointIssues(evaluation), ...placingIssues(evaluation.devices, networks)],
    assumptions: log.list(),
    probes: probes(evaluation, networks, values),
  }
}

/** 仮の入出力の物を、機械の枠に入れる。枠 0 と 1 が材料の枠（材料の枠が1つの機械は 1 つ目だけ） */
function givenItems(ctx: CalcContext): ReadonlyMap<string, ReadonlyMap<number, Stack>> {
  const given = new Map<string, ReadonlyMap<number, Stack>>()
  for (const port of ctx.ports) {
    if (port.kind !== MACHINE_ITEMS_PORT) continue
    const stacks = new Map<number, Stack>()
    ;['first', 'second'].forEach((key, slot) => {
      const id = port.items?.[key]
      if (id) stacks.set(slot, { id, count: GIVEN_COUNT, tag: null })
    })
    if (stacks.size > 0) given.set(port.pos.join(), stacks)
  }
  return given
}

const number = (v: number): string => (v === Infinity ? 'いくらでも' : v.toLocaleString('ja-JP', { maximumFractionDigits: 2 }))
const rate = (v: number): string => (v === Infinity ? 'いくらでも' : `${number(v)} E/t`)

function summarize(networks: readonly TrNetwork[], source: Provenance): CalcSummaryItem[] {
  const make = networks.reduce((s, n) => s + n.make, 0)
  const use = networks.reduce((s, n) => s + n.use, 0)
  return [
    { label: '発電', value: resolved(rate(make), source) },
    { label: '使用（分かる機械だけ）', value: resolved(rate(use), source) },
    ...networks.map((n, i): CalcSummaryItem => ({
      label: `電気 ${i + 1}`,
      value: resolved(`発電 ${rate(n.make)} / 使用 ${rate(n.use)}${n.unknownUse > 0 ? `（ほかに最大 ${rate(n.unknownUse)}）` : ''}`, source),
      pos: n.devices[0]!.pos,
      network: true,
    })),
  ]
}

function issueAt(positions: readonly Vec3[], message: string, severity?: CalcIssue['severity']): CalcIssue {
  return { pos: positions[0]!, message, ...(severity ? { severity } : {}), ...(positions.length > 1 ? { positions } : {}) }
}

/** 形・熱・材料で動かない機械 */
function machineIssues(d: TrDevice): CalcIssue[] {
  const missing = d.shape?.problems ?? []
  if (missing.length > 0) {
    const counts = new Map<string, number>()
    for (const m of missing) counts.set(m.wants, (counts.get(m.wants) ?? 0) + 1)
    const list = [...counts].map(([name, n]) => `${name} ${n} 個`).join('、')
    return [issueAt([d.pos], `周りのブロックが足りないか違うので、この機械は動きません。要るもの：${list}。`)]
  }
  if (d.problem === 'heat') {
    return [issueAt([d.pos], `高炉の熱が足りません。中の物のレシピには ${number(d.heatNeeded!)} 要りますが、今は ${number(d.heat!)} です。上の段のケーシングに替えるか、中の2マスに溶岩を入れてください。`)]
  }
  if (d.problem === 'noRecipe') return [issueAt([d.pos], '中の物で動くレシピがありません。材料の組み合わせと数、できた物の枠の空き、タンクの液体を確かめてください。', 'warning')]
  if (d.problem === 'paused') return [issueAt([d.pos], '赤石の設定で、この機械は止まっています。', 'warning')]
  if (d.ignition !== undefined && d.make === 0) return [issueAt([d.pos], `核融合炉は、電気が ${number(d.ignition)} E より多くたまると動き始めます。`, 'info')]
  return []
}

function networkIssues(net: TrNetwork, { supply, received }: TrEvaluation): CalcIssue[] {
  const withSupply = (s: Supply): TrDevice[] => net.devices.filter((d) => supply.get(d) === s)
  const at = (list: readonly TrDevice[]): Vec3[] => list.map((d) => d.pos)
  const issues: CalcIssue[] = []
  const none = withSupply('noSource')
  if (none.length > 0) issues.push(issueAt(at(none), `機械 ${none.length} 台に電気が来ません。発電機か、電気の入った蓄電機をつないでください。`, 'warning'))
  const far = withSupply('unreachable')
  if (far.length > 0) issues.push(issueAt(at(far), `機械 ${far.length} 台に電気が届きません。途中の変圧器と蓄電機の、電気を出す面の向きを確かめてください。`))
  const short = withSupply('short')
  if (short.length > 0) {
    const [need, got] = [short.reduce((s, d) => s + d.use, 0), short.reduce((s, d) => s + received.get(d)!, 0)]
    issues.push(issueAt(at(short), `電気が足りず、機械 ${short.length} 台が遅くなるか止まります。${rate(need)} 要りますが、届くのは ${rate(got)} です。発電機を増やすか、太い電線に替えてください。`, 'warning'))
  }
  const tight = withSupply('tight')
  if (tight.length > 0) {
    issues.push(issueAt(at(tight), `機械 ${tight.length} 台は、電気の合計は足りますが、届かないことがあります。電気は先に受け取った側から減ります。発電機を増やすか、1本の電線にまとめてください。`))
  }
  const battery = withSupply('battery')
  if (battery.length > 0) {
    const lack = battery.reduce((s, d) => s + d.use - received.get(d)!, 0)
    issues.push(issueAt(at(battery), `ためた電気が減り続け、約 ${number(Math.floor(net.stored / lack / 20))} 秒で足りなくなります。発電機を増やしてください。`, 'warning'))
  }
  return issues
}

/** 種類の違う電線の境目（TR-CABLE-LOOK） */
function jointIssues({ fakeJoints }: TrEvaluation): CalcIssue[] {
  if (fakeJoints.length === 0) return []
  return [issueAt(fakeJoints.flat(), `電線が ${fakeJoints.length} か所で、つながって見えるのに電気が流れません。絶縁した電線と絶縁していない電線は、つながりません。同じ種類にそろえてください。`)]
}

/** ゲームに置くときの知らせ（TR-CANNON・TR-DETECTOR） */
function placingIssues(devices: readonly TrDevice[], networks: readonly TrNetwork[]): CalcIssue[] {
  const at = (list: readonly TrDevice[]): Vec3[] => list.map((d) => d.pos)
  const configured = devices.filter((d) => d.configured)
  const detectors = devices.filter((d) => d.id === 'player_detector')
  const cables = new Set(networks.flatMap((n) => n.cables.flatMap((c) => c.cells.map((p) => p.join()))))
  const fed = devices.filter((d) => DIRECTIONS.some((f) => d.input[f] > 0 && cables.has(addVec3(d.pos, directionVector(f)).join())))
  return [
    ...(configured.length > 0 ? [issueAt(at(configured), CANNON_MESSAGE, 'info')] : []),
    ...(fed.length > 0 ? [issueAt(at(fed), CANNON_CABLE_MESSAGE, 'info')] : []),
    ...(detectors.length > 0 ? [issueAt(at(detectors), DETECTOR_MESSAGE, 'info')] : []),
  ]
}
export const CANNON_MESSAGE = 'Create のスキーマティキャノンで置くと、TechReborn のブロックの中の物・アップグレード・設定は消えます。置いたあとに入れ直してください。ストラクチャーブロックで置けば残ります。'
export const CANNON_CABLE_MESSAGE = 'Create のスキーマティキャノンで置くと、電線より後に置かれた機械に電気が届かないことがあります。届かないときは、ワールドを開き直してください。'
export const DETECTOR_MESSAGE = 'プレイヤー検知器の入った設計図は、ゲームのエラーで置けません。スキーマティキャノンは印刷を始めず、ストラクチャーブロックは途中で止まって残りを置きません。検知器を除いて書き出し、あとから手で置いてください。'

const SUPPLY_TEXT: Readonly<Record<Supply, string>> = {
  enough: '足りる',
  tight: '合計は足りる（届かないことがある）',
  battery: 'ためた電気が減り続ける',
  short: '足りない',
  unreachable: '届かない',
  noSource: '出どころがない',
}

function probes({ supply }: TrEvaluation, networks: readonly TrNetwork[], values: TrValues): CalcProbe[] {
  const { source } = values
  return networks.flatMap((n, network) => [
    ...n.devices.map((d): CalcProbe => ({ pos: d.pos, network, values: deviceValues(d, supply.get(d), source) })),
    ...n.cables.flatMap((c) => c.cells.map((pos): CalcProbe => ({ pos, network, values: [{ label: '1 面に流れる上限', value: resolved(rate(c.rate), 'builtin') }] }))),
  ])
}

function deviceValues(d: TrDevice, supply: Supply | undefined, source: Provenance): CalcSummaryItem[] {
  const list: CalcSummaryItem[] = []
  const add = (label: string, value: string, from: Provenance = source, note?: string): void => void list.push({ label, value: resolved(value, from, note) })
  const most = (faces: TrDevice['input']): number => Math.max(...DIRECTIONS.map((f) => faces[f]))
  if (d.kind === 'generator') add('発電', rate(d.make))
  if (d.night !== undefined) add('発電（夜）', rate(d.night))
  if (d.use > 0) add('使用（平均）', rate(d.use))
  else if (d.unknownUse > 0) add('使用（最大）', rate(d.unknownUse))
  if (most(d.input) > 0) add('1 面の入力の上限', rate(most(d.input)))
  if (most(d.output) > 0) add('1 面の出力の上限', rate(most(d.output)))
  add('ためた電気', `${number(d.stored)} / ${number(d.capacity)} E`, 'blueprint')
  if (supply) add('電気', SUPPLY_TEXT[supply])
  if (d.heat !== undefined) add('熱', number(d.heat), 'builtin')
  if (d.job && d.kind === 'machine') {
    add('1 tick の使用（動作中）', rate(d.job.power))
    // 電気が足りないと、その分だけ長くかかる
    add('1 回の時間', `${number(cycleTicks(d.job) / 20)} 秒`, source, supply === 'enough' ? undefined : '電気が足りるときの時間')
    const use = MACHINES[d.id]!.use
    if (use.kind === 'recipe' && use.random) add('できる物', '決まっていない（毎回変わる）')
    else for (const r of d.job.recipe.results) add('できる物', `${r.item} ${r.count} 個`)
  }
  return list
}

/**
 * 回転・反転で、物と液体の出し入れの面の設定を移す（TR-NBT-TURN）。
 * `slotConfig.slot_N` と `fluidConfig` の `side_K` は方角の番号（DIRECTIONS の順）で保存される
 */
export function transformTrBlockEntity(state: BlockState, nbt: RawNbt, t: BlockTransform): BlockEntityTransform | null {
  if (state.id.namespace !== TR_NAMESPACE) return null
  const value = new Map(nbt.value)
  const slots = value.get('slotConfig')
  if (slots?.type === 'compound') value.set('slotConfig', { type: 'compound', value: new Map([...slots.value].map(([k, v]) => [k, turnSides(v, t)])) })
  const fluid = value.get('fluidConfig')
  if (fluid) value.set('fluidConfig', turnSides(fluid, t))
  return { nbt: { type: 'compound', value }, unresolved: false }
}

function turnSides(tag: NbtTag, t: BlockTransform): NbtTag {
  if (tag.type !== 'compound') return tag
  const value = new Map(tag.value)
  DIRECTIONS.forEach((d, i) => {
    const side = tag.value.get(`side_${i}`)
    if (side?.type !== 'compound') return
    const to = DIRECTIONS.indexOf(transformDirection(t, d))
    value.set(`side_${to}`, { type: 'compound', value: new Map(side.value).set('side', { type: 'int', value: to }) })
  })
  return { type: 'compound', value }
}
