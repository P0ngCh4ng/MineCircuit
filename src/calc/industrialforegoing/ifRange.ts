// 機械が仕事をする範囲（docs/industrial-foregoing.md「範囲」。IF-RANGE）。

import { directionVector, oppositeDirection, type Direction } from '../../domain/direction'
import type { Vec3 } from '../../domain/vec3'
import type { RangeType } from './ifBlocks'

/** 両端のマスを含む範囲 */
export interface Box {
  readonly from: Vec3
  readonly to: Vec3
}

/** addon は範囲アドオンの値。入れていなければ null */
export function workArea(type: RangeType, pos: Vec3, facing: Direction, addon: number | null): Box {
  const n = type === 'bottom' || type === 'laser' ? 1 : addon === null ? 0 : Math.trunc(addon) + 1
  const back = directionVector(oppositeDirection(facing))
  const distance = type === 'laser' ? 2 : type === 'behind' ? n + 1 : 0
  const up = { behind: 0, laser: 0, top: 1, topUp: 2, bottom: -1 }[type]
  const center: Vec3 = [pos[0] + back[0] * distance, pos[1] + back[1] * distance + up, pos[2] + back[2] * distance]
  const high = type === 'laser' ? 1 : 0
  return { from: [center[0] - n, center[1] - high, center[2] - n], to: [center[0] + n, center[1] + high, center[2] + n] }
}

/** 範囲のマス。機械が回る順（下の段から、x、z の順） */
export function cellsOf({ from, to }: Box): Vec3[] {
  const cells: Vec3[] = []
  for (let y = from[1]; y <= to[1]; y++) for (let x = from[0]; x <= to[0]; x++) for (let z = from[2]; z <= to[2]; z++) cells.push([x, y, z])
  return cells
}
