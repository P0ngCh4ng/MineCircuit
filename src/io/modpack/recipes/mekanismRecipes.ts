// Mekanism の機械のレシピの読み方（docs/mekanism.md「機械」。#494）。
// スクリプトからは event.custom(json) で足されるので、作る関数は持たない（JSON と同じ読み方になる）。

import { isObject, readIngredient, readResults, type CraftingIngredient, type FluxAmount, type MeasuredRecipe, type ProcessingRecipe, type RecipeFormat, type RecipeResult, type Substance } from './recipeFormat'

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

/** 気体・液体の項目の名前 → 材料の並び。item は物の材料の項目、result はできる物の項目（MK-FLUX-READ） */
interface FluxShape {
  readonly item?: string
  readonly inputs: readonly string[]
  readonly outputs: readonly string[]
  readonly result?: string
  /** なくてもよい項目 */
  readonly optional?: readonly string[]
}
const FLUX: Readonly<Record<string, FluxShape>> = {
  separating: { inputs: ['input'], outputs: ['leftGasOutput', 'rightGasOutput'] },
  chemical_infusing: { inputs: ['leftInput', 'rightInput'], outputs: ['output'] },
  pigment_mixing: { inputs: ['leftInput', 'rightInput'], outputs: ['output'] },
  washing: { inputs: ['fluidInput', 'slurryInput'], outputs: ['output'] },
  centrifuging: { inputs: ['input'], outputs: ['output'] },
  evaporating: { inputs: ['input'], outputs: ['output'] },
  activating: { inputs: ['input'], outputs: ['output'] },
  oxidizing: { item: 'input', inputs: [], outputs: ['output'] },
  pigment_extracting: { item: 'input', inputs: [], outputs: ['output'] },
  dissolution: { item: 'itemInput', inputs: ['gasInput'], outputs: ['output'] },
  crystallizing: { inputs: ['input'], outputs: [], result: 'output' },
  painting: { item: 'itemInput', inputs: ['chemicalInput'], outputs: [], result: 'output' },
  reaction: { item: 'itemInput', inputs: ['fluidInput', 'gasInput'], outputs: ['gasOutput'], result: 'itemOutput', optional: ['gasOutput', 'itemOutput'] },
  nucleosynthesizing: { item: 'itemInput', inputs: ['gasInput'], outputs: [], result: 'output' },
  rotary: { inputs: ['fluidInput'], outputs: ['gasOutput'] },
}
/** タグだけを書いた項目の種類。項目の名前からは分からない種類 */
const TAG_KIND: Readonly<Record<string, Substance>> = { separating: 'fluid', evaporating: 'fluid', pigment_mixing: 'pigment', painting: 'pigment' }

const KIND_KEYS = [['fluid', 'fluid'], ['gas', 'gas'], ['infuse_type', 'infusion'], ['pigment', 'pigment'], ['slurry', 'slurry']] as const

function readFlux(v: unknown, tagged: Substance): FluxAmount | null {
  if (!isObject(v)) return null
  const amount = amountOf(v.amount)
  if (amount === null) return null
  if (typeof v.tag === 'string') return { kind: tagged, id: v.tag, tag: true, amount }
  const key = KIND_KEYS.find(([k]) => typeof v[k] === 'string')
  return key ? { kind: key[1], id: v[key[0]] as string, amount } : null
}

/** `forge:difference`（base から subtracted を除く）も読む */
function readPaintable(v: unknown): { ingredient: CraftingIngredient; count: number; except?: CraftingIngredient } | null {
  const inner = isObject(v) ? v.ingredient : null
  if (!isObject(inner) || inner.type !== 'forge:difference') return readInput(v)
  const [base, except] = [readInput({ ...(v as object), ingredient: inner.base }), readInput({ ingredient: inner.subtracted })]
  return base && except ? { ...base, except: except.ingredient } : null
}

function fluxOf(id: string, type: string, data: Record<string, unknown>): ProcessingRecipe | null {
  const shape = FLUX[type]!
  const item = shape.item === undefined ? undefined : readPaintable(data[shape.item])
  const kindOf = (key: string): Substance => TAG_KIND[type] ?? (key.startsWith('fluid') ? 'fluid' : key.startsWith('slurry') ? 'slurry' : type === 'crystallizing' ? CHEMICAL_KINDS[String(data.chemicalType)] ?? 'gas' : 'gas')
  const amounts = (keys: readonly string[]): (FluxAmount | null)[] => keys.filter((k) => k in data || !shape.optional?.includes(k)).map((k) => readFlux(data[k], kindOf(k)))
  const complete = (list: readonly (FluxAmount | null)[]): list is FluxAmount[] => !list.includes(null)
  const [inputs, outputs] = [amounts(shape.inputs), amounts(shape.outputs)]
  const [gasIn, fluidOut] = type === 'rotary' ? [amounts(['gasInput']), amounts(['fluidOutput'])] : [[null], [null]]
  const back = complete(gasIn) && complete(fluidOut) ? { inputs: gasIn, outputs: fluidOut } : null
  const there = complete(inputs) && complete(outputs) ? { inputs, outputs } : null
  const result = shape.result === undefined ? null : oneResult(data[shape.result])
  const needsResult = shape.result !== undefined && !(shape.optional && outputs.length > 0)
  if (item === null || !(there ?? back) || (needsResult && !result)) return null
  const number = (key: string): number | null => (data[key] === undefined || !Number.isFinite(Number(data[key])) ? null : Number(data[key]))
  const [duration, power, factor] = [number('duration'), number('energyRequired'), number('energyMultiplier')]
  return {
    id,
    type: `mekanism:${type}`,
    items: item?.ingredient.items ?? [],
    tags: item?.ingredient.tags ?? [],
    ...(item ? { ingredients: [item.ingredient], measured: { counts: [item.count], ...(item.except ? { except: item.except } : {}) } } : {}),
    duration: duration ?? 0,
    results: result ? [result] : [],
    // 片方の向きだけのレシピは、もう片方を空にする
    flux: { ...(there ?? { inputs: [], outputs: [] }), ...(back ? { back } : {}), ...(duration === null ? {} : { duration }), ...(power === null ? {} : { power }), ...(factor === null ? {} : { factor }) },
  }
}
const CHEMICAL_KINDS: Readonly<Record<string, Substance>> = { gas: 'gas', infuse_type: 'infusion', pigment: 'pigment', slurry: 'slurry' }

export const MEKANISM_RECIPES: RecipeFormat = { namespace: 'mekanism', types: [...Object.keys(INPUTS), ...Object.keys(FLUX)], read: (id, type, data) => (type in FLUX ? fluxOf : read)(id, type, data) }
