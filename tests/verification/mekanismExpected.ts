// Mekanism の試験台の、ゲームと比べる値。アプリの計算（evaluateMk）から作る（docs/mekanism.md「ゲームと比べる」）。
import { IGNITION, peakOf } from '../../src/calc/mekanism/mkFusion'
import type { Beam } from '../../src/calc/mekanism/mkLasers'
import { AssumptionLog } from '../../src/calc/assumptionLog'
import { solveFlow } from '../../src/calc/energyFlow'
import { contentOf, usedPerSecond } from '../../src/calc/mekanism/mkFlux'
import { PROCESSES } from '../../src/calc/mekanism/mkBlocks'
import { evaluatePipes } from '../../src/calc/mekanism/mkPipes'
import type { Climate, DeviceContext, MkDevice } from '../../src/calc/mekanism/mkDevices'
import { chemicalPerRun, nbtEntries, readStacks, readTank } from '../../src/calc/mekanism/mkMachines'
import { evaluateMk, type MkEvaluation } from '../../src/calc/mekanism/mkPower'
import { towerRuns } from '../../src/calc/mekanism/mkThermal'
import type { MkValues } from '../../src/calc/mekanism/mkValues'
import type { Blueprint } from '../../src/domain/blueprint'
import type { RawNbt } from '../../src/domain/nbt'
import type { Vec3 } from '../../src/domain/vec3'
import type { RecipeBook } from '../../src/io/modpack/recipes'
import { nbtCompound, nbtNumber, nbtString } from '../../src/calc/nbtValues'
import { TANK_KEYS } from '../fixtures/mekanism/mkBuild'
import type { MkRig } from '../fixtures/mekanism/mkRigs'

/** 置いてから、生データを写す tick */
export const SNAPSHOTS = [20, 60, 300, 400] as const
/** 1 tick に何回もする機械は、すぐに材料がなくなる。早い tick でも比べる（組 fast） */
export const FAST_SNAPSHOTS = [3, 5, 300, 400] as const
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
  /** この時点に、この位置にあるブロック。terms の代わりに比べる */
  readonly block?: string
  readonly at?: number
  readonly pos?: Vec3
}

/** 一番上の段のキューブが、比べるときまでに出す量 */
const DELIVERED = 256_000 * (SNAPSHOTS[3] - 1)
const ENERGY = 'EnergyContainers[0].stored'
const count = (slot: number): string => `Items[{Slot:${slot}b}].Item.Count`
const energy = (k: number, pos: Vec3): MkTerm => ({ k, pos, path: ENERGY })

export const evaluateRig = (bp: Blueprint, values: MkValues, book: RecipeBook | null, rates: ReadonlyMap<string, number> = new Map()): MkEvaluation =>
  evaluateMk({ ...contextOf(bp, values, book), rates })
const contextOf = (bp: Blueprint, values: MkValues, book: RecipeBook | null): DeviceContext => ({ bp, values, book, mode: 'saved', log: new AssumptionLog(), given: new Map(), climate: VOID, height: RIG_HEIGHT })

export function mekanismChecks(rig: MkRig, values: MkValues, book: RecipeBook, snapshots: readonly number[] = SNAPSHOTS): readonly MkCheck[] {
  const bp = rig.fixture.toBlueprint()
  const e = evaluateRig(bp, values, book, rig.rates)
  const made: MkCheck[] = []
  if (rig.drain) {
    const at = rig.drain.join()
    const id = bp.get(rig.drain)!.id.path
    const kind = id.endsWith('fluid_tank') ? 'fluid' : (rig.drainKind ?? 'gas')
    const { feeds } = evaluatePipes(contextOf(bp, values, book), e.devices, rig.drain)
    const got = feeds.filter((f) => f.device === null && f.kind === kind).reduce((n, f) => n + f.got, 0)
    made.push({ name: `タンク ${at} に入った量`, terms: [{ k: 1, pos: rig.drain, path: `${TANK_KEYS[kind][0]}[{Tank:0b}].stored.${TANK_KEYS[kind][2]}` }], from: 0, to: 1, change: got * (snapshots[1]! - snapshots[0]!) })
  }
  if (rig.heat) {
    for (const n of e.heat.at.values()) made.push({ name: `${n.id} の熱`, terms: [{ k: 1, pos: n.pos, path: 'HeatCapacitors[0].stored' }], from: 1, to: 3, change: 0, within: Math.max(0.5, n.over * n.capacity * 0.001) })
  }
  if (rig.collects) made.push(thermalCheck(bp, rig.collects, e, values))
  if (rig.shapes) made.push(...shapeChecks(bp, e))
  if (rig.reactor) made.push(...reactorChecks(rig.reactor, e))
  if (rig.laser) made.push(...laserChecks(rig.laser, bp, e))
  if (rig.sps) made.push(...spsChecks(rig.sps, e, values))
  if (rig.water) made.push(waterCheck(rig.water, e, values))
  if (rig.items) made.push(...itemChecks(bp, e))
  if (rig.flows) {
    const runs = e.devices.flatMap((d) => (d.id === 'isotopic_centrifuge' ? [d] : []))
    // 2 台で分けるときは、合計だけが決まる
    const rate = runs.reduce((n, d) => n + e.pipes.share.get(d)! * d.flux!.rates.times, 0)
    made.push({ name: '遠心分離機のできた量', terms: runs.map((d) => ({ k: 1, pos: d.pos, path: 'GasTanks[{Tank:1b}].stored.amount' })), from: 0, to: 1, change: rate * (snapshots[1]! - snapshots[0]!), within: 1 })
  }
  for (const d of e.devices) {
    if (rig.flows || rig.piped) continue
    if (d.flux) made.push(...fluxChecks(d, e, bp.blockEntityAt(d.pos), snapshots, rig.once === true, values.get('general.auto_eject.dumpExcessKeepRatio')))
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
  if (rig.sink) made.push(rig.boils ? boiled(sinkCheck(rig.sink, e), e.turbines[0]!.fed) : sinkCheck(rig.sink, e))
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

const isVanilla = (bp: Blueprint, pos: Vec3): boolean => bp.get(pos)!.id.namespace === 'minecraft'
const itemTerm = (bp: Blueprint, pos: Vec3, id: string): MkTerm => ({ k: 1, pos, path: isVanilla(bp, pos) ? `Items[{id:"${id}"}].Count` : `Items[{Item:{id:"${id}"}}].Item.Count` })
function itemCount(bp: Blueprint, pos: Vec3, id: string): number {
  const data = bp.blockEntityAt(pos)
  if (!isVanilla(bp, pos)) return [...readStacks(data).values()].filter((s) => s.id === id).reduce((n, s) => n + s.count, 0)
  return nbtEntries(data, 'Items').filter((e) => nbtString(e, 'id') === id).reduce((n, e) => n + nbtNumber(e, 'Count')!, 0)
}

/** 物が、計算した行き先に全部着いたか。行き先のない物は動かない */
export function itemChecks(bp: Blueprint, e: MkEvaluation): MkCheck[] {
  const made: MkCheck[] = []
  /** 出どころと物 → 1 番近い行き先。同じ近さなら全部 */
  const moved = new Map<string, { readonly from: Vec3; readonly id: string; readonly to: Map<string, Vec3> }>()
  const gone = new Set<string>()
  const kept = new Set<string>()
  for (const f of e.items.flows) {
    for (const { id, ends, least = 1 } of f.items) {
      if (itemCount(bp, f.from, id) < least) continue
      // 気体などに変わる物は、枠からすぐになくなる
      if (ends[0]?.extra || e.items.voids.some((v) => v.join() === ends[0]?.pos.join())) gone.add(`${id} ${ends[0]!.pos.join()}`)
      const k = `${f.from.join()} ${id}`
      // 搬出機から出ない物は、QIO の中に残る
      if (f.importer && ends.length === 0) {
        kept.add(k)
        continue
      }
      if (!moved.has(k)) moved.set(k, { from: f.from, id, to: new Map() })
      for (const x of ends) if (f.sorter?.turns || x.cost === ends[0]!.cost && x.length === ends[0]!.length) moved.get(k)!.to.set(x.pos.join(), x.pos)
    }
  }
  const held: { readonly pos: Vec3; readonly id: string }[] = []
  bp.forEachBlock((pos) => {
    for (const entry of nbtEntries(bp.blockEntityAt(pos), 'Items')) held.push({ pos, id: nbtString(entry, 'id') ?? nbtString(nbtCompound(entry, 'Item'), 'id')! })
  })
  const into = new Map<string, { terms: MkTerm[]; change: number }>()
  for (const { pos, id } of held) {
    const to = [...(moved.get(`${pos.join()} ${id}`)?.to.values() ?? [])]
    const n = itemCount(bp, pos, id)
    if (kept.has(`${pos.join()} ${id}`)) {
      made.push({ name: `QIO に入った ${id}`, terms: [itemTerm(bp, pos, id)], to: 3, change: 0 })
      continue
    }
    if (to.length > 0) {
      made.push({ name: `${pos.join()} に残った ${id}`, terms: [itemTerm(bp, pos, id)], to: 3, change: 0 })
      const k = `${id} ${to.map((p) => p.join()).sort().join(' ')}`
      const old = into.get(k) ?? { terms: to.map((p) => itemTerm(bp, p, id)), change: 0 }
      into.set(k, { ...old, change: old.change + n })
    } else if (![...into.values()].some((v) => v.terms.some((t) => t.pos.join() === pos.join()))) made.push({ name: `動かない ${id}（${pos.join()}）`, terms: [itemTerm(bp, pos, id)], from: 0, to: 3, change: 0, within: [...moved.values()].some((m) => m.id === id && m.to.has(pos.join())) ? 64 : 0 })
  }
  for (const [k, { terms, change }] of into) if (!gone.has(k)) made.push({ name: `届いた ${k}`, terms, to: 3, change: change + terms.reduce((n, t) => n + itemCount(bp, t.pos, k.split(' ')[0]!), 0) })
  return made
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

/** 気体・液体を使う機械の、入れ物と枠の中身。動かないなら始めのまま、動くなら回数に合う */
function fluxChecks(d: MkDevice, e: MkEvaluation, data: RawNbt | null, snapshots: readonly number[], once: boolean, keep: number): MkCheck[] {
  const { machine, rates, found } = d.flux!
  const supply = e.supply.get(d)
  // 足りない電気を分け合う機械の速さは決まらない
  if (supply === 'short' || supply === 'tight') return []
  const fed = supply === undefined || supply === 'enough' || supply === 'battery' || d.stored > 0
  const runs = !d.paused && fed && found.recipe !== null
  const stacks = readStacks(data)
  const back = machine.twoWay === true && found.recipe?.flux!.back?.inputs === found.inputs
  const [ins, outs] = back ? [machine.outputs, machine.inputs] : [machine.inputs, machine.outputs]
  const LISTS = Object.fromEntries(Object.entries(TANK_KEYS).map(([k, [list, , amount]]) => [k, (i: number): string => `${list}[{Tank:${i}b}].stored.${amount}`]))
  const at = (pos: Vec3, path: string): MkTerm => ({ k: 1, pos, path })
  const dumped = (i: number): boolean => machine.dumps !== undefined && (nbtNumber(data, machine.dumps[i]!) ?? 0) !== 0
  if (!runs) {
    const kept = [...ins, ...outs.filter((_, i) => !dumped(i))]
    const tanks = kept.flatMap((t) => Object.entries(t.at).map(([k, i]): MkCheck => ({ name: `動かない機械の ${k} ${i}`, terms: [at(d.pos, LISTS[k]!(i))], to: 3, change: ((c) => (c?.kind === k ? c.amount : 0))(contentOf(data, { at: { [k]: i }, capacity: 0 })) })))
    const slots = Object.entries(machine.slots ?? {}).filter(([k]) => k !== 'extra').map(([, i]): MkCheck => ({ name: `動かない機械の枠 ${i}`, terms: [at(d.pos, count(i))], to: 3, change: stacks.get(i)?.count ?? 0 }))
    return [...tanks, ...slots]
  }
  const recipe = found.recipe!
  const { slots = {} } = machine
  interface Flow { readonly name: string; readonly path: string; readonly start: number; readonly per: number; readonly limit: number }
  const flows: Flow[] = []
  found.inputs.forEach((want, i) => {
    const start = contentOf(data, ins[i]!)?.amount ?? 0
    // 物から変わる気体・1 tick ごとに使う気体は、回数と合わない
    if (!machine.perTick) flows.push({ name: `使う ${want.id}`, path: LISTS[want.kind]!(ins[i]!.at[want.kind]!), start, per: -want.amount, limit: start / want.amount })
  })
  found.outputs.forEach((made, i) => {
    const start = contentOf(data, outs[i]!)?.amount ?? 0
    if (!dumped(i)) flows.push({ name: `できる ${made.id}`, path: LISTS[made.kind]!(outs[i]!.at[made.kind]!), start, per: made.amount, limit: (outs[i]!.capacity - start) / made.amount })
  })
  if (slots.input !== undefined) {
    const start = stacks.get(slots.input)!.count
    flows.push({ name: '使う物', path: count(slots.input), start, per: -recipe.measured!.counts[0]!, limit: start / recipe.measured!.counts[0]! })
  }
  for (const r of recipe.results) {
    const start = stacks.get(slots.output!)?.count ?? 0
    flows.push({ name: 'できる物', path: count(slots.output!), start, per: r.count, limit: (64 - start) / r.count })
  }
  // 両方とも、あふれた分だけ捨てる設定（1）なら、両方が残す量に届くまで動く
  if (machine.dumps?.every((k) => nbtNumber(data, k) === 1)) {
    const kept = found.outputs.map((o, i) => Math.ceil((outs[i]!.capacity * keep - (contentOf(data, outs[i]!)?.amount ?? 0)) / o.amount))
    flows[0] = { ...flows[0]!, limit: Math.min(flows[0]!.limit, Math.max(...kept)) }
  }
  const limit = Math.floor(Math.min(...flows.map((f) => f.limit)))
  const perTick = rates.times / rates.ticks
  const made: MkCheck[] = []
  if (!once && rates.most !== undefined) {
    // 電気がたまるほど速くなる。1 tick ずつ進めて数える。置いてから動き出すまでに 1 tick かかる
    const income = supply === 'noSource' ? 0 : 256_000
    let [stored, steps] = [d.stored, 0]
    const seen = Array.from({ length: snapshots[1]! + 1 }, () => {
      stored = Math.min(stored + income, rates.capacity)
      const n = Math.max(Math.trunc(Math.sqrt(stored / rates.power)), 1)
      if (stored >= n * rates.power) [stored, steps] = [stored - n * rates.power, steps + n]
      // 材料がなくなると止まる
      return Math.min(steps, limit * rates.ticks)
    })
    const f = flows.at(-1)!
    return [{ name: '進んだ tick', terms: [at(d.pos, 'progress'), { k: rates.ticks / f.per, pos: d.pos, path: f.path }], from: 0, to: 1, change: seen[snapshots[1]! - 2]! - seen[snapshots[0]! - 2]!, within: 3 }]
  }
  const last = [3, 1].find((k) => perTick * (snapshots[k]! + 2) <= limit)
  if (last !== undefined && !once) {
    const ticks = snapshots[last]! - snapshots[0]!
    // 1 tick より長い機械は、途中の進み具合を足す
    const term = (f: Flow): MkTerm[] => [{ k: rates.ticks / f.per, pos: d.pos, path: f.path }, ...(rates.ticks > 1 && machine.power ? [at(d.pos, 'progress')] : [])]
    for (const f of flows) made.push({ name: f.name, terms: term(f), from: 0, to: last, change: ticks * rates.times, ...(machine.power || rates.ticks === 1 ? {} : { within: rates.ticks }) })
    if (machine.perTick && contentOf(data, ins[0]!)) {
      const mean = (usedPerSecond(machine, found.inputs[0]!.amount, rates) / 20) * ticks
      made.push({ name: '溶解の気体', terms: [at(d.pos, LISTS.gas!(0))], from: 0, to: last, change: -mean, within: 6 * Math.sqrt(mean * found.inputs[0]!.amount) + 1 })
    }
    if (machine.power && e.devices.length <= 2) made.push({ name: '電気の合計', terms: e.devices.map((x) => energy(1, x.pos)), from: 0, to: last, change: -d.use * ticks, within: 1 })
  }
  // 材料がなくなるか、出口が詰まるまで動く
  const gas = machine.perTick ? contentOf(data, ins[0]!)?.amount ?? 0 : Infinity
  const lasts = machine.perTick === undefined || gas >= (usedPerSecond(machine, found.inputs[0]!.amount, rates) / 20) * (limit / perTick) * 1.5
  if (once || (perTick * (snapshots[3]! - 10) >= limit && lasts)) for (const f of flows) made.push({ name: `${f.name}（止まったあと）`, terms: [at(d.pos, f.path)], to: 3, change: f.start + f.per * limit })
  return made
}

/** ほかの蒸気はないので、届かなければ動かない */
const boiled = (c: MkCheck, fed: boolean): MkCheck => (fed ? { ...c, within: c.change / 100 } : { ...c, change: 0 })

/** 1 つの受け手に流れ込む量 */
function sinkCheck(pos: Vec3, e: MkEvaluation): MkCheck {
  const i = e.devices.findIndex((d) => d.pos.join() === pos.join())
  const demand = new Array<number>(e.graph.count).fill(0)
  demand[i] = 1e9
  const met = solveFlow(e.graph.edges, e.graph.charged.map((v, k) => (k === i ? 0 : v)), demand).met[i]!
  return { name: 'キューブに入った電気', terms: [energy(1, pos)], from: 2, to: 3, change: met * (SNAPSHOTS[3] - SNAPSHOTS[2]), within: 1 }
}

/** 温まる途中の蒸発塔かボイラーを 1 tick ずつ進めて、できる量を数える */
function thermalCheck(bp: Blueprint, pos: Vec3, e: MkEvaluation, values: MkValues): MkCheck {
  const ambient = 300 + 25 * (VOID.temperature - 0.8)
  const [tower] = e.thermal.towers
  const [boiler] = e.thermal.boilers
  let [t, pending, made] = [ambient, 0, 0]
  const seen: number[] = []
  for (let tick = 0; tick <= SNAPSHOTS[3]; tick++) {
    if (tower) {
      const height = tower.size[1]
      const gain = tower.solars * values.get('general.thermal_evaporation.solarMultiplier') + tower.heat / (height * values.get('general.thermal_evaporation.heatCapacity'))
      t += gain - values.get('general.thermal_evaporation.heatDissipation') * Math.sqrt(Math.max(0, t - ambient))
      const speed = ((Math.min(3000, t) - 300) * values.get('general.thermal_evaporation.tempMultiplier') * height) / 18
      made += towerRuns(speed)
    } else if (boiler && boiler.outlets.length > 0) {
      const capacity = 50 * boiler.walls.length
      t += (boiler.heat + pending) / capacity - (t - ambient) / 110_001
      const most = Math.min((t - 373.15) * capacity * values.get('general.boilerWaterConductivity'), values.get('general.superheatingHeatTransfer') * boiler.elements)
      const steam = t >= 373.15 ? Math.floor((0.2 * most) / values.get('general.energy_conversion.maxEnergyPerSteam')) : 0
      pending = (-steam * values.get('general.energy_conversion.maxEnergyPerSteam')) / 0.2
      made += steam
    }
    // 塩水のタンクは、いっぱいになると止まる
    seen.push(tower ? Math.min(made, 256_000) : made)
  }
  // 組み上がってつながるまでに 10 tick ほど、太陽を見つけるまでに 30 tick ほどかかる
  const late = (n: number): number => seen[SNAPSHOTS[3] - n]! - seen[SNAPSHOTS[2] - n]!
  const wait = tower?.solars ? 40 : 14
  return { name: 'できた量', terms: [{ k: 1, pos, path: bp.get(pos)!.id.path.endsWith('fluid_tank') ? 'FluidTanks[0].stored.Amount' : 'GasTanks[0].stored.amount' }], from: 2, to: 3, change: (late(4) + late(wait)) / 2, within: Math.abs(late(4) - late(wait)) / 2 + 3 * (seen[SNAPSHOTS[3]]! - seen[SNAPSHOTS[3] - 1]!) }
}

/** 炉から出たもの。廃棄物の樽では、20 tick に 1 mB が消える。組み上がらなければ、何も出ない */
function reactorChecks({ coolant, waste, steam, power, lamp }: NonNullable<MkRig['reactor']>, e: MkEvaluation): MkCheck[] {
  const [fission] = e.fissions
  const [fusion] = e.fusions
  const gas = (name: string, pos: Vec3, perTick: number, [from, to] = [2, 3], within = 0.005): MkCheck => {
    const change = perTick * (SNAPSHOTS[to]! - SNAPSHOTS[from]!)
    return { name, terms: [{ k: 1, pos, path: 'GasTanks[0].stored.amount' }], from, to, change, within: 1 + change * within }
  }
  return [
    ...(coolant ? [gas('熱くなった冷却材', coolant, fission?.coolant ?? 0)] : []),
    ...(waste ? [gas('廃棄物', waste, fission ? fission.rate - 0.05 : 0)] : []),
    ...(steam && !fusion ? [gas('ボイラーの蒸気', steam, e.thermal.boilers[0]?.rate ?? 0)] : []),
    // タンクかキューブがいっぱいになる前の、始めの 40 tick
    ...(steam && fusion && fusion.steam * SNAPSHOTS[1] < 8_000_000 ? [gas('核融合炉の蒸気', steam, fusion.steam, [0, 1], 0.02)] : []),
    ...(power ? [{ name: '核融合炉の電気', terms: [energy(1, power)], from: 0, to: 1, change: fusion?.outlets.length && fusion.device.doors!.some((d) => d.eject.includes('east')) ? fusion.device.make * (SNAPSHOTS[1] - SNAPSHOTS[0]) : 0, within: (fusion?.device.make ?? 0) * 0.5 }] : []),
    ...(lamp ? [{ name: '壊れ始める温度', terms: [], to: 3, change: 0, block: `minecraft:redstone_lamp[lit=${fission!.temperature >= 1200}]`, at: 3, pos: lamp }] : []),
  ]
}

/** 最後の増幅器がためる量と、当たったブロックが壊れたか */
function laserChecks({ held, block, fuel }: NonNullable<MkRig['laser']>, bp: Blueprint, e: MkEvaluation): MkCheck[] {
  const into = (pos: Vec3): readonly Beam[] => e.lasers.filter((b) => b.target?.pos.join() === pos.join() && b.target.use === 'receive')
  const gone = (pos: Vec3): boolean => e.lasers.some((b) => b.fired > 0 && b.target?.use === 'dig' && b.target.pos.join() === pos.join())
  return [
    ...(held ? [{ name: '増幅器がためた量', terms: [energy(1, held)], from: 1, to: 2, change: into(held).reduce((n, b) => n + b.fired, 0) * (SNAPSHOTS[2] - SNAPSHOTS[1]), within: into(held).reduce((n, b) => n + (b.period > 1 ? b.shot * 1.5 : 0), 1) }] : []),
    // 点火すると、燃料が減る
    ...(fuel ? [{ name: '炉が使った燃料', terms: [{ k: 1, pos: fuel.tank, path: 'GasTanks[0].stored.amount' }], from: 2, to: 3, change: peakOf(fuel.shot, fuel.period, e.fusions[0]!.out) >= IGNITION ? (-e.fusions[0]!.rate / 2) * (SNAPSHOTS[3] - SNAPSHOTS[2]) : 0, within: 1 }] : []),
    ...(block ? [{ name: '当たったブロック', terms: [], to: 3, change: 0, block: gone(block) ? 'minecraft:air' : bp.get(block)!.id.toString(), at: 3, pos: block }] : []),
  ]
}

/** 減ったポロニウムと、できた反物質 */
function spsChecks({ from, to }: NonNullable<MkRig['sps']>, e: MkEvaluation, values: MkValues): MkCheck[] {
  const [power = 0] = e.sps.values()
  const used = (power / values.get('general.sps.energyPerInput')) * (SNAPSHOTS[3] - SNAPSHOTS[2])
  const at = (pos: Vec3): MkTerm[] => [{ k: 1, pos, path: 'GasTanks[0].stored.amount' }]
  return [
    { name: '減ったポロニウム', terms: at(from), from: 2, to: 3, change: -used, within: 2 },
    { name: 'できた反物質', terms: at(to), from: 2, to: 3, change: used / values.get('general.sps.inputPerAntimatter'), within: 1 },
  ]
}

/** 決まった量の蒸気を 1 tick ずつ使って、戻る水を数える */
function waterCheck(tanks: readonly Vec3[], e: MkEvaluation, values: MkValues): MkCheck {
  let [stock, inside, water] = [e.pipes.stores.find((s) => s.content?.kind === 'gas')!.content!.amount, 0, 0]
  const [turbine] = e.turbines
  const seen: number[] = []
  for (let tick = 0; tick <= SNAPSHOTS[3]; tick++) {
    if (turbine) {
      const into = Math.min(stock, turbine.steam - inside, values.get('tier.chemical_tanks.ultimateOutput'))
      ;[stock, inside] = [stock - into, inside + into]
      const used = Math.floor((Math.min(inside, turbine.most) * inside) / turbine.steam)
      inside -= used
      water += Math.min(used, turbine.condensed)
    }
    seen.push(water)
  }
  const late = (n: number): number => seen[SNAPSHOTS[3] - n]!
  return { name: '戻った水', terms: tanks.map((pos) => ({ k: 1, pos, path: 'FluidTanks[0].stored.Amount' })), to: 3, change: late(8), within: late(0) - late(16) }
}

/** 誘導マトリクスのセルにたまる電気と、タンクから入れ物へ出た残り。組み上がらなければ、どちらも変わらない */
function shapeChecks(bp: Blueprint, e: MkEvaluation): MkCheck[] {
  const made: MkCheck[] = []
  const cells: Vec3[] = []
  bp.forEachBlock((pos, { id }) => void (id.path.endsWith('_induction_cell') && cells.push(pos)))
  if (cells.length > 0) {
    const [matrix] = e.shapes.matrices
    const [start, room] = matrix ? [matrix.device.stored, matrix.device.capacity] : [0, 0]
    const into = matrix ? Math.min(sinkCheck(matrix.device.pos, e).change, matrix.device.ejectRate * (SNAPSHOTS[3] - SNAPSHOTS[2])) : 0
    const terms = cells.map((p) => energy(1, p))
    if (matrix && room - start < 1e6) made.push({ name: 'セルに満ちた電気', terms, to: 3, change: room, within: 1 })
    else made.push({ name: 'セルに入った電気', terms, from: 2, to: 3, change: into, within: 1 })
  }
  for (const s of e.pipes.stores) {
    if (!s.content || s.rate === 0) continue
    const [tank] = e.shapes.tanks
    const room = tank?.valves.length ? (s.content.kind === 'fluid' ? tank.fluid : tank.chemical) : 0
    const [list, , amount] = TANK_KEYS[s.content.kind]
    made.push({ name: 'タンクに残った量', terms: [{ k: 1, pos: s.pos, path: `${list}[0].stored.${amount}` }], to: 3, change: Math.max(0, s.content.amount - room) })
  }
  return made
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
