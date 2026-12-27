import { describe, expect, it } from 'vitest'
import { runKubeJsScripts } from '../kubejsScripts/runScripts'
import type { ProcessingRecipe } from './recipeFormat'
import { CUSTOM_MACHINERY_RECIPES } from './customMachineryRecipes'

const read = (data: Record<string, unknown>) => CUSTOM_MACHINERY_RECIPES.read('x:r', 'custom_machine', data)

/** スクリプトの1行を動かし、できたレシピとまとめを返す */
function script(chain: string, more = ''): { recipe: ProcessingRecipe | undefined; unsupported: readonly { name: string }[] } {
  const out = runKubeJsScripts({
    files: [{ path: 'm.js', text: `onEvent('recipes', (event) => { event.recipes.custommachinery.custom_machine('x:still', 100)${chain}; ${more} })` }],
    recipes: [],
    itemTags: {},
    blockTags: {},
    fluidTags: {},
    modIds: [],
    fluidBucket: 81000,
  })
  expect(out.summary.errors).toEqual([])
  return { recipe: out.recipes[0], unsupported: out.summary.unsupported }
}
const requirements = (chain: string) => script(chain).recipe?.machine?.requirements

describe('Custom Machinery のレシピの JSON（#363）', () => {
  it('[CM-RECIPE] 機械・時間・優先度・条件を読み、材料とできる物を共通の項目に入れる', () => {
    const recipe = read({
      machine: 'x:still',
      time: 20.9,
      priority: 3,
      requirements: [
        { type: 'item', mode: 'input', item: 'x:a', amount: 2 },
        { type: 'custommachinery:item', mode: 'INPUT', item: '#x:tag' },
        { type: 'custommachinery:item', mode: 'output', item: 'x:b', amount: 3, chance: 0.5 },
        { type: 'custommachinery:item', mode: 'output', item: 'x:c' },
        { type: 'custommachinery:fluid', mode: 'input', fluid: 'x:oil', amount: 10 },
        { type: 'custommachinery:fluid_per_tick', mode: 'input', fluid: '#x:oils', amount: 1 },
        { type: 'custommachinery:fluid', mode: 'output', fluid: 'x:gas', amount: 10 },
        { type: 'custommachinery:energy', mode: 'input', amount: 10 },
      ],
    })
    expect(recipe).toMatchObject({
      id: 'x:r',
      type: 'custommachinery:custom_machine',
      duration: 20,
      items: ['x:a'],
      tags: ['x:tag'],
      results: [
        { item: 'x:b', count: 3, chance: 0.5 },
        { item: 'x:c', count: 1, chance: 1 },
      ],
      fluids: ['x:oil'],
      fluidTags: ['x:oils'],
      fluidResults: ['x:gas'],
      machine: { id: 'x:still', priority: 3 },
    })
    expect(recipe?.machine?.requirements[0]).toEqual({ type: 'custommachinery:item', mode: 'input', item: 'x:a', amount: 2 })
  })

  it('[CM-RECIPE] 条件と優先度は省ける。機械・時間が読めなければレシピを読まない', () => {
    expect(read({ machine: 'x:still', time: 5 })?.machine).toEqual({ id: 'x:still', priority: 0, requirements: [] })
    expect(read({ time: 5 })).toBeNull()
    expect(read({ machine: 'x:still', time: '5' })).toBeNull()
    expect(read({ machine: 'x:still', time: Number.NaN })).toBeNull()
  })

  it('[CM-RECIPE] 種類を読めない条件と、負の数の応力の条件は、その条件だけを飛ばす', () => {
    const sky = { type: 'custommachinery:sky' }
    const kept = (requirements: unknown[]) => read({ machine: 'x:still', time: 5, requirements })?.machine?.requirements
    expect(kept(['x', { mode: 'input' }, sky])).toEqual([sky])
    const stress = (speed: number, su: number) => ({ type: 'custommachinery:contraption', mode: 'input', speed, stress: su })
    expect(kept([stress(-1, 1), stress(1, -1), stress(0, 0)])).toEqual([stress(0, 0)])
  })

  it('[CM-RECIPE][CM-STRUCTURE] 機械のない形と、書き方のない文字がある形は、レシピごと読まない', () => {
    const shape = (pattern: unknown, keys: unknown) => read({ machine: 'x:still', time: 5, requirements: [{ type: 'structure', pattern, keys }] })
    expect(shape([['a']], { a: 'x:a' })).toBeNull()
    expect(shape([['ma?']], { a: 'x:a' })).toBeNull()
    expect(shape([['ma ']], { a: 'x:a', b: 'x:b' })).not.toBeNull()
    // 形として読めないものは、計算の側で条件ごと使わない
    expect(shape([1, ['m']], { a: 'x:a' })).not.toBeNull()
    expect(shape('m', {})).not.toBeNull()
  })
})

describe('Custom Machinery の KubeJS（#363）', () => {
  it('[CM-KUBEJS] 物・液体・電気・応力の関数を、JSON と同じ条件にする', () => {
    expect(
      requirements(`
        .requireItem(Item.of('x:a', 2), 'in').requireItemTag('#x:tag', 4).produceItem('x:b').chance(0.5)
        .requireFluid(Fluid.of('x:oil', 81), 'tank').requireFluidTag('x:oils', 5).produceFluid(Fluid.of('x:gas', 9))
        .requireFluidPerTick(Fluid.of('x:oil', 1)).requireFluidTagPerTick('#x:oils', 2).produceFluidPerTick(Fluid.of('x:gas', 3))
        .requireEnergy(10.5).produceEnergy(11).requireEnergyPerTick(12).produceEnergyPerTick(13).delay(0.9)
        .requireSU(64, 8).produceSU(32)`),
    ).toEqual([
      { type: 'custommachinery:item', mode: 'input', item: 'x:a', amount: 2, slot: 'in' },
      { type: 'custommachinery:item', mode: 'input', item: '#x:tag', amount: 4 },
      { type: 'custommachinery:item', mode: 'output', item: 'x:b', amount: 1, chance: 0.5 },
      { type: 'custommachinery:fluid', mode: 'input', fluid: 'x:oil', amount: 81, tank: 'tank' },
      { type: 'custommachinery:fluid', mode: 'input', fluid: '#x:oils', amount: 5 },
      { type: 'custommachinery:fluid', mode: 'output', fluid: 'x:gas', amount: 9 },
      { type: 'custommachinery:fluid_per_tick', mode: 'input', fluid: 'x:oil', amount: 1 },
      { type: 'custommachinery:fluid_per_tick', mode: 'input', fluid: '#x:oils', amount: 2 },
      { type: 'custommachinery:fluid_per_tick', mode: 'output', fluid: 'x:gas', amount: 3 },
      { type: 'custommachinery:energy', mode: 'input', amount: 10 },
      { type: 'custommachinery:energy', mode: 'output', amount: 11 },
      { type: 'custommachinery:energy_per_tick', mode: 'input', amount: 12 },
      { type: 'custommachinery:energy_per_tick', mode: 'output', amount: 13, delay: 0.9 },
      { type: 'custommachinery:contraption', mode: 'input', speed: 64, stress: 8 },
      { type: 'custommachinery:contraption', mode: 'output', speed: 32, stress: 0 },
    ])
  })

  it('[CM-KUBEJS] 周りの形・ブロックの数・ほかの条件・優先度を読む', () => {
    const { recipe } = script(`
      .requireStructure([['m']], { a: 'x:a' }).destroyStructure([['m']], {})
      .requireBlock(['x:a'], true, 0, 0, 0, 1, 1, 1).requireBlock(['x:a'], false, 0, 0, 0, 1, 1, 1, 9, '==')
      .mustSeeSky().requireTime('[1,2]').priority(5.5)`)
    expect(recipe?.machine).toEqual({
      id: 'x:still',
      priority: 5,
      requirements: [
        { type: 'custommachinery:structure', pattern: [['m']], keys: { a: 'x:a' } },
        { type: 'custommachinery:structure', pattern: [['m']], keys: {}, destroy: true },
        { type: 'custommachinery:block', mode: 'input', action: 'check', filter: ['x:a'], whitelist: true, pos: [0, 0, 0, 1, 1, 1] },
        { type: 'custommachinery:block', mode: 'input', action: 'check', filter: ['x:a'], whitelist: false, pos: [0, 0, 0, 1, 1, 1], amount: 9, comparator: '==' },
        { type: 'custommachinery:sky', values: [] },
        { type: 'custommachinery:time', values: ['[1,2]'] },
      ],
    })
  })

  it('[CM-KUBEJS] .jei() のあとの条件は、動きに使わない', () => {
    expect(requirements(`.requireItem('x:a').jei().requireItem('x:b').chance(0.1)`)).toEqual([
      { type: 'custommachinery:item', mode: 'input', item: 'x:a', amount: 1 },
    ])
  })

  it.each([
    [`.requireItem('minecraft:air')`],
    [`.requireItemTag(1, 2)`],
    [`.requireFluid('x:a')`],
    [`.requireEnergy('x')`],
    [`.requireSU('x')`],
    [`.requireStructure('m', {})`],
    [`.requireBlock('x:a', true, 0)`],
    [`.requireSU(-1, 4)`],
    [`.requireStructure([['a']], { a: 'x:a' })`],
    [`.requireBlock(['x:a'], true, 0, 0, 0, 1, 1, 1, 9, '?')`],
  ])('[CM-KUBEJS] 引数を読めない条件（%s）があるレシピは入れずに、数える', (chain) => {
    const { recipe, unsupported } = script(chain)
    expect(recipe).toBeUndefined()
    expect(unsupported.map((u) => u.name)).toContain('Custom Machinery のレシピの、読めない条件')
  })

  it('[CM-KUBEJS] 機械か時間を読めなければ、レシピを作らない', () => {
    expect(script('', `event.recipes.custommachinery.custom_machine('x:still')`).recipe?.duration).toBe(100)
  })
})
