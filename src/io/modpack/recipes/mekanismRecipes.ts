// Mekanism の機械のレシピの読み方（docs/mekanism.md「機械」。#494）。
// スクリプトからは event.custom(json) で足されるので、作る関数は持たない（JSON と同じ読み方になる）。

import { isObject, readIngredient, readResults, type CraftingIngredient, type MeasuredRecipe, type ProcessingRecipe, type RecipeFormat, type RecipeResult } from './recipeFormat'

/** 材料の項目の名前。材料の並びの順 */
const INPUTS: Readonly<Record<string, readonly string[]>> = {
  enriching: ['input'],
  crushing: ['input'],
  sawing: ['input'],
  combining: ['mainInput', 'extraInput'],
  metallurgic_infusing: ['itemInput'],
  compressing: ['itemInput'],
  purifying: ['itemInput'],
  injecting: ['itemInput'],
  infusion_conversion: ['input'],
  gas_conversion: ['input'],
}

/** 1 以上の整数。書いていなければ 1、読めなければ null */
function amountOf(v: unknown): number | null {
  if (v === undefined) return 1
  return typeof v === 'number' && Number.isInteger(v) && v >= 1 ? v : null
}

function readInput(v: unknown): { ingredient: CraftingIngredient; count: number } | null {
  if (!isObject(v)) return null
  // `forge:nbt` などの条件の付いた材料は、合う物が分からない
  const plain = (Array.isArray(v.ingredient) ? (v.ingredient as unknown[]) : [v.ingredient]).every((i) => isObject(i) && i.type === undefined)
  const ingredient = plain ? readIngredient(v.ingredient) : null
  const count = amountOf(v.amount)
  return ingredient && count !== null ? { ingredient, count } : null
}

/** 気体は `gas`、注入物は `infuse_type`、どちらのタグも `tag` に書く */
function readChemical(v: unknown): MeasuredRecipe['chemical'] | null {
  if (!isObject(v)) return null
  const amount = amountOf(v.amount)
  if (amount === null) return null
  if (typeof v.tag === 'string') return { id: v.tag, tag: true, amount }
  const id = v.gas ?? v.infuse_type
  return typeof id === 'string' ? { id, amount } : null
}

const oneResult = (v: unknown): RecipeResult | null => readResults([v], false, true)[0] ?? null

function read(id: string, type: string, data: Record<string, unknown>): ProcessingRecipe | null {
  const inputs = INPUTS[type]!.map((key) => readInput(data[key]))
  if (inputs.includes(null)) return null
  const list = inputs.filter((i) => i !== null)
  const converts = type.endsWith('_conversion')
  const chemical = converts ? readChemical(data.output) : 'chemicalInput' in data ? readChemical(data.chemicalInput) : undefined
  if (chemical === null) return null
  const main = converts ? null : oneResult(type === 'sawing' ? data.mainOutput : data.output)
  const extra = type === 'sawing' ? oneResult(data.secondaryOutput) : null
  const chance = data.secondaryChance
  const secondary = extra && typeof chance === 'number' && chance > 0 ? { ...extra, chance: Math.min(chance, 1) } : null
  if (!converts && !main && !secondary) return null
  return {
    id,
    type: `mekanism:${type}`,
    items: [...new Set(list.flatMap((i) => i.ingredient.items))],
    tags: [...new Set(list.flatMap((i) => i.ingredient.tags))],
    ingredients: list.map((i) => i.ingredient),
    duration: 0,
    results: main ? [main] : [],
    measured: { counts: list.map((i) => i.count), ...(chemical ? { chemical } : {}), ...(secondary ? { secondary } : {}) },
  }
}

export const MEKANISM_RECIPES: RecipeFormat = { namespace: 'mekanism', types: Object.keys(INPUTS), read }
