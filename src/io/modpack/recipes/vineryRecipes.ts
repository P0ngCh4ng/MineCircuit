// Vinery のレシピの読み方（docs/vinery.md「レシピ」。#472）。

import { isObject, readIngredientList, type ProcessingRecipe, type RecipeFormat } from './recipeFormat'

/** 種類ごとの、材料の数の上限と 1 回の時間（tick）。時間はレシピに書いてなく、Mod が決めている */
const KINDS: Readonly<Record<string, { readonly most: number; readonly ticks: number }>> = {
  wood_fired_oven_cooking: { most: 3, ticks: 240 },
  pot_cooking: { most: 6, ticks: 600 },
  wine_fermentation: { most: 4, ticks: 50 },
}

function read(id: string, name: string, data: Record<string, unknown>): ProcessingRecipe | null {
  const { most, ticks } = KINDS[name]!
  // かまどは、できる物をレシピの一番上に書く
  const result = name === 'wood_fired_oven_cooking' ? data : data.result
  if (!Array.isArray(data.ingredients) || !isObject(result) || typeof result.item !== 'string') return null
  const ingredients = readIngredientList(data.ingredients)
  if (ingredients.length === 0 || ingredients.length > most) return null
  const container = isObject(data.container) && typeof data.container.item === 'string' ? data.container.item : null
  if (name === 'pot_cooking' && container === null) return null
  return {
    id,
    type: `vinery:${name}`,
    items: [...new Set(ingredients.flatMap((i) => i.items))],
    tags: [...new Set(ingredients.flatMap((i) => i.tags))],
    ingredients,
    duration: ticks,
    results: [{ item: result.item, count: typeof result.count === 'number' ? Math.trunc(result.count) : 1, chance: 1 }],
    ...(container === null ? {} : { servedIn: container }),
  }
}

export const VINERY_RECIPES: RecipeFormat = { namespace: 'vinery', types: Object.keys(KINDS), read }
