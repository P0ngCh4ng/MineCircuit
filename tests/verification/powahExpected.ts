// Powah の試験台の、ゲームと比べる値。アプリの計算（evaluatePw）から作る（docs/powah.md「ゲームと比べる」）。
import { AssumptionLog } from '../../src/calc/assumptionLog'
import { solveFlow } from '../../src/calc/energyFlow'
import { furnaceTicks } from '../../src/calc/furnaceFuel'
import { nbtNumber } from '../../src/calc/nbtValues'
import { PW_TIERS } from '../../src/calc/powah/pwBlocks'
import type { PwDevice } from '../../src/calc/powah/pwDevices'
import { readFluid, readItems } from '../../src/calc/powah/pwItems'
import { evaluatePw, type PwEvaluation } from '../../src/calc/powah/pwPower'
import { FUEL, reactorBurn, reactorMake, REDSTONE, SOLID_COOLANTS, targetTemperature } from '../../src/calc/powah/pwReactor'
import type { PwValues } from '../../src/calc/powah/pwValues'
import type { Blueprint } from '../../src/domain/blueprint'
import type { Vec3 } from '../../src/domain/vec3'
import type { RecipeBook } from '../../src/io/modpack/recipes'
import type { PwRig } from '../fixtures/powah/pwRigs'

/** 置いてから、生データを写す tick */
export const SNAPSHOTS = [100, 300, 700] as const
/** 正午の晴れのまま止める */
export const COMMANDS = ['gamerule doDaylightCycle false', 'gamerule doWeatherCycle false', 'weather clear', 'time set 6000']

export interface PwTerm {
  readonly k: number
  readonly pos: Vec3
  readonly path: string
}
export type PwCheck =
  | { readonly name: string; readonly terms: readonly PwTerm[]; readonly from?: number; readonly to: number; readonly change: number; readonly within?: number }
  | { readonly at: number; readonly pos: Vec3; readonly block: string }
  | { readonly at: number; readonly pos: Vec3; readonly path: string; readonly value: string | number }

const ENERGY = 'energy_stored_main_energy'
const BUFFER = 'energy_stored_buffer'
const term = (pos: Vec3, path = ENERGY): PwTerm => ({ k: 1, pos, path })

export const evaluateRig = (bp: Blueprint, values: PwValues, book: RecipeBook | null): PwEvaluation => evaluatePw({ bp, values, mode: 'saved', log: new AssumptionLog() }, book, new Map())

/** 置いてから t tick までに発電機が作った量。満ちると止まる */
function madeBy(d: PwDevice, t: number): number {
  const life = (d.burning?.lasts ?? Infinity) * 20
  return Math.max(0, Math.min(d.make * Math.min(t, life), d.capacity - d.stored))
}

/** 始めにたまっている電気。枠の物の分も入れる */
const energyAt = (bp: Blueprint, pos: Vec3): number => [...readItems(bp.blockEntityAt(pos)).values()].reduce((n, s) => n + s.energy, nbtNumber(bp.blockEntityAt(pos), ENERGY) ?? 0)

export function powahChecks(rig: PwRig, values: PwValues, book: RecipeBook): readonly PwCheck[] {
  const bp = rig.fixture.toBlueprint()
  const e = evaluateRig(bp, values, book)
  const [from, to] = [1, 2]
  const ticks = SNAPSHOTS[to] - SNAPSHOTS[from]
  const made: PwCheck[] = []
  for (const o of e.orbs.orbs) {
    const at = o.pos.join()
    if (rig.crafts) {
      const result = o.recipe!.results[0]!
      made.push({ at: to, pos: o.pos, path: 'Items[{Slot:0}].id', value: result.item }, { at: to, pos: o.pos, path: 'Items[{Slot:0}].Count', value: result.count })
      const got = o.rods.reduce((n, r) => n + e.received.get(e.devices.find((d) => d.pos.join() === r.join())!)!, 0)
      // 始めの tick では、まだ終わっていない
      if (o.energy / got > SNAPSHOTS[0] + 25) made.push({ name: `オーブ ${at} の途中`, terms: [term(o.pos, BUFFER)], to: 0, change: got * (SNAPSHOTS[0] - 22), within: got * 4 })
      continue
    }
    const rods = o.rods.map((r) => e.devices.find((d) => d.pos.join() === r.join())!)
    if (!o.recipe) {
      if (rods.length > 0) made.push({ name: `動かないオーブ ${at}`, terms: [term(o.pos, BUFFER)], to, change: 0 })
      continue
    }
    const states = rods.map((d) => e.supply.get(d))
    // ためた電気が、比べ終わるまでもつか
    const lasts = rods.every((d) => {
      const n = e.networks.find((x) => x.devices.includes(d))!
      return e.supply.get(d) !== 'battery' || n.stored > (n.use - Math.min(n.make, n.use)) * (SNAPSHOTS[to] + 100)
    })
    if (!lasts) continue
    // 作る量と使う量がちょうど同じだと、ロッドにたまる分だけ遅れる
    const even = e.networks.some((n) => n.use > 0 && n.make >= n.use && n.make < n.use * 1.2)
    if (states.every((s) => s === 'enough' || s === 'battery' || s === 'noSource' || s === 'unreachable')) {
      const rate = rods.reduce((n, d, i) => n + (states[i] === 'enough' || states[i] === 'battery' ? d.use : 0), 0)
      made.push({ name: `オーブ ${at} に入った量`, terms: [term(o.pos, BUFFER)], from, to, change: rate * ticks, within: even ? rate * ticks * 0.1 : rate * 2 })
    } else if (states.every((s) => s === 'short') && e.devices.every((d) => d.capacity !== Infinity && (d.kind !== 'energy_cell' || d.stored === 0) && !(d.ins.length > 0 && d.kind !== 'energizing_rod'))) {
      const rate = rods.reduce((n, d) => n + e.received.get(d)!, 0)
      made.push({ name: `足りないオーブ ${at} に入った量`, terms: [term(o.pos, BUFFER)], from, to, change: rate * ticks, within: rate * ticks * 0.05 })
    }
  }
  const creative = e.devices.some((d) => d.make === Infinity)
  if (rig.balance && !creative) {
    const terms = [...e.devices.flatMap((d) => [term(d.pos), ...[...readItems(bp.blockEntityAt(d.pos))].filter(([, s]) => s.energy > 0).map(([slot]) => term(d.pos, `Items[{Slot:${slot}}].tag.powah_tile_data.${ENERGY}`))]), ...e.orbs.orbs.map((o) => term(o.pos, BUFFER))]
    const change = e.devices.reduce((n, d) => n + madeBy(d, SNAPSHOTS[to]) - madeBy(d, SNAPSHOTS[from]), 0)
    // かまどの燃料と溶岩は、使い切る tick だけ少ない
    const within = e.devices.reduce((n, d) => n + (d.kind === 'furnator' || d.kind === 'magmator' ? 2 * values.rate(`generators.${d.kind}s`, 'generation_rates', d.tier as 'basic') : madeBy(d, SNAPSHOTS[to]) < d.make * SNAPSHOTS[to] ? d.make : 0), 0)
    made.push({ name: '電気の合計', terms, from, to, change, within: Math.max(1, within) })
    // 始めの 2 つの写しの前に燃料を使い切る発電機も、始めからの量で比べる
    made.push({ name: '始めからの電気の合計', terms, to, change: e.devices.reduce((n, d) => n + energyAt(bp, d.pos) + madeBy(d, SNAPSHOTS[to]), 0), within: within + e.devices.reduce((n, d) => n + d.make * 2, 1) })
  }
  for (const pos of rig.sinks ?? []) {
    const i = e.devices.findIndex((d) => d.pos.join() === pos.join())
    const d = e.devices[i]
    // 送信機の上の半分は、電気を持たない
    if (!d) continue
    // この 1 つが、いくらでも受け取るとしたときに届く量
    const supply = Array.from({ length: e.graph.count }, (_, j) => (j < e.devices.length && j !== i && e.devices[j]!.outs.length > 0 && (e.devices[j]!.stored > 0 || e.devices[j]!.make === Infinity) ? Infinity : (e.devices[j]?.make ?? 0)))
    const rate = solveFlow(e.graph.edges, supply, supply.map((_, j) => (j === i ? 1e12 : 0))).met[i]!
    const stores = e.devices.filter((x, j) => j !== i && x.make !== Infinity).reduce((n, x) => n + x.stored, 0)
    const limit = Math.min(d.capacity, e.devices.some((x) => x.make === Infinity) ? Infinity : stores + e.devices.reduce((n, x) => n + madeBy(x, SNAPSHOTS[0]), 0))
    // 置いてから始めの写しまで。容量の小さいブロックは、途中で満ちる
    const at0 = Math.min(limit, rate * (SNAPSHOTS[0] - 1))
    made.push({ name: `${d.kind} に入った量`, terms: [term(pos)], to: 0, change: at0, within: at0 === limit && !creative ? limit * 0.25 : rate * (d.channel || e.devices.some((x) => x.channel) ? 20 : 2) })
  }
  for (const d of e.devices) if (d.kind === 'energy_hopper' && d.stored > 0) made.push({ name: 'ホッパーから減った量', terms: [term(d.pos)], to: 0, change: Math.max(0, d.stored - d.unknownUse * (SNAPSHOTS[0] - 1)), within: d.unknownUse * 2 })
  if (rig.reactor) made.push(...reactorChecks(bp, e.devices.find((d) => d.pos.join() === rig.reactor!.join())!, values))
  return [...made, ...(rig.checks ?? [])]
}

/** 原子炉を 1 tick ずつ進めた、中身の並び */
function reactorChecks(bp: Blueprint, d: PwDevice, values: PwValues): PwCheck[] {
  const data = bp.blockEntityAt(d.pos)
  const tier = d.tier as (typeof PW_TIERS)[number]
  const rate = values.rate('generators.reactors', 'generation_rates', tier)
  const items = new Map([...readItems(data)].map(([slot, s]) => [slot, { id: s.id, count: s.count }]))
  const take = (slot: number): string | null => {
    const s = items.get(slot)
    if (!s || s.count === 0) return null
    s.count--
    return s.id
  }
  const fluid = readFluid(data)
  const cold = fluid ? values.table('coolant_fluids')[fluid.id]! : null
  let [fuel, temperature, energy] = [nbtNumber(data, 'fuel_ticks') ?? 0, 0, d.stored]
  let [carbon, redstone, solid, solidCold] = [0, 0, 0, 0]
  let running = false
  const seen: { fuel: number; temperature: number; energy: number }[] = [{ fuel, temperature, energy }]
  for (let t = 0; t <= SNAPSHOTS[2] + 1; t++) {
    if (!d.paused) {
      const generating = energy < d.capacity && fuel > 0
      if (fuel <= FUEL.refill && take(1)) fuel = Math.min(FUEL.most, fuel + FUEL.each)
      if (carbon <= 0) carbon = furnaceTicks(take(2) ?? '') ?? 0
      if (carbon > 0 && generating) carbon--
      if (redstone <= 0) redstone = REDSTONE[take(3) ?? ''] ?? 0
      if (redstone > 0 && generating && t % 40 === 0) redstone--
      if (solid <= 0) [solid, solidCold] = SOLID_COOLANTS[take(4) ?? ''] ?? [0, 0]
      if (solid > 0 && cold !== null && generating && t % 40 === 0) solid--
      const state = { carbon: carbon > 0, redstone: redstone > 0, fluid: cold, solid: solidCold }
      const target = fuel > 0 ? targetTemperature(state) : 0
      if (temperature < target) temperature++
      if (t % (cold === null ? 5 : solid > 0 ? 1 : 3) === 0 && temperature > target) temperature--
      if (generating) {
        const now = { ...state, fuel, temperature }
        if (running) fuel = Math.max(0, fuel - reactorBurn(now, PW_TIERS.indexOf(tier)))
        energy = Math.min(d.capacity, energy + reactorMake({ ...now, fuel }, rate))
      }
      running = generating
    }
    seen.push({ fuel, temperature, energy })
  }
  return [0, 1, 2].flatMap((k): PwCheck[] => {
    const now = seen[SNAPSHOTS[k]!]!
    return [
      { name: '原子炉の燃料', terms: [term(d.pos, 'fuel_ticks')], to: k, change: now.fuel, within: 3 },
      { name: '原子炉の温度', terms: [term(d.pos, 'temperature_ticks')], to: k, change: now.temperature, within: 2 },
      { name: '原子炉の電気', terms: [term(d.pos)], to: k, change: now.energy, within: rate * 2 },
    ]
  })
}
