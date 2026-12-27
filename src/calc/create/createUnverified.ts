// 画面に数を出す Create の規則のうち、ゲームの値とまだ比べていないもの（docs/verification.md「規則の影響と、比べた数」）。
// ゲームと比べて合った規則は、ここから消す。tests/verification/ruleEffects.test.ts が、規則の一覧（段階 C・D）と合うかを調べる。

import type { CalcSummaryItem } from '../calcPlugin'
import { markUnverified } from '../unverified'

/** 輸送量・処理時間・1回の量の規則 */
const NUMBERS: readonly string[] = [
  'TP-BELT-RATE',
  'TP-ARM-RATE',
  'TP-FUNNEL-RATE',
  'TP-CHUTE-RATE',
  'TP-PRESS-TIME',
  'TP-MIXER-TIME',
  'TP-MILLSTONE-TIME',
  'TP-CRUSHING-TIME',
  'TP-SAW-TIME',
  'TP-SAW-PASS',
  'TP-DEPLOYER-TIME',
  'TP-RECIPE-TIME-FIELD',
  'TP-KJS-PROCESSING-TIME',
  'TP-KJS-TIME',
  'TP-SAW-BULK',
  'TP-BASIN-COUNT',
  'TP-SPOUT-RATE',
  'TP-ITEM-DRAIN-AMOUNT',
  'TP-BASIN-FLUID-RATE',
]

/** 物の動きの表示（位置と時間）の規則 */
const MOTIONS: readonly string[] = [
  'TP-MOTION-THROWN',
  'TP-MOTION-FUNNEL-INSERT',
  'TP-MOTION-FUNNEL-EXTRACT',
  'TP-MOTION-BELT-FUNNEL',
  'TP-MOTION-CHUTE',
  'TP-MOTION-DEPLOYER-HAND',
  'TP-MOTION-ARM',
  'TP-MOTION-DEPOT',
  'TP-MOTION-BELT-MACHINE',
  'TP-MOTION-MILLSTONE',
  'TP-MOTION-CRUSHING',
  'TP-MOTION-SAW',
  'TP-MOTION-BASIN',
  'TP-MOTION-CRAFTER',
]

export const CREATE_UNVERIFIED: ReadonlySet<string> = new Set([...NUMBERS, ...MOTIONS])

/** 物の動きの表示に、未確認の規則があるか */
export const MOTION_UNVERIFIED: boolean = MOTIONS.length > 0

/** 値を出すのに使った規則のどれかが未確認なら、印を付ける */
export function createNumber(item: CalcSummaryItem, rules: readonly string[]): CalcSummaryItem {
  return markUnverified(item, rules, CREATE_UNVERIFIED)
}

/**
 * 物の通り道の個数（「届く物」「生産ライン」など）に印を付ける。
 * 個数は途中のどの機械・運ぶブロックの数でも変わるので、1つでも未確認の規則があれば付ける
 */
export function pathNumber(item: CalcSummaryItem): CalcSummaryItem {
  return createNumber(item, NUMBERS)
}
