// Mekanism の試験台の、ゲームと比べる値。アプリの計算（evaluateMk）から作る（docs/mekanism.md「ゲームと比べる」）。
import { AssumptionLog } from '../../src/calc/assumptionLog'
import { solveFlow } from '../../src/calc/energyFlow'
import { PROCESSES } from '../../src/calc/mekanism/mkBlocks'
import type { Climate, MkDevice } from '../../src/calc/mekanism/mkDevices'
import { chemicalPerRun, readStacks, readTank } from '../../src/calc/mekanism/mkMachines'
import { evaluateMk, type MkEvaluation } from '../../src/calc/mekanism/mkPower'
import type { MkValues } from '../../src/calc/mekanism/mkValues'
import type { Blueprint } from '../../src/domain/blueprint'
import type { RawNbt } from '../../src/domain/nbt'
import type { Vec3 } from '../../src/domain/vec3'
import type { RecipeBook } from '../../src/io/modpack/recipes'
import type { MkRig } from '../fixtures/mekanism/mkRigs'

/** 置いてから、生データを写す tick */
export const SNAPSHOTS = [20, 60, 300, 400] as const
/** 試験台のワールドは何もないバイオーム。高いと気温が下がるので、低い所に置く */
export const VOID: Climate = { temperature: 0.5, downfall: 0.5, rains: false }
export const RIG_HEIGHT = 60
/** 正午の晴れのまま止める */
export const COMMANDS = ['gamerule doDaylightCycle false', 'gamerule doWeatherCycle false', 'weather clear', 'time set 6000']

export interface MkTerm {
  readonly k: number
  readonly pos: Vec3
  readonly path: string
}
/** terms の合計が、from から to までに change だけ変わる */
export interface MkCheck {
  readonly name: string
  readonly terms: readonly MkTerm[]
  readonly from?: number
  readonly to: number
  readonly change: number
  readonly within?: number
}

/** 一番上の段のキューブが、比べるときまでに出す量 */
const DELIVERED = 256_000 * (SNAPSHOTS[3] - 1)
const ENERGY = 'EnergyContainers[0].stored'
const count = (slot: number): string => `Items[{Slot:${slot}b}].Item.Count`
const energy = (k: number, pos: Vec3): MkTerm => ({ k, pos, path: ENERGY })

export const evaluateRig = (bp: Blueprint, values: MkValues, book: RecipeBook | null): MkEvaluation =>
  evaluateMk({ bp, values, book, mode: 'saved', log: new AssumptionLog(), given: new Map(), climate: VOID, height: RIG_HEIGHT })

export function mekanismChecks(rig: MkRig, values: MkValues, book: RecipeBook): readonly MkCheck[] {
  const bp = rig.fixture.toBlueprint()
  const e = evaluateRig(bp, values, book)
  const made: MkCheck[] = []
  for (const d of e.devices) {
    if (!d.process || rig.once) continue
    const supply = e.supply.get(d)
    const chemical = chemicalOf(d, bp.blockEntityAt(d.pos), book)
    // 材料と電気がなくならない間だけを比べる
    const last = rig.full || d.process.rates.ticks < 100 || (chemical !== null && chemical.mean * (SNAPSHOTS[3] + 20) > chemical.amount) ? 1 : 3
    // 止まっている機械・電気の来ない機械は進まない。始めから電気の入った機械は、進む
    const runs = !d.paused && (supply === 'enough' || supply === 'battery' || (rig.full === true && supply !== undefined))
    if (!runs && (d.paused || supply === 'unreachable' || supply === 'noSource')) made.push(...workChecks(d, false, last))
    if (runs) made.push(...workChecks(d, true, last), ...chemicalChecks(d, chemical, last))
  }
  if (rig.sink) made.push(sinkCheck(rig.sink, e))
  if (rig.stores) {
    // 電気を受ける面につないだ機械は、いっぱいまでたまる
    const d = e.devices.find((x) => x.pos.join() === rig.stores!.join())!
    made.push({ name: `${d.id} にたまった電気`, terms: [energy(1, d.pos)], to: 3, change: e.supply.get(d) === 'unreachable' || e.supply.get(d) === 'noSource' ? 0 : Math.min(d.capacity, DELIVERED), within: d.unknownUse })
  }
  if (rig.full) made.push(...fullChecks(e))
  if (rig.balance) {
    const all = [...e.devices.map((d) => energy(1, d.pos)), ...e.networks.flatMap((n) => n.cables.flatMap((c) => c.cells.map((pos): MkTerm => ({ k: 1, pos, path: 'energy' }))))]
    const change = e.devices.reduce((n, d) => n + d.make - (['enough', 'battery'].includes(e.supply.get(d) ?? '') ? d.use : 0), 0) * (SNAPSHOTS[1] - SNAPSHOTS[0])
    made.push({ name: '電気の合計', terms: all, from: 0, to: 1, change, within: 1 })
  }
  return [...made, ...(rig.checks ?? [])]
}

/** 進んだ tick の数。できた回数と、途中の進み具合から出す */
function workChecks(d: MkDevice, runs: boolean, last: 1 | 3): MkCheck[] {
  const { machine, rates, found } = d.process!
  const { slots } = PROCESSES[machine.process]
  const width = slots.secondary === undefined ? 2 : 3
  const lanes = machine.lanes === null ? [{ output: slots.output, path: 'progress' }] : Array.from({ length: machine.lanes }, (_, i) => ({ output: i * width + 1, path: `progress[${i}]` }))
  return lanes.map(({ output, path }): MkCheck => {
    const job = found.jobs.find((j) => j.lane.output === output)
    const per = job?.recipe.results[0]?.count ?? 1
    const change = runs && job ? SNAPSHOTS[last] - SNAPSHOTS[0] : 0
    return { name: `枠 ${output} の処理が進んだ tick`, terms: [{ k: 1, pos: d.pos, path }, { k: rates.ticks / per, pos: d.pos, path: count(output) }], from: 0, to: last, change }
  })
}

interface Chemical {
  /** 入れ物の中と、変わる物の量の合計 */
  readonly terms: readonly MkTerm[]
  readonly amount: number
  /** 1 tick に使う量の平均 */
  readonly mean: number
}

function chemicalOf(d: MkDevice, data: RawNbt | null, book: RecipeBook): Chemical | null {
  const { machine, rates, found } = d.process!
  const each = found.jobs[0]?.recipe.measured?.chemical?.amount
  if (each === undefined) return null
  const spec = PROCESSES[machine.process]
  const extra = machine.lanes === null ? spec.slots.extra! : machine.lanes * 2
  const stack = readStacks(data).get(extra)
  const from = stack && book.recipes.find((r) => r.type === spec.conversion && r.items.includes(stack.id))
  const per = from ? from.measured!.chemical!.amount / from.measured!.counts[0]! : 0
  return {
    terms: [{ k: 1, pos: d.pos, path: `${spec.tank === 'gas' ? 'GasTanks' : 'InfusionTanks'}[0].stored.amount` }, ...(from ? [{ k: per, pos: d.pos, path: count(extra) }] : [])],
    amount: (readTank(data, spec.tank!)?.amount ?? 0) + per * (stack?.count ?? 0),
    mean: (found.jobs.length * chemicalPerRun(machine, found.jobs[0]!.recipe, rates)!) / rates.ticks,
  }
}

/** 気体・注入物の減り方 */
function chemicalChecks(d: MkDevice, chemical: Chemical | null, last: 1 | 3): MkCheck[] {
  if (!chemical) return []
  const { machine, rates, found } = d.process!
  const each = found.jobs[0]!.recipe.measured!.chemical!.amount
  if (machine.process === 'infusing') {
    // 1 回できるたびに、決まった量が減る
    const used = found.jobs.map((j): MkTerm => ({ k: each / j.recipe.results[0]!.count, pos: d.pos, path: count(j.lane.output) }))
    return [{ name: '注入物と、使った分の合計', terms: [...chemical.terms, ...used], from: 0, to: last, change: 0 }]
  }
  if (machine.process === 'compressing') {
    // 1 回に 200 回分。途中で使った数は usedSoFar にある
    const used = found.jobs.flatMap((j, i): MkTerm[] => [{ k: (200 * each) / j.recipe.results[0]!.count, pos: d.pos, path: count(j.lane.output) }, { k: each, pos: d.pos, path: machine.lanes === null ? 'usedSoFar' : `usedSoFar[${i}]` }])
    return [{ name: '気体と、使った分の合計', terms: [...chemical.terms, ...used], from: 0, to: last, change: 0 }]
  }
  const ticks = SNAPSHOTS[last] - SNAPSHOTS[0]
  // 使う量は 1 tick に 1 度決まり、工場の全部の処理で同じ
  return [{ name: '気体の変化', terms: chemical.terms, from: 0, to: last, change: -chemical.mean * ticks, within: 6 * Math.sqrt(ticks * rates.gas) * found.jobs.length * each }]
}

/** 1 つの受け手に流れ込む量 */
function sinkCheck(pos: Vec3, e: MkEvaluation): MkCheck {
  const i = e.devices.findIndex((d) => d.pos.join() === pos.join())
  const demand = new Array<number>(e.graph.count).fill(0)
  demand[i] = 1e9
  const met = solveFlow(e.graph.edges, e.graph.charged.map((v, k) => (k === i ? 0 : v)), demand).met[i]!
  return { name: 'キューブに入った電気', terms: [energy(1, pos)], from: 2, to: 3, change: met * (SNAPSHOTS[3] - SNAPSHOTS[2]), within: 1 }
}

/** 始めに電気を満たした機械。足りる機械は減らず、届かない機械は使った分だけ減る */
function fullChecks(e: MkEvaluation): MkCheck[] {
  const ticks = SNAPSHOTS[1] - SNAPSHOTS[0]
  const best = solveFlow(e.graph.edges, e.graph.charged, e.devices.map((d) => d.use).concat(new Array<number>(e.graph.count - e.devices.length).fill(0)))
  const made: MkCheck[] = []
  for (const [d, supply] of e.supply) {
    if (d.use === 0) continue
    if (supply === 'enough' || supply === 'battery') made.push({ name: `足りる機械（${d.id}）の電気の変化`, terms: [energy(1, d.pos)], from: 0, to: 1, change: 0, within: d.use })
    if (supply === 'unreachable' || supply === 'noSource') made.push({ name: `届かない機械（${d.id}）の電気の変化`, terms: [energy(1, d.pos)], from: 0, to: 1, change: -d.use * ticks })
  }
  for (const n of e.networks) {
    const users = n.devices.filter((d) => e.supply.has(d) && d.use > 0)
    const lack = users.reduce((s, d) => s + d.use - best.met[e.devices.indexOf(d)]!, 0)
    const taken = n.devices.some((d) => d.kind === 'storage' && d.stored < d.capacity)
    if (!taken && users.some((d) => e.supply.get(d) === 'short') && !users.some((d) => e.supply.get(d) === 'tight')) made.push({ name: '足りない網の機械の電気の変化の合計', terms: users.map((d) => energy(1, d.pos)), from: 0, to: 1, change: -lack * ticks, within: users.reduce((s, d) => s + d.use, 0) })
  }
  return made
}
