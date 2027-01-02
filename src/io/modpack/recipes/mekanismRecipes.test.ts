import { describe, expect, it } from 'vitest'
import { readRecipe } from './index'

const read = (type: string, json: object) => readRecipe('t:x', { type: `mekanism:${type}`, ...json })
const stone = { ingredient: { item: 'minecraft:stone' } }
const out = { item: 'minecraft:coal', count: 2 }

describe('Mekanism のレシピ', () => {
  it('[MK-RECIPE-READ] 材料・数・気体・副産物を読む', () => {
    expect(read('enriching', { input: { amount: 3, ingredient: { tag: 'forge:ores' } }, output: out })).toMatchObject({ tags: ['forge:ores'], measured: { counts: [3] }, results: [{ item: 'minecraft:coal', count: 2 }] })
    expect(read('combining', { mainInput: stone, extraInput: { amount: 2, ingredient: [{ item: 'minecraft:dirt' }, { tag: 'a:b' }] }, output: out })?.measured?.counts).toEqual([1, 2])
    expect(read('purifying', { itemInput: stone, chemicalInput: { tag: 'mekanism:water_vapor', amount: 3 }, output: out })?.measured?.chemical).toEqual({ id: 'mekanism:water_vapor', tag: true, amount: 3 })
    expect(read('metallurgic_infusing', { itemInput: stone, chemicalInput: { infuse_type: 'mekanism:carbon', amount: 10 }, output: out })?.measured?.chemical).toEqual({ id: 'mekanism:carbon', amount: 10 })
    expect(read('gas_conversion', { input: stone, output: { gas: 'mekanism:oxygen', amount: 10 } })).toMatchObject({ results: [], measured: { chemical: { id: 'mekanism:oxygen', amount: 10 } } })
    expect(read('sawing', { input: stone, mainOutput: out, secondaryOutput: { item: 'minecraft:stick' }, secondaryChance: 0.25 })?.measured?.secondary).toMatchObject({ item: 'minecraft:stick', chance: 0.25 })
  })

  it('読めない材料と、できる物のないレシピは、読まない', () => {
    expect(read('enriching', { input: { ingredient: { type: 'forge:nbt', item: 'minecraft:stone' } }, output: out })).toBeNull()
    expect(read('enriching', { input: { amount: 0, ...stone }, output: out })).toBeNull()
    expect(read('enriching', { output: out })).toBeNull()
    expect(read('enriching', { input: stone })).toBeNull()
    expect(read('purifying', { itemInput: stone, chemicalInput: 1, output: out })).toBeNull()
    expect(read('purifying', { itemInput: stone, chemicalInput: { amount: 1 }, output: out })).toBeNull()
    expect(read('purifying', { itemInput: stone, chemicalInput: { gas: 'a:b', amount: 1.5 }, output: out })).toBeNull()
  })
})
