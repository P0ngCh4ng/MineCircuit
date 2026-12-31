import { describe, expect, it } from 'vitest'
import { readRecipe } from './index'

describe('Astral Additions のレシピ', () => {
  const transmute = (input: unknown, output: unknown = [{ item: 'a:out' }]) => readRecipe('a:x', { type: 'astraladditions:shimmer_transmute', input, output })
  const desizer = (more: Record<string, unknown>) => readRecipe('a:x', { type: 'astraladditions:desizer', ingredients: Array.from({ length: 27 }, () => ({ item: 'a:in' })), output: { item: 'a:out', count: 4 }, ...more })

  it('[AA-RECIPE-READ] きらめく液体で変えるレシピ。山の個数の決まりは 3 通り', () => {
    expect(transmute({ item: 'a:in' })).toMatchObject({ items: ['a:in'], results: [{ item: 'a:out', count: 1, chance: 1 }], batch: { count: 1, mode: 'exact' } })
    expect(transmute({ item: 'a:in', count: 16, soft_ignore_count: true })?.batch).toEqual({ count: 16, mode: 'multiple' })
    expect(transmute({ item: 'a:in', count: 2, ignore_count: true, soft_ignore_count: true })?.batch).toEqual({ count: 2, mode: 'any' })
    expect([transmute({}), transmute('a:in'), transmute({ item: 'a:in' }, {}), transmute({ item: 'a:in' }, [{}])]).toEqual([null, null, null, null])
  })

  it('[AA-RECIPE-READ] 圧縮装置のレシピ。できる物はいつも 1 個', () => {
    const r = desizer({ ingredients: [{ item: 'a:in' }, { tag: 'a:t' }] })
    expect(r).toMatchObject({ items: ['a:in'], tags: ['a:t'], results: [{ item: 'a:out', count: 1, chance: 1 }] })
    expect(r?.ingredients).toHaveLength(2)
    expect([desizer({ output: 'a:out' }), desizer({ ingredients: {} }), desizer({ ingredients: [{}] }), desizer({ ingredients: Array.from({ length: 28 }, () => ({ item: 'a:in' })) })]).toEqual([null, null, null, null])
  })
})
