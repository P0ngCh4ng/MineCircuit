// ゲームの値とまだ比べていない数値の印（docs/verification.md「完了の基準」の条件 3、docs/design.md「ゲームで未確認の数値」）。
// どの規則が未確認かは Mod ごとの場所が持つ。ここは、値に印を付ける共通の処理だけを置く。

import type { CalcSummaryItem } from './calcPlugin'

/** rules のどれかが unverified にあれば、値に「ゲームで未確認」の印を付ける */
export function markUnverified(item: CalcSummaryItem, rules: Iterable<string>, unverified: ReadonlySet<string>): CalcSummaryItem {
  for (const rule of rules) if (unverified.has(rule)) return { ...item, unverified: true }
  return item
}
