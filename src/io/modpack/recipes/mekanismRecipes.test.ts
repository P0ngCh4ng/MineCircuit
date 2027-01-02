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

  it('[MK-FLUX-READ] 気体・液体を使うレシピを読む', () => {
    const gas = (id: string, amount = 1) => ({ gas: id, amount })
    expect(read('separating', { input: { tag: 'minecraft:water', amount: 2 }, leftGasOutput: gas('a:h', 2), rightGasOutput: gas('a:o'), energyMultiplier: '2.5' })).toMatchObject({ results: [], flux: { inputs: [{ kind: 'fluid', id: 'minecraft:water', tag: true, amount: 2 }], outputs: [{ kind: 'gas', id: 'a:h', amount: 2 }, { id: 'a:o' }], factor: 2.5 } })
    expect(read('washing', { fluidInput: { fluid: 'a:w', amount: 5 }, slurryInput: { tag: 'a:s', amount: 1 }, output: { slurry: 'a:c', amount: 1 } })?.flux?.inputs.map((i) => i.kind)).toEqual(['fluid', 'slurry'])
    expect(read('pigment_mixing', { leftInput: { tag: 'a:x', amount: 1 }, rightInput: { pigment: 'a:y', amount: 1 }, output: { pigment: 'a:z', amount: 2 } })?.flux?.inputs.map((i) => i.kind)).toEqual(['pigment', 'pigment'])
    const crystal = (chemicalType?: string) => read('crystallizing', { chemicalType, input: { tag: 'a:x', amount: 1 }, output: out })?.flux?.inputs[0]?.kind
    expect([crystal('infuse_type'), crystal('slurry'), crystal()]).toEqual(['infusion', 'slurry', 'gas'])
    const react = { itemInput: stone, fluidInput: { fluid: 'a:w', amount: 5 }, gasInput: gas('a:h'), duration: 30 }
    expect(read('reaction', { ...react, energyRequired: 7, itemOutput: out })).toMatchObject({ duration: 30, results: [{ count: 2 }], flux: { outputs: [], duration: 30, power: 7 } })
    expect(read('reaction', { ...react, gasOutput: gas('a:o') })).toMatchObject({ results: [], flux: { outputs: [{ id: 'a:o' }] } })
    expect(read('reaction', react)).toBeNull()
  })

  it('[MK-FLUX-READ] 片方の向きだけの回転式のレシピと、除く物のある材料', () => {
    const fluid = { fluid: 'a:w', amount: 1 }
    const gas = { gas: 'a:g', amount: 1 }
    expect(read('rotary', { fluidInput: fluid, gasOutput: gas })?.flux).not.toHaveProperty('back')
    expect(read('rotary', { gasInput: gas, fluidOutput: fluid })?.flux).toMatchObject({ inputs: [], outputs: [], back: { inputs: [{ kind: 'gas' }], outputs: [{ kind: 'fluid' }] } })
    expect(read('rotary', { fluidInput: fluid })).toBeNull()
    const paint = (ingredient: object) => read('painting', { itemInput: { ingredient }, chemicalInput: { pigment: 'a:r', amount: 1 }, output: out })
    expect(paint({ type: 'forge:difference', base: { tag: 'a:wool' }, subtracted: { item: 'a:red' } })).toMatchObject({ tags: ['a:wool'], measured: { except: { items: ['a:red'] } } })
    expect(paint({ type: 'forge:difference', base: { tag: 'a:wool' }, subtracted: { type: 'a:b' } })).toBeNull()
    expect(read('painting', { itemInput: 1, chemicalInput: { pigment: 'a:r', amount: 1 }, output: out })).toBeNull()
    expect(read('painting', { itemInput: stone, chemicalInput: 1, output: out })).toBeNull()
    expect(read('painting', { itemInput: stone, chemicalInput: { amount: 1 }, output: out })).toBeNull()
    expect(read('painting', { itemInput: stone, chemicalInput: { pigment: 'a:r', amount: 0 }, output: out })).toBeNull()
    expect(read('painting', { itemInput: stone, chemicalInput: { pigment: 'a:r', amount: 1 } })).toBeNull()
  })
})
