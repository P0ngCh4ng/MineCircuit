// レシピの読み方の表（docs/design.md「レシピ（Mod ごとの読み方）」）。
// Mod のレシピを足すときは、<mod>Recipes.ts を作って RECIPE_FORMATS に足す。ほかの共通の部分には手を入れない。

import { meetsConditions, bothConditions, readConditions, type ConditionContext } from './recipeConditions'
import { ASTRAL_GENERATORS_RECIPES } from './astralGeneratorsRecipes'
import { BIG_CANNONS_RECIPES, CREATE_ADDITION_RECIPES, ESTROGEN_RECIPES } from './createAddonRecipes'
import { COMPRESSOR_RECIPES } from './compressorRecipes'
import { CREATE_RECIPES } from './createRecipes'
import { CUSTOM_MACHINERY_RECIPES } from './customMachineryRecipes'
import { EXTRUDER_RECIPES } from './extruderRecipes'
import { EXTRACTINATOR_RECIPES } from './extractinatorRecipes'
import { ASTRAL_ADDITIONS_RECIPES } from './astralAdditionsRecipes'
import { FARMERS_DELIGHT_RECIPES } from './farmersDelightRecipes'
import { GREGTECH_RECIPES } from './gregtechRecipes'
import { HEPHAESTUS_RECIPES } from './hephaestusRecipes'
import { INDUSTRIAL_FOREGOING_RECIPES } from './industrialForegoingRecipes'
import { MEKANISM_RECIPES } from './mekanismRecipes'
import { MINECRAFT_RECIPES } from './minecraftRecipes'
import { POWAH_RECIPES } from './powahRecipes'
import { TECH_REBORN_RECIPES } from './techRebornRecipes'
import { AD_ASTRA_RECIPES } from './adAstraRecipes'
import { VINERY_RECIPES } from './vineryRecipes'
import { YTTR_RECIPES } from './yttrRecipes'
import type { ItemTagFiles } from '../itemTags'
import {
  isObject,
  type OtherRecipe,
  type ProcessingRecipe,
  type RecipeFileIds,
  type RecipeFormat,
  type RecipeScriptContext,
  type RuntimeRecipeContext,
} from './recipeFormat'

export * from './recipeFormat'
export { conditionConfigPaths, type ConditionConfigs } from './configConditions'
export { servingOf } from './farmersDelightRecipes'
export { SLICE_AND_DICE, SLICE_AND_DICE_CONFIG, sliceAndDiceRecipes } from './sliceAndDiceRecipes'
export { BUILTIN_MODS, registeredRecipe, type ConditionContext } from './recipeConditions'

/** 読むレシピの Mod ごとの読み方。namespace が重ならないようにする */
export const RECIPE_FORMATS: readonly RecipeFormat[] = [
  MINECRAFT_RECIPES,
  CREATE_RECIPES,
  CUSTOM_MACHINERY_RECIPES,
  CREATE_ADDITION_RECIPES,
  ESTROGEN_RECIPES,
  BIG_CANNONS_RECIPES,
  EXTRUDER_RECIPES,
  COMPRESSOR_RECIPES,
  TECH_REBORN_RECIPES,
  ASTRAL_GENERATORS_RECIPES,
  HEPHAESTUS_RECIPES,
  EXTRACTINATOR_RECIPES,
  FARMERS_DELIGHT_RECIPES,
  ASTRAL_ADDITIONS_RECIPES,
  YTTR_RECIPES,
  AD_ASTRA_RECIPES,
  VINERY_RECIPES,
  MEKANISM_RECIPES,
  POWAH_RECIPES,
  INDUSTRIAL_FOREGOING_RECIPES,
  GREGTECH_RECIPES,
]

const byNamespace = new Map(RECIPE_FORMATS.map((f) => [f.namespace, f]))

/** namespace の読み方。なければ null */
export function recipeFormat(namespace: string): RecipeFormat | null {
  return byNamespace.get(namespace) ?? null
}

/** 表にある種類の ID（`create:milling`、`minecraft:smelting`） */
export const RECIPE_TYPE_IDS: readonly string[] = RECIPE_FORMATS.flatMap((f) => f.types.map((t) => `${f.namespace}:${t}`))

/** Reborn Core（TechReborn）の、まわりの空きを除かないレシピ。空きがなければ、作業台のレシピと同じ */
const PADDED = 'reborncore:padded'

/**
 * まわりの空きも照合するレシピで、まわりに空きだけの行か列があるか。
 * メカニカルクラフターは置いた物の範囲だけを照合するので、このレシピを作れない。表にない種類として扱う
 */
function isUncraftable(data: Record<string, unknown>): boolean {
  if (data.type !== PADDED) return false
  const rows = Array.isArray(data.pattern) ? data.pattern.map(String) : []
  return [rows[0], rows.at(-1), rows.map((r) => r[0]).join(''), rows.map((r) => r.at(-1)).join('')].some((line) => !line?.trim())
}

/**
 * 作業台のレシピと同じ書き方で、同じに動く、ほかの Mod の種類（TP-RECIPE-CRAFTING-KINDS）→ 本体の種類の名前。
 * できる物に材料の NBT を写すなどの違いは、計算が使わない
 */
const CRAFTING_KINDS: Readonly<Record<string, 'crafting_shaped' | 'crafting_shapeless'>> = {
  'travelersbackpack:backpack_shaped': 'crafting_shaped',
  'travelersbackpack:backpack_shapeless': 'crafting_shapeless',
  'mantle:crafting_shaped_retextured': 'crafting_shaped',
  'computercraft:turtle': 'crafting_shaped',
  'yttr:lamp_crafting': 'crafting_shaped',
  [PADDED]: 'crafting_shaped',
}

/** 作業台のレシピと同じに動く、ほかの Mod の種類か */
export function isBorrowedCrafting(type: string): boolean {
  return Object.hasOwn(CRAFTING_KINDS, type)
}

/** 作業台のレシピと同じに動く種類を、本体の種類にする。スクリプトは元の種類で探すので、スクリプトのあとに替える */
export function asCrafting(recipe: ProcessingRecipe): ProcessingRecipe {
  return isBorrowedCrafting(recipe.type) ? { ...recipe, type: `minecraft:${CRAFTING_KINDS[recipe.type]}` } : recipe
}

/** 種類の ID が表にあれば、その読み方と短い名前 */
function lookup(typeId: string): { format: RecipeFormat; type: string } | null {
  if (isBorrowedCrafting(typeId)) return { format: MINECRAFT_RECIPES, type: CRAFTING_KINDS[typeId]! }
  const i = typeId.indexOf(':')
  // namespace のない種類（`crafting_shaped`）は、本体の種類（TP-RECIPE-INGREDIENTS。#494）
  if (i < 0) return lookup(`minecraft:${typeId}`)
  const format = recipeFormat(typeId.slice(0, i))
  const type = typeId.slice(i + 1)
  return format && format.types.includes(type) ? { format, type } : null
}

/** スクリプトで消しても残る種類か（RecipeFormat の staysWhenRemoved） */
export function staysWhenRemoved(typeId: string): boolean {
  const found = lookup(typeId)
  return found?.format.staysWhenRemoved?.includes(found.type) ?? false
}

/** 種類の ID が表にあるか */
export function isKnownRecipeType(typeId: string): boolean {
  return lookup(typeId) !== null
}

/**
 * レシピ JSON を読む。表にない種類か、読めなければ null。
 * id は `namespace:path`。keepSource なら、JSON の文字も持つ
 */
export function readRecipe(id: string, data: unknown, keepSource = false): ProcessingRecipe | null {
  if (!isObject(data) || typeof data.type !== 'string') return null
  if (data.type === CONDITIONAL) return readConditional(id, data, keepSource)
  const found = isUncraftable(data) ? null : lookup(data.type)
  const recipe = found ? withGroup(found.format.read(id, found.type, data), data) : null
  const conditions = readConditions(data)
  return recipe && { ...recipe, ...(conditions ? { conditions } : {}), ...(keepSource ? { source: JSON.stringify(data) } : {}) }
}

/** 表にない種類のレシピ JSON を、読まずに JSON のまま持つ形にする。表にある種類か、種類が書いていなければ null */
export function otherRecipe(id: string, data: unknown): OtherRecipe | null {
  if (!isObject(data) || typeof data.type !== 'string' || data.type === CONDITIONAL || (isKnownRecipeType(data.type) && !isUncraftable(data))) return null
  return { id, type: data.type, json: JSON.stringify(data) }
}

/** 種類の書いていないファイル（`{}` など）か、読めないファイル（TP-RECIPE-SOURCES）。ゲームは、優先度の低い同じ ID のファイルを使わない */
const UNREADABLE = ''

/** 読めないレシピのファイルの代わり。同じ ID の、優先度の低いファイルを隠す。隠したあとに捨てる（isReadableFile） */
export function unreadableRecipe(id: string): OtherRecipe {
  return { id, type: UNREADABLE, json: '{}' }
}

/** 読めないファイルの代わり（unreadableRecipe）でないか */
export function isReadableFile(recipe: { readonly type: string }): boolean {
  return recipe.type !== UNREADABLE
}

/** 表にない種類のレシピを、ローダーが登録するか（TP-RECIPE-CONDITIONS） */
export function isOtherRegistered(recipe: OtherRecipe, ctx: ConditionContext): boolean {
  const conditions = recipe.json.includes('conditions"') ? readConditions(JSON.parse(recipe.json) as Record<string, unknown>) : null
  return !conditions || meetsConditions({ conditions }, ctx)
}

/** 条件に合う最初のレシピを使う、包みの種類（TP-RECIPE-CONDITIONS）。Fabric でも Porting Lib が読む（Copycats+） */
const CONDITIONAL = 'forge:conditional'

/** `forge:conditional` を読む。条件は `recipes` の項目ごとに書いてある。包みにも条件があれば、両方に合うときだけ使う。読めないレシピは飛ばす */
function readConditional(id: string, data: Record<string, unknown>, keepSource: boolean): ProcessingRecipe | null {
  const entries = Array.isArray(data.recipes) ? data.recipes.filter(isObject) : []
  const outer = readConditions(data)
  return entries.reduceRight<ProcessingRecipe | null>((otherwise, entry) => {
    const recipe = readRecipe(id, entry.recipe, keepSource)
    if (!recipe) return otherwise
    const conditions = bothConditions(outer, readConditions(entry))
    return { ...recipe, wrapper: outer ?? {}, ...(conditions ? { conditions } : {}), ...(otherwise ? { otherwise } : {}) }
  }, null)
}

/** Mod が起動のときに作るレシピとタグ（TP-RECIPE-RUNTIME）。jar から読んだものと同じ形 */
export interface RuntimeRecipeSource {
  readonly recipes: ProcessingRecipe[]
  readonly recipeFiles: RecipeFileIds
  readonly itemTags: ItemTagFiles
}

/** 読み方の表にある Mod が起動のときに作るレシピを集める */
export function runtimeRecipes(context: RuntimeRecipeContext): RuntimeRecipeSource {
  const files = RECIPE_FORMATS.flatMap((f) => (f.runtime ? [f.runtime(context)] : []))
  const recipes = files.flatMap((f) => Object.entries(f.recipes))
  const ids = recipes.map(([id]) => id)
  return {
    recipes: recipes.flatMap(([id, data]) => readRecipe(id, data) ?? []),
    recipeFiles: { recipes: ids, recipe: ids },
    itemTags: Object.fromEntries(files.flatMap((f) => Object.entries(f.itemTags).map(([tag, values]) => [tag, { replace: false, values }]))),
  }
}

/** レシピの JSON の `group` を付ける（空でない文字のときだけ。KubeJS の条件の group に使う。TP-KJS-FILTERS。#342） */
function withGroup(recipe: ProcessingRecipe | null, data: Record<string, unknown>): ProcessingRecipe | null {
  // 作業台のレシピと同じに動く種類は、書いてある種類のまま持つ（asCrafting）
  const typed = recipe && isBorrowedCrafting(String(data.type)) ? { ...recipe, type: String(data.type) } : recipe
  return typed && typeof data.group === 'string' && data.group !== '' ? { ...typed, group: data.group } : typed
}

/** スクリプトが JSON で足したレシピを読む（`event.custom(json)`）。読み方の表の `script.readJson` があればそれで読む（#340） */
export function readScriptJson(ctx: RecipeScriptContext, id: string, data: unknown): ProcessingRecipe | null {
  if (!isObject(data) || typeof data.type !== 'string') return null
  const found = lookup(data.type)
  if (!found) return null
  const readJson = found.format.script?.readJson
  return withGroup(readJson ? readJson(ctx, id, found.type, data) : found.format.read(id, found.type, data), data)
}
