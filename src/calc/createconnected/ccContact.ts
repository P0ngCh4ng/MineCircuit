// Create: Connected のブロックの、管とファンネルから見た形（docs/create-connected.md の AD-CN-PLAIN）。

import type { BlockState } from '../../domain/blockState'
import { DIRECTIONS, isDirection, oppositeDirection, type Direction } from '../../domain/direction'

const NONE: readonly Direction[] = []

/** 横の向きの右（時計回り） */
const RIGHT = { north: 'east', east: 'south', south: 'west', west: 'north' } as const
const AXIS_FACES = { x: ['west', 'east'], y: ['down', 'up'], z: ['north', 'south'] } as const

const ITEMS: ReadonlySet<string> = new Set(['item_silo', 'inventory_access_port', 'inventory_bridge'])

/** 当たり判定がすき間なく覆う面。水浸しにできるブロックだけを決める */
function solidFaces(state: BlockState): readonly Direction[] {
  const p = state.properties
  switch (state.id.path) {
    case 'copycat_board':
      return DIRECTIONS.filter((d) => p[d] === 'true')
    case 'copycat_slab':
      if (p.type === 'double') return DIRECTIONS
      return p.axis === 'x' || p.axis === 'y' || p.axis === 'z' ? [AXIS_FACES[p.axis][p.type === 'top' ? 1 : 0]] : NONE
  }
  const { facing } = p
  if (facing === undefined || !isDirection(facing) || facing === 'up' || facing === 'down') return NONE
  switch (state.id.path) {
    case 'dashboard':
      return [oppositeDirection(facing)]
    case 'copycat_stairs':
    case 'wrapped_copycat_stairs': {
      const half: Direction = p.half === 'top' ? 'up' : 'down'
      if (p.shape?.startsWith('outer_')) return [half]
      const right = RIGHT[facing]
      return [half, facing, ...(p.shape === 'inner_right' ? [right] : p.shape === 'inner_left' ? [oppositeDirection(right)] : [])]
    }
    default:
      return NONE
  }
}

/** ファンネル・管から見た形（AD-CN-PLAIN） */
export function connectedContact(state: BlockState) {
  const { path } = state.id
  return {
    items: ITEMS.has(path),
    fluids: NONE,
    solid: solidFaces(state),
  } as const
}
