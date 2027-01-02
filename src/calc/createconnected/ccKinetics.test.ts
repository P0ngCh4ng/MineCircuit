import { describe, expect, it } from 'vitest'
import { blueprintFixture, state, type BlueprintFixture } from '../../../tests/fixtures/blueprintFixture'
import { expectedBlocks } from '../../../tests/verification/expectedBlocks'
import type { QuarterTurns } from '../../domain/blockTransform'
import { directionAxis, directionVector, oppositeDirection, type Direction } from '../../domain/direction'
import { nbt, type NbtTag } from '../../domain/nbt'
import type { Vec3 } from '../../domain/vec3'
import { addVec3 } from '../../domain/vec3'
import type { CalcMode, CalcModpack } from '../calcPlugin'
import { runCreateStress } from '../create/createStressPlugin'
import { readConnectedConfig } from './ccConfig'
import { batteryLevel, bridgeImpact, connectedKineticTable, CREATE_CONNECTED_KINETICS, transformConnectedState } from './ccKinetics'

const EMPTY = blueprintFixture().place([0, 0, 0], 'minecraft:stone').toBlueprint()
const POSITIVE: readonly Direction[] = ['east', 'up', 'south']
const ALL: readonly Direction[] = ['down', 'up', 'north', 'south', 'west', 'east']
const C: Vec3 = [5, 5, 5]
const go = (pos: Vec3, d: Direction, n = 1): Vec3 => addVec3(pos, directionVector(d).map((v) => v * n) as unknown as Vec3)
const be = (values: Record<string, NbtTag>) => nbt.compound(values)
const scroll = (n: number) => be({ ScrollValue: nbt.int(n) })

const base = () => blueprintFixture().size([14, 11, 11])
/** from の側から、軸の正の向きに rpm で回すモーター */
const drive = (fx: BlueprintFixture, pos: Vec3, from: Direction, rpm: number) =>
  fx.place(go(pos, from), 'create:creative_motor', { facing: oppositeDirection(from) }, scroll(POSITIVE.includes(oppositeDirection(from)) ? rpm : -rpm))
const shaft = (fx: BlueprintFixture, pos: Vec3, d: Direction, n = 1) => fx.place(go(pos, d, n), 'create:shaft', { axis: directionAxis(d) })
const cc = (fx: BlueprintFixture, pos: Vec3, id: string, props: Record<string, string>, values?: Record<string, NbtTag>) =>
  fx.place(pos, `create_connected:${id}`, props, values ? be(values) : undefined)

async function run(fx: BlueprintFixture, mode: CalcMode = 'running', pack: CalcModpack | null = null) {
  const r = await runCreateStress(fx.toBlueprint(), { pack, ports: [], mode }, [CREATE_CONNECTED_KINETICS])
  return { ...r, rpm: (p: Vec3) => {
    const found = r.rotations?.find((x) => x.pos.join() === p.join())
    return !found || found.overloaded ? 0 : found.rpm
  } }
}

/** C のブロックのネットワークの、使う応力と供給（SU） */
async function totals(fx: BlueprintFixture, pack: CalcModpack) {
  return expectedBlocks(fx.toBlueprint(), await run(fx, 'running', pack)).find((b) => b.pos.join() === C.join())!
}

/** block を west から 16 RPM で回し、ほかの面のシャフトの回転数を見る */
async function outputs(id: string, props: Record<string, string>, from: Direction, mode: CalcMode = 'running'): Promise<Partial<Record<Direction, number>>> {
  const fx = cc(base(), C, id, props)
  drive(fx, C, from, 16)
  for (const d of ALL) if (d !== from) shaft(fx, C, d)
  const r = await run(fx, mode)
  return Object.fromEntries(ALL.filter((d) => d !== from).map((d) => [d, r.rpm(go(C, d))]))
}

describe('Create: Connected の回るブロック', () => {
  it('[AD-CN-PARALLEL] 平行ギアボックスは、向きの符号が同じ面へ同じ向き、違う面へ逆向きに回す', async () => {
    expect(await outputs('parallel_gearbox', { axis: 'y' }, 'west')).toEqual({ down: 0, up: 0, north: 16, south: -16, east: -16 })
  })

  it('[AD-CN-SIXWAY] 6 方向ギアボックスは、軸の面とほかの面で速さが 2 倍違う', async () => {
    expect(await outputs('six_way_gearbox', { axis: 'y' }, 'west')).toEqual({ down: -8, up: 8, north: 16, south: -16, east: -16 })
    expect(await outputs('six_way_gearbox', { axis: 'x' }, 'west')).toEqual({ down: -32, up: 32, north: -32, south: 32, east: -16 })
  })

  it('[AD-CN-SIXWAY] 応力は、回転が入ってきた面の回転数で決まる', async () => {
    const pack: CalcModpack = { hasNamespace: () => true, config: async (p) => (p === 'config/create_connected-server.toml' ? '[stressValues.v1.impact]\nsix_way_gearbox = 2.0' : null), list: async () => [] }
    const stress = async (from: Direction) => totals(drive(cc(base(), C, 'six_way_gearbox', { axis: 'y' }), C, from, 16), pack)
    expect([(await stress('down')).stress, (await stress('west')).stress]).toEqual([32, 32])
  })

  it('[AD-CN-BRASS] 真鍮のギアボックスは、逆にした面だけ向きが変わる', async () => {
    const flips = (...on: number[]) => Object.fromEntries([1, 2, 3, 4].map((n) => [`face_${n}_flipped`, String(on.includes(n))]))
    expect(await outputs('brass_gearbox', { axis: 'y', ...flips() }, 'west')).toMatchObject({ north: 16, south: -16, east: -16 })
    expect(await outputs('brass_gearbox', { axis: 'y', ...flips(1, 4) }, 'west')).toMatchObject({ north: -16, south: -16, east: 16 })
    expect(await outputs('brass_gearbox', { axis: 'y', ...flips(3) }, 'west')).toMatchObject({ north: -16, south: 16, east: 16 })
  })

  it('[AD-CN-INVERTED] 逆ギアシフトと逆クラッチは、信号がないときに働く', async () => {
    expect(await outputs('inverted_gearshift', { axis: 'x', powered: 'false' }, 'west')).toMatchObject({ east: -16 })
    expect(await outputs('inverted_gearshift', { axis: 'x', powered: 'true' }, 'west')).toMatchObject({ east: 16 })
    expect(await outputs('inverted_clutch', { axis: 'x', powered: 'false' }, 'west')).toMatchObject({ east: 0 })
    expect(await outputs('inverted_clutch', { axis: 'x', powered: 'false' }, 'east')).toMatchObject({ west: 0 })
    expect(await outputs('inverted_clutch', { axis: 'x', powered: 'true' }, 'west')).toMatchObject({ east: 16 })
  })

  it('[AD-CN-CENTRIFUGAL] 遠心クラッチは、設定した回転数からつながる。負の設定は、その回転数までつながる', async () => {
    const at = async (rpm: number, value?: number, mode: CalcMode = 'running', uncoupled = 'true') => {
      const fx = cc(base(), C, 'centrifugal_clutch', { facing: 'east', uncoupled }, value === undefined ? undefined : { ScrollValue: nbt.int(value) })
      drive(fx, C, 'west', rpm)
      return (await run(shaft(fx, C, 'east'), mode)).rpm(go(C, 'east'))
    }
    expect([await at(63), await at(64), await at(-64)]).toEqual([0, 64, -64])
    expect([await at(31, 32), await at(32, 32), await at(32, -32), await at(33, -32), await at(0, -32)]).toEqual([0, 32, 32, 0, 0])
    // 保存された状態は、ブロック状態のまま
    expect([await at(128, 64, 'saved'), await at(16, 64, 'saved', 'false')]).toEqual([0, 16])
  })

  it('[AD-CN-FREEWHEEL] フリーホイールは、設定した向きのときだけつながる', async () => {
    const at = async (rpm: number, value?: number) => {
      const fx = cc(base(), C, 'freewheel_clutch', { facing: 'up', uncoupled: 'true' }, value === undefined ? undefined : { ScrollValue: nbt.int(value) })
      drive(fx, C, 'down', rpm)
      return (await run(shaft(fx, C, 'up'))).rpm(go(C, 'up'))
    }
    expect([await at(16), await at(-16), await at(16, 1), await at(-16, 1)]).toEqual([0, -16, 16, 0])
  })

  it('[AD-CN-CENTRIFUGAL] [AD-CN-FREEWHEEL] 切れているとき、切る面の側から回しても、自分も反対の面も回らない', async () => {
    for (const id of ['centrifugal_clutch', 'freewheel_clutch']) {
      const fx = cc(base(), C, id, { facing: 'east', uncoupled: 'true' })
      const r = await run(shaft(drive(fx, C, 'east', -128), C, 'west'))
      expect([r.rpm(C), r.rpm(go(C, 'west'))]).toEqual([0, 0])
    }
  })

  it('[AD-CN-SCROLL] 生データがあって目盛りの項目がなければ、0 とする', async () => {
    const fx = cc(base(), C, 'centrifugal_clutch', { facing: 'east', uncoupled: 'true' }, {})
    expect((await run(shaft(drive(fx, C, 'west', 1), C, 'east'))).rpm(go(C, 'east'))).toBe(1)
    const table = connectedKineticTable(EMPTY, readConnectedConfig(null))
    const bridge = (values: ReturnType<typeof be> | null) => table.block(state('create_connected:kinetic_bridge', { facing: 'east' }), values, 'saved', C)?.impact.value
    expect([bridge(null), bridge(be({}))]).toEqual([16, 1])
  })

  /** モーター（応力の容量は無限に近い）の代わりに、容量の小さいハンドルで回し、粉砕機で応力を超えさせる */
  const overload = (id: string, props: Record<string, string>, values?: Record<string, NbtTag>) => {
    const fx = cc(base(), C, id, { axis: 'x', ...props }, values)
    fx.place(go(C, 'west'), 'create:hand_crank', { facing: 'west' })
    return fx.place(go(C, 'east'), 'create:crushing_wheel', { axis: 'x' }).place(go(C, 'east', 2), 'create:crushing_wheel', { axis: 'x' })
  }

  it('[AD-CN-OVERSTRESS] 過負荷クラッチは、応力が足りないと切れる。信号があると切れない', async () => {
    const wheel = go(C, 'east')
    const crank = go(C, 'west')
    const coupled = { state: 'coupled', powered: 'false' }
    const r = await run(overload('overstress_clutch', coupled))
    expect([Math.abs(r.rpm(crank)), r.rpm(wheel)]).toEqual([32, 0])
    expect(r.assumptions.map((a) => a.message).join()).toContain('過負荷クラッチが切れる')
    const over = async (fx: BlueprintFixture, mode?: CalcMode) => (await run(fx, mode)).issues.some((i) => i.message.includes('応力が足りません'))
    expect(await over(overload('overstress_clutch', { state: 'coupled', powered: 'true' }))).toBe(true)
    expect(await over(overload('overstress_clutch', coupled), 'saved')).toBe(true)
    // 切れた状態は保存される。信号が入ると戻る
    expect(await over(overload('overstress_clutch', { state: 'uncoupled', powered: 'false' }))).toBe(false)
    expect(await over(overload('overstress_clutch', { state: 'uncoupled', powered: 'true' }), 'saved')).toBe(false)
    expect(await over(overload('overstress_clutch', { state: 'uncoupled', powered: 'true' }))).toBe(true)
  })

  it('[AD-CN-OVERSTRESS] 2 つあれば、設定した時間の短い方が先に切れる', async () => {
    const at = async (first: number, second: number) => {
      const props = { axis: 'x', state: 'coupled', powered: 'false' }
      const fx = cc(base(), C, 'overstress_clutch', props, { ScrollValue: nbt.int(first) })
      cc(fx, go(C, 'east', 2), 'overstress_clutch', props, { ScrollValue: nbt.int(second) })
      fx.place(go(C, 'west'), 'create:hand_crank', { facing: 'west' })
      shaft(fx, C, 'east').place(go(C, 'east', 3), 'create:crushing_wheel', { axis: 'x' }).place(go(C, 'east', 4), 'create:crushing_wheel', { axis: 'x' })
      return Math.abs((await run(fx)).rpm(go(C, 'east')))
    }
    expect([await at(20, 5), await at(5, 20)]).toEqual([32, 0])
  })

  it('[AD-CN-SHEAR] シアピンは、応力が足りないと壊れる。遅い過負荷クラッチより先に壊れる', async () => {
    const r = await run(overload('shear_pin', {}))
    expect([Math.abs(r.rpm(go(C, 'west'))), r.rpm(C), r.rpm(go(C, 'east'))]).toEqual([32, 0, 0])
    expect(r.assumptions.map((a) => a.message).join()).toContain('シアピンが壊れる')
    const fine = cc(base(), C, 'shear_pin', { axis: 'x' })
    expect((await run(shaft(drive(fine, C, 'west', 16), C, 'east'))).rpm(go(C, 'east'))).toBe(16)
    const fx = overload('shear_pin', {})
    cc(fx, go(C, 'east'), 'overstress_clutch', { axis: 'x', state: 'coupled', powered: 'false' }, { ScrollValue: nbt.int(1) })
    fx.place(go(C, 'east', 3), 'create:crushing_wheel', { axis: 'x' })
    expect(Math.abs((await run(fx)).rpm(C))).toBe(32)
  })

  it('[AD-CN-BRAKE] ブレーキは、信号があると大きな応力をかける。ないときは軸と同じ', async () => {
    const at = async (powered: string) => {
      const fx = cc(base(), C, 'brake', { axis: 'x', powered }).place(go(C, 'west'), 'create:hand_crank', { facing: 'west' })
      return (await run(shaft(fx, C, 'east'))).rpm(go(C, 'east'))
    }
    expect([Math.abs(await at('false')), await at('true')]).toEqual([32, 0])
  })

  it('[AD-CN-CHAIN-COG] チェーンの歯車は、Create のチェーンドライブともつながり、つながらない横どうしは歯車でかみ合う', async () => {
    const chain = (part: string) => ({ axis: 'x', axis_along_first: 'true', part })
    const fx = drive(cc(base(), C, 'encased_chain_cogwheel', chain('start')), C, 'west', 16)
    fx.place(go(C, 'up'), 'create:encased_chain_drive', chain('end'))
    cc(fx, go(C, 'down'), 'encased_chain_cogwheel', chain('none'))
    cc(fx, go(C, 'north'), 'encased_chain_cogwheel', { ...chain('middle'), axis_along_first: 'false' })
    fx.place(go(C, 'south'), 'create:cogwheel', { axis: 'x' })
    const r = await run(fx)
    expect((['up', 'down', 'north', 'south'] as const).map((d) => r.rpm(go(C, d)))).toEqual([16, -16, -16, -16])
    const axes = ['x', 'y', 'z'].flatMap((axis) => ['true', 'false'].map((axis_along_first) => state('create_connected:encased_chain_cogwheel', { axis, axis_along_first, part: 'start' })))
    const table = connectedKineticTable(EMPTY, readConnectedConfig(null))
    const shapes = axes.map((s) => table.block(s, null, 'saved', C) as { chain?: { connectionAxis: string } })
    expect(shapes.map((s) => s.chain?.connectionAxis)).toEqual(['y', 'z', 'x', 'z', 'x', 'y'])
  })

  it('[AD-CN-CRANK] クランクの車輪は、ハンドルと歯車を兼ねる', async () => {
    const at = async (id: string, facing: Direction, values?: Record<string, NbtTag>) => (await run(cc(base(), C, id, { facing, axis: 'y' }, values))).rpm(C)
    expect([await at('crank_wheel', 'up'), await at('crank_wheel', 'down'), await at('large_crank_wheel', 'up', { Backwards: nbt.byte(1) })]).toEqual([32, -32, -32])
    // 容量は、Create の銅のバルブハンドルの設定で決まる
    const pack: CalcModpack = { hasNamespace: () => true, config: async (p) => (p === 'config/create_connected-server.toml' ? '[stressValues.v1.capacity]\ncrank_wheel = 99.0' : p === 'config/create-server.toml' ? '[kinetics.stressValues.v2.capacity]\ncopper_valve_handle = 3.0' : null), list: async () => [] }
    expect((await totals(cc(base(), C, 'crank_wheel', { facing: 'up', axis: 'y' }), pack)).capacity).toBe(96)
    const fx = cc(base(), C, 'large_crank_wheel', { facing: 'up', axis: 'y' }).place([6, 5, 6], 'create:cogwheel', { axis: 'y' })
    expect((await run(shaft(fx, C, 'down'))).rpm([6, 5, 6])).toBe(-64)
  })

  it('[AD-CN-BRIDGE] 回転の橋は、応力を一定の倍率でかけ、先のつながりを同じ回転数で回す', async () => {
    expect([0, 10, 15, 39, 40, 45, -40].map(bridgeImpact)).toEqual([1, 2, Math.fround(2 ** 1.5), Math.fround(2 ** 3.9), 16, 22, 16])
    const fx = drive(cc(base(), C, 'kinetic_bridge', { facing: 'east' }, { ScrollValue: nbt.int(30) }), C, 'west', 16)
    cc(fx, go(C, 'east'), 'kinetic_bridge_destination', { facing: 'east' })
    shaft(fx, C, 'east', 2)
    for (const mode of ['running', 'saved'] as const) expect((await run(fx, mode)).rpm(go(C, 'east', 2))).toBe(16)
    // 先の容量（8 SU/RPM）を超えると、先だけが止まる
    const over = drive(cc(base(), C, 'kinetic_bridge', { facing: 'east' }, { ScrollValue: nbt.int(20) }), C, 'west', 16)
    cc(over, go(C, 'east'), 'kinetic_bridge_destination', { facing: 'east' }).place(go(C, 'east', 2), 'create:crushing_wheel', { axis: 'x' })
    const r = await run(over)
    expect([r.rpm(C), r.rpm(go(C, 'east', 2))]).toEqual([16, 0])
    // 橋のない先は回らない
    const alone = shaft(cc(base(), C, 'kinetic_bridge_destination', { facing: 'east' }), C, 'east')
    expect((await run(alone)).rpm(go(C, 'east'))).toBe(0)
  })

  it('[AD-CN-BRIDGE] 先から入る側を速く回す輪は、繰り返しを止める', async () => {
    const fx = drive(cc(base(), C, 'kinetic_bridge', { facing: 'east' }), C, 'west', 16)
    cc(fx, go(C, 'east'), 'kinetic_bridge_destination', { facing: 'east' })
    // 先のシャフトから、歯車 2 段（×4）で入る側へ戻す
    fx.place([7, 5, 5], 'create:large_cogwheel', { axis: 'x' }).place([7, 6, 6], 'create:cogwheel', { axis: 'x' })
    for (const x of [6, 5, 4]) fx.place([x, 6, 6], 'create:shaft', { axis: 'x' })
    fx.place([3, 6, 6], 'create:large_cogwheel', { axis: 'x' }).place([3, 5, 5], 'create:cogwheel', { axis: 'x' })
    await expect(run(fx)).resolves.toBeDefined()
  })

  it('[AD-CN-BATTERY] 電池は、充電中は応力をかけ、放電中は設定の回転数で回す。済むと両側を通す', async () => {
    expect([0, 1, 50, 99, 100].map((n) => batteryLevel(n, 100))).toEqual([0, 1, 3, 4, 5])
    const full = { batteryLevel: nbt.double(512 * 3600 * 20) }
    const at = async (facing: Direction, powered: string, values?: Record<string, NbtTag>, level = '0') => {
      const fx = cc(base(), C, 'kinetic_battery', { facing, powered, level }, values)
      return run(shaft(shaft(fx, C, facing), C, oppositeDirection(facing)))
    }
    const r = await at('east', 'true', full)
    expect([r.rpm(go(C, 'east')), r.rpm(go(C, 'west'))]).toEqual([-64, 0])
    expect((await at('west', 'true', full)).rpm(go(C, 'west'))).toBe(64)
    expect((await at('east', 'true', { ...full, ScrollValue: nbt.int(1) })).rpm(go(C, 'east'))).toBe(64)
    expect((await at('east', 'true', undefined, '3')).rpm(C)).toBe(-64)
    expect((await at('east', 'true')).rpm(C)).toBe(0)
    const charging = async (from: Direction, values?: Record<string, NbtTag>) => {
      const fx = drive(cc(base(), C, 'kinetic_battery', { facing: 'east', powered: 'false', level: '0' }, values), C, from, 16)
      return (await run(shaft(fx, C, oppositeDirection(from)))).rpm(go(C, oppositeDirection(from)))
    }
    expect([await charging('east'), await charging('west'), await charging('east', full), await charging('west', full)]).toEqual([0, 0, 16, 16])
    const noLevel = connectedKineticTable(EMPTY, readConnectedConfig(null)).block(state('create_connected:kinetic_battery', { facing: 'east' }), null, 'saved', C)
    expect(noLevel?.impact.value).toBe(64)
  })

  it('[AD-PASS] [AD-CN-CROSS] クロスコネクターは、軸に沿わないシャフトを先へ通す。軸に沿う向きと、回る向きが違うものは通さない', async () => {
    const fx = base()
    for (const [x, id] of ([[5, 'cross_connector'], [6, 'brass_encased_cross_connector'], [7, 'andesite_encased_cross_connector']] as const)) cc(fx, [x, 5, 5], id, { axis: 'y' })
    drive(fx, [5, 5, 5], 'west', 16).place([8, 5, 5], 'create:shaft', { axis: 'x' })
    drive(fx, [5, 5, 5], 'north', 32).place([5, 5, 6], 'create:shaft', { axis: 'z' })
    const r = await run(fx)
    expect([r.rpm([8, 5, 5]), r.rpm([5, 5, 6])]).toEqual([16, 32])
    expect((await run(shaft(drive(cc(base(), C, 'cross_connector', { axis: 'x' }), C, 'west', 16), C, 'east'))).rpm(go(C, 'east'))).toBe(0)
    const turned = drive(cc(base(), C, 'cross_connector', { axis: 'y' }), C, 'west', 16).place(go(C, 'east'), 'create:shaft', { axis: 'z' })
    expect((await run(turned)).rpm(go(C, 'east'))).toBe(0)
    // ギアボックスと、切れているクラッチも、間のコネクターごしにつながる
    const box = cc(cc(base(), C, 'parallel_gearbox', { axis: 'y' }), go(C, 'west'), 'cross_connector', { axis: 'y' })
    drive(box, go(C, 'west'), 'west', 16)
    expect((await run(box)).rpm(C)).toBe(16)
    const clutch = cc(cc(base(), C, 'inverted_clutch', { axis: 'x', powered: 'false' }), go(C, 'west'), 'cross_connector', { axis: 'y' })
    expect((await run(drive(clutch, go(C, 'west'), 'west', 16))).rpm(C)).toBe(16)
  })

  it('[AD-CN-STRESS] 応力と容量は、ワールドの設定ファイルの値を使い、なければ内蔵の初期値を使う', async () => {
    const toml = ['batteryDischargeRPM = 32', 'batteryCapacity = 1.0', '[stressValues]', '[stressValues.v1]', 'brakeActiveStress = 5.0', '[stressValues.v1.impact]', 'shear_pin = 3.0', '[stressValues.v1.capacity]', 'crank_wheel = 2.0'].join('\n')
    const config = readConnectedConfig(toml, 'x')
    expect([config.dischargeRpm.value, config.batteryCapacity.value, config.brakeStress.value, config.impact('shear_pin').value, config.capacity('crank_wheel').value, config.capacity('large_crank_wheel').value]).toEqual([32, 1, 5, 3, 2, 8])
    const pack: CalcModpack = { hasNamespace: () => true, config: async (p) => (p === 'saves/a/serverconfig/create_connected-server.toml' ? toml : null), list: async () => ['a/'] }
    expect((await CREATE_CONNECTED_KINETICS.load(pack, EMPTY)).notes).toEqual([])
    expect((await CREATE_CONNECTED_KINETICS.load(null, EMPTY)).notes).toHaveLength(1)
  })

  it('回らないブロックと、向きの読めないブロックは null', () => {
    const table = connectedKineticTable(EMPTY, readConnectedConfig(null))
    const block = (id: string, props: Record<string, string> = {}) => table.block(state(`create_connected:${id}`, props), null, 'saved', C)
    expect([block('fluid_vessel', { axis: 'x' }), block('inventory_bridge', { facing: 'up' }), block('shear_pin'), block('kinetic_bridge', { facing: 'left' })]).toEqual([null, null, null, null])
  })

  it('[AD-CN-TRANSFORM] 真鍮のギアボックスの逆にした面は、回転・反転で面と一緒に移る', () => {
    const t = (quarterTurns: QuarterTurns, mirror: 'none' | 'x' | 'z' = 'none') => ({ quarterTurns, mirror, translate: [0, 0, 0], pivot: [0, 0, 0] }) as const
    const box = (axis: string, flips: string) => state('create_connected:brass_gearbox', { axis, ...Object.fromEntries([...flips].map((c, i) => [`face_${i + 1}_flipped`, String(c === '1')])) })
    const read = (s: ReturnType<typeof box>) => `${s.properties.axis}:${[1, 2, 3, 4].map((n) => (s.properties[`face_${n}_flipped`] === 'true' ? '1' : '0')).join('')}`
    // y 軸：1〜4 は north・south・west・east
    expect(read(transformConnectedState(box('y', '1000'), t(1)))).toBe('y:0001')
    expect(read(transformConnectedState(box('y', '1000'), t(0, 'z')))).toBe('y:0100')
    // x 軸（down・up・north・south）を回すと z 軸（down・up・west・east）になる
    expect(read(transformConnectedState(box('x', '1010'), t(1)))).toBe('z:1001')
    // 軸に沿った反転では、全部の面が入れ替わる
    expect(read(transformConnectedState(box('x', '1010'), t(0, 'x')))).toBe('x:0101')
    expect(transformConnectedState(state('create_connected:shear_pin', { axis: 'x' }), t(1)).properties.axis).toBe('z')
    expect(transformConnectedState(state('create_connected:brass_gearbox'), t(1)).properties).toEqual({})
  })

  it('[AD-CN-TRANSFORM] 軸の負の端と正の端が入れ替わると、端を持つ状態も入れ替わる', () => {
    const half = { quarterTurns: 2, mirror: 'none', translate: [0, 0, 0], pivot: [0, 0, 0] } as const
    const quarter = { ...half, quarterTurns: 1 } as const
    const turn = (id: string, props: Record<string, string>, t: typeof half | typeof quarter = half) => transformConnectedState(state(`create_connected:${id}`, props), t).properties
    expect(turn('copycat_slab', { axis: 'x', type: 'top' })).toEqual({ axis: 'x', type: 'bottom' })
    expect(turn('copycat_slab', { axis: 'x', type: 'bottom' })).toEqual({ axis: 'x', type: 'top' })
    expect(turn('copycat_slab', { axis: 'x', type: 'double' })).toEqual({ axis: 'x', type: 'double' })
    expect(turn('copycat_slab', { axis: 'y', type: 'top' })).toEqual({ axis: 'y', type: 'top' })
    for (const id of ['fluid_vessel', 'creative_fluid_vessel']) {
      expect(turn(id, { axis: 'x', negative: 'true', positive: 'false' })).toEqual({ axis: 'x', negative: 'false', positive: 'true' })
      expect(turn(id, { negative: 'true', positive: 'false' })).toEqual({ negative: 'true', positive: 'false' })
    }
    expect(turn('inventory_bridge', { axis: 'z', attached_negative: 'true', attached_positive: 'false' })).toEqual({ axis: 'z', attached_negative: 'false', attached_positive: 'true' })
    expect(turn('inventory_bridge', { axis: 'y', attached_negative: 'true', attached_positive: 'false' })).toEqual({ axis: 'y', attached_negative: 'true', attached_positive: 'false' })
    const chain = (axis: string, along: string, part: string, t: typeof half | typeof quarter = half) => {
      const p = turn('encased_chain_cogwheel', { axis, axis_along_first: along, part }, t)
      return `${p.axis} ${p.axis_along_first} ${p.part}`
    }
    // 軸 y のチェーンは x（true）か z（false）の向き。半回転で端が入れ替わり、4 分の 1 回転で向きが変わる
    expect([chain('y', 'true', 'start'), chain('y', 'false', 'end'), chain('y', 'true', 'middle'), chain('x', 'true', 'start')]).toEqual(['y true end', 'y false start', 'y true middle', 'x true start'])
    expect([chain('y', 'true', 'start', quarter), chain('x', 'true', 'start', quarter)]).toEqual(['y false start', 'z false start'])
    expect(turn('encased_chain_cogwheel', {})).toEqual({})
    // 縦の段は、facing と、その左の間の角にある
    expect(turn('copycat_vertical_step', { facing: 'north' }, quarter)).toEqual({ facing: 'east' })
    expect(transformConnectedState(state('create_connected:copycat_vertical_step', { facing: 'north' }), { ...half, quarterTurns: 0, mirror: 'x' }).properties).toEqual({ facing: 'east' })
    expect([turn('copycat_vertical_step', { facing: 'up' }), turn('copycat_vertical_step', {})]).toEqual([{ facing: 'up' }, {}])
  })
})
