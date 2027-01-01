import { describe, expect, it } from 'vitest'
import { blueprintFixture, type BlueprintFixture } from '../../../tests/fixtures/blueprintFixture'
import { aware, centrifuge, chest, chute, dsu, filler, hopper, levitation, sorter, TEST_BOOK, yttrRigs } from '../../../tests/fixtures/yttr/ytRigs'
import { Blueprint } from '../../domain/blueprint'
import { nbt, type NbtTag } from '../../domain/nbt'
import type { Vec3 } from '../../domain/vec3'
import type { ProcessingRecipe, RecipeBook } from '../../io/modpack/recipes'
import type { CalcModpack } from '../calcPlugin'
import { runYttr, yttrPlugin } from './ytPlugin'

const O: Vec3 = [1, 1, 1]
const DIRT = 'minecraft:dirt'
const packOf = (book: RecipeBook): CalcModpack => ({ hasNamespace: () => true, config: async () => null, list: async () => [], recipeBook: async () => book })
const fresh = blueprintFixture
const rig = (id: string): BlueprintFixture => yttrRigs().find((r) => r.id === id)!.build

async function run(fx: BlueprintFixture, pack: CalcModpack | null = packOf(TEST_BOOK), pos: Vec3 | null = null) {
  const r = await runYttr(fx.toBlueprint(), { pack, ports: [] })
  const probe = pos ? r.probes!.find((p) => p.pos.join() === pos.join()) : r.probes![0]
  return { values: Object.fromEntries((probe?.values ?? []).map((v) => [v.label, v.value.value])) as Record<string, string>, issues: r.issues.map((i) => i.message), notes: r.assumptions.map((a) => a.message), count: r.probes!.length }
}

describe('遠心分離機', () => {
  it('[YT-CENTRIFUGE][YT-CENTRIFUGE-TICK] できる物と速さ', async () => {
    const r = await run(rig('spin-run'))
    expect(r.values).toMatchObject({ 材料: 'minecraft:flint 60 個', 燃料: 'minecraft:coal 3 個', できた物: 'なし', 作る物: 'minecraft:diamond 1 個、minecraft:emerald 2 個（minecraft:flint 3 個から）', 速さ: '1 分に 24 回（1 回 2.5 秒）' })
    expect(r.issues).toEqual([])
  })

  it('[YT-CENTRIFUGE][YT-CENTRIFUGE-FUEL][YT-CENTRIFUGE-FULL] 止まる理由', async () => {
    expect((await run(rig('spin-few'))).issues[0]).toContain('1 回に 3 個使う')
    expect((await run(rig('spin-no-fuel'))).issues[0]).toContain('燃料がありません')
    expect((await run(rig('spin-burning'))).values).toMatchObject({ 燃料: '燃えている分だけ', 速さ: '1 分に 24 回（1 回 2.5 秒）' })
    for (const id of ['spin-full', 'spin-other']) {
      const r = await run(rig(id))
      expect([r.values['速さ'], r.issues[0]]).toEqual(['止まっている', expect.stringContaining('枠に空きがありません')])
    }
    expect((await run(rig('spin-fits'))).issues).toEqual([])
    expect((await run(centrifuge(fresh(), O, { 0: [DIRT, 1] }))).issues[0]).toContain('合うレシピがありません')
    expect((await run(centrifuge(fresh(), O, {}))).issues).toEqual([])
  })

  it('[YT-CENTRIFUGE] レシピがなければ仮定に載せる。合うレシピが 2 つなら、選び方を仮定に載せる。タグの材料も合う', async () => {
    expect((await run(rig('spin-run'), null)).notes[0]).toContain('Modpack のレシピがない')
    const flint = TEST_BOOK.recipes[0]!
    const tagged: ProcessingRecipe = { ...flint, id: 'rigs:b', items: [], tags: ['a:none', 'a:t'] }
    const two = await run(rig('spin-run'), packOf({ ...TEST_BOOK, recipes: [flint, tagged], itemTags: { 'a:t': ['minecraft:flint'] } }))
    expect(two.notes[0]).toContain('合うレシピが 2 つある')
  })
})

describe('充填機と虚無のろ過器', () => {
  it('[YT-FILLER][YT-FILLER-SHOTS] 1 回の時間と弾の数', async () => {
    expect((await run(rig('fill-one'))).values['動き']).toBe('1 回 3 秒で、缶に 18 発入る（1024 発まで）')
    expect((await run(rig('fill-empty'))).values['動き']).toContain('1 回 8.05 秒')
  })

  it('[YT-FILLER] 止まる理由', async () => {
    const can = ['yttr:empty_ammo_can', 1] as const
    const gas = ['yttr:glowing_gas', 1] as const
    const why = async (fx: BlueprintFixture) => (await run(fx)).values['動き']
    expect(await why(rig('fill-other-mode'))).toContain('別の種類の弾')
    expect(await why(rig('fill-full'))).toContain('缶がいっぱい')
    expect(await why(rig('fill-no-gas'))).toContain('yttr:glowing_gas がない')
    expect(await why(rig('fill-done'))).toContain('できた缶が残っている')
    expect(await why(rig('fill-rest'))).toContain('別の物が残っている')
    expect(await why(filler(fresh(), O, { 0: [DIRT, 1], 1: gas, 2: can }))).toContain('弾の材料がない')
    expect(await why(filler(fresh(), O, { 0: ['minecraft:redstone', 1], 1: gas, 2: [DIRT, 1] }))).toContain('缶がない')
    expect(await why(filler(fresh(), O, { 0: ['minecraft:redstone', 1], 1: gas }))).toContain('缶がない')
    expect(await why(filler(fresh(), O, { 0: ['yttr:void_bucket', 2], 1: gas, 2: can }))).toContain('バケツが 2 個以上')
    const empty = await run(filler(fresh(), O, {}))
    expect([empty.values['動き'], empty.issues]).toEqual(['空', []])
  })

  it('[YT-CONFIG] 設定で使えない弾は入らない', async () => {
    const pack = (css: string): CalcModpack => ({ ...packOf(TEST_BOOK), config: async () => css })
    const css = '/* #rifle { allow-explode: off; } */ #general { allow-explode: off; } #rifle {\n allow-void: off; /* allow-explode: off; */ allow-fire: off;\n allow-explode: on; }'
    const why = async (id: string) => (await run(rig(id), pack(css))).values['動き']
    expect(await why('fill-fire')).toContain('設定（config/yttr.css）でこの弾を使えない')
    expect(await why('fill-void')).toContain('使えない')
    expect(await why('fill-explode')).toContain('2 発入る')
  })

  it('[YT-VOID-FILTER] 動かないと知らせる', async () => {
    const r = await run(rig('void-filter'))
    expect([r.values['動き'], r.issues.length]).toEqual(['止まっている（この版では動かない）', 1])
  })
})

describe('物を運ぶブロック', () => {
  it('[YT-CHUTE-MODE][YT-CHUTE-PATH] シュートの向きと先', async () => {
    const at: Vec3 = [1, 2, 1]
    expect((await run(rig('chute-chest'), null, at)).values).toEqual({ 運ぶ向き: '下', 先: 'minecraft:chest に入る' })
    expect((await run(rig('chute-stone'), null, at)).values).toEqual({ 運ぶ向き: '詰まっている', 先: 'なし' })
    expect((await run(rig('chute-drop'), null, at)).values['先']).toBe('外へ出る')
    expect((await run(rig('lift-chutes'), null, O)).values).toEqual({ 運ぶ向き: '上', 先: 'minecraft:chest に入る' })
    expect((await run(chute(chute(fresh(), at, 'pass'), O, 'clogged'), null, at)).values['先']).toBe('yttr:chute で詰まる')
    // 階段の先は、シュートの mode で分かる
    expect((await run(chute(fresh(), at, 'drop').place(O, 'minecraft:oak_stairs'), null, at)).values['先']).toBe('外へ出る')
    expect((await run(fresh().place(at, 'yttr:chute').place(O, 'minecraft:stone'), null, at)).values['先']).toBe('minecraft:stone で詰まる')
  })

  it('[YT-CHUTE-CREATE] Create のシュートから入れると増えることを知らせる', async () => {
    expect((await run(rig('create-chute'))).issues).toEqual([expect.stringContaining('create:chute から Yttr のシュートに物を入れると、ゲームでは物が増えます')])
  })

  it('[YT-LEVITATE] 浮上室の先と速さ', async () => {
    expect((await run(rig('lift-chest'))).values['速さ']).toBe('1 分に 240 個まで')
    const r = await run(rig('lift-stone'))
    expect([r.values['速さ'], r.issues[0]]).toEqual(['止まっている', expect.stringContaining('minecraft:stone で詰まっている')])
    expect((await run(levitation(fresh(), O, 'none', {}))).values['先']).toBe('外へ出る')
  })

  it('[YT-FLOPPER][YT-FLOPPER-ABOVE][YT-INVENTORY] 横のホッパー', async () => {
    expect((await run(rig('flopper-east'))).values).toEqual({ 吸い込む所: 'minecraft:chest', 送る所: 'minecraft:chest', 速さ: '1 分に 150 個まで' })
    expect((await run(rig('flopper-above'))).values['吸い込む所']).toBe('minecraft:chest')
    expect((await run(rig('flopper-depot'))).values).toMatchObject({ 吸い込む所: '何もない（入れ物ではない。落ちた物だけを拾う）', 送る所: 'create:depot' })
  })

  it('[YT-DOPPER][YT-DOPPER-DOWN][YT-DOPPER-SAVE][YT-DOPPER-STUCK][YT-INVENTORY] 両向きのホッパー。片側に入れ物がないと知らせる', async () => {
    expect((await run(rig('dopper-north'))).issues).toEqual([])
    expect((await run(rig('dopper-down'))).issues[0]).toContain('異常終了')
    const one = await run(rig('dopper-one'))
    expect([one.values['送る所'], one.issues[0]]).toEqual(['minecraft:chest、何もない（送れない）', expect.stringContaining('片側に入れ物がありません')])
    const off = fresh().place(O, 'yttr:dopper', { facing: 'north', enabled: 'false' }).place([1, 1, 0], 'extended_drawers:single_drawer').place([1, 1, 2], 'create:shaft').place([1, 2, 1], 'other:box', {}, nbt.compound({ id: nbt.string('other:box') }))
    const r = await run(off)
    expect(r.values).toEqual({ 吸い込む所: 'other:box', 送る所: 'extended_drawers:single_drawer、create:shaft（送れない）', 中身: '保存されない（設計図を置くと空になる）', 速さ: '赤石の信号で止まっている' })
    expect(r.notes).toEqual(['other:box を、物を出し入れできる入れ物とみなした'])
    expect((await run(fresh().place(O, 'yttr:dopper'))).values).toEqual({})
  })

  it('[YT-FLOPPER][YT-DOPPER] Lithium が入っていれば注意を出す', async () => {
    const pack = { ...packOf(TEST_BOOK), modIds: () => ['lithium'] }
    expect((await run(rig('flopper-east'), pack)).issues).toEqual([expect.stringContaining('入れ物から吸い込まないことがあります')])
    expect((await run(rig('dopper-east'), pack)).issues).toEqual([expect.stringContaining('反対側にだけ送ることがあります')])
  })

  it('[YT-AWARE][YT-AWARE-TICK] 意識のあるホッパーが作る物と速さ、止まる理由', async () => {
    const ok = await run(rig('aware-run'))
    expect(ok.values).toMatchObject({ 覚えたレシピ: 'rigs:planks', 作る物: 'minecraft:stick 4 個', 速さ: '1 分に 33.33 個まで' })
    expect([ok.issues, ok.notes]).toEqual([[], []])
    expect((await run(rig('aware-no-recipe'))).issues[0]).toContain('レシピを覚えていません')
    expect((await run(rig('aware-no-target'))).issues[0]).toContain('送る先（何もない）が入れ物ではありません')
    expect((await run(rig('aware-head'))).notes[0]).toContain('minecraft:stone は、頭をふさがない')
    expect((await run(chest(chest(aware(fresh(), O, 'a:gone', { 9: ['minecraft:glass_bottle', 1] }), [1, 0, 1]), [1, 2, 1]))).issues[0]).toContain('残り物がたまっています')
    expect((await run(chest(aware(fresh(), O, 'a:gone', {}), [1, 0, 1]).place([1, 2, 1], 'minecraft:air'), null)).notes).toEqual(['意識のあるホッパーが覚えたレシピ a:gone の中身が分からないので、速さは計算していない'])
    expect((await run(aware(fresh(), O, 'a:gone', {}, 'sideways'))).issues).toHaveLength(0)
  })

  it('[YT-SORTER][YT-SORTER-FRAME][YT-SORTER-TICK] 仕分け屋の左右と額縁', async () => {
    const r = await run(rig('sort-east-right'))
    expect(r.values).toEqual({ 前: 'minecraft:chest（4, 0, 3）', 利き手の側: 'minecraft:chest（3, 0, 4）', 反対の手の側: 'minecraft:chest（3, 0, 2）', 額縁の物: DIRT, 速さ: '1 分に 208.7 個まで（1 回 8 個まで）' })
    expect((await run(rig('sort-no-frame'))).issues[0]).toContain('物を入れた額縁がない')
    const left = await run(rig('sort-no-left'))
    expect([left.values['速さ'], left.issues[0]]).toEqual(['止まっている', expect.stringContaining('反対の手の側に入れ物がない')])
    expect((await run(sorter('north', 'left', {}, DIRT, { skip: 'left' }).fx)).issues[0]).toContain('利き手の側に')
    expect((await run(fresh().place(O, 'yttr:skeletal_sorter'))).values).toEqual({})
  })

  it('[YT-SORTER-FRAME] 空の額縁、離れた額縁、ほかのエンティティは数えない', async () => {
    const fx = sorter('north', 'right', {}, null).fx
    const pos = (...v: number[]) => nbt.list('double', v.map(nbt.double))
    const frame = (id: string, at: ReturnType<typeof pos> | null, item?: string) => nbt.compound({ nbt: nbt.compound({ id: nbt.string(id), ...(item ? { Item: nbt.compound({ id: nbt.string(item) }) } : {}), ...(at ? { Pos: at } : {}) }) })
    fx.entity(frame('minecraft:item_frame', pos(3.5, 1.5, 2.5)))
    fx.entity(frame('minecraft:item_frame', pos(3.5, 5.5, 2.5), DIRT))
    fx.entity(frame('minecraft:item_frame', pos(3.5), DIRT))
    fx.entity(frame('minecraft:item_frame', null, DIRT))
    fx.entity(frame('minecraft:item_frame', nbt.list('string', ['a', 'b', 'c'].map(nbt.string)) as never, DIRT))
    fx.entity(frame('minecraft:pig', pos(3.5, 1.5, 2.5), DIRT))
    fx.entity(nbt.compound({}))
    expect((await run(fx)).values['額縁の物']).toBe('なし')
    // litematic は、エンティティの生データをそのまま持つ
    fx.entity(nbt.compound({ id: nbt.string('minecraft:glow_item_frame'), Pos: pos(3.5, 1.5, 2.9), Item: nbt.compound({ id: nbt.string(DIRT) }) }))
    expect((await run(fx)).values['額縁の物']).toBe(DIRT)
  })
})

describe('入れ物', () => {
  it('[YT-SSD-CREATE] Create のシュートから入れると、上限を超えることを知らせる', async () => {
    expect((await run(rig('create-ssd'))).issues).toEqual([expect.stringContaining('枠ごとの上限を超えて入ります')])
  })

  it('[YT-SSD] 枠の数と上限', async () => {
    expect((await run(rig('ssd'))).values).toEqual({ 枠: '3 枠（空き 3 枠）', 枠ごとの上限: '4・4・8', 中身: 'なし' })
    expect((await run(fresh().place(O, 'yttr:ssd'))).values['枠']).toBe('8 枠（空き 8 枠）')
  })

  it('[YT-DSU][YT-TABLE] DSU は 8 マスで 1 つ', async () => {
    const r = await run(dsu(fresh(), O, { 0: [DIRT, 0], 1: [DIRT, 5] }))
    expect([r.count, r.values]).toEqual([1, { 枠: '45 枠（空き 44 枠）', 中身: `${DIRT} 5 個` }])
    expect((await run(rig('table'))).values).toEqual({ 枠: '27 枠（空き 26 枠）', 中身: 'minecraft:stone 5 個' })
  })
})

it('欠けた生データとプロパティでも計算できる。重なる位置は、先のリージョンだけ', async () => {
  const odd = (Inventory: NbtTag) => run(fresh().place(O, 'yttr:project_table', {}, nbt.compound({ Inventory })))
  expect((await odd(nbt.list('int', [nbt.int(1)]))).values['中身']).toBe('なし')
  expect((await odd(nbt.list('compound', [nbt.compound({ id: nbt.string(DIRT) }), nbt.compound({ id: nbt.string(DIRT), Count: nbt.byte(2) })]))).values['中身']).toBe(`${DIRT} 2 個`)
  expect((await run(fresh().place(O, 'yttr:dsu'))).count).toBe(1)
  expect((await run(fresh().place(O, 'yttr:aware_hopper', {}, nbt.compound({ Recipe: nbt.string('a:gone') })))).issues).toEqual([])
  const region = () => fresh().place(O, 'yttr:ssd').toBlueprint().regions[0]!
  expect((await runYttr(new Blueprint('x', 'litematic', 2975, [region(), region()]), { pack: null, ports: [] })).probes).toHaveLength(1)
})

it('機械がない設計図は対象にしない', () => {
  const supports = (fx: BlueprintFixture) => yttrPlugin().supports(fx.toBlueprint(), null)
  expect([supports(fresh().place(O, DIRT)), supports(fresh().place(O, 'yttr:lamp')), supports(hopper(chute(fresh(), O, 'pass'), [0, 0, 0]))]).toEqual([false, false, true])
})
