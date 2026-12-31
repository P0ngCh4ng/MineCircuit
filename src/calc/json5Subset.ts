// 設定ファイルの JSON5 を読む。コメント、最後のカンマ、引用符のない名前、' の文字列、+ や . で始まる数を扱う。
// 16 進数・Infinity・NaN・行をまたぐ文字列は扱わない（読めなければ null）。Mod によらない部品なので共通の calc に置く。

export type Json5Value = string | number | boolean | null | readonly Json5Value[] | { readonly [key: string]: Json5Value }

const TOKEN = /\s+|\/\/[^\n]*|\/\*[\s\S]*?\*\/|([{}[\]:,])|"((?:[^"\\\n]|\\.)*)"|'((?:[^'\\\n]|\\.)*)'|([-+]?(?:\d+\.?\d*|\.\d+)(?:[eE][-+]?\d+)?)(?![\w$])|([A-Za-z_$][\w$]*)/y
const WORDS: Readonly<Record<string, Json5Value>> = { true: true, false: false, null: null }
const ESCAPES: Readonly<Record<string, string>> = { n: '\n', t: '\t', r: '\r', b: '\b', f: '\f' }

type Token = { readonly mark: string } | { readonly word: string } | { readonly value: string | number }

const unescape = (text: string): string => text.replace(/\\(?:u([0-9a-fA-F]{4})|(.))/g, (_, hex: string | undefined, c: string) => (hex ? String.fromCharCode(parseInt(hex, 16)) : (ESCAPES[c] ?? c)))

function tokens(text: string): Token[] | null {
  const out: Token[] = []
  TOKEN.lastIndex = 0
  while (TOKEN.lastIndex < text.length) {
    const m = TOKEN.exec(text)
    if (!m) return null
    const [, mark, double, single, number, word] = m
    if (mark !== undefined) out.push({ mark })
    else if (word !== undefined) out.push({ word })
    else if (number !== undefined) out.push({ value: Number(number) })
    else if (double !== undefined || single !== undefined) out.push({ value: unescape(double ?? single!) })
  }
  return out
}

/** JSON5 の文字を値にする。読めなければ null */
export function parseJson5(text: string): Json5Value {
  const list = tokens(text.replace(/^\uFEFF/, ''))
  if (!list) return null
  let i = 0
  const is = (mark: string): boolean => {
    const t = list[i]
    return t !== undefined && 'mark' in t && t.mark === mark
  }
  const fail = (): never => {
    throw new SyntaxError('JSON5')
  }
  const items = (end: string, each: () => void): void => {
    i++
    while (!is(end)) {
      each()
      if (is(',')) i++
      else if (!is(end)) fail()
    }
    i++
  }
  const value = (): Json5Value => {
    const t = list[i] ?? fail()
    if ('value' in t) return (i++, t.value)
    if ('word' in t) return Object.hasOwn(WORDS, t.word) ? (i++, WORDS[t.word]!) : fail()
    if (t.mark === '[') {
      const array: Json5Value[] = []
      items(']', () => void array.push(value()))
      return array
    }
    if (t.mark !== '{') return fail()
    const object = new Map<string, Json5Value>()
    items('}', () => {
      const name = list[i++] ?? fail()
      const key = 'word' in name ? name.word : 'value' in name ? String(name.value) : fail()
      if (!is(':')) fail()
      i++
      object.set(key, value())
    })
    return Object.fromEntries(object)
  }
  try {
    const result = value()
    return i === list.length ? result : null
  } catch {
    return null
  }
}
