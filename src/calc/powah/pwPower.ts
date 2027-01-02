// ケーブルの網と、隣り合うブロックの電気のやりとり（docs/powah.md「電気の流れ」）。

import type { BlockState } from '../../domain/blockState'
import { DIRECTIONS, directionVector, oppositeDirection, type Direction } from '../../domain/direction'
import { addVec3, type Vec3 } from '../../domain/vec3'
import type { RecipeBook } from '../../io/modpack/recipes'
import { crowdedAt, groups, reachable, solveFlow, type EnergyEdge } from '../energyFlow'
import { PW_KINDS, PW_NAMESPACE, pwBlock, type PwBlock, type PwTier } from './pwBlocks'
import { allowed, readDevice, sidesOf, type DeviceContext, type PwDevice, type Sides } from './pwDevices'
import { evaluateOrbs, type OrbEvaluation } from './pwOrb'

/** つながったケーブルの網（PW-CABLE-NET） */
export interface CableNet {
  readonly cells: readonly Vec3[]
  /** 量の分からない、ほかの Mod のブロックに触れているか */
  readonly outside: boolean
}

/** ロッドが、送る量の電気を受け取れるか。tight は、量は足りるが、受け取る順によっては届かない。filling は、満ちていないほかのブロックが先に取ると、足りないことがある */
export type Supply = 'enough' | 'tight' | 'filling' | 'battery' | 'short' | 'unreachable' | 'noSource'

/** 電気をやりとりするまとまり1つ */
export interface PwNetwork {
  readonly devices: readonly PwDevice[]
  readonly cables: readonly CableNet[]
  readonly make: number
  readonly use: number
  readonly unknownUse: number
  readonly stored: number
}

export interface PwEvaluation {
  readonly devices: readonly PwDevice[]
  readonly networks: readonly PwNetwork[]
  readonly supply: ReadonlyMap<PwDevice, Supply>
  /** 1 tick に受け取れる量（平均）。電気を使うロッドだけ */
  readonly received: ReadonlyMap<PwDevice, number>
  readonly orbs: OrbEvaluation
  /** 電気の道。番号は devices の番号、網、網の入口の順 */
  readonly graph: { readonly edges: readonly EnergyEdge[]; readonly count: number }
}

interface Cable {
  readonly pos: Vec3
  readonly transfer: number
  readonly sides: Sides
  readonly on: boolean
}

const key = (p: Vec3): string => p.join()
const step = (p: Vec3, d: Direction): Vec3 => addVec3(p, directionVector(d))

/** 受け取る口。網から見た、つながる先 1 つ分 */
interface Inlet {
  readonly pos: Vec3
  readonly device: number
  readonly cap: number
}

export function evaluatePw(ctx: DeviceContext, book: RecipeBook | null, made: ReadonlyMap<string, string>): PwEvaluation {
  const { bp, values, log } = ctx
  const cables = new Map<string, Cable>()
  const blocks: (readonly [Vec3, PwBlock, BlockState])[] = []
  bp.forEachBlock((pos, state) => {
    const block = pwBlock(state)
    if (!block) return
    if (block.kind !== 'energy_cable') return void blocks.push([pos, block, state])
    const data = bp.blockEntityAt(pos)
    cables.set(key(pos), { pos, transfer: values.rate(PW_KINDS.energy_cable, 'transfer_rates', block.tier as PwTier), sides: sidesOf(block, state, data), on: allowed(ctx, pos, data) })
  })
  const orbs = evaluateOrbs(bp, book, values.general('energizing_range'), values.general('energizing_energy_ratio'), made)
  const devices = blocks.flatMap(([pos, block, state]): PwDevice[] => {
    const d = readDevice(ctx, pos, block, state)
    if (!d) return []
    if (d.kind !== 'energizing_rod' || d.idle) return [d]
    const orb = orbs.byRod.get(key(pos))
    // PW-ROD-RATE
    return [orb?.recipe ? { ...d, use: d.transfer } : { ...d, unknownUse: orb ? d.transfer : 0 }]
  })
  const at = new Map(devices.map((d, i) => [key(d.pos), i]))
  const receives = (pos: Vec3, face: Direction): number | null => {
    const i = at.get(key(pos))
    return i !== undefined && devices[i]!.ins.includes(face) ? i : null
  }
  /** 電気を持つかもしれないが、量の分からないブロックか（PW-OUTSIDE） */
  const isOutside = (pos: Vec3): boolean => {
    const ns = bp.get(pos)?.id.namespace
    return ns !== undefined && ns !== PW_NAMESPACE && ns !== 'minecraft' && bp.blockEntityAt(pos) !== null
  }

  // 網（PW-CABLE-NET）。段や面の設定が違っても、隣り合えば 1 つになる
  const nets: (CableNet & { readonly inlets: readonly Inlet[] })[] = []
  const netAt = new Map<string, number>()
  for (const start of cables.values()) {
    if (netAt.has(key(start.pos))) continue
    const cells = new Set([start])
    netAt.set(key(start.pos), nets.length)
    const inlets: Inlet[] = []
    let outside = false
    for (const c of cells) {
      for (const d of DIRECTIONS) {
        const pos = step(c.pos, d)
        const next = cables.get(key(pos))
        if (next) {
          cells.add(next)
          netAt.set(key(pos), nets.length)
          continue
        }
        outside ||= isOutside(pos)
        const device = receives(pos, oppositeDirection(d))
        // PW-CABLE-RATE
        if (device !== null && c.sides.out(d)) inlets.push({ pos, device, cap: Math.min(c.transfer, devices[device]!.transfer) })
      }
    }
    nets.push({ cells: [...cells].map((c) => c.pos), outside, inlets })
  }

  const edges: EnergyEdge[] = []
  /** 電気は流れないが、つながっているもの。まとまりを数えるときだけ使う */
  const touching: EnergyEdge[] = []
  const hub = (n: number): number => devices.length + n
  let count = devices.length + nets.length
  /** pos の側から網に入る口。入れた側へは戻らない */
  const enter = (n: number, from: number, pos: Vec3 | null, cap: number): number => {
    const entry = count++
    edges.push({ from, to: entry, cap })
    touching.push({ from: entry, to: hub(n), cap: 0 })
    for (const i of nets[n]!.inlets) if (pos === null || key(i.pos) !== key(pos)) edges.push({ from: entry, to: i.device, cap: i.cap })
    return entry
  }
  const unknown: number[] = []
  nets.forEach((net, n) => {
    for (const i of net.inlets) touching.push({ from: i.device, to: hub(n), cap: 0 })
    // ほかの Mod のブロックからは、いくらでも来るとみなす
    if (net.outside && net.inlets.length > 0) unknown.push(enter(n, hub(n), null, Infinity), hub(n))
  })
  devices.forEach((d, from) => {
    for (const [face, pos] of d.outs) {
      const back = oppositeDirection(face)
      const cable = cables.get(key(pos))
      if (cable) {
        if (!cable.on || !cable.sides.in(back)) continue
        enter(netAt.get(key(pos))!, from, step(pos, back), d.transfer)
        continue
      }
      const to = receives(pos, back)
      if (to !== null) edges.push({ from, to, cap: Math.min(d.transfer, devices[to]!.transfer) })
    }
    if (d.ins.some((f) => isOutside(step(d.pos, f)))) unknown.push(from)
  })
  // PW-ENDER。同じ人の同じ番号は、1 つの入れ物になる
  const channels = new Map<string, number>()
  devices.forEach((d, i) => {
    if (d.channel === undefined) return
    const first = channels.get(d.channel)
    if (first === undefined) return void channels.set(d.channel, i)
    edges.push({ from: first, to: i, cap: Infinity }, { from: i, to: first, cap: Infinity })
  })
  if (channels.size > 0) log.add('エンダーセルとエンダーゲートの中身は、保存したときの量とした。この設計図の外で同じ番号を使うブロックは、数えていない')
  if (unknown.length > 0) log.add('ほかの Mod のブロックにつながる所は、電気が足りるだけ来るとみなした。そのブロックが使う量は、入っていない')

  const amounts = (f: (d: PwDevice) => number): number[] => Array.from({ length: count }, (_, i) => (i < devices.length ? f(devices[i]!) : 0))
  const fromOutside = (list: number[]): number[] => (unknown.forEach((i) => (list[i] = Infinity)), list)
  const demand = amounts((d) => d.use)
  // 作る量だけで足りるか、ためた電気も使えば足りるか（PW-FLOW）
  const steady = fromOutside(amounts((d) => d.make))
  const charged = fromOutside(amounts((d) => (d.stored > 0 && d.outs.length > 0 ? Infinity : d.make)))
  const flow = solveFlow(edges, steady, demand)
  const best = solveFlow(edges, charged, demand)
  const crowded = crowdedAt(count, edges, steady, demand)
  const crowdedCharged = crowdedAt(count, edges, charged, demand)
  const starved = starvedAt(devices, count, edges, steady, demand)
  const robbed = robbedAt(devices, count, edges, solveFlow(edges, amounts((d) => (d.stored > 0 && d.outs.length > 0 ? Infinity : 0)), demand).short)
  const reached = reachable(count, edges, charged.flatMap((v, i) => (v > 0 ? [i] : [])))
  const group = groups(count, [...edges, ...touching])
  // 隣に置いてあるだけで、面の設定でつながらない出どころも、届かないと知らせる
  const beside = devices.flatMap((d, from) => DIRECTIONS.flatMap((f): EnergyEdge[] => {
    const side = key(step(d.pos, f))
    const to = netAt.has(side) ? hub(netAt.get(side)!) : at.get(side)
    return to === undefined ? [] : [{ from, to, cap: 0 }]
  }))
  const near = groups(count, [...edges, ...touching, ...beside])
  const sources = new Set(charged.flatMap((v, i) => (v > 0 ? [near[i]!] : [])))
  const supply = new Map<PwDevice, Supply>()
  const received = new Map<PwDevice, number>()
  devices.forEach((d, i) => {
    if (d.use === 0) return
    received.set(d, flow.met[i]!)
    if (!sources.has(near[i]!)) supply.set(d, 'noSource')
    else if (!reached.has(i)) supply.set(d, 'unreachable')
    else if (!flow.short.has(i)) supply.set(d, crowded(i) ? 'tight' : starved(i) ? 'filling' : 'enough')
    else supply.set(d, best.short.has(i) || crowdedCharged(i) ? 'short' : robbed(i) ? 'filling' : 'battery')
  })
  return { devices, networks: networksOf(devices, nets, group, hub), supply, received, orbs, graph: { edges, count } }
}

/**
 * ためた電気で動くロッド i の分を、ほかのブロックが先に取るか（PW-FILLING）。
 * 出すセルが 1 つで、そのセルだけで足りれば取られない。short は、セルだけでは足りないロッド。
 * ほかにも電気を受けるブロックがあると、渡し合って、ロッドに回らない tick ができる
 */
function robbedAt(devices: readonly PwDevice[], count: number, edges: readonly EnergyEdge[], short: ReadonlySet<number>): (i: number) => boolean {
  const room = devices.flatMap((d, i) => (d.kind !== 'energizing_rod' && d.ins.length > 0 ? [i] : []))
  const cells = devices.flatMap((d, i) => (d.stored > 0 && d.outs.length > 0 ? [{ i, to: reachable(count, edges, [i]) }] : []))
  return (i) => room.length > 0 && (short.has(i) || cells.filter((c) => c.to.has(i)).every((c) => room.some((r) => r !== c.i && c.to.has(r))))
}

/**
 * 満ちていないブロックが、ロッド i の電気を先に取ると、足りなくなるか（PW-FILLING）。
 * i に電気を渡せるブロックは、受け取った電気をまた出すので、数えない
 */
function starvedAt(devices: readonly PwDevice[], count: number, edges: readonly EnergyEdge[], supply: readonly number[], demand: readonly number[]): (i: number) => boolean {
  const back = edges.map(({ from, to, cap }) => ({ from: to, to: from, cap }))
  const room = devices.flatMap((d, i) => (d.kind !== 'energizing_rod' && d.ins.length > 0 && d.stored < d.capacity ? [i] : []))
  const known = new Map<string, ReadonlySet<number>>()
  return (i) => {
    if (room.length === 0) return false
    const before = reachable(count, back, [i])
    const shared = reachable(count, edges, [...before].filter((j) => supply[j]! > 0))
    const takers = room.filter((j) => shared.has(j) && !before.has(j))
    const name = takers.join()
    let short = known.get(name)
    if (!short) {
      // 取る側は、来る道の上限まで取る
      const most = (j: number): number => edges.reduce((n, e) => (e.to === j ? n + Math.min(e.cap, Number.MAX_SAFE_INTEGER) : n), 0)
      known.set(name, (short = solveFlow(edges, supply, demand.map((v, j) => (takers.includes(j) ? most(j) : v))).short))
    }
    return takers.length > 0 && short.has(i)
  }
}

function networksOf(devices: readonly PwDevice[], nets: readonly CableNet[], group: readonly number[], hub: (n: number) => number): PwNetwork[] {
  const byGroup = new Map<number, { devices: PwDevice[]; cables: CableNet[] }>()
  const at = (g: number): { devices: PwDevice[]; cables: CableNet[] } => {
    let v = byGroup.get(g)
    if (!v) byGroup.set(g, (v = { devices: [], cables: [] }))
    return v
  }
  devices.forEach((d, i) => at(group[i]!).devices.push(d))
  nets.forEach((n, i) => at(group[hub(i)]!).cables.push(n))
  const sum = (list: readonly PwDevice[], f: (d: PwDevice) => number): number => list.reduce((s, d) => s + f(d), 0)
  return [...byGroup.values()].map((g) => {
    // 同じ番号のエンダーセルの中身は、1 回だけ数える
    const once = new Map(g.devices.map((d) => [d.channel ?? key(d.pos), d]))
    return { ...g, make: sum(g.devices, (d) => d.make), use: sum(g.devices, (d) => d.use), unknownUse: sum(g.devices, (d) => d.unknownUse), stored: sum([...once.values()], (d) => d.stored) }
  })
}
