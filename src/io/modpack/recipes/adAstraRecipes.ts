// Ad Astra のレシピの読み方（docs/ad-astra.md「レシピ」。#468）。
// スクリプトからは event.custom(json) で足されるので、作る関数は持たない（JSON と同じ読み方になる）。

import { isObject, readIngredient, type ProcessingRecipe, type RecipeFormat } from './recipeFormat'

const textAt = (v: unknown, key: string): string | null => (isObject(v) && typeof v[key] === 'string' ? v[key] : null)

/** 液体を変えるレシピの、材料の液体を書く項目 */
const FLUID_INPUT: Readonly<Record<string, string>> = { fuel_conversion: 'fluid', oxygen_conversion: 'tag' }

function read(id: string, name: string, data: Record<string, unknown>): ProcessingRecipe | null {
  const type = `ad_astra:${name}`
  if (name === 'compressing') {
    const input = readIngredient(data.input)
    const item = textAt(data.output, 'item')
    const count = isObject(data.output) ? data.output.count : null
    if (!input || !item || typeof count !== 'number' || typeof data.cookTime !== 'number') return null
    return { id, type, items: input.items, tags: input.tags, duration: Math.trunc(data.cookTime), results: [{ item, count: Math.trunc(count), chance: 1 }] }
  }
  const fluidKey = FLUID_INPUT[name]
  const input = textAt(data.input, fluidKey ?? 'item')
  const output = textAt(data.output, 'name')
  if (!input || !output || typeof data.conversion_ratio !== 'number') return null
  return { id, type, items: fluidKey ? [] : [input], tags: [], duration: 0, results: [], ...(fluidKey ? { fluids: [input] } : {}), fluidResults: [output], ratio: data.conversion_ratio }
}

export const AD_ASTRA_RECIPES: RecipeFormat = { namespace: 'ad_astra', types: ['compressing', 'fuel_conversion', 'oxygen_conversion', 'cryo_fuel_conversion'], read }
