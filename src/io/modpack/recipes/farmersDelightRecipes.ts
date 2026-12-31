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

export const FARMERS_DELIGHT_RECIPES: RecipeFormat = { namespace: 'farmersdelight', types: ['cooking', 'cutting'], read }
