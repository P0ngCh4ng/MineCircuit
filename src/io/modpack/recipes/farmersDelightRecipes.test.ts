import { describe, expect, it } from 'vitest'
import { readRecipe } from './index'

describe("Farmer's Delight のレシピ", () => {
  const cook = (more: Record<string, unknown>) => readRecipe('a:x', { type: 'farmersdelight:cooking', ingredients: [{ item: 'a:in' }, [{ item: 'a:b' }, { tag: 'a:t' }]], result: { item: 'a:out' }, ...more })
  const cut = (more: Record<string, unknown>) => readRecipe('a:x', { type: 'farmersdelight:cutting', ingredients: [{ item: 'a:in' }], tool: { type: 'farmersdelight:tool', tag: 'c:tools/axes' }, result: [{ item: 'a:out' }], ...more })

  it('[FD-RECIPE-READ] 調理鍋の材料・時間・できる物・よそう入れ物を読む', () => {
    expect(cook({})).toMatchObject({ duration: 200, items: ['a:in', 'a:b'], tags: ['a:t'], results: [{ item: 'a:out', count: 1, chance: 1 }] })
    expect(cook({})).not.toHaveProperty('servedIn')
    expect(cook({ cookingtime: 100, container: { item: 'a:cup' }, result: { item: 'a:out', count: 2 } })).toMatchObject({ duration: 100, servedIn: 'a:cup', results: [{ count: 2 }] })
  })

  it('[FD-RECIPE-READ] まな板の材料・道具・できる物を読む', () => {
    expect(cut({ result: [{ item: 'a:out', count: 2 }, { item: 'a:rare', chance: 0.5 }] })).toMatchObject({
      items: ['a:in'],
      tool: { items: [], tags: ['c:tools/axes'] },
      results: [{ item: 'a:out', count: 2, chance: 1 }, { item: 'a:rare', count: 1, chance: 0.5 }],
    })
  })

  it('[FD-RECIPE-READ] 読めないレシピは飛ばす', () => {
    const seven = Array.from({ length: 7 }, () => ({ item: 'a:in' }))
    for (const more of [{ ingredients: 'a:in' }, { ingredients: seven }, { result: 'a:out' }, { result: { count: 1 } }]) expect(cook(more)).toBeNull()
    for (const more of [{ ingredients: seven }, { tool: undefined }, { result: { item: 'a:out' } }, { result: [{}] }, { result: Array.from({ length: 5 }, () => ({ item: 'a:out' })) }]) expect(cut(more)).toBeNull()
  })
})
