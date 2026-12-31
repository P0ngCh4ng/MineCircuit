// 電線の網と、隣り合うブロックの電気のやりとり（docs/techreborn.md「電気の流れ」）。

import type { Blueprint } from '../../domain/blueprint'
import { DIRECTIONS, directionVector, oppositeDirection, type Direction } from '../../domain/direction'
import type { RawNbt } from '../../domain/nbt'
import { addVec3, type Vec3 } from '../../domain/vec3'
import { reachable, solveFlow, type EnergyEdge } from '../energyFlow'
import { nbtNumber } from '../nbtValues'
import { CABLE_RATES, TR_NAMESPACE } from './trBlocks'
import { readDevice, type DeviceContext, type TrDevice } from './trDevices'

/** 同じ種類の電線がつながった網（TR-CABLE-NET） */
export interface CableNet {
  readonly id: string
  readonly rate: number
  readonly cells: readonly Vec3[]
  readonly stored: number
  /** ほかの Mod の電気の口につながっている面の数 */
  readonly outside: number
}

/** 機械が、使う量の電気を受け取れるか。tight は、量は足りるが、受け取る順によっては届かない */
export type Supply = 'enough' | 'tight' | 'battery' | 'short' | 'unreachable' | 'noSource'

/** 電気をやりとりするまとまり1つ */
export interface TrNetwork {
  readonly devices: readonly TrDevice[]
  readonly cables: readonly CableNet[]
  readonly make: number
  readonly use: number
  readonly unknownUse: number
  readonly stored: number
}

export interface TrEvaluation {
  readonly devices: readonly TrDevice[]
  readonly networks: readonly TrNetwork[]
  readonly supply: ReadonlyMap<TrDevice, Supply>
  /** 1 tick に受け取れる量（平均）。使う量の分かる機械だけ */
  readonly received: ReadonlyMap<TrDevice, number>
  /** 見た目はつながるが、種類が違うので電気が流れない電線の組（TR-CABLE-LOOK） */
  readonly fakeJoints: readonly (readonly [Vec3, Vec3])[]
  /** 電気の道。devices の番号のあとに、網の入口と出口などが並ぶ */
  readonly graph: { readonly count: number; readonly edges: readonly EnergyEdge[]; readonly charged: readonly number[] }
}

interface Cable {
  readonly pos: Vec3
  readonly id: string
  readonly sides: Readonly<Record<string, string>>
  readonly stored: number
}

const key = (p: Vec3): string => p.join(',')

export function evaluateTr(ctx: DeviceContext): TrEvaluation {
  const { bp } = ctx
  const devices: TrDevice[] = []
  const cables = new Map<string, Cable>()
  forEachBlock(bp, (pos, id, sides, data) => {
    if (id in CABLE_RATES) cables.set(key(pos), { pos, id, sides, stored: nbtNumber(data, 'energy') ?? 0 })
    else {
      const device = readDevice(ctx, pos, bp.get(pos)!, data)
      if (device) devices.push(device)
    }
  })
  const deviceAt = new Map(devices.map((d, i) => [key(d.pos), i]))
  const nets: CableNet[] = []
  const netAt = new Map<string, number>()
  const fakeJoints: (readonly [Vec3, Vec3])[] = []
  for (const first of cables.values()) {
    if (netAt.has(key(first.pos))) continue
    const cells = [first]
    netAt.set(key(first.pos), nets.length)
    let outside = 0
    for (const c of cells) {
      for (const d of DIRECTIONS) {
        const at = addVec3(c.pos, directionVector(d))
        const next = cables.get(key(at))
        if (next && next.id === c.id) {
          if (netAt.has(key(at))) continue
          netAt.set(key(at), nets.length)
          cells.push(next)
        } else if (next) {
          if (CABLE_RATES[next.id] === CABLE_RATES[c.id] && c.id < next.id) fakeJoints.push([c.pos, at])
        } else if (!deviceAt.has(key(at)) && c.sides[d] === 'true' && !['minecraft:air', undefined].includes(bp.get(at)?.id.toString())) outside++
      }
    }
    nets.push({ id: first.id, rate: CABLE_RATES[first.id]!, cells: cells.map((c) => c.pos), stored: cells.reduce((s, c) => s + c.stored, 0), outside })
  }
  if (nets.some((n) => n.outside > 0)) ctx.log.add('電線がほかの Mod のブロックの電気の口につながっている。そこから足りるだけの電気が来るとみなした')

  // 番号：機械など、網の入口、網の出口、同じ持ち主の interdimensional_su の中身
  const inlet = (n: number): number => devices.length + n * 2
  const outlet = (n: number): number => inlet(n) + 1
  const owners = [...new Set(devices.flatMap((d) => d.owner ?? []))]
  const count = devices.length + nets.length * 2 + owners.length
  const edges: EnergyEdge[] = []
  /** 電気は通らないが、変圧器か蓄電機に触れている組。向きの間違いに気づけるように、同じまとまりにする */
  const touching: EnergyEdge[] = []
  const turnable = (d: TrDevice): boolean => d.kind === 'transformer' || d.kind === 'storage'
  const link = (from: number, to: number, cap: number): void => {
    if (cap > 0) edges.push({ from, to, cap })
  }
  nets.forEach((n, i) => link(inlet(i), outlet(i), n.rate * 4 * n.cells.length))
  devices.forEach((device, i) => {
    if (device.owner) {
      const shared = devices.length + nets.length * 2 + owners.indexOf(device.owner)
      link(i, shared, Infinity)
      link(shared, i, Infinity)
    }
    for (const d of DIRECTIONS) {
      const at = key(addVec3(device.pos, directionVector(d)))
      const back: Direction = oppositeDirection(d)
      const other = deviceAt.get(at)
      const net = netAt.get(at)
      if (turnable(device)) for (const to of [other, net === undefined ? undefined : inlet(net)]) if (to !== undefined) touching.push({ from: i, to, cap: 0 })
      if (other !== undefined) link(i, other, Math.min(device.output[d], devices[other]!.input[back]))
      if (net !== undefined) {
        link(i, inlet(net), Math.min(device.output[d], nets[net]!.rate))
        link(outlet(net), i, Math.min(device.input[d], nets[net]!.rate))
      }
    }
  })
  const amounts = (device: (d: TrDevice) => number, net: (n: CableNet) => number): number[] => {
    const list = new Array<number>(count).fill(0)
    devices.forEach((d, i) => (list[i] = device(d)))
    nets.forEach((n, i) => (list[inlet(i)] = net(n)))
    return list
  }
  const outsideSupply = (n: CableNet): number => (n.outside > 0 ? Infinity : 0)
  const demand = amounts((d) => d.use, () => 0)
  // 作る量だけで足りるか、ためた電気も使えば足りるか（TR-FLOW）
  const steady = amounts((d) => d.make, outsideSupply)
  const charged = amounts((d) => (d.kind !== 'machine' && d.stored > 0 ? Infinity : d.make), (n) => (n.stored > 0 ? Infinity : outsideSupply(n)))
  const flow = solveFlow(edges, steady, demand)
  const best = solveFlow(edges, charged, demand)
  const crowded = crowdedAt(count, edges, steady, demand)
  const crowdedCharged = crowdedAt(count, edges, charged, demand)
  const reached = reachable(count, edges, charged.flatMap((v, i) => (v > 0 ? [i] : [])))
  const group = groups(count, [...edges, ...touching])
  const sources = new Set(charged.flatMap((v, i) => (v > 0 ? [group[i]!] : [])))
  const supply = new Map<TrDevice, Supply>()
  const received = new Map<TrDevice, number>()
  devices.forEach((d, i) => {
    if (d.kind !== 'machine' && !(d.ignition !== undefined && d.make === 0)) return
    if (d.problem === 'shape' || d.problem === 'paused') return
    if (!sources.has(group[i]!)) supply.set(d, 'noSource')
    else if (!reached.has(i)) supply.set(d, 'unreachable')
    else if (!flow.short.has(i)) supply.set(d, crowded(i) ? 'tight' : 'enough')
    else supply.set(d, best.short.has(i) || crowdedCharged(i) ? 'short' : 'battery')
    if (d.use > 0) received.set(d, flow.met[i]!)
  })
  return { devices, networks: networksOf(devices, nets, group, inlet), supply, received, fakeJoints, graph: { count, edges, charged } }
}

/**
 * 受け取る順が悪いと足りなくなる番号（TR-FLOW-ORDER）。
 * 届く発電機が全部ふさがると、その先の機械は足りなくなる。ふさがるのは、その発電機から受け取れる機械の使う量の合計が、作る量より多いとき。
 * ほかの発電機から受け取れる機械も、どちらから受け取るかを選ばない
 */
function crowdedAt(count: number, edges: readonly EnergyEdge[], supply: readonly number[], demand: readonly number[]): (i: number) => boolean {
  const back = edges.map(({ from, to, cap }) => ({ from: to, to: from, cap }))
  return (i) => {
    const makers = [...reachable(count, back, [i])].filter((j) => supply[j]! > 0)
    const users = [...reachable(count, edges, makers)]
    return makers.reduce((s, j) => s + supply[j]!, 0) < users.reduce((s, j) => s + demand[j]!, 0)
  }
}

/** 道の向きに関わらず、つながるものに同じ番号を付ける */
function groups(count: number, edges: readonly EnergyEdge[]): number[] {
  const parent = Array.from({ length: count }, (_, i) => i)
  const root = (i: number): number => {
    while (parent[i] !== i) i = parent[i] = parent[parent[i]!]!
    return i
  }
  for (const e of edges) parent[root(e.from)] = root(e.to)
  return parent.map((_, i) => root(i))
}

function networksOf(devices: readonly TrDevice[], nets: readonly CableNet[], group: readonly number[], inlet: (n: number) => number): TrNetwork[] {
  const byGroup = new Map<number, { devices: TrDevice[]; cables: CableNet[] }>()
  const at = (g: number): { devices: TrDevice[]; cables: CableNet[] } => {
    let v = byGroup.get(g)
    if (!v) byGroup.set(g, (v = { devices: [], cables: [] }))
    return v
  }
  devices.forEach((d, i) => at(group[i]!).devices.push(d))
  nets.forEach((n, i) => at(group[inlet(i)]!).cables.push(n))
  const sum = (list: readonly TrDevice[], f: (d: TrDevice) => number): number => list.reduce((s, d) => s + f(d), 0)
  return [...byGroup.values()].map((g) => ({
    ...g,
    make: sum(g.devices, (d) => d.make),
    use: sum(g.devices, (d) => d.use),
    unknownUse: sum(g.devices, (d) => d.unknownUse),
    stored: sum(g.devices, (d) => (d.kind === 'machine' ? 0 : d.stored)) + g.cables.reduce((s, n) => s + n.stored, 0),
  }))
}

export function forEachBlock(bp: Blueprint, f: (pos: Vec3, id: string, sides: Readonly<Record<string, string>>, data: RawNbt | null) => void): void {
  for (const region of bp.regions) {
    region.forEachBlock((x, y, z, state, data) => {
      if (state.id.namespace !== TR_NAMESPACE) return
      const pos = addVec3([x, y, z], region.offset)
      // 重なる位置は、先のリージョンだけを使う
      if (bp.locate(pos)?.region === region) f(pos, state.id.path, state.properties, data)
    })
  }
}
