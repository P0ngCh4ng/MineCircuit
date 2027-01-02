// GregTech CEu Modern の電気と、1 ブロックの機械の計算プラグイン（docs/gregtech.md）。

import { transformDirection, type BlockTransform } from '../../domain/blockTransform'
import type { BlockState } from '../../domain/blockState'
import { DIRECTIONS, isDirection, oppositeDirection } from '../../domain/direction'
import type { NbtTag, RawNbt } from '../../domain/nbt'
import type { Vec3 } from '../../domain/vec3'
import type { BlockEntityTransform } from '../../edit/regionTransform'
import { AssumptionLog } from '../assumptionLog'
import type { CalcContext, CalcIssue, CalcPlugin, CalcProbe, CalcResult, CalcSummaryItem } from '../calcPlugin'
import type { Blueprint } from '../../domain/blueprint'
import { nbtNumber } from '../nbtValues'
import { resolved, type Provenance } from '../provenance'
import { gtBlockOf, GT_NAMESPACE, TIERS, tierOf, voltageOf, type SteamBlock } from './gtBlocks'
import { chargeOf, destinations, evaluateGt, isSteam, type GtDevice, type GtEvaluation, type GtNetwork } from './gtEvaluate'
import { itemLimit, type ItemPipe } from './gtItemPipes'
import { BURN, MELT, posKey, type CableNode } from './gtNet'
import { limitOutputs } from './gtRecipes'
import { Buffer, Creative, Generator, Machine, type Work } from './gtSim'
import { Drum, type FluidPipe, type Misfit } from './gtPipes'
import { Boiler, BOILING, SteamMachine } from './gtSteam'

export const GT_PLUGIN_ID = 'gregtech-power'
export const GT_LOAD_PORT = 'gregtech-load'

export function gregtechPlugin(): CalcPlugin {
  return {
    id: GT_PLUGIN_ID,
    label: 'GregTech の電気と機械',
    portKinds: [
      {
        kind: GT_LOAD_PORT,
        label: '機械の使う電気（GregTech）',
        params: [{ key: 'eu', label: 'レシピの電気', unit: 'EU/t', defaultValue: 30, min: 1 }],
        description: 'GregTech の機械が、この電気を使うレシピで動き続けるとみなして計算します。レシピより上の段の機械では、速くなる分の電気も足します。蒸気の機械では、電気の分の蒸気になります。設計図に入っている物は使いません。',
      },
    ],
    supports: (bp) => bp.namespaces.has(GT_NAMESPACE) && hasGtBlock(bp),
    run: runGregtech,
    transformBlockEntity: transformGtBlockEntity,
  }
}

function hasGtBlock(bp: Blueprint): boolean {
  let found = false
  bp.forEachBlock((_pos, { id }) => (found ||= gtBlockOf(id) !== null))
  return found
}

const NO_BOOK =
  '機械のレシピが分からない。GregTech のレシピは jar に入っていない。config/gtceu.yaml の dumpRecipes を true にしてゲームを 1 回起動すると、gtceu/dumped に書き出されるので、Modpack を読み直す'
const DUMPED = 'GregTech のレシピは、前にゲームが書き出したもの（gtceu/dumped）を使った。そのあとで Mod の版を変えていれば、書き出し直す'
const IDLE = '材料の入っていない機械は、止まっているとみなした。動くときの電気は、仮の入出力「機械の使う電気（GregTech）」で決める'
const CONDITION_TEXT: Readonly<Record<string, string>> = { cleanroom: 'クリーンルーム', research: '研究のデータ', adjacent_fluid: '隣の液体', dimension: '決まったディメンション', environmental_hazard: '周りの有害な物質' }

export async function runGregtech(bp: Blueprint, ctx: CalcContext): Promise<CalcResult> {
  const log = new AssumptionLog()
  const book = (await ctx.pack?.recipeBook?.()) ?? null
  const loads = new Map(ctx.ports.filter((p) => p.kind === GT_LOAD_PORT).map((p) => [posKey(p.pos), p.params.eu ?? 0]))
  const e = evaluateGt({ bp, book, log, loads })
  if (e.devices.some((d) => d.job?.problem === 'noBook')) log.add(NO_BOOK)
  if (e.devices.some((d) => d.job?.source === 'modpack')) log.add(DUMPED)
  if (e.devices.some((d) => d.job?.empty && d.job.problem === null)) log.add(IDLE)
  log.add(`電気の動きを ${number(e.ticks)} tick 分だけ調べた。この間に起きないことは、分からない`)
  const networks = e.networks.filter((n) => n.devices.length > 0)
  return {
    summary: summarize(e, networks),
    issues: [...networks.flatMap((n) => networkIssues(n, e)), ...steamIssues(e), ...pipeIssues(e), ...fuelIssues(e), ...exitIssues(e), ...e.devices.flatMap((d) => deviceIssues(d, e))],
    assumptions: log.list(),
    probes: e.networks.flatMap((n, network): CalcProbe[] => [
      ...n.devices.map((d) => ({ pos: d.pos, network, values: deviceValues(d, e) })),
      ...n.cables.map((c) => ({ pos: c.pos, network, values: cableValues(c, e.ticks) })),
    ]).concat(e.devices.filter(isSteam).map((d) => ({ pos: d.pos, values: steamValues(d, e) })))
      .concat(e.devices.flatMap((d) => (d.device instanceof Drum ? [{ pos: d.pos, values: drumValues(d.device, e) }] : [])))
      .concat(e.pipes.map((p) => ({ pos: p.pos, values: pipeValues(p, e) })))
      .concat(e.itemPipes.map((p) => ({ pos: p.pos, values: itemPipeValues(p, e) }))),
  }
}

const number = (v: number): string => v.toLocaleString('ja-JP', { maximumFractionDigits: 2 })
/** 1 tick の量から、1 秒の量 */
const flow = (v: number): string => `${number(v * 20)} mB/秒`
const rate = (v: number): string => `${number(v)} EU/t`
const volts = (v: number): string => `${number(v)} EU（${TIERS[tierOf(v)]}）`
/** tick の数を、読みやすい時間にする */
const time = (ticks: number): string => (ticks < 20 * 120 ? `${number(ticks / 20)} 秒` : ticks < 20 * 7200 ? `約 ${Math.round(ticks / 1200)} 分` : `約 ${Math.round(ticks / 72_000)} 時間`)

const generated = (d: GtDevice): number => (d.device instanceof Generator ? d.device.power : d.device instanceof Creative ? d.device.sent : 0)
/** 動き続けるときに使う電気 */
const needed = (d: GtDevice): number => (d.device instanceof Machine && d.device.work ? d.device.work.voltage * d.device.work.amps : 0)
const sum = (devices: readonly GtDevice[], f: (d: GtDevice) => number): number => devices.reduce((n, d) => n + f(d), 0)
const made = (devices: readonly GtDevice[], ticks: number): number => sum(devices, (d) => (d.device instanceof Creative ? generated(d) / ticks : generated(d)))

function summarize(e: GtEvaluation, networks: readonly GtNetwork[]): CalcSummaryItem[] {
  const [steam, electric] = [e.devices.filter(isSteam), e.devices.filter((d) => !isSteam(d) && !(d.device instanceof Drum))]
  return [
    ...(electric.length === 0 ? [] : electricSummary(e, electric, networks)),
    ...(steam.length === 0
      ? []
      : [
          { label: '作れる蒸気（GregTech）', value: resolved(flow(sum(steam, (d) => (d.device instanceof Boiler && !d.stopped ? d.device.spec.output / 20 : 0))), 'builtin') },
          { label: '機械の使う蒸気', value: resolved(flow(sum(steam, needed)), 'builtin') },
        ]),
  ]
}

function electricSummary(e: GtEvaluation, electric: readonly GtDevice[], networks: readonly GtNetwork[]): CalcSummaryItem[] {
  return [
    { label: '作れる電気（GregTech）', value: resolved(rate(made(electric, e.ticks)), 'builtin') },
    { label: '機械の使う電気', value: resolved(rate(sum(electric, needed)), 'builtin') },
    ...networks.map(
      (n, i): CalcSummaryItem => ({
        label: `GregTech の電気 ${i + 1}`,
        value: resolved(`作れる ${rate(made(n.devices, e.ticks))} / 使う ${rate(sum(n.devices, needed))}`, 'builtin'),
        pos: n.devices[0]!.pos,
        network: true,
      }),
    ),
  ]
}

function issueAt(positions: readonly Vec3[], message: string, severity?: CalcIssue['severity']): CalcIssue {
  return { pos: positions[0]!, message, ...(severity ? { severity } : {}), ...(positions.length > 1 ? { positions } : {}) }
}

export type Supply = 'enough' | 'short' | 'never' | 'unreachable' | 'noSource'

/** 機械に電気が足りるか（GT-RECIPE-RUN） */
export function supplyOf(d: GtDevice, net: GtNetwork): Supply | null {
  const { device } = d
  if (!(device instanceof Machine) || !device.work || device.exploded !== null) return null
  if (device.received === 0 && device.working === 0) return net.devices.some((x) => x.device.outputs.length > 0) ? 'unreachable' : 'noSource'
  return keepsUp(device, device.work)
}

/** 来る電気か蒸気で、止まらずに動けるか */
function keepsUp(device: Machine, work: Work): 'enough' | 'short' | 'never' {
  if (device.starved === 0 && device.working > 0) return 'enough'
  return device.finished === 0 && device.furthest < work.duration ? 'never' : 'short'
}

/** 蒸気が足りるか。レシピがないか、排気の面がふさがっていれば null */
function steamSupply(d: GtDevice): Supply | null {
  const { device } = d
  if (!(device instanceof SteamMachine) || !device.work || d.ventBlocked) return null
  return device.received === 0 ? 'unreachable' : keepsUp(device, device.work)
}

/** GT-STEAM-RUN・GT-STEAM-VENT */
function steamIssues(e: GtEvaluation): CalcIssue[] {
  const machines = e.devices.filter((d) => d.device instanceof SteamMachine)
  const issues: CalcIssue[] = []
  const report = (list: readonly GtDevice[], text: string, severity?: CalcIssue['severity']): void => {
    if (list.length > 0) issues.push(issueAt(list.map((d) => d.pos), text, severity))
  }
  const short = machines.filter((d) => ['short', 'never', 'unreachable'].includes(steamSupply(d) ?? ''))
  const [need, got] = [sum(short, needed), sum(short, (d) => d.device.received) / e.ticks]
  report(short, `蒸気が足りず、機械 ${short.length} 台が止まります。${flow(need)} 要りますが、届くのは平均 ${flow(got)} です。ボイラーかパイプを増やしてください。`, 'warning')
  const blocked = machines.filter((d) => d.ventBlocked)
  report(blocked, `蒸気の機械 ${blocked.length} 台の排気の面がふさがっています。1 回動くと、排気できずに止まります。面の前のブロックをどけるか、排気の向きを変えてください。`)
  return issues
}

const MISFIT_TEXT: Readonly<Record<Misfit, string>> = {
  hot: '温度がパイプの上限より高いので、燃えます',
  gas: '気体なので、漏れて爆発することがあります',
  acid: '酸なので、溶けます',
  cold: '低温の液体なので、割れます',
  plasma: 'プラズマなので、燃えます',
}

/** GT-PIPE-FIT */
function pipeIssues(e: GtEvaluation): CalcIssue[] {
  const groups = new Map<string, FluidPipe[]>()
  for (const p of e.pipes) {
    if (!p.broken) continue
    const text = `${p.broken.fluid} は、${MISFIT_TEXT[p.broken.why]}`
    groups.set(text, [...(groups.get(text) ?? []), p])
  }
  return [...groups].map(([text, pipes]) => issueAt(pipes.map((p) => p.pos), `液体のパイプ ${pipes.length} 本を通れない液体が来ます。${text}。耐える素材のパイプに替えてください。`))
}

/** 調べた間の、1 tick の仕事の回数。電気か蒸気が足りれば、時間から決まる */
function pace(device: Machine, e: GtEvaluation): number {
  return keepsUp(device, device.work!) === 'enough' ? 1 / device.work!.duration : device.finished / e.ticks
}

/** 自動で出す機械の、行き先と量（GT-AUTO-OUTPUT・GT-ITEM-RATE） */
function exitIssues(e: GtEvaluation): CalcIssue[] {
  const issues: CalcIssue[] = []
  for (const [what, text] of [['items', '物を受けるブロック'], ['fluids', '液体を受けるブロック']] as const) {
    const lost = e.devices.filter((d) => d.nowhere?.includes(what))
    if (lost.length > 0) issues.push(issueAt(lost.map((d) => d.pos), `自動で出す設定の機械 ${lost.length} 台の出す面の先に、${text}がありません。できた物がたまると止まります。出す面の向きと、パイプのつながりを確かめてください。`, 'warning'))
  }
  const entries = new Map<ItemPipe, { users: GtDevice[]; need: number; rate: number }>()
  for (const d of e.devices) {
    const side = d.device instanceof Machine ? d.device.outbox?.itemSide : null
    if (!side || !(d.device instanceof Machine)) continue
    const to = e.world.items.next(d.pos, side)!
    if (!('pipe' in to)) continue
    const routes = e.world.items.routesFrom(to.pipe, oppositeDirection(side))
    const entry = entries.get(to.pipe) ?? { users: [], need: 0, rate: routes[0]!.rate }
    entries.set(to.pipe, entry)
    entry.users.push(d)
    const { name, tier } = d.block as Extract<GtDevice['block'], { kind: 'machine' }>
    entry.need += pace(d.device, e) * limitOutputs(name, tier, d.job!.recipe!.outputs).reduce((n, o) => n + o.count * (o.chance ?? 1), 0)
    const spots = routes.map((r) => posKey(r.to))
    const twice = routes.filter((r, i) => spots.indexOf(posKey(r.to)) !== i).map((r) => r.to)
    if (twice.length > 0) issues.push(issueAt([d.pos, ...twice], '同じ入れ物に、パイプが 2 か所からつながっています。入れ物がいっぱいに近いと、入らない物が消えます。つなぐ所を 1 か所にしてください。', 'warning'))
  }
  for (const { users, need, rate: most } of entries.values()) {
    const limit = itemLimit(most) / 20
    if (need > limit) issues.push(issueAt(users.map((d) => d.pos), `物のパイプの量が足りません。できる物は 1 秒に ${number(need * 20)} 個ですが、通せるのは ${number(limit * 20)} 個までです。太いパイプか、通せる量の多い素材に替えてください。`, 'warning'))
  }
  return issues
}

/** パイプから届く燃料が足りない発電機 */
function fuelIssues(e: GtEvaluation): CalcIssue[] {
  return e.devices.flatMap(({ pos, device, fuel }) => {
    if (!(device instanceof Generator) || device.hungry === 0) return []
    const made = (device.batches * fuel!.use.power * fuel!.use.ticks) / e.ticks
    return [issueAt([pos], `届く燃料が足りません。作れる電気は平均 ${rate(made)} で、燃料が足りれば ${rate(voltageOf(device.tier))} です。`, 'warning')]
  })
}

function cableIssues(cables: readonly CableNode[]): CalcIssue[] {
  const issues: CalcIssue[] = []
  const report = (list: readonly CableNode[], text: (first: CableNode) => string): void => {
    if (list.length > 0) issues.push(issueAt(list.map((c) => c.pos), text(list[0]!)))
  }
  const broken = cables.filter((c) => c.state !== 'whole')
  const end = (c: CableNode): string => (c.state === 'burnt' ? '燃えてなくなります' : '被覆が溶けます')
  report(
    broken.filter((c) => c.overVoltage > 0),
    (c) => `電線が${end(c)}。流せる電圧は ${volts(c.spec.voltage)} までですが、${volts(c.overVoltage)} が来ます。上の段の電線に替えるか、変圧器で電圧を下げてください。`,
  )
  report(
    broken.filter((c) => c.overVoltage === 0),
    (c) => `電線に電流が流れすぎて、${end(c)}。流せるのは ${number(c.spec.amps)} A までです。太い電線に替えるか、電線を分けてください。`,
  )
  const hot = cables.filter((c) => c.state === 'whole' && c.peakTemperature > 293 && (c.peakAmps > c.spec.amps || c.overVoltage > 0))
  if (hot.length > 0) issues.push(issueAt(hot.map((c) => c.pos), `電線が ${number(Math.max(...hot.map((c) => c.peakTemperature)))} 度まで熱くなります。今の使い方では燃えませんが、流せる上限を超えるときがあります。`, 'warning'))
  return issues
}

function networkIssues(net: GtNetwork, e: GtEvaluation): CalcIssue[] {
  const issues = cableIssues(net.cables)
  const withSupply = (s: Supply): GtDevice[] => net.devices.filter((d) => supplyOf(d, net) === s)
  const at = (list: readonly GtDevice[]): Vec3[] => list.map((d) => d.pos)
  const none = withSupply('noSource')
  if (none.length > 0) issues.push(issueAt(at(none), `機械 ${none.length} 台に電気が来ません。発電機か電池箱をつないでください。`, 'warning'))
  const away = withSupply('unreachable')
  const far = away.filter((d) => e.world.net.tooFar.has(posKey(d.pos)))
  const unreached = away.filter((d) => !far.includes(d))
  if (far.length > 0) issues.push(issueAt(at(far), `機械 ${far.length} 台に電気が届きません。電線で下がる電圧が、送る電圧以上です。電線を短くするか、損失の小さい電線に替えてください。`))
  if (unreached.length > 0) issues.push(issueAt(at(unreached), `機械 ${unreached.length} 台に電気が届きません。発電機と電池箱の前面の向き、電線のつながり、電池の中身を確かめてください。`))
  const never = withSupply('never')
  if (never.length > 0) issues.push(issueAt(at(never), `電気が足りず、機械 ${never.length} 台のレシピがいつまでも終わりません。電気が切れるたびに、進みが初めに戻ります。発電機を増やすか、電池箱を間に置いてください。`))
  const short = withSupply('short')
  if (short.length > 0) {
    const [need, got] = [sum(short, needed), sum(short, (d) => d.device.received) / e.ticks]
    issues.push(issueAt(at(short), `電気が足りず、機械 ${short.length} 台がときどき止まります。${rate(need)} 要りますが、届くのは平均 ${rate(got)} です。発電機を増やすか、電線の損失を減らしてください。`, 'warning'))
  }
  const emptiedAt = (d: GtDevice): number | null => (d.device instanceof Buffer && d.device.charge < voltageOf(d.device.tier) ? d.device.emptiedAt : null)
  const empty = net.devices.filter((d) => emptiedAt(d) !== null)
  if (empty.length > 0) issues.push(issueAt(at(empty), `電池箱の電気が、${time(Math.max(...empty.map((d) => emptiedAt(d)!)))}でなくなります。発電機を増やしてください。`, 'warning'))
  const draining = net.devices.filter((d) => d.device instanceof Buffer && !empty.includes(d) && chargeOf(d) < d.charge)
  if (draining.length > 0) {
    const lost = sum(draining, (d) => d.charge - chargeOf(d)) / e.ticks
    issues.push(issueAt(at(draining), `電池箱の電気が 1 tick に ${number(lost)} EU ずつ減ります。この速さなら、${time(sum(draining, chargeOf) / lost)}でなくなります。`, 'warning'))
  }
  return issues
}

function deviceIssues(d: GtDevice, e: GtEvaluation): CalcIssue[] {
  const { device, job, block } = d
  const issue = (message: string, severity?: CalcIssue['severity']): CalcIssue => issueAt([d.pos], message, severity)
  if (device.exploded !== null) {
    const limit = device instanceof Creative ? '' : `受けられる電圧は ${volts(device.input()[0])} までです。`
    return [issue(`${volts(device.exploded)} の電気が来て、爆発します。${limit}変圧器で電圧を下げてください。`)]
  }
  if (d.stopped === 'suspended' || job?.problem === 'suspended') return [issue('止める設定になっているので動きません。', 'warning')]
  if (d.stopped === 'badFuel') return [issue(`中の物は、この${block.kind === 'boiler' ? 'ボイラー' : '発電機'}の燃料になりません。`, 'warning')]
  if (d.stopped === 'noSky') return [issue('上にブロックがあり、空が見えないので、温まりません。', 'warning')]
  if (device instanceof Buffer && device.batteries.some((b) => b.tier > device.tier)) return [issue(`この箱の段より上の電池は、充電も放電もできません。${TIERS[Math.max(...device.batteries.map((b) => b.tier))]} の箱に入れてください。`, 'warning')]
  if (block.kind === 'buffer' && e.networks.some((n) => n.devices.length > 1 && n.devices.includes(d)) && device instanceof Buffer && device.batteries.length === 0) return [issue('電池が入っていないので、電気を受けることも出すこともできません。', 'warning')]
  switch (job?.problem) {
    case 'noRecipe':
      return [issue('中の物で動くレシピがありません。材料の種類と数、回路の番号を確かめてください。', 'warning')]
    case 'full':
      return [issue('できた物の枠かタンクがふさがっていて動きません。中身を出してください。', 'warning')]
    case 'lowTier':
      return [issue(`レシピに ${volts(job.recipe!.voltage)} の機械が要ります。${block.kind === 'steam' ? '蒸気の機械で動くのは、LV までのレシピです。' : 'この機械では動きません。'}`)]
  }
  const conditions = job?.recipe?.conditions ?? []
  return conditions.length > 0 ? [issue(`このレシピには、${conditions.map((c) => CONDITION_TEXT[c] ?? c).join('と')}が要ります。あるかどうかは調べていません。`, 'warning')] : []
}

const SUPPLY_TEXT: Readonly<Record<Supply, string>> = {
  enough: '足りる',
  short: '足りない（ときどき止まる）',
  never: '足りない（いつまでも終わらない）',
  unreachable: '届かない',
  noSource: '出どころがない',
}

type Add = (label: string, value: string, source?: Provenance, note?: string) => void

function deviceValues(d: GtDevice, e: GtEvaluation): CalcSummaryItem[] {
  const values: CalcSummaryItem[] = []
  const add: Add = (label, value, source = 'builtin', note) => void values.push({ label, value: resolved(value, source, note) })
  const { device, block } = d
  const average = (total: number): string => `平均 ${rate(total / e.ticks)}`
  if ('tier' in block) add('段', `${TIERS[block.tier]}（${number(voltageOf(block.tier))} EU）`)
  if (device instanceof Generator) {
    add('作る電気', rate(device.power))
    if (d.fuel) {
      const { use } = d.fuel
      // 並べる数は、燃料が足りないときに減る
      const used = device.tank ? (device.batches * use.amount) / e.ticks : ((use.amount * device.power) / use.power / use.ticks) * (device.burning / e.ticks)
      add('燃料', `${d.fuel.fluid} ${number(used * 20)} mB/秒`, use.source, '調べた間の平均。電気が余ると、燃料は減らない')
    }
  }
  if (device instanceof Machine) machineValues(d, device, e, add)
  if (device instanceof Buffer) {
    const capacity = device.batteries.reduce((n, b) => n + b.capacity, 0)
    add('電池', `${device.batteries.length} 個`, 'blueprint')
    add('ためた電気', `${number(d.charge)} / ${number(capacity)} EU`)
    add('増える電気', average(chargeOf(d) - d.charge))
  }
  if (device.input()[0] > 0) add('受けた電気', average(device.received))
  if (device.outputs.length > 0) add('出した電気', average(device.sent))
  return values
}

function steamValues(d: GtDevice, e: GtEvaluation): CalcSummaryItem[] {
  const values: CalcSummaryItem[] = []
  const add: Add = (label, value, source = 'builtin', note) => void values.push({ label, value: resolved(value, source, note) })
  const { device, block, job } = d
  add('段', (block as SteamBlock).tier ? '高圧' : '低圧')
  if (device instanceof Boiler) {
    const { output, hottest, heating } = device.spec
    add('作る蒸気', flow(output / 20), 'builtin', 'いちばん熱いときの量')
    add('温まる時間', `蒸気が出るまで ${time(BOILING * heating)}、いちばん熱くなるまで ${time(hottest * heating)}`, 'builtin', '冷えたボイラーに火を付けてから')
    add('使う水', flow(0.1))
    if (d.burn) add('燃料', 'fuel' in block && block.fuel === 'solid' ? `${d.burn.id} 1 個で ${time(d.burn.ticks)}` : `${d.burn.id} ${flow(d.burn.amount / d.burn.ticks)}`, 'modpack')
    add('機械へ出した蒸気', `平均 ${flow(device.sent / e.ticks)}`)
    return values
  }
  const { work } = device as SteamMachine
  const supply = steamSupply(d)
  if (!job?.recipe || !work) return values
  if (job.recipe.id) add('レシピ', job.recipe.id, job.source)
  add('使う蒸気', flow(work.voltage), job.source)
  if (supply) add('蒸気', supply === 'unreachable' ? '届かない' : SUPPLY_TEXT[supply])
  if (job.recipe.id && !d.ventBlocked) products(d, device as SteamMachine, e, add)
  return values
}

function machineValues(d: GtDevice, device: Machine, e: GtEvaluation, add: Add): void {
  const { work } = device
  const { recipe, source } = d.job!
  if (!recipe || !work) return
  const net = e.networks.find((n) => n.devices.includes(d))!
  const supply = supplyOf(d, net)
  if (recipe.id) add('レシピ', recipe.id, source)
  add('使う電気', `${rate(work.voltage * work.amps)}${work.amps > 1 ? `（${number(work.amps)} A）` : ''}`, source)
  if (supply) add('電気', SUPPLY_TEXT[supply])
  if (recipe.id) products(d, device, e, add)
  const { outbox } = device
  if (outbox?.itemSide) {
    const ends = destinations(e.world.items, d.pos, outbox.itemSide)
    add('物が届く先', ends.map((to, i) => `${ends.length > 1 ? `${i + 1}. ` : ''}${blockAt(e, to)}（${to.join(', ')}）`).join('、'), 'blueprint', ends.length > 1 ? '1 番目がいっぱいになると、次に届く' : undefined)
  }
  if (outbox?.fluidSide) add('出した液体', `平均 ${flow(outbox.fluidsOut / e.ticks)}`)
}

const blockAt = (e: GtEvaluation, pos: Vec3): string => e.bp.get(pos)!.id.toString()

/** 1 回の時間と、できる物の速さ */
function products(d: GtDevice, device: Machine, e: GtEvaluation, add: Add): void {
  const { recipe, source } = d.job!
  const work = device.work!
  const { name, tier } = d.block as Extract<GtDevice['block'], { kind: 'machine' | 'steam' }>
  add('1 回の時間', time(work.duration), source, `${isSteam(d) ? '蒸気' : '電気'}が足りるときの時間`)
  const perMinute = 1200 * pace(device, e)
  const outputs = limitOutputs(name, tier, recipe!.outputs)
  const note = outputs.some((o) => o.chance !== undefined) ? '確率でできる物は平均' : undefined
  const totals = new Map<string, number>()
  for (const o of outputs) totals.set(o.item, (totals.get(o.item) ?? 0) + o.count * (o.chance ?? 1))
  for (const [item, count] of totals) add('できる物', `${item} ${number(count * perMinute)} 個/分`, source, note)
  for (const f of recipe!.fluidsOut) add('できる液体', `${f.fluids[0] ?? f.tags[0]} ${number((f.amount * perMinute) / 60)} mB/秒`, source)
}

function cableValues(c: CableNode, ticks: number): CalcSummaryItem[] {
  const value = (label: string, text: string): CalcSummaryItem => ({ label, value: resolved(text, 'builtin') })
  return [
    value('流せる電圧', volts(c.spec.voltage)),
    value('電流', `平均 ${number(c.totalAmps / ticks)} A、最大 ${number(c.peakAmps)} A / ${number(c.spec.amps)} A`),
    value('流れる電気', `平均 ${rate(c.totalEnergy / ticks)}`),
    value('1 ブロックで下がる電圧', `${number(c.loss)} EU`),
    ...(c.peakTemperature > 293 ? [value('いちばん高い温度', `${number(c.peakTemperature)} 度（${number(c.spec.bareLoss === undefined ? BURN : MELT)} 度から${c.spec.bareLoss === undefined ? '燃える' : '被覆が溶ける'}）`)] : []),
  ]
}

/** GT-PIPE-VALUES */
function pipeValues(p: FluidPipe, e: GtEvaluation): CalcSummaryItem[] {
  const value = (label: string, text: string): CalcSummaryItem => ({ label, value: resolved(text, 'builtin') })
  const { capacity, channels, heat } = p.spec
  const inside = p.channels.flatMap((c) => (c.amount > 0 ? [c.fluid] : []))
  return [
    value('入る量', `${number(capacity)} mB${channels > 1 ? ` × ${channels} 本` : ''}`),
    // 半分まで出したあと、来た面を確かめるのに 5 tick 余る。10 tick に 1 回になる
    value('流せる量', `${flow(capacity / 20)}${channels > 1 ? '（1 本）' : ''}`),
    value('耐える温度', `${number(heat)} K`),
    ...(inside.length > 0 ? [value('中の液体', inside.join('、')), value('流れる量', `平均 ${flow(p.moved / e.ticks)}`)] : []),
  ]
}

/** GT-ITEM-PIPE-VALUES */
function itemPipeValues(p: ItemPipe, e: GtEvaluation): CalcSummaryItem[] {
  const value = (label: string, text: string): CalcSummaryItem => ({ label, value: resolved(text, 'builtin') })
  return [
    value('通せる量', `1 秒に ${number(itemLimit(p.spec.rate))} 個`),
    value('優先の値', `${number(p.spec.priority)}（通った合計が小さい先から届く）`),
    ...(p.moved > 0 ? [value('通る物', `平均 1 分に ${number((p.moved * 1200) / e.ticks)} 個`)] : []),
  ]
}

/** GT-DRUM */
function drumValues(d: Drum, e: GtEvaluation): CalcSummaryItem[] {
  const value = (label: string, text: string): CalcSummaryItem => ({ label, value: resolved(text, 'builtin') })
  return [
    ...(d.fluid ? [value('中の液体', d.fluid)] : []),
    ...(d.received > 0 ? [value('入る量', `平均 ${flow(d.received / e.ticks)}`)] : []),
    ...(d.emits ? [value('下へ出す量', `平均 ${flow(d.sent / e.ticks)}`)] : []),
  ]
}

/** 面の名前を値に持つ、機械の項目 */
const FACE_KEYS = ['outputFacingItems', 'outputFacingFluids', 'outputFacing'] as const
const BIT_KEYS = ['connections', 'blockedConnections'] as const

/** 回転・反転で、電線のつながりと、出口の面、カバーの面を移す（GT-NBT-TURN） */
export function transformGtBlockEntity(state: BlockState, nbt: RawNbt, t: BlockTransform): BlockEntityTransform | null {
  if (state.id.namespace !== GT_NAMESPACE) return null
  const value = new Map<string, NbtTag>(nbt.value)
  for (const key of BIT_KEYS) {
    const tag = nbt.value.get(key)
    const bits = nbtNumber(nbt, key)
    if (bits === null || (tag?.type !== 'int' && tag?.type !== 'byte')) continue
    const moved = DIRECTIONS.reduce((n, d, i) => (bits & (1 << i) ? n | (1 << DIRECTIONS.indexOf(transformDirection(t, d))) : n), 0)
    value.set(key, { ...tag, value: moved })
  }
  for (const key of FACE_KEYS) {
    const tag = nbt.value.get(key)
    if (tag?.type === 'string' && isDirection(tag.value)) value.set(key, { type: 'string', value: transformDirection(t, tag.value) })
  }
  const cover = nbt.value.get('cover')
  if (cover?.type === 'compound') value.set('cover', { type: 'compound', value: new Map([...cover.value].map(([k, v]) => [isDirection(k) ? transformDirection(t, k) : k, v])) })
  return { nbt: { type: 'compound', value }, unresolved: false }
}
