// Powah の電気の計算プラグイン（docs/powah.md）。発電機の作る量と、電気が足りるかと、オーブの速さを出す。

import { transformDirection, type BlockTransform } from '../../domain/blockTransform'
import type { BlockState } from '../../domain/blockState'
import type { Blueprint } from '../../domain/blueprint'
import { DIRECTIONS } from '../../domain/direction'
import type { RawNbt } from '../../domain/nbt'
import type { Vec3 } from '../../domain/vec3'
import type { BlockEntityTransform } from '../../edit/regionTransform'
import { AssumptionLog } from '../assumptionLog'
import type { CalcContext, CalcIssue, CalcPlugin, CalcProbe, CalcResult, CalcSummaryItem } from '../calcPlugin'
import { resolved, type Provenance } from '../provenance'
import { ORB, PW_NAMESPACE, pwBlock } from './pwBlocks'
import type { Idle, PwDevice } from './pwDevices'
import type { PwOrb } from './pwOrb'
import { evaluatePw, type PwEvaluation, type PwNetwork, type Supply } from './pwPower'
import { loadPwValues } from './pwValues'

export const PW_PLUGIN_ID = 'powah-power'
export const PW_ORB_PORT = 'powah-orb'

export function powahPlugin(): CalcPlugin {
  return {
    id: PW_PLUGIN_ID,
    label: 'Powah の電気',
    portKinds: [
      {
        kind: PW_ORB_PORT,
        label: 'オーブで作る物（Powah）',
        params: [],
        itemParams: [{ key: 'result', label: '作る物' }],
        description: 'エナジャイジングオーブに、この物の材料が来続けるとみなして計算します。設計図に入っている物は使いません。',
      },
    ],
    supports: (bp) => bp.namespaces.has(PW_NAMESPACE) && hasBlock(bp),
    run: runPowah,
    transformBlockEntity: transformPwBlockEntity,
  }
}

function hasBlock(bp: Blueprint): boolean {
  let found = false
  bp.forEachBlock((_pos, state) => (found ||= pwBlock(state) !== null || state.id.toString() === ORB))
  return found
}

export async function runPowah(bp: Blueprint, ctx: CalcContext): Promise<CalcResult> {
  const log = new AssumptionLog()
  const values = await loadPwValues(ctx.pack)
  for (const note of values.notes) log.add(note)
  const book = (await ctx.pack?.recipeBook?.()) ?? null
  const made = new Map(ctx.ports.flatMap((p) => (p.kind === PW_ORB_PORT && p.items?.result ? [[p.pos.join(), p.items.result] as const] : [])))
  const evaluation = evaluatePw({ bp, values, mode: ctx.mode ?? 'saved', log }, book, made)
  const { orbs, devices } = evaluation
  for (const o of orbs.orbs) {
    if (o.problem === 'noBook') log.add('Modpack のレシピがないので、オーブが動くかは分からない', o.pos)
    if (o.uncertain) log.add(`材料に合うレシピが2つ以上あり、ゲームがどれを使うか分からない。${o.recipe!.id} とみなした`, o.pos)
  }
  for (const pos of orbs.guessed) log.add('近くにオーブが2つ以上ある。ロッドは、置いたときに選ばれるオーブにつながるとみなした', pos)
  const networks = evaluation.networks.filter((n) => n.devices.length > 0)
  return {
    summary: summarize(networks, values.source),
    issues: [...devices.flatMap((d) => deviceIssues(d, evaluation)), ...orbs.orbs.flatMap(orbIssues), ...networks.flatMap((n) => networkIssues(n, evaluation))],
    assumptions: log.list(),
    probes: [...networks.flatMap((n, network) => networkProbes(n, network, evaluation, values.source)), ...orbs.orbs.map((o) => orbProbe(o, evaluation, values.source))],
  }
}

const number = (v: number): string => v.toLocaleString('ja-JP', { maximumFractionDigits: 2 })
const rate = (v: number): string => (v === Infinity ? 'いくらでも' : `${number(v)} FE/t`)

function summarize(networks: readonly PwNetwork[], source: Provenance): CalcSummaryItem[] {
  const sum = (f: (n: PwNetwork) => number): number => networks.reduce((s, n) => s + f(n), 0)
  return [
    { label: '発電（Powah）', value: resolved(rate(sum((n) => n.make)), source) },
    { label: '使用（オーブに送るロッドだけ）', value: resolved(rate(sum((n) => n.use)), source) },
    ...networks.map((n, i): CalcSummaryItem => ({
      label: `Powah の電気 ${i + 1}`,
      value: resolved(`発電 ${rate(n.make)} / 使用 ${rate(n.use)}${n.unknownUse > 0 ? `（ほかのブロックが動くと、さらに ${rate(n.unknownUse)}）` : ''}`, source),
      pos: n.devices[0]!.pos,
      network: true,
    })),
  ]
}

function issueAt(positions: readonly Vec3[], message: string, severity?: CalcIssue['severity']): CalcIssue {
  return { pos: positions[0]!, message, ...(severity ? { severity } : {}), ...(positions.length > 1 ? { positions } : {}) }
}

const IDLE_TEXT: Readonly<Record<Idle, string>> = {
  fuel: '燃料がないので、電気を作りません。燃料を入れてください。',
  heat: '下に熱いブロックがないので、電気を作りません。溶岩かマグマブロックなどを下に置いてください。',
  coolant: '冷やす液体がないので、電気を作りません。水を入れてください。',
  sky: '上に空が見えないので、電気を作りません。上のブロックを除いてください。',
  unbuilt: '原子炉が組み上がっていないので、電気を作りません。',
  support: '向いている先に電気の口のあるブロックがないので、置いても壊れます。ケーブルか電気のブロックに向けてください。',
}

function deviceIssues(d: PwDevice, { orbs }: PwEvaluation): CalcIssue[] {
  if (d.paused && d.kind !== 'energizing_rod') return [issueAt([d.pos], '赤石の設定で、このブロックは止まっています。', 'warning')]
  if (d.idle) return [issueAt([d.pos], IDLE_TEXT[d.idle], d.idle === 'fuel' || d.idle === 'coolant' ? 'warning' : undefined)]
  if (d.kind === 'energizing_rod' && !orbs.byRod.has(d.pos.join())) return [issueAt([d.pos], '届く所にエナジャイジングオーブがないので、このロッドは働きません。オーブを近くに置いてください。')]
  if ((d.kind === 'ender_cell' || d.kind === 'ender_gate') && d.channel === undefined) return [issueAt([d.pos], 'この番号の入れ物に容量がないか、持ち主が分からないので、電気を出し入れしません。エンダーセルに電池かエネルギーセルを入れてください。', 'warning')]
  return []
}

function orbIssues(o: PwOrb): CalcIssue[] {
  if (o.problem === 'noRecipe') return [issueAt([o.pos], 'オーブの中の物で動くレシピがありません。材料の種類と数を確かめてください。', 'warning')]
  return o.rods.length === 0 ? [issueAt([o.pos], 'このオーブにつながるロッドがないので、動きません。エナジャイジングロッドを近くに置いてください。')] : []
}

function networkIssues(net: PwNetwork, { supply, received }: PwEvaluation): CalcIssue[] {
  const withSupply = (s: Supply): PwDevice[] => net.devices.filter((d) => supply.get(d) === s)
  const at = (list: readonly PwDevice[]): Vec3[] => list.map((d) => d.pos)
  const issues: CalcIssue[] = []
  const none = withSupply('noSource')
  if (none.length > 0) issues.push(issueAt(at(none), `ロッド ${none.length} 本に電気が来ません。発電機か、電気の入ったエネルギーセルをつないでください。`, 'warning'))
  const far = withSupply('unreachable')
  if (far.length > 0) issues.push(issueAt(at(far), `ロッド ${far.length} 本に電気が届きません。電気を出す面の設定と、ケーブルの面の設定を確かめてください。`))
  const short = withSupply('short')
  if (short.length > 0) {
    const [need, got] = [short.reduce((s, d) => s + d.use, 0), short.reduce((s, d) => s + received.get(d)!, 0)]
    issues.push(issueAt(at(short), `電気が足りず、ロッド ${short.length} 本が遅くなります。${rate(need)} まで送れますが、届くのは ${rate(got)} です。発電機を増やすか、上の段のケーブルに替えてください。`, 'warning'))
  }
  const tight = withSupply('tight')
  if (tight.length > 0) issues.push(issueAt(at(tight), `ロッド ${tight.length} 本は、電気の合計は足りますが、届かないことがあります。発電機を増やすか、1 つの網にまとめてください。`, 'warning'))
  const filling = withSupply('filling')
  if (filling.length > 0) issues.push(issueAt(at(filling), `ロッド ${filling.length} 本は、満ちていないセルなどが先に電気を取ると、足りないことがあります。発電機を増やすか、セルを 1 つにまとめてください。`, 'warning'))
  const battery = withSupply('battery')
  if (battery.length > 0) {
    const lack = battery.reduce((s, d) => s + d.use - received.get(d)!, 0)
    issues.push(issueAt(at(battery), `ためた電気が減り続け、約 ${number(Math.floor(net.stored / lack / 20))} 秒で足りなくなります。発電機を増やしてください。`, 'warning'))
  }
  return issues
}

const SUPPLY_TEXT: Readonly<Record<Supply, string>> = {
  enough: '足りる',
  tight: '合計は足りる（届かないことがある）',
  filling: '満ちていないセルなどが先に取ると、足りないことがある',
  battery: 'ためた電気が減り続ける',
  short: '足りない',
  unreachable: '届かない',
  noSource: '出どころがない',
}

function networkProbes(n: PwNetwork, network: number, { supply }: PwEvaluation, source: Provenance): CalcProbe[] {
  return [
    ...n.devices.map((d): CalcProbe => ({ pos: d.pos, network, values: deviceValues(d, supply.get(d), source) })),
    ...n.cables.flatMap((c) => c.cells.map((pos): CalcProbe => ({ pos, network, values: [{ label: 'つながったケーブル', value: resolved(`${c.cells.length} 本`, 'blueprint') }] }))),
  ]
}

function deviceValues(d: PwDevice, supply: Supply | undefined, source: Provenance): CalcSummaryItem[] {
  const list: CalcSummaryItem[] = []
  const add = (label: string, value: string, from: Provenance = source, note?: string): void => void list.push({ label, value: resolved(value, from, note) })
  if (d.make > 0) add('発電', rate(d.make))
  if (d.use > 0) add('使用', rate(d.use))
  else if (d.unknownUse > 0) add('使用（動いているとき）', rate(d.unknownUse))
  add('1 つの面を通る上限', rate(d.transfer))
  if (d.capacity < Infinity) add('ためた電気', `${number(d.stored)} / ${number(d.capacity)} FE`, 'blueprint')
  if (supply) add('電気', SUPPLY_TEXT[supply])
  if (d.reactor) add('温度', `${number(d.reactor.temperature)} ℃`, source, 'つり合ったあとの温度')
  if (d.burning) {
    const { perSecond, unit, lasts } = d.burning
    add('減る燃料', `${perSecond.toLocaleString('ja-JP', { maximumSignificantDigits: 3 })} ${unit}/秒`)
    if (lasts !== null) add('今の燃料でもつ時間', `${number(Math.floor(lasts))} 秒`)
  }
  return list
}

/** オーブ（PW-ORB-TIME） */
function orbProbe(o: PwOrb, { devices, received }: PwEvaluation, source: Provenance): CalcProbe {
  const rods = devices.filter((d) => o.rods.some((r) => r.join() === d.pos.join()))
  const values: CalcSummaryItem[] = [{ label: 'つながるロッド', value: resolved(`${o.rods.length} 本`, 'blueprint') }]
  if (o.recipe) {
    const got = rods.reduce((n, d) => n + received.get(d)!, 0)
    const result = o.recipe.results[0]!
    values.push({ label: 'できる物', value: resolved(`${result.item} ${result.count} 個`, source) }, { label: '要る電気', value: resolved(`${number(o.energy)} FE`, source) })
    if (got > 0) values.push({ label: '1 回の時間', value: resolved(`${number(Math.ceil(o.energy / got) / 20)} 秒`, source, '始めの 1 回は、ロッドが動き出すまでの 1 秒が加わる') })
  }
  return { pos: o.pos, values }
}

/** 回転・反転で、面の設定を移す（PW-NBT-TURN）。並びは方角の番号の順 */
export function transformPwBlockEntity(state: BlockState, nbt: RawNbt, t: BlockTransform): BlockEntityTransform | null {
  if (state.id.namespace !== PW_NAMESPACE) return null
  const value = new Map(nbt.value)
  const moved = DIRECTIONS.map((d) => DIRECTIONS.indexOf(transformDirection(t, d)))
  const sides = value.get('side_transfer_type')
  if (sides?.type === 'intArray' && sides.value.length === 6) {
    const next = Int32Array.from(sides.value)
    moved.forEach((to, i) => (next[to] = sides.value[i]!))
    value.set('side_transfer_type', { type: 'intArray', value: next })
  }
  const connected = value.get('cs')
  if (connected?.type === 'byte') value.set('cs', { type: 'byte', value: moved.reduce((n, to, i) => n | (((connected.value >> i) & 1) << to), 0) })
  return { nbt: { type: 'compound', value }, unresolved: false }
}
