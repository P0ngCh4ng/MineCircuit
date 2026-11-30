// ボイラーに付くもの（蒸気エンジン・汽笛）の向き（docs/create-stress.md の ST-RUN-BOILER-*、docs/create-throughput.md の TP-PUMP-BOILER-SINK。#332）。
// 液体タンクの組は、どれかのタンクを向いたエンジンか汽笛があればボイラーになる（`BoilerData.evaluate`・`isActive`）。

import type { BlockState } from '../../domain/blockState'
import type { Blueprint } from '../../domain/blueprint'
import { DIRECTIONS, directionVector, isDirection, oppositeDirection, type Direction } from '../../domain/direction'
import { addVec3, type Vec3 } from '../../domain/vec3'

/** 蒸気エンジンの付いている向き（SteamEngineBlock.getFacing）。床なら上、天井なら下、壁なら facing */
export function engineAttachedDirection(state: BlockState): Direction | null {
  const face = state.properties.face
  if (face === 'floor') return 'up'
  if (face === 'ceiling') return 'down'
  const facing = state.properties.facing
  return facing && isDirection(facing) ? facing : null
}

/** 汽笛から、付いているタンクへの向き（WhistleBlock.getAttachedDirection）。壁なら facing、ほかは下 */
function whistleAttachedDirection(state: BlockState): Direction | null {
  if (state.properties.wall !== 'true') return 'down'
  const facing = state.properties.facing
  return facing && isDirection(facing) ? facing : null
}

/**
 * タンクの組 members がボイラーか（TP-PUMP-BOILER-SINK）。どれかのタンクの隣に、そのタンクを向いた蒸気エンジン
 * （タンクからエンジンへの向きが getFacing）か汽笛（汽笛からタンクへの向きが getAttachedDirection）がある
 */
export function isBoiler(bp: Blueprint, members: readonly Vec3[]): boolean {
  for (const tank of members) {
    for (const d of DIRECTIONS) {
      const state = bp.get(addVec3(tank, directionVector(d)))
      const id = state?.id.toString()
      if (id === 'create:steam_engine' && engineAttachedDirection(state!) === d) return true
      if (id === 'create:steam_whistle' && whistleAttachedDirection(state!) === oppositeDirection(d)) return true
    }
  }
  return false
}
