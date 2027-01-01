// Create に渡す、Cooking for Blockheads の物の口の表（calc/create/createAddons.ts の CreateKineticAddon と同じ形）。

import type { BlockState } from '../../domain/blockState'
import type { Direction } from '../../domain/direction'
import type { CalcModpack } from '../calcPlugin'
import { CB_NAMESPACE, loadCbConfig, storageSlots } from './cbBlocks'

const NONE: readonly Direction[] = []

export const COOKING_FOR_BLOCKHEADS_TRANSPORT = {
  namespace: CB_NAMESPACE,
  passive: true,
  load: async (pack: CalcModpack | null) => {
    const config = await loadCbConfig(pack)
    return {
      notes: [] as readonly string[],
      block: () => null,
      /** 物の口があるのは入れ物とオーブンだけ。流しと牛乳に、液体の口はない（CB-MILK・CB-SINK） */
      contact: (state: BlockState) => {
        const name = state.id.path
        if (name.endsWith('_kitchen_floor')) return null
        const base = { items: name === 'oven' || storageSlots(name, config) !== null, fluids: NONE, solid: NONE }
        return name === 'oven' ? { ...base, unhandled: 'オーブンに入れた物の行き先。材料は上から、燃料は横から入り、できた物は下から出る（CB-OVEN-PORTS）' } : base
      },
    }
  },
} as const
