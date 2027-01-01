import { describe, expect, it } from 'vitest'
import { blueprintFixture, type BlueprintFixture } from '../../../tests/fixtures/blueprintFixture'
import { heat, machine, slotMap, store, TEST_BOOK, TIMED, type Slots } from '../../../tests/fixtures/vinery/vnRigs'
import { Blueprint } from '../../domain/blueprint'
import { nbt, type NbtTag } from '../../domain/nbt'
import type { Vec3 } from '../../domain/vec3'
import { readRecipe, type RecipeBook } from '../../io/modpack/recipes'
import type { CalcModpack } from '../calcPlugin'
import { runOut } from './vnMachines'
import { runVinery, vineryPlugin } from './vnPlugin'
import { VINERY_TRANSPORT } from './vnTransport'

const A: Vec3 = [0, 1, 0]
const BELOW: Vec3 = [0, 0, 0]
const [BONE, SPONGE, COAL, STONE, BOWL, BOTTLE] = ['minecraft:bone_block', 'minecraft:sponge', 'minecraft:coal', 'minecraft:stone', 'minecraft:bowl', 'vinery:wine_bottle'] as const
const fresh = blueprintFixture
const packOf = (book: Partial<RecipeBook> = {}): CalcModpack => ({ hasNamespace: () => true, config: async () => null, list: async () => [], recipeBook: async () => ({ ...TEST_BOOK, ...book }) })

async function run(fx: BlueprintFixture, pack: CalcModpack | null = packOf()) {
  const r = await runVinery(fx.toBlueprint(), { pack, ports: [] })
  const probe = (pos: Vec3 = A): Record<string, string> => Object.fromEntries((r.probes!.find((p) => p.pos.join() === pos.join())?.values ?? []).map((v) => [v.label, v.value.value as string]))
  return { ...r, probe, messages: r.issues.map((i) => i.message), notes: r.assumptions.map((a) => a.message) }
}
const bake = (slots: Slots, more: Record<string, NbtTag> = TIMED, pack?: CalcModpack | null) => run(machine(fresh(), A, 'oven', slots, more), pack)
const boil = (slots: Slots, pack?: CalcModpack | null, under = 'vinery:stove', lit = true) => run(machine(heat(fresh(), BELOW, under, lit), A, 'pot', slots), pack)
const ferment = (slots: Slots) => run(machine(fresh(), A, 'barrel', slots))
const press = (slots: Slots) => run(machine(fresh(), A, 'press', slots))
const MADE = '今ある物でできる数'

describe('かまど', () => {
  it('[VN-OVEN-TICK][VN-PORTS] 枠の中身と速さ', async () => {
    const r = await bake({ 0: [BONE, 9], 3: [COAL, 2], 4: [COAL, 1] })
    expect(r.probe()).toEqual({
      '材料（3 枠）': 'minecraft:bone_block 9 個',
      '燃料（1 枠）': 'minecraft:coal 2 個',
      'できた物（1 枠）': 'minecraft:coal 1 個',
      作る物: 'minecraft:coal',
      速さ: '1 分に 5 個（1 回 12 秒）',
      [MADE]: '6 個（できた物を取り出し続けたとき）',
    })
    expect([r.messages, r.notes]).toEqual([[], []])
  })

  it('[VN-OVEN-TICK] 焼く時間のない生データは、焼き終わらない', async () => {
    const r = await bake({ 0: [BONE, 9], 3: [COAL, 2] }, {})
    expect(r.probe().速さ).toBe('止まっている')
    expect(r.messages).toEqual([expect.stringContaining('入れ直すまで、焼き終わりません')])
  })

  it('[VN-OVEN-FUEL] 最後の 1 個では焼けない。残りの火と、溶岩と、Vinery の燃料', async () => {
    const made = async (fuel: readonly [string, number], more: Record<string, NbtTag> = {}) => (await bake({ 0: [BONE, 60], 3: fuel }, { ...TIMED, ...more })).probe()[MADE]
    expect(await made([COAL, 1])).toMatch(/^0 個/)
    expect(await made([COAL, 1], { BurnTime: nbt.short(241) })).toMatch(/^1 個/)
    expect(await made([COAL, 1], { BurnTime: nbt.short(121), CookTime: nbt.short(120) })).toMatch(/^1 個/)
    expect(await made(['minecraft:lava_bucket', 1])).toMatch(/^60 個/)
    expect(await made(['vinery:cherry_fence', 5])).toMatch(/^5 個/)
    expect((await bake({ 0: [BONE, 1], 3: [COAL, 1] })).messages).toEqual([expect.stringContaining('最後の 1 個は、燃やしても焼けません')])
    expect((await bake({ 0: [BONE, 1] })).messages).toEqual([expect.stringContaining('燃料の枠が空です')])
    const unknown = await bake({ 0: [BONE, 1], 3: ['a:fuel', 9] })
    expect([unknown.messages, unknown.notes]).toEqual([[], [expect.stringContaining('a:fuel の燃える時間が分からない')]])
  })

  it('[VN-OVEN-RECIPE] 余りの物があっても焼ける。足りなければ焼けない', async () => {
    expect((await bake({ 0: [STONE, 1], 1: [BONE, 1], 3: [COAL, 2] })).probe().作る物).toBe(COAL)
    expect((await bake({ 0: [SPONGE, 9], 3: [COAL, 2] })).messages).toEqual([expect.stringContaining('合うレシピがありません')])
    const two = await bake({ 0: [SPONGE, 1], 1: [SPONGE, 1], 2: [BONE, 1], 3: [COAL, 2] })
    expect(two.notes).toEqual([expect.stringContaining('合うレシピが 2 つあるので')])
  })

  it('[VN-OVEN-USE] 番号の合わない材料は、合う枠の全部から減る', async () => {
    // 枠 1 と 2 から 1 個ずつ減るので、9 個ずつで 9 回
    expect((await bake({ 1: [BONE, 9], 2: [BONE, 9], 3: [COAL, 5] })).probe()[MADE]).toMatch(/^9 個/)
    expect((await bake({ 0: [SPONGE, 2], 1: [SPONGE, 2], 3: [COAL, 5] })).probe()).toMatchObject({ 作る物: 'minecraft:diamond 3 個ずつ', [MADE]: '6 個（できた物を取り出し続けたとき）' })
    // 水入りバケツは空のバケツになり、2 回目は作れない
    expect((await bake({ 0: ['minecraft:wet_sponge', 3], 1: ['minecraft:blue_ice', 3], 2: ['minecraft:water_bucket', 1], 3: [COAL, 5] })).probe()[MADE]).toMatch(/^1 個/)
  })

  it('[VN-FULL] できた物の枠がふさがっていると止まる', async () => {
    for (const output of [[COAL, 64], [STONE, 1]] as const) expect((await bake({ 0: [BONE, 1], 3: [COAL, 2], 4: output })).messages).toEqual([expect.stringContaining('入れる空きがありません')])
  })

  it('[VN-FULL] 取り出さなければ、64 を超えた所で止まる', () => {
    const start = slotMap({ 0: [SPONGE, 64], 1: [SPONGE, 64] })
    const end = runOut('oven', TEST_BOOK, start, 64, false)
    expect([end.times, end.slots.get(4)?.count]).toEqual([22, 66])
  })

  it('空のとき、Modpack がないとき、スクリプトのレシピ', async () => {
    expect(Object.keys((await bake({})).probe())).toHaveLength(3)
    const none = await bake({ 0: [BONE, 1], 3: [COAL, 2] }, TIMED, null)
    expect([none.messages, none.notes]).toEqual([[], [expect.stringContaining('Modpack のレシピがない')]])
    const script = readRecipe('kubejs:script/a/1', { type: 'vinery:wood_fired_oven_cooking', ingredients: [{ tag: 'a:t' }], item: 'a:out' })!
    const r = await bake({ 0: [STONE, 1], 3: [COAL, 2] }, TIMED, packOf({ recipes: [script], itemTags: { 'a:t': [STONE] } }))
    expect(r.probe().作る物).toBe('a:out（KubeJS のスクリプトのレシピ）')
  })
})

describe('鍋', () => {
  const B = { 6: [BOWL, 2] } as const
  it('[VN-POT-TICK][VN-POT-USE] 速さと、できる数', async () => {
    const r = await boil({ 0: [BONE, 9], ...B })
    expect(r.probe()).toMatchObject({ 熱: 'vinery:stove で熱している', 入れ物: BOWL, 速さ: '1 分に 2 個（1 回 30 秒）', [MADE]: '2 個（できた物を取り出し続けたとき）' })
    expect([r.messages, r.notes]).toEqual([[], []])
    expect(Object.keys((await boil({})).probe())).toHaveLength(4)
  })

  it('[VN-POT-HEAT] 真下の火のついた熱源だけ', async () => {
    const at = async (under: string, lit: boolean, pack?: CalcModpack) => (await boil({ 0: [BONE, 1], ...B }, pack, under, lit)).messages
    expect(await at('minecraft:smoker', true)).toEqual([])
    expect(await at('vinery:stove', false)).toEqual([expect.stringContaining('火が消えている')])
    expect(await at('minecraft:campfire', true)).toEqual([expect.stringContaining('真下に熱源がない')])
    const tagged = (values: string[] | undefined) => packOf({ tagOwners: ['vinery'], blockTags: values ? { 'vinery:allows_cooking_on_pot': values } : {} })
    expect(await at('minecraft:campfire', true, tagged(['minecraft:campfire']))).toEqual([])
    expect(await at('vinery:stove', true, tagged(undefined))).toEqual([])
    expect((await run(machine(fresh(), A, 'pot', { 0: [BONE, 1], ...B }))).messages).toEqual([expect.stringContaining('真下に熱源がない')])
  })

  it('[VN-POT-VESSEL][VN-FULL] 入れ物がないとき、できた物の枠がふさがっているとき', async () => {
    expect((await boil({ 0: [BONE, 1] })).messages).toEqual([expect.stringContaining('minecraft:bowl がありません')])
    expect((await boil({ 0: [BONE, 1], ...B, 7: [STONE, 1] })).messages).toEqual([expect.stringContaining('入れる空きがありません')])
  })

  it('[VN-POT-RECIPE][VN-POT-FD] 余りの物があっても作れる。Farmer\'s Delight のレシピは使わない', async () => {
    const ICE = 'minecraft:packed_ice'
    expect((await boil({ 0: [BONE, 1], 1: [STONE, 1], ...B })).probe().作る物).toBe(COAL)
    expect((await boil({ 0: [ICE, 1], 1: [ICE, 1], ...B })).messages).toEqual([expect.stringContaining('合うレシピがありません')])
  })
})

describe('発酵の樽', () => {
  it('[VN-BARREL-TICK][VN-BARREL-LOAD] 速さと、置いたあとに動かないこと', async () => {
    const r = await ferment({ 0: [BOTTLE, 5], 2: [BONE, 3] })
    expect(r.probe()).toMatchObject({ 'ワインの瓶（1 枠）': 'vinery:wine_bottle 5 個', 速さ: '1 分に 24 個（1 回 2.5 秒）', [MADE]: '3 個（できた物を取り出し続けたとき）' })
    expect(r.messages).toEqual([expect.stringContaining('ワールドを開き直したあとは動きません')])
    expect(Object.keys((await ferment({})).probe())).toHaveLength(3)
  })

  it('[VN-BARREL-USE] 材料 1 つごとに、合う枠の全部から減る', async () => {
    // 2 枠の同じ物を使うレシピでは、1 回に 2 個ずつ減る
    expect((await ferment({ 0: [BOTTLE, 9], 2: [SPONGE, 8], 3: [SPONGE, 8] })).probe()[MADE]).toMatch(/^4 個/)
  })

  it('[VN-BARREL-RECIPE][VN-BARREL-VESSEL][VN-FULL] 止まる理由', async () => {
    expect((await ferment({ 0: [BOTTLE, 1], 2: [BONE, 1], 3: [STONE, 1] })).messages).toEqual([expect.stringContaining('枠の数も、レシピと同じに')])
    expect((await ferment({ 2: [BONE, 1] })).messages).toEqual([expect.stringContaining('vinery:wine_bottle がありません')])
    expect((await ferment({ 0: [BOTTLE, 1], 1: [COAL, 1], 2: [BONE, 1] })).messages).toEqual([expect.stringContaining('取り出すまで、次を作れません')])
  })
})

describe('圧搾機と入れ物', () => {
  it('[VN-PRESS] リンゴだけを潰す', async () => {
    expect((await press({ 0: ['minecraft:apple', 3] })).probe().速さ).toBe('1 分に 16.7 個（1 個 3.6 秒）')
    expect((await press({})).probe().速さ).toBe('止まっている')
    expect((await press({ 0: [STONE, 3] })).messages).toEqual([expect.stringContaining('minecraft:stone を潰せません')])
    expect((await press({ 0: ['minecraft:apple', 3], 1: [STONE, 1] })).messages).toEqual([expect.stringContaining('空きがありません')])
  })

  it('[VN-STORAGE][VN-SHELF] 枠の数', async () => {
    expect((await run(store(fresh(), A, 'wine_rack_3', { 0: [STONE, 5] }))).probe()).toEqual({ 枠: '18 枠（空き 17 枠）', 中身: 'minecraft:stone 5 個' })
    expect((await run(store(fresh(), A, 'shelf'))).probe().枠).toBe('9 枠（空き 9 枠）。1 枠に 1 個。手でだけ出し入れする')
  })

  it('[VN-GRAPE] ぶどうの鉢', async () => {
    const pot = async (props: Record<string, string>) => (await run(fresh().place(A, 'vinery:grapevine_pot', props))).probe()
    expect(await pot({ stage: '6', storage: '6', type: 'white' })).toEqual({ ぶどう: '白 6 / 9 個', 取り出せる果汁: '瓶 2 本' })
    expect((await pot({ stage: '3', storage: '9', type: 'red' })).取り出せる果汁).toContain('まだない')
    expect((await pot({ stage: '6', storage: '7', type: 'red' })).取り出せる果汁).toContain('取り出せない')
    expect((await pot({})).ぶどう).toBe('なし')
  })

  it('ほかのブロックと、重なるリージョンの後ろのブロックは出さない', async () => {
    expect((await run(fresh().place(A, 'vinery:chair', { facing: 'north' }))).probes).toEqual([])
    const both = new Blueprint('x', 'litematic', 2975, [...store(fresh(), A, 'shelf').toBlueprint().regions, ...store(fresh(), A, 'wine_box').toBlueprint().regions])
    expect((await runVinery(both, { pack: null, ports: [] })).probes).toHaveLength(1)
    expect(vineryPlugin().supports(both, null)).toBe(true)
    expect(vineryPlugin().id).toBe('vinery')
  })

  it('壊れた生データの物は読まない', async () => {
    const items = nbt.list('compound', [nbt.compound({ Slot: nbt.byte(99), id: nbt.string(STONE), Count: nbt.byte(1) }), nbt.compound({ id: nbt.string(STONE) })])
    for (const data of [nbt.compound({ Items: items }), nbt.compound({ Items: nbt.list('int', [nbt.int(1)]) }), undefined])
      expect((await run(fresh().place(A, 'vinery:wine_rack_5', { facing: 'north', open: 'false' }, data))).probe().中身).toBe('なし')
  })

  it('[VN-PORTS][VN-SHELF] Create に渡す口', async () => {
    const { contact, block } = await VINERY_TRANSPORT.load()
    const state = (name: string) => fresh().place(A, `vinery:${name}`, {}).toBlueprint().get(A)!
    expect(contact(state('wine_press'))).toMatchObject({ items: true, unhandled: expect.stringContaining('VN-PORTS') })
    expect(contact(state('wine_rack_3'))).toMatchObject({ items: true })
    expect(contact(state('shelf'))).toMatchObject({ items: false })
    expect([contact(state('chair')), block()]).toEqual([{ items: false, fluids: [], solid: [] }, null])
  })
})
