import { describe, expect, it } from 'vitest'
import { readRecipe } from '.'

describe('Yttr のレシピ', () => {
  const spin = (more: Record<string, unknown>) => readRecipe('a:x', { type: 'yttr:centrifuging', ingredient: { item: 'a:in', count: 3 }, results: [{ item: 'a:out', count: 2 }, { item: 'a:b' }], time: 50, ...more })

  it('[YT-RECIPE-READ] 材料の個数・できる物・時間を読む。書いていなければ 1 個・1 個・400 tick', () => {
    expect(spin({})).toMatchObject({ type: 'yttr:centrifuging', items: ['a:in'], duration: 50, results: [{ item: 'a:out', count: 2 }, { item: 'a:b', count: 1 }], batch: { count: 3, mode: 'multiple' } })
    expect(spin({ ingredient: { tag: 'a:t' }, time: undefined })).toMatchObject({ tags: ['a:t'], duration: 400, batch: { count: 1 } })
    expect(spin({ ingredient: [{ item: 'a:in' }, { item: 'a:in2' }] })).toMatchObject({ items: ['a:in', 'a:in2'], batch: { count: 1 } })
  })

  it('[YT-RECIPE-READ] 形の合わないものは読まない', () => {
    const bad = [{ ingredient: undefined }, { results: 'a:out' }, { results: [] }, { results: Array.from({ length: 5 }, () => ({ item: 'a:b' })) }, { results: [{ count: 1 }] }, { results: ['a:b'] }]
    expect(bad.map(spin)).toEqual(bad.map(() => null))
  })
})
