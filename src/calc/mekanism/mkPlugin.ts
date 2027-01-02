// Mekanism の電気と機械の計算プラグイン（docs/mekanism.md）。電気が足りるかと、機械が動くか、1 回にかかる時間を出す。

import { transformDirection, type BlockTransform } from '../../domain/blockTransform'
import type { BlockState } from '../../domain/blockState'
import type { Blueprint } from '../../domain/blueprint'
import { DIRECTIONS, type Direction } from '../../domain/direction'
import type { RawNbt } from '../../domain/nbt'
import type { Vec3 } from '../../domain/vec3'
import type { BlockEntityTransform } from '../../edit/regionTransform'
import { AssumptionLog } from '../assumptionLog'
import type { CalcContext, CalcIssue, CalcPlugin, CalcProbe, CalcResult, CalcSummaryItem } from '../calcPlugin'
import { resolved, type Provenance } from '../provenance'
import { isMekanism, isPowerBlock, SIDES } from './mkBlocks'
import { DEFAULT_HEIGHT, directionOf, PLAINS, type GivenItems, type MkDevice } from './mkDevices'
import { perSecond, usedPerSecond } from './mkFlux'
import { chemicalPerRun, type Problem } from './mkMachines'
import { feedValues, isFed, pipeAssumptions, pipeIssues, pipeProbes, pipeSummary, storeProbes } from './mkPipeReport'
import { HEAT } from './mkHeat'
import { matrixValues, SHAPED, shapeIssues, shapeProbes } from './mkMatrix'
import { BIN } from './mkStores'
import { SORTER, TRANSPORTER } from './mkItems'
import { itemAssumptions, itemIssues, itemProbes, itemSummary, sentValues } from './mkItemReport'
import { heatAssumptions, heatIssues, heatProbes, heatSummary, heatValues } from './mkHeatReport'
import { thermalAssumptions, thermalIssues, thermalProbes } from './mkThermal'
import { turbineAssumptions, turbineIssues, turbineValues } from './mkTurbine'
import { fissionAssumptions, fissionIssues, fissionProbes } from './mkFission'
import { fusionAssumptions, fusionIssues, fusionValues, spsValues } from './mkFusion'
import { QIO, qioAssumptions, qioIssues, qioProbes } from './mkQioReport'
import { LASER, laserAssumptions, laserIssues, laserProbes } from './mkLasers'
import { PIPE, STORE } from './mkPipes'
import { evaluateMk, type MkEvaluation, type MkNetwork, type Supply } from './mkPower'
import { loadMkValues, type MkValues } from './mkValues'

export const MK_PLUGIN_ID = 'mekanism-power'
export const MK_ITEMS_PORT = 'mekanism-items'
export const MK_RATE_PORT = 'mekanism-reactor-rate'

export function mekanismPlugin(): CalcPlugin {
  return {
    id: MK_PLUGIN_ID,
    label: 'Mekanism の電気と機械',
    portKinds: [
      {
        kind: MK_ITEMS_PORT,
        label: '機械に入れる物（Mekanism）',
        params: [],
        itemParams: [
          { key: 'input', label: '材料' },
          { key: 'extra', label: '2つ目の材料か、気体・注入物になる物' },
        ],
        description: 'Mekanism の機械の入力の枠に、この物が 64 個ずつあるとみなして計算します。工場では、全部の入力の枠に入れます。設計図に入っている物は使いません。',
      },
      {
        kind: MK_RATE_PORT,
        label: '原子炉の燃料の速さ（Mekanism）',
        params: [{ key: 'rate', label: '速さ', unit: 'mB/t', defaultValue: 2, min: 0 }],
        description: '核分裂炉か核融合炉の壁のブロックに付けます。ゲームの画面で設定する、燃料を燃やす速さ（核融合炉では、入れる速さ）です。',
      },
    ],
    supports: (bp) => [...bp.namespaces].some(isMekanism) && hasPowerBlock(bp),
    run: runMekanism,
    transformBlockEntity: transformMkBlockEntity,
  }
}

function hasPowerBlock(bp: Blueprint): boolean {
  let found = false
  bp.forEachBlock((_pos, { id }) => (found ||= isPowerBlock(id.namespace, id.path) || (isMekanism(id.namespace) && [PIPE, STORE, HEAT, TRANSPORTER, SHAPED].some((r) => r.test(id.path))) || BIN.test(id.toString()) || SORTER.test(id.toString()) || LASER.test(id.toString()) || QIO.test(id.toString())))
  return found
}

const NO_BOOK = 'Modpack のレシピがないので、機械が動くかは分からない。動いているときに使う電気だけを出した'
const SUPPLIED = '気体・液体・注入物の入っていない機械に、合うものが足りるだけ来るとみなした'
const KEEPS = '気体・液体・注入物は、使う速さで来続けるとみなした。速い機械では、物から変わる量が追いつかないことがある'

const FOODS_CHANGED = 'KubeJS の起動のスクリプトが、食べ物の栄養の値を変えている。変えた値は分からないので、Minecraft 本体の値で栄養ペーストの量を出した'

export async function runMekanism(bp: Blueprint, ctx: CalcContext): Promise<CalcResult> {
  const log = new AssumptionLog()
  const values = await loadMkValues(ctx.pack)
  for (const note of values.notes) log.add(note)
  const book = (await ctx.pack?.recipeBook?.()) ?? null
  const evaluation = evaluateMk({ bp, values, book, mode: ctx.mode ?? 'saved', log, given: givenItems(ctx), rates: new Map(ctx.ports.flatMap((p) => (p.kind === MK_RATE_PORT ? [[p.pos.join(), p.params.rate ?? 0] as const] : []))), climate: PLAINS, height: DEFAULT_HEIGHT })
  for (const d of evaluation.devices) {
    const found = d.process?.found
    if (found?.problems.includes('noBook')) log.add(NO_BOOK)
    const { pipes } = evaluation
    if (found?.jobs.some((j) => j.recipe.measured?.chemical) && !isFed(pipes, d, 1)) log.add(found.supplied ? SUPPLIED : KEEPS, d.pos)
    const flux = d.flux?.found
    if (flux?.problems.includes('noBook')) log.add(NO_BOOK)
    if (book?.itemChanges?.foods && flux?.recipe && bp.get(d.pos)!.id.path === 'nutritional_liquifier') log.add(FOODS_CHANGED, d.pos)
    if (flux?.inputs.length && !isFed(pipes, d, flux.inputs.length)) log.add(flux.supplied ? SUPPLIED : KEEPS, d.pos)
    const unsure = [...(found?.jobs ?? []).filter((j) => j.uncertain).map((j) => j.recipe), ...(flux?.uncertain ? [flux.recipe!] : [])]
    for (const r of unsure) log.add(`材料に合うレシピが2つ以上あり、ゲームがどれを使うか分からない。${r.id} とみなした`, d.pos)
  }
  pipeAssumptions(evaluation.pipes, log)
  heatAssumptions(evaluation.heat, log)
  itemAssumptions(evaluation, log)
  thermalAssumptions(evaluation.thermal, log)
  turbineAssumptions(evaluation.turbines, log)
  fissionAssumptions(evaluation.fissions, log)
  fusionAssumptions(evaluation.fusions, log)
  laserAssumptions(evaluation.lasers, log)
  qioAssumptions(evaluation.items.qio, log)
  const networks = evaluation.networks.filter((n) => n.devices.length > 0)
  return {
    summary: [...summarize(networks, values.source), ...pipeSummary(evaluation.pipes, values.source), ...heatSummary(evaluation.heat, values.source), ...itemSummary(evaluation.items, values.source)],
    issues: [...evaluation.devices.flatMap((d) => deviceIssues(d)), ...networks.flatMap((n) => networkIssues(n, evaluation)), ...pipeIssues(evaluation.pipes), ...heatIssues(evaluation.heat), ...itemIssues(evaluation.items), ...shapeIssues(evaluation.shapes), ...thermalIssues(evaluation.thermal), ...turbineIssues(evaluation.turbines), ...fissionIssues(evaluation.fissions), ...fusionIssues(evaluation.fusions, evaluation.shapes.sps), ...laserIssues(evaluation.lasers, evaluation.fusions), ...qioIssues(evaluation.items.qio)],
    assumptions: log.list(),
    probes: [...probes(evaluation, networks, values), ...pipeProbes(evaluation.pipes, networks.length, values.source), ...storeProbes(evaluation.pipes, values.source), ...shapeProbes(evaluation.shapes, values.source), ...thermalProbes(evaluation.thermal, book, values.source), ...fissionProbes(evaluation.fissions, values.source), ...laserProbes(evaluation.lasers, values), ...qioProbes(evaluation.items, values.source), ...heatProbes(evaluation.heat, networks.length + evaluation.pipes.nets.length, values.source), ...itemProbes(evaluation, networks.length + evaluation.pipes.nets.length + evaluation.heat.groups.length, values)],
  }
}

function givenItems(ctx: CalcContext): ReadonlyMap<string, GivenItems> {
  const given = new Map<string, GivenItems>()
  for (const port of ctx.ports) {
    if (port.kind !== MK_ITEMS_PORT) continue
    const { input, extra } = port.items ?? {}
    if (input || extra) given.set(port.pos.join(), { ...(input ? { input } : {}), ...(extra ? { extra } : {}) })
  }
  return given
}

const number = (v: number): string => (v === Infinity ? 'いくらでも' : v.toLocaleString('ja-JP', { maximumFractionDigits: 2 }))
const rate = (v: number): string => (v === Infinity ? 'いくらでも' : `${number(v)} J/t`)

function summarize(networks: readonly MkNetwork[], source: Provenance): CalcSummaryItem[] {
  const sum = (f: (n: MkNetwork) => number): number => networks.reduce((s, n) => s + f(n), 0)
  return [
    { label: '発電（Mekanism）', value: resolved(rate(sum((n) => n.make)), source) },
    { label: '使用（動くと分かる機械だけ）', value: resolved(rate(sum((n) => n.use)), source) },
    ...networks.map((n, i): CalcSummaryItem => ({
      label: `Mekanism の電気 ${i + 1}`,
      value: resolved(`発電 ${rate(n.make)} / 使用 ${rate(n.use)}${n.unknownUse > 0 ? `（ほかの機械が動くと、さらに ${rate(n.unknownUse)}）` : ''}`, source),
      pos: n.devices[0]!.pos,
      network: true,
    })),
  ]
}

function issueAt(positions: readonly Vec3[], message: string, severity?: CalcIssue['severity']): CalcIssue {
  return { pos: positions[0]!, message, ...(severity ? { severity } : {}), ...(positions.length > 1 ? { positions } : {}) }
}

const PROBLEM_TEXT: Readonly<Record<Exclude<Problem, 'noBook'>, string>> = {
  noRecipe: '中の物で動くレシピがありません。材料の種類と数を確かめてください。',
  noChemical: '要る気体・液体・注入物が足りません。機械の入れ物に入れるか、変わる物を枠に入れてください。',
  unknownFood: 'この物の栄養の値は、ファイルから分かりません。ペーストの量は計算していません。本体の食べ物だけを計算します。',
  capacity: '1 tick に使う電気が、ためられる量より多いので動きません。スピードのアップグレードを減らすか、エネルギーのアップグレードを足してください。',
  full: 'できた物の枠か入れ物がふさがっていて動きません。中身を出してください。',
  noSun: '上に空が見えないので動きません。上のブロックを除いてください。',
}

function deviceIssues(d: MkDevice): CalcIssue[] {
  if (d.paused) return [issueAt([d.pos], d.kind === 'machine' ? '赤石の設定で、この機械は止まっています。' : '赤石の設定で、このブロックは電気を出しません。', 'warning')]
  if (d.idle === 'sky') return [issueAt([d.pos], '上に空が見えないので、電気を作りません。上のブロックを除いてください。')]
  if (d.idle === 'fuel') return [issueAt([d.pos], '燃料がないので、電気を作りません。燃料を入れてください。', 'warning')]
  return [...new Set((d.process ?? d.flux)?.found.problems)].flatMap((p) => (p === 'noBook' ? [] : [issueAt([d.pos], PROBLEM_TEXT[p], 'warning')]))
}

function networkIssues(net: MkNetwork, { supply, received }: MkEvaluation): CalcIssue[] {
  const withSupply = (s: Supply): MkDevice[] => net.devices.filter((d) => supply.get(d) === s)
  const at = (list: readonly MkDevice[]): Vec3[] => list.map((d) => d.pos)
  const issues: CalcIssue[] = []
  const none = withSupply('noSource')
  if (none.length > 0) issues.push(issueAt(at(none), `機械 ${none.length} 台に電気が来ません。発電機か、電気の入ったエネルギーキューブをつないでください。`, 'warning'))
  const far = withSupply('unreachable')
  if (far.length > 0) issues.push(issueAt(at(far), `機械 ${far.length} 台に電気が届きません。発電機とエネルギーキューブの電気を出す面の向き、誘導マトリクスの口の設定、ケーブルの面の設定を確かめてください。`))
  const short = withSupply('short')
  if (short.length > 0) {
    const [need, got] = [short.reduce((s, d) => s + d.use, 0), short.reduce((s, d) => s + received.get(d)!, 0)]
    issues.push(issueAt(at(short), `電気が足りず、機械 ${short.length} 台が遅くなります。${rate(need)} 要りますが、届くのは ${rate(got)} です。発電機を増やすか、上の段のケーブルとエネルギーキューブに替えてください。`, 'warning'))
  }
  const tight = withSupply('tight')
  if (tight.length > 0) issues.push(issueAt(at(tight), `機械 ${tight.length} 台は、電気の合計は足りますが、届かないことがあります。電気は、つながった機械に等しく分けられます。発電機を増やすか、1 つの網にまとめてください。`, 'warning'))
  const filling = withSupply('filling')
  if (filling.length > 0) issues.push(issueAt(at(filling), `機械 ${filling.length} 台は、つながったエネルギーキューブが満ちるまで、電気が足りないことがあります。電気は、キューブと機械に等しく分けられます。キューブを発電機と機械の間に置くか、発電機を増やしてください。`, 'warning'))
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
  filling: 'キューブが満ちるまで、足りないことがある',
  battery: 'ためた電気が減り続ける',
  short: '足りない',
  unreachable: '届かない',
  noSource: '出どころがない',
}

function probes({ supply, pipes, heat, items, shapes, turbines, fusions, sps }: MkEvaluation, networks: readonly MkNetwork[], values: MkValues): CalcProbe[] {
  return networks.flatMap((n, network) => [
    ...n.devices.map((d): CalcProbe => ({ pos: d.pos, network, values: [...deviceValues(d, supply.get(d), values.source), ...feedValues(pipes, d, values.source), ...heatValues(heat, d.pos, values.source), ...sentValues(items, d.pos, values.source), ...matrixValues(shapes, d), ...turbineValues(turbines, d, values.source), ...fusionValues(fusions, d, values.source), ...spsValues(sps, shapes.sps, d, values)] })),
    ...n.cables.flatMap((c) => c.cells.map((pos): CalcProbe => ({ pos, network, values: [{ label: '網に流れる上限', value: resolved(rate(c.capacity), values.source) }] }))),
  ])
}

function deviceValues(d: MkDevice, supply: Supply | undefined, source: Provenance): CalcSummaryItem[] {
  const list: CalcSummaryItem[] = []
  const add = (label: string, value: string, from: Provenance = source, note?: string): void => void list.push({ label, value: resolved(value, from, note) })
  if (d.id === 'sps') return []
  if (d.kind === 'generator') add('発電', rate(d.make))
  if (d.use > 0) add('使用', rate(d.use))
  else if (d.unknownUse > 0) add(d.more ? '使用（設定・距離・レシピで、さらに増える）' : '使用（動いているとき）', rate(d.unknownUse))
  if (d.kind !== 'machine') add('自分から出す上限', rate(d.ejectRate))
  if (d.capacity > 0) add('ためた電気', `${number(d.stored)} / ${number(d.capacity)} J`, 'blueprint')
  if (supply) add('電気', SUPPLY_TEXT[supply])
  if (d.flux) fluxValues(d.flux, add)
  const { process } = d
  if (!process) return list
  const { machine, rates, found } = process
  add('1 回の時間', `${number(rates.ticks / 20)} 秒`, source, supply === 'enough' ? undefined : '電気が足りるときの時間')
  if (machine.lanes !== null) add('動いている処理', `${found.jobs.length} / ${machine.lanes}`)
  for (const recipe of new Set(found.jobs.map((j) => j.recipe))) {
    for (const r of recipe.results) add('できる物', `${r.item} ${r.count} 個`)
    const extra = recipe.measured?.secondary
    if (extra) add('副産物', `${extra.item} ${extra.count} 個（${number(extra.chance * 100)}%）`)
    const chemical = chemicalPerRun(machine, recipe, rates)
    if (chemical !== null) add('1 回に使う気体・注入物', `${recipe.measured!.chemical!.id} ${number(chemical)} mB`, source, machine.process === 'purifying' || machine.process === 'injecting' ? '平均。1 回ごとに変わる' : undefined)
  }
  return list
}

/** 気体・液体を使う機械の、速さと量 */
function fluxValues({ machine, rates, found }: NonNullable<MkDevice['flux']>, add: (label: string, value: string, from?: Provenance, note?: string) => void): void {
  if (!found.recipe) return
  if (rates.ticks > 1) add('1 回の時間', `${number(rates.ticks / 20)} 秒`, undefined, rates.most ? `ためた電気が多いほど速い。満ちていれば ${number(rates.most)} 倍` : undefined)
  else add('1 tick の回数', `${rates.times} 回`)
  for (const i of found.inputs) add('使う量', `${i.id} ${number(usedPerSecond(machine, i.amount, rates))} mB/秒`, undefined, machine.perTick ? '平均。1 tick ごとに変わる' : undefined)
  for (const o of found.outputs) add('できる量', `${o.id} ${number(perSecond(o.amount, rates))} mB/秒`)
  for (const r of found.recipe.results) add('できる物', `${r.item} ${r.count} 個`)
}

/** ケーブル・管・輸送管・熱の導体 */
const TRANSMITTER = /_(universal_cable|mechanical_pipe|pressurized_tube|logistical_transporter|thermodynamic_conductor|transporter)$/

/** 名前の後ろに 0 から 5 の番号の付いた項目を、番号を変えて移す */
function renumber(tag: RawNbt, name: string, to: (i: number) => number): RawNbt {
  const sides = [0, 1, 2, 3, 4, 5]
  const value = new Map([...tag.value].filter(([k]) => !sides.some((i) => k === `${name}${i}`)))
  for (const i of sides) {
    const side = tag.value.get(`${name}${i}`)
    if (side) value.set(`${name}${to(i)}`, side)
  }
  return { type: 'compound', value }
}

/**
 * 回転・反転で、面の設定を移す（MK-NBT-TURN）。ケーブルと管の `connection<面>` は方角の番号。
 * 機械の `config<種類>` の `side<面>` は正面から見た番号なので、反転したときと、上か下を向くキューブを回したときに変わる
 */
export function transformMkBlockEntity(state: BlockState, nbt: RawNbt, t: BlockTransform): BlockEntityTransform | null {
  if (!isMekanism(state.id.namespace)) return null
  if (TRANSMITTER.test(state.id.path)) return { nbt: renumber(nbt, 'connection', (i) => DIRECTIONS.indexOf(transformDirection(t, DIRECTIONS[i]!))), unresolved: false }
  const facing = state.properties.facing as Direction | undefined
  const component = nbt.value.get('componentConfig')
  if (!facing || component?.type !== 'compound') return { nbt, unresolved: false }
  const turned = transformDirection(t, facing)
  const to = (i: number): number => SIDES.findIndex((side) => directionOf(side, turned) === transformDirection(t, directionOf(SIDES[i]!, facing)))
  const moved = new Map([...component.value].map(([k, v]) => [k, /^config\d$/.test(k) && v.type === 'compound' ? renumber(v, 'side', to) : v] as const))
  return { nbt: { type: 'compound', value: new Map(nbt.value).set('componentConfig', { type: 'compound', value: moved }) }, unresolved: false }
}
