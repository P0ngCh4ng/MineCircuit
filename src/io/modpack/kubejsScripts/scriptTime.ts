// KubeJS のスクリプトで、処理時間を文字で書いたもの（`'10s'`・`'2s 5t'`）を tick にする（docs/create-throughput.md の TP-KJS-TIME。#342）。
// KubeJS 6（1902.6.2・2001.6.5 の `UtilsJS.getTemporalAmount`・`getTickDuration`）と 2101（`TimeJS.readTemporalAmount`・`TickDuration.wrap`）で読み方が違う。

/** 時間の文字の読み方。`kubejs6` は KubeJS 6、`2101` は KubeJS 2101 */
export type ScriptTimeRules = 'kubejs6' | '2101'

/** KubeJS 6 の時間の文字の並び（`UtilsJS.TEMPORAL_AMOUNT_PATTERN`。前から探す。`m` を `ms` より先に試す） */
const KUBEJS6_TEMPORAL = /(\d+)\s*(y|M|d|w|h|m|s|ms|ns|t)/g

/** 1年の秒（`31556952`。月はその 1/12） */
const YEAR_SECONDS = 31556952

/** KubeJS 6 の時間の文字を tick にする。数と単位が1つもなければ 0 */
function kubejs6Ticks(text: string): number {
  let millis = 0
  let nanos = 0
  let ticks = -1
  for (const m of text.matchAll(KUBEJS6_TEMPORAL)) {
    const amount = Number(m[1])
    switch (m[2]) {
      case 't':
        ticks = Math.max(ticks, 0) + amount
        break
      case 'ns':
        nanos += amount
        break
      case 'ms':
        millis += amount
        break
      case 's':
        millis += amount * 1000
        break
      case 'm':
        millis += amount * 60000
        break
      case 'h':
        millis += amount * 60000 * 60
        break
      case 'd':
        millis += amount * 86400 * 1000
        break
      case 'w':
        millis += amount * 86400 * 7000
        break
      case 'M':
        millis += Math.trunc((amount * YEAR_SECONDS) / 12) * 1000
        break
      default:
        millis += amount * YEAR_SECONDS * 1000
    }
  }
  if (ticks >= 0) return ticks + Math.floor(millis / 50)
  return Math.floor((millis + Math.floor(nanos / 1e6)) / 50)
}

/** KubeJS 2101 の単位1つのナノ秒（`t` は tick なので別に数える） */
const NANOS_2101: Readonly<Record<string, number>> = {
  ns: 1,
  ms: 1e6,
  s: 1e9,
  m: 60 * 1e9,
  h: 3600 * 1e9,
  d: 86400 * 1e9,
  w: 604800 * 1e9,
  M: 2629746 * 1e9,
  y: YEAR_SECONDS * 1e9,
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
  let i = 0
  const skip = () => {
    while (i < text.length && /\s/.test(text[i])) i++
  }
  skip()
  if (i >= text.length) throw timeError(text)
  let nanos = 0
  let ticks = Number.NaN
  while (i < text.length) {
    const start = i
    while (i < text.length && /[0-9.-]/.test(text[i])) i++
    const amount = start === i ? Number.NaN : Number(text.slice(start, i))
    if (Number.isNaN(amount)) throw timeError(text)
    skip()
    const two = text.slice(i, i + 2)
    let unit: string
    if (two === 'ms' || two === 'ns') unit = two
    else if (i < text.length && 'yMdwhmst'.includes(text[i])) unit = text[i]
    else throw timeError(text)
    i += unit.length
    if (unit === 't') ticks = (Number.isNaN(ticks) ? 0 : ticks) + amount
    else nanos += amount * NANOS_2101[unit]
    skip()
  }
  if (!Number.isNaN(ticks)) return Math.trunc(ticks + nanos / 5e7)
  return Math.floor(Math.floor(Math.trunc(nanos) / 1e6) / 50)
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
