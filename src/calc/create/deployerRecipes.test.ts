// デプロイヤーが使うレシピ（docs/create-throughput.md の TP-DEPLOYER-RECIPE。#308）
import { describe, expect, it } from 'vitest'
import type { ProcessingRecipe, RecipeBook } from '../../io/modpack/recipes'
import { deployerRecipe } from './deployerRecipes'

const deploying = (id: string, item: string, held: string): ProcessingRecipe => ({
  id,
  type: 'create:deploying',
  items: [item, held],
  tags: [],
  duration: 0,
  results: [{ item: 'x:out', count: 1, chance: 1 }],
  ingredients: [
    { items: [item], tags: [] },
    { items: [held], tags: [] },
  ],
})

const book = (...recipes: ProcessingRecipe[]): RecipeBook => ({ recipes, scriptsChangeRecipes: false, itemTags: {} })

describe('deployerRecipe', () => {
  it('[TP-DEPLOYER-RECIPE] 合うレシピが2つ以上なら、並びによらず ID の名前順で最初のものを使い、仮定の文を付ける。組み立て工程を渡さなければ探さない', () => {
    const a = deploying('x:a', 'minecraft:stone', 'minecraft:stick')
    const z = deploying('x:z', 'minecraft:stone', 'minecraft:stick')
    for (const b of [book(a, z), book(z, a)]) {
      const pick = deployerRecipe('minecraft:stone', 'minecraft:stick', b, '6.0')
      expect(pick?.recipe.id).toBe('x:a')
      expect(pick?.tie).toBe('デプロイヤーの下の物 minecraft:stone と手の物 minecraft:stick に合うレシピが 2 つあるので、ID の名前順で最初の x:a を使った')
    }
    expect(deployerRecipe('minecraft:stone', 'minecraft:stick', book(a), '6.0')).toEqual({ kind: 'deploying', recipe: a, tie: null, varies: [] })
    expect(deployerRecipe('minecraft:dirt', 'minecraft:stick', book(a), '6.0')).toBeNull()
  })

  it('[TP-DEPLOYER-RECIPE][TP-RECIPE-ORDER] Modpack に順を決める値があれば、ゲームがレシピを探す順で最初のもの', () => {
    // 表の大きさ 16 では b:x（入れ物 6）が a:x（7）より先
    const a = deploying('a:x', 'minecraft:stone', 'minecraft:stick')
    const b = deploying('b:x', 'minecraft:stone', 'minecraft:stick')
    const ordered: RecipeBook = { ...book(a, b), order: { minecraft: '1.21.1', kubejs: false, files: 10 } }
    const pick = deployerRecipe('minecraft:stone', 'minecraft:stick', ordered, '6.0')
    expect(pick?.recipe.id).toBe('b:x')
    expect(pick?.tie).toBe('デプロイヤーの下の物 minecraft:stone と手の物 minecraft:stick に合うレシピが 2 つあるので、ゲームがレシピを探す順で最初の b:x を使った')
  })
})
