// GregTech CEu Modern の、1 ブロックの機械と発電機のレシピの読み方（docs/gregtech.md「レシピ」。GT-RECIPE-READ。#494）。
// レシピは jar に入っていない。ゲームに書き出させたもの（gtceu/dumped/）と、データパックのものを読む。

import { isObject, readIngredient, type CraftingIngredient, type ProcessingRecipe, type RecipeFormat, type TieredFluid, type TieredInput, type TieredOutput } from './recipeFormat'

/** 1 ブロックの機械と発電機が使う種類。種類の名前は、書き出したフォルダの名前と同じ */
const TYPES = [
  'air_scrubber', 'alloy_smelter', 'arc_furnace', 'assembler', 'autoclave', 'bender', 'brewery', 'canner', 'centrifuge', 'chemical_bath', 'chemical_reactor',
  'circuit_assembler', 'combustion_generator', 'compressor', 'cutter', 'distillery', 'electrolyzer', 'electromagnetic_separator', 'extractor', 'extruder', 'fermenter',
  'fluid_heater', 'fluid_solidifier', 'forge_hammer', 'forming_press', 'gas_collector', 'gas_turbine', 'laser_engraver', 'lathe', 'macerator', 'mixer', 'ore_washer',
  'packer', 'polarizer', 'rock_breaker', 'scanner', 'sifter', 'steam_turbine', 'thermal_centrifuge', 'wiremill',
] as const

/** 確率の母数。書いていなければ 10000 */
const MAX_CHANCE = 10_000

const list = (data: unknown, io: string, kind: string): readonly unknown[] => {
  const side = isObject(data) ? data[io] : undefined
  const entries = isObject(side) ? side[kind] : undefined
  return Array.isArray(entries) ? entries : []
}

interface Entry {
  readonly content: unknown
  readonly chance: number
  readonly boost: number
  readonly max: number
}

const finite = (v: unknown, initial: number): number => (typeof v === 'number' && Number.isFinite(v) ? v : initial)

function entryOf(v: unknown): Entry | null {
  if (!isObject(v) || v.content === undefined) return null
  const max = finite(v.maxChance, MAX_CHANCE)
  return { content: v.content, chance: finite(v.chance, max), boost: finite(v.tierChanceBoost, 0), max }
}

/** 個数の付いた材料（`gtceu:sized`）と、付いていない材料 */
function sized(v: unknown): { readonly count: number; readonly inner: unknown } | null {
  if (!isObject(v) || v.type !== 'gtceu:sized') return { count: 1, inner: v }
  const count = v.count
  return typeof count === 'number' && Number.isInteger(count) && count >= 1 ? { count, inner: v.ingredient } : null
}

const plain = (v: unknown): CraftingIngredient | null => ((Array.isArray(v) ? v : [v]).every((i) => isObject(i) && i.type === undefined) ? readIngredient(v) : null)

function readInput(v: unknown): TieredInput | null {
  const e = entryOf(v)
  const s = e && sized(e.content)
  if (!e || !s) return null
  const chance = e.chance === e.max ? {} : { chance: e.chance / e.max }
  if (isObject(s.inner) && s.inner.type === 'gtceu:circuit') {
    const circuit = s.inner.configuration
    return typeof circuit === 'number' ? { items: [], tags: [], count: 1, circuit, ...chance } : null
  }
  // NBT の条件（forge:nbt）の付いた材料は、合う物が分からない
  const ingredient = plain(s.inner)
  return ingredient ? { items: ingredient.items, tags: ingredient.tags, count: s.count, ...chance } : null
}

function readOutput(v: unknown): TieredOutput | null {
  const e = entryOf(v)
  const s = e && sized(e.content)
  const item = s && isObject(s.inner) ? s.inner.item : undefined
  if (!e || !s || typeof item !== 'string') return null
  return { item, count: s.count, ...(e.chance === e.max ? {} : { chance: e.chance / e.max }), ...(e.boost === 0 ? {} : { boost: e.boost / e.max }) }
}

function readFluid(v: unknown): TieredFluid | null {
  const e = entryOf(v)
  if (!e || !isObject(e.content)) return null
  const { amount, value } = e.content
  if (typeof amount !== 'number' || amount < 0) return null
  const values = (Array.isArray(value) ? value : [value]).filter(isObject)
  const names = (key: string): string[] => values.flatMap((x) => (typeof x[key] === 'string' ? [x[key]] : []))
  const [fluids, tags] = [names('fluid'), names('tag')]
  return fluids.length + tags.length > 0 ? { fluids, tags, amount, ...(e.chance === e.max ? {} : { chance: e.chance / e.max }) } : null
}

/** 1 tick の電気。数だけか、`{ voltage, amperage }` */
function readPower(data: unknown, io: string): { readonly voltage: number; readonly amps: number } | null {
  const entries = list(data, io, 'eu').map((v) => (isObject(v) ? v.content : undefined))
  if (entries.length === 0) return { voltage: 0, amps: 1 }
  const [v] = entries
  if (typeof v === 'number') return { voltage: v, amps: 1 }
  return isObject(v) ? { voltage: finite(v.voltage, 0), amps: finite(v.amperage, 1) } : null
}

/** 1 つでも読めなければ null */
const all = <T>(values: readonly (T | null)[]): T[] | null => (values.includes(null) ? null : (values as T[]))

function read(id: string, type: string, data: Record<string, unknown>): ProcessingRecipe | null {
  const [inputs, outputs] = [all(list(data, 'inputs', 'item').map(readInput)), all(list(data, 'outputs', 'item').map(readOutput))]
  const [fluidsIn, fluidsOut] = [all(list(data, 'inputs', 'fluid').map(readFluid)), all(list(data, 'outputs', 'fluid').map(readFluid))]
  const [use, make] = [readPower(data, 'tickInputs'), readPower(data, 'tickOutputs')]
  // 時間は必ず書く（GTRecipeSerializer）
  if (typeof data.duration !== 'number' || !inputs || !outputs || !fluidsIn || !fluidsOut || !use || !make) return null
  const conditions = (Array.isArray(data.recipeConditions) ? data.recipeConditions : []).flatMap((c) => (isObject(c) && typeof c.type === 'string' ? [c.type] : []))
  return {
    id,
    type: `gtceu:${type}`,
    items: [...new Set(inputs.flatMap((i) => i.items))],
    tags: [...new Set(inputs.flatMap((i) => i.tags))],
    duration: data.duration,
    results: outputs.map(({ item, count, chance = 1 }) => ({ item, count, chance })),
    tiered: {
      ...(use.voltage > 0 ? { use: use.voltage, ...(use.amps > 1 ? { amps: use.amps } : {}) } : {}),
      ...(make.voltage > 0 ? { make: make.voltage * make.amps } : {}),
      inputs,
      fluidsIn,
      outputs,
      fluidsOut,
      ...(conditions.length > 0 ? { conditions } : {}),
    },
  }
}

export const GREGTECH_RECIPES: RecipeFormat = {
  namespace: 'gtceu',
  types: TYPES,
  read,
  dumped: { modId: 'gtceu', root: 'gtceu/dumped', namespace: 'gtceu', folders: ['smelting', ...TYPES] },
}
