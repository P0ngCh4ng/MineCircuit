// 機械が使うレシピの種類（docs/create-throughput.md「機械が使うレシピの種類」。#283）。
// ソーは石切台のレシピも、ベイスンの上のプレス・ミキサーは作業台のレシピも使う。`_manual_only` のレシピは使わないものがある。

import type { CraftingIngredient, ProcessingRecipe, RecipeBook } from '../../io/modpack/recipes'
import { DEFAULT_LOGISTICS } from './createDefaults'
import { recipesOfKind, recipeTypeId, type CreateRecipeKind } from './createRecipeTypes'

/** 機械が使うレシピの種類を決める設定（create-server.toml の recipes.*） */
export interface RecipeSettings {
  /** ソーが石切台のレシピも使うか（TP-SAW-STONECUTTING） */
  readonly allowStonecuttingOnSaw: boolean
  /** ベイスンの上のプレスが、作業台の 2×2・3×3 のレシピも使うか（TP-BASIN-CRAFTING） */
  readonly allowShapedSquareInPress: boolean
  /** ミキサーが、作業台の形のないレシピも使うか（TP-BASIN-CRAFTING） */
  readonly allowShapelessInMixer: boolean
  /** ミキサーで醸造するか（TP-BREWING-MIX。#308） */
  readonly allowBrewingInMixer: boolean
}

export const DEFAULT_RECIPE_SETTINGS: RecipeSettings = {
  allowStonecuttingOnSaw: DEFAULT_LOGISTICS.allowStonecuttingOnSaw,
  allowShapedSquareInPress: DEFAULT_LOGISTICS.allowShapedSquareInPress,
  allowShapelessInMixer: DEFAULT_LOGISTICS.allowShapelessInMixer,
  allowBrewingInMixer: DEFAULT_LOGISTICS.allowBrewingInMixer,
}

/** 機械では使わないレシピか（ID の path が `_manual_only` で終わる。TP-RECIPE-MANUAL-ONLY） */
export function isManualOnly(recipe: ProcessingRecipe): boolean {
  return recipe.id.endsWith('_manual_only')
}

const CRAFTING_TYPES: readonly string[] = [recipeTypeId('crafting_shaped'), recipeTypeId('crafting_shapeless')]

/** 作業台のレシピか */
export function isCraftingRecipe(recipe: ProcessingRecipe): boolean {
  return CRAFTING_TYPES.includes(recipe.type)
}

/**
 * 作業台のレシピの材料のマス（Minecraft の `getIngredients`）。形のあるものは、空きの行と列を除いた並びの全部のマス（空きは null）。
 * 並びがなければ空
 */
export function craftingCells(recipe: ProcessingRecipe): (CraftingIngredient | null)[] {
  const grid = recipe.grid
  if (!grid) return []
  if (!grid.rows) return grid.ingredients
  const width = Math.max(...grid.rows.map((r) => r.length))
  const rows = grid.rows.map((r) => Array.from({ length: width }, (_, i) => r[i] ?? null))
  // 空きの行と列は、端のものだけを除く（ShapedRecipe の shrink）
  const filledRows = rows.flatMap((r, i) => (r.some((c) => c !== null) ? [i] : []))
  const filledCols = Array.from({ length: width }, (_, i) => i).filter((i) => rows.some((r) => r[i] !== null))
  /* v8 ignore next -- 読み込み（readCraftingRecipe）は空きだけの並びを読まない */
  if (filledRows.length === 0) return []
  const [top, bottom] = [filledRows[0]!, filledRows[filledRows.length - 1]!]
  const [left, right] = [filledCols[0]!, filledCols[filledCols.length - 1]!]
  return rows.slice(top, bottom + 1).flatMap((r) => r.slice(left, right + 1))
}

function sameIngredient(a: CraftingIngredient, b: CraftingIngredient): boolean {
  const same = (x: readonly string[], y: readonly string[]) => x.length === y.length && x.every((v) => y.includes(v))
  return same(a.items, b.items) && same(a.tags, b.tags)
}

/**
 * ベイスンの上のプレスが使う作業台のレシピか（`MechanicalPressBlockEntity.canCompress`）。
 * 材料のマスが 4 か 9 で、全部が同じ材料
 */
export function canCompress(recipe: ProcessingRecipe, settings: RecipeSettings): boolean {
  if (!isCraftingRecipe(recipe) || !settings.allowShapedSquareInPress) return false
  const cells = craftingCells(recipe)
  if (cells.length !== 4 && cells.length !== 9) return false
  const first = cells[0]!
  return cells.every((c) => c !== null && first !== null && sameIngredient(c, first))
}

/** レシピの材料の数（TP-BASIN-ORDER。液体は数えない）。並びがなければ、材料の ID とタグの数 */
export function ingredientCount(recipe: ProcessingRecipe): number {
  if (recipe.grid) return craftingCells(recipe).length
  if (recipe.ingredients) return recipe.ingredients.length
  return recipe.items.length + recipe.tags.length
}

/** 材料1つに item が合うか（ID と、book.itemTags で平らにしたタグ） */
export function ingredientAccepts(ing: CraftingIngredient, item: string, book: RecipeBook | null): boolean {
  return ing.items.includes(item) || ing.tags.some((t) => book?.itemTags[t]?.includes(item) ?? false)
}

/** 届いた物が、レシピのいくつの材料に合うか（TP-BASIN-COUNT）。並びがなければ 1 */
export function ingredientUses(recipe: ProcessingRecipe, item: string, book: RecipeBook | null): number {
  const list = recipe.grid ? craftingCells(recipe) : recipe.ingredients
  if (!list) return 1
  const n = list.filter((ing) => ing !== null && ingredientAccepts(ing, item, book)).length
  return Math.max(1, n)
}

/** レシピの物の材料が、items のどれかで全部そろうか（TP-BASIN-SUPPLIED）。並びを読めないレシピは、材料が1つのものだけ分かる */
export function ingredientsSupplied(recipe: ProcessingRecipe, items: readonly string[], book: RecipeBook | null): boolean {
  const list = recipe.grid ? craftingCells(recipe).filter((c) => c !== null) : recipe.ingredients
  if (!list) return ingredientCount(recipe) === 1 && items.some((i) => ingredientAccepts({ items: recipe.items, tags: recipe.tags }, i, book))
  return list.every((ing) => items.some((i) => ingredientAccepts(ing, i, book)))
}

/** 届く物の分け方1つ（TP-BASIN-SUPPLIED）。used は、このレシピの回数を決める物 → そのうちこのレシピに使う数（個/秒） */
export interface BasinShare {
  readonly recipe: ProcessingRecipe
  readonly used: ReadonlyMap<string, number>
}

/**
 * ベイスンに届く物（arriving。個/秒）を、recipes の順にレシピへ分ける（TP-BASIN-SUPPLIED）。
 * 前のレシピは、いちばん足りない材料がなくなるまで使う。残りで材料がそろえば、次のレシピも使う。
 * recipes は、材料が arriving で全部そろうもの
 */
export function shareBasinItems(recipes: readonly ProcessingRecipe[], arriving: ReadonlyMap<string, number>, book: RecipeBook | null): BasinShare[] {
  const left = new Map(arriving)
  const shares: BasinShare[] = []
  for (const recipe of recipes) {
    const list = recipe.grid ? craftingCells(recipe).filter((c) => c !== null) : (recipe.ingredients ?? [{ items: recipe.items, tags: recipe.tags }])
    const supply = list.map((ing) => {
      const items = [...left.keys()].filter((i) => ingredientAccepts(ing, i, book))
      return { items, cycles: items.reduce((n, i) => n + left.get(i)! / ingredientUses(recipe, i, book), 0) }
    })
    const least = Math.min(...supply.map((s) => s.cycles))
    if (!(least > LEAST_RATE)) continue
    // 同じ物を2つ以上の材料に使うなら、1つ目の材料のときにまとめて引く
    const taken = new Map<string, number>()
    for (const { items, cycles } of supply) for (const i of items) if (!taken.has(i)) taken.set(i, (left.get(i)! * least) / cycles)
    for (const [i, rate] of taken) left.set(i, left.get(i)! - rate)
    const limiting = supply.find((s) => s.cycles === least)!.items
    shares.push({ recipe, used: new Map(limiting.map((i) => [i, taken.get(i)!])) })
  }
  return shares
}

/** これより少ない数は残っていないとみなす（個/秒） */
const LEAST_RATE = 1e-9

/** ベイスンのレシピの並べ方：材料の多い順、同じなら ID の名前順（TP-BASIN-ORDER） */
export function byIngredientCount(a: ProcessingRecipe, b: ProcessingRecipe): number {
  return ingredientCount(b) - ingredientCount(a) || (a.id < b.id ? -1 : 1)
}

/** ベイスンのレシピの種類 */
export function isBasinKind(kind: CreateRecipeKind): boolean {
  return kind === 'mixing' || kind === 'compacting'
}

/**
 * 機械が使うレシピ（TP-SAW-STONECUTTING・TP-BASIN-CRAFTING・TP-RECIPE-MANUAL-ONLY）。
 * kind はその機械の Create の種類（ソーは cutting、ベイスンの上のプレスは compacting、ミキサーは mixing）。ほかの種類はそのまま
 */
export function machineRecipes(book: RecipeBook | null, kind: CreateRecipeKind, settings: RecipeSettings = DEFAULT_RECIPE_SETTINGS): ProcessingRecipe[] {
  const own = recipesOfKind(book, kind)
  const crafting = (): ProcessingRecipe[] =>
    [...recipesOfKind(book, 'crafting_shaped'), ...recipesOfKind(book, 'crafting_shapeless')].filter((r) => !isManualOnly(r))
  switch (kind) {
    case 'cutting': {
      const stone = settings.allowStonecuttingOnSaw ? recipesOfKind(book, 'stonecutting') : []
      return [...own, ...stone].filter((r) => !isManualOnly(r))
    }
    case 'compacting':
      return [...own, ...crafting().filter((r) => canCompress(r, settings))]
    case 'mixing': {
      if (!settings.allowShapelessInMixer) return own
      const shapeless = crafting().filter((r) => r.type === recipeTypeId('crafting_shapeless') && craftingCells(r).length > 1 && !canCompress(r, settings))
      return [...own, ...shapeless]
    }
    default:
      return own
  }
}
