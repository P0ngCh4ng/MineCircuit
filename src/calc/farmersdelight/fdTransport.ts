// Create に渡す、Farmer's Delight の物の口の表（calc/create/createAddons.ts の CreateKineticAddon と同じ形。docs/design.md「アドオンの表」）。
// 回るブロックはない。ファンネル・シュート・ホッパーから見た形だけを答える（FD-PORTS）。

import type { Blueprint } from '../../domain/blueprint'
import type { BlockState } from '../../domain/blockState'
import { DIRECTIONS, type Direction } from '../../domain/direction'
import type { CalcModpack } from '../calcPlugin'
import { modContact } from '../modContact'
import type { UncalculatedTable } from '../uncalculated'
import { COOKING_POT, CUTTING_BOARD, fdVersionOf, isBasket, isCabinet, SKILLET, STOVE, type FdVersion } from './fdBlocks'

const NONE: readonly Direction[] = []
const shape = (items: boolean) => ({ items, fluids: NONE, solid: NONE }) as const

/** 置き換えられる、野生の草 */
const WILD = /^(wild_|sandy_shrub$)/

function contact(state: BlockState, version: FdVersion) {
  const id = state.id.toString()
  if (id === COOKING_POT) return { ...shape(true), unhandled: `調理鍋に入れた物の行き先と、できた料理の流れ。上から入れた物は材料、横から入れた物はよそう入れ物になり、料理は${version === '1.3' ? '上のほかの面' : '下'}から取り出せる（FD-POT-SIDES）` }
  if (id === CUTTING_BOARD && version === '1.3') return { ...shape(true), unhandled: 'まな板に物を置く動きと、ホッパーなどがまな板から取り出す動き（FD-BOARD-CUT）', keepsItems: true }
  if (isBasket(id)) return { ...shape(true), solid: DIRECTIONS.filter((d) => d !== state.properties.facing), unhandled: 'かごが、向いている側に落ちた物を拾う動き（FD-BASKET）', keepsItems: true }
  if (isCabinet(id)) return shape(true)
  return [STOVE, SKILLET, CUTTING_BOARD].includes(id) ? shape(false) : modContact(state, WILD.test(state.id.path) ? { replaceable: true } : null)
}

export const FARMERS_DELIGHT_TRANSPORT = {
  namespace: 'farmersdelight',
  passive: true,
  load: (_pack: CalcModpack | null, bp: Blueprint) => Promise.resolve({ notes: [] as readonly string[], block: () => null, contact: (state: BlockState) => contact(state, fdVersionOf(bp)) }),
} as const

export const FARMERS_DELIGHT_UNCALCULATED: UncalculatedTable = {
  namespace: 'farmersdelight',
  blocks: [
    { names: /^(budding_tomatoes|tomatoes|cabbages|onions|rice_crop|rice_upper_crop|rice|rice_panicles|tomatoes_on_rope|(brown|red)_mushroom_colony)$/, reason: '作物の育つ速さ' },
    { names: /^(organic_compost|rich_soil(_farmland)?)$/, reason: '堆肥と土が、作物を育てる・変わる速さ' },
  ],
}
