import { describe, expect, it } from 'vitest'
import { blueprintFixture, type BlueprintFixture } from '../../../tests/fixtures/blueprintFixture'
import { computerBlock, fluidFilter, itemFilter, lootr, maker, NAMED, packed, parcel, projectTable, reinforcedChest, stack, trashCan, type ItemSpec } from '../../../tests/fixtures/containers/ctRigs'
import { Blueprint } from '../../domain/blueprint'
import { nbt } from '../../domain/nbt'
import type { Vec3 } from '../../domain/vec3'
import type { CalcModpack } from '../calcPlugin'
import { findContainers, loadTableConfig, packageRoute, readPackage } from './ctContainers'
import { containersPlugin, runContainers } from './ctPlugin'
import { COMPUTERCRAFT_TRANSPORT, LOOTR_TRANSPORT, PACKAGES_TRANSPORT, PROJECT_TABLE_TRANSPORT, REINFORCED_CHESTS_TRANSPORT, TRASH_CANS_TRANSPORT } from './ctTransport'

const A: Vec3 = [0, 0, 0]
const B: Vec3 = [1, 0, 0]
const STONE = 'minecraft:stone'
const packOf = (text: string | null): CalcModpack => ({ hasNamespace: () => true, config: async (path) => (path === 'config/projecttable-common.toml' ? text : null) })
const fresh = blueprintFixture

async function run(fx: BlueprintFixture, pack: CalcModpack | null = packOf('')) {
  const r = await runContainers(fx.toBlueprint(), { pack, ports: [] })
  const probe = (pos: Vec3) => Object.fromEntries((r.probes!.find((p) => p.pos.join() === pos.join())?.values ?? []).map((v) => [v.label, v.value.value]))
  return { ...r, probe, messages: r.issues.map((i) => i.message), notes: r.assumptions.map((a) => a.message) }
}

describe('入れ物の Mod', () => {
  it('[CT-CHEST-SLOTS] 強化チェストの枠の数と中身', async () => {
    for (const [kind, size] of [['copper', 45], ['iron', 54], ['gold', 81], ['diamond', 108], ['netherite', 108]] as const) {
      const r = await run(reinforcedChest(fresh(), A, kind, {}, { 0: [STONE, 5], 3: [STONE, 2], 4: ['minecraft:dirt', 9, NAMED], [size]: ['minecraft:sand', 1] }))
      expect(r.probe(A)).toEqual({ 枠: `${size} 枠（空き ${size - 3} 枠）`, 中身: 'minecraft:dirt（データ付き） 9 個、minecraft:stone 7 個' })
      expect(r.summary.map((s) => s.value.value)).toEqual(['1 個'])
    }
    const many = Object.fromEntries(Array.from({ length: 10 }, (_, i): [number, ItemSpec] => [i, [`t:i${i}`, 20 - i]]))
    expect((await run(reinforcedChest(fresh(), A, 'iron', {}, many))).probe(A)['中身']).toMatch(/^t:i0 20 個、.*、ほか 2 種類$/)
    const none = await run(fresh().place(A, 'reinfchest:iron_chest', { facing: 'north' }).place(B, 'reinfchest:other', {}))
    expect([none.probe(A)['中身'], none.probe(B)]).toEqual(['なし', {}])
  })

  it('[CT-CHEST-DOUBLE] 並んだ左と右は 1 つの入れ物になる', async () => {
    const pair = (left: Record<string, string>, right: Record<string, string>, kind = 'iron') =>
      run(reinforcedChest(reinforcedChest(fresh(), A, 'iron', { type: 'left', ...left }), B, kind, { type: 'right', ...right }, { 0: [STONE, 5] }))
    const r = await pair({}, {})
    expect(r.probe(A)).toEqual({ 大きいチェストの枠: '108 枠（空き 107 枠）', 中身: 'minecraft:stone 5 個' })
    expect(r.probe(B)).toEqual(r.probe(A))
    for (const other of [pair({}, {}, 'gold'), pair({}, { type: 'single' }), pair({}, { facing: 'south' }), pair({ facing: 'up' }, {})]) expect((await other).probe(A)['枠']).toBe('54 枠（空き 54 枠）')
  })

  it('[CT-PACKAGE-SLOTS][CT-PACKAGE-NEST][CT-PACKAGE-OVER] パッケージに入る数。超えた分は知らせる', async () => {
    const text = async (item: ItemSpec | null, count: number) => {
      const r = await run(parcel(fresh(), A, item, count))
      return [r.probe(A)['中身'], r.messages.length]
    }
    expect(await text([STONE, 1], 512)).toEqual(['minecraft:stone 512 個 / 512 個', 0])
    expect(await text(null, 0)).toEqual(['空き（1 種類だけ、512 個まで入る）', 0])
    expect(await text(['minecraft:air', 1], 3)).toEqual(['空き（1 種類だけ、512 個まで入る）', 0])
    expect(await text(['packages:package', 1], 10)).toEqual(['packages:package 10 個 / 512 個', 0])
    expect(await text(['packages:package', 1, packed(STONE, 0)], 10)).toEqual(['packages:package（データ付き） 10 個 / 512 個', 0])
    expect(await text(['packages:package', 1, packed(STONE, 3)], 10)).toEqual(['packages:package（データ付き） 10 個 / 8 個', 1])
    const bare = await run(fresh().place(A, 'packages:package', { facing: 'north' }))
    expect([bare.probe(A)['中身'], bare.notes]).toEqual(['空き（1 種類だけ、512 個まで入る）', [expect.stringContaining('64 個まで重なる')]])
  })

  it('[CT-PACKAGE-ONE][CT-PACKAGE-STICKY] 入っている物と同じ物だけを受け取る。粘着するブロックの隣では、空になっても覚えている', async () => {
    const route = (fx: BlueprintFixture, item = STONE) => packageRoute(A, readPackage(fx.toBlueprint(), A), item)
    expect(route(parcel(fresh(), A, [STONE, 1], 3))).toEqual({ outlets: [A], notes: [] })
    expect(route(parcel(fresh(), A, [STONE, 1], 3), 'minecraft:dirt').refused).toContain('minecraft:stone だけが入る')
    expect(route(parcel(fresh(), A, [STONE, 1, NAMED], 3)).refused).toContain('minecraft:stone（データ付き） だけが入る')
    expect(route(parcel(fresh(), A, null)).notes).toHaveLength(1)
    const empty = () => parcel(fresh(), A, null, 0, [STONE, 1])
    expect(route(empty(), 'minecraft:dirt').refused).toBeUndefined()
    for (const block of ['slime_block', 'honey_block']) {
      const fx = empty().place(B, `minecraft:${block}`)
      expect(route(fx, 'minecraft:dirt').refused).toBeDefined()
      expect((await run(fx)).probe(A)['覚えている物']).toBe(STONE)
    }
  })

  it('[CT-MAKER-SLOTS][CT-MAKER-REDSTONE] パッケージ製造台の枠と、赤石で何個できるか。古い形も読む', async () => {
    const all: Record<number, ItemSpec> = { 0: ['minecraft:oak_log', 3], 1: ['minecraft:white_wool', 2], 2: ['minecraft:red_dye', 4], 3: ['minecraft:copper_ingot', 5] }
    const full = (await run(maker(fresh(), A, all))).probe(A)
    expect(full).toMatchObject({ 外側のブロック: 'minecraft:oak_log 3 個', できたパッケージ: 'なし', 赤石の信号が入ると: '1 個できる（材料は 2 回分）' })
    expect((await run(maker(fresh(), A, { 0: all[0]!, 2: all[2]! }))).probe(A)['赤石の信号が入ると']).toBe('何もできない（足りない物: 内側のブロック、銅インゴット）')
    const old = (await run(maker(fresh(), A, { 0: all[0]!, 3: ['packages:package', 2], 4: [STONE, 1] }, 0))).probe(A)
    expect(old).toMatchObject({ 銅インゴット: 'なし', できたパッケージ: 'packages:package 2 個' })
    expect((await run(fresh().place(A, 'packages:package_maker', {}))).probe(A)['できたパッケージ']).toBe('なし')
  })

  it('[CT-TABLE-SLOTS][CT-TABLE-CONFIG] 作業机の枠の数は設定で変わる。設定がなければ仮定に載せる', async () => {
    const fx = () => projectTable(fresh(), A, { 0: ['minecraft:dirt', 4], 9: [STONE, 5] })
    const none = await run(fx(), null)
    expect(none.probe(A)).toEqual({ 入れ物の枠: '18 枠（空き 17 枠）', 中身: 'minecraft:stone 5 個', 作業台の枠の物: 'minecraft:dirt 4 個', ホッパーなどでの出し入れ: 'できる' })
    expect(none.notes).toEqual(['Project Table の設定ファイルがないので、枠の数は Mod の初期値で計算した'])
    const closed = await run(fx(), packOf('extraStorageRows = 5\nstorageInteractions = false\n'))
    expect([closed.probe(A)['入れ物の枠'], closed.probe(A)['ホッパーなどでの出し入れ'], closed.notes]).toEqual(['45 枠（空き 44 枠）', '設定でできない', []])
    expect((await loadTableConfig(packOf('extraStorageRows = 9\ninsertIntoGrid = true'))).rows).toBe(2)
  })

  it('重なるリージョンは先のものだけ。足す Mod のブロックがあるときだけ動く', async () => {
    const one = parcel(fresh(), A, [STONE, 1], 3).toBlueprint()
    const both = new Blueprint(one.name, one.format, one.dataVersion, [...one.regions, ...parcel(fresh(), A, null).toBlueprint().regions], one.meta)
    expect(findContainers(both, await loadTableConfig(null))).toHaveLength(1)
    expect(containersPlugin().supports(one, null)).toBe(true)
    const other = fresh().place(A, STONE).toBlueprint()
    expect(containersPlugin().supports(other, null)).toBe(false)
    expect((await runContainers(other, { pack: null, ports: [] })).summary).toEqual([])
  })

  it('壊れた生データは読み飛ばす', async () => {
    const items = nbt.list('compound', [nbt.compound({ Slot: nbt.byte(0) }), nbt.compound({ id: nbt.string(STONE), Count: nbt.byte(1) }), nbt.compound({ Slot: nbt.byte(1), id: nbt.string(STONE) })])
    const words = nbt.list('string', [nbt.string('x')])
    for (const data of [items, words]) expect((await run(fresh().place(A, 'reinfchest:iron_chest', {}, nbt.compound({ Items: data })))).probe(A)['中身']).toBe('なし')
  })

  it('[CT-MAKER-SIDES][CT-TABLE-CONFIG] Create から見た形', async () => {
    const bp = maker(projectTable(parcel(reinforcedChest(fresh(), [3, 0, 0], 'iron', {}), A, [STONE, 1], 1), B), [2, 0, 0]).toBlueprint()
    const at = (x: number) => bp.get([x, 0, 0])!
    const chests = await REINFORCED_CHESTS_TRANSPORT.load()
    expect([chests.contact().items, chests.pairsLikeChest(at(3)), chests.block()]).toEqual([true, true, null])
    const parcels = await PACKAGES_TRANSPORT.load(null, bp)
    expect(parcels.contact(at(0)).solid).toHaveLength(6)
    expect(parcels.contact(at(2))).toMatchObject({ items: true, unhandled: expect.stringContaining('赤石') })
    expect([parcels.itemRoute(A, STONE)?.outlets, parcels.itemRoute([2, 0, 0], STONE)]).toEqual([[A], null])
    const contact = async (text: string) => (await PROJECT_TABLE_TRANSPORT.load(packOf(text))).contact(at(1))
    expect(await contact('')).toMatchObject({ items: true })
    expect(await contact('storageInteractions = false')).toMatchObject({ items: false })
    expect(await contact('extraStorageRows = 0')).toMatchObject({ items: false })
    expect(await contact('extraStorageRows = 0\ninsertIntoGrid = true')).toMatchObject({ items: true, unhandled: expect.any(String), keepsItems: true })
    expect((await PROJECT_TABLE_TRANSPORT.load(null)).contact(at(0))).toBeNull()
  })
})

describe('Trash Cans', () => {
  it('[CT-TRASH][CT-TRASH-FILTER][CT-TRASH-LIMIT] 消すものと、絞り込み・上限', async () => {
    const all = await run(trashCan(fresh(), A, 'ultimate'))
    expect([all.probe(A), all.messages]).toEqual([{ 消す物: '全部', 消す液体: '全部', 消す電気: '上限なし' }, []])
    const some = await run(trashCan(fresh(), A, 'ultimate', { ...itemFilter(false, STONE, STONE, 'minecraft:air'), itemFilter3: stack(['minecraft:dirt', 1, NAMED]), ...fluidFilter(true, 'minecraft:water', 'minecraft:empty'), useEnergyLimit: nbt.byte(1), energyLimit: nbt.int(500) }))
    expect(some.probe(A)).toEqual({ 消す物: 'minecraft:stone、minecraft:dirt（データ付き） 以外の全部', 消す液体: 'minecraft:water だけ', 消す電気: '1 回に 500 E まで' })
    expect((await run(trashCan(fresh(), A, 'energy', { useEnergyLimit: nbt.byte(1) }))).probe(A)).toEqual({ 消す電気: '1 回に 10,000 E まで' })
    const shut = await run(trashCan(trashCan(fresh(), A, 'item', itemFilter(true)), B, 'liquid', fluidFilter(true)))
    expect(shut.probe(A)['消す物']).toContain('何も受け取らない')
    expect(shut.messages).toEqual([expect.stringContaining('どの物も'), expect.stringContaining('どの液体も')])
    expect((await run(fresh().place(A, 'trashcans:item_trash_can'))).probe(A)).toEqual({ 消す物: '全部' })
  })

  it('[CT-TRASH][CT-TRASH-FILTER] Create から見た形', async () => {
    const bp = trashCan(trashCan(trashCan(fresh(), A, 'item', { ...itemFilter(true, STONE), itemFilter1: stack(['minecraft:dirt', 1, NAMED]) }), B, 'liquid'), [2, 0, 0], 'energy').place([3, 0, 0], 'trashcans:other').toBlueprint()
    const t = await TRASH_CANS_TRANSPORT.load(null, bp)
    const contact = (x: number) => t.contact(bp.get([x, 0, 0])!)
    expect([0, 1, 2].map((x) => [contact(x)!.items, contact(x)!.fluids.length])).toEqual([[true, 0], [false, 6], [false, 0]])
    expect(contact(3)).toBeNull()
    expect(t.itemRoute(A, STONE)).toEqual({ outlets: [], notes: [expect.stringContaining('消える')] })
    expect(t.itemRoute(A, 'minecraft:dirt')?.refused).toContain('受け取らない')
    expect(t.itemRoute(B, STONE)).toBeNull()
  })
})

describe('Lootr', () => {
  const chest = (fx: BlueprintFixture, pos: Vec3, id = 'minecraft:chest') => fx.place(pos, id, {}, nbt.compound({ LootTable: nbt.string('minecraft:chests/simple_dungeon') }))

  it('[CT-LOOTR][CT-LOOTR-LOOT][CT-LOOTR-FORGET] 枠と戦利品。樽とシュルカーボックスは物を書かない', async () => {
    const r = await run(lootr(lootr(fresh(), A, 'lootr_chest', { 0: [STONE, 5], 27: [STONE, 1] }, true), B, 'lootr_barrel', { 0: [STONE, 5] }))
    expect(r.probe(A)).toEqual({ 枠: '27 枠（空き 26 枠）', 中身: 'minecraft:stone 5 個', 戦利品: expect.stringContaining('1 人ずつ') })
    expect(r.probe(B)).toEqual({ 枠: '27 枠（空き 27 枠）', 中身: expect.stringContaining('消える') })
  })

  it('[CT-LOOTR-CONVERT] 戦利品表の付いた入れ物が替わることを知らせる', async () => {
    const fx = () => chest(chest(chest(fresh(), A), B, 'minecraft:barrel'), [2, 0, 0], 'minecraft:dispenser').place([3, 0, 0], 'minecraft:chest')
    expect((await run(fx())).messages).toEqual([expect.stringContaining('lootr:lootr_chest'), expect.stringContaining('lootr:lootr_barrel')])
    expect((await run(fx(), null)).messages).toEqual([])
    expect((await run(lootr(fx(), [4, 0, 0], 'lootr_chest'), null)).messages).toHaveLength(2)
    const without: CalcModpack = { ...packOf(''), hasNamespace: () => false }
    const plugin = containersPlugin()
    expect([plugin.supports(fx().toBlueprint(), packOf('')), plugin.supports(fx().toBlueprint(), without), plugin.supports(fx().toBlueprint(), null)]).toEqual([true, false, false])
  })

  it('[CT-LOOTR][CT-LOOTR-FORGET] Create から見た形', async () => {
    const bp = lootr(lootr(fresh(), A, 'lootr_chest'), B, 'lootr_shulker').place([2, 0, 0], 'lootr:trophy').toBlueprint()
    const t = await LOOTR_TRANSPORT.load(null, bp)
    expect([0, 1, 2].map((x) => { const c = t.contact(bp.get([x, 0, 0])!); return [c.items, c.solid.length] })).toEqual([[true, 0], [true, 6], [false, 0]])
    expect([t.itemRoute(A), t.itemRoute(B)]).toEqual([null, { outlets: [B], notes: [expect.stringContaining('消える')] }])
  })
})

describe('CC: Restitched', () => {
  it('[CT-CC-PRINTER][CT-CC-TURTLE][CT-CC-DRIVE] 枠と中身。プログラムは仮定に載せる', async () => {
    const r = await run(computerBlock(computerBlock(computerBlock(fresh(), A, 'printer', { 0: ['minecraft:black_dye', 3], 2: ['minecraft:paper', 4] }), B, 'turtle_normal', { 15: [STONE, 5] }), [2, 0, 0], 'disk_drive', { 0: [STONE, 2] }))
    expect(r.probe(A)).toEqual({ 'インクの枠（横から入る）': 'minecraft:black_dye 3 個', '紙の 6 枠（上から入る）': 'minecraft:paper 4 個', '印刷した紙の 6 枠（下から取り出す）': 'なし' })
    expect(r.probe(B)).toEqual({ 枠: '16 枠（空き 15 枠）', 中身: 'minecraft:stone 5 個' })
    expect(r.probe([2, 0, 0])).toEqual({ 枠: '1 枠（空き 0 枠）', 中身: 'minecraft:stone 2 個' })
    expect(r.notes).toEqual([expect.stringContaining('プログラム')])
    const bare = await run(computerBlock(fresh(), A, 'disk_drive').place(B, 'computercraft:disk_drive', {}, nbt.compound({ Item: nbt.compound({ id: nbt.string(STONE) }) })))
    expect([bare.probe(A)['中身'], bare.probe(B)['中身'], bare.notes]).toEqual(['なし', 'minecraft:stone 0 個', []])
  })

  it('[CT-CC-PRINTER][CT-CC-TURTLE][CT-CC-DRIVE] Create から見た形', async () => {
    const bp = fresh().place(A, 'computercraft:printer').place(B, 'computercraft:turtle_normal').place([2, 0, 0], 'computercraft:disk_drive').place([3, 0, 0], 'computercraft:cable').toBlueprint()
    const t = await COMPUTERCRAFT_TRANSPORT.load()
    const contact = (x: number) => t.contact(bp.get([x, 0, 0])!)
    expect([contact(0), contact(1)]).toEqual([expect.objectContaining({ items: true, unhandled: expect.stringContaining('印刷') }), expect.objectContaining({ items: true, keepsItems: true })])
    expect([2, 3].map((x) => [contact(x).items, contact(x).solid.length])).toEqual([[true, 6], [false, 0]])
  })
})
