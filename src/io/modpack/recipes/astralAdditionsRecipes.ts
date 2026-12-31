// Astral Additions のレシピの読み方（docs/astral-additions.md「レシピ」。#464）。
// スクリプトからは event.custom(json) で足されるので、作る関数は持たない（JSON と同じ読み方になる）。

import { isObject, readIngredient, type CraftingIngredient, type ProcessingRecipe, type RecipeFormat, type RecipeResult, type StackBatch } from './recipeFormat'

/** 圧縮装置のレシピのマスの数（3×3×3） */
const DESIZER_CELLS = 27

const countOf = (v: unknown): number => (typeof v === 'number' ? Math.trunc(v) : 1)

function readStack(v: unknown): RecipeResult | null {
  return isObject(v) && typeof v.item === 'string' ? { item: v.item, count: countOf(v.count), chance: 1 } : null
}

function readTransmute(id: string, data: Record<string, unknown>): ProcessingRecipe | null {
  const input = readStack(data.input)
  if (!input || !isObject(data.input) || !Array.isArray(data.output)) return null
  const results = data.output.map(readStack)
  if (results.includes(null)) return null
  const mode: StackBatch['mode'] = data.input.ignore_count === true ? 'any' : data.input.soft_ignore_count === true ? 'multiple' : 'exact'
  return { id, type: 'astraladditions:shimmer_transmute', items: [input.item], tags: [], duration: 0, results: results as RecipeResult[], batch: { count: input.count, mode } }
}

function readDesizer(id: string, data: Record<string, unknown>): ProcessingRecipe | null {
  const output = readStack(data.output)
  if (!output || !Array.isArray(data.ingredients) || data.ingredients.length > DESIZER_CELLS) return null
  const cells = data.ingredients.map(readIngredient)
  if (cells.includes(null)) return null
  const ingredients = cells as CraftingIngredient[]
  return {
    id,
    type: 'astraladditions:desizer',
    items: [...new Set(ingredients.flatMap((i) => i.items))],
    tags: [...new Set(ingredients.flatMap((i) => i.tags))],
    duration: 0,
    // 書いてある個数は使われず、いつも 1 個（AA-DESIZER-RESULT）
    results: [{ ...output, count: 1 }],
    ingredients,
  }
}

export const ASTRAL_ADDITIONS_RECIPES: RecipeFormat = {
  namespace: 'astraladditions',
  types: ['shimmer_transmute', 'desizer'],
  read: (id, type, data) => (type === 'desizer' ? readDesizer(id, data) : readTransmute(id, data)),
}
