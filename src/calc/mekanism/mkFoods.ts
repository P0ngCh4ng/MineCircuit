// 栄養液化機で使う食べ物の表（docs/mekanism.md「気体と液体の機械」。MK-FOOD）。栄養の値はゲームのファイルにないので、本体の食べ物だけを持つ。

import type { ProcessingRecipe, RecipeBook } from '../../io/modpack/recipes'

export const LIQUIFYING = 'mekanism:liquifying'
/** 栄養 1 でできるペーストの量（mB） */
const PASTE = 50

/** 本体の食べ物。栄養の値 → ID（Minecraft 1.20.1） */
const FOODS: Readonly<Record<number, string>> = {
  1: 'beetroot dried_kelp potato pufferfish tropical_fish',
  2: 'chicken cod cookie glow_berries melon_slice mutton poisonous_potato salmon spider_eye sweet_berries',
  3: 'beef carrot porkchop rabbit',
  4: 'apple chorus_fruit enchanted_golden_apple golden_apple rotten_flesh',
  5: 'baked_potato bread cooked_cod cooked_rabbit',
  6: 'beetroot_soup cooked_chicken cooked_mutton cooked_salmon golden_carrot honey_bottle mushroom_stew suspicious_stew',
  8: 'cooked_beef cooked_porkchop pumpkin_pie',
  10: 'rabbit_stew',
}

export const FOOD_RECIPES: readonly ProcessingRecipe[] = Object.entries(FOODS).flatMap(([n, ids]) =>
  ids.split(' ').map((id): ProcessingRecipe => ({
    id: `mekanism:liquifier/minecraft/${id}`, type: LIQUIFYING, items: [`minecraft:${id}`], tags: [], ingredients: [{ items: [`minecraft:${id}`], tags: [] }], measured: { counts: [1] }, duration: 0, results: [],
    flux: { inputs: [], outputs: [{ kind: 'fluid', id: 'mekanism:nutritional_paste', amount: Number(n) * PASTE }] },
  })),
)

/** 栄養の値が分からない物か。ほかの Mod の物は、食べ物かどうかも分からない */
export const unknownFood = (type: string, item: string): boolean => type === LIQUIFYING && !item.startsWith('minecraft:')

/** レシピに、食べ物からペーストを作る分を足す */
export const withFoods = (book: RecipeBook): RecipeBook => ({ ...book, recipes: [...book.recipes, ...FOOD_RECIPES] })
