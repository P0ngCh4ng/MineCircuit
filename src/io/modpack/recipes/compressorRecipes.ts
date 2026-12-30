// Compressor（Fabric）が起動のときに作るレシピ（TP-RECIPE-RUNTIME。#376）。jar にレシピのファイルはない。
// 同じブロック 9 個（3×3）を1つに圧縮し、1つから 9 個に戻す。8 段まで。0.2.0 をゲームに入れて、読み込まれたレシピで確かめた。

import type { RecipeFormat, RuntimeRecipeContext, RuntimeRecipeFiles } from './recipeFormat'

const MATERIALS = ['andesite', 'basalt', 'blackstone', 'cobbled_deepslate', 'cobblestone', 'deepslate', 'diorite', 'dirt', 'end_stone', 'granite', 'gravel', 'netherrack', 'sand', 'stone']
const LEVELS = ['', 'double_', 'triple_', 'quadruple_', 'quintuple_', 'sextuple_', 'septuple_', 'octuple_']

function runtime({ modVersions }: RuntimeRecipeContext): RuntimeRecipeFiles {
  const recipes: Record<string, unknown> = {}
  if (modVersions.compressor === undefined) return { recipes, itemTags: {} }
  for (const material of MATERIALS) {
    LEVELS.forEach((level, i) => {
      const block = `compressor:${level}compressed_${material}`
      const before = i === 0 ? `minecraft:${material}` : `compressor:${LEVELS[i - 1]}compressed_${material}`
      recipes[block] = { type: 'minecraft:crafting_shaped', pattern: ['###', '###', '###'], key: { '#': { item: before } }, result: { item: block } }
      recipes[`${block}_sl`] = { type: 'minecraft:crafting_shapeless', ingredients: [{ item: block }], result: { item: before, count: 9 } }
    })
  }
  return { recipes, itemTags: {} }
}

export const COMPRESSOR_RECIPES: RecipeFormat = { namespace: 'compressor', types: [], read: () => null, runtime }
