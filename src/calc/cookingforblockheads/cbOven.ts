// Cooking for Blockheads のオーブン（docs/cooking-for-blockheads.md「オーブン」。#470）。

import type { RawNbt } from '../../domain/nbt'
import type { ProcessingRecipe, RecipeBook } from '../../io/modpack/recipes'
import { nbtBoolean, nbtNumber } from '../nbtValues'
import { readCbItems, type CbConfig, type CbItem } from './cbBlocks'

/** 枠の番号（CB-OVEN-PORTS）。材料 0〜2、燃料 3、できた物 4〜6、焼く所 7〜15、道具 16〜19 */
export const OVEN_SLOTS = 20
export const INPUT_SLOTS = 3
export const FUEL_SLOT = 3
export const OUTPUT_SLOTS = [4, 5, 6] as const
export const COOK_SLOTS = 9
const COOK_FROM = 7
const COOK_TICKS = 200
/** 料理油の燃える時間 */
const OIL_TICKS = 800
const STACK = 64

/** かまどのレシピのできる物のうち、オーブンで焼ける Minecraft の物（CB-OVEN-RECIPE）。食べ物と、Mod が足した砂糖・ケーキ */
const BAKED = new Set(['baked_potato', 'cooked_beef', 'cooked_chicken', 'cooked_cod', 'cooked_mutton', 'cooked_porkchop', 'cooked_rabbit', 'cooked_salmon', 'dried_kelp', 'sugar', 'cake'].map((n) => `minecraft:${n}`))

/** よく使う燃料の燃える時間。かまどと同じ値（CB-OVEN-FUEL） */
const FUELS: Readonly<Record<string, number>> = {
  'minecraft:lava_bucket': 20_000,
  'minecraft:coal_block': 16_000,
  'minecraft:dried_kelp_block': 4001,
  'minecraft:blaze_rod': 2400,
  'minecraft:coal': 1600,
  'minecraft:charcoal': 1600,
  'minecraft:stick': 100,
  'minecraft:bamboo': 50,
}
const WOOD = /^minecraft:(stripped_)?(oak|spruce|birch|jungle|acacia|dark_oak)_(log|wood|planks)$/

/** かまどで燃える時間。分からなければ null */
export const furnaceTicks = (id: string): number | null => FUELS[id] ?? (WOOD.test(id) ? 300 : null)

/** オーブンで燃える時間（CB-OVEN-FUEL）。料理油だけの設定では、oils（タグ balm:cooking_oil の物）にない物は分からない */
export function ovenTicks(id: string, config: CbConfig, oils: readonly string[] = []): number | null {
  const ticks = config.oilOnly ? (oils.includes(id) ? OIL_TICKS : null) : furnaceTicks(id)
  return ticks === null ? null : Math.trunc(Math.max(1, ticks * config.fuelTime))
}

/** 1 回焼く時間（CB-OVEN-TICK） */
export const cookTicks = (config: CbConfig): number => Math.max(1, Math.ceil(COOK_TICKS * config.cookTime))

/** 食べ物のできる、かまどのレシピ。Mod の物は食べ物か分からないので、焼けるとみなして unsure にする */
export function bakes(recipe: ProcessingRecipe): 'yes' | 'no' | 'unsure' {
  const id = recipe.results[0]?.item
  if (id === undefined) return 'no'
  return id.startsWith('minecraft:') ? (BAKED.has(id) ? 'yes' : 'no') : 'unsure'
}

export const smeltingFor = (book: RecipeBook, item: string): ProcessingRecipe[] =>
  book.recipes.filter((r) => r.type === 'minecraft:smelting' && (r.items.includes(item) || r.tags.some((t) => book.itemTags[t]?.includes(item))))

export interface Oven {
  readonly inputs: readonly CbItem[]
  readonly fuel: CbItem | null
  readonly outputs: readonly CbItem[]
  /** 焼く枠の物。done は、焼き終わって出る所を待っている物 */
  readonly cooking: readonly (CbItem & { readonly done: boolean })[]
  readonly burnTime: number
  /** 電気の改造が付いていれば、たまっている電気 */
  readonly energy: number | null
}

export function readOven(data: RawNbt | null): Oven {
  const items = readCbItems(data, OVEN_SLOTS)
  const times = data?.value.get('CookTimes')
  const time = (i: number): number => (times?.type === 'intArray' && times.value.length === COOK_SLOTS ? times.value[i]! : 0)
  return {
    inputs: items.filter((i) => i.slot < INPUT_SLOTS),
    fuel: items.find((i) => i.slot === FUEL_SLOT) ?? null,
    outputs: items.filter((i) => OUTPUT_SLOTS.some((s) => s === i.slot)),
    cooking: items.filter((i) => i.slot >= COOK_FROM && i.slot < COOK_FROM + COOK_SLOTS).map((i) => ({ ...i, done: time(i.slot - COOK_FROM) === -1 })),
    burnTime: nbtNumber(data, 'BurnTime') ?? 0,
    energy: nbtBoolean(data, 'HasPowerUpgrade') === true ? (nbtNumber(data, 'EnergyStored') ?? 0) : null,
  }
}

/** できた物の 3 枠に item が入るか（CB-OVEN-FULL） */
export const hasRoom = (oven: Oven, item: string): boolean => oven.outputs.length < OUTPUT_SLOTS.length || oven.outputs.some((o) => o.id === item && o.count < STACK)
