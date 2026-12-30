// 組み立て工程（`create:sequenced_assembly`。docs/create-throughput.md の TP-SEQ-*。#308）。
// ソー・プレス・スパウト・デプロイヤーは、組み立て工程の途中の物と最初の材料に、ふつうのレシピより先に工程の段のレシピを使う
// （`SequencedAssemblyRecipe.getRecipe`）。何段目まで済んだかは、物の区別（itemVariant.ts の `seq:<レシピ ID>:<段>`）で持つ。

import type { CraftingIngredient, ProcessingRecipe, RecipeBook, RecipeResult } from '../../io/modpack/recipes'
import type { CreateVersion } from './createVersion'
import { recipesOfKind, recipeTypeId } from './createRecipeTypes'
import { ingredientAccepts } from './machineRecipes'
import { parseSeqVariant, seqVariant } from './itemVariant'
import { gameRecipeOrder, orderChoiceText } from '../recipeOrder'

/** 工程の段に使えるレシピの種類（`IAssemblyRecipe` を持つもの） */
export type SeqStepKind = 'deploying' | 'pressing' | 'cutting' | 'filling'

/** 繰り返しの数（`loops`）を書いていないとき。0.5.1 は 5（コンストラクタ）、6.0 は 1（`optionalFieldOf("loops", 1)`）（TP-SEQ-READ） */
const DEFAULT_LOOPS: Readonly<Record<CreateVersion, number>> = { '0.5.1': 5, '6.0': 1 }

/** 工程の段1つ（機械が使うもの） */
export interface SeqStep {
  /** 組み立て工程のレシピ */
  readonly assembly: ProcessingRecipe
  /** 済んだ段の数（物の `SequencedAssembly.Step`。区別がなければ 0） */
  readonly step: number
  /**
   * 機械が使うレシピ。段のレシピの ID（`<組み立て工程の ID>_step_<段の番号>`）で、できる物を、段を進めた物
   * （最後の段なら組み立て工程の `results`）に置き換えたもの（`enforceNextResult`）
   */
  readonly recipe: ProcessingRecipe
  /** できる物に付ける区別。最後の段なら undefined */
  readonly variant: string | undefined
  /** 段のレシピに書いた1つ目のできる物（`getResultItem`。書いた NBT も。ソーのフィルターに使う。#330）。なければ undefined */
  readonly written: RecipeResult | undefined
  /** 合う組み立て工程が2つ以上あったときの仮定の文。なければ null */
  readonly tie: string | null
  /** どの組み立て工程になるかがサーバーの起動ごとに変わりうる候補（TP-RECIPE-VARIES）。変わらなければ空 */
  readonly varies: readonly ProcessingRecipe[]
}

/** 繰り返しの数 */
export function assemblyLoops(assembly: ProcessingRecipe, version: CreateVersion): number {
  return assembly.loops ?? DEFAULT_LOOPS[version]
}

/** 計算に使える組み立て工程（途中の物と段がそろったもの。スクリプトで `.transitionalItem(…)` を付けなかったものは使わない） */
interface Assembly {
  readonly recipe: ProcessingRecipe
  readonly transit: string
  readonly sequence: readonly ProcessingRecipe[]
}

function assemblies(book: RecipeBook): Assembly[] {
  return recipesOfKind(book, 'sequenced_assembly').flatMap((recipe) => {
    const transit = recipe.transitionalItem
    const sequence = recipe.sequence ?? []
    return transit && sequence.length > 0 ? [{ recipe, transit, sequence }] : []
  })
}

/**
 * 段の1つ目の材料。最初の段は途中の物と組み立て工程の材料のどちらか、ほかの段は途中の物だけ（`SequencedRecipe.fromJson` が置き換える）
 */
function stepFirstIngredient(a: Assembly, index: number): CraftingIngredient {
  const own = a.recipe.ingredients?.[0]
  if (index > 0 || !own) return { items: [a.transit], tags: [] }
  return { items: [a.transit, ...own.items], tags: own.tags }
}

/** 物がその組み立て工程の物か（`appliesTo`）。材料に合うか、区別がその工程の途中の物 */
function appliesTo(a: Assembly, item: string, variant: string | undefined, book: RecipeBook): boolean {
  const own = a.recipe.ingredients?.[0]
  if (own && ingredientAccepts(own, item, book)) return true
  return item === a.transit && parseSeqVariant(variant)?.recipe === a.recipe.id
}

/**
 * 物（ID と区別）に、kind の機械が使う工程の段。なければ null。matches は段のレシピが合うか（材料の並び・手の物・液体。
 * プレス・ソーは調べないので渡さない。デプロイヤー・スパウトは `matches` を調べる）。
 * 合う組み立て工程が2つ以上なら、ゲームがレシピを探す順（TP-RECIPE-ORDER）で最初のもの。分からなければ ID の名前順
 */
export function sequencedStep(
  item: string,
  variant: string | undefined,
  kind: SeqStepKind,
  book: RecipeBook | null,
  version: CreateVersion,
  matches?: (stepRecipe: ProcessingRecipe, first: CraftingIngredient) => boolean,
): SeqStep | null {
  if (!book) return null
  // 済んだ段の数は、物の SequencedAssembly.Step（どの組み立て工程のものかは見ない。getStep）
  const step = parseSeqVariant(variant)?.step ?? 0
  const type = recipeTypeId(kind)
  const found: { a: Assembly; stepRecipe: ProcessingRecipe; index: number }[] = []
  for (const a of assemblies(book)) {
    if (!appliesTo(a, item, variant, book)) continue
    const index = step % a.sequence.length
    const stepRecipe = a.sequence[index]!
    if (stepRecipe.type !== type) continue
    if (matches && !matches(stepRecipe, stepFirstIngredient(a, index))) continue
    found.push({ a, stepRecipe, index })
  }
  const order = gameRecipeOrder(
    book,
    found.map((f) => f.a.recipe),
  )
  const firstRecipe = order.recipes[0]
  if (!firstRecipe) return null
  const { a, stepRecipe, index } = found.find((f) => f.a.recipe === firstRecipe)!
  const tie =
    found.length > 1
      ? `${item} に合う組み立て工程が ${found.length} つあるので、${orderChoiceText(order, `ID の名前順で最初の ${a.recipe.id} を使った（ゲームはレシピの一覧の順に探す）`)}`
      : null
  // 段を進める（advance）。(済んだ段 + 1) ÷ 段の数（切り捨て）が繰り返しの数に届けば、できる物を重みで選ぶ
  const next = step + 1
  const done = Math.floor(next / a.sequence.length) >= assemblyLoops(a.recipe, version)
  const results: RecipeResult[] = done ? a.recipe.results : [{ item: a.transit, count: 1, chance: 1 }]
  return {
    assembly: a.recipe,
    step,
    recipe: { ...stepRecipe, id: `${a.recipe.id}_step_${index}`, results },
    variant: done ? undefined : seqVariant(a.recipe.id, next),
    written: stepRecipe.results[0],
    tie,
    varies: order.varies,
  }
}
