// Farmer's Delight のレシピの読み方（docs/farmers-delight.md「レシピ」。#460）。
// スクリプトからは event.custom(json) で足されるので、作る関数は持たない（JSON と同じ読み方になる）。

import { isObject, readIngredientList, readIngredient, type CraftingIngredient, type ProcessingRecipe, type RecipeFormat, type RecipeResult } from './recipeFormat'

/** 時間を書いていないときの、調理鍋の時間（tick） */
const COOKING_TICKS = 200
/** 調理鍋の材料の枠と、まな板のできる物の種類の上限。超えると、ゲームは読まない */
const MAX_INGREDIENTS = 6
const MAX_RESULTS = 4

const numberOr = (v: unknown, other: number): number => (typeof v === 'number' ? v : other)

function readResult(v: unknown): RecipeResult | null {
  if (!isObject(v) || typeof v.item !== 'string') return null
  return { item: v.item, count: Math.trunc(numberOr(v.count, 1)), chance: numberOr(v.chance, 1) }
}

/** 材料の並びから、全部のアイテムとタグを集める */
const flat = (list: readonly CraftingIngredient[]): Pick<ProcessingRecipe, 'items' | 'tags' | 'ingredients'> => ({
  items: [...new Set(list.flatMap((i) => i.items))],
  tags: [...new Set(list.flatMap((i) => i.tags))],
  ingredients: [...list],
})

function read(id: string, name: string, data: Record<string, unknown>): ProcessingRecipe | null {
  if (!Array.isArray(data.ingredients)) return null
  const ingredients = readIngredientList(data.ingredients)
  const type = `farmersdelight:${name}`
  if (name === 'cooking') {
    const result = readResult(data.result)
    if (!result || ingredients.length > MAX_INGREDIENTS) return null
    const container = isObject(data.container) && typeof data.container.item === 'string' ? { servedIn: data.container.item } : {}
    return { id, type, ...flat(ingredients), duration: Math.trunc(numberOr(data.cookingtime, COOKING_TICKS)), results: [{ ...result, chance: 1 }], ...container }
  }
  const tool = readIngredient(data.tool)
  if (!tool || ingredients.length !== 1 || !Array.isArray(data.result) || data.result.length > MAX_RESULTS) return null
  const results = data.result.map(readResult)
  return results.includes(null) ? null : { id, type, ...flat(ingredients), duration: 0, results: results as RecipeResult[], tool }
}

/** レシピに入れ物がないとき、できた物の残り（ボウルかガラス瓶）が入れ物になる（FD-POT-SERVE）。この Mod と Legume Delight の物だけ */
const named = (namespace: string, names: string) => names.split(' ').map((n) => `${namespace}:${n}`)
const BOTTLED = new Set([...named('farmersdelight', 'milk_bottle hot_cocoa apple_cider melon_juice glow_berry_custard'), ...named('legumedelight', 'bean_paste peanut_butter')])
const BOWLED = new Set([
  ...named(
    'farmersdelight',
    'tomato_sauce fruit_salad mixed_salad nether_salad cooked_rice bone_broth beef_stew chicken_soup vegetable_soup onion_soup fish_stew fried_rice pumpkin_soup baked_cod_stew noodle_soup bacon_and_eggs pasta_with_meatballs pasta_with_mutton_chop mushroom_rice roasted_mutton_chops vegetable_noodles steak_and_potatoes ratatouille squid_ink_pasta grilled_salmon roast_chicken stuffed_pumpkin honey_glazed_ham shepherds_pie dog_food',
  ),
  ...named('legumedelight', 'baked_beans beans_and_rice chili pad_thai pasta_with_tomato_sauce refried_beans'),
])
export const servingOf = (r: ProcessingRecipe): string | null => r.servedIn ?? (BOTTLED.has(r.results[0]!.item) ? 'minecraft:glass_bottle' : BOWLED.has(r.results[0]!.item) ? 'minecraft:bowl' : null)

export const FARMERS_DELIGHT_RECIPES: RecipeFormat = { namespace: 'farmersdelight', types: ['cooking', 'cutting'], read }
