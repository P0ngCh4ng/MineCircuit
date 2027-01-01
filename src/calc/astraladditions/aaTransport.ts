// Create に渡す、Astral Additions のホッパーと、きらめく液体の表（calc/create/createAddons.ts の CreateKineticAddon と同じ形。docs/design.md「アドオンの表」）。
// 回るブロックはない。液体は kubejs の namespace で登録されるので、表は 2 つに分かれる。

import { BlockState } from '../../domain/blockState'
import { ResourceLocation } from '../../domain/resourceLocation'
import { modContact } from '../modContact'
import type { UncalculatedTable } from '../uncalculated'

/** 1 秒に送れる個数（AA-HOPPER）。16 tick ごとに動く */
const HOPPERS: Readonly<Record<string, { readonly pull: number; readonly push: number }>> = {
  'astraladditions:andesite_hopper': { pull: 1.25, push: 1.25 },
  'astraladditions:desh_hopper': { pull: 1.25, push: 20 },
}

/** Minecraft の入れ物の口を持たず、このホッパーが見つけられない Mod（AA-HOPPER-INVENTORY） */
const NO_INVENTORY = new Set(['create', 'extended_drawers'])

const rateOf = (state: BlockState) => {
  const id = state.id.toString()
  return Object.hasOwn(HOPPERS, id) ? HOPPERS[id]! : null
}

function refuses(target: BlockState): string | null {
  if (!NO_INVENTORY.has(target.id.namespace)) return null
  return `Astral Additions のホッパーは、${target.id.toString()} と物をやり取りできない（Minecraft の入れ物の口がないため）`
}

const hopperOf = (state: BlockState) => {
  const rate = rateOf(state)
  return rate && { ...rate, refuses }
}

/** 信号では止まらない（AA-HOPPER-SIGNAL） */
const asCreate = (state: BlockState): BlockState | null =>
  rateOf(state) && new BlockState(ResourceLocation.parse('minecraft:hopper'), { ...state.properties, enabled: 'true' })

/** びんは 1 枠の入れ物 */
const PORTS: Readonly<Record<string, { readonly items?: boolean; readonly replaceable?: boolean; readonly fluidBlock?: string }>> = {
  jar: { items: true },
  missing_block: { replaceable: true },
  sputum: { fluidBlock: 'astraladditions:sputum' },
}

export const ASTRAL_ADDITIONS_UNCALCULATED: UncalculatedTable = {
  namespace: 'astraladditions',
  blocks: [{ names: /^prismatic_geyser$/, reason: '液体を吹き出す動き' }],
}

export const ASTRAL_ADDITIONS_TRANSPORT = {
  namespace: 'astraladditions',
  passive: true,
  load: () => Promise.resolve({ notes: [] as readonly string[], block: () => null, asCreate, hopper: hopperOf, contact: (state: BlockState) => modContact(state, PORTS[state.id.path] ?? null) }),
} as const

/** きらめく液体の風（AA-FAN） */
const SHIMMER = { name: 'きらめきで変える', recipeType: 'astraladditions:shimmer_transmute' } as const

export const SHIMMER_TRANSPORT = {
  namespace: 'kubejs',
  passive: true,
  load: () => Promise.resolve({ notes: [] as readonly string[], block: () => null, fan: (state: BlockState) => (state.id.path === 'shimmer' ? SHIMMER : null) }),
} as const
