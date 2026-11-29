// Create の処理のレシピの読み方（docs/create-throughput.md「レシピ」）。
// pressing はベルト・デポの上のプレス、compacting はバスンの上のプレス（圧縮）。この2つはふつう処理時間を書かない。
// splashing・haunting は扇風機の処理（docs/create-throughput.md「扇風機」）。
// filling・emptying はスパウトとアイテムドレイン、mechanical_crafting はメカニカルクラフター（#235）。
// mixing・compacting（ベイスンのレシピ）は、熱の条件と液体の材料も読む（#283）。
// deploying・item_application・sandpaper_polishing はデプロイヤー（#308。docs/create-throughput.md の TP-DEPLOYER-RECIPE）。

import { craftingJsonFromScript, snakeCase } from '../kubejsScripts/scriptRecipes'
import {
  itemOf,
  toFluidIngredientList,
  toFluidIngredients,
  toFluidResults,
  toIngredientList,
  toIngredients,
  toResults,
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
  readResults,
  type HeatRequirement,
  type ProcessingRecipe,
  type RecipeFormat,
  type RecipeScriptBuilder,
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
]

/** 液体の材料を読む種類（スパウトと、ベイスンのレシピ） */
const FLUID_INGREDIENT_TYPES: readonly string[] = ['filling', 'mixing', 'compacting']
/** 熱の条件を読む種類（ベイスンのレシピ。TP-RECIPE-HEAT） */
const HEAT_TYPES: readonly string[] = ['mixing', 'compacting']
/** 手の物を減らさない設定を読む種類（デプロイヤーの、物を当てるレシピ。`ItemApplicationRecipe`） */
const HELD_TYPES: readonly string[] = ['deploying', 'item_application']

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
    results: readResults(data.results),
    // 材料の並び（TP-RECIPE-INGREDIENT-LIST。#283）
    ingredients: readIngredientList(data.ingredients),
  }
  if (HELD_TYPES.includes(type)) {
    // 1.18 は keepHeldItem、1.21（Create 6.0）は keep_held_item（TP-DEPLOYER-HELD）
    return (data.keepHeldItem ?? data.keep_held_item) === true ? { ...recipe, keepHeldItem: true } : recipe
  }
  if (type === 'emptying') {
    // ドレインが抜く液体の量（TP-ITEM-DRAIN-AMOUNT。#315）
    const drained = fluidResultAmount(data.results)
    return drained !== null ? { ...recipe, fluidResultAmount: drained } : recipe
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

/** `milling`・`mechanicalCrafting` → 関数。Create の種類でなければ null */
function builder(name: string): RecipeScriptBuilder | null {
  const type = snakeCase(name)
  if (!(CREATE_RECIPE_TYPES as readonly string[]).includes(type)) return null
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
    },
  },
}
