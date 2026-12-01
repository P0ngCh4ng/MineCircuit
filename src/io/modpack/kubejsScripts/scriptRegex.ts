// レシピの条件の正規表現（docs/create-throughput.md の TP-KJS-FILTERS「正規表現」。#344）。
// `/本体/旗` の文字を版ごとの KubeJS と同じに読み、本体の Java の正規表現を、同じ意味の JavaScript の正規表現に直す。
// 直せない書き方なら null を返す（呼ぶ側は何も消さずに数える）。

/** 正規表現の文字の読み方。1802・KubeJS 6 は `UtilsJS` の形、2101 は `RegExpKJS.read` */
export type RegexRules = '1802' | 'kubejs6' | '2101'

/** 読んだ正規表現の本体（Java の書き方）と旗の文字 */
export interface KubeRegexText {
  readonly body: string
  readonly flags: string
}

/** 2101 の旗の文字（`RegExpKJS.isValidFlag`） */
const FLAGS_2101 = 'dixmsuU'
/** 1802・KubeJS 6 が読む旗（ほかの小文字は飛ばす） */
const FLAGS_OLD = 'dixmsu'

/**
 * `/本体/旗` の文字を読む。正規表現の形でなければ null（ID として読む）。
 * - 1802・KubeJS 6：文字の全体が `/(.*)/([a-z]*)` の形（3文字以上）。本体は最後の `/` まで
 * - 2101：`/` で始まる3文字以上。本体は次の `\` の付かない `/` まで（`\/` は `/`）。続く旗の文字を、旗でない文字の前まで読む
 */
export function parseKubeRegex(text: string, rules: RegexRules): KubeRegexText | null {
  if (text.length < 3 || text[0] !== '/') return null
  if (rules !== '2101') {
    const m = /^\/(.*)\/([a-z]*)$/.exec(text)
    return m ? { body: m[1], flags: [...m[2]].filter((f) => FLAGS_OLD.includes(f)).join('') } : null
  }
  let body = ''
  let i = 1
  while (i < text.length) {
    const c = text[i++]
    if (c === '\\' && text[i] === '/') {
      body += '/'
      i++
    } else if (c === '/') break
    else body += c
  }
  let flags = ''
  while (i < text.length && FLAGS_2101.includes(text[i])) flags += text[i++]
  return { body, flags }
}

/**
 * スクリプトの正規表現を、Rhino の `toString` と同じ文字にする（`/本体/` に旗 `g`・`i`・`m`、2101 は `y` も。この順。
 * 本体が空なら `(?:)`。`NativeRegExp.toString`）
 */
export function rhinoRegexString(re: RegExp, rules: RegexRules): string {
  const order = rules === '2101' ? 'gimy' : 'gim'
  return `/${re.source === '' ? '(?:)' : re.source}/${[...order].filter((f) => re.flags.includes(f)).join('')}`
}

/** JavaScript の正規表現で特別な意味を持つ文字を、そのまま探す形にする */
function escapeChar(c: string): string {
  return /[\\^$.*+?()[\]{}|/-]/.test(c) ? `\\${c}` : c
}

/** Java の `x` の旗で飛ばす空白（`[ \t\n\x0B\f\r]`） */
const JAVA_SPACE = /[ \t\n\v\f\r]/

/** Java だけの書き方で、直さない `\` の文字（`\p{…}`・`\h`・`\R`・`\G` など） */
const UNSUPPORTED_ESCAPES = 'GhHRXNpPeavVE0'
/** JavaScript でも同じ意味の `\` の文字 */
const SAME_ESCAPES = 'dDsSwWtnrfbB'

/** 頭の旗のまとまり（`(?i)`・`(?is-m)`）を読む。旗を変えたあとの位置。旗のまとまりでなければ null */
function leadingFlags(body: string, at: number, flags: Set<string>): number | null {
  const m = /^\(\?([a-zA-Z]*)(?:-([a-zA-Z]*))?\)/.exec(body.slice(at))
  if (!m || (m[1] === '' && m[2] === undefined)) return null
  const on = m[1]
  const off = m[2] ?? ''
  if (![...on, ...off].every((f) => 'idmsuxU'.includes(f))) return null
  for (const f of on) flags.add(f)
  for (const f of off) flags.delete(f)
  return at + m[0].length
}

/** 開いたまとまり（出力での始まりの位置と、原子のまとまりか） */
interface OpenGroup {
  readonly start: number
  readonly atomic: boolean
}

/**
 * Java の正規表現（本体と旗の文字）を、同じ意味の JavaScript の正規表現にする。直せない書き方なら null。
 * 直すもの：頭の旗のまとまり、`\Q…\E`、`\A`・`\z`・`\Z`、強欲な数の指定と原子のまとまり（先読みと名前付きの後方参照）、`x` の旗
 */
export function javaRegexToJs(body: string, flagText: string): RegExp | null {
  const flags = new Set(flagText)
  let i = 0
  for (let next = leadingFlags(body, i, flags); next !== null; next = leadingFlags(body, i, flags)) i = next
  const comments = flags.has('x')
  let out = ''
  /** 最後の原子の、出力での始まり（数の指定がかかる所）。なければ null */
  let atom: number | null = null
  const groups: OpenGroup[] = []
  let atomics = 0
  let backrefs = false
  /** 原子のまとまりにする（`(?:(?=(?<p>X))\k<p>)`） */
  const makeAtomic = (start: number): void => {
    const name = `__p${atomics++}`
    out = `${out.slice(0, start)}(?:(?=(?<${name}>${out.slice(start)}))\\k<${name}>)`
  }
  /** `\` に続く文字（文字の組の外）。直せなければ false */
  const escape = (c: string | undefined): boolean => {
    if (c === undefined) return false
    if (c === 'A') out += '(?<![\\s\\S])'
    else if (c === 'z') out += '(?![\\s\\S])'
    else if (c === 'Z') out += '(?=(?:\\r\\n|[\\n\\r\\u0085\\u2028\\u2029])?(?![\\s\\S]))'
    else if (UNSUPPORTED_ESCAPES.includes(c)) return false
    else if (SAME_ESCAPES.includes(c)) out += `\\${c}`
    else if (/[1-9]/.test(c)) {
      backrefs = true
      out += `\\${c}`
    } else if (c === 'x') {
      const hex = /^[0-9a-fA-F]{2}/.exec(body.slice(i))
      if (!hex) return false
      out += `\\x${hex[0]}`
      i += 2
    } else if (c === 'u') {
      const hex = /^[0-9a-fA-F]{4}/.exec(body.slice(i))
      if (!hex) return false
      out += `\\u${hex[0]}`
      i += 4
    } else if (c === 'c') {
      const ctl = body[i]
      if (ctl === undefined || !/[A-Za-z]/.test(ctl)) return false
      out += `\\c${ctl}`
      i++
    } else if (c === 'k') {
      const name = /^<([a-zA-Z][a-zA-Z0-9]*)>/.exec(body.slice(i))
      if (!name) return false
      out += `\\k${name[0]}`
      i += name[0].length
    } else if (/[a-zA-Z0-9]/.test(c)) return false
    else out += escapeChar(c)
    return true
  }
  /** `\Q…\E` の中身を、そのまま探す文字にする。each は1文字ごとに呼ぶ */
  const quoted = (each: (c: string) => void): void => {
    const end = body.indexOf('\\E', i)
    const text = body.slice(i, end < 0 ? body.length : end)
    for (const c of text) each(c)
    i = end < 0 ? body.length : end + 2
  }
  /** 文字の組 `[…]`。直せなければ false */
  const charClass = (): boolean => {
    let cls = '['
    if (body[i] === '^') {
      cls += '^'
      i++
    }
    if (body[i] === ']') return false
    for (;;) {
      const c = body[i++]
      if (c === undefined || c === '[') return false
      if (c === ']') break
      if (c === '&' && body[i] === '&') return false
      if (comments && JAVA_SPACE.test(c)) continue
      if (comments && c === '#') {
        while (i < body.length && body[i] !== '\n') i++
        continue
      }
      if (c !== '\\') {
        cls += c === '/' ? '\\/' : c
        continue
      }
      const e = body[i++]
      if (e === undefined) return false
      if (e === 'Q') quoted((q) => (cls += escapeChar(q)))
      else if ('dDsSwWtnrf'.includes(e)) cls += `\\${e}`
      else if (e === 'x' && /^[0-9a-fA-F]{2}/.test(body.slice(i))) {
        cls += `\\x${body.slice(i, i + 2)}`
        i += 2
      } else if (e === 'u' && /^[0-9a-fA-F]{4}/.test(body.slice(i))) {
        cls += `\\u${body.slice(i, i + 4)}`
        i += 4
      } else if (/[a-zA-Z0-9]/.test(e)) return false
      else cls += escapeChar(e)
    }
    out += `${cls}]`
    return true
  }

  while (i < body.length) {
    const c = body[i++]
    if (comments && JAVA_SPACE.test(c)) continue
    if (comments && c === '#') {
      while (i < body.length && body[i] !== '\n') i++
      continue
    }
    if ('*+?{'.includes(c)) {
      // 数の指定
      let quant = c
      if (c === '{') {
        const m = /^\d+(?:,\d*)?\}/.exec(body.slice(i))
        if (!m) return null
        quant += m[0]
        i += m[0].length
      }
      if (atom === null) return null
      out += quant
      if (body[i] === '?') {
        out += '?'
        i++
      } else if (body[i] === '+') {
        i++
        makeAtomic(atom)
      }
      // 数の指定を続けて書けない（Java では `a**` はエラー）
      atom = null
      continue
    }
    const start = out.length
    if (c === '\\') {
      if (body[i] === 'Q') {
        i++
        quoted((q) => {
          atom = out.length
          out += escapeChar(q)
        })
        continue
      }
      if (!escape(body[i++])) return null
      atom = start
      continue
    }
    if (c === '[') {
      if (!charClass()) return null
      atom = start
      continue
    }
    if (c === '(') {
      const rest = body.slice(i)
      let atomic = false
      if (rest.startsWith('?')) {
        const m = /^\?(?::|=|!|<=|<!|<[a-zA-Z][a-zA-Z0-9]*>|>)/.exec(rest)
        if (!m) return null
        atomic = m[0] === '?>'
        out += atomic ? '(?:' : `(${m[0]}`
        i += m[0].length
      } else out += '('
      groups.push({ start, atomic })
      atom = null
      continue
    }
    if (c === ')') {
      const g = groups.pop()
      if (!g) return null
      out += ')'
      if (g.atomic) makeAtomic(g.start)
      atom = g.start
      continue
    }
    if (c === '|' || c === '^' || c === '$') {
      out += c
      atom = c === '|' ? null : start
      continue
    }
    out += c === '/' ? '\\/' : c === ']' || c === '}' ? `\\${c}` : c
    atom = start
  }
  if (groups.length > 0 || (atomics > 0 && backrefs)) return null
  try {
    return new RegExp(out, [...'ims'].filter((f) => flags.has(f)).join(''))
  } catch {
    return null
  }
}

/** `/本体/旗` の文字か正規表現を、ID を調べる JavaScript の正規表現にする。正規表現の形でなければ undefined、直せなければ null */
export function kubeRegexOf(value: string | RegExp, rules: RegexRules): RegExp | null | undefined {
  const text = typeof value === 'string' ? value : rhinoRegexString(value, rules)
  const parsed = parseKubeRegex(text, rules)
  if (!parsed) return undefined
  return javaRegexToJs(parsed.body, parsed.flags)
}
