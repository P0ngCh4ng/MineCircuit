// ケーブルの網と、隣り合うブロックの電気のやりとり（docs/mekanism.md「電気の流れ」）。

import type { Blueprint } from '../../domain/blueprint'
import type { BlockState } from '../../domain/blockState'
import { DIRECTIONS, directionVector, oppositeDirection, type Direction } from '../../domain/direction'
import { addVec3, type Vec3 } from '../../domain/vec3'
import { crowdedAt, groups, reachable, solveFlow, type EnergyEdge } from '../energyFlow'
import { nbtNumber, nbtString } from '../nbtValues'
import { CABLES, isMekanism, POWER_PORTS } from './mkBlocks'
import { evaluateHeat, type HeatEvaluation } from './mkHeat'
import { arrivals, evaluateItems, type ItemEvaluation } from './mkItems'
import { evaluatePipes, type PipeEvaluation } from './mkPipes'
import { evaluateShapes, type ShapeEvaluation } from './mkMatrix'
import { evaluateThermal, heatSinks, type ThermalEvaluation } from './mkThermal'
import { evaluateTurbines, type Spinning } from './mkTurbine'
import { withFoods } from './mkFoods'
import { evaluateLasers, type Beam } from './mkLasers'
import { evaluateFissions, SODIUM_HEAT, type Burning } from './mkFission'
import { evaluateFusions, spsPower, type Fusing } from './mkFusion'
import { doorsOf, powered, readDevice, type DeviceContext, type GivenItems, type MkDevice } from './mkDevices'

/** つながったケーブルの網（MK-CABLE-NET） */
export interface CableNet {
  readonly cells: readonly Vec3[]
  /** 1 tick に流れる上限。ケーブルの容量の合計（MK-CABLE-RATE） */
  readonly capacity: number
  readonly stored: number
  /** 量の分からない電気の口につながっている面の数 */
  readonly outside: number
}

/** 機械が、使う量の電気を受け取れるか。tight は、量は足りるが、受け取る順によっては届かない。filling は、ほかのエネルギーキューブが満ちるまでは、足りないことがある */
export type Supply = 'enough' | 'tight' | 'filling' | 'battery' | 'short' | 'unreachable' | 'noSource'

/** 電気をやりとりするまとまり1つ */
export interface MkNetwork {
  readonly devices: readonly MkDevice[]
  readonly cables: readonly CableNet[]
  readonly make: number
  readonly use: number
  readonly unknownUse: number
  readonly stored: number
}

export interface MkEvaluation {
  readonly devices: readonly MkDevice[]
  readonly networks: readonly MkNetwork[]
  readonly supply: ReadonlyMap<MkDevice, Supply>
  /** 熱の導体と加熱器 */
  readonly heat: HeatEvaluation
  /** 液体のパイプと気体の管 */
  readonly pipes: PipeEvaluation
  /** 組み立てる形 */
  readonly shapes: ShapeEvaluation
  /** 蒸発塔とボイラーの、つり合ったあと */
  readonly thermal: ThermalEvaluation
  /** 蒸気タービン */
  readonly turbines: readonly Spinning[]
  readonly fissions: readonly Burning[]
  readonly fusions: readonly Fusing[]
  readonly lasers: readonly Beam[]
  /** SPS が受ける電気 */
  readonly sps: ReadonlyMap<MkDevice, number>
  /** 物の輸送管と自動の搬出 */
  readonly items: ItemEvaluation
  /** 1 tick に受け取れる量（平均）。使う量の分かる機械だけ */
  readonly received: ReadonlyMap<MkDevice, number>
  /** 電気の道。devices の番号のあとに、出す口と、網の入口と出口が並ぶ */
  readonly graph: { readonly count: number; readonly edges: readonly EnergyEdge[]; readonly charged: readonly number[] }
}

/** 面ごとのつなぎ方。番号は生データの `connection<面>` の値（MK-CABLE-SIDE） */
const [NORMAL, PUSH, PULL, NONE] = [0, 1, 2, 3]

interface Cable {
  readonly pos: Vec3
  readonly capacity: number
  readonly stored: number
  readonly side: (d: Direction) => number
}

const key = (p: Vec3): string => p.join(',')

/** 機械を読む。輸送管で届く物があれば、それで動くかを調べ直す。届く物が増えなくなるまで繰り返す（MK-ITEM-FEED） */
function devicesOf(ctx: DeviceContext, heat: HeatEvaluation): { readonly devices: readonly MkDevice[]; readonly items: ItemEvaluation } {
  const found: (readonly [Vec3, BlockState])[] = []
  ctx.bp.forEachBlock((pos, state) => {
    if (isMekanism(state.id.namespace)) found.push([pos, state])
  })
  let given: ReadonlyMap<string, GivenItems> = ctx.given
  const size = (m: ReadonlyMap<string, GivenItems>): number => [...m.values()].reduce((n, g) => n + Object.keys(g).length, 0)
  for (;;) {
    const devices = found.flatMap(([pos, state]) => readDevice({ ...ctx, given }, pos, state, ctx.bp.blockEntityAt(pos), heat) ?? [])
    const items = evaluateItems(ctx, devices)
    const next = new Map(given)
    for (const [at, a] of arrivals(items, devices)) {
      const old = given.get(at)
      // 利用者が付けた仮の物を先に使う
      next.set(at, old && !old.fills ? old : { ...a, ...old })
    }
    if (size(next) === size(given)) return { devices, items }
    given = next
  }
}

export function evaluateMk(given: DeviceContext): MkEvaluation {
  const ctx = given.book ? { ...given, book: withFoods(given.book) } : given
  const { bp, values, log } = ctx
  const shapes = evaluateShapes(ctx)
  const heat = evaluateHeat(ctx, heatSinks(bp, shapes))
  const { devices: single, items } = devicesOf(ctx, heat)
  const reactors = evaluateFissions(ctx, shapes.fissions, shapes.boilers.map((b) => ({ valves: b.inlets })))
  const fissions = reactors.map((r) => r.burning)
  // 熱いナトリウムは、つながったボイラーで等しく分ける（MK-SODIUM）
  const hot = new Map<number, number>()
  for (const { burning, boilers } of reactors) for (const i of boilers) hot.set(i, (hot.get(i) ?? 0) + (burning.coolant * SODIUM_HEAT) / boilers.size)
  const thermal = evaluateThermal(ctx, shapes, heat.given, single, hot)
  const fusions = evaluateFusions(ctx, shapes.fusions)
  const turbines = evaluateTurbines(ctx, shapes.turbines, [
    ...thermal.boilers,
    ...fissions.flatMap((f) => (f.sodium ? [] : [{ rate: f.coolant, outlets: f.modes.output_coolant }])),
    ...fusions.map((f) => ({ rate: f.steam, outlets: f.outlets })),
  ])
  const devices = [...single, ...shapes.matrices.map((m) => m.device), ...turbines.map((t) => t.device), ...fusions.map((f) => f.device), ...shapes.sps.map((s) => s.device)]
  const cables = new Map<string, Cable>()
  bp.forEachBlock((pos, state) => {
    if (!isMekanism(state.id.namespace)) return
    const data = bp.blockEntityAt(pos)
    const tier = CABLES[state.id.path]
    if (tier) {
      // 赤石に反応する設定のケーブルは、信号があるとどこにもつながらない（MK-CABLE-REDSTONE）
      const cut = nbtNumber(data, 'redstone') === 1 && powered(ctx, pos)
      cables.set(key(pos), {
        pos,
        capacity: values.get(`tier.transmitters.energy.${tier}Capacity`),
        stored: Number(nbtString(data, 'energy') ?? 0),
        side: (d) => (cut ? NONE : (nbtNumber(data, `connection${DIRECTIONS.indexOf(d)}`) ?? NORMAL)),
      })
      return
    }
  })
  const deviceAt = new Map(devices.flatMap((d, i) => doorsOf(d).map((o) => [key(o.pos), i] as const)))
  // 電気を受ける口
  const ports = devices.flatMap((device, to) => doorsOf(device).flatMap(({ pos, input }) => input.map((d) => ({ to, d, pos }))))
  const portAt = new Map(ports.map((p) => [`${key(p.pos)} ${p.d}`, p.to]))
  const nets: CableNet[] = []
  const netAt = new Map<string, number>()
  for (const first of cables.values()) {
    if (netAt.has(key(first.pos))) continue
    const cells = [first]
    netAt.set(key(first.pos), nets.length)
    let outside = 0
    for (const c of cells) {
      for (const d of DIRECTIONS) {
        if (c.side(d) === NONE) continue
        const at = addVec3(c.pos, directionVector(d))
        const next = cables.get(key(at))
        if (next) {
          if (netAt.has(key(at)) || next.side(oppositeDirection(d)) === NONE) continue
          netAt.set(key(at), nets.length)
          cells.push(next)
        } else if (c.side(d) !== PUSH && isOutside(bp, at)) outside++
      }
    }
    nets.push({ cells: cells.map((c) => c.pos), capacity: cells.reduce((s, c) => s + c.capacity, 0), stored: cells.reduce((s, c) => s + c.stored, 0), outside })
  }
  if (nets.some((n) => n.outside > 0)) log.add('ケーブルが、作る量の分からない電気の口につながっている。そこから足りるだけの電気が来るとみなした')

  // 番号：機械など、その出す口、網の入口、網の出口
  const mouth = (i: number): number => devices.length + i
  const inlet = (n: number): number => devices.length * 2 + n * 2
  const outlet = (n: number): number => inlet(n) + 1
  const count = devices.length * 2 + nets.length * 2
  const edges: EnergyEdge[] = []
  /** 電気は通らないが、電気を作るかためるブロックに触れている組。向きの間違いに気づけるように、同じまとまりにする */
  const touching: EnergyEdge[] = []
  const link = (from: number, to: number, cap: number): void => void edges.push({ from, to, cap })
  nets.forEach((n, i) => link(inlet(i), outlet(i), n.capacity))
  devices.forEach((device, i) => {
    link(i, mouth(i), device.ejectRate)
    for (const [door, d] of doorsOf(device).flatMap((o) => DIRECTIONS.map((d) => [o, d] as const))) {
      const at = key(addVec3(door.pos, directionVector(d)))
      const back = oppositeDirection(d)
      const other = deviceAt.get(at)
      const port = portAt.get(`${at} ${back}`)
      if (port !== undefined && door.eject.includes(d)) link(mouth(i), port, Infinity)
      if (other !== undefined && other !== i && device.kind !== 'machine') touching.push({ from: i, to: other, cap: 0 })
      const cable = cables.get(at)
      if (!cable) continue
      const net = netAt.get(at)!
      const side = cable.side(back)
      if (device.kind !== 'machine') touching.push({ from: i, to: inlet(net), cap: 0 })
      if ((side === NORMAL || side === PULL) && door.eject.includes(d)) link(mouth(i), inlet(net), Infinity)
      // 引き出す面は、出す量の上限を受けない（MK-PULL）。誘導マトリクスでは受ける（MK-MATRIX）
      if (side === PULL && door.pull.includes(d)) link(device.doors ? mouth(i) : i, inlet(net), cable.capacity)
    }
  })
  for (const { to, d, pos } of ports) {
    const at = key(addVec3(pos, directionVector(d)))
    const side = cables.get(at)?.side(oppositeDirection(d))
    if (side === NORMAL || side === PUSH) link(outlet(netAt.get(at)!), to, Infinity)
  }
  const amounts = (device: (d: MkDevice) => number, net: (n: CableNet) => number): number[] => {
    const list = new Array<number>(count).fill(0)
    devices.forEach((d, i) => (list[i] = device(d)))
    nets.forEach((n, i) => (list[inlet(i)] = net(n)))
    return list
  }
  const outsideSupply = (n: CableNet): number => (n.outside > 0 ? Infinity : 0)
  const demand = amounts((d) => d.use, () => 0)
  // 作る量だけで足りるか、ためた電気も使えば足りるか（MK-FLOW）
  const steady = amounts((d) => d.make, outsideSupply)
  const charged = amounts((d) => (d.kind !== 'machine' && d.stored > 0 && d.capacity < Infinity ? Infinity : d.make), (n) => (n.stored > 0 ? Infinity : outsideSupply(n)))
  const flow = solveFlow(edges, steady, demand)
  const best = solveFlow(edges, charged, demand)
  const crowded = crowdedAt(count, edges, steady, demand)
  const crowdedCharged = crowdedAt(count, edges, charged, demand)
  const reached = reachable(count, edges, charged.flatMap((v, i) => (v > 0 ? [i] : [])))
  const group = groups(count, [...edges, ...touching])
  const sources = new Set(charged.flatMap((v, i) => (v > 0 ? [group[i]!] : [])))
  const takers = takersOf(devices, count, edges, charged)
  const starved = starvedAt(devices, count, edges, steady, demand, takers)
  const supply = new Map<MkDevice, Supply>()
  const received = new Map<MkDevice, number>()
  devices.forEach((d, i) => {
    // 電気を使わない機械（太陽の光で動くもの）は入れない
    if (d.kind !== 'machine' || d.paused || d.capacity === 0) return
    if (!sources.has(group[i]!)) supply.set(d, 'noSource')
    else if (!reached.has(i)) supply.set(d, 'unreachable')
    else if (!flow.short.has(i)) supply.set(d, crowded(i) ? 'tight' : starved(i) ? 'filling' : 'enough')
    else supply.set(d, best.short.has(i) || crowdedCharged(i) ? 'short' : takers(i).length > 0 ? 'filling' : 'battery')
    if (d.use > 0) received.set(d, flow.met[i]!)
  })
  return { devices, heat, items, shapes, thermal, turbines, fissions, fusions, lasers: evaluateLasers(ctx, (pos) => best.met[deviceAt.get(key(pos))!]!), sps: spsPower({ count, edges, charged }, devices), pipes: evaluatePipes(ctx, devices), networks: networksOf(devices, nets, group, inlet), supply, received, graph: { count, edges, charged } }
}

/**
 * 機械 i と同じ出どころから電気を受け取り、ためるだけのキューブ（MK-FILLING）。
 * 満ちていないキューブは、機械と等しく電気を受け取る。i に届くキューブは、受け取った電気を出すので入れない
 */
function takersOf(devices: readonly MkDevice[], count: number, edges: readonly EnergyEdge[], charged: readonly number[]): (i: number) => readonly number[] {
  const back = edges.map(({ from, to, cap }) => ({ from: to, to: from, cap }))
  const room = devices.flatMap((d, i) => (d.kind === 'storage' && d.stored < d.capacity && d.ejectRate > 0 ? [i] : []))
  return (i) => {
    if (room.length === 0) return []
    const before = reachable(count, back, [i])
    const shared = reachable(count, edges, [...before].filter((j) => charged[j]! > 0))
    return room.filter((j) => shared.has(j) && !before.has(j))
  }
}

/** ためるだけのキューブも、一番多く使う機械と同じだけ受け取るとみなすと、足りなくなるか */
function starvedAt(devices: readonly MkDevice[], count: number, edges: readonly EnergyEdge[], supply: readonly number[], demand: readonly number[], takers: (i: number) => readonly number[]): (i: number) => boolean {
  const most = Math.max(0, ...devices.map((d) => d.use))
  const known = new Map<string, (i: number) => boolean>()
  return (i) => {
    const list = takers(i)
    if (list.length === 0) return false
    const key = list.join()
    let test = known.get(key)
    if (!test) {
      // 誘導マトリクスは、口ごとに 1 台分を受け取る
      const more = demand.map((v, j) => (list.includes(j) ? Math.min(most * doorsOf(devices[j]!).filter((o) => o.input.length > 0).length, devices[j]!.doors ? devices[j]!.ejectRate : Infinity) : v))
      const { short } = solveFlow(edges, supply, more)
      const crowded = crowdedAt(count, edges, supply, more)
      known.set(key, (test = (j) => short.has(j) || crowded(j)))
    }
    return test(i)
  }
}

/** 電気を持つかもしれないが、量の分からないブロックか（MK-OUTSIDE）。ほかの Mod は、生データのあるブロックだけ */
function isOutside(bp: Blueprint, pos: Vec3): boolean {
  const state = bp.get(pos)
  if (!state) return false
  if (isMekanism(state.id.namespace)) return POWER_PORTS.test(state.id.toString())
  return state.id.namespace !== 'minecraft' && bp.blockEntityAt(pos) !== null
}

function networksOf(devices: readonly MkDevice[], nets: readonly CableNet[], group: readonly number[], inlet: (n: number) => number): MkNetwork[] {
  const byGroup = new Map<number, { devices: MkDevice[]; cables: CableNet[] }>()
  const at = (g: number): { devices: MkDevice[]; cables: CableNet[] } => {
    let v = byGroup.get(g)
    if (!v) byGroup.set(g, (v = { devices: [], cables: [] }))
    return v
  }
  devices.forEach((d, i) => at(group[i]!).devices.push(d))
  nets.forEach((n, i) => at(group[inlet(i)]!).cables.push(n))
  const sum = (list: readonly MkDevice[], f: (d: MkDevice) => number): number => list.reduce((s, d) => s + f(d), 0)
  return [...byGroup.values()].map((g) => ({
    ...g,
    make: sum(g.devices, (d) => d.make),
    use: sum(g.devices, (d) => d.use),
    unknownUse: sum(g.devices, (d) => d.unknownUse),
    stored: sum(g.devices, (d) => (d.kind === 'machine' ? 0 : d.stored)) + g.cables.reduce((s, n) => s + n.stored, 0),
  }))
}
