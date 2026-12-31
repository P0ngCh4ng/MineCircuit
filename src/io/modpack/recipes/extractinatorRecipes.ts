// Extractinator のレシピの読み方（docs/extractinator.md「レシピ」。#451）。
// スクリプトからは event.custom(json) で足されるので、作る関数は持たない（JSON と同じ読み方になる）。
// このレシピは「特別」の印を持ち、KubeJS 1802 は材料もできる物も読まない。スクリプトの、物の条件（input・output）にも置き換えにも合わないので、items・tags・results は空にする。

import { isObject, readIngredient, type LootDrop, type ProcessingRecipe, type RecipeFormat } from './recipeFormat'

const numberOr1 = (v: unknown): number => (typeof v === 'number' ? v : 1)

function readDrop(v: unknown): LootDrop | null {
  if (!isObject(v)) return null
  const ids = Array.isArray(v.drop) ? v.drop : [v.drop]
  if (!ids.every((id) => typeof id === 'string')) return null
  const [min, max] = [Math.trunc(numberOr1(v.min_drop_count)), Math.trunc(numberOr1(v.max_drop_count))]
  return { items: ids.filter((id) => !id.startsWith('#')), tags: ids.filter((id) => id.startsWith('#')).map((id) => id.slice(1)), chance: numberOr1(v.drop_chance), min, max }
}

function read(id: string, type: string, data: Record<string, unknown>): ProcessingRecipe | null {
  const input = readIngredient(data.input)
  if (!input || !Array.isArray(data.drops)) return null
  const drops = data.drops.map(readDrop)
  if (drops.includes(null)) return null
  return { id, type: `extractinator:${type}`, items: [], tags: [], duration: 0, results: [], loot: { input, drops: drops as LootDrop[] } }
}

export const EXTRACTINATOR_RECIPES: RecipeFormat = { namespace: 'extractinator', types: ['extractinating'], read }
