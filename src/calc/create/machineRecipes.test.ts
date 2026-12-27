// 機械が使うレシピの種類（docs/create-throughput.md「機械が使うレシピの種類」）と、ベイスンのレシピの選び方（#283）
import { describe, expect, it } from 'vitest'
import { blueprintFixture, state, type BlueprintFixture } from '../../../tests/fixtures/blueprintFixture'
import { nbt, type NbtCompound } from '../../domain/nbt'
import type { Vec3 } from '../../domain/vec3'
import type { CraftingIngredient, ProcessingRecipe, RecipeBook } from '../../io/modpack/recipes'
import { AssumptionLog } from '../assumptionLog'
import type { VirtualPort } from '../virtualPort'
import { letsMachineThrough } from './collision'
import { traceItemPaths, type ItemPathResult } from './createItemPath'
import { recipeTypeId, type CreateRecipeKind } from './createRecipeTypes'
import { chooseRecipe, sawPassPerMinute, sawPassTicks, sawTicks } from './createThroughput'
import {
  canCompress,
  craftingCells,
  DEFAULT_RECIPE_SETTINGS,
  ingredientCount,
  ingredientsSupplied,
  ingredientUses,
  machineRecipes,
  shareBasinItems,
  type RecipeSettings,
} from './machineRecipes'
import { matchCrafting } from './mechanicalCrafter'

const ing = (...ids: string[]): CraftingIngredient => ({
  items: ids.filter((i) => !i.startsWith('#')),
  tags: ids.filter((i) => i.startsWith('#')).map((t) => t.slice(1)),
})

function processing(id: string, type: CreateRecipeKind, ingredients: CraftingIngredient[], result: string | null, extra: Partial<ProcessingRecipe> = {}): ProcessingRecipe {
  return {
    id,
    type: recipeTypeId(type),
    items: [...new Set(ingredients.flatMap((i) => i.items))],
    tags: [...new Set(ingredients.flatMap((i) => i.tags))],
    duration: 0,
    results: result ? [{ item: result, count: 1, chance: 1 }] : [],
    ingredients,
    ...extra,
  }
}

function shaped(id: string, rows: (CraftingIngredient | null)[][], result: string, count = 1): ProcessingRecipe {
  const cells = rows.flat().filter((c): c is CraftingIngredient => c !== null)
  return {
    id,
    type: recipeTypeId('crafting_shaped'),
    items: [...new Set(cells.flatMap((c) => c.items))],
    tags: [...new Set(cells.flatMap((c) => c.tags))],
    duration: 0,
    results: [{ item: result, count, chance: 1 }],
    grid: { rows, ingredients: [], mirrored: true },
  }
}

function shapeless(id: string, ingredients: CraftingIngredient[], result: string): ProcessingRecipe {
  return {
    id,
    type: recipeTypeId('crafting_shapeless'),
    items: [...new Set(ingredients.flatMap((i) => i.items))],
    tags: [...new Set(ingredients.flatMap((i) => i.tags))],
    duration: 0,
    results: [{ item: result, count: 1, chance: 1 }],
    grid: { rows: null, ingredients, mirrored: true },
  }
}

function stonecutting(id: string, item: string, result: string, count = 1): ProcessingRecipe {
  return { id, type: 'minecraft:stonecutting', items: [item], tags: [], duration: 0, results: [{ item: result, count, chance: 1 }] }
}

const book = (...recipes: ProcessingRecipe[]): RecipeBook => ({ recipes, scriptsChangeRecipes: false, itemTags: { 'c:nuggets/iron': ['minecraft:iron_nugget'] } })

const NUGGET = ing('minecraft:iron_nugget')
const nine = shaped('minecraft:iron_ingot_from_nuggets', [[NUGGET, NUGGET, NUGGET], [NUGGET, NUGGET, NUGGET], [NUGGET, NUGGET, NUGGET]], 'minecraft:iron_ingot')

let portCount = 0
const port = (pos: Vec3, item: string, rate = 1): VirtualPort => ({
  id: `p${++portCount}`,
  pos,
  pluginId: 'create-stress',
  kind: 'item-input',
  params: { rate },
  items: { item },
})

function trace(
  fx: BlueprintFixture,
  ports: VirtualPort[],
  speeds: Record<string, number>,
  recipes: RecipeBook | null,
  recipeSettings?: RecipeSettings,
  bulkCutting = false,
): { result: ItemPathResult; log: AssumptionLog } {
  const log = new AssumptionLog()
  const result = traceItemPaths(ports, {
    bp: fx.toBlueprint(),
    recipes,
    log,
    rpmAt: (p) => speeds[p.join(',')] ?? null,
    bulkPressing: false,
    bulkCutting,
    ...(recipeSettings ? { recipeSettings } : {}),
  })
  return { result, log }
}

const at = (r: ItemPathResult, pos: string) => r.records.find((x) => x.pos.join(',') === pos)
const sinkOf = (r: ItemPathResult, pos: string, item: string) => at(r, pos)?.sinks.find((s) => s.item === item)?.rate ?? 0
const messages = (log: AssumptionLog) => log.list().map((a) => a.message)
const used = (r: ItemPathResult, pos: string) => at(r, pos)?.recipes[0]?.choice.recipe?.id

/** (0,1,0) のベイスン（下へ出す）と、2段上の機械。ベイスンの下 (0,0,0) はチェスト */
function basinRig(machine: 'create:mechanical_mixer' | 'create:mechanical_press', basinBe?: NbtCompound): BlueprintFixture {
  return blueprintFixture({ size: [4, 4, 1] })
    .place([0, 1, 0], 'create:basin', { facing: 'down' }, basinBe)
    .place([0, 3, 0], machine, machine === 'create:mechanical_press' ? { facing: 'north' } : {})
}
const speeds = { '0,3,0': 64 }

describe('機械が使うレシピの種類', () => {
  it('[TP-BASIN-CRAFTING] 作業台のレシピのマス：形のあるものは空きの行と列を除いた並び（空きも数える）。形のないものは材料。並びがなければ空', () => {
    const x = ing('minecraft:stone')
    expect(craftingCells(shaped('a:1', [[null, null, null], [null, x, x], [null, x, x]], 'b'))).toEqual([x, x, x, x])
    expect(craftingCells(shaped('a:2', [[x, null], [null, x]], 'b'))).toEqual([x, null, null, x])
    // 長さの違う行は、空きで埋める
    expect(craftingCells(shaped('a:3', [[x, x], [x]], 'b'))).toEqual([x, x, x, null])
    expect(craftingCells(shapeless('a:4', [x, x], 'b'))).toEqual([x, x])
    expect(craftingCells(processing('a:5', 'mixing', [x], 'b'))).toEqual([])
  })

  it('[TP-BASIN-CRAFTING] プレスが使う作業台のレシピ：マスが 4 か 9 で全部が同じ材料（形のないものも）。設定で切れる', () => {
    const x = ing('minecraft:stone')
    const y = ing('minecraft:dirt')
    expect(canCompress(nine, DEFAULT_RECIPE_SETTINGS)).toBe(true)
    expect(canCompress(shapeless('a:1', [x, x, x, x], 'b'), DEFAULT_RECIPE_SETTINGS)).toBe(true)
    expect(canCompress(shapeless('a:2', [x, x, x, y], 'b'), DEFAULT_RECIPE_SETTINGS)).toBe(false)
    // 同じ材料：ID とタグの組が同じなら、並びは問わない
    expect(canCompress(shapeless('a:3', [ing('a:x', 'a:y'), ing('a:y', 'a:x'), ing('a:x', 'a:y'), ing('a:x', 'a:y')], 'b'), DEFAULT_RECIPE_SETTINGS)).toBe(true)
    expect(canCompress(shapeless('a:4', [x, x, x], 'b'), DEFAULT_RECIPE_SETTINGS)).toBe(false)
    expect(canCompress(shaped('a:5', [[x, null], [null, x]], 'b'), DEFAULT_RECIPE_SETTINGS)).toBe(false)
    expect(canCompress(nine, { ...DEFAULT_RECIPE_SETTINGS, allowShapedSquareInPress: false })).toBe(false)
    expect(canCompress(processing('a:6', 'compacting', [x, x, x, x], 'b'), DEFAULT_RECIPE_SETTINGS)).toBe(false)
  })

  it('[TP-BASIN-ORDER][TP-BASIN-COUNT] 材料の数と、届いた物が合う材料の数（タグも）。並びがなければ ID とタグの数、合う数は 1', () => {
    const plain: ProcessingRecipe = { id: 'a:1', type: 'create:mixing', items: ['a:x', 'a:y'], tags: ['c:z'], duration: 0, results: [] }
    expect(ingredientCount(plain)).toBe(3)
    expect(ingredientUses(plain, 'a:x', null)).toBe(1)
    expect(ingredientCount(nine)).toBe(9)
    expect(ingredientUses(nine, 'minecraft:iron_nugget', null)).toBe(9)
    const mixed = processing('a:2', 'mixing', [ing('#c:nuggets/iron'), NUGGET, ing('minecraft:andesite')], 'b')
    expect(ingredientCount(mixed)).toBe(3)
    expect(ingredientUses(mixed, 'minecraft:iron_nugget', book())).toBe(2)
    expect(ingredientUses(mixed, 'minecraft:iron_nugget', null)).toBe(1)
    // 材料の並びに合わない物（並びを読めなかった材料）は 1
    expect(ingredientUses(processing('a:3', 'mixing', [], 'b', { items: ['a:x'] }), 'a:x', null)).toBe(1)
  })

  it('[TP-SAW-STONECUTTING][TP-BASIN-CRAFTING][TP-RECIPE-MANUAL-ONLY] 機械ごとの候補。ソーは石切台も、プレス・ミキサーは作業台も使う。`_manual_only` はソーは全部、ベイスンは作業台だけ除く', () => {
    const x = ing('minecraft:stone')
    const cut = processing('create:cutting/a', 'cutting', [x], 'b')
    const cutManual = processing('create:cutting/a_manual_only', 'cutting', [x], 'b')
    const stone = stonecutting('minecraft:stone_slab', 'minecraft:stone', 'minecraft:stone_slab', 2)
    const stoneManual = stonecutting('minecraft:b_manual_only', 'minecraft:stone', 'minecraft:stone_slab')
    const mix = processing('create:mixing/a_manual_only', 'mixing', [x], 'b')
    const twoShapeless = shapeless('minecraft:two', [x, ing('minecraft:dirt')], 'b')
    const oneShapeless = shapeless('minecraft:one', [x], 'b')
    const squareShapeless = shapeless('minecraft:square', [x, x, x, x], 'b')
    const manualShapeless = shapeless('createastral:washing_obsidian_manual_only', [x, ing('minecraft:dirt')], 'b')
    const pack = book(cut, cutManual, stone, stoneManual, mix, twoShapeless, oneShapeless, squareShapeless, manualShapeless, nine)
    const ids = (kind: CreateRecipeKind, settings: RecipeSettings = DEFAULT_RECIPE_SETTINGS) => machineRecipes(pack, kind, settings).map((r) => r.id)
    expect(ids('cutting')).toEqual(['create:cutting/a', 'minecraft:stone_slab'])
    expect(ids('cutting', { ...DEFAULT_RECIPE_SETTINGS, allowStonecuttingOnSaw: false })).toEqual(['create:cutting/a'])
    expect(ids('mixing')).toEqual(['create:mixing/a_manual_only', 'minecraft:two'])
    expect(ids('mixing', { ...DEFAULT_RECIPE_SETTINGS, allowShapelessInMixer: false })).toEqual(['create:mixing/a_manual_only'])
    // プレスが使わない設定なら、正方形の形のないレシピはミキサーが使う
    expect(ids('mixing', { ...DEFAULT_RECIPE_SETTINGS, allowShapedSquareInPress: false })).toEqual(['create:mixing/a_manual_only', 'minecraft:two', 'minecraft:square'])
    expect(ids('compacting')).toEqual(['minecraft:iron_ingot_from_nuggets', 'minecraft:square'])
    expect(ids('milling')).toEqual([])
    expect(machineRecipes(null, 'cutting')).toEqual([])
  })

  it('[TP-RECIPE-MANUAL-ONLY] メカニカルクラフターは `_manual_only` の作業台のレシピを使わない（メカニカルクラフターのレシピは使う）', () => {
    const x = ing('minecraft:stone')
    const slots = [{ pos: [0, 0, 0] as Vec3, coord: [0, 0] as const, items: ['minecraft:stone'] }]
    const manual = shapeless('createastral:a_manual_only', [x], 'minecraft:gravel')
    expect(matchCrafting(slots, book(manual))).toBeNull()
    const mech: ProcessingRecipe = { ...shaped('create:mechanical_crafting/b_manual_only', [[x]], 'minecraft:sand'), type: 'create:mechanical_crafting' }
    expect(matchCrafting(slots, book(manual, mech))?.recipe.id).toBe('create:mechanical_crafting/b_manual_only')
  })

  it('[TP-SAW-STONECUTTING] 石切台のレシピの処理時間は、いつも 50 tick', () => {
    const choice = chooseRecipe('cutting', ['minecraft:stone'], book(stonecutting('minecraft:stone_slab', 'minecraft:stone', 'minecraft:stone_slab', 2)))
    expect(choice.duration.value).toBe(50)
    expect(choice.text).toBe('minecraft:stone_slab（minecraft:stone、処理時間 50 tick）')
    // 決まらないときの範囲にも 50 を使う
    const unknown = chooseRecipe('cutting', ['minecraft:dirt'], book(stonecutting('minecraft:stone_slab', 'minecraft:stone', 'minecraft:stone_slab')))
    expect(unknown.text).toBe('分からない。処理時間 50 tick とした。Modpack のソーのレシピは 50 tick')
  })
})

describe('ソーの石切台と、切らずに放り出す時間', () => {
  /** 上向きのソー (1,0,1)、回転数 64 で +X のデポ (2,0,1) へ */
  const saw = () =>
    blueprintFixture()
      .place([1, 0, 1], 'create:mechanical_saw', { facing: 'up', axis_along_first: 'false' })
      .place([2, 0, 1], 'create:depot')
  const pack = book(
    stonecutting('minecraft:stone_slab_from_stonecutting', 'minecraft:stone', 'minecraft:stone_slab', 2),
    stonecutting('minecraft:stone_bricks_from_stonecutting', 'minecraft:stone', 'minecraft:stone_bricks'),
    stonecutting('minecraft:stone_stairs_manual_only', 'minecraft:stone', 'minecraft:stone_stairs'),
  )

  it('[TP-SAW-STONECUTTING][TP-SAW-FILTER][TP-RECIPE-MANUAL-ONLY] ソーは石切台のレシピを順に使い、できる物の数も出す。`_manual_only` は使わない', () => {
    const { result } = trace(saw(), [port([1, 0, 1], 'minecraft:stone', 0.1)], { '1,0,1': 64 }, pack)
    expect(sinkOf(result, '2,0,1', 'minecraft:stone_slab')).toBeCloseTo(0.1)
    expect(sinkOf(result, '2,0,1', 'minecraft:stone_bricks')).toBeCloseTo(0.05)
    expect(sinkOf(result, '2,0,1', 'minecraft:stone_stairs')).toBe(0)
    expect(at(result, '1,0,1')?.recipes[0]?.choice.duration.value).toBe(50)
  })

  it('[TP-SAW-STONECUTTING][TP-SAW-PASS] 設定で石切台を使わないなら、切らずに待ってそのまま放り出す。待つ間と処理できる数は 10 から数える', () => {
    const off = { ...DEFAULT_RECIPE_SETTINGS, allowStonecuttingOnSaw: false }
    const { result } = trace(saw(), [port([1, 0, 1], 'minecraft:stone', 0.1)], { '1,0,1': 64 }, pack, off)
    expect(sinkOf(result, '2,0,1', 'minecraft:stone')).toBeCloseTo(0.1)
    expect(at(result, '1,0,1')?.notes).toContain('minecraft:stone を切るレシピがないので、切らずにそのまま放り出す')
    expect(at(result, '1,0,1')).toMatchObject({ machine: 'cutting', capacityPerMinute: 120, capacitySource: 'builtin' })
    expect(result.moves.find((m) => m.item === 'minecraft:stone' && m.to.join(',') === '1,0,1')?.hold).toBe(0.5)
    const bulk = trace(saw(), [port([1, 0, 1], 'minecraft:stone', 0.1)], { '1,0,1': 64 }, pack, off, true).result
    expect(at(bulk, '1,0,1')?.capacityPerMinute).toBe(120 * 64)
  })

  it('[TP-SAW-PASS] 待つ時間：10 から、1 tick に clamp(|回転数| / 24, 1, 128) ずつ減らし、5 を切ったら 20 から減らす。止まっていれば null', () => {
    expect(sawPassTicks(64)).toBe(10)
    expect(sawPassTicks(24)).toBe(6 + 20)
    expect(sawPassTicks(64)).toBe(sawTicks(64, 10, 1))
    expect(sawPassPerMinute(64, false)).toBe(120)
    expect(sawPassPerMinute(0, false)).toBeNull()
  })
})

describe('ベイスンの作業台のレシピと、選ぶ順', () => {
  it('[TP-BASIN-CRAFTING][TP-BASIN-COUNT][TP-PATH-MULTI-INGREDIENT] プレスは 3×3 の作業台のレシピで圧縮する。9 個で1回なので、できる数は 1/9', () => {
    const { result } = trace(basinRig('create:mechanical_press'), [port([0, 1, 0], 'minecraft:iron_nugget', 0.9)], speeds, book(nine))
    expect(used(result, '0,1,0')).toBe('minecraft:iron_ingot_from_nuggets')
    expect(at(result, '0,1,0')?.recipes[0]?.outputs).toMatchObject([{ item: 'minecraft:iron_ingot', rate: expect.closeTo(0.1, 6) }])
    expect(at(result, '0,1,0')?.notes).toContain('レシピ minecraft:iron_ingot_from_nuggets は minecraft:iron_nugget を 9 個使うので、届く 9 個ごとに1回処理する')
    // 処理できる数（届く物の個数）は、1回の処理の 9 倍
    const single = trace(basinRig('create:mechanical_press'), [port([0, 1, 0], 'minecraft:stone', 0.9)], speeds, book(shapeless('a:s', [ing('minecraft:stone')], 'b'), processing('create:compacting/s', 'compacting', [ing('minecraft:stone')], 'b')))
    expect(at(result, '0,1,0')?.capacityPerMinute).toBeCloseTo(at(single.result, '0,1,0')!.capacityPerMinute! * 9)
    // 設定で切れば使わない
    const off = trace(basinRig('create:mechanical_press'), [port([0, 1, 0], 'minecraft:iron_nugget')], speeds, book(nine), { ...DEFAULT_RECIPE_SETTINGS, allowShapedSquareInPress: false })
    expect(used(off.result, '0,1,0')).toBeUndefined()
    expect(at(off.result, '0,1,0')?.noRecipe).toEqual(['minecraft:iron_nugget'])
  })

  it('[TP-BASIN-CRAFTING][TP-RECIPE-MANUAL-ONLY] ミキサーは材料が2つ以上の形のない作業台のレシピを使う。`_manual_only` の作業台のレシピは使わないが、mixing のものは使う', () => {
    const moss = shapeless('minecraft:mossy_cobblestone', [ing('minecraft:cobblestone'), ing('minecraft:vine')], 'minecraft:mossy_cobblestone')
    const ok = trace(basinRig('create:mechanical_mixer'), [port([0, 1, 0], 'minecraft:vine')], speeds, book(moss))
    expect(used(ok.result, '0,1,0')).toBe('minecraft:mossy_cobblestone')
    // 作業台のレシピは処理時間がないので r = 1（100 として扱う）
    expect(at(ok.result, '0,1,0')?.recipes[0]?.choice.duration.value).toBe(100)
    const manual = { ...moss, id: 'createastral:mossy_manual_only' }
    const skipped = trace(basinRig('create:mechanical_mixer'), [port([0, 1, 0], 'minecraft:vine')], speeds, book(manual))
    expect(used(skipped.result, '0,1,0')).toBeUndefined()
    const mixing = processing('create:mixing/moss_manual_only', 'mixing', [ing('minecraft:vine')], 'minecraft:moss_block')
    expect(used(trace(basinRig('create:mechanical_mixer'), [port([0, 1, 0], 'minecraft:vine')], speeds, book(manual, mixing)).result, '0,1,0')).toBe(
      'create:mixing/moss_manual_only',
    )
  })

  it('[TP-BASIN-ORDER][TP-RECIPE-TIE] 使えるレシピが2つ以上なら、材料の多いものを使う。同じ数なら ID の名前順で、仮定に載せる', () => {
    const one = processing('create:mixing/a_one', 'mixing', [ing('minecraft:sand'), ing('minecraft:dirt')], 'minecraft:glass')
    const three = processing('create:mixing/z_three', 'mixing', [ing('minecraft:sand'), ing('minecraft:gravel'), ing('minecraft:clay_ball')], 'minecraft:mud')
    const { result, log } = trace(basinRig('create:mechanical_mixer'), [port([0, 1, 0], 'minecraft:sand')], speeds, book(one, three))
    expect(used(result, '0,1,0')).toBe('create:mixing/z_three')
    expect(messages(log)).toContain(
      'ミキサーの材料 minecraft:sand に合うレシピが 2 つあるので、材料の数が最も多い（3 個）create:mixing/z_three を使った（ほかの材料がそろわなければ、ゲームは次のレシピを使う）',
    )
    const three2 = { ...three, id: 'create:mixing/b_three' }
    const tie = trace(basinRig('create:mechanical_mixer'), [port([0, 1, 0], 'minecraft:sand')], speeds, book(one, three, three2))
    expect(used(tie.result, '0,1,0')).toBe('create:mixing/b_three')
    expect(messages(tie.log)).toContain(
      'ミキサーの材料 minecraft:sand に合うレシピが 3 つあり、材料の数が最も多い（3 個）ものが 2 つあるので、ID の名前順で最初の create:mixing/b_three を使った',
    )
  })

  it('[TP-BASIN-SUPPLIED] 1種類の物だけが届くなら、その物だけでそろうレシピを、材料の多いレシピより先に使う', () => {
    const one = processing('create:mixing/a_one', 'mixing', [ing('minecraft:sand')], 'minecraft:glass')
    const three = processing('create:mixing/z_three', 'mixing', [ing('minecraft:sand'), ing('minecraft:gravel'), ing('minecraft:clay_ball')], 'minecraft:mud')
    const sand = [port([0, 1, 0], 'minecraft:sand')]
    const { result, log } = trace(basinRig('create:mechanical_mixer'), sand, speeds, book(one, three))
    expect(used(result, '0,1,0')).toBe('create:mixing/a_one')
    expect(messages(log).some((m) => m.includes('あるものとした'))).toBe(false)
    // 条件に合わなければ、ほかの材料があるものとして選ぶ
    const hot = trace(basinRig('create:mechanical_mixer'), sand, speeds, book({ ...one, heat: 'heated' }, three))
    expect(used(hot.result, '0,1,0')).toBe('create:mixing/z_three')
  })

  it('[TP-BASIN-ORDER][TP-BASIN-HEAT] どれも条件に合わなければ、材料の多い順で最初のレシピの理由で止まる', () => {
    const one = processing('create:mixing/a_one', 'mixing', [ing('minecraft:sand')], 'minecraft:glass', { heat: 'heated' })
    const three = processing('create:mixing/z_three', 'mixing', [ing('minecraft:sand'), ing('minecraft:gravel'), ing('minecraft:clay_ball')], 'minecraft:mud', {
      heat: 'superheated',
    })
    const { result } = trace(basinRig('create:mechanical_mixer'), [port([0, 1, 0], 'minecraft:sand')], speeds, book(one, three))
    expect(at(result, '0,1,0')?.notes[0]).toContain('レシピ create:mixing/z_three は強く熱する')
  })
})

describe('ベイスンに2種類以上の物が届くとき（#376）', () => {
  const COPPER = 'minecraft:copper_ingot'
  const ZINC = 'create:zinc_ingot'
  const brass = processing('create:mixing/brass_ingot', 'mixing', [ing(COPPER), ing(ZINC)], 'create:brass_ingot')
  const rose = processing('a:rose_gold', 'mixing', [ing(COPPER), ing(COPPER), ing(COPPER), ing('minecraft:gold_ingot')], 'a:rose_gold')
  const two = (copper: number, zinc: number) => [port([0, 1, 0], COPPER, copper), port([0, 1, 0], ZINC, zinc)]
  const mix = (ports: VirtualPort[], ...recipes: ProcessingRecipe[]) => trace(basinRig('create:mechanical_mixer'), ports, speeds, book(...recipes))

  it('[TP-BASIN-SUPPLIED] 材料の多いレシピより、届く物だけでそろうレシピを使う。ほかの材料の仮定は載せない', () => {
    const { result, log } = mix(two(0.1, 0.1), rose, brass)
    expect(at(result, '0,1,0')?.recipes.map((r) => r.choice.recipe?.id)).toEqual([brass.id])
    expect(messages(log).some((m) => m.includes('のほかの材料は、あるものとした'))).toBe(false)
    expect(result.stepRecipesAt([0, 1, 0]).map((c) => c.recipe?.id)).toEqual([brass.id])
    // 1種類しか届かなければ、ほかの材料はあるものとして、材料の多いレシピ
    expect(used(mix([port([0, 1, 0], COPPER)], rose, brass).result, '0,1,0')).toBe(rose.id)
    // 2種類届いても、そろうレシピがなければ同じ
    expect(used(mix(two(0.1, 0.1), rose).result, '0,1,0')).toBe(rose.id)
  })

  it('[TP-BASIN-SUPPLIED] できる数は、いちばん足りない材料で決まる', () => {
    const { result } = mix(two(0.3, 0.1), brass)
    expect(sinkOf(result, '0,1,0', 'create:brass_ingot')).toBeCloseTo(0.1)
    expect(at(result, '0,1,0')?.notes.join()).toContain(`${COPPER} はレシピ ${brass.id} の材料に使う。できる数は、いちばん足りない材料の ${ZINC} で決まる`)
  })

  it('[TP-BASIN-SUPPLIED][TP-BASIN-HEAT] そろうレシピが条件に合わなければ、その理由で止まり、ほかの材料の要るレシピは使わない', () => {
    const lamp = processing('a:lamp', 'mixing', [ing(ZINC), ing('minecraft:redstone')], 'a:lamp')
    const { result } = mix(two(0.1, 0.1), { ...brass, heat: 'heated' }, lamp)
    expect(at(result, '0,1,0')?.recipes).toEqual([])
    expect(at(result, '0,1,0')?.notes[0]).toContain(`レシピ ${brass.id} は熱する`)
  })

  it('[TP-BASIN-SUPPLIED] 材料がそろうか：並びの空きは数えない。並びを読めないレシピは、材料が1つのときだけ分かる', () => {
    const none = (r: ProcessingRecipe): ProcessingRecipe => ({ ...r, ingredients: undefined })
    expect(ingredientsSupplied(brass, [COPPER, ZINC], null)).toBe(true)
    expect(ingredientsSupplied(brass, [COPPER], null)).toBe(false)
    expect(ingredientsSupplied(shaped('a:1', [[ing(COPPER), null], [null, ing(ZINC)]], 'b'), [COPPER, ZINC], null)).toBe(true)
    expect(ingredientsSupplied(none(brass), [COPPER, ZINC], null)).toBe(false)
    const one = none(processing('a:one', 'mixing', [ing(COPPER)], 'b'))
    expect(ingredientsSupplied(one, [ZINC, COPPER], null)).toBe(true)
    expect(ingredientsSupplied(one, [ZINC], null)).toBe(false)
    const shares = (r: ProcessingRecipe) => shareBasinItems([r], new Map([[COPPER, 3], [ZINC, 2]]), null).map((s) => [...s.used])
    expect(shares(brass)).toEqual([[[ZINC, 2]]])
    expect(shares(shaped('a:1', [[ing(COPPER), null], [ing(COPPER), ing(ZINC)]], 'b'))).toEqual([[[COPPER, 3]]])
    expect(shares(one)).toEqual([[[COPPER, 3]]])
  })

  it('[TP-BASIN-SUPPLIED][TP-BASIN-ORDER] 同じ材料を使うレシピが2つあれば、材料の多いレシピが先に使い、残りを次のレシピが使う', () => {
    const [A, B, C] = ['minecraft:blaze_powder', 'minecraft:coal', 'minecraft:slime_ball'] as const
    const charge = processing('a:z_charge', 'mixing', [ing(A), ing(B), ing('minecraft:gunpowder')], 'minecraft:fire_charge')
    const cream = processing('a:a_cream', 'mixing', [ing(A), ing(C)], 'minecraft:magma_cream')
    const drop = (rate: number) => mix([port([0, 1, 0], A, rate), ...[B, C, 'minecraft:gunpowder'].map((i) => port([0, 1, 0], i, 0.1))], cream, charge)
    // 取り合う材料が余らなければ、1つ目だけ
    const short = drop(0.1)
    expect(sinkOf(short.result, '0,1,0', 'minecraft:fire_charge')).toBeCloseTo(0.1)
    expect(sinkOf(short.result, '0,1,0', 'minecraft:magma_cream') ?? 0).toBe(0)
    // 余った分は2つ目
    const more = drop(0.15)
    expect(sinkOf(more.result, '0,1,0', 'minecraft:fire_charge')).toBeCloseTo(0.1)
    expect(sinkOf(more.result, '0,1,0', 'minecraft:magma_cream')).toBeCloseTo(0.05)
  })
})

describe('ベイスンの液体', () => {
  const tank = (...fluids: string[]) =>
    nbt.compound({
      InputTanks: nbt.list(
        'compound',
        fluids.map((f) => nbt.compound({ TankContent: nbt.compound({ FluidName: nbt.string(f), Amount: nbt.int(1000) }) })),
      ),
    })

  it('[TP-BASIN-FLUID] 液体の材料が2つ以上なら、材料ごとに合う液体が届くこと', () => {
    const r = processing('create:mixing/tea', 'mixing', [ing('minecraft:wheat')], 'a:tea', {
      fluids: ['minecraft:water', 'create:milk'],
      fluidTags: [],
      fluidIngredients: [
        { fluids: ['minecraft:water'], fluidTags: [] },
        { fluids: ['create:milk'], fluidTags: ['c:milk'] },
      ],
    })
    const waterOnly = trace(basinRig('create:mechanical_mixer', tank('minecraft:water')), [port([0, 1, 0], 'minecraft:wheat')], speeds, book(r))
    expect(at(waterOnly.result, '0,1,0')?.notes).toContain(
      'レシピ create:mixing/tea の液体の材料（create:milk・#c:milk）がベイスンに届かないので、処理せず、物はここで止まる',
    )
    const none = trace(basinRig('create:mechanical_mixer'), [port([0, 1, 0], 'minecraft:wheat')], speeds, book(r))
    expect(at(none.result, '0,1,0')?.notes[0]).toContain('液体の材料（minecraft:water、create:milk・#c:milk）')
    const both = trace(basinRig('create:mechanical_mixer', tank('minecraft:water', 'create:milk')), [port([0, 1, 0], 'minecraft:wheat')], speeds, book(r))
    expect(used(both.result, '0,1,0')).toBe('create:mixing/tea')
  })

  it('[TP-BASIN-FLUID-RESULT][TP-BASIN-FILTER] 液体だけができるレシピは、物を使って液体を出口のタンクに入れる（物の通り道はそこで終わる）。フィルターがあれば合うとして仮定に載せる', () => {
    const r = processing('create:mixing/chocolate', 'mixing', [ing('minecraft:cocoa_beans')], null, { fluidResults: ['create:chocolate'] })
    const { result } = trace(basinRig('create:mechanical_mixer'), [port([0, 1, 0], 'minecraft:cocoa_beans')], speeds, book(r))
    expect(used(result, '0,1,0')).toBe('create:mixing/chocolate')
    expect(at(result, '0,1,0')?.notes).toContain('レシピ create:mixing/chocolate は液体（create:chocolate）を作り、ベイスンの出口のタンクに入れる。液体の行き先はたどらない')
    expect(at(result, '0,0,0')).toBeUndefined()
    const filter = nbt.compound({ Filter: nbt.compound({ id: nbt.string('minecraft:bucket'), Count: nbt.byte(1) }) })
    const filtered = trace(basinRig('create:mechanical_mixer', filter), [port([0, 1, 0], 'minecraft:cocoa_beans')], speeds, book(r))
    expect(used(filtered.result, '0,1,0')).toBe('create:mixing/chocolate')
    expect(messages(filtered.log)).toContain('レシピ create:mixing/chocolate のできる液体は、ベイスンのフィルターに合うとした')
  })
})

describe('ベルトの上の機械との間のブロック', () => {
  it('[TP-NO-COLLISION] 当たり判定のないブロックとファンネルは通す。雪は1枚だけ。ほかの Mod のブロックと表にないブロックは通さない', () => {
    const through = (id: string, props: Record<string, string> = {}) => letsMachineThrough(state(id, props))
    expect(letsMachineThrough(null)).toBe(true)
    for (const id of ['minecraft:air', 'minecraft:torch', 'minecraft:redstone_wire', 'minecraft:oak_button', 'minecraft:stone_pressure_plate', 'minecraft:oak_wall_sign', 'minecraft:red_banner', 'minecraft:oak_sapling', 'minecraft:brain_coral_wall_fan', 'minecraft:rail']) {
      expect(through(id), id).toBe(true)
    }
    for (const id of ['create:andesite_funnel', 'create:brass_belt_funnel']) expect(through(id), id).toBe(true)
    expect(through('minecraft:snow')).toBe(true)
    expect(through('minecraft:snow', { layers: '1' })).toBe(true)
    expect(through('minecraft:snow', { layers: '2' })).toBe(false)
    for (const id of ['minecraft:stone', 'minecraft:oak_slab', 'create:shaft', 'othermod:torch']) expect(through(id), id).toBe(false)
  })

  it('[TP-NO-COLLISION] 状態で変わるブロックと、名前の終わりが同じでも当たり判定のあるブロック', () => {
    const through = (id: string, props: Record<string, string>) => letsMachineThrough(state(`minecraft:${id}`, props))
    expect([through('oak_fence_gate', { open: 'true' }), through('oak_fence_gate', { open: 'false' })]).toEqual([true, false])
    expect([through('big_dripleaf', { tilt: 'full' }), through('big_dripleaf', { tilt: 'partial' })]).toEqual([true, false])
    const crop = (half: string, age: string) => through('pitcher_crop', { half, age })
    expect([crop('upper', '1'), crop('upper', '0'), crop('lower', '1')]).toEqual([true, false, false])
    const none = { north: 'none', east: 'none', south: 'none', west: 'none' }
    const wall = (props: Record<string, string>) => through('cobblestone_wall', { ...none, ...props })
    expect([wall({ up: 'false' }), wall({ up: 'true' }), wall({ up: 'false', east: 'low' })]).toEqual([true, false, false])
    expect([through('potted_oak_sapling', {}), through('oak_wall_hanging_sign', {})]).toEqual([false, false])
  })

  it('[TP-NO-COLLISION][TP-BLOCK-BELT-MACHINE] デポとプレスの間に松明があっても押す。石があれば押さない', () => {
    const pressing = processing('create:pressing/iron_ingot', 'pressing', [ing('minecraft:iron_ingot')], 'create:iron_sheet')
    const rig = (between: string) =>
      blueprintFixture().place([0, 0, 0], 'create:depot').place([0, 1, 0], between).place([0, 2, 0], 'create:mechanical_press', { facing: 'north' })
    const torch = trace(rig('minecraft:torch'), [port([0, 0, 0], 'minecraft:iron_ingot', 0.5)], { '0,2,0': 64 }, book(pressing))
    expect(sinkOf(torch.result, '0,0,0', 'create:iron_sheet')).toBeCloseTo(0.5)
    const stone = trace(rig('minecraft:stone'), [port([0, 0, 0], 'minecraft:iron_ingot', 0.5)], { '0,2,0': 64 }, book(pressing))
    expect(sinkOf(stone.result, '0,0,0', 'minecraft:iron_ingot')).toBeCloseTo(0.5)
  })
})
