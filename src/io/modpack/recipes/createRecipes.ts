// Create の処理のレシピの読み方（docs/create-throughput.md「レシピ」）。
// pressing はベルト・デポの上のプレス、compacting はバスンの上のプレス（圧縮）。この2つはふつう処理時間を書かない。
// splashing・haunting は扇風機の処理（docs/create-throughput.md「扇風機」）。
// filling・emptying はスパウトとアイテムドレイン、mechanical_crafting はメカニカルクラフター（#235）。
// mixing・compacting（ベイスンのレシピ）は、熱の条件と液体の材料も読む（#283）。
// deploying・item_application・sandpaper_polishing はデプロイヤー（#308。docs/create-throughput.md の TP-DEPLOYER-RECIPE）。
// sequenced_assembly は組み立て工程。段のレシピも読む（#308。TP-SEQ-READ）。

import { craftingJsonFromScript, snakeCase } from '../kubejsScripts/scriptRecipes'
import {
  itemOf,
  toFluidIngredientList,
  toFluidIngredients,
  toFluidResultAmount,
  toFluidResults,
  toIngredientList,
  toIngredients,
  toResults,
  toSingleId,
  toWeightedResults,
} from '../kubejsScripts/scriptValues'
import {
  collectFluidIngredients,
  fluidIngredientAmount,
  fluidResultAmount,
  collectIngredients,
  readCraftingRecipe,
  readFluidIngredientList,
  readFluidResults,
  readIngredientList,
  isObject,
  readResults,
  type HeatRequirement,
  type ProcessingRecipe,
  type RecipeFormat,
  type RecipeResult,
  type RecipeScriptBuilder,
  type RecipeScriptContext,
} from './recipeFormat'

/** Create の処理のレシピの種類（`create:` を外した名前） */
export type CreateRecipeType =
  | 'milling'
  | 'crushing'
  | 'cutting'
  | 'mixing'
  | 'pressing'
  | 'compacting'
  | 'splashing'
  | 'haunting'
  | 'filling'
  | 'emptying'
  | 'mechanical_crafting'
  | 'deploying'
  | 'item_application'
  | 'sandpaper_polishing'
  | 'sequenced_assembly'
export const CREATE_RECIPE_TYPES: readonly CreateRecipeType[] = [
  'milling',
  'crushing',
  'cutting',
  'mixing',
  'pressing',
  'compacting',
  'splashing',
  'haunting',
  'filling',
  'emptying',
  'mechanical_crafting',
  'deploying',
  'item_application',
  'sandpaper_polishing',
  'sequenced_assembly',
]

/** 液体の材料を読む種類（スパウトと、ベイスンのレシピ） */
const FLUID_INGREDIENT_TYPES: readonly string[] = ['filling', 'mixing', 'compacting']
/** 熱の条件を読む種類（ベイスンのレシピ。TP-RECIPE-HEAT） */
const HEAT_TYPES: readonly string[] = ['mixing', 'compacting']
/** 手の物を減らさない設定を読む種類（デプロイヤーの、物を当てるレシピ。`ItemApplicationRecipe`） */
const HELD_TYPES: readonly string[] = ['deploying', 'item_application']
/** 組み立て工程の段に使える種類（`IAssemblyRecipe`。ほかの種類の段があれば、ゲームは組み立て工程を読まない） */
const SEQ_STEP_TYPES: readonly string[] = ['deploying', 'pressing', 'cutting', 'filling']

/** 組み立て工程のできる物の重み（`chance`）を、確率（重み ÷ 重みの合計）にする（`rollResult`） */
function weightsToChances(results: RecipeResult[]): RecipeResult[] {
  const total = results.reduce((s, r) => s + r.chance, 0)
  return results.map((r) => ({ ...r, chance: total > 0 ? r.chance / total : 0 }))
}

/** 段に使える種類のレシピか */
function isStepRecipe(s: ProcessingRecipe | null): s is ProcessingRecipe {
  return s !== null && SEQ_STEP_TYPES.some((t) => s.type === `create:${t}`)
}

/** 段のレシピの並び。どれかが段に使えない種類なら null */
function stepList(steps: readonly (ProcessingRecipe | null)[]): ProcessingRecipe[] | null {
  return steps.length > 0 && steps.every(isStepRecipe) ? [...steps] : null
}

/** 1.18 の kubejs-create が、組み立て工程に書いていなければ付ける途中の物と繰り返しの数（`SequencedAssemblyRecipeJS.create`） */
const LEGACY_TRANSITIONAL_ITEM = 'create:precision_mechanism'
const LEGACY_LOOPS = 4

/**
 * 1.18 の kubejs-create の段（`SequencedAssemblyRecipeJS.create`。TP-SEQ-READ）。段を前から順に見て、スクリプトが作ったレシピの値は
 * 足したレシピから外す（`dontAdd`）。段に使えない種類のレシピか、レシピの値でないもの（JSON など）があれば、そこで止めて
 * 組み立て工程を作らない（そこより後の段のレシピは、足したレシピに残る）
 */
function legacySteps(ctx: RecipeScriptContext, values: readonly unknown[]): ProcessingRecipe[] | null {
  const list: ProcessingRecipe[] = []
  for (const v of values) {
    const recipe = ctx.take(v)
    if (!isStepRecipe(recipe)) return null
    list.push(recipe)
  }
  return list.length > 0 ? list : null
}

/** 繰り返しの数。書いていない・読めなければ null */
function loopsOf(value: unknown): number | null {
  return typeof value === 'number' && Number.isInteger(value) ? value : null
}

/**
 * 組み立て工程（TP-SEQ-READ）。材料は `ingredient`、途中の物は `transitionalItem`（1.21 は `transitional_item`）、
 * 段は `sequence`（段 i のレシピの ID は `<ID>_step_<i>`）、できる物は `results`（`chance` は重み）、繰り返しは `loops`
 */
function readSequenced(id: string, data: Record<string, unknown>): ProcessingRecipe | null {
  const transit = readResults([data.transitionalItem ?? data.transitional_item])[0]?.item
  if (!transit || !Array.isArray(data.sequence)) return null
  const sequence = stepList(
    data.sequence.map((s, i) => {
      const type = isObject(s) && typeof s.type === 'string' && s.type.startsWith('create:') ? s.type.slice('create:'.length) : null
      return type && isObject(s) && SEQ_STEP_TYPES.includes(type) ? read(`${id}_step_${i}`, type, s) : null
    }),
  )
  if (!sequence) return null
  const items = new Set<string>()
  const tags = new Set<string>()
  collectIngredients(data.ingredient, items, tags)
  const loops = loopsOf(data.loops)
  return {
    id,
    type: 'create:sequenced_assembly',
    items: [...items],
    tags: [...tags],
    duration: 0,
    results: weightsToChances(readResults(data.results, true, true)),
    ingredients: readIngredientList([data.ingredient]),
    transitionalItem: transit,
    sequence,
    ...(loops !== null ? { loops } : {}),
  }
}

/** 熱の条件の値（`heated`・`superheated`）。条件なし（`none`）・読めない値なら null */
function heatOf(value: unknown): HeatRequirement | null {
  return value === 'heated' || value === 'superheated' ? value : null
}

/** 熱の条件を付けたレシピ。条件がなければ heat を外す */
function withHeat(recipe: ProcessingRecipe, heat: HeatRequirement | null): ProcessingRecipe {
  const { heat: _old, ...rest } = recipe
  return heat ? { ...rest, heat } : rest
}

/** `.processingTime(n)` を呼ばないときの処理時間。kubejs-create の初期値（1802 の ProcessingRecipeJS、2001 の ProcessingRecipeSchema） */
const SCRIPT_PROCESSING_TIME = 100

function read(id: string, type: string, data: Record<string, unknown>): ProcessingRecipe | null {
  if (type === 'mechanical_crafting') {
    return readCraftingRecipe(id, 'create:mechanical_crafting', data, { shapeless: false, readMirrorFlag: true })
  }
  if (type === 'sequenced_assembly') return readSequenced(id, data)
  const items = new Set<string>()
  const tags = new Set<string>()
  collectIngredients(data.ingredients, items, tags)
  // 1.18 は processingTime、1.21（Create 6.0）は processing_time
  const time = data.processingTime ?? data.processing_time
  const recipe: ProcessingRecipe = {
    id,
    type: `create:${type}`,
    items: [...items],
    tags: [...tags],
    duration: typeof time === 'number' && Number.isFinite(time) && time > 0 ? Math.floor(time) : 0,
    // できる物の NBT は、1.18 の nbt も読む（TP-FILTER-ATTRIBUTE。#328）
    results: readResults(data.results, false, true),
    // 材料の並び（TP-RECIPE-INGREDIENT-LIST。#283）
    ingredients: readIngredientList(data.ingredients),
  }
  if (HELD_TYPES.includes(type)) {
    // 1.18 は keepHeldItem、1.21（Create 6.0）は keep_held_item（TP-DEPLOYER-HELD）
    return (data.keepHeldItem ?? data.keep_held_item) === true ? { ...recipe, keepHeldItem: true } : recipe
  }
  if (type === 'emptying') {
    // ドレインが抜く液体と量（TP-ITEM-DRAIN-AMOUNT。#315）。液体はスマートな液体の管のフィルターにも使う（TP-SMART-FLUID-PIPE。#322）
    return withEmptied(recipe, readFluidResults(data.results), fluidResultAmount(data.results))
  }
  if (!FLUID_INGREDIENT_TYPES.includes(type)) return recipe
  const fluids = new Set<string>()
  const fluidTags = new Set<string>()
  collectFluidIngredients(data.ingredients, fluids, fluidTags)
  const amount = fluidIngredientAmount(data.ingredients)
  const withFluids = {
    ...recipe,
    fluids: [...fluids],
    fluidTags: [...fluidTags],
    fluidIngredients: readFluidIngredientList(data.ingredients),
    ...(amount !== null ? { fluidAmount: amount } : {}),
  }
  if (!HEAT_TYPES.includes(type)) return withFluids
  // ベイスンのレシピは液体もできる（TP-BASIN-FLUID-RESULT）
  const fluidResults = readFluidResults(data.results)
  // 1.18 は heatRequirement、1.21（Create 6.0）は heat_requirement
  return withHeat(fluidResults.length > 0 ? { ...withFluids, fluidResults } : withFluids, heatOf(data.heatRequirement ?? data.heat_requirement))
}

/** 液体を抜くレシピに、できる液体と量を付ける（どちらも書いてあるものだけ） */
function withEmptied(recipe: ProcessingRecipe, fluids: string[], amount: number | null): ProcessingRecipe {
  return { ...recipe, ...(fluids.length > 0 ? { fluidResults: fluids } : {}), ...(amount !== null ? { fluidResultAmount: amount } : {}) }
}

/** `event.recipes.create.milling(出る物, 材料)`。処理時間は初期値で、`.processingTime(n)` で変わる */
function processingBuilder(type: CreateRecipeType): RecipeScriptBuilder {
  return (ctx, [outputs, inputs]) => {
    const { items, tags } = toIngredients(inputs)
    const recipe: ProcessingRecipe = {
      id: ctx.nextId(),
      type: `create:${type}`,
      items,
      tags,
      duration: SCRIPT_PROCESSING_TIME,
      results: toResults(outputs),
      ingredients: toIngredientList(inputs),
    }
    // 液体を抜くレシピは、できる液体と量（`Fluid.of('create:honey', 250)`。TP-KJS-FLUIDS。#322）
    if (type === 'emptying') return withEmptied(recipe, toFluidResults(outputs), toFluidResultAmount(outputs))
    // スパウトとベイスンのレシピは液体の材料も持つ（`Fluid.of('minecraft:water', 250)`。#235・#283）
    if (!FLUID_INGREDIENT_TYPES.includes(type)) return recipe
    const withFluids = { ...recipe, ...toFluidIngredients(inputs), fluidIngredients: toFluidIngredientList(inputs) }
    const fluidResults = HEAT_TYPES.includes(type) ? toFluidResults(outputs) : []
    return fluidResults.length > 0 ? { ...withFluids, fluidResults } : withFluids
  }
}

/** 熱の条件を付ける呼び出し（`.heated()`・`.superheated()`・`.heatRequirement('heated')`）。ベイスンのレシピでなければ何もしない */
function heatMethod(heat: (args: readonly unknown[]) => HeatRequirement | null) {
  return (recipe: ProcessingRecipe, args: readonly unknown[]): ProcessingRecipe =>
    HEAT_TYPES.some((t) => recipe.type === `create:${t}`) ? withHeat(recipe, heat(args)) : recipe
}

/** `event.recipes.create.mechanical_crafting(出る物, パターン, キー)`。レシピ JSON にして読む（#235） */
const mechanicalCraftingBuilder: RecipeScriptBuilder = (ctx, [output, pattern, key]) =>
  read(ctx.nextId(), 'mechanical_crafting', craftingJsonFromScript('create:mechanical_crafting', false, output, pattern, key))

/**
 * `event.recipes.create.sequenced_assembly(できる物, 材料, [段のレシピ…])`（1.18 は `createSequencedAssembly`）。
 * 途中の物は `.transitionalItem(…)`、繰り返しは `.loops(n)` で付ける（kubejs-create。TP-SEQ-READ）。
 * 1.18 の書き方のイベントでは、段の読み方と初期値を 1.18 の kubejs-create に合わせる（legacySteps）
 */
const sequencedBuilder: RecipeScriptBuilder = (ctx, [outputs, input, steps]) => {
  const values = Array.isArray(steps) ? steps : [steps]
  const sequence = ctx.legacy ? legacySteps(ctx, values) : stepList(values.map((s) => ctx.nested(s)))
  if (!sequence) return null
  const { items, tags } = toIngredients(input)
  return {
    id: ctx.nextId(),
    type: 'create:sequenced_assembly',
    items,
    tags,
    duration: 0,
    results: weightsToChances(toWeightedResults(outputs)),
    ingredients: toIngredientList(input).slice(0, 1),
    sequence,
    ...(ctx.legacy ? { transitionalItem: LEGACY_TRANSITIONAL_ITEM, loops: LEGACY_LOOPS } : {}),
  }
}

/** 組み立て工程のレシピだけを変える呼び出し（`.transitionalItem(…)`・`.loops(n)`） */
function sequencedMethod(change: (recipe: ProcessingRecipe, args: readonly unknown[]) => ProcessingRecipe) {
  return (recipe: ProcessingRecipe, args: readonly unknown[]): ProcessingRecipe =>
    recipe.type === 'create:sequenced_assembly' ? change(recipe, args) : recipe
}

/** `milling`・`mechanicalCrafting` → 関数。Create の種類でなければ null */
function builder(name: string): RecipeScriptBuilder | null {
  const type = snakeCase(name)
  if (!(CREATE_RECIPE_TYPES as readonly string[]).includes(type)) return null
  if (type === 'sequenced_assembly') return sequencedBuilder
  return type === 'mechanical_crafting' ? mechanicalCraftingBuilder : processingBuilder(type as CreateRecipeType)
}

export const CREATE_RECIPES: RecipeFormat = {
  namespace: 'create',
  types: CREATE_RECIPE_TYPES,
  read,
  script: {
    builder,
    prefixedNames: true,
    // 1.21 の kubejs-create の確率付きの物
    globals: { CreateItem: { of: (id: unknown, chance?: unknown) => itemOf(id).withChance(chance ?? 1) } },
    recipeMethods: {
      heated: heatMethod(() => 'heated'),
      superheated: heatMethod(() => 'superheated'),
      heatRequirement: heatMethod(([v]) => heatOf(typeof v === 'string' ? v.toLowerCase() : v)),
      // `.keepHeldItem()`（デプロイヤーのレシピで、手の物を減らさない）
      keepHeldItem: (recipe: ProcessingRecipe): ProcessingRecipe =>
        HELD_TYPES.some((t) => recipe.type === `create:${t}`) ? { ...recipe, keepHeldItem: true } : recipe,
      transitionalItem: sequencedMethod((recipe, [item]) => {
        const id = toSingleId(item)
        return id && !id.startsWith('#') ? { ...recipe, transitionalItem: id } : recipe
      }),
      loops: sequencedMethod((recipe, [n]) => {
        const loops = loopsOf(n)
        return loops !== null ? { ...recipe, loops } : recipe
      }),
    },
  },
}
