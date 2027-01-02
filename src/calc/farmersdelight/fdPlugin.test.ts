import { describe, expect, it } from 'vitest'
import { blueprintFixture, state, type BlueprintFixture } from '../../../tests/fixtures/blueprintFixture'
import { inner, plain, pot, type Slots } from '../../../tests/fixtures/farmersdelight/fdRigs'
import { Blueprint } from '../../domain/blueprint'
import { nbt, type NbtCompound, type NbtTag } from '../../domain/nbt'
import type { Vec3 } from '../../domain/vec3'
import { readRecipe, type RecipeBook } from '../../io/modpack/recipes'
import type { CalcModpack } from '../calcPlugin'
import { readFdConfig } from './fdBlocks'
import { farmersDelightPlugin, runFarmersDelight } from './fdPlugin'
import { FARMERS_DELIGHT_TRANSPORT } from './fdTransport'

const FD = 'farmersdelight:'
const item = (id: string) => ({ item: id })
const cook = (id: string, ingredients: unknown[], result: unknown, more = {}) => readRecipe(id, { type: `${FD}cooking`, ingredients, result, ...more })!
const cut = (id: string, input: string, tool: unknown, result: unknown[]) => readRecipe(id, { type: `${FD}cutting`, ingredients: [item(input)], tool, result })!
const RECIPES = [
  cook('t:rice', [item(`${FD}rice`)], item(`${FD}cooked_rice`), { cookingtime: 100 }),
  cook('t:cider', [item('minecraft:apple'), { tag: 't:sweet' }], item(`${FD}apple_cider`)),
  cook('t:roll', [item('t:cabbage')], { item: `${FD}dumplings`, count: 2 }),
  cook('t:soup', [item('t:mushroom')], item('minecraft:mushroom_stew'), { container: item('minecraft:bowl') }),
  cook('t:two_a', [item('t:two')], item('t:a')),
  cook('kubejs:script/1', [item('t:two')], item('t:b')),
  cut('t:beef', 'minecraft:beef', { tag: 't:knives' }, [{ item: 't:patty', count: 2 }, { item: 't:fat', chance: 0.25 }]),
  cut('t:hay_a', 'minecraft:hay_block', { tag: 't:knives' }, [item('t:straw')]),
  cut('t:hay_b', 'minecraft:hay_block', { tag: 't:knives' }, [item('t:string')]),
]
const bookOf = (more: Partial<RecipeBook> = {}): RecipeBook => ({ recipes: RECIPES, scriptsChangeRecipes: false, itemTags: { 't:sweet': ['minecraft:sugar'], 't:knives': [`${FD}iron_knife`, 't:knife'] }, ...more })
const packOf = (book = bookOf(), config: string | null = null): CalcModpack => ({ hasNamespace: () => true, config: async () => config, recipeBook: async () => book })

const P: Vec3 = [1, 1, 1]
async function run(make: (fx: BlueprintFixture) => void, pack: CalcModpack | null = packOf()) {
  const fx = blueprintFixture()
  make(fx)
  const r = await runFarmersDelight(fx.toBlueprint(), { pack, ports: [] })
  return { probe: Object.fromEntries((r.probes!.at(-1)?.values ?? []).map((v) => [v.label, v.value.value])), messages: r.issues.map((i) => i.message), notes: r.assumptions.map((a) => a.message), summary: r.summary.map((s) => s.value.value) }
}
const boil = (items: Slots, pack?: CalcModpack | null, below: string | null = 'minecraft:magma_block') =>
  run((fx) => {
    pot(fx, P, items)
    if (below) fx.place([1, 0, 1], below)
  }, pack)

describe('調理鍋', () => {
  it('[FD-POT-TICK][FD-POT-SLOTS][FD-POT-SERVE] 作る物と速さ、よそう入れ物を出す', async () => {
    const r = await boil({ 0: [`${FD}rice`, 12], 7: ['minecraft:bowl', 3], 8: [`${FD}cooked_rice`, 2] })
    expect(r).toMatchObject({ messages: [], notes: [], summary: ['1 個'] })
    expect(r.probe).toEqual({
      熱: 'minecraft:magma_block で熱している',
      材料: `${FD}rice 12 個`,
      できた物: `${FD}cooked_rice 2 個`,
      作る物: `${FD}cooked_rice（材料は 12 回分）`,
      速さ: '1 分に 12 個（1 回 5 秒）',
      よそう入れ物: 'minecraft:bowl（枠に 3 個）。ないと、できた物は取り出し口に出ず、64 個で止まる',
    })
    const drink = await boil({ 4: ['minecraft:sugar', 1], 5: ['minecraft:apple', 3] })
    expect(drink.probe['よそう入れ物']).toMatch(/^minecraft:glass_bottle（枠に 0 個）/)
    const plate = await boil({ 0: ['t:cabbage', 1] })
    expect(plate.probe).toMatchObject({ 作る物: `${FD}dumplings 2 個ずつ（材料は 1 回分）`, 速さ: '1 分に 12 個（1 回 10 秒）', よそう入れ物: 'いらない' })
  })

  it('[FD-POT-RECIPE] 材料の枠の数と種類が、レシピと同じでなければ作れない', async () => {
    const wrong = await boil({ 0: [`${FD}rice`, 1], 1: [`${FD}rice`, 1] })
    expect(wrong.messages[0]).toContain(`調理鍋の材料（${FD}rice、${FD}rice）に合うレシピがありません`)
    expect((await boil({ 0: ['minecraft:apple', 1], 1: ['minecraft:apple', 1] })).messages).toHaveLength(1)
    expect(await boil({})).toMatchObject({ messages: [], notes: [], summary: [] })
  })

  it('[FD-POT-RECIPE] NBT の条件のある材料は、その NBT を持つ物だけが合う', async () => {
    const potion = (type: string) => ({ type, item: 'minecraft:potion', nbt: '{Potion:"minecraft:water"}' })
    const tag = (more: Record<string, NbtTag> = {}) => nbt.compound({ Potion: nbt.string('minecraft:water'), ...more })
    const made = async (type: string, t?: NbtCompound) => (await boil({ 0: ['minecraft:potion', 1, t] }, packOf(bookOf({ recipes: [cook('t:tea', [potion(type)], item('t:tea'))] })))).messages.length === 0
    for (const type of ['forge:nbt', 'forge:partial_nbt']) {
      expect(await made(type, tag())).toBe(true)
      expect(await made(type)).toBe(false)
      expect(await made(type, nbt.compound({ Potion: nbt.string('minecraft:swiftness') }))).toBe(false)
    }
    expect(await made('forge:partial_nbt', tag({ Extra: nbt.int(1) }))).toBe(true)
    expect(await made('forge:nbt', tag({ Extra: nbt.int(1) }))).toBe(false)
  })

  it('[FD-POT-PICK] 合うレシピが 2 つあり、順が分からなければ、仮定に載せる', async () => {
    const note = (await boil({ 0: ['t:two', 1] })).notes
    expect(note).toEqual(['同じ材料のレシピが 2 つ以上あり、ゲームがどれを使うか分からない。KubeJS のスクリプトのレシピ とみなした'])
  })

  it('[FD-POT-FULL] 別の料理が残っているか、料理がたまっていれば、止まる', async () => {
    const RICE = [`${FD}rice`, 1] as const
    const COOKED = `${FD}cooked_rice`
    const stop = async (items: Slots, config?: string) => (await boil({ 0: RICE, ...items }, packOf(bookOf(), config ?? null))).messages.map((m) => m.slice(0, 18))
    expect(await stop({ 6: ['t:a', 1] })).toEqual(['調理鍋に、別の料理（t:a）が残って'])
    expect((await stop({ 6: [COOKED, 64] }))[0]).toBe('調理鍋に料理が 64 個たまっていま')
    // よそう入れ物があれば、料理の枠は空く。出口がいっぱいか、別の物なら空かない
    const bowl = { 6: [COOKED, 64], 7: ['minecraft:bowl', 1] } as const
    expect(await stop(bowl)).toEqual([])
    expect(await stop({ ...bowl, 8: [COOKED, 15] })).toEqual([])
    expect(await stop({ ...bowl, 8: [COOKED, 16] })).toHaveLength(1)
    expect(await stop({ ...bowl, 8: ['t:a', 1] })).toHaveLength(1)
    // スープは、設定で重ならなくなる
    const soup = { 0: ['t:mushroom', 1], 6: ['minecraft:mushroom_stew', 64], 7: ['minecraft:bowl', 1], 8: ['minecraft:mushroom_stew', 1] } as const
    expect(await stop(soup)).toEqual([])
    expect(await stop(soup, '{"enableStackableSoupSize": false}')).toHaveLength(1)
  })

  it('[FD-HEAT][FD-CONDUCT] 下の熱源で熱する。ホッパーとシュートは熱を通す', async () => {
    const heat = async (blocks: readonly [string, Record<string, string>?][], book = bookOf()) =>
      run((fx) => {
        pot(fx, [0, 2, 0], { 0: [`${FD}rice`, 1] })
        blocks.forEach(([id, props], i) => fx.place([0, 1 - i, 0], id, props))
      }, packOf(book))
    expect((await heat([])).messages).toEqual(['調理鍋に材料が入っていますが、下に熱源がないので作れません。'])
    const cold = await heat([[`${FD}stove`, { facing: 'north', lit: 'false' }]])
    expect(cold.probe).toMatchObject({ 熱: `${FD}stove の火が消えている`, 速さ: '止まっている' })
    expect((await heat([['minecraft:hopper'], ['minecraft:lava']])).summary).toEqual(['1 個'])
    expect((await heat([['minecraft:hopper'], ['minecraft:stone']])).summary).toEqual([])
    expect((await heat([['minecraft:stone'], ['minecraft:lava']])).summary).toEqual([])
    // Modpack のタグが読めれば、そちらを使う
    const tagged = bookOf({ tagOwners: ['farmersdelight'], blockTags: { [`${FD}heat_sources`]: ['minecraft:stone'] } })
    expect((await heat([['minecraft:stone']], tagged)).summary).toEqual(['1 個'])
    expect((await heat([['minecraft:lava']], tagged)).summary).toEqual([])
  })

  it('[FD-RECIPE-READ] レシピがなければ、できる物は出さない', async () => {
    const r = await boil({ 0: [`${FD}rice`, 1] }, null)
    expect(r).toMatchObject({ messages: [], notes: ['Modpack のレシピがないので、調理鍋とまな板でできる物は計算していない'], summary: [] })
  })
})

describe('コンロとフライパン', () => {
  const stove = (lit: string | undefined, above: string | null, items: Slots) =>
    run((fx) => {
      fx.place(P, `${FD}stove`, { facing: 'north', ...(lit === undefined ? {} : { lit }) }, plain(`${FD}stove`, items))
      if (above) fx.place([1, 2, 1], above)
    })
  it('[FD-STOVE] 火と、上のブロックで、焼けるかが決まる', async () => {
    expect((await stove('true', null, { 0: ['minecraft:beef', 1] })).probe).toEqual({ 火: 'ついている', 焼いている物: 'minecraft:beef 1 個', 焼けるか: '焼ける（空き 5 個分）' })
    expect((await stove('false', null, {})).probe).toMatchObject({ 火: '消えている', 焼けるか: '火が消えている' })
    const blocked = await stove('true', 'minecraft:stone', { 0: ['minecraft:beef', 1] })
    expect(blocked.messages[0]).toContain('コンロの上に minecraft:stone があるので')
    expect(blocked.notes).toHaveLength(1)
    expect((await stove(undefined, 'minecraft:stone', {})).probe['焼けるか']).toBe('上がふさがっている')
  })

  it('[FD-SKILLET] 下が熱いときだけ焼ける', async () => {
    const skillet = (heat: boolean, total: number | null, items: Slots) =>
      run((fx) => {
        fx.place(P, `${FD}skillet`, { facing: 'north', support: 'false' }, inner(`${FD}skillet`, 1, items, total === null ? {} : { CookTimeTotal: nbt.int(total) }))
        if (heat) fx.place([1, 0, 1], 'minecraft:magma_block')
      })
    const beef = { 0: ['minecraft:beef', 3] } as const
    expect((await skillet(true, 120, beef)).probe).toMatchObject({ 焼いている物: 'minecraft:beef 3 個', 速さ: '1 分に 10 個（1 個 6 秒）' })
    expect((await skillet(false, 120, beef)).messages).toEqual(['フライパンに物が入っていますが、下に熱源がないので焼けません。'])
    expect((await skillet(true, null, beef)).probe).not.toHaveProperty('速さ')
    expect((await skillet(true, 120, {})).messages).toEqual([])
  })
})

describe('まな板', () => {
  const board = (on: string | null, tools: Slots, pack?: CalcModpack | null, facing = 'east') =>
    run((fx) => {
      fx.place(P, `${FD}cutting_board`, { facing: 'north', waterlogged: 'false' }, inner(`${FD}cutting_board`, 1, on ? { 0: [on, 1] } : {}))
      fx.place([0, 1, 1], 'minecraft:dispenser', { facing, triggered: 'false' }, plain('minecraft:dispenser', tools))
    }, pack)
  const KNIFE = { 0: [`${FD}iron_knife`, 1], 1: ['minecraft:shears', 1], 2: ['t:knife', 1] } as const

  it('[FD-BOARD-CUT] 置いてある物と道具で、できる物が決まる', async () => {
    const r = await board('minecraft:beef', KNIFE)
    expect(r.probe).toMatchObject({ 置いてある物: 'minecraft:beef', [`${FD}iron_knife で切ると`]: 't:patty 2 個、t:fat 1 個（1 個ずつ 25%）', 'minecraft:shears で切ると': '切れない' })
    const two = await board('minecraft:hay_block', KNIFE)
    expect(two.notes[0]).toContain('2 つ以上あり')
  })

  it('[FD-BOARD-DISPENSER] まな板を向いたディスペンサーの、決まった道具だけが切る', async () => {
    expect((await board('minecraft:beef', KNIFE)).probe['t:knife で切ると']).toBe('切れない')
    expect((await board('minecraft:beef', KNIFE, packOf(bookOf(), '{"dispenserToolsCuttingBoard": false}'))).probe[`${FD}iron_knife で切ると`]).toBe('切れない')
    expect((await board('minecraft:beef', KNIFE, packOf(), 'west')).probe).toEqual({ 置いてある物: 'minecraft:beef', ディスペンサーの道具: 'なし' })
    expect((await board(null, KNIFE)).probe['置いてある物']).toBe('なし')
    expect(Object.keys((await board('minecraft:beef', KNIFE, null)).probe)).toHaveLength(2)
  })
})

describe('Lithium', () => {
  it('[FD-POT-SIDES] Lithium があると、鍋の下のホッパーに注意を出す', async () => {
    const boil = (mods: readonly string[], below: string) =>
      run(
        (fx) => {
          fx.place([0, 1, 0], below, { facing: 'down', enabled: 'true' }).place([0, 0, 0], 'minecraft:magma_block')
          pot(fx, [0, 2, 0], { 0: [`${FD}rice`, 5], 7: ['minecraft:bowl', 5] })
        },
        { ...packOf(), modIds: () => mods },
      ).then((r) => r.messages.filter((m) => m.includes('Lithium')).length)
    expect([await boil(['lithium'], 'minecraft:hopper'), await boil([], 'minecraft:hopper'), await boil(['lithium'], 'minecraft:magma_block')]).toEqual([1, 0, 0])
  })
})

describe('1.20.1 の Farmer\'s Delight 1.3', () => {
  const at = (make: (fx: BlueprintFixture) => void, config: string | null = null) => {
    const fx = blueprintFixture({ dataVersion: 3465 })
    make(fx)
    return runFarmersDelight(fx.toBlueprint(), { pack: packOf(bookOf(), config), ports: [] }).then((r) => ({ probe: Object.fromEntries((r.probes!.at(-1)?.values ?? []).map((v) => [v.label, v.value.value])), messages: r.issues.map((i) => i.message) }))
  }

  it('[FD-VERSION][FD-STOVE] コンロの中身は Inventory から読む', async () => {
    const r = await at((fx) => void fx.place(P, `${FD}stove`, { facing: 'north', lit: 'true' }, inner(`${FD}stove`, 6, { 0: ['minecraft:beef', 1] })))
    expect(r.probe['焼いている物']).toBe('minecraft:beef 1 個')
  })

  it('[FD-VERSION][FD-SKILLET] 水に浸かったフライパンは、物を落とす', async () => {
    const wet = await at((fx) => void fx.place([1, 0, 1], 'minecraft:magma_block').place(P, `${FD}skillet`, { facing: 'north', support: 'false', waterlogged: 'true' }, inner(`${FD}skillet`, 1, { 0: ['minecraft:beef', 2] }, { CookTimeTotal: nbt.int(100) })))
    expect(wet.messages[0]).toContain('水に浸かっている')
    expect(wet.probe).not.toHaveProperty('速さ')
  })

  it('[FD-VERSION][FD-BOARD-CUT][FD-BOARD-DISPENSER] まな板は重なった物を持ち、どの道具でも切れる。設定は TOML', async () => {
    const board = (config: string | null) =>
      at((fx) => {
        fx.place(P, `${FD}cutting_board`, { facing: 'north', waterlogged: 'false' }, inner(`${FD}cutting_board`, 1, { 0: ['minecraft:beef', 3] }))
        fx.place([0, 1, 1], 'minecraft:dispenser', { facing: 'east', triggered: 'false' }, plain('minecraft:dispenser', { 0: ['t:knife', 1] }))
      }, config)
    expect((await board(null)).probe).toMatchObject({ 置いてある物: 'minecraft:beef 3 個', 't:knife で切ると': 't:patty 2 個、t:fat 1 個（1 個ずつ 25%）' })
    expect((await board('[overrides]\n\tenableCuttingBoardDispenserBehavior = false\n')).probe['t:knife で切ると']).toBe('切れない')
  })

  it('[FD-VERSION][FD-POT-FULL] 重なるスープは、設定の一覧で決まる', () => {
    const soups = (text: string | null) => readFdConfig(text, '1.3').soups.length
    expect([soups(null), soups('[overrides.stack_size]\nenableStackableSoupItems = false'), soups('[overrides.stack_size]\nsoupItemList = ["minecraft:rabbit_stew"]')]).toEqual([3, 0, 1])
  })

  it('[FD-VERSION][FD-POT-SIDES][FD-BASKET] かごは 2 種。まな板に物が入る。鍋は横からも取り出せる', async () => {
    const table = await FARMERS_DELIGHT_TRANSPORT.load(null, blueprintFixture({ dataVersion: 3465 }).toBlueprint())
    expect(table.contact(state(`${FD}cutting_board`))).toMatchObject({ items: true, keepsItems: true })
    expect(table.contact(state(`${FD}cooking_pot`))).toMatchObject({ unhandled: expect.stringContaining('上のほかの面から取り出せる') as string })
    for (const name of ['wooden_basket', 'bamboo_basket']) expect((await at((fx) => void fx.place(P, FD + name, { facing: 'up', enabled: 'true' }, plain(FD + name, {})))).probe['落ちた物を拾う所']).toBe('up の側と、かごの中')
  })
})

describe('入れ物', () => {
  it('[FD-STORAGE-SLOTS][FD-BASKET] 枠と中身、かごが拾う所を出す', async () => {
    const store = (name: string, props: Record<string, string>) => run((fx) => void fx.place(P, FD + name, props, plain(FD + name, { 0: ['minecraft:stick', 5], 26: ['minecraft:stick', 2], 27: ['t:a', 1] })))
    expect((await store('oak_cabinet', { facing: 'north', open: 'false' })).probe).toEqual({ 枠: '27 枠（空き 25 枠）', 中身: 'minecraft:stick 7 個' })
    expect((await store('basket', { facing: 'up', enabled: 'true' })).probe['落ちた物を拾う所']).toBe('up の側と、かごの中')
    expect((await store('basket', { facing: 'up', enabled: 'false' })).probe['落ちた物を拾う所']).toBe('赤石の信号で止まっている')
  })

  it('[FD-POT-SIDES][FD-STORAGE-SLOTS] Create から見た口を答える', async () => {
    const table = await FARMERS_DELIGHT_TRANSPORT.load(null, blueprintFixture().toBlueprint())
    const contact = (id: string) => table.contact(state(id))
    expect(contact(`${FD}cooking_pot`)).toMatchObject({ items: true, unhandled: expect.stringContaining('下から取り出せる') as string })
    expect(contact(`${FD}basket`)).toMatchObject({ items: true, unhandled: expect.stringContaining('拾う') as string })
    expect(contact(`${FD}oak_cabinet`)).toEqual({ items: true, fluids: [], solid: [] })
    expect(contact(`${FD}stove`)).toMatchObject({ items: false })
    expect(contact(`${FD}tatami`)).toEqual({ items: false, fluids: [], solid: [] })
    expect(table.block()).toBeNull()
  })

  it('生データが読めなければ空とみなす。重なる位置は、先のリージョンだけ', async () => {
    const odd = await run((fx) => void fx.place(P, `${FD}basket`, { facing: 'up' }, nbt.compound({ Items: nbt.list('int', [nbt.int(1)]) })))
    expect(odd.probe['中身']).toBe('なし')
    const region = () => blueprintFixture().place(P, `${FD}oak_cabinet`).toBlueprint().regions[0]!
    expect((await runFarmersDelight(new Blueprint('x', 'litematic', 2975, [region(), region()]), { pack: null, ports: [] })).probes).toHaveLength(1)
  })

  it('対象のブロックがある設計図だけを受け持つ', () => {
    const plugin = farmersDelightPlugin()
    const has = (id: string) => plugin.supports(blueprintFixture().place(P, id).toBlueprint(), null)
    expect([has(`${FD}stove`), has(`${FD}tatami`), has('minecraft:stone')]).toEqual([true, false, false])
  })
})
