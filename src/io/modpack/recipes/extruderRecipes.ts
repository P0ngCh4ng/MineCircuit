// Create Mechanical Extruder のレシピの読み方（docs/create-mechanical-extruder.md「レシピ」。#494）。
// スクリプトからは event.custom(json) で足されるものだけを読む（JSON と同じ読み方になる）。

import { collectIngredients, isObject, readFluidIngredientList, readIngredientList, readResults, type ProcessingRecipe, type RecipeFormat } from './recipeFormat'

/** 高さとバイオームの条件の項目。設計図からは分からないので、書いてあることだけを持つ */
const WORLD_CONDITIONS = ['min_height', 'max_height', 'biome'] as const

function read(id: string, type: string, data: Record<string, unknown>): ProcessingRecipe | null {
  const results = readResults([data.result], false, true)
  if (!Array.isArray(data.ingredients) || results.length === 0) return null
  const items = new Set<string>()
  const tags = new Set<string>()
  collectIngredients(data.ingredients, items, tags)
  const catalyst = isObject(data.catalyst) && typeof data.catalyst.item === 'string' ? data.catalyst.item : null
  const bonks = typeof data.requiredBonks === 'number' ? Math.trunc(data.requiredBonks) : 1
  return {
    id,
    type: `create_mechanical_extruder:${type}`,
    items: [...items],
    tags: [...tags],
    ingredients: readIngredientList(data.ingredients),
    fluidIngredients: readFluidIngredientList(data.ingredients),
    duration: 0,
    results,
    extruding: {
      catalyst,
      bonks,
      minSpeed: typeof data.min_speed === 'number' ? data.min_speed : 0,
      world: WORLD_CONDITIONS.flatMap((key) => (data[key] === undefined || data[key] === null ? [] : [`${key} ${String(data[key])}`])),
    },
  }
}

export const EXTRUDER_RECIPES: RecipeFormat = { namespace: 'create_mechanical_extruder', types: ['extruding'], read }
