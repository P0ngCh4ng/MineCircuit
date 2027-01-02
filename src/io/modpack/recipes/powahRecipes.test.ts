import { describe, expect, it } from 'vitest'
import { readRecipe } from './index'

const read = (json: object) => readRecipe('t:x', { type: 'powah:energizing', ...json })
const [ingredients, result] = [[{ item: 'minecraft:stone' }, { tag: 'forge:ingots' }], { item: 'minecraft:coal', count: 2 }]

describe('Powah のレシピ', () => {
  it('[PW-ORB-READ] 材料と電気とできる物を読む', () => {
    expect(read({ ingredients, energy: 5000, result })).toMatchObject({ type: 'powah:energizing', items: ['minecraft:stone'], tags: ['forge:ingots'], energy: 5000, duration: 0, results: [{ item: 'minecraft:coal', count: 2 }] })
    expect(read({ ingredients, energy: '5000', result })?.energy).toBe(5000)
    expect(read({ ingredients, result })?.energy).toBe(0)
  })

  it('材料が多すぎるレシピと、読めない所のあるレシピは、読まない', () => {
    expect(read({ energy: 1, result })).toBeNull()
    expect(read({ ingredients: Array(7).fill(ingredients[0]), energy: 1, result })).toBeNull()
    expect(read({ ingredients: [...ingredients, { type: 'forge:nbt' }], energy: 1, result })).toBeNull()
    expect(read({ ingredients, energy: 1 })).toBeNull()
    expect(read({ ingredients, energy: 'x', result })).toBeNull()
  })
})
