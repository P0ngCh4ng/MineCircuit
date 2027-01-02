// 組み立てて使うブロックの形（docs/ae2.md「組み立てるブロック」）：クラフト用 CPU・空間パイロン・量子リング。

import type { BlockState } from '../../domain/blockState'
import { DIRECTIONS, directionVector, type Direction } from '../../domain/direction'
import { addVec3, type Vec3 } from '../../domain/vec3'
import { BLOCK_DEVICES, type ShapeKind } from './ae2Blocks'
import type { Ae2Version } from './ae2Version'

/** CPU の1辺の上限 */
export const CPU_MAX_SIDE = 17

/** 同じ種類で、面でつながったかたまり1つ */
export interface Shape {
  readonly kind: ShapeKind
  readonly cells: readonly Vec3[]
  /** 形ができていない理由。できていれば null */
  readonly problem: string | null
  readonly formed: boolean
  /** そのブロックが、隣とつなげられる面 */
  facesAt(pos: Vec3): readonly Direction[]
}

interface Cell {
  readonly pos: Vec3
  readonly state: BlockState
}

const key = (pos: Vec3): string => pos.join(',')

export function findShapes(blocks: readonly Cell[], version: Ae2Version): Shape[] {
  const left = new Map<string, Cell & { kind: ShapeKind }>()
  for (const b of blocks) {
    const kind = BLOCK_DEVICES[b.state.id.path]?.shape
    if (kind) left.set(key(b.pos), { pos: b.pos, state: b.state, kind })
  }
  const shapes: Shape[] = []
  for (const [at, first] of left) {
    left.delete(at)
    const cells: Cell[] = [first]
    // 見つけた順に隣を調べる。cells は調べている間に伸びる
    for (const c of cells) {
      for (const d of DIRECTIONS) {
        const k = key(addVec3(c.pos, directionVector(d)))
        const next = left.get(k)
        if (next?.kind !== first.kind) continue
        left.delete(k)
        cells.push(next)
      }
    }
    shapes.push(makeShape(first.kind, cells, version))
  }
  return shapes
}

function makeShape(kind: ShapeKind, cells: readonly Cell[], version: Ae2Version): Shape {
  const min = [0, 1, 2].map((a) => Math.min(...cells.map((c) => c.pos[a]!)))
  const size = [0, 1, 2].map((a) => Math.max(...cells.map((c) => c.pos[a]!)) - min[a]! + 1)
  const full = size[0]! * size[1]! * size[2]! === cells.length
  const problem = PROBLEMS[kind](cells, size, full)
  const members = new Set(cells.map((c) => key(c.pos)))
  const toMembers = (pos: Vec3): Direction[] => DIRECTIONS.filter((d) => members.has(key(addVec3(pos, directionVector(d)))))
  return {
    kind,
    cells: cells.map((c) => c.pos),
    problem,
    formed: problem === null,
    facesAt: (pos) => {
      // 11 の空間パイロンは、1列になっていなくても隣とつながり、1つずつチャンネルを使う。15 はつながらない（AE-MB-PYLON）
      if (kind === 'pylon' && version === '11') return DIRECTIONS
      if (problem !== null) {
        // 15 は、形ができていなくても、ブロック状態が formed=true のまま置いた CPU はつながる（AE-MB-CPU-SAVED）
        return kind === 'cpu' && version === '15' && cells.find((c) => key(c.pos) === key(pos))!.state.properties.formed === 'true' ? DIRECTIONS : []
      }
      if (kind !== 'quantum') return DIRECTIONS
      // 量子リングの外とつながるのは、辺の中央の4つだけ。角と中心は、リングの中だけでつながる
      const inside = toMembers(pos)
      return inside.length === 3 ? DIRECTIONS : inside
    },
  }
}

const PROBLEMS: Readonly<Record<ShapeKind, (cells: readonly Cell[], size: readonly number[], full: boolean) => string | null>> = {
  cpu: (cells, size, full) => {
    if (!full) return 'クラフト用の CPU が、すき間のない直方体になっていません。ブロックを足すか、はみ出したブロックを外してください。'
    if (Math.max(...size) > CPU_MAX_SIDE) return `クラフト用の CPU の1辺が ${CPU_MAX_SIDE} ブロックを超えています。小さくしてください。`
    if (!cells.some((c) => c.state.id.path.endsWith('_crafting_storage'))) return 'クラフト用の CPU に、クラフトストレージがありません。1つ以上入れてください。'
    return null
  },
  pylon: (_cells, size, full) => {
    const long = size.filter((n) => n > 1).length
    return full && long === 1 ? null : '空間パイロンは、2つ以上をまっすぐ1列に並べたときだけ動きます。ほかの列と面で触れないように置いてください。'
  },
  quantum: (cells, size, full) => {
    const flat = [...size].sort((a, b) => a - b).join() === '1,3,3'
    const links = cells.filter((c) => c.state.id.path === 'quantum_link')
    const middle = size.map((n) => (n - 1) / 2)
    const min = [0, 1, 2].map((a) => Math.min(...cells.map((c) => c.pos[a]!)))
    const centered = links.length === 1 && links[0]!.pos.every((v, a) => v - min[a]! === middle[a])
    return full && flat && centered ? null : '量子リングは、中心に量子リンク1つ、まわりに量子リング8つを、3×3 の平らな形に置いたときだけ動きます。'
  },
}
