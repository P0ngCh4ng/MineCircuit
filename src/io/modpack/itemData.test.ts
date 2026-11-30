import { describe, expect, it } from 'vitest'
import { COMPOSTABLES, FURNACE_FUELS, emptyItemData, itemDataFileOf, mergeItemData, readItemDataFile } from './itemData'

const read = (path: string, data: unknown) => {
  const into = emptyItemData()
  readItemDataFile(into, path, data)
  return into
}
const fuels = (data: unknown) => read('data/neoforge/data_maps/item/furnace_fuels.json', data).dataMaps[FURNACE_FUELS]
const composts = (data: unknown) => read('data/neoforge/data_maps/item/compostables.json', data).dataMaps[COMPOSTABLES]

describe('物のデータのファイル（#333）', () => {
  it('[TP-FILTER-ATTRIBUTE] ファイルの種類と ID', () => {
    expect(itemDataFileOf('data/minecraft/enchantment/sharpness.json')).toEqual({ kind: 'enchantment', id: 'minecraft:sharpness' })
    expect(itemDataFileOf('data/neoforge/data_maps/item/furnace_fuels.json')).toEqual({ kind: 'dataMap', id: FURNACE_FUELS })
    expect(itemDataFileOf('data/neoforge/data_maps/block/waxables.json')).toBeNull()
    expect(itemDataFileOf('data/mod/data_maps/item/furnace_fuels.json')).toBeNull()
    expect(read('data/a/recipes/x.json', {})).toEqual(emptyItemData())
  })

  it('[TP-FILTER-ATTRIBUTE] エンチャントの max_level（1〜255 の整数）。条件付きなら分からない。形が違えば読まない', () => {
    const ench = (data: unknown) => read('data/mod/enchantment/frost.json', data).enchantments
    expect(ench({ max_level: 3 })).toEqual({ 'mod:frost': 3 })
    expect(ench({ max_level: 3, 'neoforge:conditions': [] })).toEqual({ 'mod:frost': null })
    expect(ench({ max_level: 0 })).toEqual({})
    expect(ench({ max_level: 1.5 })).toEqual({})
    expect(ench({ max_level: '3' })).toEqual({})
    expect(ench([])).toEqual({})
  })

  it('[TP-FILTER-ATTRIBUTE] data map の values・remove・replace と、値の書き方', () => {
    expect(
      fuels({
        replace: true,
        values: { coal: { burn_time: 1600 }, '#mod:logs': 300, 'mod:a': { value: { burn_time: 5 }, replace: true }, 'mod:b': { burn_time: 9, 'neoforge:conditions': [] } },
        remove: ['#non_flammable_wood', { key: 'mod:c' }, { key: 'mod:d', 'neoforge:conditions': [] }],
      }),
    ).toEqual([
      {
        replace: true,
        conditional: false,
        values: [
          { key: 'minecraft:coal', value: 1600, replace: false },
          { key: '#mod:logs', value: 300, replace: false },
          { key: 'mod:a', value: 5, replace: true },
          { key: 'mod:b', value: null, replace: false },
        ],
        remove: [
          { key: '#minecraft:non_flammable_wood', conditional: false },
          { key: 'mod:c', conditional: false },
          { key: 'mod:d', conditional: true },
        ],
      },
    ])
    expect(composts({ values: { 'mod:a': { chance: 0.3 } }, 'neoforge:conditions': [] })?.[0]?.conditional).toBe(true)
    expect(composts({})).toEqual([{ replace: false, conditional: false, values: [], remove: [] }])
  })

  it('[TP-FILTER-ATTRIBUTE] 形が違う data map のファイルは読まない', () => {
    expect(fuels({ values: { 'mod:a': { burn_time: 0 } } })).toBeUndefined()
    expect(fuels({ values: { 'mod:a': 'x' } })).toBeUndefined()
    expect(composts({ values: { 'mod:a': 1.5 } })).toBeUndefined()
    expect(fuels({ values: [] })).toBeUndefined()
    expect(fuels({ remove: 'x' })).toBeUndefined()
    expect(fuels({ remove: [3] })).toBeUndefined()
    expect(fuels(null)).toBeUndefined()
  })

  it('[TP-FILTER-ATTRIBUTE] まとめ方：後のエンチャントが代わり、data map のファイルは後ろに足す', () => {
    const a = read('data/mod/enchantment/x.json', { max_level: 1 })
    readItemDataFile(a, 'data/neoforge/data_maps/item/compostables.json', { values: { 'mod:a': 0.5 } })
    const b = read('data/mod/enchantment/x.json', { max_level: 2 })
    readItemDataFile(b, 'data/neoforge/data_maps/item/compostables.json', { values: { 'mod:b': 0.5 } })
    const merged = mergeItemData(mergeItemData(emptyItemData(), a), b)
    expect(merged.enchantments).toEqual({ 'mod:x': 2 })
    expect(merged.dataMaps[COMPOSTABLES]?.map((f) => f.values[0]?.key)).toEqual(['mod:a', 'mod:b'])
    expect(mergeItemData(merged, undefined)).toBe(merged)
  })
})
