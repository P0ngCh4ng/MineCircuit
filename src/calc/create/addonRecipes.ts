// アドオンの機械が使うレシピの決め方（#364。docs/create-addons.md「レシピ」）

import type { ProcessingRecipe, RecipeBook } from '../../io/modpack/recipes'
import { resolved } from '../provenance'
import { gameRecipeOrder, orderChoiceText } from '../recipeOrder'
import type { CreateAddonItemMachine } from './createAddons'
import { recipeAccepts, type RecipeChoice } from './createThroughput'

/** 種類 type のレシピで、アイテムが材料に合うもの */
export function addonRecipes(book: RecipeBook | null, type: string, item: string): ProcessingRecipe[] {
  return (book?.recipes ?? []).filter((r) => r.type === type && recipeAccepts(r, item, book))
}

/** 機械 machine が item に使うレシピ。usable に合うものから、ゲームがレシピを探す順（TP-RECIPE-ORDER）で最初のもの */
export function chooseAddonRecipe(
  machine: Pick<CreateAddonItemMachine, 'name' | 'recipeType'>,
  item: string,
  book: RecipeBook | null,
  usable: (recipe: ProcessingRecipe) => boolean,
): RecipeChoice {
  const order = gameRecipeOrder(book, addonRecipes(book, machine.recipeType, item).filter(usable))
  const recipe = order.recipes[0]
  if (!recipe) {
    const assumption = `${machine.name}のレシピが分からない`
    return { duration: resolved(0, 'assumed'), text: '分からない', assumption, recipe: null, item: null }
  }
  return {
    duration: resolved(recipe.duration, 'modpack', recipe.id),
    text: `${recipe.id}（${item}）`,
    assumption: order.recipes.length > 1 ? `${machine.name}の材料 ${item} に合うレシピが ${order.recipes.length} つあるので、${orderChoiceText(order)}` : null,
    recipe,
    item,
    varies: order.varies,
  }
}

/**
 * lump 個の山を 1 回処理するとき、材料 1 個あたりのレシピの回数（AA-FAN-COUNT）。山の個数が合わなければ 0。
 * 山の個数が分からなければ、レシピに書いてある個数の山とする
 */
export function batchTimes(recipe: ProcessingRecipe, lump: number | undefined): number {
  if (!recipe.batch) return 1
  const { count, mode } = recipe.batch
  const n = lump ?? count
  if (mode === 'any') return 1 / n
  return (mode === 'exact' ? Number(n === count) : Math.floor(n / count)) / n
}
