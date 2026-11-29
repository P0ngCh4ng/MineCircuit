// 液体の管の圧力と、ポンプが送る量の分け方（docs/create-throughput.md「TP-PUMP-PRESSURE」「TP-PUMP-FLOW」。#315）。
// ゲームのポンプは、自分の口から管をたどって圧力をかけ（`PumpBlockEntity.distributePressureTo`）、
// 液体の出どころの口の圧力で、1 tick に取り出す量が決まる（`FluidNetwork.tick` の `transferSpeed`）。
// 取り出した量は、行き先（液体を受け取るブロック）に等しく分ける。

import type { BlockState } from '../../domain/blockState'
import type { Blueprint } from '../../domain/blueprint'
import { DIRECTIONS, directionVector, isDirection, oppositeDirection, type Direction } from '../../domain/direction'
import type { RawNbt } from '../../domain/nbt'
import { addVec3, type Vec3 } from '../../domain/vec3'
import { nbtBoolean } from '../nbtValues'
import { AXES, clockwise, directionAxis } from './kineticBlocks'

/** ブロック pos の、dir の向きの面（管の口）。pos + dir が口の先のブロック */
export interface PipeFace {
  readonly pos: Vec3
  readonly dir: Direction
}

/** 回るブロック（ポンプ）の回転数。分からなければ null */
export type PumpSpeed = (pos: Vec3) => number | null

/**
 * 管の口の先の種類（`PumpBlockEntity.hasReachedValidEndpoint`）。handler は液体を出し入れするブロック、open は開いた口
 * （空気・液体・水浸しにできるブロックなど）、pump は向きの合うポンプ、range は届く距離の端（ゲームはそこも行き先にする）
 */
export type EndKind = 'handler' | 'open' | 'pump' | 'range'

/** ポンプの片側の圧力：口ごとの、ポンプの |回転数| に対する割合と、道の端の口 */
interface PumpSide {
  readonly share: ReadonlyMap<string, number>
  readonly ends: readonly { readonly face: PipeFace; readonly kind: EndKind }[]
}

/** 出どころの口の圧力 */
export interface SourcePressure {
  /** 圧力の合計 */
  readonly pressure: number
  /** 圧力をかけるポンプ（位置と吸う側） */
  readonly pumps: readonly PipeFace[]
  /** どれかのポンプの圧力が、管の分かれ目で割られた */
  readonly reduced: boolean
}

/** 行き先に届く量 */
export interface PipedSupply {
  /** 1 tick に届く量（mB。Fabric も同じ mB で数える） */
  readonly perTick: number
  /** 出どころの圧力が、管の分かれ目で割られた */
  readonly reduced: boolean
  /** ほかの行き先とも分けた */
  readonly shared: boolean
}

function key(p: Vec3): string {
  return `${p[0]},${p[1]},${p[2]}`
}

export function faceKey(f: PipeFace): string {
  return `${key(f.pos)}|${f.dir}`
}

/** ポンプが押す向き（TP-SPOUT-PUMP）。生データに `Reversed=true` が残る古いポンプは `facing` の反対。向きがなければ null */
export function pumpFront(state: BlockState, be: RawNbt | null): Direction | null {
  const facing = state.properties.facing
  if (!facing || !isDirection(facing)) return null
  return nbtBoolean(be, 'Reversed') === true ? oppositeDirection(facing) : facing
}

/**
 * 管（ポンプを除く）がつながる面（`canHaveFlowToward`）。管でなければ null。
 * バルブは閉じていてもつながる（圧力は通る。液体を通すかは `enabled` で決まる。TP-SPOUT-VALVE）
 */
export function pipeFaces(state: BlockState): Direction[] | null {
  const id = state.id.toString()
  const p = state.properties
  if (id === 'create:fluid_pipe' || id === 'create:encased_fluid_pipe') return DIRECTIONS.filter((d) => p[d] === 'true')
  if (id === 'create:glass_fluid_pipe') return DIRECTIONS.filter((d) => directionAxis(d) === p.axis)
  if (id === 'create:fluid_valve') {
    // 管の軸は facing の軸を除いた2つのうち、axis_along_first=false なら1つ目、true なら2つ目（FluidValveBlock.getPipeAxis）
    const facing = p.facing
    if (!facing || !isDirection(facing)) return []
    const axis = AXES.filter((a) => a !== directionAxis(facing))[p.axis_along_first === 'true' ? 1 : 0]
    return DIRECTIONS.filter((d) => directionAxis(d) === axis)
  }
  return null
}

/** Create の液体を出し入れするブロックが、side の面で管を受けるか（`getFluidStorage`） */
function createHandler(state: BlockState, side: Direction): boolean {
  switch (state.id.path) {
    case 'fluid_tank':
    case 'creative_fluid_tank':
    case 'basin':
    case 'portable_fluid_interface':
      return true
    case 'spout':
      return side !== 'down'
    case 'item_drain':
      return side !== 'up'
    case 'hose_pulley': {
      const facing = state.properties.facing
      return facing !== undefined && isDirection(facing) && clockwise(facing) === side
    }
    default:
      return false
  }
}

/** 開いた口になるブロック（空気・液体・大釜・蜂の巣など。`FluidPropagator.isOpenEnd`）。水浸しにできるブロックも */
const OPEN_IDS = new Set([
  'minecraft:air',
  'minecraft:cave_air',
  'minecraft:void_air',
  'minecraft:water',
  'minecraft:lava',
  'minecraft:cauldron',
  'minecraft:water_cauldron',
  'minecraft:lava_cauldron',
  'minecraft:powder_snow_cauldron',
  'minecraft:beehive',
  'minecraft:bee_nest',
])

/**
 * cur の face の面の先が、道の端か（`hasReachedValidEndpoint`）。pull はポンプが吸う側か。
 * 端でなく、つながった管なら null（その先をたどる）
 */
function endAt(bp: Blueprint, cur: Vec3, face: Direction, pull: boolean): EndKind | null {
  const next = addVec3(cur, directionVector(face))
  const state = bp.get(next)
  // 空きと範囲外は空気（開いた口）
  if (!state) return 'open'
  const side = oppositeDirection(face)
  if (state.id.toString() === 'create:mechanical_pump') {
    const front = pumpFront(state, bp.blockEntityAt(next))
    // 向きの合うポンプは、吸う・押すが逆なら端。同じなら端でもなく、たどらない
    if (front && directionAxis(front) === directionAxis(face)) return (side !== front) !== pull ? 'pump' : null
  }
  if (pipeFaces(state)?.includes(side)) return null
  const ns = state.id.namespace
  if (ns === 'create' ? createHandler(state, side) : ns !== 'minecraft') return 'handler'
  if (OPEN_IDS.has(state.id.toString()) || state.properties.waterlogged !== undefined) return 'open'
  return null
}

/** つながった管か（たどれる管。ポンプはたどらない） */
function connectedPipe(bp: Blueprint, pos: Vec3, from: Direction): boolean {
  const state = bp.get(pos)
  return state !== null && (pipeFaces(state)?.includes(oppositeDirection(from)) ?? false)
}

/**
 * ポンプの片側の圧力（`distributePressureTo`）。ポンプから管を幅優先でたどり（距離は range まで）、
 * 端までの道を深さ優先で探し、距離ごとの、道の上の口の数 n で圧力を割る（`pressure / max(1, n − 1)`）
 */
function traceSide(bp: Blueprint, pump: Vec3, side: Direction, pull: boolean, range: number): PumpSide {
  const share = new Map<string, number>([[faceKey({ pos: pump, dir: side }), 1]])
  const startEnd = endAt(bp, pump, side, pull)
  if (startEnd) return { share, ends: [{ face: { pos: pump, dir: side }, kind: startEnd }] }
  interface Node {
    readonly pos: Vec3
    readonly dist: number
    readonly faces: Map<Direction, boolean>
  }
  const graph = new Map<string, Node>()
  const nodeAt = (pos: Vec3, dist: number): Node => {
    let n = graph.get(key(pos))
    if (!n) graph.set(key(pos), (n = { pos, dist, faces: new Map() }))
    return n
  }
  const first = addVec3(pump, directionVector(side))
  // 端でもつながった管でもなければ、圧力をかける先がない
  if (!connectedPipe(bp, first, side)) return { share, ends: [] }
  nodeAt(pump, 0).faces.set(side, pull)
  nodeAt(first, 1).faces.set(oppositeDirection(side), !pull)
  const targets = new Map<string, { readonly face: PipeFace; readonly kind: EndKind }>()
  const visited = new Set<string>()
  const frontier: { readonly dist: number; readonly pos: Vec3 }[] = [{ dist: 1, pos: first }]
  for (let entry = frontier.shift(); entry; entry = frontier.shift()) {
    const { dist, pos } = entry
    if (visited.has(key(pos))) continue
    visited.add(key(pos))
    for (const face of pipeFaces(bp.get(pos)!)!) {
      const next = addVec3(pos, directionVector(face))
      // ポンプへ戻る口
      if (key(next) === key(pump)) continue
      const end = endAt(bp, pos, face, pull)
      const node = graph.get(key(pos))!
      const here: PipeFace = { pos, dir: face }
      if (end) {
        node.faces.set(face, pull)
        targets.set(faceKey(here), { face: here, kind: end })
        continue
      }
      if (!connectedPipe(bp, next, face) || visited.has(key(next))) continue
      node.faces.set(face, pull)
      if (dist + 1 >= range) {
        targets.set(faceKey(here), { face: here, kind: 'range' })
        continue
      }
      nodeAt(next, dist + 1).faces.set(oppositeDirection(face), !pull)
      frontier.push({ dist: dist + 1, pos: next })
    }
  }
  // 端までの道の口を、距離ごとに集める（searchForEndpointRecursively）
  const valid = new Map<number, Set<string>>()
  const add = (dist: number, k: string): void => {
    let set = valid.get(dist)
    if (!set) valid.set(dist, (set = new Set()))
    set.add(k)
  }
  const memo = new Map<string, boolean>()
  const search = (pos: Vec3, came: Direction): boolean => {
    const memoKey = `${key(pos)}|${came}`
    const before = memo.get(memoKey)
    if (before !== undefined) return before
    const node = graph.get(key(pos))!
    let ok = false
    for (const next of DIRECTIONS) {
      if (next === came || !node.faces.has(next)) continue
      const k = faceKey({ pos, dir: next })
      if (!targets.has(k)) {
        if (node.faces.get(next) !== pull) continue
        const to = addVec3(pos, directionVector(next))
        if (!graph.has(key(to)) || !search(to, oppositeDirection(next))) continue
      }
      add(node.dist, k)
      ok = true
    }
    if (ok) add(node.dist, faceKey({ pos, dir: came }))
    memo.set(memoKey, ok)
    return ok
  }
  search(pump, oppositeDirection(side))
  for (const set of valid.values()) {
    const parallel = Math.max(1, set.size - 1)
    // ポンプの口は、ポンプ自身が |回転数| にする（PumpFluidTransferBehaviour.tick）
    for (const k of set) if (!k.startsWith(`${key(pump)}|`)) share.set(k, 1 / parallel)
  }
  // 端は、どれも端までの道の上にある（幅優先でたどった管は、ポンプから吸う・押す向きの口でつながる）
  return { share, ends: [...targets.values()] }
}

/** 1 tick に出どころから取り出す量（mB）。⌊max(1, 圧力 / 2)⌋。圧力が 0 なら 0（TP-PUMP-FLOW） */
export function transferPerTick(pressure: number): number {
  return pressure > 0 ? Math.floor(Math.max(1, pressure / 2)) : 0
}

/**
 * 液体の管の圧力と送る量（TP-PUMP-PRESSURE・TP-PUMP-FLOW）。speed はポンプの回転数（分からなければ null）。
 * range はポンプが圧力を届ける距離（`mechanicalPumpRange`）
 */
export class PipePressure {
  private readonly sides = new Map<string, PumpSide>()

  constructor(
    private readonly bp: Blueprint,
    private readonly speed: PumpSpeed,
    private readonly range: number,
  ) {}

  private pumpSide(pump: Vec3, side: Direction): PumpSide {
    const k = faceKey({ pos: pump, dir: side })
    let r = this.sides.get(k)
    if (!r) {
      const front = pumpFront(this.bp.get(pump)!, this.bp.blockEntityAt(pump))
      r = traceSide(this.bp, pump, side, side !== front, this.range)
      this.sides.set(k, r)
    }
    return r
  }

  /** pos のポンプの、face の面が吸う側か（向きの合わないポンプ・ポンプでなければ false） */
  private pullsOn(pos: Vec3, side: Direction): boolean {
    const state = this.bp.get(pos)
    if (state?.id.toString() !== 'create:mechanical_pump') return false
    const front = pumpFront(state, this.bp.blockEntityAt(pos))
    return front !== null && directionAxis(front) === directionAxis(side) && side !== front
  }

  /**
   * 出どころの口 source の圧力（吸う側の圧力の合計）。回転数の分からないポンプがあれば null。
   * 口がポンプの口なら、そのポンプの |回転数|。管の口なら、管を range ブロックまでたどって見つかる、その側で吸うポンプの圧力の合計
   */
  sourcePressure(source: PipeFace): SourcePressure | null {
    if (this.pullsOn(source.pos, source.dir)) {
      // ポンプの口は、ポンプ自身が |回転数| にする（ほかのポンプの圧力は足さない。PumpFluidTransferBehaviour.tick）
      const rpm = this.speed(source.pos)
      if (rpm === null) return null
      return { pressure: Math.abs(rpm), pumps: rpm === 0 ? [] : [source], reduced: false }
    }
    const pullers: PipeFace[] = []
    const seen = new Set<string>([key(source.pos)])
    const queue: { readonly pos: Vec3; readonly dist: number }[] = [{ pos: source.pos, dist: 0 }]
    for (let n = queue.shift(); n; n = queue.shift()) {
      for (const d of pipeFaces(this.bp.get(n.pos)!) ?? []) {
        const next = addVec3(n.pos, directionVector(d))
        if (seen.has(key(next))) continue
        seen.add(key(next))
        if (this.pullsOn(next, oppositeDirection(d))) pullers.push({ pos: next, dir: oppositeDirection(d) })
        else if (n.dist + 1 < this.range && connectedPipe(this.bp, next, d)) queue.push({ pos: next, dist: n.dist + 1 })
      }
    }
    let pressure = 0
    let reduced = false
    const pumps: PipeFace[] = []
    for (const p of pullers) {
      const rpm = this.speed(p.pos)
      if (rpm === null) return null
      if (rpm === 0) continue
      const share = this.pumpSide(p.pos, p.dir).share.get(faceKey(source))
      if (share === undefined) continue
      pressure += Math.abs(rpm) * share
      if (share < 1) reduced = true
      pumps.push(p)
    }
    return { pressure, pumps, reduced }
  }

  /**
   * 出どころの口から送る液体の行き先（液体を出し入れするブロックの口）。圧力をかけるポンプの押す側の端で、
   * 回っているポンプの端なら、その押す側の端もたどる（直列のポンプ）。開いた口は、液体を置くと受け取らなくなるので含めない
   */
  private targets(pumps: readonly PipeFace[]): PipeFace[] {
    const found = new Map<string, PipeFace>()
    const seen = new Set<string>()
    const visit = (pump: Vec3, pullSide: Direction): void => {
      if (seen.has(key(pump))) return
      seen.add(key(pump))
      const push = oppositeDirection(pullSide)
      for (const end of this.pumpSide(pump, push).ends) {
        if (end.kind === 'handler') found.set(faceKey(end.face), end.face)
        if (end.kind !== 'pump') continue
        const next = addVec3(end.face.pos, directionVector(end.face.dir))
        if (this.speed(next) !== 0) visit(next, oppositeDirection(end.face.dir))
      }
    }
    for (const p of pumps) visit(p.pos, p.dir)
    return [...found.values()]
  }

  /**
   * 出どころの口 source から、isDestination のブロックに届く量（TP-PUMP-FLOW）。取り出した量を行き先の口の数で等しく分け、
   * 行き先の口（つながる面が2つ以上なら全部）の分を足す。回転数が分からない・行き先に入らないなら null
   */
  supplyTo(source: PipeFace, isDestination: (pos: Vec3) => boolean): PipedSupply | null {
    const p = this.sourcePressure(source)
    if (!p) return null
    // 回っているポンプが吸わなければ、液体は動かない
    if (p.pumps.length === 0) return { perTick: 0, reduced: false, shared: false }
    const ends = this.targets(p.pumps)
    const ours = ends.filter((f) => isDestination(addVec3(f.pos, directionVector(f.dir)))).length
    if (ours === 0) return null
    return { perTick: (transferPerTick(p.pressure) * ours) / ends.length, reduced: p.reduced, shared: ours < ends.length }
  }

  /** 出どころの口 source から 1 tick に取り出す量（mB）。回転数が分からなければ null */
  transfer(source: PipeFace): number | null {
    const p = this.sourcePressure(source)
    return p ? transferPerTick(p.pressure) : null
  }
}

/** 出どころの口ごとの量を足す（TP-PUMP-FLOW。口ごとに別々に取り出す）。どれかが分からなければ null */
export function totalSupply(parts: readonly (PipedSupply | null)[]): PipedSupply | null {
  if (parts.length === 0 || parts.some((p) => p === null)) return null
  const known = parts as readonly PipedSupply[]
  return {
    perTick: known.reduce((s, p) => s + p.perTick, 0),
    reduced: known.some((p) => p.reduced),
    shared: known.some((p) => p.shared),
  }
}
