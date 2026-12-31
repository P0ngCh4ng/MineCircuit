import { describe, expect, it } from 'vitest'
import { readRecipe } from './index'

const read = (type: string, data: object) => readRecipe('x:r', { type: `tconstruct:${type}`, ...data })
const one = (id: string) => ({ items: [id], tags: [] })
const tag = (id: string) => ({ items: [], tags: [id] })

const MELT = { ingredient: { item: 'minecraft:iron_ingot' }, result: { fluid: 'x:iron', amount: 9000 }, temperature: 800, time: 60 }
const CAST = { cast: { tag: 'x:casts' }, fluid: { tag: 'c:molten_iron', amount: 9000 }, cooling_time: 57, result: 'minecraft:iron_ingot' }

describe('[HP-RECIPE-READ] Hephaestus のレシピ', () => {
  it('溶かすレシピ：溶かす物・できる液体・温度・時間を読む。物の一覧には入れない', () => {
    expect(read('melting', MELT)).toEqual({
      id: 'x:r',
      type: 'tconstruct:melting',
      items: [],
      tags: [],
      duration: 60,
      results: [],
      molten: { item: [{ every: [one('minecraft:iron_ingot')] }], fluids: [], outputs: [{ fluid: 'x:iron', amount: 9000 }], temperature: 800 },
    })
  })

  it('鉱石の倍率と、傷んだ物の刻みを読む。倍率は ore_melting だけ、副産物は自分の倍率を先に使う', () => {
    const byproducts = [{ fluid: 'x:a', amount: 10 }, { fluid: 'x:b', amount: 20, rate: 'gem' }]
    expect(read('ore_melting', { ...MELT, rate: 'metal', byproducts })!.molten!.outputs).toEqual([
      { fluid: 'x:iron', amount: 9000, rate: 'metal' },
      { fluid: 'x:a', amount: 10, rate: 'metal' },
      { fluid: 'x:b', amount: 20, rate: 'gem' },
    ])
    expect(read('melting', { ...MELT, rate: 'metal' })!.molten!.outputs).toEqual([{ fluid: 'x:iron', amount: 9000 }])
    expect(read('damagable_melting', { ...MELT, result: { fluid: 'x:iron', amount: 9000, unit_size: 1000 } })!.molten!.outputs).toEqual([{ fluid: 'x:iron', amount: 9000, unit: 1000 }])
  })

  it('溶かす物の、どれか1つ・全部に合う・除く・NBT なし・素材の書き方を読む', () => {
    const item = (ingredient: unknown) => read('melting', { ...MELT, ingredient })?.molten!.item ?? null
    expect(item([{ item: 'a:b' }, [{ tag: 'a:t' }]])).toEqual([{ every: [one('a:b')] }, { every: [tag('a:t')] }])
    expect(item({ type: 'forge:intersection', children: [{ tag: 'a:t' }, { tag: 'a:u' }] })).toEqual([{ every: [tag('a:t'), tag('a:u')] }])
    expect(item({ type: 'forge:difference', base: { tag: 'a:t' }, subtracted: [{ tag: 'a:u' }] })).toEqual([{ every: [tag('a:t')], except: [tag('a:u')] }])
    expect(item({ type: 'forge:nbt', item: 'a:b', count: 1 })).toEqual([{ every: [one('a:b')], plain: true }])
    expect(item({ type: 'tconstruct:material', item: 'a:b' })).toEqual([{ every: [one('a:b')] }])
    for (const bad of [1, {}, [{}], { type: 'forge:intersection', children: [{}] }, { type: 'forge:difference', base: {}, subtracted: [] }, { type: 'forge:difference', base: { tag: 'a:t' }, subtracted: [{}] }]) expect(item(bad)).toBeNull()
  })

  it('混ぜるレシピと燃料を読む', () => {
    const inputs = [{ name: 'minecraft:water', amount: 4050 }, [{ tag: 'c:a', amount: 10 }, { name: 'x:b', amount: 20 }]]
    expect(read('alloy', { inputs, result: { fluid: 'x:o', amount: 8100 }, temperature: 1000 })!.molten).toEqual({
      item: [],
      fluids: [[{ id: 'minecraft:water', amount: 4050 }], [{ tag: 'c:a', amount: 10 }, { id: 'x:b', amount: 20 }]],
      outputs: [{ fluid: 'x:o', amount: 8100 }],
      temperature: 1000,
    })
    expect(read('melting_fuel', { fluid: { name: 'minecraft:lava', amount: 50 }, duration: 100, temperature: 1000 })).toMatchObject({ duration: 100, molten: { fluids: [[{ id: 'minecraft:lava', amount: 50 }]], outputs: [], temperature: 1000 } })
  })

  it('型に流すレシピ：型・なくなるか・枠の入れ替え・できる物を読む', () => {
    expect(read('casting_table', CAST)).toMatchObject({ type: 'tconstruct:casting_table', duration: 57, results: [{ item: 'minecraft:iron_ingot', count: 1 }] })
    expect(read('casting_table', CAST)!.molten).toEqual({ item: [{ every: [tag('x:casts')] }], fluids: [[{ tag: 'c:molten_iron', amount: 9000 }]], outputs: [], temperature: 0 })
    expect(read('casting_basin', { ...CAST, cast_consumed: true, switch_slots: true })!.molten).toMatchObject({ consumed: true, switchSlots: true })
    expect(read('casting_basin', { ...CAST, cast: undefined, cast_consumed: true })!.molten).toEqual({ item: [], fluids: [[{ tag: 'c:molten_iron', amount: 9000 }]], outputs: [], temperature: 0 })
    expect(read('casting_basin', { ...CAST, result: { tag: 'c:ingots/iron' } })).toMatchObject({ results: [], molten: { resultTag: 'c:ingots/iron' } })
    expect(read('casting_basin', { ...CAST, result: { item: 'x:y', count: 2, nbt: '{a:1b}' } })!.results).toEqual([{ item: 'x:y', count: 2, chance: 1, nbt: { key: 'tag', snbt: '{"a":1b}' } }])
  })

  it.each([
    ['melting', { ...MELT, result: 1 }],
    ['melting', { ...MELT, result: { fluid: 'x:iron' } }],
    ['melting', { ...MELT, time: 'x' }],
    ['melting', { ...MELT, temperature: 'x' }],
    ['alloy', { inputs: 1, result: { fluid: 'x:o', amount: 1 }, temperature: 1 }],
    ['alloy', { inputs: [{ amount: 1 }], result: { fluid: 'x:o', amount: 1 }, temperature: 1 }],
    ['alloy', { inputs: [], result: {}, temperature: 1 }],
    ['alloy', { inputs: [], result: { fluid: 'x:o', amount: 1 } }],
    ['melting_fuel', { fluid: 1, duration: 1, temperature: 1 }],
    ['melting_fuel', { fluid: { name: 'x:f' }, duration: 1, temperature: 1 }],
    ['melting_fuel', { fluid: { name: 'x:f', amount: 1 }, temperature: 1 }],
    ['melting_fuel', { fluid: { name: 'x:f', amount: 1 }, duration: 1 }],
    ['casting_table', { ...CAST, cast: 1 }],
    ['casting_table', { ...CAST, fluid: 1 }],
    ['casting_table', { ...CAST, cooling_time: 'x' }],
    ['casting_table', { ...CAST, result: 1 }],
  ])('読めない項目があれば読まない：%s %o', (type, data) => {
    expect(read(type, data)).toBeNull()
  })
})
