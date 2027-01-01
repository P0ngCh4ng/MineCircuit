// デプロイヤーが使うレシピ（docs/create-throughput.md の TP-DEPLOYER-RECIPE。#308）。
// ベルト・デポの上のデプロイヤーは、下の物と手の物で、紙やすりで磨く・組み立て工程の段・手で使う・物を当てるの順にレシピを探す
// （`DeployerBlockEntity.getRecipe`）。

import type { CraftingIngredient, ProcessingRecipe, RecipeBook } from '../../io/modpack/recipes'
import { CREATE_RULES, type CreateVersion } from './createVersion'
import type { SeqStep } from './sequencedAssembly'
import { recipesOfKind } from './createRecipeTypes'
import { ingredientAccepts, isManualOnly } from './machineRecipes'
import { gameRecipeOrder, orderChoiceText } from '../recipeOrder'

/** 紙やすり（`SandPaperItem`） */
export const SANDPAPERS: readonly string[] = ['create:sand_paper', 'create:red_sand_paper']

/** デプロイヤーが使うレシピの種類 */
export type DeployerRecipeKind = 'deploying' | 'item_application' | 'sandpaper_polishing'

/** デプロイヤーが使うレシピ */
export interface DeployerPick {
  readonly kind: DeployerRecipeKind
  readonly recipe: ProcessingRecipe
  /** 合うレシピが2つ以上あったときの仮定の文。なければ null */
  readonly tie: string | null
  /** どれになるかがサーバーの起動ごとに変わりうる候補（TP-RECIPE-VARIES）。変わらなければ空 */
  readonly varies: readonly ProcessingRecipe[]
  /** 組み立て工程の段のレシピなら、その段（TP-SEQ-STEP） */
  readonly step?: SeqStep
}

function accepts(ing: CraftingIngredient | undefined, item: string, book: RecipeBook): boolean {
  return ing !== undefined && ingredientAccepts(ing, item, book)
}

/** 合うレシピのうち、ゲームがレシピを探す順で最初のもの（TP-RECIPE-ORDER。分からなければ ID の名前順） */
function first(kind: DeployerRecipeKind, matches: ProcessingRecipe[], item: string, held: string, book: RecipeBook): DeployerPick | null {
  const order = gameRecipeOrder(book, matches)
  const recipe = order.recipes[0]
  if (!recipe) return null
  const tie =
    matches.length > 1 ? `デプロイヤーの下の物 ${item} と手の物 ${held} に合うレシピが ${matches.length} つあるので、${orderChoiceText(order)}` : null
  return { kind, recipe, tie, varies: order.varies }
}

/**
 * 下の物 item と手の物 held で、デプロイヤーが使うレシピ。なければ null。
 * 手が紙やすりなら、紙やすりで磨くレシピ（`create:sandpaper_polishing`）を使う。0.5.1 は、合うものがなければほかを探さない。
 * 次に組み立て工程の段（sequenced。sequencedAssembly.ts）、
 * そのほかは `create:deploying`（材料の1つ目が下の物、2つ目が手の物）、なければ `create:item_application`。
 * skipsManual なら、見つけたレシピが `_manual_only` のとき、その種類のレシピはないものとする（`CAN_BE_AUTOMATED`。同じ種類のほかのレシピは探さない。
 * 0.5.1-f までは調べない。TP-RECIPE-MANUAL-ONLY）
 */
export function deployerRecipe(
  item: string,
  held: string,
  book: RecipeBook,
  version: CreateVersion,
  sequenced: () => DeployerPick | null = () => null,
  skipsManual: boolean = CREATE_RULES[version].skipsManualOnly,
): DeployerPick | null {
  const automated = (pick: DeployerPick | null) => (pick && skipsManual && isManualOnly(pick.recipe) ? null : pick)
  if (SANDPAPERS.includes(held)) {
    const polishing = recipesOfKind(book, 'sandpaper_polishing').filter((r) => accepts(r.ingredients?.[0], item, book))
    const pick = automated(first('sandpaper_polishing', polishing, item, held, book))
    if (pick || version === '0.5.1') return pick
  }
  const seq = sequenced()
  if (seq) return seq
  for (const kind of ['deploying', 'item_application'] as const) {
    const matches = recipesOfKind(book, kind).filter(
      (r) => accepts(r.ingredients?.[0], item, book) && accepts(r.ingredients?.[1], held, book),
    )
    const pick = automated(first(kind, matches, item, held, book))
    if (pick) return pick
  }
  return null
}

