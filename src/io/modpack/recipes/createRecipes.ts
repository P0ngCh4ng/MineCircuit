// Create の処理のレシピの読み方（docs/create-throughput.md「レシピ」）。
// pressing はベルト・デポの上のプレス、compacting はバスンの上のプレス（圧縮）。この2つはふつう処理時間を書かない。
// splashing・haunting は扇風機の処理（docs/create-throughput.md「扇風機」）。
// filling・emptying はスパウトとアイテムドレイン、mechanical_crafting はメカニカルクラフター（#235）。
// mixing・compacting（ベイスンのレシピ）は、熱の条件と液体の材料も読む（#283）。
// deploying・item_application・sandpaper_polishing はデプロイヤー（#308。docs/create-throughput.md の TP-DEPLOYER-RECIPE）。
// sequenced_assembly は組み立て工程。段のレシピも読む（#308。TP-SEQ-READ）。

import { createRuntimeRecipes } from './createRuntimeRecipes'
import { craftingJsonFromScript, snakeCase } from '../kubejsScripts/scriptRecipes'
import { scriptTicks, type ScriptTimeRules } from '../kubejsScripts/scriptTime'
import { kubejsVersionLine } from '../kubejsScripts/scriptTypes'
import {
  MAX_INGREDIENT_COPIES,
  ScriptFluid,
  ScriptItem,
  fluidsFirst,
  hasEmptyFluid,
  itemOf,
  kubejs6Inputs,
  kubejs6Outputs,
  rhinoDouble,
  toFluidIngredientAmount,
  unreadable2101,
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
  type RecipeScriptMethod,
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
/** 材料を個数の分だけ並べて書き出す種類（kubejs-create 1902・2001 の `INGREDIENTS_UNWRAPPED`。TP-RECIPE-INGREDIENT-LIST。#340） */
const UNWRAPPED_TYPES: readonly string[] = ['mixing', 'compacting']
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

/**
 * スクリプトの Create のレシピに当てはめる kubejs-create の決まり（TP-KJS-CREATE-VERSION。#338）。
 * - `1802`：1.18 の kubejs-create（1802.2.4 で確かめた）
 * - `kubejs6`：1.19.2・1.20.1 の kubejs-create（1902.2.4・2001.3.0 と KubeJS 1902.6.2・2001.6.5 で確かめた。#340）
 * - `2101`：1.21.1 の kubejs-create（2101.3.1 と KubeJS 2101.7.2 で確かめた）
 * - `unconfirmed`：ほかの版と、版の分からない 1.19 からの書き方
 */
type KubeJsCreateRules = '1802' | 'kubejs6' | '2101' | 'unconfirmed'

/** Modpack の jar の kubejs-create の版で決める。jar の版が分からなければ、イベントの書き方（`onEvent` なら 1802）で決める */
function kubejsCreateRules(ctx: RecipeScriptContext): KubeJsCreateRules {
  const line = kubejsVersionLine(ctx.modVersion('kubejs_create'))
  if (line === '1802' || line === '2101') return line
  if (line === '1902' || line === '2001') return 'kubejs6'
  if (line !== null) return 'unconfirmed'
  return ctx.legacy ? '1802' : 'unconfirmed'
}

/** レシピのスキーマで作る版（KubeJS 6・2101）。引数の並びはスキーマの値の頭から、初期値は書き出すものだけ */
function isSchemaRules(rules: KubeJsCreateRules): boolean {
  return rules === 'kubejs6' || rules === '2101'
}

/**
 * 1.19.2〜1.21.1 の kubejs-create の段（TP-KJS-SEQ。#338・#340）。段の値は前から順に、レシピの値なら足したレシピから外す
 * （KubeJS 6・2101 の `NestedRecipeComponent` が `newRecipe = false` にし、足すときに外す）。レシピの値でないもの
 * （スクリプトのオブジェクト `{ type: … }` など）があれば、そこでエラーになり組み立て工程を作らない（後の段のレシピは残る）。
 * 段に使えない種類のレシピがあれば、KubeJS は工程を作るが Create が読み込めないので、工程を作らない（段のレシピはどれも足さない）
 */
function schemaSteps(ctx: RecipeScriptContext, values: readonly unknown[]): ProcessingRecipe[] | null {
  const list: ProcessingRecipe[] = []
  for (const v of values) {
    const recipe = ctx.take(v)
    if (!recipe) return null
    list.push(recipe)
  }
  return stepList(list)
}

/** 1.21.1 の kubejs-create の確率（`KubeCreateOutput`）。0〜1 に抑える。数でなければ 1 */
function clampChance(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value) ? Math.min(Math.max(value, 0), 1) : 1
}

/**
 * 1.21.1 の kubejs-create のできる物（`create:processing_output`。TP-KJS-ITEMS）。`{ output, chance }` の形も読み、確率は 0〜1 に抑える
 * （`KubeCreateOutput.wrapProcessingOutput`）。`new CreateProcessingOutput(物, 確率)` は抑えない（#344）ので、処理のレシピ（cap）では
 * 1 を超える確率を 1 にし（いつも出る）、組み立て工程では重みのまま残す。液体は除く
 */
function processingOutputs(value: unknown, cap: boolean): RecipeResult[] {
  const list = Array.isArray(value) ? value : [value]
  return toWeightedResults(
    list.map((v: unknown) => {
      if (typeof v !== 'object' || v === null || v instanceof ScriptItem || Array.isArray(v) || !('chance' in v)) return v
      const o = v as Record<string, unknown>
      const base = itemOf('output' in o ? o.output : o)
      return base.id === 'minecraft:air' ? v : new ScriptItem(base.id, base.count, clampChance(o.chance))
    }),
  )
    .filter((r) => r.item !== 'minecraft:air')
    .map((r) => (cap ? { ...r, chance: Math.min(r.chance, 1) } : r))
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

/**
 * スクリプトで書いた熱の条件（`.heatRequirement(熱)`・KubeJS 6 の4つ目の引数。TP-KJS-SETTERS。#344）。
 * 1802 は書いた文字をそのまま JSON に書き、Create は一字一句合うものだけを読む。KubeJS 6 は大文字・小文字によらず
 * `none`・`heated`・`superheated` のどれでもなければ投げ、大文字のあるものは熱なしになる。2101 は Rhino の変え方（heat2101）。版の分からないときは小文字にして読む
 */
function scriptHeat(value: unknown, rules: KubeJsCreateRules, note?: (name: string) => void): HeatRequirement | null {
  if (rules === '1802') return heatOf(value)
  if (rules === '2101') return heat2101(value, note)
  const text = typeof value === 'string' ? value.toLowerCase() : value
  if (rules === 'kubejs6') {
    if (text !== 'none' && heatOf(text) === null) throw new Error(`熱の条件「${String(value)}」を読めません（none・heated・superheated のどれかを書く）`)
    // 調べるときは大文字・小文字を見ないが、書いた文字をそのまま渡すので、Create が読むのは小文字だけ（#494）
    return heatOf(value)
  }
  return heatOf(text)
}

/** Create 6.0 の `HeatCondition` の並び（番号で書いたときの順） */
const HEAT_CONDITIONS = ['none', 'heated', 'superheated'] as const

/**
 * 2101 の熱の条件（TP-KJS-SETTERS。#346）。Rhino が値を `HeatCondition` に変える（`EnumTypeInfo.wrap`）：
 * 文字は大文字・小文字によらず名前、数は並びの番号（0 の方へ切り捨て）。ほかの文字・番号と `undefined` は投げる。
 * `null`・空の文字・ほかの値は、書き出しでどうなるか確かめていないので、数えて熱なしにする
 */
function heat2101(value: unknown, note?: (name: string) => void): HeatRequirement | null {
  const valid = HEAT_CONDITIONS.map((h) => `'${h}'`).join(', ')
  if (value === undefined) throw new Error('熱の条件を書いていません（Minecraft 1.21 の KubeJS ではエラーになります）')
  if (typeof value === 'string' && value !== '') {
    const found = HEAT_CONDITIONS.find((h) => h === value.toLowerCase())
    if (!found) throw new Error(`熱の条件「${value}」を読めません（${valid} のどれかを書く）`)
    return heatOf(found)
  }
  if (typeof value === 'number') {
    // Java の Number.intValue（0 の方へ切り捨て。NaN は 0、無限大は int の端）
    const index = Number.isNaN(value) ? 0 : Math.trunc(value)
    if (!(index >= 0 && index < HEAT_CONDITIONS.length)) throw new Error(`熱の条件の番号 ${value} を読めません（0〜${HEAT_CONDITIONS.length - 1}）`)
    return heatOf(HEAT_CONDITIONS[index])
  }
  note?.(`熱の条件 ${value === null ? 'null' : value === '' ? '空の文字' : typeof value}`)
  return null
}

/** 熱の条件を付けたレシピ。条件がなければ heat を外す */
function withHeat(recipe: ProcessingRecipe, heat: HeatRequirement | null): ProcessingRecipe {
  const { heat: _old, ...rest } = recipe
  return heat ? { ...rest, heat } : rest
}

/** `.processingTime(n)` を呼ばないときの処理時間。kubejs-create の初期値（1802 の ProcessingRecipeJS、1902・2001 の ProcessingRecipeSchema。TP-KJS-PROCESSING-TIME） */
const SCRIPT_PROCESSING_TIME = 100
/**
 * 処理時間をいつも書き出す種類（1902〜2101 の kubejs-create の `PROCESSING_TIME_REQUIRED`・`processing_with_time`）。
 * 1.21.1 では、ほかの種類は書き出さないので Create の初期値 0 になる（TP-KJS-PROCESSING-TIME。#338）
 */
const ALWAYS_WRITTEN_TIME_TYPES: readonly string[] = ['crushing', 'cutting', 'milling']

/** 時間の文字の読み方（TP-KJS-TIME。#342）。スキーマで作る版だけが文字を読む */
function timeRules(rules: KubeJsCreateRules): ScriptTimeRules | null {
  return rules === 'kubejs6' || rules === '2101' ? rules : null
}

/**
 * スクリプトで足したレシピの処理時間（`.processingTime(n)` を呼ばないとき。1.19.2 からは3つ目の引数も）。
 * 3つ目の引数は数か、時間の文字（TP-KJS-TIME。KubeJS 2101 で読めない文字は投げる）
 */
function scriptDuration(type: CreateRecipeType, rules: KubeJsCreateRules, time: unknown): number {
  const ticks = scriptTicks(time, timeRules(rules))
  if (isSchemaRules(rules) && ticks !== null) return ticks
  return !isSchemaRules(rules) || ALWAYS_WRITTEN_TIME_TYPES.includes(type) ? SCRIPT_PROCESSING_TIME : 0
}

/** JSON の材料1つを、個数の分だけ並べる（KubeJS 6 の `InputItem.ofJson` と `unwrap`）。液体と個数のないものはそのまま */
function unwrapJsonIngredient(v: unknown): unknown[] {
  if (!isObject(v) || 'fluid' in v || 'fluidTag' in v || typeof v.count !== 'number' || !Number.isInteger(v.count) || v.count <= 1) return [v]
  const { count, ...one } = v
  return Array.from({ length: Math.min(count as number, MAX_INGREDIENT_COPIES) }, () => one)
}

/**
 * スクリプトが JSON で足したレシピ（`event.custom(json)`。TP-KJS-RECIPE-CALLS）。kubejs-create 1902・2001 では、KubeJS 6 が
 * 書き足す値を足す：粉砕・ソー・石臼の処理時間 100（`alwaysWrite`。TP-KJS-PROCESSING-TIME）、ミキサー・圧縮の材料の個数の分け方
 * （`INGREDIENTS_UNWRAPPED`。TP-RECIPE-INGREDIENT-LIST）。2101 は粉砕・ソー・石臼の処理時間 100（`always_write`。#342）。
 * ほかの版（1802 も）は JSON をそのまま読む
 */
function readScriptJson(ctx: RecipeScriptContext, id: string, type: string, data: Record<string, unknown>): ProcessingRecipe | null {
  const rules = kubejsCreateRules(ctx)
  if (rules === '2101' && ALWAYS_WRITTEN_TIME_TYPES.includes(type) && !('processing_time' in data) && !('processingTime' in data)) {
    return read(id, type, { ...data, processing_time: SCRIPT_PROCESSING_TIME })
  }
  if (rules !== 'kubejs6') return read(id, type, data)
  let json = data
  if (ALWAYS_WRITTEN_TIME_TYPES.includes(type) && !('processingTime' in json)) json = { ...json, processingTime: SCRIPT_PROCESSING_TIME }
  if (UNWRAPPED_TYPES.includes(type) && Array.isArray(json.ingredients)) json = { ...json, ingredients: json.ingredients.flatMap(unwrapJsonIngredient) }
  // KubeJS 6 は、できる物を文字（`'2x thermal:copper_dust'`）で書いてもよい（OutputItem として読む。#494）
  if (Array.isArray(json.results)) json = { ...json, results: json.results.flatMap((v) => (typeof v === 'string' ? toResults(v) : [v])) }
  return read(id, type, json)
}

function read(id: string, type: string, data: Record<string, unknown>): ProcessingRecipe | null {
  if (type === 'mechanical_crafting') {
    return readCraftingRecipe(id, 'create:mechanical_crafting', data, { shapeless: false, readMirrorFlag: true })
  }
  if (type === 'sequenced_assembly') return readSequenced(id, data)
  // できる物を `results` でなく `result` に書いたものは、Create がエラーにして登録しない（TP-RECIPE-TYPES。#376）
  if (!('results' in data) && 'result' in data) return null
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

/** スクリプトの処理のレシピのできる物（版ごとの確率の読み方。TP-KJS-ITEMS） */
function scriptResults(rules: KubeJsCreateRules, outputs: unknown): RecipeResult[] {
  return rules === '2101' ? processingOutputs(outputs, true) : toResults(outputs)
}

/**
 * KubeJS 6 の処理のレシピの4つ目・5つ目の引数（`heatRequirement`・`keepHeldItem`。TP-KJS-PROCESSING-TIME。#340）。
 * 熱の条件はベイスンのレシピ、手の物を減らさないかはデプロイヤーのレシピだけが使う。読めない熱の条件は、どの種類でも投げる（#344）
 */
function withKubeJs6Args(recipe: ProcessingRecipe, type: CreateRecipeType, heat: unknown, keepHeld: unknown): ProcessingRecipe {
  const value = heat === undefined || heat === null ? undefined : scriptHeat(heat, 'kubejs6')
  const heated = HEAT_TYPES.includes(type) && value !== undefined ? withHeat(recipe, value) : recipe
  return HELD_TYPES.includes(type) && keepHeld === true ? { ...heated, keepHeldItem: true } : heated
}

/**
 * `event.recipes.create.milling(出る物, 材料)`。処理時間は初期値で、`.processingTime(n)` で変わる。
 * 1.19.2 からは3つ目の引数が処理時間（KubeJS 6・2101 の引数の並びは、スキーマの値の頭から。TP-KJS-PROCESSING-TIME）。
 * KubeJS 6 は4つ目が熱の条件、5つ目（デプロイヤーのレシピだけ）が手の物を減らさないか。引数の数に合う並びがなければ作らない
 */
function processingBuilder(type: CreateRecipeType): RecipeScriptBuilder {
  return (ctx, args) => {
    const [outputs, inputs, time, heat, keepHeld] = args
    const rules = kubejsCreateRules(ctx)
    if (rules === 'kubejs6' && (args.length < 2 || args.length > (HELD_TYPES.includes(type) ? 5 : 4))) return null
    if (rules === '2101' && (unreadable2101(outputs) || unreadable2101(inputs))) return null
    const base: ProcessingRecipe = { id: ctx.nextId(), type: `create:${type}`, items: [], tags: [], duration: scriptDuration(type, rules, time), results: [] }
    const recipe = withScriptInputs(withScriptOutputs(base, type, rules, outputs, ctx), type, rules, inputs, ctx)
    return rules === 'kubejs6' ? withKubeJs6Args(recipe, type, heat, keepHeld) : recipe
  }
}

/**
 * 処理のレシピのできる物を、スクリプトの値にする（作るときの1つ目の引数と `.results(…)`。TP-KJS-SETTERS）。
 * 液体を抜くレシピはできる液体と量（`Fluid.of('create:honey', 250)`。TP-KJS-FLUIDS。#322）、ベイスンのレシピはできる液体も
 */
function withScriptOutputs(recipe: ProcessingRecipe, type: CreateRecipeType, rules: KubeJsCreateRules, value: unknown, ctx: RecipeScriptContext): ProcessingRecipe {
  const outputs = rules === 'kubejs6' ? kubejs6Outputs(value, ctx) : scriptComponents(rules, value, ctx)
  const { fluidResults: _fluids, fluidResultAmount: _amount, ...rest } = recipe
  const base = { ...rest, results: scriptResults(rules, outputs) }
  // KubeJS 6・2101 は、どの種類もできる液体を持つ（2101 は種類の上限を超えれば、ゲームは読まない。readable）
  if (isSchemaRules(rules) && type !== 'emptying') {
    const fluids = toFluidResults(outputs)
    return fluids.length > 0 ? { ...base, fluidResults: fluids } : base
  }
  if (type === 'emptying') return withEmptied(base, toFluidResults(outputs), toFluidResultAmount(outputs))
  const fluidResults = HEAT_TYPES.includes(type) ? toFluidResults(outputs) : []
  return fluidResults.length > 0 ? { ...base, fluidResults } : base
}

/**
 * 処理のレシピの材料を、スクリプトの値にする（作るときの2つ目の引数と `.ingredients(…)`。TP-KJS-SETTERS）。
 * KubeJS 6 は、ミキサー・圧縮でなければ材料の個数を書き出さない（TP-RECIPE-INGREDIENT-LIST。#340）。
 * スパウトとベイスンのレシピは液体の材料も持つ（`Fluid.of('minecraft:water', 250)`。#235・#283）
 */
function withScriptInputs(recipe: ProcessingRecipe, type: CreateRecipeType, rules: KubeJsCreateRules, value: unknown, ctx: RecipeScriptContext): ProcessingRecipe {
  const inputs = rules === 'kubejs6' ? kubejs6Inputs(ctx.expand?.(value) ?? value, ctx) : emptyFluids1802(rules, scriptComponents(rules, value, ctx), ctx)
  const { fluids: _fluids, fluidTags: _tags, fluidIngredients: _list, fluidAmount: _amount, ...rest } = recipe
  const base = { ...rest, ...toIngredients(inputs), ingredients: toIngredientList(inputs, rules !== 'kubejs6' || UNWRAPPED_TYPES.includes(type)) }
  const fluidIngredients = toFluidIngredientList(inputs)
  // KubeJS 6・2101 は、どの種類も液体の材料を持つ（種類の上限を超えれば、ゲームは読まない。readable）
  if (!FLUID_INGREDIENT_TYPES.includes(type)) return isSchemaRules(rules) && fluidIngredients.length > 0 ? { ...base, fluidIngredients } : base
  const amount = toFluidIngredientAmount(inputs)
  return { ...base, ...toFluidIngredients(inputs), fluidIngredients, ...(amount !== null ? { fluidAmount: amount } : {}) }
}

/** スクリプトの材料・できる物の値。2101 は液体を先に試す（TP-KJS-FLUID-FIRST） */
function scriptComponents(rules: KubeJsCreateRules, value: unknown, ctx: RecipeScriptContext): unknown {
  return rules === '2101' ? fluidsFirst(value, (id) => ctx.isFluid?.(id) ?? false) : value
}

/**
 * Fabric の kubejs-create 1802 は、材料に書いた `Fluid.of(…)` を空の液体（`minecraft:empty`、量 0）にしてしまう（TP-KJS-FLUIDS。#376）。
 * KubeJS が書く NBT（`id`・`amount`）と、Create の Fabric 版が読む NBT の形が違うため（`FluidIngredientHelper.toFluidIngredient`）。
 * 空の液体はタンクに入らないので、そのレシピは動かない。`{ fluid, amount }` で書いた液体はそのまま
 */
function emptyFluids1802(rules: KubeJsCreateRules, inputs: unknown, ctx: RecipeScriptContext): unknown {
  if (rules !== '1802' || ctx.loader !== 'fabric') return inputs
  return (Array.isArray(inputs) ? inputs : [inputs]).map((v: unknown) => (v instanceof ScriptFluid ? new ScriptFluid('minecraft:empty') : v))
}

/** Create 6.0 の種類ごとの上限（`ProcessingRecipe.validate`）。duration は処理時間を書けるか */
interface RecipeLimits {
  readonly items: number
  readonly results: number
  readonly fluids?: number
  readonly fluidResults?: number
  readonly duration?: boolean
}
const BASIN_LIMITS: RecipeLimits = { items: 64, results: 4, fluids: 2, fluidResults: 2, duration: true }
const RECIPE_LIMITS: Readonly<Record<string, RecipeLimits>> = {
  milling: { items: 1, results: 4, duration: true },
  crushing: { items: 1, results: 7, duration: true },
  cutting: { items: 1, results: 4, duration: true },
  mixing: BASIN_LIMITS,
  compacting: BASIN_LIMITS,
  pressing: { items: 1, results: 2 },
  splashing: { items: 1, results: 12 },
  haunting: { items: 1, results: 12 },
  filling: { items: 1, results: 1, fluids: 1 },
  emptying: { items: 1, results: 1, fluidResults: 1 },
  deploying: { items: 2, results: 4 },
  item_application: { items: 2, results: 4 },
  sandpaper_polishing: { items: 1, results: 1 },
}

/**
 * スクリプトで足したレシピを、ゲームが読めるか（TP-KJS-LIMITS。#376）。Create 6.0 は、材料・できる物の数が種類の上限を超えるレシピと、
 * 処理時間を使わない種類に処理時間を書いたレシピを読まない（`ProcessingRecipe.validate` のエラー）。組み立て工程は、段のどれかが読めなければ読まない。
 * 0.5.1 はログに書くだけで使うので、調べない
 */
function readable(recipe: ProcessingRecipe, ctx: RecipeScriptContext): boolean {
  const rules = kubejsCreateRules(ctx)
  if (!isSchemaRules(rules)) return true
  if (recipe.sequence) return recipe.sequence.every((s) => readable(s, ctx))
  // KubeJS 6 が空の液体にした値（kubejs6Inputs・kubejs6Outputs）があれば、Create は読まない（#494）
  if (rules === 'kubejs6') return !hasEmptyFluid(recipe.fluidResults ?? []) && !(recipe.fluidIngredients ?? []).some((f) => hasEmptyFluid(f.fluids))
  const limits = RECIPE_LIMITS[recipe.type.slice('create:'.length)]
  if (!limits) return true
  return (
    (recipe.ingredients ?? []).length <= limits.items &&
    recipe.results.length <= limits.results &&
    (recipe.fluidIngredients ?? []).length <= (limits.fluids ?? 0) &&
    (recipe.fluidResults ?? []).length <= (limits.fluidResults ?? 0) &&
    (recipe.duration === 0 || limits.duration === true)
  )
}

/** 組み立て工程のできる物（作るときの1つ目の引数と `.results(…)`。重みを確率にする） */
function sequencedResults(rules: KubeJsCreateRules, outputs: unknown, ctx: RecipeScriptContext): RecipeResult[] {
  return weightsToChances(rules === '2101' ? processingOutputs(outputs, false) : toWeightedResults(rules === 'kubejs6' ? kubejs6Outputs(outputs, ctx) : outputs))
}

/** 組み立て工程の材料（作るときの2つ目の引数と `.ingredient(…)`。材料は1つ） */
function withSequencedInput(recipe: ProcessingRecipe, input: unknown): ProcessingRecipe {
  return { ...recipe, ...toIngredients(input), ingredients: toIngredientList(input).slice(0, 1) }
}

/** レシピの種類が Create の処理のレシピ（組み立て工程とメカニカルクラフターでないもの）なら、その名前 */
function processingTypeOf(recipe: ProcessingRecipe): CreateRecipeType | null {
  const type = recipe.type.slice('create:'.length)
  return type !== 'sequenced_assembly' && type !== 'mechanical_crafting' ? (type as CreateRecipeType) : null
}

/**
 * 値を丸ごと替える関数（`.results(…)`・`.ingredients(…)`・`.ingredient(…)`。TP-KJS-SETTERS。#342）。
 * KubeJS 6・2101 では、Create の処理のレシピ・組み立て工程の値を引数と同じ読み方で替える（使えない組み合わせは methodError が投げる）。
 * ほかの版と、ほかのレシピでは何もしない
 */
function setterMethod(change: (recipe: ProcessingRecipe, rules: KubeJsCreateRules, value: unknown, ctx: RecipeScriptContext) => ProcessingRecipe | null): RecipeScriptMethod {
  return (recipe, [value], ctx) => {
    if (!recipe.type.startsWith('create:')) return recipe
    const rules = kubejsCreateRules(ctx)
    return isSchemaRules(rules) ? (change(recipe, rules, value, ctx) ?? recipe) : recipe
  }
}

const resultsSetter = setterMethod((recipe, rules, value, ctx) => {
  if (recipe.type === 'create:sequenced_assembly') return { ...recipe, results: sequencedResults(rules, value, ctx) }
  const type = processingTypeOf(recipe)
  return type ? withScriptOutputs(recipe, type, rules, value, ctx) : null
})

const ingredientsSetter = setterMethod((recipe, rules, value, ctx) => {
  const type = processingTypeOf(recipe)
  return type ? withScriptInputs(recipe, type, rules, value, ctx) : null
})

const ingredientSetter = setterMethod((recipe, _rules, value, ctx) => (recipe.type === 'create:sequenced_assembly' ? withSequencedInput(recipe, ctx.expand?.(value) ?? value) : null))

/**
 * `.sequence([段…])`（KubeJS 6・2101 の組み立て工程。TP-KJS-SETTERS。#344）。段は3つ目の引数と同じに読む（schemaSteps）。
 * 使えない種類の段があれば、Create が読めないのでレシピをなくす（null）。版の分からないときと、ほかのレシピでは何もしない
 */
const sequenceSetter: RecipeScriptMethod = (recipe, [steps], ctx) => {
  if (recipe.type !== 'create:sequenced_assembly' || !isSchemaRules(kubejsCreateRules(ctx))) return recipe
  const sequence = schemaSteps(ctx, Array.isArray(steps) ? steps : [steps])
  return sequence ? { ...recipe, sequence } : null
}

/** KubeJS 6 の、引数のない関数（`.heated()`・`.superheated()`・`.keepHeldItem()`）に引数を書くとエラー（TP-KJS-SETTERS。#494） */
function noArguments(name: string, args: readonly unknown[], rules: KubeJsCreateRules): void {
  if (rules === 'kubejs6' && args.length > 0) throw new TypeError(`.${name}(…) に引数は書けません（1.19.2・1.20.1 の KubeJS ではエラーになります）`)
}

/** 熱の条件を付ける呼び出し（`.heated()`・`.superheated()`・`.heatRequirement('heated')`）。熱を使うのはベイスンのレシピだけ */
function heatMethod(heat: (args: readonly unknown[], rules: KubeJsCreateRules, ctx: RecipeScriptContext) => HeatRequirement | null): RecipeScriptMethod {
  return (recipe, args, ctx) => {
    if (!recipe.type.startsWith('create:')) return recipe
    const value = heat(args, kubejsCreateRules(ctx), ctx)
    return HEAT_TYPES.some((t) => recipe.type === `create:${t}`) ? withHeat(recipe, value) : recipe
  }
}

/**
 * `.keepHeldItem()`（デプロイヤーのレシピで、手の物を減らさない）。1802 の `keepHeldItem(false)` は減らすに戻す
 * （`ItemApplicationRecipeJS.keepHeldItem(boolean)`）。KubeJS 6 は引数を書くとエラー（noArguments）、2101 の引数は見ない
 */
const keepHeldItemMethod: RecipeScriptMethod = (recipe, args, ctx) => {
  if (!HELD_TYPES.some((t) => recipe.type === `create:${t}`)) return recipe
  noArguments('keepHeldItem', args, kubejsCreateRules(ctx))
  if (kubejsCreateRules(ctx) === '1802' && args.length > 0 && !args[0]) {
    const { keepHeldItem: _old, ...rest } = recipe
    return rest
  }
  return { ...recipe, keepHeldItem: true }
}

/** 処理のレシピの値の関数（1802 の `ProcessingRecipeJS`） */
const PROCESSING_METHODS_1802: readonly string[] = ['processingTime', 'heatRequirement', 'heated', 'superheated']
/** 組み立て工程の値の関数（1802 の `SequencedAssemblyRecipeJS`） */
const SEQUENCED_METHODS_1802: readonly string[] = ['transitionalItem', 'loops']
/** KubeJS 6・2101 の処理のレシピの値の関数（スキーマの値と `heated`・`superheated`） */
const PROCESSING_METHODS_SCHEMA: readonly string[] = [...PROCESSING_METHODS_1802, 'results', 'ingredients']
/** KubeJS 6・2101 の組み立て工程の値の関数 */
const SEQUENCED_METHODS_SCHEMA: readonly string[] = ['results', 'ingredient', 'sequence', 'transitionalItem', 'loops']
/** 版ごとにあるかを調べる値の関数の名前（ほかの名前は何もしない） */
const CHECKED_METHODS: ReadonlySet<string> = new Set([...PROCESSING_METHODS_SCHEMA, ...SEQUENCED_METHODS_SCHEMA, 'keepHeldItem'])

/** その版のそのレシピにある値の関数（TP-KJS-SETTERS の表） */
function availableMethods(recipe: ProcessingRecipe, rules: '1802' | 'kubejs6' | '2101'): readonly string[] {
  if (recipe.type === 'create:mechanical_crafting') return []
  if (recipe.type === 'create:sequenced_assembly') return rules === '1802' ? SEQUENCED_METHODS_1802 : SEQUENCED_METHODS_SCHEMA
  const base = rules === '1802' ? PROCESSING_METHODS_1802 : PROCESSING_METHODS_SCHEMA
  return HELD_TYPES.some((t) => recipe.type === `create:${t}`) ? [...base, 'keepHeldItem'] : base
}

/**
 * Create のレシピに値の関数 name がないときのエラーの文（TP-KJS-SETTERS。#344）。kubejs-create の版が分かるときだけ調べる。
 * ほかの Mod のレシピ・表にない名前は null
 */
function methodError(recipe: ProcessingRecipe, name: string, ctx: RecipeScriptContext): string | null {
  if (!recipe.type.startsWith('create:') || !CHECKED_METHODS.has(name)) return null
  const rules = kubejsCreateRules(ctx)
  if (rules === 'unconfirmed' || availableMethods(recipe, rules).includes(name)) return null
  const line = rules === '1802' ? '1.18.2' : rules === 'kubejs6' ? '1.19.2・1.20.1' : '1.21.1'
  return `${line} の kubejs-create の ${recipe.type} のレシピには .${name}(…) がありません`
}

/** `event.recipes.create.mechanical_crafting(出る物, パターン, キー)`。レシピ JSON にして読む（#235） */
const mechanicalCraftingBuilder: RecipeScriptBuilder = (ctx, [output, pattern, key]) =>
  read(ctx.nextId(), 'mechanical_crafting', craftingJsonFromScript('create:mechanical_crafting', false, output, pattern, ctx.expand?.(key) ?? key))

/**
 * `event.recipes.create.sequenced_assembly(できる物, 材料, [段のレシピ…])`（1.18 は `createSequencedAssembly`）。
 * 途中の物は `.transitionalItem(…)`、繰り返しは `.loops(n)` で付ける（kubejs-create。TP-SEQ-READ）。
 * 段の読み方と初期値は kubejs-create の版で決める（TP-KJS-SEQ）：1802 は legacySteps と初期値、1902〜2101 は schemaSteps と
 * 4つ目・5つ目の引数（途中の物・繰り返し。書かなければ書き出さない）、ほかは確かめていない版の読み方。
 * KubeJS 6 は、引数の数（3〜5）に合う並びがなければ、段を読む前にエラーになる（段のレシピは残る。#340）
 */
const sequencedBuilder: RecipeScriptBuilder = (ctx, args) => {
  const [outputs, input, steps, transit, loopCount] = args
  const rules = kubejsCreateRules(ctx)
  if (rules === 'kubejs6' && (args.length < 3 || args.length > 5)) return null
  const values = Array.isArray(steps) ? steps : [steps]
  const sequence =
    rules === '1802' ? legacySteps(ctx, values) : isSchemaRules(rules) ? schemaSteps(ctx, values) : stepList(values.map((s) => ctx.nested(s)))
  if (!sequence) return null
  const recipe = withSequencedInput(
    {
      id: ctx.nextId(),
      type: 'create:sequenced_assembly',
      items: [],
      tags: [],
      duration: 0,
      results: sequencedResults(rules, outputs, ctx),
      sequence,
      ...(rules === '1802' ? { transitionalItem: LEGACY_TRANSITIONAL_ITEM, loops: LEGACY_LOOPS } : {}),
    },
    ctx.expand?.(input) ?? input,
  )
  return isSchemaRules(rules) ? setLoops(setTransitionalItem(recipe, transit), loopCount) : recipe
}

/** 途中の物を付ける（書いていない・タグ・読めないものは付けない） */
function setTransitionalItem(recipe: ProcessingRecipe, item: unknown): ProcessingRecipe {
  const id = item === undefined ? null : toSingleId(item)
  return id && !id.startsWith('#') ? { ...recipe, transitionalItem: id } : recipe
}

/** 繰り返しの数を付ける（書いていない・整数でなければ付けない） */
function setLoops(recipe: ProcessingRecipe, n: unknown): ProcessingRecipe {
  const loops = loopsOf(n)
  return loops !== null ? { ...recipe, loops } : recipe
}

/** 組み立て工程のレシピだけを変える呼び出し（`.transitionalItem(…)`・`.loops(n)`） */
function sequencedMethod(change: (recipe: ProcessingRecipe, args: readonly unknown[]) => ProcessingRecipe) {
  return (recipe: ProcessingRecipe, args: readonly unknown[]): ProcessingRecipe =>
    recipe.type === 'create:sequenced_assembly' ? change(recipe, args) : recipe
}

/**
 * `CreateItem.of(物, 確率)`（1.21 の kubejs-create。確率は 0〜1 に抑え、書かなければ 1。`KubeCreateOutput.of`。TP-KJS-ITEMS）。
 * 確率は Rhino が `double` に変える（文字は数に直し、真偽・`null`・`undefined` はエラー。#346）
 */
function createItemOf(...args: unknown[]): ScriptItem {
  const base = itemOf(args[0])
  return new ScriptItem(base.id, base.count, args.length < 2 ? 1 : clampChance(rhinoDouble(args.slice(1), 'CreateItem.of')))
}

/**
 * 大域 `CreateProcessingOutput`（1.21 の kubejs-create が Create の `ProcessingOutput` のクラスを見せる。TP-KJS-ITEMS。#344）。
 * `.of(物, 確率)` は `CreateItem.of` と同じ。`new CreateProcessingOutput(物, 確率)` は確率を抑えない（0 以下・NaN は 0）。`.EMPTY` は空の物。
 * 引数が2つでないときは投げる：3つ・4つの作り方は `Item` と `ResourceLocation` の2つずつで、KubeJS がどちらにも何でも変えるので、
 * Rhino が選べずにエラーにする（`NativeJavaMethod.findFunction` の `msg.constructor.ambiguous`）。ほかの数は合う作り方がない（#346）
 */
function createProcessingOutput(): unknown {
  const statics: Record<string, unknown> = { of: createItemOf, EMPTY: new ScriptItem('minecraft:air') }
  return new Proxy(function CreateProcessingOutput() {}, {
    get: (target, key, receiver) => (typeof key === 'string' && Object.hasOwn(statics, key) ? statics[key] : Reflect.get(target, key, receiver)),
    construct: (_target, args: unknown[]) => {
      if (args.length === 3 || args.length === 4) {
        throw new Error(`new CreateProcessingOutput の引数 ${args.length} 個の作り方は、Minecraft 1.21 の KubeJS では選べずにエラーになります（物と確率の2つで書く）`)
      }
      if (args.length !== 2) throw new Error(`new CreateProcessingOutput に合う作り方がありません（引数 ${args.length} 個。物と確率の2つで書く）`)
      const base = itemOf(args[0])
      const chance = rhinoDouble(args.slice(1), 'new CreateProcessingOutput')
      return new ScriptItem(base.id, base.count, Number.isFinite(chance) ? Math.max(chance, 0) : 0)
    },
  })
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
  runtime: createRuntimeRecipes,
  script: {
    builder,
    prefixedNames: true,
    readJson: readScriptJson,
    // 1.21 の kubejs-create の確率付きの物（TP-KJS-ITEMS）
    globals: () => ({
      CreateItem: { of: createItemOf },
      CreateProcessingOutput: createProcessingOutput(),
    }),
    recipeMethods: {
      heated: heatMethod((args, rules) => {
        noArguments('heated', args, rules)
        return 'heated'
      }),
      superheated: heatMethod((args, rules) => {
        noArguments('superheated', args, rules)
        return 'superheated'
      }),
      heatRequirement: heatMethod(([v], rules, ctx) => scriptHeat(v, rules, (name) => ctx.note?.(name))),
      keepHeldItem: keepHeldItemMethod,
      transitionalItem: sequencedMethod((recipe, [item]) => setTransitionalItem(recipe, item)),
      loops: sequencedMethod((recipe, [n]) => setLoops(recipe, n)),
      results: resultsSetter,
      ingredients: ingredientsSetter,
      ingredient: ingredientSetter,
      sequence: sequenceSetter,
    },
    methodError,
    readable,
    // jar・kubejs/data の Create のレシピも、版が分かれば値の関数で変える（TP-KJS-SETTERS。#344）
    editsExisting: (recipe, ctx) => recipe.type.startsWith('create:') && kubejsCreateRules(ctx) !== 'unconfirmed',
  },
}
