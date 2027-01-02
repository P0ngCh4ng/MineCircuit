// AE2 のネットワークの節と線（docs/ae2.md「つながり」）。設計図を1回読んで作る。

import type { BlockState } from '../../domain/blockState'
import type { Blueprint } from '../../domain/blueprint'
import { DIRECTIONS, directionVector, oppositeDirection, type Direction } from '../../domain/direction'
import type { RawNbt } from '../../domain/nbt'
import { addVec3, type Vec3 } from '../../domain/vec3'
import type { AssumptionLog } from '../assumptionLog'
import { nbtBoolean, nbtNumber } from '../nbtValues'
import { AE2_NAMESPACE, BLOCK_DEVICES, busPart, CABLE_BUS, openFaces, PART_DEVICES, parseCable, type DeviceDef } from './ae2Blocks'
import { findShapes, type Shape } from './ae2Shapes'
import { ae2VersionOf, type Ae2Version } from './ae2Version'

/** 節1つ。ブロック・ケーブル・部品のどれか。ME の P2P などの部品は、内側と外側の2つの節を持つ */
export interface AeNode {
  readonly index: number
  readonly pos: Vec3
  /** 部品なら付いている面、ケーブルなら 'cable'、ブロックなら null */
  readonly place: Direction | 'cable' | null
  /** 部品の外側の節 */
  readonly outer: boolean
  /** ae2: を除いた ID */
  readonly id: string
  readonly device: DeviceDef
  readonly data: RawNbt | null
  /** ケーブルの色。null はどの色ともつながる */
  readonly color: string | null
  readonly faces: ReadonlySet<Direction>
  /** 組み立てたもの。1つ分をまとめて1チャンネルで済む */
  readonly shape: Shape | null
}

/** 2つの節をつなぐ線 */
export interface AeLink {
  readonly a: AeNode
  readonly b: AeNode
}

/** ME の P2P の部品1つ */
export interface MeTunnel {
  readonly inner: AeNode
  readonly outer: AeNode
  readonly output: boolean
  readonly frequency: number
}

export interface AeGraph {
  readonly version: Ae2Version
  readonly nodes: readonly AeNode[]
  readonly links: readonly AeLink[]
  /** 電力だけを分け合う組（quartz_fiber） */
  readonly powerLinks: readonly AeLink[]
  readonly tunnels: readonly MeTunnel[]
  readonly shapes: readonly Shape[]
}

const CABLE_DEVICE = { normal: { needsChannel: false, carry: 'normal', idle: 0 }, dense: { needsChannel: false, carry: 'dense', idle: 0 } } as const
const OUTER_DEVICE: Readonly<Record<string, DeviceDef>> = {
  me_p2p_tunnel: { needsChannel: false, carry: 'dense', idle: 1 },
  toggle_bus: { needsChannel: false, carry: 'normal', idle: 0 },
  inverted_toggle_bus: { needsChannel: false, carry: 'normal', idle: 0 },
  quartz_fiber: { needsChannel: false, carry: 'normal', idle: 0 },
}

const key = (pos: Vec3): string => pos.join(',')

export function buildGraph(bp: Blueprint, log: AssumptionLog): AeGraph {
  const version = ae2VersionOf(bp)
  const nodes: AeNode[] = []
  const links: AeLink[] = []
  const powerLinks: AeLink[] = []
  const tunnels: MeTunnel[] = []
  /** 位置 → その面に出ている節 */
  const facing = new Map<string, Map<Direction, AeNode>>()

  const add = (n: Omit<AeNode, 'index'>): AeNode => {
    const node = { ...n, index: nodes.length }
    nodes.push(node)
    let open = facing.get(key(n.pos))
    if (!open) facing.set(key(n.pos), (open = new Map()))
    for (const d of n.faces) open.set(d, node)
    return node
  }

  const blocks: { pos: Vec3; state: BlockState; data: RawNbt | null }[] = []
  forEachAeBlock(bp, (pos, state, data) => blocks.push({ pos, state, data }))
  const shapes = findShapes(blocks, version)
  const shapeAt = new Map(shapes.flatMap((s) => s.cells.map((c) => [key(c), s] as const)))

  for (const { pos, state, data } of blocks) {
    if (state.id.path === CABLE_BUS) {
      addBus(bp, pos, data)
      continue
    }
    const device = BLOCK_DEVICES[state.id.path]!
    const shape = shapeAt.get(key(pos)) ?? null
    const faces = shape ? shape.facesAt(pos) : openFaces(state, data, version)
    add({ pos, place: null, outer: false, id: state.id.path, device, data, color: null, faces: new Set(faces), shape: shape?.formed ? shape : null })
  }

  function addBus(bp: Blueprint, pos: Vec3, data: RawNbt | null): void {
    const saved = busPart(data, 'cable')
    const cable = saved ? parseCable(saved.id) : null
    if (saved && !cable) log.add(`${saved.id} は、AE2 の計算が知らないケーブルなので、ないものとして計算した`, pos)
    const parts = DIRECTIONS.flatMap((d) => {
      const part = busPart(data, d)
      return part ? [{ d, ...part }] : []
    })
    const taken = new Set(parts.map((p) => p.d))
    const center = cable
      ? add({
          pos,
          place: 'cable',
          outer: false,
          id: saved!.id.slice(AE2_NAMESPACE.length + 1),
          device: CABLE_DEVICE[cable.carry],
          data: saved!.data,
          color: cable.color,
          faces: new Set(DIRECTIONS.filter((d) => !taken.has(d))),
          shape: null,
        })
      : null
    for (const { d, id, data: partData } of parts) {
      const path = id.startsWith(`${AE2_NAMESPACE}:`) ? id.slice(AE2_NAMESPACE.length + 1) : ''
      if (path === 'cable_anchor') continue
      const device = PART_DEVICES[path]
      if (!device) {
        log.add(`${id} は、AE2 の計算が知らない部品なので、ないものとして計算した`, pos)
        continue
      }
      const base = { pos, place: d, id: path, data: partData, color: null, shape: null }
      const inner = add({ ...base, outer: false, device, faces: new Set() })
      if (center) links.push({ a: center, b: inner })
      const outside = OUTER_DEVICE[path]
      if (!outside) continue
      const outer = add({ ...base, outer: true, device: outside, faces: new Set([d]) })
      if (path === 'quartz_fiber') powerLinks.push({ a: inner, b: outer })
      else if (path === 'me_p2p_tunnel') tunnels.push({ inner, outer, output: nbtBoolean(partData, 'output') ?? false, frequency: nbtNumber(partData, 'freq') ?? 0 })
      else if (hasSignal(bp, pos, data, log) === (path === 'toggle_bus')) links.push({ a: inner, b: outer })
    }
  }

  for (const node of nodes) {
    for (const d of node.faces) {
      const other = facing.get(key(addVec3(node.pos, directionVector(d))))?.get(oppositeDirection(d))
      // 1本を2回足さないよう、番号の小さい側から見たときだけ足す
      if (!other || other.index < node.index) continue
      if (node.color !== null && other.color !== null && node.color !== other.color) continue
      links.push({ a: node, b: other })
    }
  }
  return { version, nodes, links, powerLinks, tunnels, shapes }
}

/** 計算で扱う AE2 のブロックを順に渡す */
export function forEachAeBlock(bp: Blueprint, visit: (pos: Vec3, state: BlockState, data: RawNbt | null) => void): void {
  for (const region of bp.regions) {
    region.forEachBlock((x, y, z, state, data) => {
      if (state.id.namespace !== AE2_NAMESPACE) return
      if (state.id.path !== CABLE_BUS && !Object.hasOwn(BLOCK_DEVICES, state.id.path)) return
      const pos = addVec3([x, y, z], region.offset)
      // 重なる位置は、先のリージョンだけを使う
      if (bp.locate(pos)?.region === region) visit(pos, state, data)
    })
  }
}

/** ケーブルのブロックに赤石の信号が届いているか（AE-NET-TOGGLE） */
function hasSignal(bp: Blueprint, pos: Vec3, data: RawNbt | null, log: AssumptionLog): boolean {
  for (const d of DIRECTIONS) {
    if (bp.neighbor(pos, d)?.id.toString() === 'minecraft:redstone_block') return true
  }
  // hasRedstone は、信号ありが 0、なしが 1、まだ調べていないが 2
  if (nbtNumber(data, 'hasRedstone') === 0) {
    log.add('トグルバスの赤石の信号は、保存されたときに届いていたので、届いているとみなした', pos)
    return true
  }
  log.add('トグルバスの赤石の信号は、隣にレッドストーンブロックがなく、保存されたときも届いていないので、ないとみなした', pos)
  return false
}
