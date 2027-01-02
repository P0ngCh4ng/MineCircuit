import { describe, expect, it } from 'vitest'
import { readRecipe } from './index'

const base = (type: string) => ({ id: 'x:r', type, items: [], tags: [], duration: 0, results: [] })

describe('Create のアドオンの機械のレシピ（#364）', () => {
  it('[AD-CA-ROLLING] 圧延：材料は input、できる物は result', () => {
    expect(readRecipe('x:r', { type: 'createaddition:rolling', input: { tag: 'c:nuggets/gold' }, result: { item: 'x:pin', count: 2 } })).toEqual({
      ...base('createaddition:rolling'),
      tags: ['c:nuggets/gold'],
      ingredients: [{ items: [], tags: ['c:nuggets/gold'] }],
      results: [{ item: 'x:pin', count: 2, chance: 1 }],
    })
  })

  it('[AD-CA-CHARGING] 充電：要る電気は energy。書いていなければ 0', () => {
    const json = { type: 'createaddition:charging', input: { item: 'x:a', count: 1 }, result: { item: 'x:b' } }
    expect(readRecipe('x:r', { ...json, energy: 4000 })).toMatchObject({ items: ['x:a'], energy: 4000, results: [{ item: 'x:b', count: 1 }] })
    expect(readRecipe('x:r', json)).toMatchObject({ energy: 0 })
    expect(readRecipe('x:r', json)).not.toHaveProperty('maxChargeRate')
    expect(readRecipe('x:r', { ...json, maxChargeRate: 100 })).toMatchObject({ maxChargeRate: 100 })
  })

  it('[AD-CA-BURNING] 液体の燃料：燃える時間と、強く熱するか。液体はタグでも書ける', () => {
    expect(readRecipe('x:r', { type: 'createaddition:liquid_burning', input: { fluid: 'x:oil', amount: 81000 }, burnTime: 6000, superheated: false })).toEqual({
      ...base('createaddition:liquid_burning'),
      duration: 6000,
      fluids: ['x:oil'],
      fluidTags: [],
      fluidIngredients: [{ fluids: ['x:oil'], fluidTags: [] }],
      fluidAmount: 81000,
      heat: 'heated',
    })
    const hot = readRecipe('x:r', { type: 'createaddition:liquid_burning', input: { fluidTag: 'c:fuel' }, burnTime: 1, superheated: true })
    expect(hot).toMatchObject({ fluidTags: ['c:fuel'], heat: 'superheated' })
    expect(hot).not.toHaveProperty('fluidAmount')
  })

  it('[AD-ES-FLUID] 遠心分離：液体から液体。量は書いてあれば持つ', () => {
    const json = { type: 'estrogen:centrifuging', ingredients: [{ fluid: 'x:a', amount: 81 }], results: [{ fluid: 'x:b', amount: 27 }] }
    expect(readRecipe('x:r', json)).toMatchObject({ fluids: ['x:a'], fluidAmount: 81, fluidResults: ['x:b'], fluidResultAmount: 27 })
    expect(readRecipe('x:r', { ...json, results: [{ fluid: 'x:b' }] })).not.toHaveProperty('fluidResultAmount')
  })

  it('[AD-BC-MELTING] 溶かす：物から液体。処理時間と熱の条件', () => {
    const json = { type: 'createbigcannons:melting', ingredients: [{ item: 'x:ingot' }], results: [{ fluid: 'x:molten', amount: 9000 }], processingTime: 180 }
    expect(readRecipe('x:r', { ...json, heatRequirement: 'superheated' })).toMatchObject({
      items: ['x:ingot'],
      duration: 180,
      fluidResults: ['x:molten'],
      fluidResultAmount: 9000,
      heat: 'superheated',
    })
    expect(readRecipe('x:r', json)).not.toHaveProperty('heat')
  })
})
