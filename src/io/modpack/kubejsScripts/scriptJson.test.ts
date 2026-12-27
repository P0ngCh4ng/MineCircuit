import { describe, expect, it } from 'vitest'
import { scriptJson, unwrapJson } from './scriptJson'

/* eslint-disable @typescript-eslint/no-explicit-any -- スクリプトから見た値を、そのまま呼ぶ */
describe('scriptJson', () => {
  const unknown: string[] = []
  const view = (data: unknown): any => scriptJson(data, (name) => void unknown.push(name))

  it('オブジェクトを読み書きする', () => {
    const o = view({ a: 1, list: [1, 2], text: 'x', yes: true, none: null })
    expect(o.has('a')).toBe(true)
    expect(o.get('zzz')).toBeNull()
    expect(o.get('a').asInt).toBe(1)
    expect(o.get('text').getAsString()).toBe('x')
    expect(o.get('text').toString()).toBe('"x"')
    expect(o.get('yes').asBoolean).toBe(true)
    expect(o.get('none').isJsonNull()).toBe(true)
    expect(o.getAsJsonArray('list').size()).toBe(2)
    o.addProperty('b', 2)
    expect(o.remove('a').asInt).toBe(1)
    expect(o.size()).toBe(4 + 1 - 0)
    expect([...o.keySet()]).toEqual(['list', 'text', 'yes', 'none', 'b'])
    expect(o.asJsonObject.isJsonObject()).toBe(true)
    expect(String(o)).toBe('{"list":[1,2],"text":"x","yes":true,"none":null,"b":2}')
  })

  it('配列を読み書きする。写しを変えても元は変わらない', () => {
    const a = view([{ x: 1 }, 'b', 3])
    const copy = a.deepCopy()
    copy.remove(copy.get(0))
    expect(copy.remove(0).asString).toBe('b')
    expect(copy.remove('zzz')).toBe(false)
    copy.add({ y: 2 })
    expect(unwrapJson(copy)).toEqual([3, { y: 2 }])
    expect(a.size()).toBe(3)
    expect(a.contains('b')).toBe(true)
    expect(a.isEmpty()).toBe(false)
    expect(a.set(1, 'c').asString).toBe('b')
    expect([...a].map(String)).toEqual(['{"x":1}', '"c"', '3'])
    expect(() => a.get(5)).toThrow('5 番目はありません')
    expect(a.get(0).equals({ x: 1 })).toBe(true)
  })

  it('知らない項目は知らせる。中の JSON の値も元のデータに戻す', () => {
    void view({}).entrySet
    expect(unknown).toEqual(['JsonObject の entrySet'])
    expect(unwrapJson({ a: [view({ b: 1 })], c: 'x' })).toEqual({ a: [{ b: 1 }], c: 'x' })
  })
})
