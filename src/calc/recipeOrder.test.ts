// ゲームがレシピを探す順（docs/create-throughput.md の TP-RECIPE-ORDER。#324）
import { describe, expect, it } from 'vitest'
import type { ProcessingRecipe, RecipeBook, RecipeOrderInfo } from '../io/modpack/recipes'
import {
  gameRecipeOrder,
  hashMapBucket,
  hashMapCapacity,
  javaStringHash,
  orderChoiceText,
  resourceLocationHash,
  unknownOrder,
} from './recipeOrder'

const recipe = (id: string, type = 'create:milling'): ProcessingRecipe => ({ id, type, items: [], tags: [], duration: 0, results: [] })

const book = (order: RecipeOrderInfo | undefined, recipes: ProcessingRecipe[] = [], extra: Partial<RecipeBook> = {}): RecipeBook => ({
  recipes,
  scriptsChangeRecipes: false,
  itemTags: {},
  ...(order ? { order } : {}),
  ...extra,
})

const ids = (r: { recipes: ProcessingRecipe[] }) => r.recipes.map((x) => x.id)

describe('Java の HashMap の並び', () => {
  it('String.hashCode と ResourceLocation.hashCode', () => {
    expect(javaStringHash('')).toBe(0)
    expect(javaStringHash('hello')).toBe(99162322)
    // 桁あふれ（32bit）と、同じハッシュになる文字列
    expect(javaStringHash('Aa')).toBe(javaStringHash('BB'))
    expect(resourceLocationHash('minecraft:stone')).toBe((Math.imul(31, javaStringHash('minecraft')) + javaStringHash('stone')) | 0)
    // namespace がなければ minecraft
    expect(resourceLocationHash('stone')).toBe(resourceLocationHash('minecraft:stone'))
  })

  it('表の大きさは 16 から、数が 0.75 倍を超えるたびに倍。入れ物の番号は上位 16 bit を混ぜる', () => {
    expect([0, 12, 13, 24, 25, 1000].map(hashMapCapacity)).toEqual([16, 16, 32, 32, 64, 2048])
    expect(hashMapBucket(0x10001, 16)).toBe(0)
    expect(hashMapBucket(0x10002, 16)).toBe(3)
    expect(hashMapBucket(-1, 16)).toBe(0)
  })
})

describe('gameRecipeOrder', () => {
  const v118 = (files: number | null, kubejs = false): RecipeOrderInfo => ({ minecraft: '1.18.2', kubejs, files })
  const a = recipe('pack:milling/a')
  const b = recipe('pack:milling/b')

  it('[TP-RECIPE-ORDER] KubeJS がなければ、すべてのレシピのファイルの数で決まる表の並び。数で順が変わる', () => {
    // 表の大きさ 16 では a（1）が b（14）より先、2048 では b（478）が a（481）より先
    expect(ids(gameRecipeOrder(book(v118(12)), [b, a]))).toEqual(['pack:milling/a', 'pack:milling/b'])
    const big = gameRecipeOrder(book(v118(1000)), [a, b])
    expect(ids(big)).toEqual(['pack:milling/b', 'pack:milling/a'])
    expect(big).toMatchObject({ known: true, reason: null })
    expect(orderChoiceText(big)).toBe('ゲームがレシピを探す順で最初の pack:milling/b を使った')
    // 1.21.1 も同じ
    expect(ids(gameRecipeOrder(book({ minecraft: '1.21.1', kubejs: false, files: 1000 }), [a, b]))).toEqual(['pack:milling/b', 'pack:milling/a'])
  })

  it('[TP-RECIPE-ORDER] 1つ以下ならそのまま。Modpack に順を決める値がなければ名前順で、文は前のまま', () => {
    expect(gameRecipeOrder(null, [a])).toEqual({ recipes: [a], known: true, reason: null })
    expect(gameRecipeOrder(book(undefined), [])).toEqual({ recipes: [], known: true, reason: null })
    const none = gameRecipeOrder(book(undefined), [b, a])
    expect(none).toEqual({ recipes: [a, b], known: false, reason: null })
    expect(orderChoiceText(none)).toBe('ID の名前順で最初の pack:milling/a を使った')
    expect(orderChoiceText(none, '前の文')).toBe('前の文')
  })

  it('[TP-RECIPE-ORDER] 1.18.2 の KubeJS は、その種類のレシピの数で決まる種類ごとの表の並び', () => {
    const others = Array.from({ length: 998 }, (_, i) => recipe(`pack:milling/z${i}`))
    const small = book(v118(5000, true), [a, b, recipe('pack:pressing/x', 'create:pressing')])
    expect(ids(gameRecipeOrder(small, [b, a]))).toEqual(['pack:milling/a', 'pack:milling/b'])
    const big = book(v118(10, true), [a, b, ...others])
    expect(ids(gameRecipeOrder(big, [a, b]))).toEqual(['pack:milling/b', 'pack:milling/a'])
  })

  it('[TP-RECIPE-ORDER] 1.21.1 の KubeJS は、ファイルの数とスクリプトのあとの数の大きい方', () => {
    const info: RecipeOrderInfo = { minecraft: '1.21.1', kubejs: true, files: 12 }
    expect(ids(gameRecipeOrder(book(info), [b, a]))).toEqual(['pack:milling/a', 'pack:milling/b'])
    const scripts = { files: 1, added: 1000, removed: 2, replaced: 0, unsupported: [], errors: [], failed: null }
    expect(ids(gameRecipeOrder(book(info, [], { scripts }), [a, b]))).toEqual(['pack:milling/b', 'pack:milling/a'])
  })

  it('[TP-RECIPE-ORDER] 順が分からなければ名前順にして、理由を付ける', () => {
    const reason = (info: RecipeOrderInfo, list: ProcessingRecipe[], extra: Partial<RecipeBook> = {}) =>
      gameRecipeOrder(book(info, [], extra), list).reason
    expect(reason({ minecraft: null, kubejs: false, files: 10 }, [a, b])).toBe('Minecraft の版が分からない')
    expect(reason(v118(null), [a, b])).toBe('Minecraft 本体の jar を読めていないので、レシピの数が分からない')
    expect(reason({ minecraft: '1.20.1', kubejs: false, files: 10 }, [a, b])).toBe('Minecraft 1.20.1 の順は調べていない')
    expect(reason({ minecraft: '1.21.4', kubejs: false, files: 10 }, [a, b])).toBe('Minecraft 1.21.4 の順は調べていない')
    expect(reason({ minecraft: '2.0', kubejs: false, files: 10 }, [a, b])).toBe('Minecraft 2.0 の順は調べていない')
    expect(reason(v118(10, true), [a, b], { scriptsChangeRecipes: true })).toBe('KubeJS のスクリプトを動かしていないので、レシピの数が分からない')
    expect(reason(v118(10, true), [recipe('x:a', 'minecraft:crafting_shaped'), recipe('x:b', 'minecraft:crafting_shapeless')])).toBe(
      '作業台のレシピは、読まない種類（特別なレシピ）も同じ表に入るので、数が分からない',
    )
    expect(reason(v118(10), [a, recipe('kubejs:script/a/1')])).toBe(
      'kubejs:script/a/1 は KubeJS のスクリプトが ID を決めずに足したレシピで、ゲームでの ID（中身から作る）が分からない',
    )
    // 表の大きさ 16 では a:z と x:a が同じ入れ物（9）に入る
    const same = gameRecipeOrder(book(v118(10)), [recipe('x:a'), recipe('a:z')])
    expect(same).toMatchObject({ known: false, reason: 'a:z と x:a が表の同じ入れ物に入り、その中の順が分からない' })
    expect(orderChoiceText(same)).toBe('ID の名前順で最初の a:z を使った（ゲームが探す順が分からない：a:z と x:a が表の同じ入れ物に入り、その中の順が分からない）')
    expect(ids(unknownOrder([b, a], 'x'))).toEqual(['pack:milling/a', 'pack:milling/b'])
  })
})
