// Yttr のレシピの読み方（docs/yttr.md「レシピ」。#466）。
// スクリプトからは event.custom(json) で足されるので、作る関数は持たない（JSON と同じ読み方になる）。

import { isObject, readIngredient, type ProcessingRecipe, type RecipeFormat, type RecipeResult } from './recipeFormat'

/** 時間を書いていないときの、遠心分離の時間（tick）と、できる物の種類の上限 */
const SPIN_TICKS = 400
const MAX_RESULTS = 4

const numberOr = (v: unknown, other: number): number => (typeof v === 'number' ? Math.trunc(v) : other)

function readResult(v: unknown): RecipeResult | null {
  return isObject(v) && typeof v.item === 'string' ? { item: v.item, count: numberOr(v.count, 1), chance: 1 } : null
}

function read(id: string, name: string, data: Record<string, unknown>): ProcessingRecipe | null {
  const input = readIngredient(data.ingredient)
  if (!input || !Array.isArray(data.results) || data.results.length === 0 || data.results.length > MAX_RESULTS) return null
  const results = data.results.map(readResult)
  if (results.includes(null)) return null
  const count = isObject(data.ingredient) ? numberOr(data.ingredient.count, 1) : 1
  return { id, type: `yttr:${name}`, items: input.items, tags: input.tags, duration: numberOr(data.time, SPIN_TICKS), results: results as RecipeResult[], batch: { count, mode: 'multiple' } }
}

export const YTTR_RECIPES: RecipeFormat = { namespace: 'yttr', types: ['centrifuging'], read }
