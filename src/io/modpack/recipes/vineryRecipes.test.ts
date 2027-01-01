import { describe, expect, it } from 'vitest'
import { readRecipe } from './index'

describe('Vinery のレシピ', () => {
  const read = (name: string, more: Record<string, unknown>) => readRecipe('a:x', { type: `vinery:${name}`, ingredients: [{ item: 'a:in' }, { tag: 'a:t' }], ...more })

  it('[VN-RECIPE-READ] 種類ごとに、材料・できる物・入れ物・時間を読む', () => {
    expect(read('wood_fired_oven_cooking', { item: 'a:out', count: 3 })).toMatchObject({ duration: 240, items: ['a:in'], tags: ['a:t'], results: [{ item: 'a:out', count: 3, chance: 1 }] })
    expect(read('pot_cooking', { container: { item: 'a:jar' }, result: { item: 'a:out' } })).toMatchObject({ duration: 600, servedIn: 'a:jar', results: [{ count: 1 }] })
    const wine = read('wine_fermentation', { result: { item: 'a:out' } })
    expect(wine).toMatchObject({ duration: 50, results: [{ item: 'a:out', count: 1 }] })
    expect(wine).not.toHaveProperty('servedIn')
  })

  it('[VN-RECIPE-READ] 読めないレシピは飛ばす', () => {
    const result = { item: 'a:out' }
    const many = (n: number) => Array.from({ length: n }, () => ({ item: 'a:in' }))
    expect(read('wood_fired_oven_cooking', { result })).toBeNull()
    expect(read('wood_fired_oven_cooking', { item: 'a:out', ingredients: many(4) })).toBeNull()
    expect(read('pot_cooking', { result })).toBeNull()
    for (const more of [{ ingredients: 'a:in', result }, { ingredients: [], result }, { ingredients: many(5), result }, { result: 'a:out' }]) expect(read('wine_fermentation', more)).toBeNull()
  })
})
