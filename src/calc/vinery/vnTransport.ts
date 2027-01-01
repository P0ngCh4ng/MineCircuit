// Create に渡す、Vinery の物の口の表（calc/create/createAddons.ts の CreateKineticAddon と同じ形）。

import type { BlockState } from '../../domain/blockState'
import type { Direction } from '../../domain/direction'
import { SHELF_SLOTS, STORAGE_SLOTS, VN_NAMESPACE } from './vnBlocks'

const NONE: readonly Direction[] = []
const shape = (items: boolean) => ({ items, fluids: NONE, solid: NONE }) as const
const MACHINES = ['wood_fired_oven', 'cooking_pot', 'fermentation_barrel', 'wine_press']

function contact(state: BlockState) {
  const name = state.id.path
  if (MACHINES.includes(name)) return { ...shape(true), unhandled: 'Vinery の機械に入れた物の行き先と、できた物の流れ。どの面からも、番号の若い枠から順に入り、材料も取り出される（VN-PORTS）' }
  if (name in STORAGE_SLOTS) return shape(true)
  return name in SHELF_SLOTS ? shape(false) : null
}

export const VINERY_TRANSPORT = {
  namespace: VN_NAMESPACE,
  passive: true,
  load: () => Promise.resolve({ notes: [] as readonly string[], block: () => null, contact }),
} as const
