// 組み立てる形を探す（docs/mekanism.md「組み立てる形」。MK-SHAPE）。壁のブロックがつながったまとまりから、中が空いた直方体を見つける。

import type { Blueprint } from '../../domain/blueprint'
import { DIRECTIONS, directionVector, type Direction } from '../../domain/direction'
import { addVec3, type Vec3 } from '../../domain/vec3'
import { isMekanism } from './mkBlocks'

export interface ShapeSpec {
  /** 角と辺に使えるブロック */
  readonly frame: string
  /** 壁の面に置く、出し入れの口 */
  readonly valve: string
  /** 壁の面に置ける、ほかのブロック */
  readonly others?: readonly string[]
  /** 原子炉のガラスだけを使える */
  readonly reactor?: true
  /** 大きさの決まった形の、1 つの面。f は枠、w は壁の面、空白は何を置いてもよい */
  readonly grid?: readonly string[]
  /** 横の大きさの上限。なければ 18 */
  readonly widest?: number
  /** 空気のほかに、中に置けるブロック */
  readonly inner?: RegExp
  /** 壁にちょうど 1 個だけ要るブロック */
  readonly controller?: string
  /** 上が開いていて、上の角には何を置いてもよい。横の大きさは 4 × 4（蒸発塔） */
  readonly tower?: true
}

/** 組み立てられない理由 */
export type ShapeProblem = 'size' | 'hole' | 'edge' | 'inner' | 'wet' | 'controller'

export interface Shape {
  readonly min: Vec3
  readonly size: Vec3
  readonly valves: readonly { readonly pos: Vec3; readonly side: Direction }[]
  /** 壁のブロック。ガラスも入る */
  readonly walls: readonly Vec3[]
  /** 中に置いたブロック */
  readonly inner: readonly Vec3[]
}

export interface Shapes {
  readonly formed: readonly Shape[]
  readonly broken: readonly { readonly pos: Vec3; readonly problem: ShapeProblem }[]
}

const [LEAST, MOST, TOWER] = [3, 18, 4]
const GLASS = /^(structural|reactor)_glass$/
const AIR = /^minecraft:(air|cave_air|void_air)$/
/** 液体が流れる向き */
const SPREAD = DIRECTIONS.filter((d) => d !== 'up')
const key = (p: Vec3): string => p.join()

export function findShapes(bp: Blueprint, spec: ShapeSpec): Shapes {
  const walls = new Map<string, { readonly pos: Vec3; readonly id: string }>()
  bp.forEachBlock((pos, { id }) => {
    if (isMekanism(id.namespace) && ([spec.frame, spec.valve, spec.controller, 'reactor_glass', ...(spec.others ?? [])].includes(id.path) || (id.path === 'structural_glass' && !spec.reactor))) walls.set(key(pos), { pos, id: id.path })
  })
  const seen = new Set<string>()
  const formed: Shape[] = []
  const broken: { pos: Vec3; problem: ShapeProblem }[] = []
  for (const first of walls.values()) {
    if (GLASS.test(first.id) || seen.has(key(first.pos))) continue
    seen.add(key(first.pos))
    const cells = [first]
    for (const c of cells) {
      for (const d of DIRECTIONS) {
        const next = walls.get(key(addVec3(c.pos, directionVector(d))))
        if (!next || seen.has(key(next.pos))) continue
        seen.add(key(next.pos))
        cells.push(next)
      }
    }
    const found = check(bp, spec, cells)
    if ('problem' in found) broken.push(found)
    else formed.push(found)
  }
  return { formed, broken }
}

/** 大きさは、ガラスを除いた壁のブロックの広がりで決まる。外へ出たガラスは数えない */
function check(bp: Blueprint, spec: ShapeSpec, cells: readonly { readonly pos: Vec3; readonly id: string }[]): Shape | { readonly pos: Vec3; readonly problem: ShapeProblem } {
  const solid = cells.filter((c) => !GLASS.test(c.id)).map((c) => c.pos)
  const bound = (f: (...v: number[]) => number): Vec3 => [0, 1, 2].map((a) => solid.reduce((m, p) => f(m, p[a]!), solid[0]![a]!)) as unknown as Vec3
  const [min, max] = [bound(Math.min), bound(Math.max)]
  const size = max.map((v, a) => v - min[a]! + 1) as unknown as Vec3
  const fixed = spec.grid?.length
  if (fixed ? size.some((n) => n !== fixed) : size.some((n, a) => n < (spec.tower && a !== 1 ? TOWER : LEAST) || n > (a === 1 ? MOST : spec.tower ? TOWER : (spec.widest ?? MOST)))) return { pos: solid[0]!, problem: 'size' }
  const at = new Map(cells.map((c) => [key(c.pos), c.id]))
  const valves: { pos: Vec3; side: Direction }[] = []
  const inner: Vec3[] = []
  const walls: Vec3[] = []
  const controllers = cells.filter((c) => c.id === spec.controller)
  for (let x = min[0]; x <= max[0]; x++) {
    for (let y = min[1]; y <= max[1]; y++) {
      for (let z = min[2]; z <= max[2]; z++) {
        const pos: Vec3 = [x, y, z]
        const sides = DIRECTIONS.filter((d) => directionVector(d).some((v, a) => (v < 0 && pos[a] === min[a]) || (v > 0 && pos[a] === max[a])))
        const top = spec.tower && y === max[1]
        if (top && sides.length === 3) continue
        // 立方体なので、どの面から見ても同じ
        const axis = [0, 1, 2].find((a) => pos[a] === min[a] || pos[a] === max[a])
        const mark = spec.grid && axis !== undefined ? spec.grid[pos[axis === 0 ? 1 : 0]! - min[axis === 0 ? 1 : 0]!]![pos[axis === 2 ? 1 : 2]! - min[axis === 2 ? 1 : 2]!] : undefined
        if (mark === ' ') continue
        if (sides.length === (top ? 1 : 0)) {
          const id = bp.get(pos)?.id.toString()
          if (id === undefined || AIR.test(id)) continue
          inner.push(pos)
          continue
        }
        const id = at.get(key(pos))
        if (id === undefined) return { pos, problem: 'hole' }
        if ((mark ? mark === 'f' : sides.length > 1 && !top) && id !== spec.frame) return { pos, problem: 'edge' }
        if (id === spec.valve) valves.push({ pos, side: sides.at(-1)! })
        walls.push(pos)
      }
    }
  }
  // 壁が外へ出ていると、本当の壁が中に入る。壁の穴を先に知らせる
  const wrong = inner.find((p) => !spec.inner?.test(bp.get(p)!.id.toString()))
  if (wrong) return { pos: wrong, problem: 'inner' }
  // 中のブロックに入った液体は、横か下の空いた所へ流れ出る。流れた液体は、中に置けないブロックになる
  const placed = new Set(inner.map(key))
  const inside = (p: Vec3): boolean => p.every((v, a) => v > min[a]! && v < max[a]!)
  const wet = inner.find((p) => !['empty', undefined].includes(bp.get(p)!.properties.fluid_logged) && SPREAD.some((d) => ((next) => inside(next) && !placed.has(key(next)))(addVec3(p, directionVector(d)))))
  if (wet) return { pos: wet, problem: 'wet' }
  if (spec.controller && controllers.length !== 1) return { pos: controllers[1]?.pos ?? solid[0]!, problem: 'controller' }
  return { min, size, valves, inner, walls }
}
