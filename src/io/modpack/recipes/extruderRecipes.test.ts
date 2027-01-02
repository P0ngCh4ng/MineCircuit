import { describe, expect, it } from 'vitest'
import { readRecipe } from './index'

const TYPE = 'create_mechanical_extruder:extruding'
const SIDES = [{ fluid: 'minecraft:lava', amount: 1000, nbt: {} }, { item: 'minecraft:stone' }]

describe('Create Mechanical Extruder のレシピ（#494）', () => {
  it('[CX-RECIPE-READ] 左右の材料・触媒・回数・条件を読む', () => {
    const r = readRecipe('a:b', { type: TYPE, ingredients: SIDES, result: { item: 'a:c', count: 2, chance: 0.5 }, catalyst: { item: 'a:below' }, requiredBonks: 3, min_speed: 64, min_height: 0, max_height: null, biome: 'a:moon' })!
    expect(r).toMatchObject({ type: TYPE, items: ['minecraft:stone'], results: [{ item: 'a:c', count: 2, chance: 0.5 }], extruding: { catalyst: 'a:below', bonks: 3, minSpeed: 64, world: ['min_height 0', 'biome a:moon'] } })
    expect(r.fluidIngredients![0]!.fluids).toEqual(['minecraft:lava'])
  })

  it('[CX-RECIPE-READ] 書いていない項目は、触媒なし・1 回・条件なし。材料か結果がなければ読まない', () => {
    expect(readRecipe('a:b', { type: TYPE, ingredients: SIDES, result: { item: 'a:c' }, catalyst: {} })!.extruding).toEqual({ catalyst: null, bonks: 1, minSpeed: 0, world: [] })
    expect([readRecipe('a:b', { type: TYPE, result: { item: 'a:c' } }), readRecipe('a:b', { type: TYPE, ingredients: SIDES })]).toEqual([null, null])
  })
})
