// ゲームがレシピを探す順（docs/create-throughput.md の TP-RECIPE-ORDER。#324）
import { describe, expect, it } from 'vitest'
import type { ProcessingRecipe, RecipeBook, RecipeOrderInfo } from '../io/modpack/recipes'
import {
  MIN_TREEIFY_CAPACITY,
  compareResourceLocations,
  gameRecipeOrder,
  hashMapBucket,
  hashMapCapacity,
  javaHashMapOrder,
  javaStringHash,
  largestBucket,
  orderChoiceText,
  recipeFileReadOrder,
  resourceLocationHash,
  recipeTableVersion,
  RecipeVariesIssues,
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
    expect(gameRecipeOrder(null, [a])).toEqual({ recipes: [a], known: true, reason: null, varies: [] })
    expect(gameRecipeOrder(book(undefined), [])).toEqual({ recipes: [], known: true, reason: null, varies: [] })
    const none = gameRecipeOrder(book(undefined), [b, a])
    expect(none).toEqual({ recipes: [a, b], known: false, reason: null, varies: [] })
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

  it('[TP-RECIPE-ORDER] 1.20.1 の KubeJS は、レシピのイベントを受け取るスクリプトがあるときだけ、種類ごとの表を作り直す', () => {
    const all = Array.from({ length: 1000 }, (_, i) => `x:r${i}`)
    const info: RecipeOrderInfo = { minecraft: '1.20.1', kubejs: true, files: 1002, ids: [...all, a.id, b.id] }
    const scripts = { files: 1, added: 0, removed: 0, replaced: 0, unsupported: [], errors: [], failed: null }
    // レシピのファイル全部の表（KubeJS なしと同じ）
    const files = ['pack:milling/b', 'pack:milling/a']
    expect(ids(gameRecipeOrder(book({ ...info, kubejs: false }), [a, b]))).toEqual(files)
    expect(ids(gameRecipeOrder(book(info), [a, b]))).toEqual(files)
    expect(ids(gameRecipeOrder(book(info, [], { scripts }), [a, b]))).toEqual(files)
    // 種類ごとの表
    expect(ids(gameRecipeOrder(book(info, [a, b], { scripts: { ...scripts, recipeHandlers: 1 } }), [b, a]))).toEqual(['pack:milling/a', 'pack:milling/b'])
    expect(gameRecipeOrder(book(info, [a, b], { scriptsChangeRecipes: true }), [a, b]).known).toBe(false)
  })

  it('[TP-RECIPE-ORDER] Create Slice & Dice があれば、すべてのレシピの表の並び。数のはばで大きさが変わるなら分からない', () => {
    const info: RecipeOrderInfo = { minecraft: '1.20.1', kubejs: true, files: 1500, reindexed: 10 }
    const many = Array.from({ length: 1000 }, (_, i) => recipe(`x:r${i}`))
    expect(ids(gameRecipeOrder(book(info, many), [b, a]))).toEqual(ids(gameRecipeOrder(book({ minecraft: '1.20.1', kubejs: false, files: 1000 }), [b, a])))
    expect(gameRecipeOrder(book(info, many), [a, b]).known).toBe(true)
    expect(gameRecipeOrder(book({ ...info, files: 1530 }, many), [a, b]).reason).toBe('Create Slice & Dice が一覧を作り直すときの、レシピの数が分からない')
    const scripts = { files: 1, added: 30, removed: 0, replaced: 0, unsupported: [], errors: [], failed: null }
    expect(gameRecipeOrder(book(info, many, { scripts }), [a, b]).known).toBe(false)
    expect(gameRecipeOrder(book(info, many, { scriptsChangeRecipes: true }), [a, b]).reason).toBe('KubeJS のスクリプトを動かしていないので、レシピの数が分からない')
  })

  it('[TP-RECIPE-ORDER] 順が分からなければ名前順にして、理由を付ける', () => {
    const reason = (info: RecipeOrderInfo, list: ProcessingRecipe[], extra: Partial<RecipeBook> = {}) =>
      gameRecipeOrder(book(info, [], extra), list).reason
    expect(reason({ minecraft: null, kubejs: false, files: 10 }, [a, b])).toBe('Minecraft の版が分からない')
    expect(reason(v118(null), [a, b])).toBe('Minecraft 本体の jar を読めていないので、レシピの数が分からない')
    expect(reason({ minecraft: '1.20.4', kubejs: false, files: 10 }, [a, b])).toBe('Minecraft 1.20.4 の順は調べていない')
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
    const sameReason = 'a:z と x:a が表の同じ入れ物に入り、その中の順が分からない（レシピのファイルの ID が分からない）'
    expect(same).toMatchObject({ known: false, reason: sameReason })
    expect(orderChoiceText(same)).toBe(`ID の名前順で最初の a:z を使った（ゲームが探す順が分からない：${sameReason}）`)
    expect(ids(unknownOrder([b, a], 'x'))).toEqual(['pack:milling/a', 'pack:milling/b'])
  })
})

/** HashMap.hash の値 */
const spread = (id: string) => {
  const h = resourceLocationHash(id)
  return (h ^ (h >>> 16)) | 0
}
/** `${prefix}${i}` のうち、spread & mask が value になる最初の n 個 */
const colliding = (prefix: string, mask: number, value: number, n: number) => {
  const out: string[] = []
  for (let i = 0; out.length < n; i++) if ((spread(`${prefix}${i}`) & mask) === value) out.push(`${prefix}${i}`)
  return out
}
const fillers = (prefix: string, n: number) => Array.from({ length: n }, (_, i) => `${prefix}${i}`)
/** 全部を入れた表の並びの中で、keys が出てくる順 */
const orderOf = (all: string[], keys: string[]) => {
  const set = new Set(keys)
  return javaHashMapOrder(all).filter((k) => set.has(k))
}

describe('Java の HashMap を作り直す（#334）', () => {
  // 期待する並びは、同じキーを JDK 17 と JDK 21 の HashMap に入れて keySet() で並べたもの（どちらも同じ）
  it('[TP-RECIPE-ORDER] 同じ入れ物の中は入れた順。表を大きくして分けても順は残る', () => {
    const keys = colliding('t:k', 15, 3, 12)
    expect(javaHashMapOrder(keys).map((k) => keys.indexOf(k))).toEqual([6, 7, 8, 9, 10, 11, 0, 1, 2, 3, 4, 5])
    // 同じキーは1つ
    expect(javaHashMapOrder(['a:x', 'a:x', 'b:y'])).toHaveLength(2)
  })

  it('[TP-RECIPE-ORDER] 9 つ以上集まった入れ物は木にし、表を大きくして分けると戻す', () => {
    const tree = colliding('t:c', 255, 7, 14)
    expect(orderOf([...fillers('f:filler/', 40), ...tree, ...fillers('g:more/', 400)], tree)).toEqual([
      't:c2110', 't:c1384', 't:c1021', 't:c1142', 't:c1263', 't:c2231', 't:c2473',
      't:c2594', 't:c2352', 't:c1780', 't:c2990', 't:c2077', 't:c2198', 't:c3044',
    ])
  })

  it('[TP-RECIPE-ORDER] 同じハッシュのキーは、木の中で ResourceLocation の大小で並べる', () => {
    const same = Array.from({ length: 16 }, (_, i) => `t:${[0, 1, 2, 3].map((b) => ['Aa', 'BB'][(i >> b) & 1]).join('')}`)
    expect(new Set(same.map(resourceLocationHash)).size).toBe(1)
    expect(orderOf([...fillers('f:filler/', 60), ...same, ...fillers('g:more/', 300)], same)).toEqual([
      't:BBAaAaAa', 't:AaBBAaAa', 't:AaAaAaAa', 't:BBAaAaBB', 't:BBBBAaAa', 't:BBAaBBBB', 't:AaAaBBAa', 't:AaAaBBBB',
      't:BBAaBBAa', 't:AaBBBBAa', 't:AaBBBBBB', 't:AaBBAaBB', 't:BBBBBBAa', 't:BBBBBBBB', 't:BBBBAaBB', 't:AaAaAaBB',
    ])
  })

  it('[TP-RECIPE-ORDER] 木にした入れ物と、表を大きくして分ける入れ物が混ざる', () => {
    const a = colliding('a:x', 63, 9, 10)
    const b = colliding('b:y', 63, 9, 10)
    const c = colliding('c:z', 1023, 9, 12)
    const all = [...a, ...fillers('f:f', 30), ...b, ...fillers('g:g', 200), ...c, ...fillers('h:h', 2000)]
    expect(orderOf(all, [...a, ...b, ...c])).toEqual([
      'c:z37928', 'c:z185', 'c:z32239', 'a:x403', 'a:x425', 'b:y306', 'b:y328', 'c:z36718',
      'c:z26908', 'c:z33207', 'b:y405', 'a:x106', 'b:y427', 'a:x128', 'b:y449', 'c:z35509',
      'c:z36839', 'c:z33328', 'b:y504', 'a:x205', 'b:y526', 'a:x227', 'a:x249', 'b:y108',
      'c:z37807', 'c:z32118', 'c:z33449', 'a:x304', 'a:x326', 'a:x348', 'b:y207', 'b:y229',
    ])
  })

  it('ResourceLocation の大小は path、同じなら namespace。ファイルを読む順は <path>.json で比べる', () => {
    expect(compareResourceLocations('b:a', 'a:b')).toBeLessThan(0)
    expect(compareResourceLocations('b:a', 'a:a')).toBeGreaterThan(0)
    expect(compareResourceLocations('stone', 'minecraft:stone')).toBe(0)
    // `-` は `.` より小さいので、x-y.json が x.json より先
    expect(recipeFileReadOrder(['a:x', 'a:x-y', 'b:a', 'a:x'])).toEqual(['b:a', 'a:x-y', 'a:x'])
  })

  it('1つの入れ物に入るキーのいちばん多い数', () => {
    expect(largestBucket([], 16)).toBe(0)
    expect(largestBucket(['t:a', ...colliding('t:k', 15, 3, 5)], 16)).toBe(5)
  })
})

describe('gameRecipeOrder（同じ入れ物の中の順。#334）', () => {
  it('[TP-RECIPE-ORDER] KubeJS がなく、レシピのファイルの ID が分かれば、同じ入れ物の中の順も決まる', () => {
    // 表の大きさ 16 で a:z と x:a は同じ入れ物（9）。ファイルを読む順は recipes/a.json（x:a）が先
    const info: RecipeOrderInfo = { minecraft: '1.18.2', kubejs: false, files: 2, ids: ['a:z', 'x:a'] }
    const r = gameRecipeOrder(book(info), [recipe('a:z'), recipe('x:a')])
    expect(r).toMatchObject({ known: true, reason: null })
    expect(ids(r)).toEqual(['x:a', 'a:z'])
    // 2回目は覚えた並びを使う
    expect(ids(gameRecipeOrder(book(info), [recipe('a:z'), recipe('x:a')]))).toEqual(['x:a', 'a:z'])
    // 木にした入れ物も決まる
    const tree = colliding('t:c', 255, 7, 14)
    const all = [...fillers('f:filler/', 40), ...tree, ...fillers('g:more/', 400)]
    const big: RecipeOrderInfo = { minecraft: '1.21.1', kubejs: false, files: all.length, ids: all }
    const expected = orderOf(recipeFileReadOrder(all), tree)
    expect(ids(gameRecipeOrder(book(big), tree.map((id) => recipe(id))))).toEqual(expected)
  })

  it('[TP-RECIPE-ORDER] レシピのファイルの一覧にないレシピがあれば、順は分からない', () => {
    const info: RecipeOrderInfo = { minecraft: '1.18.2', kubejs: false, files: 1, ids: ['a:z'] }
    expect(gameRecipeOrder(book(info), [recipe('a:z'), recipe('x:a')])).toMatchObject({
      known: false,
      reason: 'x:a がレシピのファイルの一覧にない',
    })
  })

  it('[TP-RECIPE-ORDER] KubeJS があれば、同じ入れ物の中の順は分からない（理由を付ける）', () => {
    const two = [recipe('x:a'), recipe('a:z')]
    const v121: RecipeOrderInfo = { minecraft: '1.21.1', kubejs: true, files: 2, ids: ['a:z', 'x:a'] }
    expect(gameRecipeOrder(book(v121), two).reason).toBe(
      'a:z と x:a が表の同じ入れ物に入り、その中の順が分からない（KubeJS は表を空にして、並列に集めたレシピを入れ直すので、入れた順が決まらない）',
    )
    const v118: RecipeOrderInfo = { minecraft: '1.18.2', kubejs: true, files: 2, ids: ['a:z', 'x:a'] }
    expect(gameRecipeOrder(book(v118, two), two).reason).toBe(
      'a:z と x:a が表の同じ入れ物に入り、その中の順が分からない（KubeJS は、すべてのレシピの表（読まない種類も入るので、数が分からない）の並びで入れ直すので、入れた順が分からない）',
    )
  })

  it(`[TP-RECIPE-ORDER] 表が ${MIN_TREEIFY_CAPACITY} より小さく、1つの入れ物に 9 つ以上集まるなら、表の大きさが変わるので分からない`, () => {
    const keys = colliding('t:k', 15, 3, 9)
    const info: RecipeOrderInfo = { minecraft: '1.21.1', kubejs: true, files: keys.length, ids: keys }
    expect(gameRecipeOrder(book(info), [recipe(keys[0]!), recipe(keys[1]!)]).reason).toBe(
      '表の1つの入れ物に 9 つ以上集まり、入れた順で表の大きさが変わる',
    )
  })
})

describe('起動ごとに変わりうる順（TP-RECIPE-VARIES）', () => {
  // `an` と `c0` は String.hashCode が同じなので、いつも同じ入れ物に入る
  const [an, c0, bAn, bC0] = ['p:an', 'p:c0', 'p:an_an', 'p:an_c0'].map((id) => recipe(id)) as [ProcessingRecipe, ProcessingRecipe, ProcessingRecipe, ProcessingRecipe]
  const scripts = { files: 1, added: 2, removed: 0, replaced: 0, unsupported: [], errors: [], failed: null }
  const v121 = (files: string[]): RecipeOrderInfo => ({ minecraft: '1.21.1', kubejs: true, files: 3000, ids: files })

  it('[TP-RECIPE-VARIES] 1.21.1 の KubeJS：同じ入れ物の、ファイルどうし・スクリプトどうしは変わる。ファイルとスクリプトなら、ファイルが先', () => {
    const both = gameRecipeOrder(book(v121(['p:an', 'p:c0']), [], { scripts }), [c0, an])
    expect(both.known).toBe(false)
    expect(both.varies.map((r) => r.id)).toEqual(['p:an', 'p:c0'])
    expect(gameRecipeOrder(book(v121([]), [], { scripts }), [c0, an]).varies).toHaveLength(2)
    const mixed = gameRecipeOrder(book(v121(['p:c0']), [], { scripts }), [an, c0])
    expect(mixed).toMatchObject({ known: true, reason: null, varies: [] })
    expect(ids(mixed)).toEqual(['p:c0', 'p:an'])
    // ファイルが2つ以上なら、その中で変わる
    const three = gameRecipeOrder(book(v121(['p:an_an', 'p:c0_an']), [], { scripts }), [bAn, bC0, recipe('p:c0_an')])
    expect(three.varies.map((r) => r.id)).toEqual(['p:an_an', 'p:c0_an'])
  })

  it('[TP-RECIPE-VARIES] 1.18.2 の KubeJS・ID の一覧がない・レシピを変えるスクリプトがないなら、分からないだけ', () => {
    const only = (order: RecipeOrderInfo, extra: Partial<RecipeBook> = { scripts }) =>
      expect(gameRecipeOrder(book(order, [an, c0], extra), [an, c0])).toMatchObject({ known: false, varies: [], reason: expect.stringContaining('同じ入れ物') as string })
    only({ ...v121(['p:an', 'p:c0']), minecraft: '1.18.2' })
    only({ minecraft: '1.21.1', kubejs: true, files: 3000 })
    only(v121(['p:an', 'p:c0']), {})
    only(v121(['p:an', 'p:c0']), { scripts: { ...scripts, added: 0 } })
  })

  it('一覧の作り方を調べてある版', () => {
    expect(['1.18.2', '1.21', '1.21.1', '1.21.2', '1.20.1', '2.18', null, undefined].map(recipeTableVersion)).toEqual(['1.18', '1.21.1', '1.21.1', null, '1.20.1', null, null, null])
  })

  it('[TP-RECIPE-VARIES] 問題：できる物が違うときだけ、同じ機械・同じ材料で1つ。できる物の書き方', () => {
    const made = (id: string, results: ProcessingRecipe['results'], fluidResults?: string[]): ProcessingRecipe => ({ ...recipe(id), results, ...(fluidResults ? { fluidResults } : {}) })
    const x = made('a:x', [{ item: 'a:x', count: 2, chance: 1 }, { item: 'a:y', count: 1, chance: 0.125 }], ['a:lava'])
    const none = made('a:none', [])
    const issues = new RecipeVariesIssues()
    issues.add(undefined, 'a:in', [0, 0, 0])
    issues.add([x, { ...x, id: 'a:x2' }], 'a:in', [0, 0, 0])
    expect(issues.list()).toEqual([])
    issues.add([x, none], 'a:in', [0, 0, 0])
    issues.add([x, none], 'a:in', [0, 0, 0])
    issues.add([x, none], 'a:other', [0, 0, 0])
    expect(issues.list()).toHaveLength(2)
    expect(issues.list()[0]).toMatchObject({ pos: [0, 0, 0], severity: 'warning', message: expect.stringContaining('（a:x ×2・a:y（12.5%）・a:lava / なし）') as string })
  })
})
