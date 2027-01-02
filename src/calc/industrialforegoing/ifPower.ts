// 隣り合うブロックの電気のやりとり（docs/industrial-foregoing.md「電気の流れ」）。電線はないので、発電機の隣にだけ届く。

import type { BlockState } from '../../domain/blockState'
import { DIRECTIONS, directionVector } from '../../domain/direction'
import { addVec3, type Vec3 } from '../../domain/vec3'
import { crowdedAt, groups, reachable, solveFlow, type EnergyEdge } from '../energyFlow'
import { IF_NAMESPACE, ifBlock, MYCELIAL, mycelialOf, REACTOR, REACTOR_ID, SHARING } from './ifBlocks'
import { readDevice, type IfDevice } from './ifDevices'
import { drillTargets, readBase, type IfBase } from './ifLaser'
import type { PlanContext } from './ifPlans'

/** 機械に電気が足りるか。outside は、ほかの Mod のブロックから来るとみなした */
export type Supply = 'enough' | 'outside' | 'tight' | 'battery' | 'short' | 'noSource'

export interface IfNetwork {
  readonly devices: readonly IfDevice[]
  readonly make: number
  readonly use: number
  readonly unknownUse: number
  readonly stored: number
}

export interface IfEvaluation {
  readonly devices: readonly IfDevice[]
  readonly bases: readonly IfBase[]
  readonly networks: readonly IfNetwork[]
  readonly supply: ReadonlyMap<IfDevice, Supply>
  /** 1 tick に受け取れる量（平均） */
  readonly received: ReadonlyMap<IfDevice, number>
  /** 作った電気を受け取るブロックが隣にない発電機の位置 */
  readonly stuck: ReadonlySet<string>
  /** 菌糸リアクターの位置 → 足りない種類 */
  readonly missing: ReadonlyMap<string, readonly string[]>
}

export const key = (p: Vec3): string => p.join()
/** 1 tick に分け合う上限。5 tick に 1000（IF-SHARE） */
const SHARE = 200

export function evaluateIf(ctx: PlanContext, made: ReadonlyMap<string, string>): IfEvaluation {
  const { bp, book, log } = ctx
  const blocks: (readonly [Vec3, string, BlockState])[] = []
  bp.forEachBlock((pos, state) => {
    const id = ifBlock(state)
    if (id) blocks.push([pos, id, state])
  })
  const targets = drillTargets(ctx, blocks.flatMap(([pos, id, state]) => (id === 'laser_drill' ? [[pos, state] as const] : [])))
  const drills = blocks.flatMap(([pos, id]) => (id === 'laser_drill' ? [pos] : []))
  const bases: IfBase[] = []
  const read: IfDevice[] = []
  for (const [pos, id, state] of blocks) {
    const base = readBase(ctx, book, pos, id, targets, drills)
    if (base) bases.push(base)
    else read.push(readDevice(ctx, pos, id, state, made.get(key(pos)), targets.has(key(pos))))
  }
  const at = new Map(read.map((d, i) => [key(d.pos), i]))
  /** 隣のブロック。発電機が電気を渡す順 */
  const around = (d: IfDevice): { readonly pos: Vec3; readonly device: number | undefined }[] => DIRECTIONS.map((f) => addVec3(d.pos, directionVector(f))).map((pos) => ({ pos, device: at.get(key(pos)) }))
  /** 電気を持つかもしれないが、量の分からないブロックか（IF-OUTSIDE） */
  const isOutside = (pos: Vec3): boolean => {
    const ns = bp.get(pos)?.id.namespace
    return ns !== undefined && ns !== IF_NAMESPACE && ns !== 'minecraft' && bp.blockEntityAt(pos) !== null
  }

  const edges: EnergyEdge[] = []
  const outside = new Set<number>()
  const stuck = new Set<string>()
  read.forEach((d, from) => {
    const near = around(d)
    if (d.kind === 'generator') {
      // IF-PUSH-ORDER。空きのある充電器は、作った電気を全部取るので、そのあとの機械には渡らない
      let open = true
      let out = false
      for (const { pos, device } of near) {
        const to = device === undefined ? null : read[device]!
        out ||= isOutside(pos) || (to !== null && to.kind !== 'generator')
        if (!to || to.kind === 'generator' || !open) continue
        edges.push({ from, to: device!, cap: Math.min(d.transfer, to.transfer) })
        if (to.kind === 'charger') open = false
      }
      if (!out) stuck.add(key(d.pos))
      return
    }
    if (near.some((n) => isOutside(n.pos))) outside.add(from)
    if (SHARING.includes(d.id)) for (const { pos, device } of near) if (device !== undefined && pos[1] === d.pos[1] && read[device]!.id === d.id) edges.push({ from, to: device, cap: SHARE })
  })

  // 菌糸リアクター（IF-REACTOR）。同じ持ち主の、動いている発電機が全部の種類そろうと動く
  const missing = new Map<string, readonly string[]>()
  const devices = read.map((d): IfDevice => {
    if (d.id !== REACTOR_ID) return d
    const running = new Set(read.flatMap((g) => (g.owner === d.owner && g.make > 0 && !stuck.has(key(g.pos)) ? [mycelialOf(g.id)] : [])))
    const lack = MYCELIAL.filter((m) => !running.has(m))
    if (lack.length === 0) return { ...d, make: REACTOR.make }
    missing.set(key(d.pos), lack)
    return d
  })

  if (outside.size > 0) log.add('ほかの Mod のブロックに触れている機械は、電気が足りるだけ来るとみなした')
  const count = devices.length
  const demand = devices.map((d) => d.use + d.unknownUse)
  const fromOutside = (list: number[]): number[] => list.map((v, i) => (outside.has(i) ? Infinity : v))
  const steady = fromOutside(devices.map((d) => d.make))
  const charged = fromOutside(devices.map((d) => (d.stored > 0 && d.kind !== 'charger' ? Infinity : d.make)))
  const flow = solveFlow(edges, steady, demand)
  const best = solveFlow(edges, charged, demand)
  const crowded = crowdedAt(count, edges, steady, demand)
  const reached = reachable(count, edges, charged.flatMap((v, i) => (v > 0 ? [i] : [])))
  const supply = new Map<IfDevice, Supply>()
  const received = new Map<IfDevice, number>()
  devices.forEach((d, i) => {
    if (demand[i] === 0) {
      if (d.holds !== undefined && d.stored < d.holds && !outside.has(i) && !edges.some((e) => e.to === i && charged[e.from]! > 0)) supply.set(d, 'noSource')
      return
    }
    received.set(d, flow.met[i]!)
    if (!reached.has(i)) supply.set(d, 'noSource')
    else if (!flow.short.has(i)) supply.set(d, outside.has(i) ? 'outside' : crowded(i) ? 'tight' : 'enough')
    else supply.set(d, best.short.has(i) ? 'short' : 'battery')
  })

  const group = groups(count, edges)
  const byGroup = new Map<number, IfDevice[]>()
  devices.forEach((d, i) => byGroup.set(group[i]!, [...(byGroup.get(group[i]!) ?? []), d]))
  const sum = (list: readonly IfDevice[], f: (d: IfDevice) => number): number => list.reduce((s, d) => s + f(d), 0)
  const networks = [...byGroup.values()].map((list) => ({ devices: list, make: sum(list, (d) => d.make), use: sum(list, (d) => d.use), unknownUse: sum(list, (d) => d.unknownUse), stored: sum(list, (d) => (d.kind === 'charger' ? 0 : d.stored)) }))
  return { devices, bases, networks, supply, received, stuck, missing }
}
