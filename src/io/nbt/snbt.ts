// SNBT（NBT を文字で書いたもの。`{Damage:5,display:{Name:'"a"'}}`）の読み書き。
// レシピの JSON に書いた物の NBT（Create の `nbt`、1.21 の `components`）を読むのに使う（docs/create-throughput.md の TP-FILTER-ATTRIBUTE。#328）。
// 読み方は Minecraft の TagParser（1.18.2）に合わせる。数の接尾辞のない小数は double、整数は int、範囲を超える数と数でない文字は文字列。

import type { NbtCompound, NbtList, NbtTag, NbtTagType } from '../../domain/nbt'
import { nbt } from '../../domain/nbt'

/** 引用符なしで書ける文字（TagParser.isAllowedInUnquotedString） */
const UNQUOTED = /[0-9A-Za-z_\-.+]/

// TagParser の数の形（大文字・小文字を区別しない）
const DOUBLE_NO_SUFFIX = /^[-+]?(?:[0-9]+[.]|[0-9]*[.][0-9]+)(?:e[-+]?[0-9]+)?$/i
const DOUBLE = /^[-+]?(?:[0-9]+[.]?|[0-9]*[.][0-9]+)(?:e[-+]?[0-9]+)?d$/i
const FLOAT = /^[-+]?(?:[0-9]+[.]?|[0-9]*[.][0-9]+)(?:e[-+]?[0-9]+)?f$/i
const BYTE = /^[-+]?(?:0|[1-9][0-9]*)b$/i
const LONG = /^[-+]?(?:0|[1-9][0-9]*)l$/i
const SHORT = /^[-+]?(?:0|[1-9][0-9]*)s$/i
const INT = /^[-+]?(?:0|[1-9][0-9]*)$/

/** 入れ子の深さの上限（TagParser と同じ 512） */
const MAX_DEPTH = 512

class SnbtError extends Error {}

/** SNBT の Compound を読む。Compound でない・読めなければ null */
export function parseSnbtCompound(text: string): NbtCompound | null {
  try {
    const p = new Parser(text)
    const tag = p.value(0)
    p.end()
    return tag.type === 'compound' ? tag : null
  } catch (e) {
    if (e instanceof SnbtError) return null
    /* v8 ignore next -- 読み方の誤り（SnbtError）のほかは投げない */
    throw e
  }
}

/**
 * NBT の値を SNBT にする。Compound の項目は名前順に並べるので、同じ値なら同じ文字になる（物の見分けの鍵に使う）
 */
export function formatSnbt(tag: NbtTag): string {
  switch (tag.type) {
    case 'byte':
      return `${tag.value}b`
    case 'short':
      return `${tag.value}s`
    case 'int':
      return `${tag.value}`
    case 'long':
      return `${tag.value}L`
    case 'float':
      return `${tag.value}f`
    case 'double':
      return `${tag.value}d`
    case 'string':
      return JSON.stringify(tag.value)
    case 'byteArray':
      return `[B;${[...tag.value].map((v) => `${v}B`).join(',')}]`
    case 'intArray':
      return `[I;${[...tag.value].join(',')}]`
    case 'longArray':
      return `[L;${[...tag.value].map((v) => `${v}L`).join(',')}]`
    case 'list':
      return `[${tag.value.map(formatSnbt).join(',')}]`
    case 'compound':
      return `{${[...tag.value.entries()]
        .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
        .map(([k, v]) => `${JSON.stringify(k)}:${formatSnbt(v)}`)
        .join(',')}}`
  }
}

class Parser {
  private i = 0
  constructor(private readonly s: string) {}

  end(): void {
    this.skip()
    if (this.i < this.s.length) throw new SnbtError()
  }

  value(depth: number): NbtTag {
    if (depth > MAX_DEPTH) throw new SnbtError()
    this.skip()
    const c = this.peek()
    if (c === '{') return this.compound(depth)
    if (c === '[') return this.listOrArray(depth)
    if (c === '"' || c === "'") return nbt.string(this.quoted())
    return typed(this.unquoted())
  }

  private compound(depth: number): NbtCompound {
    this.expect('{')
    const out = nbt.compound()
    this.skip()
    if (this.peek() === '}') {
      this.i++
      return out
    }
    for (;;) {
      this.skip()
      const c = this.peek()
      const key = c === '"' || c === "'" ? this.quoted() : this.unquoted()
      if (key === '') throw new SnbtError()
      this.skip()
      this.expect(':')
      out.value.set(key, this.value(depth + 1))
      if (!this.next(',', '}')) return out
    }
  }

  private listOrArray(depth: number): NbtTag {
    this.expect('[')
    const head = this.s.slice(this.i, this.i + 2)
    if (/^[BIL];$/.test(head)) {
      this.i += 2
      return this.array(head[0]!)
    }
    const values: NbtTag[] = []
    this.skip()
    if (this.peek() === ']') {
      this.i++
      return nbt.list('end')
    }
    for (;;) {
      values.push(this.value(depth + 1))
      if (!this.next(',', ']')) break
    }
    const type: NbtTagType = values[0]!.type
    if (values.some((v) => v.type !== type)) throw new SnbtError()
    const list: NbtList = nbt.list(type, values)
    return list
  }

  /** [B;…]・[I;…]・[L;…]。要素の型が違えば読めない */
  private array(kind: string): NbtTag {
    const values: NbtTag[] = []
    this.skip()
    if (this.peek() === ']') this.i++
    else {
      for (;;) {
        this.skip()
        values.push(typed(this.unquoted()))
        if (!this.next(',', ']')) break
      }
    }
    const want = kind === 'B' ? 'byte' : kind === 'I' ? 'int' : 'long'
    if (values.some((v) => v.type !== want)) throw new SnbtError()
    if (kind === 'L') return nbt.longArray(values.map((v) => v.value as bigint))
    const nums = values.map((v) => v.value as number)
    return kind === 'B' ? nbt.byteArray(nums) : nbt.intArray(nums)
  }

  /** 区切り（sep）なら true、閉じ（close）なら false を返して進む。どちらでもなければ読めない */
  private next(sep: string, close: string): boolean {
    this.skip()
    const c = this.peek()
    this.i++
    if (c === sep) return true
    if (c === close) return false
    throw new SnbtError()
  }

  private quoted(): string {
    const q = this.s[this.i++]
    let out = ''
    while (this.i < this.s.length) {
      const c = this.s[this.i++]!
      if (c === q) return out
      if (c === '\\') {
        const e = this.s[this.i++]
        if (e !== '\\' && e !== q) throw new SnbtError()
        out += e
        continue
      }
      out += c
    }
    throw new SnbtError()
  }

  private unquoted(): string {
    const start = this.i
    while (this.i < this.s.length && UNQUOTED.test(this.s[this.i]!)) this.i++
    if (this.i === start) throw new SnbtError()
    return this.s.slice(start, this.i)
  }

  private expect(c: string): void {
    this.skip()
    if (this.peek() !== c) throw new SnbtError()
    this.i++
  }

  private peek(): string | undefined {
    return this.s[this.i]
  }

  private skip(): void {
    while (this.i < this.s.length && /\s/.test(this.s[this.i]!)) this.i++
  }
}

/** 引用符なしの値（TagParser.type）。数の形に合っても範囲を超えれば文字列 */
function typed(v: string): NbtTag {
  const int = (min: number, max: number): number | null => {
    const n = Number(v.replace(/[bsl]$/i, ''))
    return n >= min && n <= max ? n : null
  }
  if (FLOAT.test(v)) return nbt.float(Number(v.slice(0, -1)))
  if (BYTE.test(v)) {
    const n = int(-128, 127)
    if (n !== null) return nbt.byte(n)
  } else if (LONG.test(v)) {
    const n = BigInt(v.slice(0, -1))
    if (n >= -(2n ** 63n) && n < 2n ** 63n) return nbt.long(n)
  } else if (SHORT.test(v)) {
    const n = int(-32768, 32767)
    if (n !== null) return nbt.short(n)
  } else if (INT.test(v)) {
    const n = int(-(2 ** 31), 2 ** 31 - 1)
    if (n !== null) return nbt.int(n)
  } else if (DOUBLE.test(v)) return nbt.double(Number(v.slice(0, -1)))
  else if (DOUBLE_NO_SUFFIX.test(v)) return nbt.double(Number(v))
  if (v.toLowerCase() === 'true') return nbt.byte(1)
  if (v.toLowerCase() === 'false') return nbt.byte(0)
  return nbt.string(v)
}
