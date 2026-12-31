// Hephaestus（Tinkers' Construct）の溶かす・混ぜる・型に流すレシピの読み方（docs/hephaestus.md「レシピ」。#449）。
// スクリプトからは event.custom(json) で足されるので、作る関数は持たない（JSON と同じ読み方になる）。
// items・tags・ingredients は空にする。KubeJS 1802 は、この種類のレシピの材料もできる物も替えない（HP-RECIPE-KJS）。

import { isObject, readIngredient, readResults, type CraftingIngredient, type MoltenFluid, type MoltenIngredient, type MoltenOutput, type MoltenRecipe, type ProcessingRecipe, type RecipeFormat } from './recipeFormat'

function whole(v: unknown): number | null {
  return typeof v === 'number' && Number.isFinite(v) ? Math.trunc(v) : null
}

/** 全部が読めたときだけ、その並び */
function all<T>(list: readonly unknown[], read: (v: unknown) => T | null): T[] | null {
  const out = list.map(read)
  return out.includes(null) ? null : (out as T[])
}

const asList = (v: unknown): unknown[] => (Array.isArray(v) ? (v as unknown[]) : [v])

/** 溶かす物・型の条件。配列は、どれか1つ。読めなければ null */
function readItem(v: unknown): MoltenIngredient[] | null {
  if (Array.isArray(v)) return all(v, readItem)?.flat() ?? null
  if (!isObject(v)) return null
  const plainList = (list: unknown): CraftingIngredient[] | null => all(asList(list), readIngredient)
  switch (v.type) {
    case 'forge:intersection': {
      const every = plainList(v.children)
      return every && [{ every }]
    }
    case 'forge:difference': {
      const base = plainList([v.base])
      const except = plainList(v.subtracted)
      return base && except && [{ every: base, except }]
    }
    default: {
      const one = readIngredient(v)
      // forge:nbt は、書いた NBT と同じ物だけ。Mod のレシピはどれも NBT を書かず、NBT のない物を指す
      return one && [{ every: [one], ...(v.type === 'forge:nbt' ? { plain: true as const } : {}) }]
    }
  }
}

function readFluid(v: unknown): MoltenFluid | null {
  const amount = isObject(v) ? whole(v.amount) : null
  if (!isObject(v) || amount === null) return null
  if (typeof v.name === 'string') return { id: v.name, amount }
  return typeof v.tag === 'string' ? { tag: v.tag, amount } : null
}

const readFluidOptions = (v: unknown): MoltenFluid[] | null => all(asList(v), readFluid)

const RATES = ['metal', 'gem'] as const

function readOutput(v: unknown, rate: unknown): MoltenOutput | null {
  const amount = isObject(v) ? whole(v.amount) : null
  if (!isObject(v) || typeof v.fluid !== 'string' || amount === null) return null
  const kind = RATES.find((r) => r === (v.rate ?? rate))
  const unit = whole(v.unit_size)
  return { fluid: v.fluid, amount, ...(kind ? { rate: kind } : {}), ...(unit !== null ? { unit } : {}) }
}

/** 種類ごとの中身。時間は melting では time、燃料では duration、型では cooling_time に書いてある */
function readMolten(type: string, data: Record<string, unknown>): { readonly molten: MoltenRecipe; readonly duration: number } | null {
  const temperature = whole(data.temperature)
  switch (type) {
    case 'alloy': {
      const fluids = Array.isArray(data.inputs) ? all(data.inputs, readFluidOptions) : null
      const output = readOutput(data.result, null)
      return fluids && output && temperature !== null ? { molten: { item: [], fluids, outputs: [output], temperature }, duration: 0 } : null
    }
    case 'melting_fuel': {
      const fluid = readFluidOptions(data.fluid)
      const duration = whole(data.duration)
      return fluid && duration !== null && temperature !== null ? { molten: { item: [], fluids: [fluid], outputs: [], temperature }, duration } : null
    }
    case 'casting_table':
    case 'casting_basin': {
      const item = data.cast === undefined ? [] : readItem(data.cast)
      const fluid = readFluidOptions(data.fluid)
      const duration = whole(data.cooling_time)
      if (!item || !fluid || duration === null) return null
      const tag = isObject(data.result) && typeof data.result.tag === 'string' ? data.result.tag : null
      const consumed = item.length > 0 && data.cast_consumed === true
      return { molten: { item, fluids: [fluid], outputs: [], temperature: 0, ...(consumed ? { consumed } : {}), ...(data.switch_slots === true ? { switchSlots: true } : {}), ...(tag !== null ? { resultTag: tag } : {}) }, duration }
    }
    default: {
      const item = readItem(data.ingredient)
      const rate = type === 'ore_melting' ? data.rate : null
      const outputs = all([data.result, ...(Array.isArray(data.byproducts) ? (data.byproducts as unknown[]) : [])], (o) => readOutput(o, rate))
      const duration = whole(data.time)
      return item && outputs && duration !== null && temperature !== null ? { molten: { item, fluids: [], outputs, temperature }, duration } : null
    }
  }
}

function read(id: string, type: string, data: Record<string, unknown>): ProcessingRecipe | null {
  const found = readMolten(type, data)
  if (!found) return null
  const casting = type.startsWith('casting_')
  const results = casting ? readResults([typeof data.result === 'string' ? { item: data.result } : data.result], false, true) : []
  if (casting && results.length === 0 && found.molten.resultTag === undefined) return null
  return { id, type: `tconstruct:${type}`, items: [], tags: [], duration: found.duration, results, molten: found.molten }
}

export const HEPHAESTUS_RECIPES: RecipeFormat = {
  namespace: 'tconstruct',
  types: ['melting', 'ore_melting', 'damagable_melting', 'alloy', 'melting_fuel', 'casting_table', 'casting_basin'],
  staysWhenRemoved: ['melting_fuel'],
  read,
}
