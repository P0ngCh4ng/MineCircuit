// AE2 15（1.20 以降）のブロック状態の回転・反転（docs/ae2.md「回転と反転」の AE-STATE-TURN）。
// 向きは facing と spin（正面のまわりの回し方）で決まる。パターンプロバイダーは push_direction を持つ。

import { BlockState } from '../../domain/blockState'
import { transformDirection, type BlockTransform } from '../../domain/blockTransform'
import { isDirection, type Direction } from '../../domain/direction'
import { AE2_NAMESPACE } from './ae2Blocks'

/** facing → spin 0〜3 のときに上になる面 */
const TOPS: Readonly<Record<Direction, readonly Direction[]>> = {
  down: ['north', 'west', 'south', 'east'],
  up: ['north', 'east', 'south', 'west'],
  north: ['up', 'west', 'down', 'east'],
  south: ['up', 'east', 'down', 'west'],
  west: ['up', 'south', 'down', 'north'],
  east: ['up', 'north', 'down', 'south'],
}

export function transformAe2State(state: BlockState, t: BlockTransform): BlockState | null {
  if (state.id.namespace !== AE2_NAMESPACE) return null
  const { push_direction: push, facing, spin } = state.properties
  if (push !== undefined) return isDirection(push) ? new BlockState(state.id, { ...state.properties, push_direction: transformDirection(t, push) }) : state
  if (facing === undefined || spin === undefined || !isDirection(facing)) return null
  const top = TOPS[facing][Number(spin)]
  if (top === undefined) return null
  const front = transformDirection(t, facing)
  return new BlockState(state.id, { ...state.properties, facing: front, spin: String(TOPS[front].indexOf(transformDirection(t, top))) })
}
