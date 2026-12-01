import { describe, expect, it } from 'vitest'
import { javaRegexToJs, kubeRegexOf, parseKubeRegex, rhinoRegexString } from './scriptRegex'

/** 直した正規表現で文字を調べる。直せなければ null */
function test(body: string, text: string, flags = ''): boolean | null {
  const re = javaRegexToJs(body, flags)
  return re ? re.test(text) : null
}

describe('レシピの条件の正規表現（TP-KJS-FILTERS。#344）', () => {
  it('[TP-KJS-FILTERS] /本体/旗 の読み方：1802・KubeJS 6 は最後の / まで、2101 は次の / までと旗の文字', () => {
    expect(parseKubeRegex('/a/b/i', 'kubejs6')).toEqual({ body: 'a/b', flags: 'i' })
    expect(parseKubeRegex('/a/gix', '1802')).toEqual({ body: 'a', flags: 'ix' })
    expect(parseKubeRegex('/a/I', 'kubejs6')).toBeNull()
    expect(parseKubeRegex('//', 'kubejs6')).toBeNull()
    expect(parseKubeRegex('a/b/', 'kubejs6')).toBeNull()
    expect(parseKubeRegex('/a/b/i', '2101')).toEqual({ body: 'a', flags: '' })
    expect(parseKubeRegex('/a\\/b/iU!s', '2101')).toEqual({ body: 'a/b', flags: 'iU' })
    expect(parseKubeRegex('/a\\.b', '2101')).toEqual({ body: 'a\\.b', flags: '' })
    expect(parseKubeRegex('/a', '2101')).toBeNull()
  })

  it('[TP-KJS-FILTERS] スクリプトの正規表現は Rhino の toString の文字にする', () => {
    expect(rhinoRegexString(/a/gimsy, 'kubejs6')).toBe('/a/gim')
    expect(rhinoRegexString(/a/gimsy, '2101')).toBe('/a/gimy')
    expect(rhinoRegexString(new RegExp(''), '2101')).toBe('/(?:)/')
    expect(kubeRegexOf(/WHEAT/i, 'kubejs6')?.test('wheat')).toBe(true)
    expect(kubeRegexOf(/WHEAT/gi, '2101')?.test('wheat')).toBe(false)
    expect(kubeRegexOf('pack:x', '2101')).toBeUndefined()
    expect(kubeRegexOf('/\\p{L}/', '2101')).toBeNull()
  })

  it('[TP-KJS-FILTERS] 頭の旗のまとまり・\\Q…\\E・\\A・\\z・\\Z・x の旗を直す', () => {
    expect(test('(?i)ABC', 'xabc')).toBe(true)
    expect(test('(?i)(?-i)ABC', 'abc')).toBe(false)
    expect(test('(?is-m)a.c', 'A\nC')).toBe(true)
    expect(test('(?)a', 'a')).toBeNull()
    expect(test('(?q)a', 'a')).toBeNull()
    expect(test('a(?i)b', 'ab')).toBeNull()
    expect(test('\\Qa.b\\E+', 'a.bb')).toBe(true)
    expect(test('\\Qa.b\\E', 'axb')).toBe(false)
    expect(test('\\Qa.b', 'a.b')).toBe(true)
    expect(test('[\\Q]-\\E]', '-')).toBe(true)
    expect(test('[\\Q]-\\E]', ',')).toBe(false)
    expect(test('\\Aab', 'ab')).toBe(true)
    expect(test('\\Ab', 'ab')).toBe(false)
    expect(test('b\\z', 'ab')).toBe(true)
    expect(test('b\\z', 'ab\n')).toBe(false)
    expect(test('b\\Z', 'ab\n')).toBe(true)
    expect(test('a b # コメント\n c', 'abc', 'x')).toBe(true)
    expect(test('[a b]+', ' ', 'x')).toBe(false)
    expect(test('[a#x\n]', '#', 'x')).toBe(false)
    expect(test('a b', 'a b')).toBe(true)
  })

  it('[TP-KJS-FILTERS] 強欲な数の指定と原子のまとまりは戻らない', () => {
    expect(test('^a*+a', 'aaa')).toBe(false)
    expect(test('^a*a', 'aaa')).toBe(true)
    expect(test('^a++b', 'aab')).toBe(true)
    expect(test('^a?+a$', 'a')).toBe(false)
    expect(test('^a{1,3}+a', 'aaa')).toBe(false)
    expect(test('^(?>a|ab)c', 'abc')).toBe(false)
    expect(test('^(?:a|ab)c', 'abc')).toBe(true)
    expect(test('^(?>a)*b', 'aab')).toBe(true)
    expect(test('^[ab]*+$', 'abba')).toBe(true)
    expect(test('^a*?b', 'aab')).toBe(true)
    // 数の後方参照と一緒には直さない
    expect(test('(a)\\1*+', 'aa')).toBeNull()
    expect(test('(a)\\1', 'aa')).toBe(true)
    expect(test('(?<n>a)\\k<n>', 'aa')).toBe(true)
  })

  it('[TP-KJS-FILTERS] JavaScript と同じ書き方はそのまま、直せない書き方は null', () => {
    expect(test('\\d+\\.\\w\\s\\x41\\u0042\\cA', '12.a AB\u0001')).toBe(true)
    expect(test('(?<=a)b(?=c)(?!d)(?<!e)', 'abc')).toBe(true)
    expect(test('a/b|c]d}', 'a/b')).toBe(true)
    expect(test('[^/a-c\\d\\-\\x41\\u0042]', 'z')).toBe(true)
    expect(test('[\\]]', ']')).toBe(true)
    for (const body of [
      '\\p{L}',
      '\\h',
      '\\R',
      '\\G',
      '\\e',
      '\\x{41}',
      '\\xZ',
      '\\uZZ',
      '\\c1',
      '\\c',
      '\\k<1>',
      '\\y',
      '\\E',
      '\\',
      '[a[b]]',
      '[a&&b]',
      '[]a]',
      '[ab',
      '[\\b]',
      '[\\p{L}]',
      '[a\\',
      'a{x',
      '{2}',
      '*a',
      '(a',
      'a)',
      '(?i:a)',
      '^*',
    ]) {
      expect(test(body, 'a'), body).toBeNull()
    }
    expect(test('[\\xZ]', 'x')).toBeNull()
    expect(test('[\\uZZ]', 'u')).toBeNull()
  })
})
