// Create に渡す、Farmer's Delight の物の口の表（calc/create/createAddons.ts の CreateKineticAddon と同じ形。docs/design.md「アドオンの表」）。
// 回るブロックはない。ファンネル・シュート・ホッパーから見た形だけを答える（FD-PORTS）。

import type { BlockState } from '../../domain/blockState'
import type { Direction } from '../../domain/direction'
import { BASKET, COOKING_POT, CUTTING_BOARD, isCabinet, SKILLET, STOVE } from './fdBlocks'

const NONE: readonly Direction[] = []
const shape = (items: boolean) => ({ items, fluids: NONE, solid: NONE }) as const

function contact(state: BlockState) {
  const id = state.id.toString()
  if (id === COOKING_POT) return { ...shape(true), unhandled: '調理鍋に入れた物の行き先と、できた料理の流れ。上から入れた物は材料、横から入れた物はよそう入れ物になり、料理は下から取り出せる（FD-POT-SIDES）' }
  if (id === BASKET) return { ...shape(true), unhandled: 'かごが、向いている側に落ちた物を拾う動き（FD-BASKET）', keepsItems: true }
  if (isCabinet(id)) return shape(true)
  return [STOVE, SKILLET, CUTTING_BOARD].includes(id) ? shape(false) : null
}

export const FARMERS_DELIGHT_TRANSPORT = {
  namespace: 'farmersdelight',
  passive: true,
  load: () => Promise.resolve({ notes: [] as readonly string[], block: () => null, contact }),
} as const
