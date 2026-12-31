// 周りに決まった形を組んで使う機械の形と、高炉の熱（docs/techreborn.md「組み立てる機械」）。

import type { BlockState } from '../../domain/blockState'
import type { Blueprint } from '../../domain/blueprint'
import { DIRECTIONS, directionVector, type Direction } from '../../domain/direction'
import { addVec3, type Vec3 } from '../../domain/vec3'
import { CASING_HEAT, type ShapeId } from './trBlocks'

/** 形の1マス。at は、機械の後ろが東のときの、機械からの位置 */
interface Cell {
  readonly at: Vec3
  /** 要るブロックの名前（画面に出す） */
  readonly wants: string
  readonly ok: (state: BlockState | null) => boolean
}

export interface ShapeProblem {
  readonly pos: Vec3
  readonly wants: string
}

const id = (s: BlockState | null): string => s?.id.toString() ?? 'minecraft:air'

const is = (block: string, wants: string): Omit<Cell, 'at'> => ({ wants, ok: (s) => id(s) === block })
const BASIC = is('techreborn:basic_machine_casing', '基本の機械ケーシング')
const ADVANCED = is('techreborn:advanced_machine_casing', '発展した機械ケーシング')
const INDUSTRIAL = is('techreborn:industrial_machine_casing', '工業用機械ケーシング')
const AIR = is('minecraft:air', '空気')
const ANY_CASING: Omit<Cell, 'at'> = { wants: '機械ケーシング', ok: (s) => id(s) in CASING_HEAT }
const WATER: Omit<Cell, 'at'> = { wants: '水', ok: (s) => ['minecraft:water', 'minecraft:bubble_column'].includes(id(s)) }
const isLava = (s: BlockState | null): boolean => id(s) === 'minecraft:lava'
const LAVA_OR_AIR: Omit<Cell, 'at'> = { wants: '溶岩（源）か空気', ok: (s) => id(s) === 'minecraft:air' || (isLava(s) && (s!.properties.level ?? '0') === '0') }
const NOT_ADVANCED: Omit<Cell, 'at'> = { wants: '作る液体の源（発展した機械ケーシング以外）', ok: (s) => !ADVANCED.ok(s) }
const LIT_LAMP: Omit<Cell, 'at'> = { wants: '点いているランプ', ok: (s) => ['techreborn:lamp_incandescent', 'techreborn:lamp_led'].includes(id(s)) && s!.properties.active === 'true' }

type Layer = readonly [outer: Omit<Cell, 'at'>, center: Omit<Cell, 'at'>]

/** 3×3 の段を下から積んだ形。from は最初のマスの位置 */
function layers(from: Vec3, list: readonly Layer[]): Cell[] {
  return list.flatMap(([outer, center], y) =>
    [0, 1, 2].flatMap((x) => [0, 1, 2].map((z): Cell => ({ at: addVec3(from, [x, y, z]), ...(x === 1 && z === 1 ? center : outer) }))),
  )
}

const BEHIND: Vec3 = [1, 0, -1]
const BELOW: Vec3 = [-1, -3, -1]

const SHAPES: Readonly<Record<Exclude<ShapeId, 'fusion'>, readonly Cell[]>> = {
  grinder: layers([1, -1, -1], [[BASIC, BASIC], [ADVANCED, WATER], [BASIC, BASIC]]),
  blastFurnace: layers(BEHIND, [[ANY_CASING, ANY_CASING], [ANY_CASING, LAVA_OR_AIR], [ANY_CASING, LAVA_OR_AIR], [ANY_CASING, ANY_CASING]]),
  distillationTower: layers(BEHIND, [[BASIC, BASIC], [INDUSTRIAL, AIR], [BASIC, AIR], [INDUSTRIAL, INDUSTRIAL]]),
  vacuumFreezer: layers(BELOW, [[ADVANCED, ADVANCED], [INDUSTRIAL, AIR], [ADVANCED, ADVANCED]]),
  implosionCompressor: layers(BELOW, [[ADVANCED, ADVANCED], [ADVANCED, AIR], [ADVANCED, ADVANCED]]),
  fluidReplicator: layers(BEHIND, [[ADVANCED, NOT_ADVANCED]]),
  greenhouse: [2, 5, 8].flatMap((x) => [-3, 0, 3].map((z): Cell => ({ at: [x, 3, z], ...LIT_LAMP }))),
}

/** 核融合炉のコイルの輪（TR-FUSION-RING）。size は画面で選ぶ大きさ */
export function fusionRing(size: number): Vec3[] {
  const cells: Vec3[] = []
  const middle = Math.trunc(size / 2)
  const height = Math.ceil(size * 0.05)
  for (let x = -size; x < size; x++) {
    for (let z = -size; z < size; z++) {
      for (let y = -height; y <= height; y++) {
        if ((middle - Math.hypot(x, z)) ** 2 + y ** 2 < (size * 0.05) ** 2) cells.push([x, y, z])
      }
    }
  }
  return cells
}

/** 機械の後ろが東のときの位置を、機械の向きに合わせて回す */
const TURNS: Readonly<Record<string, (v: Vec3) => Vec3>> = {
  west: (v) => v,
  north: ([x, y, z]) => [-z, y, x],
  east: ([x, y, z]) => [-x, y, -z],
  south: ([x, y, z]) => [z, y, -x],
}

/** 形のマスの、設計図での位置 */
export function shapeCells(pos: Vec3, facing: Direction, shape: ShapeId, fusionSize = 6): { readonly pos: Vec3; readonly wants: string; readonly ok: Cell['ok'] }[] {
  const cells = shape === 'fusion' ? fusionRing(fusionSize).map((at): Cell => ({ at, ...is('techreborn:fusion_coil', '核融合コイル') })) : SHAPES[shape]
  return cells.map((c) => ({ pos: addVec3(pos, TURNS[facing]!(c.at)), wants: c.wants, ok: c.ok }))
}

/** 形と違うマス。空なら形ができている（TR-SHAPE） */
export function shapeProblems(bp: Blueprint, pos: Vec3, facing: Direction, shape: ShapeId, fusionSize = 6): ShapeProblem[] {
  return shapeCells(pos, facing, shape, fusionSize).filter((c) => !c.ok(bp.get(c.pos))).map(({ pos: at, wants }) => ({ pos: at, wants }))
}

/** 高炉の熱（TR-HEAT）。形ができているときだけ呼ぶ */
export function furnaceHeat(bp: Blueprint, pos: Vec3, facing: Direction): number {
  const center = addVec3(pos, TURNS[facing]!([2, 0, 0]))
  // 面でつながったケーシングを全部集める。3×4×3 からはみ出していると、熱が出ない
  const cells: Vec3[] = [center]
  const seen = new Set([center.join()])
  let heat = 0
  for (const c of cells) {
    if (c[0] < center[0] - 1 || c[0] > center[0] + 1 || c[1] < center[1] || c[1] > center[1] + 3 || c[2] < center[2] - 1 || c[2] > center[2] + 1) return 0
    heat += CASING_HEAT[id(bp.get(c))]!
    for (const d of DIRECTIONS) {
      const next = addVec3(c, directionVector(d))
      if (seen.has(next.join()) || !(id(bp.get(next)) in CASING_HEAT)) continue
      seen.add(next.join())
      cells.push(next)
    }
  }
  return heat + (isLava(bp.get(addVec3(center, [0, 1, 0]))) && isLava(bp.get(addVec3(center, [0, 2, 0]))) ? 500 : 0)
}
