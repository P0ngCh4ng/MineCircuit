// Create のアドオンの機械のレシピの読み方（docs/create-addons.md「レシピ」。#364）。
// Crafts & Additions（圧延機・テスラコイル・液体のバーナー）、Estrogen（遠心分離機）、Create Big Cannons（ベイスンのふた）。
// スクリプトからは event.custom(json) で足されるので、作る関数は持たない（JSON と同じ読み方になる）。

import {
  collectFluidIngredients,
  collectIngredients,
  fluidIngredientAmount,
  fluidResultAmount,
  readFluidIngredientList,
  readFluidResults,
  readIngredientList,
  readResults,
  type ProcessingRecipe,
  type RecipeFormat,
} from './recipeFormat'

/** 正の数なら、その整数。ほかは 0 */
function positive(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? Math.trunc(value) : 0
}

/** アイテムの材料の項目 */
function itemInputs(value: unknown): Pick<ProcessingRecipe, 'items' | 'tags' | 'ingredients'> {
  const items = new Set<string>()
  const tags = new Set<string>()
  const ingredients = readIngredientList(value)
  collectIngredients(value, items, tags)
  return { items: [...items], tags: [...tags], ingredients }
}

/** 液体の材料の項目 */
function fluidInputs(value: unknown): Pick<ProcessingRecipe, 'fluids' | 'fluidTags' | 'fluidIngredients' | 'fluidAmount'> {
  const fluids = new Set<string>()
  const tags = new Set<string>()
  collectFluidIngredients(value, fluids, tags)
  const amount = fluidIngredientAmount(value)
  return { fluids: [...fluids], fluidTags: [...tags], fluidIngredients: readFluidIngredientList(value), ...(amount !== null ? { fluidAmount: amount } : {}) }
}

/** できる液体の項目 */
function fluidOutputs(value: unknown): Pick<ProcessingRecipe, 'fluidResults' | 'fluidResultAmount'> {
  const amount = fluidResultAmount(value)
  return { fluidResults: readFluidResults(value), ...(amount !== null ? { fluidResultAmount: amount } : {}) }
}

export const CREATE_ADDITION_RECIPES: RecipeFormat = {
  namespace: 'createaddition',
  types: ['rolling', 'charging', 'liquid_burning'],
  read(id, type, data) {
    const base = { id, type: `createaddition:${type}` }
    if (type === 'liquid_burning') {
      // AD-CA-BURNING：燃える時間は burnTime、superheated は強く熱する
      const heat = data.superheated === true ? 'superheated' : 'heated'
      return { ...base, items: [], tags: [], duration: positive(data.burnTime), results: [], ...fluidInputs(data.input), heat }
    }
    const recipe = { ...base, ...itemInputs(data.input), duration: 0, results: readResults([data.result]) }
    if (type !== 'charging') return recipe
    return { ...recipe, energy: positive(data.energy), ...(typeof data.maxChargeRate === 'number' ? { maxChargeRate: data.maxChargeRate } : {}) }
  },
}

export const ESTROGEN_RECIPES: RecipeFormat = {
  namespace: 'estrogen',
  types: ['centrifuging'],
  read: (id, type, data) => ({
    id,
    type: `estrogen:${type}`,
    items: [],
    tags: [],
    duration: 0,
    results: [],
    ...fluidInputs(data.ingredients),
    ...fluidOutputs(data.results),
  }),
}

export const BIG_CANNONS_RECIPES: RecipeFormat = {
  namespace: 'createbigcannons',
  types: ['melting'],
  read(id, type, data) {
    const heat = data.heatRequirement
    return {
      id,
      type: `createbigcannons:${type}`,
      ...itemInputs(data.ingredients),
      duration: positive(data.processingTime),
      results: readResults(data.results),
      ...fluidOutputs(data.results),
      ...(heat === 'heated' || heat === 'superheated' ? { heat } : {}),
    }
  },
}
