// KubeJS のスクリプトで、処理時間を文字で書いたもの（`'10s'`・`'2s 5t'`）を tick にする（docs/create-throughput.md の TP-KJS-TIME。#342）。
// KubeJS 6（1902.6.2・2001.6.5 の `UtilsJS.getTemporalAmount`・`getTickDuration`）と 2101（`TimeJS.readTemporalAmount`・`TickDuration.wrap`）で読み方が違う。

/** 時間の文字の読み方。`kubejs6` は KubeJS 6、`2101` は KubeJS 2101 */
export type ScriptTimeRules = 'kubejs6' | '2101'

/** 単位1つの長さ（ミリ秒）。月は1年の 1/12 */
const UNIT_MILLIS: Readonly<Record<string, number>> = {
  ns: 1e-6,
  ms: 1,
  s: 1000,
  m: 60_000,
  h: 3_600_000,
  d: 86_400_000,
  w: 604_800_000,
  M: 2_629_746_000,
  y: 31_556_952_000,
}

/** 1 tick のミリ秒 */
const TICK_MILLIS = 50

/**
 * KubeJS 6 の時間の文字を tick にする。文字の中から「数と単位」を探して足し、ほかの文字は飛ばす。1つもなければ 0。
 * `ms` は、`m`（分）が先に合うので分として読む（ゲームと同じ）
 */
function kubejs6Ticks(text: string): number {
  const parts = [...text.matchAll(/(\d+)\s*(ns|[yMdwhmst])/g)].map(([, n, unit]) => ({ n: Number(n), unit: unit! }))
  const total = (list: typeof parts, each: (p: (typeof parts)[number]) => number) => list.reduce((sum, p) => sum + each(p), 0)
  const ticks = parts.filter((p) => p.unit === 't')
  // ナノ秒は、まとめてからミリ秒に切り捨てる。tick も書いてあれば数えない
  const nanos = ticks.length > 0 ? 0 : total(parts.filter((p) => p.unit === 'ns'), (p) => p.n)
  const millis = total(parts.filter((p) => p.unit !== 't' && p.unit !== 'ns'), (p) => p.n * UNIT_MILLIS[p.unit]!)
  return total(ticks, (p) => p.n) + Math.floor((millis + Math.floor(nanos / 1e6)) / TICK_MILLIS)
}

/** KubeJS 2101 で読めない時間の文字のエラー（`Failed to parse temporal amount`） */
function timeError(text: string): Error {
  return new Error(`処理時間「${text}」を読めません。Minecraft 1.21 の KubeJS では、数と単位（t・s・m など）を並べて書きます（例：'10s'、'2s 5t'）`)
}

/**
 * KubeJS 2101 の時間の文字を tick にする。前から `<数><単位>` を読む（数は 0-9・`.`・`-` の並び、間の空白は飛ばす）。
 * 単位は `ms`・`ns`（2文字を先に見る）と `y`・`M`・`d`・`w`・`h`・`m`・`s`・`t`。読めなければ投げる
 */
function ticks2101(text: string): number {
  const part = /\s*([0-9.-]+)\s*(ms|ns|[yMdwhmst])\s*/y
  let ticks: number | null = null
  let nanos = 0
  do {
    const [, digits, unit] = part.exec(text) ?? []
    const amount = Number(digits)
    if (unit === undefined || Number.isNaN(amount)) throw timeError(text)
    if (unit === 't') ticks = (ticks ?? 0) + amount
    else nanos += amount * Math.round(UNIT_MILLIS[unit]! * 1e6)
  } while (part.lastIndex < text.length)
  if (ticks !== null) return Math.trunc(ticks + nanos / (TICK_MILLIS * 1e6))
  return Math.floor(Math.floor(Math.trunc(nanos) / 1e6) / TICK_MILLIS)
}

/**
 * スクリプトが処理時間に書いた値を tick にする（TP-KJS-TIME）。数は小数を切り捨てる。文字は rules の版の読み方で読む
 * （rules が null なら文字は読まない）。読めない値・負の数は null。KubeJS 2101 で読めない文字は投げる
 */
export function scriptTicks(value: unknown, rules: ScriptTimeRules | null): number | null {
  if (typeof value === 'number') return Number.isFinite(value) && value >= 0 ? Math.floor(value) : null
  if (typeof value !== 'string' || rules === null) return null
  const ticks = rules === 'kubejs6' ? kubejs6Ticks(value) : ticks2101(value)
  return Number.isFinite(ticks) && ticks >= 0 ? ticks : null
}
