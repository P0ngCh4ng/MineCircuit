import { describe, expect, it } from 'vitest'
import { readRecipe } from './index'

const FULL = {
  duration: 100,
  energy: 20,
  fluid_input: { fluid: 'minecraft:water', amount: 1000 },
  item_inputs: [{ item: 'stone', amount: 2 }, { tag: 'c:dirt' }],
  item_output: { item: 'x:out', amount: 2 },
}
const read = (more: object = {}) => readRecipe('x:r', { type: 'astralgenerators:assembler', ...FULL, ...more })

describe('[AG-ASSEMBLER-READ] Astral Generators の組立機のレシピ', () => {
  it('材料・液体（droplet）・できる物・電気・時間を読む', () => {
    expect(read()).toEqual({
      id: 'x:r',
      type: 'astralgenerators:assembler',
      items: ['minecraft:stone'],
      tags: ['c:dirt'],
      duration: 100,
      results: [{ item: 'x:out', count: 2, chance: 1 }],
      powered: {
        power: 20,
        inputs: [{ items: ['minecraft:stone'], tags: [], count: 2 }, { items: [], tags: ['c:dirt'], count: 1 }],
        tank: { fluid: 'minecraft:water', amount: 1000 },
      },
    })
  })

  it('時間・電気・個数を書いていなければ 1', () => {
    expect(read({ duration: undefined, energy: undefined, fluid_input: { fluid: 'x:f' } })).toMatchObject({ duration: 1, powered: { power: 1, tank: { amount: 1 } } })
  })

  it('できる物がタグなら、何ができるかは分からない', () => {
    expect(read({ item_output: { tag: 'c:dirt' } })!.results).toEqual([])
  })

  it.each([{ duration: 'x' }, { energy: 'x' }, { item_inputs: 1 }, { item_inputs: [1] }, { item_inputs: [{}] }, { item_inputs: [{ item: 'a', amount: 'x' }] }, { fluid_input: 1 }, { fluid_input: {} }, { fluid_input: { fluid: 'x:f', amount: 'x' } }, { item_output: 1 }])('読めない項目があれば読まない：%o', (more) => {
    expect(read(more)).toBeNull()
  })
})
