import { describe, expect, it } from 'vitest'
import { readRecipe } from './index'

const read = (type: string, more: object) => readRecipe('x:r', { type: `techreborn:${type}`, power: 6, time: 300, ingredients: [], results: [], ...more })

describe('[TR-RECIPE-READ] TechReborn のレシピ', () => {
  it('材料の個数・タグ・NBT・液体、できる物、電気と時間を読む', () => {
    const r = read('alloy_smelter', {
      ingredients: [{ item: 'iron_ingot', count: 3 }, { tag: 'c:tin_ingots' }, { item: 'x:a', nbt: 'empty' }, { item: 'x:a', nbt: 'other' }, { item: 'x:a', nbt: { k: 1 } }, { fluid: 'water', holder: 'techreborn:cell' }, { fluid: 'x:oil', holder: ['x:can', 1] }, { fluid: 'x:oil' }],
      results: [{ item: 'x:out', count: 2 }],
    })
    expect(r).toMatchObject({ type: 'techreborn:alloy_smelter', duration: 300, items: ['minecraft:iron_ingot', 'x:a'], tags: ['c:tin_ingots'], results: [{ item: 'x:out', count: 2 }] })
    expect(r!.powered).toEqual({
      power: 6,
      inputs: [
        { items: ['minecraft:iron_ingot'], tags: [], count: 3 },
        { items: [], tags: ['c:tin_ingots'], count: 1 },
        { items: ['x:a'], tags: [], count: 1, nbt: 'empty' },
        { items: ['x:a'], tags: [], count: 1 },
        { items: ['x:a'], tags: [], count: 1, nbt: { snbt: expect.stringContaining('k') } },
        { items: [], tags: [], count: 1, fluid: { id: 'minecraft:water', holders: ['techreborn:cell'] } },
        { items: [], tags: [], count: 1, fluid: { id: 'x:oil', holders: ['x:can'] } },
        { items: [], tags: [], count: 1, fluid: { id: 'x:oil' } },
      ],
    })
  })

  it.each([
    [1000, 81_000],
    [{ buckets: 2 }, 162_000],
    [{ droplets: 5 }, 5],
    [{}, 0],
    [undefined, 81_000],
  ])('タンクの量 %o は %i droplet', (amount, droplets) => {
    expect(read('industrial_grinder', { tank: { fluid: 'water', amount } })!.powered!.tank).toEqual({ fluid: 'minecraft:water', amount: droplets })
  })

  it('高炉の熱と、核融合炉の点火の電気を読む', () => {
    expect(read('blast_furnace', { heat: 1500 })!.powered).toMatchObject({ heat: 1500 })
    expect(read('fusion_reactor', { 'start-power': 40_000_000 })!.powered).toMatchObject({ startPower: 40_000_000 })
  })

  it('圧延機は、作業台の形のレシピとして読む', () => {
    const r = read('rolling_machine', { shaped: { pattern: ['aa', 'a '], key: { a: { item: 'x:a' } }, result: { item: 'x:plate', count: 2 } } })
    expect(r).toMatchObject({ type: 'techreborn:rolling_machine', duration: 300, powered: { power: 6, inputs: [] }, results: [{ item: 'x:plate', count: 2 }] })
    expect(r!.grid!.rows).toHaveLength(2)
  })

  it('必要な項目がないか、材料が1つでも読めなければ、読まない', () => {
    expect(read('grinder', { power: 'x' })).toBeNull()
    expect(read('grinder', { time: undefined })).toBeNull()
    expect(read('grinder', { ingredients: 1 })).toBeNull()
    expect(read('grinder', { ingredients: [1] })).toBeNull()
    expect(read('grinder', { ingredients: [{ strange: 1 }] })).toBeNull()
    expect(read('rolling_machine', {})).toBeNull()
  })
})
