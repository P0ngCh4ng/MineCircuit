import { strToU8 } from 'fflate'
import { describe, expect, it } from 'vitest'
import { fakeJar } from '../../../../tests/fixtures/fakeJar'
import { MemoryFileSource } from '../../memoryFileSource'
import { ModpackLoader } from '../modpackLoader'
import { readRecipe } from '.'

const sized = (count: number, ingredient: object) => ({ type: 'gtceu:sized', count, ingredient })
const LATHE = {
  type: 'gtceu:lathe',
  duration: 104,
  tickInputs: { eu: [{ content: 56 }] },
  inputs: { item: [{ content: sized(1, { tag: 'forge:gears/aluminium' }) }] },
  outputs: { item: [{ content: sized(1, { item: 'gtceu:aluminium_buzz_saw_blade' }) }] },
}

describe('GregTech のレシピの読み方（GT-RECIPE-READ）', () => {
  it('電気・時間・材料・できる物を読む', () => {
    expect(readRecipe('gtceu:lathe/a', LATHE)).toEqual({
      id: 'gtceu:lathe/a',
      type: 'gtceu:lathe',
      items: [],
      tags: ['forge:gears/aluminium'],
      duration: 104,
      results: [{ item: 'gtceu:aluminium_buzz_saw_blade', count: 1, chance: 1 }],
      tiered: {
        use: 56,
        inputs: [{ items: [], tags: ['forge:gears/aluminium'], count: 1 }],
        fluidsIn: [],
        outputs: [{ item: 'gtceu:aluminium_buzz_saw_blade', count: 1 }],
        fluidsOut: [],
      },
    })
  })

  it('回路・液体・確率・電流・条件を読む', () => {
    const r = readRecipe('gtceu:mixer/a', {
      type: 'gtceu:mixer',
      duration: 20,
      tickInputs: { eu: [{ content: { voltage: 30, amperage: 2 } }] },
      inputs: { item: [{ content: { type: 'gtceu:circuit', configuration: 4 }, chance: 0 }], fluid: [{ content: { amount: 2000, value: [{ tag: 'forge:oxygen' }] } }] },
      outputs: { item: [{ content: { item: 'gtceu:bio_chaff' }, chance: 2500, tierChanceBoost: 500 }], fluid: [{ content: { amount: 10, value: [{ fluid: 'gtceu:acetic_acid' }] } }] },
      recipeConditions: [{ type: 'cleanroom' }],
    })
    expect(r?.tiered).toEqual({
      use: 30,
      amps: 2,
      inputs: [{ items: [], tags: [], count: 1, circuit: 4, chance: 0 }],
      fluidsIn: [{ fluids: [], tags: ['forge:oxygen'], amount: 2000 }],
      outputs: [{ item: 'gtceu:bio_chaff', count: 1, chance: 0.25, boost: 0.05 }],
      fluidsOut: [{ fluids: ['gtceu:acetic_acid'], tags: [], amount: 10 }],
      conditions: ['cleanroom'],
    })
  })

  it('NBT の条件の付いた材料と、時間のないレシピは読まない', () => {
    expect(readRecipe('a:b', { ...LATHE, inputs: { item: [{ content: sized(1, { type: 'forge:nbt', item: 'a:b', nbt: '{}' }) }] } })).toBeNull()
    expect(readRecipe('a:b', { ...LATHE, duration: undefined })).toBeNull()
  })
})

describe('書き出したレシピ（GT-RECIPE-DUMP）', () => {
  const file = 'gtceu/dumped/data/gtceu/recipes/lathe/a.json'
  const load = async (modId: string) => {
    const source = new MemoryFileSource([
      ['mods/a.jar', fakeJar({ forgeMods: [{ modId, displayName: 'A', version: '7.5.3' }] })],
      [file, strToU8(JSON.stringify(LATHE))],
      ['gtceu/dumped/data/gtceu/recipes/lathe/broken.json', strToU8('{')],
      ['gtceu/dumped/data/gtceu/recipes/fusion_reactor/a.json', strToU8(JSON.stringify(LATHE))],
    ])
    return new ModpackLoader(source).load()
  }

  it('Mod が入っているときだけ、計算する種類のフォルダを読む', async () => {
    const pack = await load('gtceu')
    expect((await pack.recipeBook()).recipes.map((r) => r.id)).toEqual(['gtceu:lathe/a'])
    expect(pack.problems.map((p) => p.jar)).toEqual(['gtceu/dumped'])
    expect((await (await load('other')).recipeBook()).recipes).toEqual([])
  })
})
