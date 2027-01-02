// NBT が、求める NBT を含むか（Minecraft の、並びも見る比べ方）。

import type { NbtTag } from '../../domain/nbt'
import { nbtEquals } from './nbtEquals'

/**
 * have が want を全部含めば true。Compound は、want に書いた項目だけを比べる。
 * 並びは、want のどの値も have のどれかに含まれればよい。空の並びは、空の並びにだけ合う
 */
export function nbtContains(want: NbtTag, have: NbtTag | undefined): boolean {
  if (have === undefined) return false
  if (want.type === 'compound') return have.type === 'compound' && [...want.value].every(([key, tag]) => nbtContains(tag, have.value.get(key)))
  if (want.type !== 'list') return nbtEquals(want, have)
  if (have.type !== 'list') return false
  const values: readonly NbtTag[] = have.value
  return want.value.length === 0 ? values.length === 0 : want.value.every((w) => values.some((h) => nbtContains(w, h)))
}
