import { describe, expect, it } from 'vitest'
import { blueprintFixture, type BlueprintFixture } from '../../../tests/fixtures/blueprintFixture'
import { connector, controller, drawer, shadow, type SlotSpec } from '../../../tests/fixtures/extendeddrawers/edRigs'
import { Blueprint } from '../../domain/blueprint'
import { nbt } from '../../domain/nbt'
import type { Vec3 } from '../../domain/vec3'
import type { CalcModpack } from '../calcPlugin'
import { drawerNetworks, loadDrawerConfig, routeItem } from './edNetwork'
import { extendedDrawersPlugin, runExtendedDrawers } from './edPlugin'
import { EXTENDED_DRAWERS_TRANSPORT } from './edTransport'

const A: Vec3 = [0, 0, 0]
const B: Vec3 = [1, 0, 0]
const C: Vec3 = [2, 0, 0]
const STONE = 'minecraft:stone'
const DIRT = 'minecraft:dirt'
const packOf = (text: string | null): CalcModpack => ({ hasNamespace: () => true, config: async (path) => (path === 'config/extended_drawers/common.properties' ? text : null) })
const build = (make: (fx: BlueprintFixture) => void): BlueprintFixture => {
  const fx = blueprintFixture()
  make(fx)
  return fx
}

async function run(make: (fx: BlueprintFixture) => void, pack: CalcModpack | null = packOf('')) {
  const r = await runExtendedDrawers(build(make).toBlueprint(), { pack, ports: [] })
  const probe = (pos: Vec3) => Object.fromEntries((r.probes!.find((p) => p.pos.join() === pos.join())?.values ?? []).map((v) => [v.label, v.value.value]))
  return { ...r, probe, messages: r.issues.map((i) => i.message), rows: r.summary.map((s) => `${s.label}：${s.value.value}`), notes: r.assumptions.map((a) => a.message) }
}
const network = async (make: (fx: BlueprintFixture) => void) => drawerNetworks(build(make).toBlueprint(), await loadDrawerConfig(null))[0]!
const outlets = async (make: (fx: BlueprintFixture) => void, pos: Vec3, item = STONE) => {
  const r = routeItem(await network(make), pos, item)
  return r.refused ?? r.outlets.map((p) => p.join())
}
const s = (item: string, amount: number, more: SlotSpec = {}): SlotSpec => ({ item, amount, ...more })

describe('Extended Drawers', () => {
  it('[ED-SLOTS][ED-CAPACITY][ED-UPGRADE] 枠の数と強化で、入る数が変わる', async () => {
    const r = await run((fx) => {
      drawer(fx, A, 'single', [s(STONE, 5, { upgrade: 't4_upgrade' })])
      drawer(fx, [0, 0, 2], 'double', [s(STONE, 5, { upgrade: 'downgrade' }), { upgrade: 'creative_upgrade' }])
      drawer(fx, [0, 0, 4], 'quad', [s(STONE, 5), null, null, { upgrade: 'other' }])
    })
    expect(r.probe(A)).toEqual({ 中身: 'minecraft:stone 5 個 / 16,384 個・強化 t4_upgrade', つながった枠: '1 枠（空き 0 枠）', つながった枠の物: 'minecraft:stone 5 個' })
    expect(r.probe([0, 0, 2])).toMatchObject({ 左の枠: 'minecraft:stone 5 個 / 64 個・強化 downgrade', 右の枠: '空き（上限なしまで入る）・強化 creative_upgrade' })
    expect(r.probe([0, 0, 4])).toMatchObject({ 左上の枠: 'minecraft:stone 5 個 / 256 個', 右上の枠: '空き（256 個まで入る）', 右下の枠: '空き（256 個まで入る）' })
    expect(r.rows).toHaveLength(3)
  })

  it('[ED-CONFIG] 設定ファイルの値を使う。なければ初期値を使い、仮定に載せる', async () => {
    const one = (fx: BlueprintFixture) => void drawer(fx, A, 'quad', [])
    const text = async (pack: CalcModpack | null) => {
      const r = await run(one, pack)
      return [r.probe(A)['左上の枠'], r.notes, r.summary[0]!.value.source]
    }
    expect(await text(null)).toEqual(['空き（256 個まで入る）', ['Extended Drawers の設定ファイルがないので、枠に入る数は Mod の初期値で計算した'], 'builtin'])
    expect(await text(packOf('# x\ndefaultCapacity = 333\nslotCountAffectsCapacity = true\n'))).toEqual(['空き（83 個まで入る）', [], 'modpack'])
    expect(await text(packOf('defaultCapacity = 333\nslotCountAffectsCapacity = false\nstackSizeAffectsCapacity = true\n'))).toEqual([
      '空き（333 個まで入る）',
      ['設定で、枠に入る数が物の重なる数で変わる。物ごとの重なる数は分からないので、64 個とみなした'],
      'modpack',
    ])
  })

  it('[ED-NETWORK] 6 方向に隣り合うものがつながる。物は多い順に並べる', async () => {
    const r = await run((fx) => {
      drawer(fx, A, 'single', [s(DIRT, 2, { locked: true, voiding: true })])
      connector(fx, B)
      drawer(fx, C, 'double', [s(STONE, 3), s(DIRT, 2)])
      drawer(fx, [0, 1, 1], 'single', [])
      connector(fx, [5, 0, 0])
    })
    expect(r.probe(A)['中身']).toBe('minecraft:dirt 2 個 / 1,024 個・固定・あふれた物は消える')
    expect(r.probe(B)).toEqual({ つながった枠: '3 枠（空き 0 枠）', つながった枠の物: 'minecraft:dirt 4 個、minecraft:stone 3 個' })
    expect(r.rows).toEqual(['ドロワーのまとまり 1：3 枠（空き 0 枠）、minecraft:dirt 4 個、minecraft:stone 3 個', 'ドロワーのまとまり 2：1 枠（空き 1 枠）、なし'])
    const many = await run((fx) => [0, 1, 2].forEach((x) => drawer(fx, [x, 0, 0], 'quad', [0, 1, 2, 3].map((i) => s(`t:${x}_${i}`, 1)))))
    expect(many.rows[0]).toMatch(/t:1_3 1 個、ほか 4 種類$/)
  })

  it('[ED-ACCESS] アクセスポイントに入れた物は、同じ物の枠へ入る。ドロワーに入れた物は、そのドロワーだけに入る', async () => {
    const line = (fx: BlueprintFixture) => void drawer(drawer(controller(fx, A), B, 'single', [s(DIRT, 1)]), C, 'single', [s(STONE, 1)])
    expect(await outlets(line, A)).toEqual(['2,0,0', '0,0,0'])
    expect(await outlets(line, B)).toBe('minecraft:stone の入った枠も、空いた枠もないので、物を受け取らない')
    expect(await outlets((fx) => void controller(fx, A), A)).toBe('つながったドロワーがないので、物を受け取らない')
    expect((await run((fx) => void controller(fx, A))).messages).toEqual(['アクセスポイントにつながったドロワーがないので、物を出し入れできません。'])
  })

  it('[ED-ORDER][ED-LOCK][ED-VOID] 物のある枠、固定した枠、消さない枠の順に試す', async () => {
    const n = await network((fx) => void drawer(drawer(fx, A, 'quad', [null, s(STONE, 1, { voiding: true }), s(STONE, 0, { locked: true }), { locked: true }]), B, 'double', [s(STONE, 1), s(STONE, 1, { locked: true, voiding: true })]))
    expect(n.slots.map((x) => `${x.pos[0]}-${x.index}`)).toEqual(['0-2', '1-1', '1-0', '0-1', '0-3', '0-0'])
    // 同じ物の枠がなければ、空いた枠。どの台か決まらなければ仮定に載せる
    const free = await network((fx) => void drawer(drawer(controller(fx, A), B, 'single', []), C, 'double', [s(STONE, 1, { name: 'x' })]))
    expect(routeItem(free, A, STONE)).toEqual({ outlets: [B, C, A], notes: ['minecraft:stone の入った枠がない。空いた枠のある 2 台のどれに入るかは決まらないので、どれからも取り出せるとみなした'] })
  })

  it('[ED-NEST] シュルカーボックスとドロワーは入らない', async () => {
    const one = (fx: BlueprintFixture) => void drawer(fx, A, 'single', [])
    for (const id of ['minecraft:shulker_box', 'minecraft:red_shulker_box', 'extended_drawers:quad_drawer', 'extended_drawers:shadow_drawer']) expect(await outlets(one, A, id)).toBe(`${id} はドロワーに入らない`)
    expect(await outlets(one, A, 'extended_drawers:connector')).toEqual(['0,0,0'])
  })

  it('[ED-SHADOW] シャドウドロワーは、決めた物だけを出し入れする', async () => {
    const with_ = (item: string | undefined, ...slots: SlotSpec[]) => (fx: BlueprintFixture) => void drawer(shadow(fx, A, item), B, 'double', slots)
    expect(await outlets(with_(STONE, s(STONE, 1), s(DIRT, 1)), A)).toEqual(['1,0,0', '0,0,0'])
    expect(await outlets(with_(STONE, s(STONE, 1), s(DIRT, 1)), A, DIRT)).toBe('シャドウドロワーは minecraft:stone だけを受け取る')
    expect(await outlets(with_(undefined, s(STONE, 1)), A)).toBe('シャドウドロワーは物を決めていないので、物を受け取らない')
    const show = async (item: string | undefined, ...slots: SlotSpec[]) => {
      const r = await run(with_(item, ...slots))
      return [r.probe(A)['出し入れする物'], r.messages]
    }
    expect(await show(STONE, s(STONE, 7), s(STONE, 8))).toEqual(['minecraft:stone 15 個', []])
    expect(await show(STONE, s(DIRT, 1))).toEqual(['minecraft:stone 0 個', []])
    expect(await show(STONE, s(DIRT, 1), s(DIRT, 1))).toEqual(['minecraft:stone 0 個', ['シャドウドロワーの物（minecraft:stone）の枠がつながった所になく、空いた枠もないので、出し入れできません。']])
    expect((await show('minecraft:shulker_box'))[1]).toHaveLength(1)
    expect(await show(undefined)).toEqual(['決めていない', ['シャドウドロワーの物が決まっていないので、何も出し入れできません。物を持って正面を右クリックすると決まります。']])
    const named = await run((fx) => void drawer(shadow(fx, A, STONE, 'x'), B, 'double', [s(STONE, 1), s(STONE, 2, { name: 'x' })]))
    expect(named.probe(A)['出し入れする物']).toBe('minecraft:stone（データ付き） 2 個')
  })

  it('[ED-FIRST] シャドウドロワーの物より先に別の物があれば、フィルターが要る', async () => {
    const route = async (...drawers: SlotSpec[][]) =>
      routeItem(await network((fx) => drawers.reduce((f, slots, i) => drawer(f, [i + 1, 0, 0], 'double', slots), shadow(fx, A, STONE))), A, STONE)
    const needs = async (...drawers: SlotSpec[][]) => (await route(...drawers)).needsFilter !== undefined
    expect(await needs([s(STONE, 1), s(DIRT, 1)])).toBe(false)
    expect(await needs([s(DIRT, 1), s(STONE, 1)])).toBe(true)
    expect(await needs([s(DIRT, 1), s(STONE, 1, { locked: true })])).toBe(false)
    expect(await needs([s(DIRT, 1, { locked: true }), s(STONE, 1)])).toBe(true)
    expect(await needs([s(DIRT, 0, { locked: true }), s(STONE, 1)])).toBe(false)
    expect(await needs([])).toBe(false)
    const unknown = await route([s(DIRT, 1)], [s(STONE, 1), s(STONE, 1)])
    expect([unknown.needsFilter, unknown.notes[0]]).toEqual([undefined, 'シャドウドロワーから minecraft:stone を取り出すとき、つながったドロワーのどの物が最初になるか決まらない。フィルターのないファンネル・シュートでも取り出せるとみなした'])
  })

  it('[ED-OVER] 入る数より多い枠を、エラーで知らせる。生データがなければ空き。重なる位置は、先のリージョンだけ', async () => {
    expect((await run((fx) => void drawer(fx, A, 'quad', [null, s(STONE, 300)]))).messages).toEqual(['右上の枠に、入る数（256 個）より多い 300 個が入っています。ホッパーが同じ物を入れると、ゲームが落ちます。256 個以下に減らしてください。'])
    const bare = () => blueprintFixture().place(A, 'extended_drawers:single_drawer').toBlueprint().regions[0]!
    const twice = await extendedDrawersPlugin().run(new Blueprint('x', 'litematic', 2975, [bare(), bare()]), { pack: null, ports: [] })
    expect(twice.probes!.map((p) => p.values[0]!.value.value)).toEqual(['空き（1,024 個まで入る）'])
    const odd = await run((fx) => void fx.place(A, 'extended_drawers:single_drawer', {}, nbt.compound({ items: nbt.list('int', [nbt.int(1)]) })))
    expect(odd.probe(A)['中身']).toBe('空き（1,024 個まで入る）')
    const supports = (id: string) => extendedDrawersPlugin().supports(blueprintFixture().place(A, id).toBlueprint(), null)
    expect([supports('extended_drawers:connector'), supports(STONE)]).toEqual([true, false])
  })

  it('[ED-PORTS] Create に渡す表は、回るブロックを足さず、物の行き先を答える', async () => {
    const table = await EXTENDED_DRAWERS_TRANSPORT.load(null, build((fx) => void drawer(connector(fx, A), B, 'single', [])).toBlueprint())
    expect([table.block(), table.itemRoute(B, STONE)?.outlets, table.itemRoute(C, STONE)]).toEqual([null, [B], null])
  })
})
