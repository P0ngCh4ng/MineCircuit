import { describe, expect, it } from 'vitest'
import { readRecipe } from './index'

const read = (type: string, json: object) => readRecipe('t:x', { type: `industrialforegoing:${type}`, ...json })
const WATER = '{Amount:100,FluidName:"minecraft:water"}'

describe('Industrial Foregoing のレシピ', () => {
  it('[IF-RECIPE-READ] 溶解室', () => {
    const json = { input: [{ item: 'a:x' }, { tag: 'a:ys' }], inputFluid: WATER, output: { item: 'a:z', count: 2 }, processingTime: 50, outputFluid: '{Amount:30,FluidName:"minecraft:lava"}' }
    expect(read('dissolution_chamber', json)).toMatchObject({ type: 'industrialforegoing:dissolution_chamber', items: ['a:x'], tags: ['a:ys'], fluids: ['minecraft:water'], fluidAmount: 100, results: [{ item: 'a:z', count: 2 }], fluidResults: ['minecraft:lava'], fluidResultAmount: 30, duration: 50 })
    expect(read('dissolution_chamber', { ...json, outputFluid: '', processingTime: undefined })).toMatchObject({ duration: 100 })
    expect(read('dissolution_chamber', { ...json, input: [] })).toBeNull()
    expect(read('dissolution_chamber', { ...json, input: 1 })).toBeNull()
    expect(read('dissolution_chamber', { ...json, input: [{ type: 'forge:nbt' }] })).toBeNull()
    expect(read('dissolution_chamber', { ...json, inputFluid: '{Amount:0,FluidName:"minecraft:water"}' })).toBeNull()
    expect(read('dissolution_chamber', { ...json, inputFluid: '{Amount:5}' })).toBeNull()
    expect(read('dissolution_chamber', { ...json, inputFluid: '{FluidName:"minecraft:water"}' })).toBeNull()
    expect(read('dissolution_chamber', { ...json, output: {} })).toBeNull()
  })

  it('[IF-RECIPE-READ] 液体抽出機', () => {
    const json = { input: { item: 'a:log' }, output: WATER, result: 'a:stripped', breakChance: 0.01 }
    expect(read('fluid_extractor', json)).toMatchObject({ items: ['a:log'], results: [{ item: 'a:stripped', chance: 0.01 }], fluidResults: ['minecraft:water'] })
    expect(read('fluid_extractor', json)).not.toHaveProperty('group')
    expect(read('fluid_extractor', { ...json, breakChance: undefined, defaultRecipe: true })).toMatchObject({ group: 'default', results: [{ chance: 0 }] })
    expect(read('fluid_extractor', { ...json, input: null })).toBeNull()
    expect(read('fluid_extractor', { ...json, output: null })).toBeNull()
    expect(read('fluid_extractor', { ...json, result: null })).toBeNull()
  })

  it('[IF-RECIPE-READ] レーザードリル', () => {
    const rarity = [{ depth_min: 5, depth_max: 60, weight: 8, whitelist: { type: 'minecraft:worldgen/biome', values: ['a:b', 1] }, blacklist: {} }]
    const ore = { catalyst: { item: 'a:lens' }, output: { item: 'a:ore' }, rarity }
    expect(read('laser_drill_ore', ore)).toMatchObject({ results: [{ item: 'a:ore' }], drill: { depths: [{ min: 5, max: 60, weight: 8, only: ['a:b'], not: [] }] } })
    expect(read('laser_drill_ore', { ...ore, output: { tag: 'a:ores' } })).toMatchObject({ results: [], drill: { outputTag: 'a:ores' } })
    expect(read('laser_drill_ore', { ...ore, output: 1 })).toBeNull()
    expect(read('laser_drill_ore', { ...ore, output: {} })).toBeNull()
    expect(read('laser_drill_ore', { ...ore, rarity: 1 })).toBeNull()
    expect(read('laser_drill_ore', { ...ore, catalyst: null })).toBeNull()
    expect(read('laser_drill_fluid', { ...ore, output: WATER, entity: 'minecraft:pig' })).toMatchObject({ fluidResults: ['minecraft:water'], drill: { entity: 'minecraft:pig' } })
    expect(read('laser_drill_fluid', { ...ore, output: WATER, entity: 'minecraft:empty' })!.drill).not.toHaveProperty('entity')
    expect(read('laser_drill_fluid', { ...ore, output: WATER })!.drill).not.toHaveProperty('entity')
    expect(read('laser_drill_fluid', { ...ore, output: 1 })).toBeNull()
  })

  it('[IF-RECIPE-READ] 石工工場', () => {
    expect(read('stonework_generate', { output: { item: 'a:x', count: 1 }, waterNeed: 1000, waterConsume: 0, lavaNeed: 400, lavaConsume: 200 })).toMatchObject({ stonework: { water: { need: 1000, uses: 0 }, lava: { need: 400, uses: 200 } } })
    expect(read('stonework_generate', { output: 1 })).toBeNull()
    expect(read('crusher', { input: { item: 'a:x' }, output: { item: 'a:y' } })).toMatchObject({ items: ['a:x'], results: [{ item: 'a:y' }] })
    expect(read('crusher', { input: { item: 'a:x' }, output: { tag: 'a:y' } })).toBeNull()
    expect(read('crusher', { input: { item: 'a:x' }, output: 1 })).toBeNull()
    expect(read('crusher', { input: null, output: { item: 'a:y' } })).toBeNull()
  })
})
