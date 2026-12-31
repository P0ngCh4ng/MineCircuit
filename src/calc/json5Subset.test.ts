import { describe, expect, it } from 'vitest'
import { parseJson5 } from './json5Subset'

describe('parseJson5', () => {
  it('コメント・最後のカンマ・引用符のない名前・いろいろな数と文字列', () => {
    expect(parseJson5(`\uFEFF// a\n{ /* b\n */ a: [1, -2.5, +.5, 1e2,], 'b-c': "x\\n\\u0041\\q", "d": 'it"s', e: true, f: null, 3: false, }`)).toEqual({ a: [1, -2.5, 0.5, 100], 'b-c': 'x\nAq', d: 'it"s', e: true, f: null, 3: false })
  })

  it('読めなければ null', () => {
    for (const text of ['', '{', '[1 2]', '{a 1}', '{:1}', '{a:', '[x]', '1 2', '@', ':', '{a']) expect(parseJson5(text)).toBeNull()
  })
})
