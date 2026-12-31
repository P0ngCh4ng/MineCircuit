// Hephaestus の計算のテストに使う、小さいレシピの一覧（jar のレシピは写さない。数はテスト用に決めた値）。
import { readRecipe, type RecipeBook } from '../../../src/io/modpack/recipes'

const T = 'tconstruct:'
const iron = (amount: number) => ({ fluid: `${T}molten_iron`, amount })
const RECIPES: Readonly<Record<string, Record<string, unknown>>> = {
  't:iron': { type: `${T}melting`, ingredient: { tag: 'c:iron' }, result: iron(9000), temperature: 800, time: 60 },
  't:ore': { type: `${T}ore_melting`, rate: 'metal', ingredient: { item: 't:ore' }, result: iron(9000), temperature: 800, time: 90, byproducts: [{ fluid: `${T}molten_gold`, amount: 9000 }] },
  't:plain_ore': { type: `${T}ore_melting`, rate: 'gem', ingredient: { item: 't:plain_ore' }, result: iron(8100), temperature: 800, time: 90, 'fabric:load_conditions': [{ condition: 'tconstruct:tag_difference_present' }] },
  't:armor': { type: `${T}damagable_melting`, ingredient: { item: 't:armor' }, result: { ...iron(45_000), unit_size: 1000 }, temperature: 800, time: 100 },
  't:copper': { type: `${T}melting`, ingredient: { item: 't:copper' }, result: { fluid: `${T}molten_copper`, amount: 9000 }, temperature: 500, time: 40 },
  't:hot': { type: `${T}melting`, ingredient: { item: 't:hot' }, result: { fluid: `${T}molten_netherite`, amount: 9000 }, temperature: 1250, time: 40 },
  't:two_a': { type: `${T}melting`, ingredient: { item: 't:two' }, result: iron(9000), temperature: 500, time: 40 },
  't:two_b': { type: `${T}melting`, ingredient: { item: 't:two' }, result: iron(18_000), temperature: 500, time: 40 },
  't:lava': { type: `${T}melting_fuel`, fluid: { name: 'minecraft:lava', amount: 50 }, duration: 100, temperature: 1000 },
  't:blood': { type: `${T}melting_fuel`, fluid: { name: `${T}blazing_blood`, amount: 50 }, duration: 150, temperature: 1500 },
  't:bronze': { type: `${T}alloy`, inputs: [{ tag: 'c:molten_copper', amount: 27_000 }, { name: `${T}molten_gold`, amount: 9000 }], result: { fluid: `${T}molten_bronze`, amount: 36_000 }, temperature: 700 },
  't:ingot': { type: `${T}casting_table`, cast: { item: 't:cast' }, fluid: { name: `${T}molten_iron`, amount: 9000 }, result: { item: 'minecraft:iron_ingot' }, cooling_time: 60 },
  't:sand': { type: `${T}casting_table`, cast: { item: 't:sand_cast' }, cast_consumed: true, fluid: { name: `${T}molten_iron`, amount: 9000 }, result: { tag: 'c:iron' }, cooling_time: 60 },
  't:make_cast': { type: `${T}casting_table`, cast: { tag: 'c:iron' }, cast_consumed: true, switch_slots: true, fluid: { name: `${T}molten_gold`, amount: 9000 }, result: 't:cast', cooling_time: 57 },
  't:nothing': { type: `${T}casting_table`, cast: { item: 't:empty_cast' }, fluid: { name: `${T}molten_iron`, amount: 1000 }, result: { tag: 'c:none' }, cooling_time: 60 },
  't:block': { type: `${T}casting_basin`, fluid: { name: `${T}molten_iron`, amount: 81_000 }, result: { item: 't:block', count: 2 }, cooling_time: 180 },
}

export function hephaestusBook(over: Partial<RecipeBook> = {}): RecipeBook {
  return {
    recipes: Object.entries(RECIPES).map(([id, json]) => readRecipe(id, json)!),
    scriptsChangeRecipes: false,
    itemTags: { 'c:iron': ['z:iron', 'a:iron', 'create:iron', 'minecraft:iron_ingot'], 'minecraft:planks': ['minecraft:oak_planks'] },
    fluidTags: { 'c:molten_copper': [`${T}molten_copper`] },
    ...over,
  }
}
