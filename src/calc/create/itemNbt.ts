// 物の分かっている NBT（docs/create-throughput.md の TP-FILTER-ATTRIBUTE「物の NBT」。#328）。
// レシピに NBT が書いてあるできる物は、その NBT を物に持たせて運び、フィルターで照らす。

import { nbt, type NbtCompound } from '../../domain/nbt'
import { parseSnbtCompound } from '../../io/nbt/snbt'
import type { RecipeResult, ResultNbt } from '../../io/modpack/recipes/recipeFormat'
import type { FilterItem } from './attributeFilter'

/** 物の分かっている NBT。stack はフィルターに渡すアイテムスタック、key は同じ物かを見分ける鍵 */
export interface KnownItemNbt {
  readonly stack: NbtCompound
  readonly key: string
}

/** 読んだ NBT（SNBT と、入れる所ごと） */
const parsed = new Map<string, NbtCompound | null>()

/** レシピのできる物の NBT。書いていなければ・読めなければ null */
export function resultItemNbt(r: RecipeResult): KnownItemNbt | null {
  return r.nbt ? knownNbt(r.item, r.nbt) : null
}

/** レシピのできる物を、フィルターで照らす物にする（NBT が書いてなければ、NBT が分からない物） */
export function resultFilterItem(r: RecipeResult): FilterItem {
  const known = resultItemNbt(r)
  return known ? { id: r.item, stack: known.stack } : { id: r.item }
}

function knownNbt(item: string, n: ResultNbt): KnownItemNbt | null {
  const cacheKey = `${n.key}|${n.snbt}`
  let data = parsed.get(cacheKey)
  if (data === undefined) {
    data = parseSnbtCompound(n.snbt)
    parsed.set(cacheKey, data)
  }
  // 読み込みで読めたものだけを持つので、ここで読めないのは、保存した結果を手で書き換えたときだけ
  if (!data) return null
  return { stack: nbt.compound({ id: nbt.string(item), [n.key]: data }), key: cacheKey }
}
