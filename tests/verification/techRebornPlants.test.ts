// 実際に使う規模の TechReborn の設計図 5 つ（tests/fixtures/techreborn/trPlants.ts）。期待値は手で数えた。ゲームとの比較は scripts/gameCheck/techReborn.mjs。
import { describe, expect, it } from 'vitest'
import { AssumptionLog } from '../../src/calc/assumptionLog'
import { evaluateTr } from '../../src/calc/techreborn/trPower'
import { loadTrValues } from '../../src/calc/techreborn/trValues'
import { readRecipe, type ProcessingRecipe, type RecipeBook } from '../../src/io/modpack/recipes'
import { TrBuild } from '../fixtures/techreborn/trBuild'
import { TR_PLANTS } from '../fixtures/techreborn/trPlants'

const grind = { type: 'techreborn:grinder', power: 2, time: 180, ingredients: [{ item: 'minecraft:cobblestone' }], results: [{ item: 'minecraft:gravel' }] }
const machine = (type: string, power: number, item: string, more: object = {}) => ({ type: `techreborn:${type}`, power, time: 100, ingredients: [{ item }], results: [{ item: 'x:made' }], ...more })
const fusion = machine('fusion_reactor', 16_384, '', { 'start-power': 40_000_000, ingredients: ['deuterium', 'tritium'].map((f) => ({ fluid: `techreborn:${f}`, holder: 'techreborn:cell' })) })
/** 設計図の機械が動くだけのレシピ */
const BOOK: RecipeBook = {
  recipes: [grind, machine('blast_furnace', 128, 'techreborn:refined_iron_ingot', { heat: 1000 }), machine('industrial_grinder', 64, 'minecraft:gold_ore', { tank: { fluid: 'minecraft:water', amount: 1000 } }), machine('vacuum_freezer', 60, 'minecraft:ice'), fusion, { type: 'minecraft:smelting', ingredient: { item: 'minecraft:cobblestone' }, result: 'minecraft:stone', cookingtime: 200 }].map((r, i) => readRecipe(`x:r${i}`, r) as ProcessingRecipe),
  scriptsChangeRecipes: false,
  itemTags: {},
}

describe('TechReborn の実際に使う規模の設計図', () => {
  it.each(TR_PLANTS.map((p) => [p.title, p] as const))('%s', async (_title, plant) => {
    const b = new TrBuild()
    plant.build(b)
    const r = evaluateTr({ bp: b.done().toBlueprint(), values: await loadTrValues(null), book: BOOK, mode: 'saved', log: new AssumptionLog(), given: new Map() })
    expect(r.networks.reduce((s, n) => s + n.make, 0)).toBe(plant.made)
    expect(r.devices.filter((d) => d.problem).map((d) => [d.id, d.problem])).toEqual([])
    expect([...r.supply.values()].filter((s) => s === 'short')).toHaveLength(plant.short)
    expect([...r.supply.values()].filter((s) => s !== 'short' && s !== 'enough')).toEqual([])
  })
})
