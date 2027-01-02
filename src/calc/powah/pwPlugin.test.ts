import { describe, expect, it } from 'vitest'
import { blueprintFixture, state } from '../../../tests/fixtures/blueprintFixture'
import { ALL, EXTRACT, NONE, ownerTag, PwBuild, RECEIVE, ticker, type PwOptions } from '../../../tests/fixtures/powah/pwBuild'
import { QUICK, SLOW, TEST_BOOK } from '../../../tests/fixtures/powah/pwRigs'
import { mirrorWithin, rotationAbout } from '../../domain/blockTransform'
import { DIRECTIONS, directionVector, type Direction } from '../../domain/direction'
import { nbt, type NbtTag } from '../../domain/nbt'
import { addVec3, type Vec3 } from '../../domain/vec3'
import type { RecipeBook } from '../../io/modpack/recipes'
import { AssumptionLog } from '../assumptionLog'
import type { CalcMode, CalcModpack } from '../calcPlugin'
import { PW_TIERS } from './pwBlocks'
import { readItems } from './pwItems'
import { powahPlugin, PW_ORB_PORT, runPowah, transformPwBlockEntity } from './pwPlugin'
import { evaluatePw } from './pwPower'
import { POWAH_TRANSPORT } from './pwTransport'
import { loadPwValues, PW_CONFIG } from './pwValues'

type Make = (b: PwBuild) => unknown
const build = (make: Make) => {
  const b = new PwBuild()
  make(b)
  return b.fx.toBlueprint()
}
const packOf = (config: string | null = null, book: RecipeBook | null = TEST_BOOK): CalcModpack => ({
  hasNamespace: () => true,
  config: async (path) => (path === PW_CONFIG ? config : null),
  ...(book ? { recipeBook: async () => book } : {}),
})

interface Options {
  readonly config?: string
  readonly book?: RecipeBook | null
  readonly mode?: CalcMode
  readonly made?: ReadonlyMap<string, string>
}
async function evaluate(make: Make, o: Options = {}) {
  const log = new AssumptionLog()
  const values = await loadPwValues(packOf(o.config ?? null))
  const r = evaluatePw({ bp: build(make), values, mode: o.mode ?? 'saved', log }, o.book === undefined ? TEST_BOOK : o.book, o.made ?? new Map())
  const at = (pos: Vec3) => r.devices.find((d) => d.pos.join() === pos.join())!
  return { ...r, at, supplyAt: (pos: Vec3) => r.supply.get(at(pos)), getsAt: (pos: Vec3) => r.received.get(at(pos)), assumptions: log.list().map((a) => a.message).join('\n') }
}
const AT: Vec3 = [3, 3, 3]
const BOX = { min: [0, 0, 0] as Vec3, max: [2, 2, 2] as Vec3 }
const one = async (id: string, o: PwOptions = {}, more: Options & { around?: Make } = {}) => {
  const r = await evaluate((b) => {
    b.device(AT, id, o)
    more.around?.(b)
  }, more)
  return { ...r.at(AT), assumptions: r.assumptions }
}
const run = (make: Make, ctx: object = {}) => runPowah(build(make), { pack: packOf(), ports: [], ...ctx } as never)
const messages = async (make: Make, ctx?: object) => (await run(make, ctx)).issues.map((i) => i.message).join('\n')

const CREATIVE = 'energy_cell_creative'
const COAL: PwOptions = { items: { 1: ['minecraft:coal', 64] } }
const WATER: PwOptions = { fluid: ['minecraft:water', 4000] }
const next = (d: Direction): Vec3 => addVec3(AT, directionVector(d))
/** 出どころの上に立つロッドと、動くオーブ */
const ROD: Vec3 = [0, 1, 0]
const rod = (b: PwBuild, tier = 'basic', items: readonly string[] = [SLOW]) => b.device(ROD, `energizing_rod_${tier}`, { facing: 'down' }).orb([1, 2, 0], items)

const row = (n: number): string => JSON.stringify(Object.fromEntries(PW_TIERS.map((t) => [t, n])))

describe('設定と生データ', () => {
  it('[PW-CONFIG] 設定の数を使い、ない項目は初期値を使う', async () => {
    const cells = `"energy_cells": { "capacities": ${row(70)}, "transfer_rates": ${row(7)} }`
    const general = (v: string): string => `{ /* x */ "general": { ${v} }, "devices": { ${cells} } }`
    const v = await loadPwValues(packOf(general('"energizing_range": 2, "coolant_fluids": { "a:b": 3, "a:c": "x" }')))
    expect([v.rate('devices.energy_cells', 'capacities', 'nitro'), v.rate('devices.cables', 'transfer_rates', 'basic')]).toEqual([70, 2000])
    expect([v.general('energizing_range'), v.general('energy_per_fuel_tick'), v.source, v.notes]).toEqual([2, 30, 'modpack', []])
    // 表は、初期の表に足される
    expect(v.table('coolant_fluids')).toEqual({ 'minecraft:water': 1, 'a:b': 3 })
    expect(v.table('magmatic_fluids')).toEqual({ 'minecraft:lava': 10_000 })
  })

  it('[PW-CONFIG] 足りない数か、範囲の外の数があると、全部が初期値に戻る', async () => {
    const note = async (config: string | null) => {
      const v = await loadPwValues(packOf(config))
      expect(v.rate('devices.energy_cells', 'capacities', 'basic')).toBe(4_000_000)
      expect(v.general('energizing_range')).toBe(4)
      return v.notes[0]
    }
    const wrong = '足りない数か範囲の外の数がある'
    expect(await note('{ "devices": { "energy_cells": { "capacities": { "basic": 5 } } } }')).toContain(wrong)
    expect(await note('{ "general": { "energizing_range": 33 } }')).toContain(wrong)
    expect(await note('{ "general": { "energizing_energy_ratio": 0 } }')).toContain(wrong)
    expect(await note(`{ "devices": { "ender_cells": { "transfer_rates": ${row(5)}, "channels": ${row(13)} } } }`)).toContain(wrong)
    expect(await note('{')).toContain('読めない')
    expect(await note(null)).toContain('がない')
    expect((await loadPwValues(null)).notes[0]).toContain('Modpack がない')
  })

  it('[PW-NBT] 枠の物と、物にたまった電気を読む。読めない枠は飛ばす', () => {
    const at = (items: NbtTag): number => readItems({ type: 'compound', value: new Map([['Items', items]]) }).size
    expect(at(nbt.list('compound', [nbt.compound({ Slot: nbt.int(0) }), nbt.compound({ Slot: nbt.int(1), id: nbt.string('a:b'), Count: nbt.byte(0) })]))).toBe(0)
    expect(at(nbt.list('int', [nbt.int(1)]))).toBe(0)
    expect(readItems(null).size).toBe(0)
  })

  it('[PW-NBT] 生データのないブロックは、置いたばかりとみなす', async () => {
    expect((await evaluate((b) => b.block(AT, 'powah:energy_cell_basic'))).at(AT)).toMatchObject({ stored: 0, capacity: 4_000_000, outs: { length: 6 } })
  })

  it('[PW-NBT-TURN] 回転・反転で、面の設定とケーブルのつながりを移す', () => {
    const cable = state('powah:energy_cable_basic')
    const data = (sides: number[], cs: number) => ({ type: 'compound' as const, value: new Map<string, NbtTag>([['side_transfer_type', nbt.intArray(sides)], ['cs', nbt.byte(cs)]]) })
    const turned = transformPwBlockEntity(cable, data([0, 1, 2, 3, 0, 1], 0b000100), rotationAbout(BOX, 1))!
    // 北 → 東
    expect(turned.nbt?.value.get('side_transfer_type')).toEqual(nbt.intArray([0, 1, 0, 1, 3, 2]))
    expect(turned.nbt?.value.get('cs')).toEqual(nbt.byte(0b100000))
    const flipped = transformPwBlockEntity(cable, data([0, 1, 2, 3, 0, 1], 0b110000), mirrorWithin(BOX, 'x'))!
    expect(flipped.nbt?.value.get('side_transfer_type')).toEqual(nbt.intArray([0, 1, 2, 3, 1, 0]))
    expect(transformPwBlockEntity(cable, { type: 'compound', value: new Map() }, rotationAbout(BOX, 1))?.nbt?.value.size).toBe(0)
    expect(transformPwBlockEntity(state('a:b'), data([], 0), rotationAbout(BOX, 1))).toBeNull()
  })
})

describe('電気の口', () => {
  it('[PW-SIDES] 面の設定と、書いていないときの初期値', async () => {
    const cell = await one('energy_cell_basic', { sides: { initial: NONE, up: ALL, down: EXTRACT, east: RECEIVE } })
    expect(cell.outs.map(([d]) => d)).toEqual(['down', 'up'])
    expect(cell.ins).toEqual(['up', 'east'])
    expect((await one('energy_cell_basic')).ins).toEqual([...DIRECTIONS])
    expect(await one('furnator_basic')).toMatchObject({ ins: [] })
    // 数の足りない設定は、口がないとみなす
    expect((await one('energy_cell_basic', { data: { side_transfer_type: nbt.intArray([0]) } })).ins).toEqual(['down'])
  })

  it('[PW-GEN-SIDES] 太陽光は下、ロッドとゲートは向いている面だけ', async () => {
    expect((await one('solar_panel_basic')).outs.map(([d]) => d)).toEqual(['down'])
    const below: Make = (b) => b.device(next('east'), CREATIVE)
    expect((await one('energizing_rod_basic', { facing: 'east' }, { around: below })).ins).toEqual(['east'])
  })

  it('[PW-REDSTONE] 赤石の設定で止まる', async () => {
    const red: Make = (b) => b.block(next('up'), 'minecraft:redstone_block')
    expect((await one('furnator_basic', { ...COAL, redstone: 1, energy: 500 }, {})).make).toBe(0)
    expect((await one('furnator_basic', { ...COAL, redstone: 1, energy: 500 })).outs).toHaveLength(6)
    expect((await one('furnator_basic', { ...COAL, redstone: 1 }, { around: red })).make).toBe(80)
    expect((await one('furnator_basic', { ...COAL, redstone: 2 }, { around: red })).paused).toBe(true)
    expect(await one('energy_cell_basic', { redstone: 1 })).toMatchObject({ outs: [], ins: [], paused: true })
    expect((await one('energy_cell_creative', { redstone: 1 })).make).toBe(0)
    expect((await one('energy_hopper_basic', { redstone: 1 })).unknownUse).toBe(0)
    expect((await one('energy_discharger_basic', { redstone: 1, items: { 0: ['powah:battery_nitro', 1, 500] } })).stored).toBe(0)
  })

  it('[PW-REDSTONE] 止まっているケーブルは入口だけが閉じる', async () => {
    const line = (first: PwOptions, second: PwOptions) => evaluate((b) => b.device([0, 0, 0], CREATIVE, { sides: { initial: NONE, east: EXTRACT } }).cable([1, 0, 0], 'basic', first).cable([2, 0, 0], 'basic', second).device([2, 1, 0], 'energizing_rod_basic', { facing: 'down' }).orb([2, 3, 0], [SLOW]))
    expect((await line({}, { redstone: 1 })).supplyAt([2, 1, 0])).toBe('enough')
    expect((await line({ redstone: 1 }, {})).supplyAt([2, 1, 0])).toBe('unreachable')
  })

  it('[PW-SURVIVE] 向いている先に電気の口がないと、置いても壊れる', async () => {
    const idle = async (kind: string, around: Make) => (await one(kind, { facing: 'down' }, { around })).idle
    expect(await idle('energizing_rod_basic', () => undefined)).toBe('support')
    expect(await idle('ender_gate_basic', (b) => b.block(next('down'), 'minecraft:chest', {}, { id: nbt.string('x') }))).toBe('support')
    expect(await idle('energizing_rod_basic', (b) => b.orb(next('down'), []))).toBe('support')
    expect(await idle('energizing_rod_basic', (b) => b.block(next('down'), 'a:b', {}, {}))).toBeUndefined()
    expect(await idle('energizing_rod_basic', (b) => b.block(next('down'), 'a:b'))).toBe('support')
    expect(await idle('energizing_rod_basic', (b) => b.cable(next('down')))).toBeUndefined()
    // 太陽光パネルの横の面には口がない
    expect((await one('energizing_rod_basic', { facing: 'east' }, { around: (b) => b.device(next('east'), 'solar_panel_basic') })).idle).toBe('support')
  })

  it('[PW-PUSH] [PW-RECEIVE] 隣へは、両方の送る量の小さいほうまで', async () => {
    const r = await evaluate((b) => b.device([0, 0, 0], CREATIVE).device([1, 0, 0], 'energy_cell_starter').device([2, 0, 0], 'energy_hopper_basic'))
    const cap = (from: number, to: number) => r.graph.edges.find((e) => e.from === from && e.to === to)?.cap
    expect([cap(0, 1), cap(1, 2), cap(2, 1)]).toEqual([1000, 1000, undefined])
  })

  it('[PW-CREATIVE] クリエイティブのセルはいくらでも出す', async () => {
    expect(await one(CREATIVE)).toMatchObject({ make: Infinity, capacity: Infinity, ins: [] })
  })
})

describe('電気の流れ', () => {
  const taker = (b: PwBuild, pos: Vec3) => b.device(pos, 'energizing_rod_nitro', { facing: 'down' })

  it('[PW-CABLE-NET] [PW-CABLE-RATE] 上限は、渡す口のケーブルで決まる', async () => {
    const r = await evaluate((b) => taker(taker(b.device([0, 0, 0], CREATIVE).cable([1, 0, 0], 'starter').cable([2, 0, 0], 'nitro', { sides: { west: NONE } }).cable([3, 0, 0], 'starter'), [2, 1, 0]), [3, 1, 0]).orb([2, 4, 0], [SLOW]))
    expect([r.getsAt([2, 1, 0]), r.getsAt([3, 1, 0])]).toEqual([200_000, 500])
    expect(r.networks).toHaveLength(1)
    expect(r.networks[0]!.cables[0]!.cells).toHaveLength(3)
  })

  it('[PW-CABLE-SIDE] 受けない面からは入らず、出さない面へは渡さない', async () => {
    const r = (o: PwOptions) => evaluate((b) => b.device([0, 0, 0], CREATIVE).cable([1, 0, 0], 'basic', o).device([1, 1, 0], 'energizing_rod_basic', { facing: 'down' }).orb([1, 3, 0], [SLOW]))
    expect((await r({ sides: { west: EXTRACT } })).supplyAt([1, 1, 0])).toBe('unreachable')
    expect((await r({ sides: { west: RECEIVE } })).supplyAt([1, 1, 0])).toBe('enough')
    expect((await r({ sides: { up: RECEIVE } })).supplyAt([1, 1, 0])).toBe('unreachable')
  })

  it('[PW-FLOW] 足りるか、ためた電気が減るか、足りないか', async () => {
    const supply = async (f: Make) => (await evaluate((b) => (f(b), rod(b)))).supplyAt(ROD)
    expect(await supply((b) => b.device([0, 0, 0], CREATIVE))).toBe('enough')
    expect(await supply((b) => b.device([0, 0, 0], 'energy_cell_basic'))).toBe('noSource')
    expect(await supply((b) => b.device([0, 0, 0], 'energy_cell_basic', { energy: 100 }))).toBe('battery')
    expect(await supply((b) => b.device([0, 0, 0], CREATIVE, { sides: { up: NONE } }))).toBe('unreachable')
    expect(await supply((b) => b.device([0, 0, 0], 'furnator_starter', COAL))).toBe('short')
    // 1 台の発電機を、2 本のロッドが分ける
    const two = await evaluate((b) => b.device([0, 0, 0], 'furnator_hardened', COAL).cable([1, 0, 0], 'basic').device([1, 1, 0], 'energizing_rod_starter', { facing: 'down' }).device([2, 0, 0], 'energizing_rod_starter', { facing: 'west' }).orb([1, 3, 0], [SLOW]))
    expect([two.supplyAt([1, 1, 0]), two.supplyAt([2, 0, 0])]).toEqual(['enough', 'enough'])
  })

  /** 左の発電機だけが届くロッドと、2 台の発電機が届くロッド */
  const crowded: Make = (b) =>
    b.device([0, 0, 0], 'furnator_blazing', COAL).device([0, 1, 0], 'energizing_rod_basic', { facing: 'down' }).cable([1, 0, 0], 'basic')
      .device([2, 0, 0], 'furnator_blazing', COAL).device([1, 1, 0], 'energizing_rod_hardened', { facing: 'down' }).orb([1, 3, 0], [SLOW])

  it('[PW-FLOW] 合計は足りても、届かないことがある', async () => {
    const r = await evaluate(crowded)
    expect([r.supplyAt([0, 1, 0]), r.supplyAt([1, 1, 0])]).toEqual(['tight', 'enough'])
    expect(await messages(crowded)).toContain('合計は足りますが')
  })

  it('[PW-FILLING] 満ちていないセルが先に取ると、足りないことがある', async () => {
    const r = (cell: PwOptions, make = 'furnator_hardened') => evaluate((b) => b.device([0, 0, 0], make, COAL).cable([1, 0, 0], 'basic').device([1, 1, 0], 'energizing_rod_starter', { facing: 'down' }).device([2, 0, 0], 'energy_cell_basic', { ...cell, sides: { initial: RECEIVE } }).orb([1, 3, 0], [SLOW]))
    expect((await r({})).supplyAt([1, 1, 0])).toBe('filling')
    expect((await r({ energy: 4_000_000 })).supplyAt([1, 1, 0])).toBe('enough')
    // 2 本のロッドと、先に取るセル
    const two = await run((b) => b.device([0, 0, 0], 'furnator_hardened', COAL).cable([1, 0, 0], 'basic').device([1, 1, 0], 'energizing_rod_starter', { facing: 'down' }).device([1, 0, 1], 'energizing_rod_starter', { facing: 'north' }).device([2, 0, 0], 'energy_cell_basic', { sides: { initial: RECEIVE } }).orb([1, 3, 0], [SLOW]))
    expect(two.issues).toMatchObject([{ message: expect.stringContaining('ロッド 2 本は、満ちていない') as string, positions: [[1, 0, 1], [1, 1, 0]] }])
    // ためた電気で動くロッドと、渡し合う 2 つのセル
    const cells = (n: number) => evaluate((b) => {
      b.cable([1, 0, 0], 'basic').device([1, 1, 0], 'energizing_rod_basic', { facing: 'down' }).device([0, 0, 0], 'energy_cell_basic', { energy: 1_000_000 }).orb([1, 3, 0], [SLOW])
      if (n > 1) b.device([2, 0, 0], 'energy_cell_basic', { energy: 1_000_000 })
    })
    expect((await cells(1)).supplyAt([1, 1, 0])).toBe('battery')
    expect((await cells(2)).supplyAt([1, 1, 0])).toBe('filling')
  })

  it('[PW-OUTSIDE] ほかの Mod のブロックにつながれば、足りるとみなす', async () => {
    const r = await evaluate((b) => b.block([0, 0, 0], 'a:b', {}, {}).cable([1, 0, 0]).device([1, 1, 0], 'energizing_rod_starter', { facing: 'down' }).orb([1, 3, 0], [SLOW]))
    expect(r.supplyAt([1, 1, 0])).toBe('enough')
    expect(r.assumptions).toContain('ほかの Mod')
    const direct = await evaluate((b) => rod(b.block([0, 0, 0], 'a:b', {}, {})))
    expect(direct.supplyAt(ROD)).toBe('enough')
  })

  it('[PW-ENDER] 同じ持ち主の同じ番号は、電気を分け合う', async () => {
    const data = (channel: number, owner = 1): PwOptions => ({ data: { owner_id: ownerTag(owner), channel: nbt.int(channel), energy_capacity_main_energy: nbt.long(4_000_000n) } })
    const r = (to: PwOptions) => evaluate((b) => b.device([0, 0, 0], CREATIVE, { sides: { initial: NONE, east: EXTRACT } }).device([1, 0, 0], 'ender_cell_basic', data(3)).device([5, 0, 0], 'ender_gate_basic', { ...to, facing: 'up' }).cable([5, 1, 0], 'basic').device([5, 2, 0], 'energizing_rod_basic', { facing: 'down' }).orb([5, 4, 0], [SLOW]))
    const same = await r(data(3))
    expect(same.supplyAt([5, 2, 0])).toBe('enough')
    expect(same.assumptions).toContain('エンダーセル')
    expect((await r(data(4))).supplyAt([5, 2, 0])).toBe('noSource')
    expect((await r(data(3, 2))).supplyAt([5, 2, 0])).toBe('noSource')
    expect(await one('ender_cell_basic', { data: { owner_id: ownerTag(1), energy_capacity_main_energy: nbt.long(5n) } })).toMatchObject({ channel: '7,7,7,1 0' })
    expect(await one('ender_cell_basic', { data: { owner_id: ownerTag(1) } })).toMatchObject({ outs: [], ins: [] })
  })

  it('[PW-DISCHARGER] 放電機の枠の電気を、ためた電気に数える', async () => {
    const d = await one('energy_discharger_basic', { energy: 5, items: { 0: ['powah:battery_nitro', 1, 500], 2: ['a:b', 1] } })
    expect(d.stored).toBe(505)
    expect(d.assumptions).toContain('a:b')
  })

  it('[PW-CHARGER] ホッパーと送信機の使う量は、別に出す', async () => {
    expect(await one('energy_hopper_basic')).toMatchObject({ use: 0, unknownUse: 2000, outs: [] })
    expect((await one('player_transmitter_starter')).unknownUse).toBe(500)
    expect((await evaluate((b) => b.device(AT, 'player_transmitter_starter', { props: { top: 'true' } }))).devices).toEqual([])
    expect((await one('energy_cell_basic', { items: { 0: ['powah:battery_basic', 1] } })).assumptions).toContain('充電の枠')
  })
})

describe('発電機', () => {
  it('[PW-FURNATOR] 燃料の燃える時間で決まる', async () => {
    expect(await one('furnator_starter', COAL)).toMatchObject({ make: 20, burning: { perSecond: 20 / 2400, lasts: 7680 } })
    // 燃えている分
    expect(await one('furnator_starter', { data: ticker('carbon', 4000, 48_000) })).toMatchObject({ make: 20, burning: { unit: 'FE', lasts: 10 } })
    expect(await one('furnator_starter')).toMatchObject({ make: 0, idle: 'fuel' })
    const odd = await one('furnator_starter', { items: { 1: ['a:b', 1] } })
    expect(odd).toMatchObject({ make: 20, burning: { lasts: null } })
    expect(odd.assumptions).toContain('a:b の燃える時間')
    // 止まっている物を動かす見方
    const runs = await one('furnator_starter', {}, { mode: 'running' as CalcMode })
    expect(runs).toMatchObject({ make: 20, burning: { lasts: null } })
    expect(runs.assumptions).toContain('足りるだけ入る')
  })

  it('[PW-MAGMATOR] 100 mB ずつ使い、始めの 100 mB は電気にならない', async () => {
    expect(await one('magmator_starter', { fluid: ['minecraft:lava', 300] })).toMatchObject({ make: 20, burning: { perSecond: 4, lasts: 50 } })
    expect((await one('magmator_niotic', { fluid: ['minecraft:lava', 300] }, { config: '{ "general": { "magmatic_fluids": { "minecraft:lava": 7000 } } }' })).make).toBe(1750)
    expect((await one('magmator_starter', { fluid: ['minecraft:lava', 50] })).burning!.lasts).toBe(0)
    expect((await one('magmator_starter', WATER)).idle).toBe('fuel')
    expect((await one('magmator_starter')).idle).toBe('fuel')
    expect((await one('magmator_starter', {}, { mode: 'running' as CalcMode })).burning!.lasts).toBeNull()
  })

  it('[PW-THERMO] 下の熱と、冷やす液体で決まる', async () => {
    const on = (id: string, o: PwOptions = WATER, props = {}, config?: string) => one('thermo_generator_hardened', o, { around: (b) => b.block(next('down'), id, props), ...(config ? { config } : {}) })
    expect(await on('minecraft:magma_block')).toMatchObject({ make: 80, burning: { perSecond: 0.5, lasts: 8000 } })
    expect((await on('minecraft:lava', WATER, { level: '2' })).make).toBe(33)
    expect((await on('minecraft:magma_block', WATER, {}, '{ "general": { "coolant_fluids": { "minecraft:water": 4 } } }')).make).toBe(200)
    expect((await on('minecraft:stone')).idle).toBe('heat')
    expect((await on('minecraft:magma_block', {})).idle).toBe('coolant')
    expect((await on('minecraft:magma_block', { fluid: ['minecraft:lava', 5] })).idle).toBe('coolant')
    expect((await one('thermo_generator_basic')).idle).toBe('heat')
    expect((await one('thermo_generator_basic', {}, { around: (b) => b.block(next('down'), 'minecraft:lava'), mode: 'running' as CalcMode })).burning!.lasts).toBeNull()
  })

  it('[PW-SOLAR] [PW-SKY] 空が見えるか、レンズがあれば作る', async () => {
    const under = (id: string, o: PwOptions = {}, props = {}) => one('solar_panel_hardened', o, { around: (b) => b.block(addVec3(AT, [0, 2, 0]), id, props) })
    expect((await under('minecraft:glass')).make).toBe(100)
    expect((await under('minecraft:stone')).idle).toBe('sky')
    expect((await under('minecraft:tinted_glass')).idle).toBe('sky')
    expect((await under('minecraft:iron_bars', {}, { waterlogged: 'true' })).idle).toBe('sky')
    expect((await under('minecraft:stone', { data: { has_lens_of_ender: nbt.byte(1) } })).make).toBe(100)
  })

  const uraninite = { 1: ['powah:uraninite', 64] } as const
  const reactor = async (o: PwOptions, more: Options = {}) => (await evaluate((b) => b.reactor([1, 0, 1], 'basic', o), more)).devices

  it('[PW-REACTOR-MAKE] [PW-REACTOR-FUEL] 燃料と温度で決まる', async () => {
    const [d, ...rest] = await reactor({ items: uraninite })
    expect(rest).toEqual([])
    // 700 ℃：(1 − 0.343) × 0.95 × 1000 ÷ 1.2 ÷ 1.4
    expect(d).toMatchObject({ make: 371, reactor: { temperature: 700, fuel: 950 } })
    expect(d!.burning!.perSecond).toBeCloseTo((20 * 1.25 * 0.343) / 100)
    // 枠になければ、今の量から減る
    expect((await reactor({ data: ticker('fuel', 300, 1000) }))[0]!.reactor!.fuel).toBe(300)
    expect((await reactor({}))[0]!.idle).toBe('fuel')
    expect((await reactor({ items: { 1: ['a:b', 1] } }))[0]!.idle).toBe('fuel')
    expect((await reactor({}, { mode: 'running' as CalcMode }))[0]!.burning!.lasts).toBeNull()
    expect((await reactor({ items: uraninite, data: { built: nbt.byte(0) } }))[0]!.idle).toBe('unbuilt')
  })

  it('[PW-REACTOR-HEAT] [PW-REACTOR-COOL] 石炭・赤石と、冷却材で、温度が変わる', async () => {
    const temperature = async (o: PwOptions) => (await reactor({ ...o, items: { ...uraninite, ...o.items } }))[0]!.reactor!.temperature
    const water = { fluid: ['minecraft:water', 1000] } as const
    expect(await temperature({ items: { 2: ['minecraft:coal', 1] } })).toBe(880)
    expect(await temperature({ items: { 2: ['minecraft:coal', 1], 3: ['minecraft:redstone', 1] } })).toBe(1000)
    expect(await temperature({ data: { ...ticker('carbon', 5, 10), ...ticker('redstone', 5, 10) } })).toBe(1000)
    expect(await temperature(water)).toBe(350)
    expect(await temperature({ ...water, items: { 4: ['powah:dry_ice', 1] } })).toBeCloseTo(700 / 34)
    expect(await temperature({ ...water, data: { ...ticker('solid_coolant', 5, 10), solid_coolant_temp: nbt.int(-5) } })).toBe(100)
    expect(await temperature({ ...water, data: ticker('solid_coolant', 5, 10) })).toBe(350)
    expect(await temperature({ fluid: ['minecraft:lava', 1000] })).toBe(700)
    // 赤石があると、温度での減り方が 1.4 倍になり、1.4 で割らない
    expect((await reactor({ items: { ...uraninite, 2: ['minecraft:coal', 1], 3: ['minecraft:redstone', 1] } }))[0]!.make).toBe(298)
  })

  it('[PW-REACTOR-OUT] 組み上がった形の外側へ出す', async () => {
    const d = (await reactor({ items: uraninite }))[0]!
    expect(Object.fromEntries(d.outs)).toEqual({ down: [1, -1, 1], up: [1, 4, 1], north: [1, 0, -1], south: [1, 0, 3], west: [-1, 0, 1], east: [3, 0, 1] })
  })
})

describe('オーブとロッド', () => {
  const base = (b: PwBuild, items: readonly string[] = [SLOW]) => rod(b.device([0, 0, 0], CREATIVE), 'basic', items)

  it('[PW-ROD-RATE] レシピが動いている間だけ、送る量を使う', async () => {
    expect((await evaluate((b) => base(b))).at(ROD)).toMatchObject({ use: 400, unknownUse: 0 })
    expect((await evaluate((b) => base(b, []))).at(ROD)).toMatchObject({ use: 0, unknownUse: 400 })
  })

  it('[PW-ROD-LINK] 生データの位置から、つながるオーブを決める', async () => {
    const posTag = (p: Vec3) => ({ OrbPos: nbt.compound({ X: nbt.int(p[0]), Y: nbt.int(p[1]), Z: nbt.int(p[2]) }) })
    const [a, c]: Vec3[] = [[0, 2, 2], [4, 2, 2]]
    const two = (saved?: Vec3) => evaluate((b) => b.device([2, 0, 2], CREATIVE).device([2, 1, 2], 'energizing_rod_basic', { facing: 'down', ...(saved ? { data: posTag(saved) } : {}) }).cable([2, 0, 3]).device([2, 1, 3], 'energizing_rod_basic', { facing: 'down', ...(saved ? { data: posTag([saved[0] - 4, saved[1], saved[2]]) } : {}) }).orb(a!, [SLOW]).orb(c!, [SLOW]))
    const linked = (r: Awaited<ReturnType<typeof two>>) => ['2,1,2', '2,1,3'].map((k) => r.orbs.byRod.get(k)?.pos)
    const near = await two()
    expect(linked(near)).toEqual([a, a])
    expect(near.orbs.guessed).toHaveLength(2)
    const known = await two([104, 62, -48])
    expect(linked(known)).toEqual([c, a])
    expect(known.orbs.guessed).toEqual([])
    // 届かないオーブにはつながらない
    const far = await evaluate((b) => b.device([0, 0, 0], CREATIVE).device(ROD, 'energizing_rod_basic', { facing: 'down' }).orb([5, 1, 0], [SLOW]))
    expect(far.orbs.byRod.size).toBe(0)
  })

  it('[PW-ORB-MATCH] 材料が過不足なく合うレシピで動く', async () => {
    const orb = async (items: readonly string[], o: Options = {}) => (await evaluate((b) => base(b, items), o)).orbs.orbs[0]!
    expect((await orb([SLOW])).recipe!.id).toBe('rigs:slow')
    expect((await orb(['minecraft:heart_of_the_sea', 'minecraft:heart_of_the_sea', SLOW])).recipe!.id).toBe('rigs:pair')
    expect((await orb([SLOW, SLOW])).problem).toBe('noRecipe')
    expect((await orb(['a:b'])).problem).toBe('noRecipe')
    expect((await orb([])).problem).toBe('empty')
    expect((await orb([SLOW], { book: null })).problem).toBe('noBook')
    // タグの材料と、2 つのレシピ
    const tagged = { ...TEST_BOOK.recipes[0]!, id: 'z:tag', items: [], ingredients: [{ items: [], tags: ['a:t', 'a:none'] }] }
    const book: RecipeBook = { ...TEST_BOOK, recipes: [...TEST_BOOK.recipes, tagged], itemTags: { 'a:t': [SLOW, 'a:b'] } }
    expect((await orb(['a:b'], { book })).recipe!.id).toBe('z:tag')
    expect((await orb([SLOW], { book })).recipe).not.toBeNull()
  })

  it('[PW-ORB-ENERGY] 設定の倍率を掛けて切り捨てる', async () => {
    const energy = async (ratio: number) => (await evaluate((b) => base(b, [QUICK]), { config: `{ "general": { "energizing_energy_ratio": ${ratio} } }` })).orbs.orbs[0]!.energy
    expect([await energy(2.5), await energy(0.01001)]).toEqual([50_000, 200])
  })

  it('[PW-ORB-TIME] 1 回の時間を出す', async () => {
    const r = await run((b) => base(b, [QUICK]))
    const values = Object.fromEntries(r.probes!.find((p) => p.pos.join() === '1,2,0')!.values.map((v) => [v.label, v.value.value]))
    expect(values).toEqual({ つながるロッド: '1 本', できる物: 'minecraft:diamond 3 個', 要る電気: '20,000 FE', '1 回の時間': '2.5 秒' })
  })

  it('作る物を選ぶと、材料が来続けるとみなす', async () => {
    const ports = [{ kind: PW_ORB_PORT, pos: [1, 2, 0], items: { result: 'minecraft:diamond' } }, { kind: 'x', pos: [0, 0, 0] }, { kind: PW_ORB_PORT, pos: [0, 0, 0] }]
    const r = await run((b) => base(b, []), { ports })
    expect(r.probes!.at(-1)!.values.map((v) => v.label)).toContain('1 回の時間')
  })
})

describe('画面に出すもの', () => {
  it('止まっている理由と、足りない電気を知らせる', async () => {
    expect(await messages((b) => b.device(AT, 'furnator_basic', { redstone: 1 }))).toContain('赤石の設定')
    expect(await messages((b) => b.device(AT, 'furnator_basic'))).toContain('燃料がない')
    expect(await messages((b) => b.device(AT, 'thermo_generator_basic'))).toContain('熱いブロック')
    expect(await messages((b) => b.device(AT, 'ender_cell_basic'))).toContain('持ち主')
    expect(await messages((b) => b.device([0, 0, 0], CREATIVE).device(ROD, 'energizing_rod_basic', { facing: 'down' }))).toContain('オーブがない')
    expect(await messages((b) => b.orb(AT, []))).toContain('つながるロッドがない')
    expect(await messages((b) => rod(b.device([0, 0, 0], CREATIVE), 'basic', ['a:b']))).toContain('レシピがありません')
    const supply = (f: Make) => messages((b) => (f(b), rod(b)))
    expect(await supply((b) => b.device([0, 0, 0], CREATIVE))).toBe('')
    expect(await supply((b) => b.device([0, 0, 0], 'energy_cell_basic'))).toContain('電気が来ません')
    expect(await supply((b) => b.device([0, 0, 0], 'energy_cell_basic', { energy: 80_000 }))).toContain('約 10 秒')
    expect(await supply((b) => b.device([0, 0, 0], 'furnator_basic', COAL))).toContain('届くのは 80 FE/t')
    expect(await supply((b) => b.device([0, 0, 0], CREATIVE, { sides: { up: NONE } }))).toContain('電気が届きません')
  })

  it('[PW-PORTS] 扱うブロックがあるときだけ動き、物の行き先は計算しないと知らせる', async () => {
    const p = powahPlugin()
    const has = (id: string) => p.supports(blueprintFixture().place([0, 0, 0], id).toBlueprint(), null)
    expect([has('powah:energizing_orb'), has('powah:energy_cable_basic'), has('powah:uraninite_block'), has('a:b')]).toEqual([true, true, false, false])
    const answers = await POWAH_TRANSPORT.load()
    const at = (id: string, props = {}) => answers.contact!(state(id, props))
    expect(at('powah:energizing_orb')).toMatchObject({ items: true })
    expect(at('powah:player_transmitter_basic', { top: 'true' })?.items).toBeFalsy()
    expect(at('powah:player_transmitter_basic', { top: 'false' })?.items).toBe(true)
    expect(at('powah:energizing_rod_basic')?.items).toBeFalsy()
  })

  it('計算した値を、ブロックごとに出す', async () => {
    const r = await run((b) => b.reactor([1, 0, 1], 'basic', { items: { 1: ['powah:uraninite', 64] } }).cable([3, 0, 1]).device([4, 0, 1], 'energy_hopper_basic'))
    const labels = r.probes!.flatMap((p) => p.values.map((v) => v.label))
    expect(labels).toEqual(expect.arrayContaining(['発電', '温度', '減る燃料', '今の燃料でもつ時間', '使用（動いているとき）', 'つながったケーブル']))
    // もつ時間の分からない燃料
    expect((await run((b) => b.device(AT, 'furnator_basic', { items: { 1: ['a:b', 1] } }))).probes![0]!.values.map((v) => v.label)).not.toContain('今の燃料でもつ時間')
    expect(r.summary.at(-1)!.value.value).toContain('ほかのブロックが動くと')
  })

  it('決められなかったことを、仮定に載せる', async () => {
    const list = async (make: Make, ctx?: object) => (await run(make, ctx)).assumptions.map((a) => a.message).join('\n')
    expect(await list((b) => rod(b), { pack: null })).toContain('レシピがない')
    const same = { ...TEST_BOOK.recipes[0]!, id: 'z:same' }
    expect(await list((b) => rod(b.device([0, 0, 0], CREATIVE)), { pack: packOf(null, { ...TEST_BOOK, recipes: [...TEST_BOOK.recipes, same], scriptsChangeRecipes: true }) })).toContain('2つ以上')
    expect(await list((b) => rod(b.device([0, 0, 0], CREATIVE)).orb([2, 2, 0], []))).toContain('2つ以上ある')
  })
})
