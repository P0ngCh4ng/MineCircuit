// どのレシピになるかがサーバーの起動ごとに変わりうる機械（docs/create-throughput.md の TP-RECIPE-VARIES・TP-BASIN-ORDER。#376）
import { describe, expect, it } from 'vitest'
import { blueprintFixture, type BlueprintFixture } from '../../../tests/fixtures/blueprintFixture'
import type { Vec3 } from '../../domain/vec3'
import type { CraftingIngredient, ProcessingRecipe, RecipeBook, RecipeOrderInfo } from '../../io/modpack/recipes'
import { AssumptionLog } from '../assumptionLog'
import type { VirtualPort } from '../virtualPort'
import { basinOrder } from './basinOrder'
import { traceItemPaths } from './createItemPath'
import { recipeTypeId, type CreateRecipeKind } from './createRecipeTypes'

const COBBLE = 'minecraft:cobblestone'
const SAND = 'minecraft:sand'

const ing = (...ids: string[]): CraftingIngredient => ({
  items: ids.filter((i) => !i.startsWith('#')),
  tags: ids.filter((i) => i.startsWith('#')).map((t) => t.slice(1)),
})

function recipe(id: string, type: CreateRecipeKind, ingredients: CraftingIngredient[], result: string, extra: Partial<ProcessingRecipe> = {}): ProcessingRecipe {
  return {
    id,
    type: recipeTypeId(type),
    items: ingredients.flatMap((i) => i.items),
    tags: ingredients.flatMap((i) => i.tags),
    duration: 100,
    results: [{ item: result, count: 1, chance: 1 }],
    ingredients,
    ...extra,
  }
}

const V118: RecipeOrderInfo = { minecraft: '1.18.2', kubejs: false, files: 1000 }
const v121 = (kubejs: boolean, ids: string[]): RecipeOrderInfo => ({ minecraft: '1.21.1', kubejs, files: 1000, ids })
const SCRIPTS = { files: 1, added: 1, removed: 0, replaced: 0, unsupported: [], errors: [], failed: null }

const book = (order: RecipeOrderInfo | undefined, recipes: ProcessingRecipe[], extra: Partial<RecipeBook> = {}): RecipeBook => ({
  recipes,
  scriptsChangeRecipes: false,
  itemTags: { 't:stones': [COBBLE, 'minecraft:stone'], 't:only_cobble': [COBBLE] },
  ...(order ? { order } : {}),
  ...extra,
})

let ports = 0
const port = (pos: Vec3, item: string): VirtualPort => ({
  id: `p${++ports}`,
  pos,
  pluginId: 'create-stress',
  kind: 'item-input',
  params: { rate: 0.1 },
  items: { item },
})

function trace(fx: BlueprintFixture, inputs: VirtualPort[], speeds: Record<string, number>, recipes: RecipeBook) {
  const log = new AssumptionLog()
  const result = traceItemPaths(inputs, {
    bp: fx.toBlueprint(),
    recipes,
    log,
    rpmAt: (pos) => speeds[pos.join(',')] ?? 0,
    bulkPressing: false,
    bulkCutting: false,
    extractionTimer: 8,
  })
  return { result, notes: log.list().map((a) => a.message) }
}

const mixer = () =>
  blueprintFixture({ size: [1, 4, 1] })
    .place([0, 1, 0], 'create:basin')
    .place([0, 3, 0], 'create:mechanical_mixer')
const mix = (items: string[], recipes: RecipeBook) => trace(mixer(), items.map((i) => port([0, 1, 0], i)), { '0,3,0': 64 }, recipes)

const lava = recipe('a:lava', 'mixing', [ing(COBBLE)], 'x', { results: [], fluidResults: ['minecraft:lava'] })
const blackstone = recipe('b:blackstone', 'mixing', [ing(COBBLE)], 'minecraft:blackstone')

describe('[TP-RECIPE-VARIES] 問題に載せる', () => {
  it('1.18.2 のベイスンで材料の数が同じなら、機械の位置に警告を1つ。仮定の文も残る', () => {
    const { result, notes } = mix([COBBLE, COBBLE], book(V118, [lava, blackstone]))
    expect(result.issues.filter((i) => i.severity === 'warning')).toEqual([
      {
        pos: [0, 1, 0],
        severity: 'warning',
        message:
          'minecraft:cobblestone に合うレシピが2つあり、どれになるかはサーバーを起動するたびに変わることがあります（minecraft:lava / minecraft:blackstone）。1つを残してほかのレシピを消すか、材料を変えてください。',
      },
    ])
    expect(notes).toContain(
      'ミキサーの材料 minecraft:cobblestone に合うレシピが 2 つあり、材料の数が最も多い（1 個）ものが 2 つあるので、ID の名前順で最初の a:lava を使った（ゲームが探す順が分からない：ベイスンは、サーバーを起動するたびに変わる順で探す）',
    )
  })

  it('できる物が同じ・候補が1つ・条件に合うものが1つ・版が分からないなら載せない', () => {
    const none = (...recipes: ProcessingRecipe[]) => expect(mix([COBBLE], book(V118, recipes)).result.issues).toEqual([])
    none(blackstone, { ...blackstone, id: 'c:blackstone' })
    none(blackstone)
    none(blackstone, { ...lava, heat: 'superheated' })
    expect(mix([COBBLE], book(undefined, [lava, blackstone])).result.issues).toEqual([])
    expect(mix([COBBLE], book({ ...V118, minecraft: '1.20.1' }, [lava, blackstone])).result.issues).toEqual([])
  })

  it('届いた物だけではそろわないレシピどうしは、ほかの材料で決まるので載せない', () => {
    const recipes = [recipe('a:1', 'mixing', [ing(COBBLE), ing(SAND)], 'a:1'), recipe('a:2', 'mixing', [ing(COBBLE), ing('minecraft:dirt')], 'a:2')]
    expect(mix([COBBLE], book(V118, recipes)).result.issues).toEqual([])
    expect(mix([COBBLE, SAND], book(V118, recipes)).result.issues).toEqual([])
  })

  it('2種類以上の物が届くベイスンでも、そろうレシピどうしなら載せる。材料を取り合わないレシピは載せない', () => {
    const both = [ing(COBBLE), ing(SAND)]
    const { result } = mix([COBBLE, SAND], book(V118, [recipe('a:1', 'mixing', both, 'a:1'), recipe('a:2', 'mixing', both, 'a:2')]))
    expect(result.issues.map((i) => i.message.split(' ')[0])).toEqual([COBBLE, SAND])
    const apart = [recipe('a:1', 'mixing', [ing(COBBLE)], 'a:1'), recipe('a:2', 'mixing', [ing(SAND)], 'a:2')]
    expect(mix([COBBLE, SAND], book(V118, apart)).result.issues).toEqual([])
  })

  it('1.21.1 の KubeJS で、表の同じ入れ物に入るレシピどうし。扇風機・プレス・クラフターでも載せる', () => {
    // `an` と `c0` は String.hashCode が同じなので、いつも同じ入れ物に入る
    const pair = (type: CreateRecipeKind, ...results: string[]) => results.map((r, i) => recipe(`t:${type}_${i === 0 ? 'an' : 'c0'}`, type, [ing(COBBLE)], r))
    const files = (recipes: ProcessingRecipe[]) => book(v121(true, recipes.map((r) => r.id)), recipes, { scripts: SCRIPTS })
    const press = blueprintFixture({ size: [1, 3, 1] }).place([0, 0, 0], 'create:depot').place([0, 2, 0], 'create:mechanical_press')
    const pressed = trace(press, [port([0, 0, 0], COBBLE)], { '0,2,0': 64 }, files(pair('pressing', 'a:1', 'a:2'))).result.issues
    expect(pressed).toMatchObject([{ pos: [0, 2, 0], severity: 'warning' }])
    const crafting = pair('mechanical_crafting', 'a:1', 'a:2').map((r) => ({ ...r, grid: { rows: [[ing(COBBLE)]], ingredients: [], mirrored: true } }))
    const crafter = blueprintFixture({ size: [1, 2, 1] })
      .place([0, 1, 0], 'create:mechanical_crafter', { facing: 'south', pointing: 'down' })
      .place([0, 0, 0], 'create:depot')
    const crafted = trace(crafter, [port([0, 1, 0], COBBLE)], { '0,1,0': 64 }, files(crafting)).result.issues
    expect(crafted).toMatchObject([{ pos: [0, 1, 0], message: expect.stringContaining('メカニカルクラフターの材料の並びに合うレシピが2つあり') as string }])
  })
})

describe('[TP-BASIN-ORDER][TP-RECIPE-VARIES] basinOrder', () => {
  const ids = (list: readonly ProcessingRecipe[]) => list.map((r) => r.id)
  const all = [lava, blackstone]
  // ファイルの表の順は b:blackstone → a:lava（下で確かめる）
  const more = recipe('z:more', 'mixing', [ing(COBBLE), ing(COBBLE)], 'a:more')

  it('Modpack がない・候補が1つなら、材料の多い順だけ', () => {
    expect(basinOrder(null, [lava, more], [COBBLE])).toEqual({ recipes: [more, lava], known: false, reason: null, varies: [] })
    expect(basinOrder(book(V118, all), [], [COBBLE])).toMatchObject({ recipes: [], varies: [] })
    expect(basinOrder(book(V118, all), [lava, more], [COBBLE])).toMatchObject({ recipes: [more, lava], varies: [] })
  })

  it('1.21.1 で材料の組が同じなら、レシピの表の順で決まる。タグは中身で比べる', () => {
    const tagged = { ...blackstone, ingredients: [ing('#t:only_cobble')] }
    const few = recipe('a:few', 'mixing', [], 'a:few')
    const b = book(v121(false, ids(all)), all)
    const order = basinOrder(b, [few, lava, tagged], [COBBLE])
    expect(order).toMatchObject({ known: true, varies: [] })
    expect(ids(order.recipes)).toEqual(['b:blackstone', 'a:lava', 'a:few'])
    // 並びを読めないレシピは、材料の ID とタグで比べる
    expect(basinOrder(b, all.map((r) => ({ ...r, ingredients: undefined })), [COBBLE]).known).toBe(true)
  })

  it('1.21.1 で材料の組が違えば変わりうる。組の中の順が決まるなら、その最初のものだけが候補', () => {
    const stones = recipe('c:stones', 'mixing', [ing('#t:stones')], 'a:stones')
    const list = [...all, stones]
    const order = basinOrder(book(v121(false, ids(list)), list), list, [COBBLE])
    expect(order).toMatchObject({ known: false, reason: 'ベイスンは、材料の組が違うレシピを、サーバーを起動するたびに変わりうる順で探す' })
    expect(ids(order.varies)).toEqual(['b:blackstone', 'c:stones'])
    expect(ids(order.recipes)).toEqual(['a:lava', 'b:blackstone', 'c:stones'])
    // 液体の材料が違うのも、組が違う
    const wet = (id: string, fluid: string, tags: string[] = []) => ({ ...lava, id, fluidIngredients: [{ fluids: [fluid], fluidTags: tags }] })
    const fluids = [wet('a:1', 'minecraft:water'), wet('a:2', 'minecraft:water', ['t:unknown'])]
    expect(ids(basinOrder(book(v121(false, ids(fluids)), fluids), fluids, [COBBLE]).varies)).toEqual(['a:1', 'a:2'])
    // 作業台のレシピのマスの空きも、材料の1つに数える
    const grid = (id: string, second: CraftingIngredient | null): ProcessingRecipe => ({ ...lava, id, grid: { rows: [[ing(COBBLE), second], [ing(COBBLE), ing(COBBLE)]], ingredients: [], mirrored: true } })
    const cells = [grid('a:full', ing(COBBLE)), grid('a:gap', null)]
    expect(ids(basinOrder(book(v121(false, ids(cells)), cells), cells, [COBBLE]).varies)).toEqual(['a:full', 'a:gap'])
  })

  it('1.21.1 の KubeJS：組の中で変わりうるものは、その全部が候補。順が分からない組も全部', () => {
    const [an, c0] = [recipe('t:an', 'mixing', [ing(COBBLE)], 'a:1'), recipe('t:c0', 'mixing', [ing(COBBLE)], 'a:2')]
    const stones = recipe('c:stones', 'mixing', [ing('#t:stones')], 'a:3')
    const list = [an, c0, stones]
    const b = book(v121(true, ids(list)), list, { scripts: SCRIPTS })
    expect(ids(basinOrder(b, [an, c0], [COBBLE]).varies)).toEqual(['t:an', 't:c0'])
    expect(ids(basinOrder(b, list, [COBBLE]).varies)).toEqual(['c:stones', 't:an', 't:c0'])
    // スクリプトが ID を決めずに足したレシピは、ゲームでの順が分からない
    const own = recipe('kubejs:script/a/1', 'mixing', [ing(COBBLE)], 'a:4')
    expect(basinOrder(b, [an, own], [COBBLE])).toMatchObject({ known: false, varies: [] })
    expect(ids(basinOrder(b, [an, own, stones], [COBBLE]).varies)).toEqual(['c:stones', 'kubejs:script/a/1', 't:an'])
  })
})
