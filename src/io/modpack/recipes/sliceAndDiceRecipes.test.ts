// Create Slice & Dice が作るミキサーのレシピ（docs/create-throughput.md の TP-RECIPE-SLICE-DICE。#494）
import { describe, expect, it } from 'vitest'
import type { ProcessingRecipe } from './recipeFormat'
import { sliceAndDiceRecipes } from './sliceAndDiceRecipes'

const one = (...items: string[]) => ({ items, tags: [] as string[] })
const cooking = (id: string, ingredients: ProcessingRecipe['ingredients'], result = 'a:food', more: Partial<ProcessingRecipe> = {}): ProcessingRecipe => ({
  id, type: 'farmersdelight:cooking', items: [], tags: [], duration: 100, results: [{ item: result, count: 1, chance: 1 }], ingredients, ...more,
})
const emptying = (item: string, fluid: string, amount?: number): ProcessingRecipe => ({
  id: `create:emptying/${fluid}`, type: 'create:emptying', items: [item], tags: [], duration: 0, results: [], fluidResults: [fluid], ...(amount ? { fluidResultAmount: amount } : {}),
})
const MILK = emptying('a:milk_bottle', 'minecraft:milk', 250)
const HONEY = emptying('minecraft:honey_bottle', 'create:honey', 250)
const shown = (list: readonly ProcessingRecipe[]) => list.map((r) => `${r.id} ${r.ingredients!.map((i) => [...i.items, ...i.tags.map((t) => `#${t}`)].join('/')).join(',')} | ${r.fluids!.join(',')} ${r.fluidAmount ?? ''}`.trim())
const made = (recipes: ProcessingRecipe[], config?: string, tags = {}) => shown(sliceAndDiceRecipes(recipes, tags, config))

describe('[TP-RECIPE-SLICE-DICE] 調理鍋のレシピから作るミキサーのレシピ', () => {
  it('材料の最後に、よそう入れ物が付く。時間とできる物は同じで、熱が要る', () => {
    const [r] = sliceAndDiceRecipes([cooking('a:cooking/x', [one('a:b')], 'farmersdelight:tomato_sauce')], {}, undefined)
    expect(r).toMatchObject({ id: 'sliceanddice:cooking/a/cooking/x_0', type: 'create:mixing', items: ['a:b', 'minecraft:bowl'], duration: 100, heat: 'heated', fluids: [] })
    expect(made([cooking('a:x', [one('a:b')], 'legumedelight:bean_paste')])).toEqual(['sliceanddice:cooking/a/x_0 a:b,minecraft:glass_bottle |'])
    expect(made([cooking('a:x', [one('a:b')], 'a:food', { servedIn: 'a:cup' })])).toEqual(['sliceanddice:cooking/a/x_0 a:b,a:cup |'])
    expect(made([cooking('a:x', [one('a:b')])])).toEqual(['sliceanddice:cooking/a/x_0 a:b |'])
  })

  it('ほかの種類と、ID の終わりが _manual_only のものからは作らない', () => {
    expect(made([MILK, cooking('a:x_manual_only', [one('a:b')]), cooking('a:y', undefined)])).toEqual([])
  })

  it('液体の入った物は液体に替える。量はいちばん少ない物のもの。液体のない物もあれば、もう 1 つ作る', () => {
    const milk = { items: [], tags: ['forge:milk'] }
    const tags = { 'forge:milk': ['minecraft:milk_bucket', 'a:milk_bottle'] }
    expect(made([MILK, cooking('a:x', [milk, one('a:b')])], undefined, tags)).toEqual(['sliceanddice:cooking/a/x_0 a:b | minecraft:milk 250'])
    expect(made([HONEY, cooking('a:x', [one('minecraft:sugar', 'minecraft:honey_bottle'), one('a:b')])])).toEqual([
      'sliceanddice:cooking/a/x_0 a:b | create:honey 250',
      'sliceanddice:cooking/a/x_1 a:b,minecraft:sugar |',
    ])
    // 同じ液体は量を足す。量のない emptying は 1 バケツ
    expect(made([emptying('a:can', 'a:oil'), cooking('a:x', [one('a:can'), one('a:can'), one('minecraft:water_bucket')])])).toEqual(['sliceanddice:cooking/a/x_0  | a:oil,minecraft:water 2000'])
    // 液体が 3 種類以上なら、替えない
    expect(made([MILK, HONEY, cooking('a:x', [one('a:milk_bottle'), one('minecraft:honey_bottle'), one('minecraft:lava_bucket')])])).toEqual([
      'sliceanddice:cooking/a/x_0 a:milk_bottle,minecraft:honey_bottle,minecraft:lava_bucket |',
    ])
  })

  it('設定：作らない・液体に替えない・熱の条件', () => {
    const list = [MILK, cooking('a:x', [one('a:milk_bottle')])]
    const config = (text: string) => `[slicer]\n\tenabled = false\n[basin_cooking]\n\t${text}\n[sprinkler]\n`
    expect(made(list, config('enabled = false'))).toEqual([])
    expect(made(list, config('replace_fluid_containers = false'))).toEqual(['sliceanddice:cooking/a/x_0 a:milk_bottle |'])
    expect(['NONE', 'HEATED', 'SUPERHEATED'].map((h) => sliceAndDiceRecipes(list, {}, config(`heat_condition = "${h}"`))[0]!.heat)).toEqual([undefined, 'heated', 'superheated'])
  })
})
