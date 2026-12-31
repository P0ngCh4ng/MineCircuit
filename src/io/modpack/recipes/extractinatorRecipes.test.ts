import { describe, expect, it } from 'vitest'
import { readRecipe } from './index'

describe('Extractinator のレシピ', () => {
  const read = (more: Record<string, unknown>) => readRecipe('a:x', { type: 'extractinator:extractinating', input: { tag: 'a:in' }, drops: [], ...more })

  it('[EX-RECIPE-READ] 材料と、確率・個数を読む。書いていなければ 1', () => {
    const drops = [{ drop: '#a:rare', drop_chance: 0.04, min_drop_count: 2, max_drop_count: 3 }, { drop: 'a:y' }, { drop: ['a:y', 'a:z'] }]
    expect(read({ drops })).toMatchObject({ items: [], tags: [], results: [], loot: { input: { items: [], tags: ['a:in'] }, drops: [
      { items: [], tags: ['a:rare'], chance: 0.04, min: 2, max: 3 },
      { items: ['a:y'], tags: [], chance: 1, min: 1, max: 1 },
      { items: ['a:y', 'a:z'], tags: [], chance: 1, min: 1, max: 1 },
    ] } })
  })

  it('[EX-RECIPE-READ] 読めないレシピは飛ばす', () => {
    for (const more of [{ input: {} }, { drops: 'a:y' }, { drops: ['a:y'] }, { drops: [{ drop: 1 }] }]) expect(read(more)).toBeNull()
  })
})
