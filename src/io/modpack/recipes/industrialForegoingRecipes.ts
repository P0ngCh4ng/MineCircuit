// Industrial Foregoing のレシピの読み方（docs/industrial-foregoing.md「レシピ」。IF-RECIPE-READ。#494）。
// スクリプトからは event.custom(json) で足されるので、作る関数は持たない（JSON と同じ読み方になる）。

import { parseSnbtCompound } from '../../nbt/snbt'
import { isObject, readIngredient, readResults, type CraftingIngredient, type DrillRecipe, type ProcessingRecipe, type RecipeFormat, type RecipeResult } from './recipeFormat'

const numberOf = (v: unknown, initial: number): number => (typeof v === 'number' && Number.isFinite(v) ? v : initial)

/** 液体は SNBT の文字で書く（`{Amount:500,FluidName:"minecraft:water"}`） */
function readFluid(v: unknown): { id: string; amount: number } | null {
  const tag = typeof v === 'string' ? parseSnbtCompound(v) : null
  const [id, amount] = [tag?.value.get('FluidName'), tag?.value.get('Amount')]
  return id?.type === 'string' && amount !== undefined && Number(amount.value) > 0 ? { id: id.value, amount: Number(amount.value) } : null
}

type Parts = Omit<ProcessingRecipe, 'id' | 'type' | 'items' | 'tags'> & { readonly list: readonly CraftingIngredient[] }

const fluidOut = (f: { id: string; amount: number }): Pick<ProcessingRecipe, 'fluidResults' | 'fluidResultAmount'> => ({ fluidResults: [f.id], fluidResultAmount: f.amount })
const oneResult = (v: unknown): RecipeResult[] => readResults([v], false, true)

/** 溶解室 */
function dissolution(data: Record<string, unknown>): Parts | null {
  const raw = Array.isArray(data.input) ? (data.input as unknown[]) : []
  const list = raw.map(readIngredient).filter((i) => i !== null)
  const fluid = readFluid(data.inputFluid)
  const out = readFluid(data.outputFluid)
  const results = oneResult(data.output)
  if (raw.length === 0 || list.length < raw.length || !fluid || results.length === 0) return null
  return { list, ingredients: list, fluids: [fluid.id], fluidAmount: fluid.amount, results, ...(out ? fluidOut(out) : {}), duration: numberOf(data.processingTime, 100) }
}

/** 液体抽出機。できる物は、終わったあとに残るブロック。確率は、1 回ごとに傷む確率 */
function extractor(data: Record<string, unknown>): Parts | null {
  const input = readIngredient(data.input)
  const out = readFluid(data.output)
  if (!input || !out || typeof data.result !== 'string') return null
  const results = [{ item: data.result, count: 1, chance: numberOf(data.breakChance, 0) }]
  return { list: [input], results, ...fluidOut(out), duration: 0, ...(data.defaultRecipe === true ? { group: FALLBACK } : {}) }
}
/** ほかのレシピが合わないときだけ使うレシピの印 */
export const FALLBACK = 'default'

const names = (v: unknown): string[] => (isObject(v) && Array.isArray(v.values) ? (v.values as unknown[]).filter((n) => typeof n === 'string') : [])

/** レーザーの基部 */
function drill(data: Record<string, unknown>, fluid: boolean): Parts | null {
  const lens = readIngredient(data.catalyst)
  const rows = Array.isArray(data.rarity) ? (data.rarity as unknown[]).filter(isObject) : []
  const depths = rows.map((r) => ({ min: numberOf(r.depth_min, 0), max: numberOf(r.depth_max, 0), weight: numberOf(r.weight, 0), only: names(r.whitelist), not: names(r.blacklist) }))
  if (!lens || depths.length === 0) return null
  const entity = typeof data.entity === 'string' && data.entity !== 'minecraft:empty' ? { entity: data.entity } : {}
  const base = { list: [lens], duration: 0 }
  const out = fluid ? readFluid(data.output) : null
  if (fluid) return out && { ...base, results: [], ...fluidOut(out), drill: { depths, ...entity } }
  const results = oneResult(data.output)
  const tag = isObject(data.output) && typeof data.output.tag === 'string' ? data.output.tag : null
  if (results.length === 0 && tag === null) return null
  const found: DrillRecipe = { depths, ...(tag === null ? {} : { outputTag: tag }) }
  return { ...base, results, drill: found }
}

/** 石工工場の、石を作る所 */
function stonework(data: Record<string, unknown>): Parts | null {
  const results = oneResult(data.output)
  const amount = (fluid: string) => ({ need: numberOf(data[`${fluid}Need`], 0), uses: numberOf(data[`${fluid}Consume`], 0) })
  return results.length === 0 ? null : { list: [], results, duration: 0, stonework: { water: amount('water'), lava: amount('lava') } }
}

/** 石工工場の、砕く所 */
function crusher(data: Record<string, unknown>): Parts | null {
  const input = readIngredient(data.input)
  const results = oneResult(data.output)
  const tag = isObject(data.output) && typeof data.output.tag === 'string' ? data.output.tag : null
  // できる物がタグのときは、ゲームが使う 1 つ目が決められないので、読まない
  return !input || tag !== null || results.length === 0 ? null : { list: [input], results, duration: 0 }
}

const READERS: Readonly<Record<string, (data: Record<string, unknown>) => Parts | null>> = {
  dissolution_chamber: dissolution,
  fluid_extractor: extractor,
  laser_drill_ore: (d) => drill(d, false),
  laser_drill_fluid: (d) => drill(d, true),
  stonework_generate: stonework,
  crusher,
}

export const INDUSTRIAL_FOREGOING_RECIPES: RecipeFormat = {
  namespace: 'industrialforegoing',
  types: Object.keys(READERS),
  read(id, type, data) {
    const parts = READERS[type]!(data)
    if (!parts) return null
    const { list, ...rest } = parts
    return { id, type: `industrialforegoing:${type}`, items: [...new Set(list.flatMap((i) => i.items))], tags: [...new Set(list.flatMap((i) => i.tags))], ...rest }
  },
}
