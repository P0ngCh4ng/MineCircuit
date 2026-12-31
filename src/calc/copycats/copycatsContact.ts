// Copycats+ のブロックの、管とファンネルから見た形（docs/create-addons.md「Copycats+」の AD-CC-PLAIN・AD-CC-SOLID）。
// 物・液体の口はどのブロックにもない。水浸しにできるブロックは、管の口の先の面が固くなければ、開いた口になる。

import type { BlockState } from '../../domain/blockState'
import { DIRECTIONS, isDirection, oppositeDirection, type Direction } from '../../domain/direction'

const NONE: readonly Direction[] = []

/** 段の数（1〜8）が 8 なら、1ブロック全部の形になる */
const FULL_LAYERS = '8'

/** 横の向きの右（時計回り） */
const RIGHT = { north: 'east', east: 'south', south: 'west', west: 'north' } as const

/** 板のある面と、その面を作る4つの角 */
const BYTE_CORNERS: Readonly<Record<Direction, readonly string[]>> = {
  down: ['bottom_northeast', 'bottom_northwest', 'bottom_southeast', 'bottom_southwest'],
  up: ['top_northeast', 'top_northwest', 'top_southeast', 'top_southwest'],
  north: ['bottom_northeast', 'bottom_northwest', 'top_northeast', 'top_northwest'],
  south: ['bottom_southeast', 'bottom_southwest', 'top_southeast', 'top_southwest'],
  west: ['bottom_northwest', 'bottom_southwest', 'top_northwest', 'top_southwest'],
  east: ['bottom_northeast', 'bottom_southeast', 'top_northeast', 'top_southeast'],
}
const PANEL_CORNERS = ['bottom_left', 'bottom_right', 'top_left', 'top_right']

/** 半分ずつの2つの段。両方 1 以上なら土台の面が固く、8 の側は、その側の面も固い */
function halfLayers(p: BlockState['properties'], base: Direction, positive: Direction, negative: Direction): readonly Direction[] {
  const [plus, minus] = [p.positive_layers, p.negative_layers]
  if (plus === FULL_LAYERS && minus === FULL_LAYERS) return DIRECTIONS
  return [...(plus !== '0' && minus !== '0' ? [base] : []), ...(plus === FULL_LAYERS ? [positive] : []), ...(minus === FULL_LAYERS ? [negative] : [])]
}

/** 当たり判定がすき間なく覆う面（AD-CC-SOLID）。水浸しにできるブロックだけを決める */
export function copycatSolidFaces(state: BlockState): readonly Direction[] {
  const p = state.properties
  const facing = p.facing !== undefined && isDirection(p.facing) ? p.facing : null
  const half: Direction = p.half === 'top' ? 'up' : 'down'
  switch (state.id.path) {
    case 'copycat_board':
      return DIRECTIONS.filter((d) => p[d] === 'true')
    case 'copycat_byte':
      return DIRECTIONS.filter((d) => BYTE_CORNERS[d].every((c) => p[c] === 'true'))
    case 'copycat_slice':
    case 'copycat_vertical_slice':
    case 'copycat_corner_slice':
      return p.layers === FULL_LAYERS ? DIRECTIONS : NONE
    case 'copycat_slope':
      return [half]
    case 'copycat_slope_layer':
      return p.layers === FULL_LAYERS ? DIRECTIONS : [half]
    case 'copycat_half_layer':
      return p.axis === 'x' ? halfLayers(p, half, 'east', 'west') : halfLayers(p, half, 'south', 'north')
    case 'copycat_slab': {
      if (p.type === 'double') return DIRECTIONS
      const positive = p.type === 'top'
      if (p.axis === 'y') return [positive ? 'up' : 'down']
      return p.axis === 'x' ? [positive ? 'east' : 'west'] : [positive ? 'south' : 'north']
    }
  }
  if (!facing) return NONE
  if (state.id.path === 'copycat_layer') return p.layers === FULL_LAYERS ? DIRECTIONS : [oppositeDirection(facing)]
  if (state.id.path === 'copycat_byte_panel') return PANEL_CORNERS.every((c) => p[c] === 'true') ? [facing] : NONE
  // 残りは横向きだけ
  if (facing === 'up' || facing === 'down') return NONE
  const right = RIGHT[facing]
  const left = oppositeDirection(right)
  switch (state.id.path) {
    case 'copycat_ladder':
      return [oppositeDirection(facing)]
    case 'copycat_trapdoor':
    case 'copycat_iron_trapdoor':
      return [p.open === 'true' ? oppositeDirection(facing) : half]
    case 'copycat_vertical_half_layer':
      return halfLayers(p, facing, left, right)
    case 'copycat_stacked_half_layer':
      return halfLayers(p, facing, 'up', 'down')
    case 'copycat_vertical_slope':
      return [left]
    case 'copycat_stairs': {
      if (p.shape?.startsWith('outer_')) return [half]
      return [half, facing, ...(p.shape === 'inner_right' ? [right] : p.shape === 'inner_left' ? [left] : [])]
    }
    case 'copycat_vertical_stairs': {
      const shape = p.vertical_stair_shape
      if (shape?.startsWith('outer_')) return [facing]
      return [facing, p.side === 'right' ? right : left, ...(shape === 'inner_top' ? (['up'] as const) : shape === 'inner_bottom' ? (['down'] as const) : [])]
    }
    default:
      return NONE
  }
}

/** ファンネル・管から見た形（AD-CC-PLAIN）。物・液体の口はどのブロックにもない */
export function copycatContact(state: BlockState) {
  return { items: false, fluids: NONE, solid: copycatSolidFaces(state) } as const
}
