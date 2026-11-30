// NeoForge の物の data map を当てはめる（docs/create-throughput.md の TP-FILTER-ATTRIBUTE「物のデータ」。#333）。
// NeoForge の DataMapLoader と同じく、ファイルの順に replace → values（書いた順）→ remove を当てはめ、物が data map に入るかを決める。

import type { DataMapFile } from '../../io/modpack/itemData'

/** タグに物が入るか。分からなければ null */
export type InTag = (tag: string, id: string) => boolean | null

/** key（物の ID か `#タグ`）が物に当たるか。分からなければ null */
function hits(key: string, id: string, inTag: InTag): boolean | null {
  return key.startsWith('#') ? inTag(key.slice(1), id) : key === id
}

/** 前の値と、当たるか分からない書き換えの結果。同じなら決まる */
const either = (before: boolean | null, after: boolean): boolean | null => (before === after ? before : null)

/**
 * 物が data map で「入っている」（値が accept に合う）か。base は最初のファイル（NeoForge 自身の分）の結果。
 * 当たるか分からない値・消す項目、条件付きのファイルや値が物に関わるときは、結果が変わりうるなら null
 */
export function dataMapHas(
  files: readonly DataMapFile[],
  base: boolean | null,
  id: string,
  inTag: InTag,
  accept: (value: number) => boolean,
): boolean | null {
  let state = base
  for (const file of files) {
    if (file.replace) state = file.conditional ? either(state, false) : false
    for (const e of file.values) {
      const hit = hits(e.key, id, inTag)
      if (hit === false) continue
      const next = e.value === null ? null : accept(e.value)
      if (hit === true && !file.conditional && next !== null) state = next
      else state = next === null ? null : either(state, next)
    }
    for (const r of file.remove) {
      const hit = hits(r.key, id, inTag)
      if (hit === false) continue
      state = hit === true && !file.conditional && !r.conditional ? false : either(state, false)
    }
  }
  return state
}
