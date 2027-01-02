// Powah のエナジャイジングオーブのレシピの読み方（docs/powah.md「オーブとロッド」。PW-ORB-READ。#494）。
// スクリプトからは event.custom(json) で足されるので、作る関数は持たない（JSON と同じ読み方になる）。

import { readIngredient, readResults, type RecipeFormat } from './recipeFormat'

/** 材料の数の上限。オーブの材料の枠の数 */
const MOST = 6

export const POWAH_RECIPES: RecipeFormat = {
  namespace: 'powah',
  types: ['energizing'],
  read(id, type, data) {
    const list = Array.isArray(data.ingredients) ? (data.ingredients as unknown[]).map(readIngredient) : []
    const ingredients = list.filter((i) => i !== null)
    const result = readResults([data.result], false, true)[0]
    // 電気は、数を文字で書いてもよい
    const energy = Number(data.energy ?? 0)
    if (list.length === 0 || list.length > MOST || ingredients.length < list.length || !result || !Number.isFinite(energy)) return null
    return {
      id,
      type: `powah:${type}`,
      items: [...new Set(ingredients.flatMap((i) => i.items))],
      tags: [...new Set(ingredients.flatMap((i) => i.tags))],
      ingredients,
      duration: 0,
      results: [result],
      energy,
    }
  },
}
