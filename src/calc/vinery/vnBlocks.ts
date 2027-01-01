// Vinery のブロックの生データと、材料の合わせ方（docs/vinery.md。#472）。

import type { BlockState } from '../../domain/blockState'
import type { Blueprint } from '../../domain/blueprint'
import type { RawNbt } from '../../domain/nbt'
import { addVec3, type Vec3 } from '../../domain/vec3'
import type { CraftingIngredient, ProcessingRecipe, RecipeBook } from '../../io/modpack/recipes'
import { nbtNumber, nbtString } from '../nbtValues'
import { gameRecipeOrder, type RecipeOrder } from '../recipeOrder'

export const VN_NAMESPACE = 'vinery'
export const WINE_BOTTLE = 'vinery:wine_bottle'
export const APPLE_MASH = 'vinery:apple_mash'

export interface VnItem {
  readonly id: string
  readonly count: number
}
/** 枠の番号ごとの物。空の枠は持たない */
export type VnSlots = ReadonlyMap<number, VnItem>

export interface VnBlock {
  readonly pos: Vec3
  /** namespace を除いた名前 */
  readonly name: string
  readonly state: BlockState
  readonly data: RawNbt | null
}

/** 設計図のブロック。重なる位置は、先のリージョンだけを使う */
export function findVnBlocks(bp: Blueprint): VnBlock[] {
  const found: VnBlock[] = []
  for (const region of bp.regions)
    region.forEachBlock((x, y, z, state, data) => {
      if (state.id.namespace !== VN_NAMESPACE) return
      const pos = addVec3([x, y, z], region.offset)
      if (bp.locate(pos)?.region === region) found.push({ pos, name: state.id.path, state, data })
    })
  return found
}

/** 生データ Items の物。枠の数より大きい番号の物は読まない */
export function readVnItems(data: RawNbt | null, size: number): VnSlots {
  const slots = new Map<number, VnItem>()
  const list = data?.value.get('Items')
  for (const tag of list?.type === 'list' ? list.value : []) {
    const stack = tag.type === 'compound' ? tag : null
    const [id, slot, count] = [nbtString(stack, 'id'), nbtNumber(stack, 'Slot'), nbtNumber(stack, 'Count')]
    if (id !== null && slot !== null && count !== null && slot >= 0 && slot < size && count > 0) slots.set(slot, { id, count })
  }
  return slots
}

/** 物の出し入れができる入れ物の枠の数（VN-STORAGE） */
export const STORAGE_SLOTS: Readonly<Record<string, number>> = { wine_rack_3: 18, wine_rack_5: 18, barrel: 27, storage_pot: 27 }
/** 手でだけ出し入れする棚の枠の数（VN-SHELF）。1 枠に 1 個 */
export const SHELF_SLOTS: Readonly<Record<string, number>> = { shelf: 9, wine_rack_1: 9, wine_rack_2: 4, wine_box: 1 }

/** 鍋を熱するブロック（VN-POT-HEAT）。Modpack のタグが読めないときに使う */
const HEATS: readonly string[] = ['minecraft:smoker', 'vinery:stove', 'vinery:wood_fired_oven', 'farmersdelight:stove']

export interface Heat {
  readonly on: boolean
  readonly text: string
}

/** 鍋の真下の熱（VN-POT-HEAT） */
export function heatBelow(bp: Blueprint, book: RecipeBook | null, pos: Vec3): Heat {
  const below = bp.get(addVec3(pos, [0, -1, 0]))
  const id = below?.id.toString() ?? 'minecraft:air'
  const tag = (book?.tagOwners?.includes(VN_NAMESPACE) ? book.blockTags?.['vinery:allows_cooking_on_pot'] : undefined) ?? HEATS
  if (!tag.includes(id)) return { on: false, text: '真下に熱源がない' }
  return below!.properties.lit === 'true' ? { on: true, text: `${id} で熱している` } : { on: false, text: `${id} の火が消えている` }
}

const accepts = (book: RecipeBook, i: CraftingIngredient, id: string): boolean => i.items.includes(id) || i.tags.some((t) => book.itemTags[t]?.includes(id))

/** 枠の若い方から 1 つずつ材料に当てる。余りの物があってもよい（VN-OVEN-RECIPE・VN-POT-RECIPE） */
export function greedy(book: RecipeBook, ingredients: readonly CraftingIngredient[], ids: readonly string[]): boolean {
  const left = [...ids]
  return ingredients.every((i) => {
    const at = left.findIndex((id) => accepts(book, i, id))
    if (at >= 0) left.splice(at, 1)
    return at >= 0
  })
}

/** 物と材料を、余りなく 1 対 1 に組にできるか（VN-BARREL-RECIPE） */
export function pairs(book: RecipeBook, ingredients: readonly CraftingIngredient[], ids: readonly string[]): boolean {
  if (ingredients.length !== ids.length) return false
  const [first, ...rest] = ingredients
  return !first || ids.some((id, i) => accepts(book, first, id) && pairs(book, rest, ids.filter((_, k) => k !== i)))
}

/** 枠 from から to までの物。番号の若い順 */
export const between = (slots: VnSlots, from: number, to: number): VnItem[] => [...slots].filter(([n]) => n >= from && n <= to).sort(([a], [b]) => a - b).map(([, i]) => i)

const recipes = (book: RecipeBook, type: string, fits: (r: ProcessingRecipe) => boolean): RecipeOrder => gameRecipeOrder(book, book.recipes.filter((r) => r.type === type && fits(r)))

const ids = (slots: VnSlots, from: number, to: number): string[] => between(slots, from, to).map((i) => i.id)

export const ovenRecipes = (book: RecipeBook, slots: VnSlots): RecipeOrder => recipes(book, 'vinery:wood_fired_oven_cooking', (r) => greedy(book, r.ingredients!, ids(slots, 0, 2)))
export const barrelRecipes = (book: RecipeBook, slots: VnSlots): RecipeOrder => recipes(book, 'vinery:wine_fermentation', (r) => pairs(book, r.ingredients!, ids(slots, 2, 5)))
/** 鍋のレシピ。入れ物の枠の物も、材料に当てる。Farmer's Delight のレシピは使わない（VN-POT-FD） */
export const potRecipes = (book: RecipeBook, slots: VnSlots): RecipeOrder => recipes(book, 'vinery:pot_cooking', (r) => greedy(book, r.ingredients!, ids(slots, 0, 6)))

/** 使うと残る物（VN-OVEN-USE） */
const LEFTOVERS: Readonly<Record<string, string>> = {
  'minecraft:water_bucket': 'minecraft:bucket',
  'minecraft:lava_bucket': 'minecraft:bucket',
  'minecraft:milk_bucket': 'minecraft:bucket',
  'minecraft:honey_bottle': 'minecraft:glass_bottle',
  'farmersdelight:milk_bottle': 'minecraft:glass_bottle',
}
export const leftoverOf = (id: string): string | null => LEFTOVERS[id] ?? null

const take = (slots: Map<number, VnItem>, n: number, leaves: boolean): void => {
  const { id, count } = slots.get(n)!
  const rest = leaves ? leftoverOf(id) : null
  if (rest) slots.set(n, { id: rest, count: 1 })
  else if (count > 1) slots.set(n, { id, count: count - 1 })
  else slots.delete(n)
}

/** かまどと鍋で 1 回に減る材料（VN-OVEN-USE・VN-POT-USE）。同じ番号の枠が合えばその枠から、合わなければ合う枠の全部から 1 個ずつ。1 つの枠は 1 回だけ */
export function useOnce(book: RecipeBook, ingredients: readonly CraftingIngredient[], from: VnSlots, size: number, leaves: boolean): VnSlots {
  const slots = new Map(from)
  const used = new Set<number>()
  const fits = (i: CraftingIngredient, n: number): boolean => !used.has(n) && slots.has(n) && accepts(book, i, slots.get(n)!.id)
  ingredients.forEach((ingredient, i) => {
    const chosen = fits(ingredient, i) ? [i] : Array.from({ length: size }, (_, n) => n).filter((n) => fits(ingredient, n))
    for (const n of chosen) {
      used.add(n)
      take(slots, n, leaves)
    }
  })
  return slots
}

/** 樽で 1 回に減る材料（VN-BARREL-USE）。材料 1 つごとに、合う枠の全部から 1 個ずつ減る */
export function useAll(book: RecipeBook, ingredients: readonly CraftingIngredient[], from: VnSlots): VnSlots {
  const slots = new Map(from)
  for (const i of ingredients) for (let n = 2; n <= 5; n++) if (slots.has(n) && accepts(book, i, slots.get(n)!.id)) take(slots, n, false)
  return slots
}
