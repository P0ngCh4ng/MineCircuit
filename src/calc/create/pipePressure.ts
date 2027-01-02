// 液体の管の圧力と、ポンプが送る量の分け方（docs/create-throughput.md「TP-PUMP-PRESSURE」「TP-PUMP-FLOW」「TP-PUMP-SHARE」。#315・#322）。
// ゲームのポンプは、自分の口から管をたどって圧力をかけ（`PumpBlockEntity.distributePressureTo`）、
// 液体の出どころの口の圧力で、1 tick に取り出す量が決まる（`FluidNetwork.tick` の `transferSpeed`）。
// 取り出した量は、行き先（液体を受け取るブロック）に等しく分け、受け取りきれない行き先の分はほかの行き先へ回す。

import type { BlockState } from '../../domain/blockState'
import type { Blueprint } from '../../domain/blueprint'
import { DIRECTIONS, directionVector, isDirection, oppositeDirection, type Direction } from '../../domain/direction'
import type { RawNbt } from '../../domain/nbt'
import { addVec3, type Vec3 } from '../../domain/vec3'
import { nbtBoolean, nbtPos } from '../nbtValues'
import { addonView } from './addonView'
import { letsMachineThrough } from './collision'
import { BUILTIN_CREATE_TAGS, type CreateTags } from './createBlockTags'
import { CREATE_RULES, createVersionOf, type CauldronRule, type CreateVersion } from './createVersion'
import { stillFluid } from './fluidIds'
import { AXES, clockwise, directionAxis } from './kineticBlocks'
import { isOpenEndBlock, noBlockForm, openEndIntake, plainModBlock } from './pipeOpenEnd'
import { SMART_FLUID_PIPE, smartPipeAxis } from './smartFluidPipe'
import { isBoiler } from './steamBoiler'

/** ブロック pos の、dir の向きの面（管の口）。pos + dir が口の先のブロック */
export interface PipeFace {
  readonly pos: Vec3
  readonly dir: Direction
}

/** 回るブロック（ポンプ）の回転数。分からなければ null */
export type PumpSpeed = (pos: Vec3) => number | null

/**
 * 管の口の先の種類（`PumpBlockEntity.hasReachedValidEndpoint`）。handler は液体を出し入れするブロック、open は開いた口
 * （TP-PUMP-OPEN-END）、outside は設計図の外（開いた口とみなす）、pump は向きの合うポンプ、range は届く距離の端（ゲームはそこも端にする）
 */
export type EndKind = 'handler' | 'open' | 'outside' | 'pump' | 'range'

/** 道の端の口。smart はポンプから端までの道の上のスマートな液体の管（TP-SMART-FLUID-PIPE） */
interface PumpEnd {
  readonly face: PipeFace
  readonly kind: EndKind
  readonly smart: readonly Vec3[]
}

/** ポンプの片側の圧力：口ごとの、ポンプの |回転数| に対する割合と、道の端の口 */
interface PumpSide {
  readonly share: ReadonlyMap<string, number>
  readonly ends: readonly PumpEnd[]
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

/** 行き先に届く量（ドレインから運び出す量にも使う） */
export interface PipedSupply {
  /** 1 tick に届く量（mB。Fabric も同じ mB で数える） */
  readonly perTick: number
  /** 出どころの入れ物に入る量で perTick を抑えたときの、管だけなら届く量。入れ物にたまっている間は、この速さで届く */
  readonly pipePerTick?: number
  /** 出どころの圧力が、管の分かれ目で割られた */
  readonly reduced: boolean
  /** ほかの行き先とも分けた */
  readonly split: boolean
  /** 受け取り続けるとした行き先（TP-PUMP-SHARE の 4）と分けた・その行き先へ運び出すとした（仮定に載せる） */
  readonly shared: boolean
  /** 受け取りきれない行き先（満杯になるタンクなど）の分がここへ回った。運び出す量なら、行き先が受け取る分で抑えた */
  readonly full: boolean
}

/** 行き先のブロックが 1 tick に受け取る量（TP-PUMP-SHARE）。perTick は限りがなければ Infinity。assumed は受け取り続けるとした */
interface Capacity {
  readonly perTick: number
  readonly assumed: boolean
}

const ENDLESS: Capacity = { perTick: Infinity, assumed: false }
const ASSUMED: Capacity = { perTick: Infinity, assumed: true }
/** 受け取らない（満杯になったあと、使わない。TP-PUMP-DEMAND・TP-PUMP-BOILER-SINK） */
const NOTHING: Capacity = { perTick: 0, assumed: false }

/** 出どころの口1つから運び出す量（TP-ITEM-DRAIN-RATE） */
interface Outflow {
  /** 行き先が受け取る分で抑えた量 */
  readonly perTick: number
  /** 抑える前の、取り出す量 */
  readonly transfer: number
  readonly reduced: boolean
  /** 受け取り続けるとした行き先がある */
  readonly assumed: boolean
}

/**
 * 物の通り道の計算で決まる、行き先のスパウト・ベイスン pos が液体 fluid を 1 tick に使う量（mB。TP-PUMP-DEMAND。#332）。
 * 決まらなければ null（受け取り続けるとする）
 */
export type MachineDemand = (pos: Vec3, fluid: string | null) => number | null

/**
 * PipePressure の決め方：開いた口（TP-PUMP-OPEN-END）に使うタグと版（なければ内蔵のタグと設計図の版）、
 * 設定の `pipesPlaceFluidSourceBlocks`（TP-PUMP-OPEN-SINK。なければ true）、行き先の機械が使う量（TP-PUMP-DEMAND。なければ決まらない）
 */
export interface PipePressureOptions {
  readonly tags?: CreateTags
  readonly version?: CreateVersion
  /** 大釜の決まり。なければ版で決める */
  readonly cauldrons?: CauldronRule | undefined
  readonly placeSources?: boolean
  readonly demand?: MachineDemand
}

/** 仮定に載せる文と位置 */
export interface PipeNote {
  readonly pos: Vec3
  readonly text: string
}

/** 開いた口の決め方に使う、タグと版。note は仮定に載せる文を覚える */
interface OpenEndContext {
  readonly tags: CreateTags
  readonly version: CreateVersion
  readonly cauldrons: CauldronRule
  readonly note: (pos: Vec3, text: string) => void
}

/** スパウトが液体を入れる物を置く、2段下のブロック（`BeltProcessingBehaviour`。TP-PUMP-DEMAND） */
const SPOUT_TARGETS = new Set(['create:belt', 'create:depot', 'create:weighted_ejector'])
const WATER = 'minecraft:water'

function key(p: Vec3): string {
  return `${p[0]},${p[1]},${p[2]}`
}

export function faceKey(f: PipeFace): string {
  return `${key(f.pos)}|${f.dir}`
}

/** 口の先のブロックの位置 */
function beyond(f: PipeFace): Vec3 {
  return addVec3(f.pos, directionVector(f.dir))
}

/** ポンプが押す向き（TP-SPOUT-PUMP）。生データに `Reversed=true` が残る古いポンプは `facing` の反対。向きがなければ null */
export function pumpFront(state: BlockState, be: RawNbt | null): Direction | null {
  const facing = state.properties.facing
  if (!facing || !isDirection(facing)) return null
  return nbtBoolean(be, 'Reversed') === true ? oppositeDirection(facing) : facing
}

/**
 * 管（ポンプを除く）がつながる面（`canHaveFlowToward`）。管でなければ null。
 * バルブは閉じていてもつながる（圧力は通る。液体を通すかは `enabled` で決まる。TP-SPOUT-VALVE）。
 * スマートな液体の管は軸の2つの面（フィルターによらず圧力は通る。TP-SMART-FLUID-PIPE）
 */
export function pipeFaces(state: BlockState): Direction[] | null {
  const id = state.id.toString()
  const p = state.properties
  if (id === 'create:fluid_pipe' || id === 'create:encased_fluid_pipe') return DIRECTIONS.filter((d) => p[d] === 'true')
  if (id === 'create:glass_fluid_pipe') return DIRECTIONS.filter((d) => directionAxis(d) === p.axis)
  if (id === SMART_FLUID_PIPE) {
    const axis = smartPipeAxis(state)
    return DIRECTIONS.filter((d) => directionAxis(d) === axis)
  }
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
export function createHandler(state: BlockState, side: Direction): boolean {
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

/**
 * cur の face の面の先が、道の端か（`hasReachedValidEndpoint`）。pull はポンプが吸う側か。
 * 端でなく、つながった管なら null（その先をたどる）。管でも端でもない（行き止まり）ときも null
 */
function endAt(bp: Blueprint, cur: Vec3, face: Direction, pull: boolean, ctx: OpenEndContext): EndKind | null {
  const next = addVec3(cur, directionVector(face))
  // 設計図の外は空気（開いた口）とみなす
  if (bp.locate(next) === null) return 'outside'
  const state = bp.get(next)
  // 空きは空気
  if (!state) return 'open'
  const side = oppositeDirection(face)
  if (state.id.toString() === 'create:mechanical_pump') {
    const front = pumpFront(state, bp.blockEntityAt(next))
    // 向きの合うポンプは、吸う・押すが逆なら端。同じなら端でもなく、たどらない
    if (front && directionAxis(front) === directionAxis(face)) return (side !== front) !== pull ? 'pump' : null
  }
  if (pipeFaces(state)?.includes(side)) return null
  const ns = state.id.namespace
  const contact = addonView(bp)?.contactAt(next) ?? null
  if (contact) return contact.fluids.includes(side) ? 'handler' : isOpenEndBlock(state, side, ctx.version, ctx.tags, contact, ctx.cauldrons) ? 'open' : null
  // ほかの Mod のブロックは液体を出し入れするとみなす。液体のブロック・形の決まるブロックは除く（TP-PUMP-OPEN-END。#332）
  if (ns === 'create' ? createHandler(state, side) : ns !== 'minecraft' && !plainModBlock(state, ctx.tags)) return 'handler'
  return isOpenEndBlock(state, side, ctx.version, ctx.tags, null, ctx.cauldrons) ? 'open' : null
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
function traceSide(bp: Blueprint, pump: Vec3, side: Direction, pull: boolean, range: number, ctx: OpenEndContext): PumpSide {
  const share = new Map<string, number>([[faceKey({ pos: pump, dir: side }), 1]])
  const startEnd = endAt(bp, pump, side, pull, ctx)
  if (startEnd) return { share, ends: [{ face: { pos: pump, dir: side }, kind: startEnd, smart: [] }] }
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
  // ポンプから各管までの、幅優先でたどった道の上のスマートな液体の管
  const isSmart = (pos: Vec3): boolean => bp.get(pos)!.id.toString() === SMART_FLUID_PIPE
  const smartPath = new Map<string, readonly Vec3[]>([[key(first), isSmart(first) ? [first] : []]])
  const targets = new Map<string, PumpEnd>()
  const visited = new Set<string>()
  const frontier: { readonly dist: number; readonly pos: Vec3 }[] = [{ dist: 1, pos: first }]
  for (let entry = frontier.shift(); entry; entry = frontier.shift()) {
    const { dist, pos } = entry
    if (visited.has(key(pos))) continue
    visited.add(key(pos))
    const smart = smartPath.get(key(pos))!
    for (const face of pipeFaces(bp.get(pos)!)!) {
      const next = addVec3(pos, directionVector(face))
      // ポンプへ戻る口
      if (key(next) === key(pump)) continue
      const end = endAt(bp, pos, face, pull, ctx)
      const node = graph.get(key(pos))!
      const here: PipeFace = { pos, dir: face }
      if (end) {
        node.faces.set(face, pull)
        targets.set(faceKey(here), { face: here, kind: end, smart })
        continue
      }
      if (!connectedPipe(bp, next, face) || visited.has(key(next))) continue
      node.faces.set(face, pull)
      if (dist + 1 >= range) {
        targets.set(faceKey(here), { face: here, kind: 'range', smart })
        continue
      }
      nodeAt(next, dist + 1).faces.set(oppositeDirection(face), !pull)
      if (!smartPath.has(key(next))) smartPath.set(key(next), isSmart(next) ? [...smart, next] : smart)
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

/** 行き先の組（1つのブロック、液体タンクは組）。k はつながる口の数、cap は受け取る量 */
interface Group {
  readonly k: number
  readonly cap: Capacity
  readonly ours: boolean
}

/**
 * 取り出した量 total を、行き先の組に分ける（`FluidNetwork.tick`。TP-PUMP-SHARE）。口ごとに等しく分け、受け取る量が分けた量より
 * 少ない組は受け取る量だけ受け取って外し、残りをほかの組で分け直す。組ごとの受け取った量と、受け取りきれなかった組
 */
function distribute(total: number, groups: ReadonlyMap<string, Group>): { got: Map<string, number>; capped: Set<string> } {
  const got = new Map<string, number>()
  const capped = new Set<string>()
  const active = new Map(groups)
  let rest = total
  // 組を外すたびに分け直す（こちらの行き先は限りがないので外れず、口の数は 0 にならない）
  for (;;) {
    const ports = [...active.values()].reduce((s, g) => s + g.k, 0)
    const each = rest / ports
    const full = [...active].filter(([, g]) => g.cap.perTick < g.k * each)
    if (full.length === 0) {
      for (const [k, g] of active) got.set(k, g.k * each)
      break
    }
    for (const [k, g] of full) {
      got.set(k, g.cap.perTick)
      rest -= g.cap.perTick
      capped.add(k)
      active.delete(k)
    }
  }
  return { got, capped }
}


/** スパウト・ベイスンが液体を使うか（TP-PUMP-DEMAND）。'none' は使わない、'items' は届く物で決まる、'assumed' は決まらない */
type MachineUse = 'none' | 'items' | 'assumed'

/**
 * スパウトが液体を使うか（TP-PUMP-DEMAND の 1）。2段下がベルト・デポ・重さ付きイジェクターで、間の1段が機械を通すなら、届く物で決まる。
 * Minecraft・Create のブロック（土・大釜は一度入れれば終わる）と何もないときは使わない。6.0 の耕地（乾くとまた入れる）と、
 * ほかの Mod のブロック（ブロックへ入れる決まりを持ちうる）は決まらない
 */
function spoutUse(bp: Blueprint, pos: Vec3, version: CreateVersion): MachineUse {
  const target = bp.get(addVec3(pos, [0, -2, 0]))
  const id = target?.id.toString()
  if (id !== undefined && SPOUT_TARGETS.has(id)) return letsMachineThrough(bp.get(addVec3(pos, [0, -1, 0]))) ? 'items' : 'none'
  const ns = target?.id.namespace
  if (ns !== undefined && ns !== 'minecraft' && ns !== 'create') return 'assumed'
  return version === '6.0' && id === 'minecraft:farmland' ? 'assumed' : 'none'
}

/** ベイスンが液体を使うか（TP-PUMP-DEMAND の 2）。2段上がミキサー・プレスなら、届く物で決まる */
function basinUse(bp: Blueprint, pos: Vec3): MachineUse {
  const id = bp.get(addVec3(pos, [0, 2, 0]))?.id.toString()
  return id === 'create:mechanical_mixer' || id === 'create:mechanical_press' ? 'items' : 'none'
}

/** 液体タンクの組（生データの `Controller` が同じ、隣り合う同じタンク。TP-PUMP-SHARE の 4） */
export function tankGroup(bp: Blueprint, pos: Vec3): Vec3[] {
  // 横置きのタンク（AD-TANK）は、Create のタンクとは組にならない
  const kind = (p: Vec3): string => `${bp.get(p)?.id.toString()}|${addonView(bp)?.tankAt(p) ? 'addon' : ''}`
  const id = kind(pos)
  const controller = (p: Vec3): string | null => {
    const be = bp.blockEntityAt(p)
    const c = nbtPos(be, 'Controller')
    return c ? key(c) : be ? key(p) : null
  }
  const mine = controller(pos)
  const members: Vec3[] = [pos]
  const seen = new Set([key(pos)])
  for (let i = 0; i < members.length; i++) {
    for (const d of DIRECTIONS) {
      const p = addVec3(members[i]!, directionVector(d))
      if (seen.has(key(p)) || kind(p) !== id || controller(p) !== mine) continue
      seen.add(key(p))
      members.push(p)
    }
  }
  return members
}

/**
 * 液体の管の圧力と送る量（TP-PUMP-PRESSURE・TP-PUMP-FLOW・TP-PUMP-SHARE）。speed はポンプの回転数（分からなければ null）。
 * range はポンプが圧力を届ける距離（`mechanicalPumpRange`）
 */
export class PipePressure {
  private readonly sides = new Map<string, PumpSide>()
  private readonly ctx: OpenEndContext
  private readonly placeSources: boolean
  private readonly demand: MachineDemand
  /** 仮定に載せる文（位置と文ごとに1つ） */
  private readonly noted = new Map<string, PipeNote>()

  constructor(
    private readonly bp: Blueprint,
    private readonly speed: PumpSpeed,
    private readonly range: number,
    options: PipePressureOptions = {},
  ) {
    const note = (pos: Vec3, text: string): void => {
      this.noted.set(`${key(pos)}|${text}`, { pos, text })
    }
    const version = options.version ?? createVersionOf(bp)
    this.ctx = { tags: options.tags ?? BUILTIN_CREATE_TAGS, version, cauldrons: options.cauldrons ?? CREATE_RULES[version].cauldrons, note }
    this.placeSources = options.placeSources ?? true
    this.demand = options.demand ?? (() => null)
  }

  /** これまでの計算で、仮定に載せる文（開いた口の形・暑い次元・液体の形。TP-PUMP-OPEN-END・TP-PUMP-OPEN-SINK） */
  notes(): PipeNote[] {
    return [...this.noted.values()]
  }

  private pumpSide(pump: Vec3, side: Direction): PumpSide {
    const k = faceKey({ pos: pump, dir: side })
    let r = this.sides.get(k)
    if (!r) {
      const front = pumpFront(this.bp.get(pump)!, this.bp.blockEntityAt(pump))
      r = traceSide(this.bp, pump, side, side !== front, this.range, this.ctx)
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
   * 出どころの口 source から、吸うポンプ pump までの道のスマートな液体の管が、液体を通すか（TP-SMART-PIPE-DRAIN。#332）。
   * 通さなければ、そのポンプの先へは液体が流れない
   */
  private pullPasses(pump: PipeFace, source: PipeFace, passes: (pipe: Vec3) => boolean): boolean {
    return this.pumpSide(pump.pos, pump.dir)
      .ends.filter((e) => faceKey(e.face) === faceKey(source))
      .every((e) => e.smart.every(passes))
  }

  /**
   * 出どころの口から送る液体の行き先（液体を出し入れするブロックの口と、開いた口）。圧力をかけるポンプの押す側の端で、
   * 回っているポンプの端なら、その押す側の端もたどる（直列のポンプ）。
   * passes は、道の上のスマートな液体の管が液体を通すか（TP-SMART-FLUID-PIPE）。outside は設計図の外へ続く端がある
   */
  private targets(pumps: readonly PipeFace[], passes: (pipe: Vec3) => boolean): { faces: PipeFace[]; opens: PipeFace[]; outside: boolean } {
    const found = new Map<string, PipeFace>()
    const opens = new Map<string, PipeFace>()
    const seen = new Set<string>()
    let outside = false
    const visit = (pump: Vec3, pullSide: Direction): void => {
      if (seen.has(key(pump))) return
      seen.add(key(pump))
      const push = oppositeDirection(pullSide)
      for (const end of this.pumpSide(pump, push).ends) {
        if (!end.smart.every(passes)) continue
        if (end.kind === 'outside') outside = true
        if (end.kind === 'handler') found.set(faceKey(end.face), end.face)
        if (end.kind === 'open') opens.set(faceKey(end.face), end.face)
        if (end.kind !== 'pump') continue
        const next = beyond(end.face)
        if (this.speed(next) !== 0) visit(next, oppositeDirection(end.face.dir))
      }
    }
    for (const p of pumps) visit(p.pos, p.dir)
    return { faces: [...found.values()], opens: [...opens.values()], outside }
  }

  /** 行き先のブロックの組の名前（液体タンクは組の一番小さい位置。ほかはブロックの位置）と、組のブロック */
  private group(pos: Vec3): { key: string; members: readonly Vec3[] } {
    // 中身を共有する入れ物は、離れていても1つの組（AD-ET-FLUID）
    const shared = addonView(this.bp)?.sharedParts(pos, 'fluid')
    if (shared) return { key: key(shared[0]!), members: shared }
    if (this.bp.get(pos)!.id.toString() !== 'create:fluid_tank') return { key: key(pos), members: [pos] }
    const members = tankGroup(this.bp, pos)
    return { key: members.map(key).sort()[0]!, members }
  }

  /** 開いた口 face が液体 fluid を 1 tick に受け取る量（TP-PUMP-OPEN-SINK）。液体が分からなければ 0（受け取らないとする） */
  private openIntake(face: PipeFace, fluid: string | null): number {
    if (fluid === null) return 0
    const at = beyond(face)
    const intake = openEndIntake(this.bp.get(at), fluid, { version: this.ctx.version, tags: this.ctx.tags, placeSources: this.placeSources, contact: addonView(this.bp)?.contactAt(at) })
    for (const text of intake.notes) this.ctx.note(at, text)
    return intake.perTick
  }

  /** スパウト・ベイスンの受け取る量（TP-PUMP-DEMAND） */
  private machine(pos: Vec3, fluid: string | null, use: MachineUse): Capacity {
    if (use === 'none') return NOTHING
    const demand = use === 'items' ? this.demand(pos, fluid) : null
    return demand === null ? ASSUMED : { perTick: demand, assumed: false }
  }

  /**
   * 行き先のブロックが液体 fluid（分からなければ null）を 1 tick に受け取る量（TP-PUMP-SHARE の c）。
   * memo は1回の計算の中で組ごとの量を覚える（たどっている途中の組は、受け取り続けるとする）
   */
  private capacity(pos: Vec3, isDestination: (p: Vec3) => boolean, memo: Map<string, Capacity>, fluid: string | null, passes: (pipe: Vec3) => boolean): Capacity {
    if (isDestination(pos)) return ENDLESS
    const id = this.bp.get(pos)!.id.toString()
    switch (id) {
      case 'create:creative_fluid_tank':
        return ENDLESS
      case 'create:spout':
        return this.machine(pos, fluid, spoutUse(this.bp, pos, this.ctx.version))
      case 'create:basin':
        return this.machine(pos, fluid, basinUse(this.bp, pos))
      case 'create:hose_pulley':
        // ブロックの形のない液体は受け取らない（HosePulleyFluidHandler.fill）。ほかは世界の形で決まる
        return fluid !== null && noBlockForm(fluid, this.ctx.version) ? NOTHING : ASSUMED
      case 'create:fluid_tank':
      case 'create:item_drain':
        break
      default:
        if (!addonView(this.bp)?.sharedParts(pos, 'fluid')) return ASSUMED
    }
    const g = this.group(pos)
    // ボイラーの組は、水を全部受け取り、ほかの液体は受け取らない（TP-PUMP-BOILER-SINK）
    if (id === 'create:fluid_tank' && isBoiler(this.bp, g.members)) {
      if (fluid === null) return ASSUMED
      return stillFluid(fluid) === WATER ? ENDLESS : NOTHING
    }
    const before = memo.get(g.key)
    if (before) return before
    memo.set(g.key, ASSUMED)
    // 抜かれる分だけ受け取る：組の口から、回っているポンプが吸って取り出す量の合計
    let perTick = 0
    let assumed = false
    for (const face of this.outlets(g.members, id === 'create:item_drain')) {
      const out = this.flowOut(face, isDestination, memo, fluid, passes)
      if (!out) {
        perTick = Infinity
        assumed = true
        break
      }
      perTick += out.perTick
      if (out.assumed) assumed = true
    }
    // 中身を共有する入れ物を設計図の中で誰も吸わないなら、設計図の外で受け取るとみなす（AD-ET-FLUID）
    const cap = perTick === 0 && addonView(this.bp)?.sharedParts(pos, 'fluid') ? ASSUMED : { perTick, assumed }
    memo.set(g.key, cap)
    return cap
  }

  /** ブロックの組の口（隣の管・軸の合うポンプの、組を向いた面）。ドレインは上の面を除く */
  private outlets(members: readonly Vec3[], drain: boolean): PipeFace[] {
    const inside = new Set(members.map(key))
    const faces: PipeFace[] = []
    for (const m of members) {
      for (const d of DIRECTIONS) {
        const p = addVec3(m, directionVector(d))
        if (inside.has(key(p)) || (drain && d === 'up')) continue
        const state = this.bp.get(p)
        if (!state) continue
        const back = oppositeDirection(d)
        const front = state.id.toString() === 'create:mechanical_pump' ? pumpFront(state, this.bp.blockEntityAt(p)) : null
        if ((front && directionAxis(front) === directionAxis(d)) || pipeFaces(state)?.includes(back)) faces.push({ pos: p, dir: back })
      }
    }
    return faces
  }

  /**
   * 出どころの口 source から、行き先が受け取る分だけ運び出す量（TP-ITEM-DRAIN-RATE・TP-PUMP-SHARE の 4）。
   * 設計図の外へ続く端・受け取り続ける行き先があれば抑えない。回転数の分からないポンプがあれば null。
   * fluid は運び出す液体（分からなければ null）、passes は道の上のスマートな液体の管がその液体を通すか（TP-SMART-PIPE-DRAIN）
   */
  private flowOut(source: PipeFace, isDestination: (p: Vec3) => boolean, memo: Map<string, Capacity>, fluid: string | null, passes: (pipe: Vec3) => boolean): Outflow | null {
    const p = this.sourcePressure(source)
    if (!p) return null
    const transfer = p.pumps.length > 0 ? transferPerTick(p.pressure) : 0
    if (transfer === 0) return { perTick: 0, transfer, reduced: p.reduced, assumed: false }
    const pumps = p.pumps.filter((pump) => this.pullPasses(pump, source, passes))
    const { faces, opens, outside } = this.targets(pumps, passes)
    if (outside) return { perTick: transfer, transfer, reduced: p.reduced, assumed: true }
    const seen = new Set<string>()
    let room = 0
    let assumed = false
    for (const f of faces) {
      const pos = beyond(f)
      const g = this.group(pos)
      if (seen.has(g.key)) continue
      seen.add(g.key)
      const cap = this.capacity(pos, isDestination, memo, fluid, passes)
      room += cap.perTick
      if (cap.assumed) assumed = true
    }
    // 開いた口は、置かずに消す液体だけを受け取る（TP-PUMP-OPEN-SINK）
    for (const o of opens) room += this.openIntake(o, fluid)
    // 受け取り続けるとした行き先があれば、抑えない（room が Infinity）
    return { perTick: Math.min(transfer, room), transfer, reduced: p.reduced, assumed }
  }

  /**
   * 出どころの口 sources（見つけた順）から、isDestination のブロックに届く量の合計（TP-PUMP-FLOW・TP-PUMP-SHARE）。
   * 口ごとに、取り出した量を行き先の口に等しく分け、受け取りきれない行き先の分はほかへ回す。行き先の受け取る量は、
   * 前の口が入れた分を引いて使う。passes は道の上のスマートな液体の管が液体を通すか。fluid は送る液体（ボイラー・開いた口・
   * 行き先の機械の量を決めるのに使う。分からなければ null）。
   * 口がない・回転数の分からないポンプがある・どれかの口の行き先にこのブロックが入らないときは null
   */
  supplyFrom(
    sources: readonly PipeFace[],
    isDestination: (pos: Vec3) => boolean,
    passes: (pipe: Vec3) => boolean = () => true,
    fluid: string | null = null,
  ): PipedSupply | null {
    if (sources.length === 0) return null
    const memo = new Map<string, Capacity>()
    const used = new Map<string, number>()
    let perTick = 0
    let reduced = false
    let split = false
    let shared = false
    let full = false
    for (const source of sources) {
      const p = this.sourcePressure(source)
      if (!p) return null
      // 回っているポンプが吸わなければ、液体は動かない
      const pumps = p.pumps.filter((pump) => this.pullPasses(pump, source, passes))
      if (pumps.length === 0) continue
      const groups = new Map<string, Group>()
      const { faces, opens } = this.targets(pumps, passes)
      for (const f of faces) {
        const pos = beyond(f)
        const g = this.group(pos)
        const before = groups.get(g.key)
        if (before) {
          groups.set(g.key, { ...before, k: before.k + 1 })
          continue
        }
        const ours = isDestination(pos)
        const cap = this.capacity(pos, isDestination, memo, fluid, passes)
        groups.set(g.key, { k: 1, ours, cap: { ...cap, perTick: cap.perTick - (used.get(g.key) ?? 0) } })
      }
      // 置かずに消す開いた口も行き先（TP-PUMP-OPEN-SINK）。受け取らない開いた口は数えない
      for (const o of opens) {
        const intake = this.openIntake(o, fluid)
        if (intake === 0) continue
        const k = `open|${faceKey(o)}`
        groups.set(k, { k: 1, ours: false, cap: { perTick: intake - (used.get(k) ?? 0), assumed: false } })
      }
      if (![...groups.values()].some((g) => g.ours)) return null
      const total = transferPerTick(p.pressure)
      const { got, capped } = distribute(total, groups)
      for (const [k, g] of groups) {
        const amount = got.get(k)!
        if (g.ours) {
          perTick += amount
          continue
        }
        split = true
        if (g.cap.assumed) shared = true
        if (capped.has(k)) full = true
        used.set(k, (used.get(k) ?? 0) + amount)
      }
      if (p.reduced) reduced = true
    }
    return { perTick, reduced, split, shared, full }
  }

  /** 出どころの口 source から、isDestination のブロックに届く量（supplyFrom の口1つの版） */
  supplyTo(source: PipeFace, isDestination: (pos: Vec3) => boolean): PipedSupply | null {
    return this.supplyFrom([source], isDestination)
  }

  /**
   * 出どころの口 sources から運び出す量の合計（TP-ITEM-DRAIN-RATE）。口ごとに、行き先が受け取る分（TP-PUMP-SHARE）まで。
   * fluid は運び出す液体（分からなければ null）、passes はスマートな液体の管がその液体を通すか（TP-SMART-PIPE-DRAIN）。
   * 回転数の分からないポンプがあれば null
   */
  outflow(sources: readonly PipeFace[], fluid: string | null, passes: (pipe: Vec3) => boolean): PipedSupply | null {
    const memo = new Map<string, Capacity>()
    let perTick = 0
    let reduced = false
    let shared = false
    let full = false
    for (const s of sources) {
      const out = this.flowOut(s, () => false, memo, fluid, passes)
      if (!out) return null
      perTick += out.perTick
      if (out.reduced) reduced = true
      if (out.assumed) shared = true
      if (out.perTick < out.transfer) full = true
    }
    return { perTick, reduced, split: false, shared, full }
  }

  /** 出どころの口 source から 1 tick に取り出す量（mB）。回転数が分からなければ null */
  transfer(source: PipeFace): number | null {
    const p = this.sourcePressure(source)
    return p ? transferPerTick(p.pressure) : null
  }
}
