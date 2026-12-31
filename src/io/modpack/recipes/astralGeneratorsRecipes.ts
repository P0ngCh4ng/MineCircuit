// Astral Generators の組立機のレシピの読み方（docs/astral-generators.md「組立機」。#446）。
// スクリプトからは event.custom(json) で足されるので、作る関数は持たない（JSON と同じ読み方になる）。

import { isObject, type PoweredIngredient, type ProcessingRecipe, type RecipeFormat } from './recipeFormat'

/** 整数の項目。書いていなければ 1。数でなければ null */
function whole(data: Record<string, unknown>, key: string): number | null {
  const v = data[key]
  if (v === undefined) return 1
  return typeof v === 'number' ? Math.trunc(v) : null
}

const fullId = (id: string): string => (id.includes(':') ? id : `minecraft:${id}`)

function readInput(v: unknown): PoweredIngredient | null {
  if (!isObject(v)) return null
  const count = whole(v, 'amount')
  if (count === null) return null
  if (typeof v.item === 'string') return { items: [fullId(v.item)], tags: [], count }
  return typeof v.tag === 'string' ? { items: [], tags: [fullId(v.tag)], count } : null
}

function read(id: string, type: string, data: Record<string, unknown>): ProcessingRecipe | null {
  const { item_inputs: list, fluid_input: fluid, item_output: output } = data
  const [duration, power] = [whole(data, 'duration'), whole(data, 'energy')]
  if (duration === null || power === null || !Array.isArray(list) || !isObject(fluid) || typeof fluid.fluid !== 'string') return null
  const read = list.map(readInput)
  const inputs = read.filter((i) => i !== null)
  const [amount, result] = [whole(fluid, 'amount'), readInput(output)]
  if (inputs.length < read.length || amount === null || !result) return null
  return {
    id,
    type: `astralgenerators:${type}`,
    items: [...new Set(inputs.flatMap((i) => i.items))],
    tags: [...new Set(inputs.flatMap((i) => i.tags))],
    duration,
    // タグで書いたできる物は、タグの並びで決まるので分からない
    results: result.items.map((item) => ({ item, count: result.count, chance: 1 })),
    powered: { power, inputs, tank: { fluid: fluid.fluid, amount } },
  }
}

export const ASTRAL_GENERATORS_RECIPES: RecipeFormat = { namespace: 'astralgenerators', types: ['assembler'], read }
