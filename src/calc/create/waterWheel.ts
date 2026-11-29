// 水車が周りの液体の流れから FlowScore を決める（ST-WATER-WHEEL-FLOW）。
// 出典は Create の WaterWheelBlockEntity（determineAndApplyFlowScore・getFlowVectorAtPosition）。
import type { BlockState } from '../../domain/blockState'
import type { Blueprint } from '../../domain/blueprint'
import { DIRECTIONS, directionVector, isDirection, oppositeDirection, type Direction } from '../../domain/direction'
import { addVec3, type Vec3 } from '../../domain/vec3'
import type { FluidField } from '../fluidFlow'
import { AXES, directionAxis, type Axis } from './kineticBlocks'

export interface WaterWheelFlow {
  /** 足し合わせた向きの数（−1〜1 に収める前） */
  readonly score: number
  /** 見るマスに設計図の外があった */
  readonly outside: boolean
  /** 広げる計算で決めた液体の流れを数えた */
  readonly simulated: boolean
}

/** 見るマス（水車の中心からのずれ）。小さい水車は軸に垂直な4方向、大きい水車は2つ先の12マス */
export function waterWheelOffsets(axis: Axis, large: boolean): Vec3[] {
  const a = AXES.indexOf(axis)
  const [u, v] = AXES.map((_, i) => i).filter((i) => i !== a)
  const make = (du: number, dv: number): Vec3 => {
    const p = [0, 0, 0]
    p[u] = du
    p[v] = dv
    return [p[0], p[1], p[2]]
  }
  if (!large) return [make(1, 0), make(-1, 0), make(0, 1), make(0, -1)]
  const result: Vec3[] = []
  for (const s of [2, -2]) {
    for (const side of [-1, 0, 1]) result.push(make(s, side), make(side, s))
  }
  return result
}

/** 置き換えられるブロック（1.18 の Material の isReplaceable が true のもの。1.20 からは canBeReplaced） */
const REPLACEABLE = new Set([
  // 空気
  'minecraft:air',
  'minecraft:cave_air',
  'minecraft:void_air',
  'minecraft:structure_void',
  'minecraft:light',
  // 液体と火
  'minecraft:water',
  'minecraft:lava',
  'minecraft:bubble_column',
  'minecraft:fire',
  'minecraft:soul_fire',
  // 置き換えられる草（REPLACEABLE_PLANT・REPLACEABLE_FIREPROOF_PLANT・REPLACEABLE_WATER_PLANT）。grass は 1.20.3 から short_grass
  'minecraft:grass',
  'minecraft:short_grass',
  'minecraft:tall_grass',
  'minecraft:fern',
  'minecraft:large_fern',
  'minecraft:dead_bush',
  'minecraft:vine',
  'minecraft:glow_lichen',
  'minecraft:hanging_roots',
  'minecraft:nether_sprouts',
  'minecraft:crimson_roots',
  'minecraft:warped_roots',
  'minecraft:seagrass',
  'minecraft:tall_seagrass',
])

/** 1.20 の DataVersion。これより前の雪は、層の数によらず置き換えられる（Material の TOP_SNOW） */
const DATA_VERSION_1_20 = 3463

function isReplaceable(state: BlockState, dataVersion: number): boolean {
  const id = state.id.toString()
  if (id === 'minecraft:snow') return dataVersion < DATA_VERSION_1_20 || state.properties.layers === '1'
  return REPLACEABLE.has(id)
}

/** 軸のまわりに時計回りに 90° 回した向き（Minecraft の Direction.getClockWise(Axis)）。軸の向きは渡さない */
export function clockwiseAround(d: Direction, axis: Axis): Direction {
  const cycle: readonly Direction[] =
    axis === 'x' ? ['north', 'down', 'south', 'up'] : axis === 'y' ? ['north', 'east', 'south', 'west'] : ['up', 'east', 'down', 'west']
  return cycle[(cycle.indexOf(d) + 1) % 4]
}

/**
 * 大きな水車の周りの空き（ST-WATER-WHEEL-LARGE-SPACE。LargeWaterWheelBlock.tick）。ふさいでいるマスと、設計図の外があったか。
 * 羽の台は、水車が置く向きのものだけを空きとみなす（隣の4マスは中心へ、角の4マスは時計回りの隣へ向く）
 */
export function largeWheelSpace(bp: Blueprint, pos: Vec3, axis: Axis): { blocked: Vec3 | null; outside: boolean } {
  let outside = false
  for (const side of DIRECTIONS) {
    if (directionAxis(side) === axis) continue
    for (const corner of [false, true]) {
      const target = corner ? clockwiseAround(side, axis) : side
      const p = addVec3(corner ? addVec3(pos, directionVector(side)) : pos, directionVector(target))
      if (!bp.locate(p)) {
        outside = true
        continue
      }
      const state = bp.get(p)
      if (!state) continue
      if (state.id.toString() === 'create:water_wheel_structure') {
        if (state.properties.facing === oppositeDirection(target)) continue
        return { blocked: p, outside }
      }
      if (!isReplaceable(state, bp.dataVersion)) return { blocked: p, outside }
    }
  }
  return { blocked: null, outside }
}

/** 羽の台が向く先 */
function structureTarget(pos: Vec3, state: BlockState): { pos: Vec3; axis: Axis } | null {
  const facing = state.properties.facing
  if (!facing || !isDirection(facing)) return null
  return { pos: addVec3(pos, directionVector(facing)), axis: directionAxis(facing) }
}

/**
 * 羽の台がつながった大きな水車の位置（WaterWheelStructuralBlock.stillValid・getMaster）。
 * 台の向く先が、向きの軸と違う軸の大きな水車か、そういう水車に向く台なら、その水車。つながっていなければ null
 */
export function structureMaster(bp: Blueprint, pos: Vec3, state: BlockState): Vec3 | null {
  const first = structureTarget(pos, state)
  if (!first) return null
  const next = bp.get(first.pos)
  if (next?.id.toString() === 'create:water_wheel_structure') {
    const second = structureTarget(first.pos, next)
    return second ? towardsLargeWheel(bp, second) : null
  }
  return towardsLargeWheel(bp, first)
}

/** 台の向く先が、向きの軸と違う軸の大きな水車なら、その位置 */
function towardsLargeWheel(bp: Blueprint, target: { pos: Vec3; axis: Axis }): Vec3 | null {
  const state = bp.get(target.pos)
  return state?.id.toString() === 'create:large_water_wheel' && state.properties.axis !== target.axis ? target.pos : null
}

/**
 * 水車の上から横へ液体が広がらないか（ST-FLUID-SPREAD。Create の WaterWheelFluidSpreadMixin）。
 * from の真下が小さい水車か、大きな水車につながった羽の台で、その水車の軸が dir の軸と同じなら広がらない
 */
export function waterWheelSideBarrier(bp: Blueprint, from: Vec3, dir: Direction): boolean {
  const belowPos: Vec3 = [from[0], from[1] - 1, from[2]]
  const below = bp.get(belowPos)
  const id = below?.id.toString()
  let axis: string | undefined
  if (id === 'create:water_wheel_structure') {
    const master = structureMaster(bp, belowPos, below!)
    if (!master) return false
    axis = bp.get(master)!.properties.axis
  } else if (id === 'create:water_wheel') {
    const facing = below!.properties.facing
    axis = facing && isDirection(facing) ? directionAxis(facing) : undefined
  } else {
    return false
  }
  return axis === directionAxis(dir)
}

/** 中心からマスへの向きを軸のまわりに 90° 回したもの（羽の進む向き） */
function positiveMotion(offset: Vec3, axis: Axis): Vec3 {
  const len = Math.hypot(offset[0], offset[1], offset[2])
  const [x, y, z] = [offset[0] / len, offset[1] / len, offset[2] / len]
  if (axis === 'x') return [x, -z, y]
  if (axis === 'y') return [z, y, -x]
  return [-y, x, z]
}

/** マスの流れ。泡の柱は上か下の向き */
function flowAt(bp: Blueprint, field: FluidField, pos: Vec3): Vec3 {
  const state = bp.get(pos)
  if (state?.id.toString() === 'minecraft:bubble_column') return [0, state.properties.drag === 'true' ? -1 : 1, 0]
  return field.flow(pos)
}

export function waterWheelFlow(bp: Blueprint, field: FluidField, pos: Vec3, axis: Axis, large: boolean): WaterWheelFlow {
  const a = AXES.indexOf(axis)
  let score = 0
  let outside = false
  let simulated = false
  for (const offset of waterWheelOffsets(axis, large)) {
    const target = addVec3(pos, offset)
    if (!bp.locate(target)) outside = true
    const f = [...flowAt(bp, field, target)]
    f[a] = 0
    const len = Math.hypot(f[0], f[1], f[2])
    if (len === 0) continue
    const motion = positiveMotion(offset, axis)
    const dot = (f[0] * motion[0] + f[1] * motion[1] + f[2] * motion[2]) / len
    if (Math.abs(dot) <= 0.5) continue
    score += Math.sign(dot)
    if (field.simulated(target)) simulated = true
  }
  return { score, outside, simulated }
}
