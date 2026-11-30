// データパックの仮定（docs/create-throughput.md の TP-RECIPE-DATAPACKS。#334）。どの Mod の計算でも使う

import type { DataPackSummary } from '../io/modpack/recipes'

/** 仮定に載せる、パックの数 */
const LISTED = 8

function listed(items: readonly string[]): string {
  const shown = items.slice(0, LISTED).join('、')
  return items.length > LISTED ? `${shown}、ほか ${items.length - LISTED} 件` : shown
}

/** 読んだデータパック・読まなかったものを、仮定の文にする */
export function dataPackAssumptions(summary: DataPackSummary): string[] {
  const messages: string[] = []
  if (summary.world === null && summary.worlds > 0) {
    messages.push('データパックを読むワールドを選んでいないので、ワールドのデータパックのレシピ・タグは入っていない')
  } else if (summary.world !== null) {
    messages.push(`ワールド「${summary.world}」のデータパックを読んだ`)
  }
  if (summary.packs.length > 0) messages.push(`データパックのレシピ・タグを使った（下から順に）：${listed(summary.packs)}`)
  if (summary.skipped.length > 0) messages.push(`読まなかったデータパック：${listed(summary.skipped)}`)
  return messages
}
