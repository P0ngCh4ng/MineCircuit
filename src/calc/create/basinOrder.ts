// ベイスンが使うレシピの順（docs/create-throughput.md の TP-BASIN-ORDER・TP-RECIPE-VARIES。#376）。
// ゲームは、合うレシピを材料の数の多い順に並べて、最初のものを使う（`BasinOperatingBlockEntity.getMatchingRecipes`）。同じ数のものは、並べる前の順のまま残る。
// - 1.18.2：並べる前の順は `RecipeManager.getRecipes()` の HashSet の順。レシピは hashCode を持たないので、サーバーの起動（と /reload）ごとに変わる
// - 1.21.1（Create 6.0）：レシピの表の順に木（`RecipeTrie`）へ入れたものを、材料の番号でたどる順。材料の組が同じレシピどうしは表の順のまま。
//   組が違うと、材料の番号の付け方が起動ごとに変わる（物の hashCode の順に付ける）ので、順も変わりうる

import type { CraftingIngredient, FluidIngredient, ProcessingRecipe, RecipeBook } from '../../io/modpack/recipes'
import { gameRecipeOrder, recipeTableVersion, unknownOrder, type RecipeOrder } from '../recipeOrder'
import { byIngredientCount, craftingCells, ingredientCount, ingredientsSupplied } from './machineRecipes'

/** 材料1つを、当てはまる物・液体の ID の集まりにした文字（タグは中身にする。中身の分からないタグはそのまま） */
function variants(ids: readonly string[], tags: readonly string[], members: Readonly<Record<string, readonly string[]>> | undefined): string {
  return [...new Set([...ids, ...tags.flatMap((t) => members?.[t] ?? [`#${t}`])])].sort().join(',')
}

/** レシピの材料の組（`AbstractRecipe.ingredients`）。同じ材料は1つに数える。これが同じレシピは、木の同じ場所に入る */
function ingredientSet(recipe: ProcessingRecipe, book: RecipeBook): string {
  const items: readonly (CraftingIngredient | null)[] = recipe.grid ? craftingCells(recipe) : (recipe.ingredients ?? [recipe])
  const fluids: readonly FluidIngredient[] = recipe.fluidIngredients ?? []
  const keys = [
    ...items.map((i) => (i === null ? '' : variants(i.items, i.tags, book.itemTags))),
    ...fluids.map((f) => `液体 ${variants(f.fluids, f.fluidTags, book.fluidTags)}`),
  ]
  return [...new Set(keys)].sort().join(' | ')
}

const HASH_SET_ORDER = 'ベイスンは、サーバーを起動するたびに変わる順で探す'
const TRIE_ORDER = 'ベイスンは、材料の組が違うレシピを、サーバーを起動するたびに変わりうる順で探す'

/**
 * ベイスンに合うレシピ matches を、ゲームが使う順に並べる。材料の数が同じものの順が分からなければ、その中は ID の名前順。
 * items は届いた物。varies（TP-RECIPE-VARIES）は、items だけで物の材料が全部そろうレシピどうしのときだけ入れる
 * （そろわないレシピは、ほかの材料で決まる）
 */
export function basinOrder(book: RecipeBook | null, matches: readonly ProcessingRecipe[], items: readonly string[]): RecipeOrder {
  const recipes = [...matches].sort(byIngredientCount)
  const ties = recipes.filter((r) => ingredientCount(r) === ingredientCount(recipes[0]!))
  const version = recipeTableVersion(book?.order?.minecraft)
  if (!book || version === null || ties.length <= 1) return { ...unknownOrder([], null), recipes }
  const rest = recipes.slice(ties.length)
  const supplied = (list: readonly ProcessingRecipe[]) => {
    const own = list.filter((r) => ingredientsSupplied(r, items, book))
    return own.length > 1 ? own : []
  }
  if (version === '1.18') return { recipes, known: false, reason: HASH_SET_ORDER, varies: supplied(ties) }
  const sets = new Map<string, ProcessingRecipe[]>()
  for (const r of ties) {
    const set = ingredientSet(r, book)
    sets.set(set, [...(sets.get(set) ?? []), r])
  }
  const orders = [...sets.values()].map((set) => gameRecipeOrder(book, set))
  if (orders.length === 1) return { ...orders[0]!, recipes: [...orders[0]!.recipes, ...rest], varies: supplied(orders[0]!.varies) }
  // 組ごとに、最初になりうるもの
  const heads = orders.flatMap((o) => (o.known ? [o.recipes[0]!] : o.varies.length > 0 ? o.varies : o.recipes))
  return { recipes, known: false, reason: TRIE_ORDER, varies: supplied(heads) }
}
