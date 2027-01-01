import { describe, expect, it } from 'vitest'
import { blueprintFixture, type BlueprintFixture } from '../../../tests/fixtures/blueprintFixture'
import { milk, oven, part, store, TEST_BOOK, type OvenData } from '../../../tests/fixtures/cookingforblockheads/cbRigs'
import { Blueprint } from '../../domain/blueprint'
import { nbt } from '../../domain/nbt'
import type { Vec3 } from '../../domain/vec3'
import { readRecipe, type RecipeBook } from '../../io/modpack/recipes'
import type { CalcModpack } from '../calcPlugin'
import { CB_CONFIG, kitchenParts } from './cbBlocks'
import { cookingForBlockheadsPlugin, runCookingForBlockheads } from './cbPlugin'
import { COOKING_FOR_BLOCKHEADS_TRANSPORT } from './cbTransport'

const A: Vec3 = [0, 0, 0]
const BEEF = 'minecraft:beef'
const STEAK = 'minecraft:cooked_beef'
const COAL = 'minecraft:coal'
const STONE = 'minecraft:stone'
const fresh = blueprintFixture
const packOf = (toml: string | null = '', book: RecipeBook = TEST_BOOK): CalcModpack => ({ hasNamespace: () => true, config: async (path) => (path === CB_CONFIG ? toml : null), list: async () => [], recipeBook: async () => book })

async function run(fx: BlueprintFixture, pack: CalcModpack | null = packOf()) {
  const r = await runCookingForBlockheads(fx.toBlueprint(), { pack, ports: [] })
  const probe = (pos: Vec3 = A): Record<string, string> => Object.fromEntries((r.probes!.find((p) => p.pos.join() === pos.join())?.values ?? []).map((v) => [v.label, v.value.value as string]))
  return { ...r, probe, messages: r.issues.map((i) => i.message), notes: r.assumptions.map((a) => a.message) }
}
const bake = (d: OvenData, pack?: CalcModpack | null) => run(oven(fresh(), A, d), pack)
const cooking = (id: string, item: string, result: string) => readRecipe(id, { type: 'minecraft:smelting', ingredient: { item }, result })!

describe('オーブン', () => {
  it('[CB-OVEN-TICK][CB-OVEN-PORTS] 枠の中身と速さ', async () => {
    const r = await bake({ slots: { 0: [BEEF, 5], 1: [BEEF, 2], 3: [COAL, 2], 4: [STEAK, 3], 7: [BEEF, 1], 8: [STEAK, 1], 16: [STONE, 1] }, cook: [20, -1] })
    expect(r.probe()).toEqual({
      '材料（3 枠。上から入る）': 'minecraft:beef 7 個',
      焼いている物: 'minecraft:beef 1 個',
      'できた物（3 枠。下から取り出す）': 'minecraft:cooked_beef 3 個',
      'minecraft:beef からできる物': STEAK,
      速さ: '1 分に最大 53.7 個（9 個を同時に、1 個 10 秒）',
      '燃料（1 枠。横から入る）': 'minecraft:coal 2 個',
      燃料で焼ける数: 'あと最大 47 個',
    })
    expect([r.messages, r.notes, r.summary[0]?.value.value]).toEqual([[], [], '1 台'])
  })

  it('[CB-OVEN-RECIPE] 食べ物になる物だけを焼く', async () => {
    const r = await bake({ slots: { 0: ['minecraft:cobblestone', 5], 1: ['minecraft:dirt', 1] }, burn: 100 })
    expect(r.messages).toEqual([expect.stringContaining('minecraft:cobblestone、minecraft:dirt を焼けません')])
    const book: RecipeBook = { recipes: [cooking('a:one', 'a:raw', 'a:cooked'), cooking('a:two', 'a:raw', 'a:other'), { ...cooking('a:none', 'a:bad', 'a:x'), results: [] }], itemTags: {}, scriptsChangeRecipes: false }
    const mod = await bake({ slots: { 0: ['a:raw', 1] }, burn: 100 }, packOf('', book))
    expect([mod.probe()['a:raw からできる物'], mod.messages]).toEqual(['a:cooked', []])
    expect(mod.notes).toEqual([expect.stringContaining('レシピが 2 つ'), expect.stringContaining('食べ物かは分からない')])
    expect((await bake({ slots: { 0: ['a:bad', 1] }, burn: 100 }, packOf('', book))).messages[0]).toContain('焼けません')
    const tagged: RecipeBook = { recipes: [readRecipe('a:tag', { type: 'minecraft:smelting', ingredient: { tag: 'a:meat' }, result: STEAK })!], itemTags: { 'a:meat': [BEEF] }, scriptsChangeRecipes: false }
    expect((await bake({ slots: { 0: [BEEF, 1] }, burn: 100 }, packOf('', tagged))).probe()['minecraft:beef からできる物']).toBe(STEAK)
    const none = await bake({ slots: { 0: [BEEF, 1] } }, null)
    expect(none.notes.join()).toContain('レシピがない')
    expect(none.notes.join()).toContain('内蔵の初期値')
    expect(none.messages[0]).toContain('燃料がありません')
  })

  it('[CB-OVEN-FUEL][CB-CONFIG] 燃料の残りと設定', async () => {
    const left = async (id: string, pack?: CalcModpack) => (await bake({ slots: { 0: [BEEF, 1], 3: [id, 1] } }, pack)).probe()['燃料で焼ける数']
    expect([await left('minecraft:oak_planks'), await left('minecraft:lava_bucket')]).toEqual(['あと最大 4 個', 'あと最大 297 個'])
    const fast = await bake({ slots: { 3: [COAL, 1] } }, packOf('ovenCookTimeMultiplier = 0.5\novenFuelTimeMultiplier = 1.0'))
    expect(fast.probe()).toMatchObject({ 速さ: '1 分に最大 106.9 個（9 個を同時に、1 個 5 秒）', 燃料で焼ける数: 'あと最大 144 個' })
    const odd = await bake({ slots: { 0: [BEEF, 1], 3: ['a:fuel', 1] } })
    expect([odd.messages, odd.notes]).toEqual([[], [expect.stringContaining('燃える時間が分からない')]])
    const oil = packOf('ovenRequiresCookingOil = true', { ...TEST_BOOK, itemTags: { 'balm:cooking_oil': ['a:oil'] } })
    expect(await left('a:oil', oil)).toBe('あと最大 11 個')
    expect((await bake({ slots: { 3: [COAL, 1] } }, oil)).notes.join()).toContain('燃える時間が分からない')
  })

  it('[CB-OVEN-POWER] 電気の改造', async () => {
    const r = await bake({ slots: { 0: [BEEF, 1] }, energy: 5000 })
    expect([r.probe()['電気'], r.messages]).toEqual(['5,000 E。焼いている間、1 tick に 1 E 使う', []])
    expect((await bake({ slots: { 0: [BEEF, 1] }, energy: 0 })).messages[0]).toContain('電気がありません')
    const bare = await run(fresh().place(A, 'cookingforblockheads:oven', {}, nbt.compound({ HasPowerUpgrade: nbt.byte(1) })))
    expect(bare.probe()['電気']).toContain('0 E')
  })

  it('[CB-OVEN-FULL] できた物の枠に空きがないと知らせる', async () => {
    const full = { 4: [STONE, 1], 5: [STONE, 1], 6: [STEAK, 64] } as const
    expect((await bake({ slots: { ...full, 0: [BEEF, 1] }, burn: 100 })).messages[0]).toContain('minecraft:cooked_beef を入れる空きがありません')
    expect((await bake({ slots: { ...full, 7: [STEAK, 1] }, cook: [-1] })).messages[0]).toContain('空きがありません')
    expect((await bake({ slots: { ...full, 6: [STEAK, 63], 0: [BEEF, 1] }, burn: 100 })).messages).toEqual([])
  })

  it('生データのないオーブンと、壊れた生データ', async () => {
    const r = await run(fresh().place(A, 'cookingforblockheads:oven'))
    expect([r.probe()['焼いている物'], r.messages]).toEqual(['なし', []])
    const broken = nbt.compound({ ItemHandler: nbt.compound({ Items: nbt.list('compound', [nbt.compound({}), nbt.compound({ id: nbt.string(STONE), Slot: nbt.int(0) }), nbt.compound({ id: nbt.string(STONE) })]) }) })
    expect((await run(fresh().place(A, 'cookingforblockheads:oven', {}, broken))).probe()['材料（3 枠。上から入る）']).toBe('なし')
    const timeless = nbt.compound({ ItemHandler: nbt.compound({ Items: nbt.list('compound', [nbt.compound({ Slot: nbt.int(7), id: nbt.string(BEEF), Count: nbt.byte(1) })]) }) })
    expect((await run(fresh().place(A, 'cookingforblockheads:oven', {}, timeless))).probe()['焼いている物']).toBe('minecraft:beef 1 個')
    const words = nbt.compound({ ItemHandler: nbt.compound({ Items: nbt.list('string', [nbt.string('x')]) }) })
    expect((await run(fresh().place(A, 'cookingforblockheads:oven', {}, words))).probe()['材料（3 枠。上から入る）']).toBe('なし')
  })
})

describe('ほかのブロック', () => {
  it('[CB-STORAGE][CB-CONFIG] 枠の数と中身', async () => {
    const fx = () => store(store(fresh(), A, 'counter', 27, { 0: [STONE, 5], 40: [STONE, 1] }), [1, 0, 0], 'spice_rack', 9)
    const r = await run(fx())
    expect([r.probe(), r.probe([1, 0, 0])['枠'], r.summary]).toEqual([{ 枠: '27 枠（空き 26 枠）', 中身: 'minecraft:stone 5 個' }, '9 枠（空き 9 枠）', []])
    expect((await run(fx(), packOf('largeCounters = true'))).probe()['枠']).toBe('54 枠（空き 52 枠）')
    expect((await run(fx(), null)).probe()['枠']).toBe('27 枠（空き 26 枠）')
    expect((await run(part(fresh(), A, 'corner'))).probe()).toEqual({})
  })

  it('[CB-TOASTER] トースターの残り時間', async () => {
    const toaster = (active: number) => part(fresh(), A, 'toaster', { Active: nbt.byte(active), ToastTicks: nbt.int(600) })
    expect((await run(toaster(1))).probe()['残り']).toBe('30 秒')
    expect((await run(toaster(0))).probe()['残り']).toBeUndefined()
    expect((await run(part(fresh(), A, 'toaster', { Active: nbt.byte(1) }))).probe()['残り']).toBe('0 秒')
  })

  it('[CB-MILK][CB-SINK] 牛乳と水', async () => {
    expect((await run(part(fresh(), A, 'milk_jar', { FluidTank: milk(5000) }))).probe()).toEqual({ 牛乳: '5,000 / 32,000 mB。管はつながらない' })
    expect((await run(part(fresh(), A, 'cow_jar'))).probe()['増える量']).toBe('1 秒に 20 mB')
    const fat = part(fresh(), A, 'cow_jar', { CompressedCow: nbt.byte(1) })
    expect((await run(fat)).probe()['増える量']).toBe('1 秒に 180 mB（圧縮した牛）')
    expect((await run(fat, packOf('cowJarMilkPerTick = 5\ncompressedCowJarMilkMultiplier = 2.5'))).probe()['増える量']).toBe('1 秒に 240 mB（圧縮した牛）')
    expect((await run(fat, null)).probe()['増える量']).toBe('1 秒に 180 mB（圧縮した牛）')
    const sink = (pack: CalcModpack | null, amount?: number) => run(part(fresh(), A, 'sink', amount === undefined ? {} : { FluidTank: milk(amount) }), pack).then((r) => r.probe()['水'])
    expect(await sink(null)).toContain('減らない')
    expect(await sink(packOf('sinkRequiresWater = true'))).toContain('0 / 16,000 mB')
    expect(await sink(packOf('sinkRequiresWater = true'), 3000)).toContain('3,000 / 16,000 mB')
  })

  it('[CB-KITCHEN] 調理台につながるブロック', async () => {
    const line = (...names: string[]) => names.reduce((fx, name, x) => part(fx, [x + 1, 0, 0], name), part(fresh(), A, 'cooking_table'))
    const r = await run(part(store(line('white_kitchen_floor', 'oven', 'sink', 'milk_jar'), [1, 1, 0], 'fridge', 27, { 0: [BEEF, 5] }), [1, 3, 0], 'counter'))
    expect(r.probe()).toEqual({ つながるオーブン: '1 台', つながる入れ物: '2 個', 'つながる流し・牛乳': '流し 1 個、牛乳 1 個', 使える物: 'minecraft:beef 5 個' })
    expect((await run(line('toaster', 'counter'))).messages[0]).toContain('つながっていません')
    const parts = (fx: BlueprintFixture) => kitchenParts(fx.toBlueprint(), A).map((p) => p.pos.join())
    expect(parts(part(line(), [0, 2, 0], 'counter'))).toEqual(['0,2,0'])
    // 床からは、1 マス空けた上とつながらない
    expect(parts(part(line('white_kitchen_floor'), [1, 2, 0], 'counter'))).toEqual([])
    expect(parts(part(line('hanging_corner'), [2, 0, 0], 'counter'))).toEqual([])
    expect(parts(line().place([1, 0, 0], STONE))).toEqual([])
  })

  it('重なるリージョンの 2 つ目は読まない', async () => {
    const one = store(fresh(), A, 'counter', 27, { 0: [STONE, 5] }).place([1, 0, 0], STONE).toBlueprint()
    const two = new Blueprint('x', 'litematic', 2975, [...one.regions, ...part(fresh(), A, 'sink').toBlueprint().regions])
    expect((await runCookingForBlockheads(two, { pack: null, ports: [] })).probes).toHaveLength(1)
  })

  it('[CB-OVEN-PORTS][CB-STORAGE] Create から見た形と、計算するかどうか', async () => {
    const t = await COOKING_FOR_BLOCKHEADS_TRANSPORT.load(null)
    const contact = (name: string) => t.contact(part(fresh(), A, name).toBlueprint().get(A)!)
    expect([contact('oven'), contact('counter'), contact('sink'), contact('white_kitchen_floor'), t.block()]).toEqual([expect.objectContaining({ items: true, unhandled: expect.any(String) }), { items: true, fluids: [], solid: [] }, { items: false, fluids: [], solid: [] }, { items: false, fluids: [], solid: [] }, null])
    const plugin = cookingForBlockheadsPlugin()
    expect([plugin.supports(part(fresh(), A, 'sink').toBlueprint(), null), plugin.supports(fresh().place(A, STONE).toBlueprint(), null)]).toEqual([true, false])
  })
})
