// Powah の試験台（docs/powah.md「ゲームと比べる」）。期待値は tests/verification/powahExpected.ts がアプリの計算から作る。
import { DIRECTIONS, directionVector, oppositeDirection, type Direction } from '../../../src/domain/direction'
import { nbt, type NbtTag } from '../../../src/domain/nbt'
import { addVec3, type Vec3 } from '../../../src/domain/vec3'
import { PW_TIERS } from '../../../src/calc/powah/pwBlocks'
import { REDSTONE, SOLID_COOLANTS } from '../../../src/calc/powah/pwReactor'
import { readRecipe, type RecipeBook } from '../../../src/io/modpack/recipes'
import type { PwCheck } from '../../verification/powahExpected'
import type { BlueprintFixture } from '../blueprintFixture'
import { ALL, EXTRACT, NONE, ownerTag, PwBuild, RECEIVE, ticker, type PwItem, type PwOptions } from './pwBuild'

export interface PwRig {
  readonly id: string
  readonly rules: readonly string[]
  readonly build: PwBuild
  readonly fixture: BlueprintFixture
  /** 電気が流れ込む量を比べるブロック */
  readonly sinks?: readonly Vec3[]
  /** 電気の合計の変化が、作る量になる */
  readonly balance?: true
  /** 原子炉の中身の変化を比べる */
  readonly reactor?: Vec3
  /** 置いたあとに置き直すロッド。置いたときに選ばれるオーブにつながる */
  readonly replace?: readonly Vec3[]
  readonly checks?: readonly PwCheck[]
  /** オーブのレシピが終わるまで動かして、できた物を比べる */
  readonly crafts?: true
}

const T = [...PW_TIERS]
/** 1 つの材料で、終わらないレシピ。ほかのレシピに使わない物 */
export const [SLOW, QUICK, PAIR] = ['minecraft:echo_shard', 'minecraft:nether_star', 'minecraft:heart_of_the_sea']
const energizing = (name: string, items: readonly string[], energy: number, result: string, count = 1) => ({ id: `rigs:${name}`, json: { type: 'powah:energizing', ingredients: items.map((item) => ({ item })), energy, result: { item: result, count } } })
/** 試験台のワールドに足すレシピ */
export const TEST_RECIPES = [
  energizing('slow', [SLOW], 1e15, 'minecraft:coal'),
  energizing('quick', [QUICK], 20_000, 'minecraft:diamond', 3),
  energizing('pair', [PAIR, SLOW, PAIR], 1e15, 'minecraft:emerald'),
]
export const TEST_BOOK: RecipeBook = { recipes: TEST_RECIPES.map((r) => readRecipe(r.id, r.json)!), itemTags: {}, scriptsChangeRecipes: false }

function rig(id: string, rules: readonly string[], f: (b: PwBuild) => void, options: Partial<PwRig> = {}): PwRig {
  const build = new PwBuild()
  f(build)
  return { id, rules, build, fixture: build.fx, ...options }
}

const COAL: PwItem = ['minecraft:coal', 64]
const LAVA = ['minecraft:lava', 4000] as const
const WATER = ['minecraft:water', 4000] as const
const CREATIVE = 'energy_cell_creative'
/** 隣のブロックの位置 */
const next = (p: Vec3, d: Direction): Vec3 => addVec3(p, directionVector(d))

/** 発電機。電気をためるだけなので、隣に何も置かない */
export function generatorRigs(): PwRig[] {
  const alone = (id: string, rule: string, f: (b: PwBuild) => void): PwRig => rig(id, [rule], f, { balance: true })
  const reactors: readonly (readonly [string, PwOptions])[] = [
    ['plain', { items: { 1: ['powah:uraninite', 64] } }],
    ['water', { items: { 1: ['powah:uraninite', 64] }, fluid: ['minecraft:water', 1000] }],
    ['coal', { items: { 1: ['powah:uraninite', 64], 2: COAL }, fluid: ['minecraft:water', 1000] }],
    ['redstone', { items: { 1: ['powah:uraninite', 64], 3: ['minecraft:redstone', 64] }, fluid: ['minecraft:water', 1000] }],
    ['all', { items: { 1: ['powah:uraninite', 64], 2: COAL, 3: ['minecraft:redstone_block', 64], 4: ['powah:dry_ice', 64] }, fluid: ['minecraft:water', 1000] }],
    ['dry', { items: { 1: ['powah:uraninite', 64], 2: COAL, 3: ['minecraft:redstone', 64], 4: ['minecraft:ice', 64] } }],
    ['last', { data: { ...ticker('fuel', 300, 1000), base_temp: nbt.int(700) }, fluid: ['minecraft:water', 1000] }],
  ]
  return [
    ...T.flatMap((t) => [
      alone(`furnator-${t}`, 'PW-FURNATOR', (b) => b.device([0, 0, 0], `furnator_${t}`, { items: { 1: COAL } })),
      alone(`magmator-${t}`, 'PW-MAGMATOR', (b) => b.device([0, 0, 0], `magmator_${t}`, { fluid: LAVA })),
      alone(`thermo-${t}`, 'PW-THERMO', (b) => b.block([0, 0, 0], 'minecraft:magma_block').device([0, 1, 0], `thermo_generator_${t}`, { fluid: WATER })),
      alone(`solar-${t}`, 'PW-SOLAR', (b) => b.block([0, 0, 0], 'minecraft:stone').device([0, 1, 0], `solar_panel_${t}`)),
      ...reactors.filter(([, ], i) => t === 'starter' || i % 3 === T.indexOf(t) % 3).map(([name, o]) => rig(`reactor-${t}-${name}`, ['PW-REACTOR-MAKE', 'PW-REACTOR-FUEL', 'PW-REACTOR-HEAT', 'PW-REACTOR-COOL'], (b) => b.reactor([1, 0, 1], t, o), { reactor: [1, 0, 1] })),
    ]),
    ...Object.keys(SOLID_COOLANTS).map((id, i) => rig(`reactor-cool-${i}`, ['PW-REACTOR-COOL'], (b) => b.reactor([1, 0, 1], 'starter', { items: { 1: ['powah:uraninite', 64], 4: [id, 16] }, fluid: ['minecraft:water', 1000] }), { reactor: [1, 0, 1] })),
    ...Object.keys(REDSTONE).map((id, i) => rig(`reactor-red-${i}`, ['PW-REACTOR-FUEL'], (b) => b.reactor([1, 0, 1], 'basic', { items: { 1: ['powah:uraninite', 64], 3: [id, 1] }, fluid: ['minecraft:water', 1000] }), { reactor: [1, 0, 1] })),
    rig('reactor-off', ['PW-REDSTONE'], (b) => b.reactor([1, 0, 1], 'starter', { items: { 1: ['powah:uraninite', 64] }, redstone: 1 }), { reactor: [1, 0, 1] }),
    alone('furnator-empty', 'PW-FURNATOR', (b) => b.device([0, 0, 0], 'furnator_basic')),
    alone('furnator-burning', 'PW-FURNATOR', (b) => b.device([0, 0, 0], 'furnator_basic', { data: ticker('carbon', 4000, 48_000) })),
    alone('furnator-block', 'PW-FURNATOR', (b) => b.device([0, 0, 0], 'furnator_blazing', { items: { 1: ['minecraft:charcoal', 4] } })),
    alone('furnator-wrong-slot', 'PW-FURNATOR', (b) => b.device([0, 0, 0], 'furnator_basic', { items: { 0: COAL } })),
    alone('magmator-empty', 'PW-MAGMATOR', (b) => b.device([0, 0, 0], 'magmator_basic')),
    alone('magmator-water', 'PW-MAGMATOR', (b) => b.device([0, 0, 0], 'magmator_basic', { fluid: WATER })),
    alone('magmator-little', 'PW-MAGMATOR', (b) => b.device([0, 0, 0], 'magmator_hardened', { fluid: ['minecraft:lava', 300] })),
    ...([['lava', 'minecraft:lava', { level: '0' }], ['crystal', 'powah:blazing_crystal_block', {}], ['cold', 'minecraft:stone', {}]] as const).map(([name, id, props]) =>
      alone(`thermo-${name}`, 'PW-THERMO', (b) => {
        for (const [x, z] of [[0, 1], [2, 1], [1, 0], [1, 2]] as const) b.block([x, 1, z], 'minecraft:stone')
        b.block([1, 0, 1], 'minecraft:stone').block([1, 1, 1], id, props).device([1, 2, 1], 'thermo_generator_basic', { fluid: WATER })
      }),
    ),
    // 流れた溶岩の上
    alone('thermo-flowing', 'PW-THERMO', (b) => {
      for (let x = 0; x < 5; x++) for (let z = 0; z < 3; z++) b.block([x, 0, z], 'minecraft:stone').block([x, 1, z], 'minecraft:stone')
      b.block([1, 1, 1], 'minecraft:lava', { level: '0' }).block([2, 1, 1], 'minecraft:lava', { level: '2' }).block([3, 1, 1], 'minecraft:lava', { level: '4' })
      b.device([2, 2, 1], 'thermo_generator_basic', { fluid: WATER }).device([3, 2, 1], 'thermo_generator_hardened', { fluid: WATER })
    }),
    alone('thermo-dry', 'PW-THERMO', (b) => b.block([0, 0, 0], 'minecraft:magma_block').device([0, 1, 0], 'thermo_generator_basic')),
    alone('thermo-wrong', 'PW-THERMO', (b) => b.block([0, 0, 0], 'minecraft:magma_block').device([0, 1, 0], 'thermo_generator_basic', { fluid: LAVA })),
    ...([['glass', 'minecraft:glass', {}], ['stone', 'minecraft:stone', {}], ['cable', 'cable', {}]] as const).map(([name, id]) =>
      alone(`solar-under-${name}`, 'PW-SKY', (b) => void (id === 'cable' ? b.cable([0, 2, 0]) : b.block([0, 2, 0], id)).block([0, 0, 0], 'minecraft:stone').device([0, 1, 0], 'solar_panel_basic')),
    ),
    alone('solar-lens', 'PW-SOLAR', (b) => b.block([0, 2, 0], 'minecraft:stone').device([0, 0, 0], 'solar_panel_hardened', { data: { has_lens_of_ender: nbt.byte(1) } })),
    ...(['furnator', 'magmator', 'solar_panel', 'thermo_generator'] as const).flatMap((id) =>
      [1, 2].flatMap((mode) => [true, false].map((signal) =>
        alone(`red-${id}-${mode}-${signal}`, 'PW-REDSTONE', (b) => {
          b.block([0, 0, 0], 'minecraft:magma_block').device([0, 1, 0], `${id}_basic`, { redstone: mode, ...(id === 'furnator' ? { items: { 1: COAL } } : id === 'solar_panel' ? {} : { fluid: id === 'magmator' ? LAVA : WATER }) })
          b.block([1, 1, 0], signal ? 'minecraft:redstone_block' : 'minecraft:stone')
        }),
      )),
    ),
    ...T.map((t) => rig(`discharger-${t}`, ['PW-DISCHARGER'], (b) => b.device([0, 0, 0], `energy_discharger_${t}`, { items: { 0: ['powah:battery_nitro', 1, 500_000], 3: ['powah:battery_nitro', 1, 1_500_000_000] } }).device([1, 0, 0], `energy_cell_nitro`, TAKES), { balance: true, sinks: [[1, 0, 0]] })),
    alone('discharger-off', 'PW-DISCHARGER', (b) => b.device([0, 0, 0], 'energy_discharger_basic', { energy: 1_000_000, redstone: 1, items: { 0: ['powah:battery_nitro', 1, 500_000_000] } }).device([1, 0, 0], 'energy_cell_basic')),
  ]
}

const SINK: Vec3 = [2, 0, 0]
/** 受けるだけのセル */
const TAKES: PwOptions = { sides: { initial: RECEIVE } }
/** いくらでも出るセルから、ためるブロックへ */
export function flowRigs(): PwRig[] {
  const flow = (id: string, rules: readonly string[], f: (b: PwBuild) => void, sinks: readonly Vec3[] = [SINK]): PwRig => rig(id, rules, f, { sinks })
  const through = (id: string, rules: readonly string[], middle: PwOptions, tier = 'basic', from: PwOptions = {}, to: PwOptions = {}): PwRig =>
    flow(id, rules, (b) => b.device([0, 0, 0], CREATIVE, from).cable([1, 0, 0], tier, middle).device(SINK, 'energy_cell_nitro', to))
  return [
    ...T.map((t) => through(`cable-${t}`, ['PW-CABLE-RATE', 'PW-CREATIVE'], {}, t)),
    ...T.map((t) => flow(`cell-${t}`, ['PW-PUSH', 'PW-RECEIVE'], (b) => b.device([1, 0, 0], CREATIVE).device(SINK, `energy_cell_${t}`))),
    ...T.map((t) => flow(`cell-out-${t}`, ['PW-PUSH'], (b) => b.device([1, 0, 0], `energy_cell_${t}`, { energy: 1_000_000 * [1, 4, 10, 40, 100, 400, 2000][T.indexOf(t)]! }).device(SINK, 'energy_cell_nitro', TAKES))),
    ...T.map((t) => flow(`hopper-in-${t}`, ['PW-RECEIVE'], (b) => b.device([1, 0, 0], CREATIVE).device(SINK, `energy_hopper_${t}`, { facing: 'up' }))),
    ...T.map((t) => flow(`transmitter-in-${t}`, ['PW-RECEIVE'], (b) => b.device([1, 0, 0], CREATIVE).device(SINK, `player_transmitter_${t}`))),
    // 違う段のケーブルがつながる。上限は、渡す相手の隣のケーブルで決まる
    flow('cable-mixed', ['PW-CABLE-NET', 'PW-CABLE-RATE'], (b) => b.device([0, 0, 0], CREATIVE).cable([1, 0, 0], 'starter').cable([2, 0, 0], 'nitro').cable([3, 0, 0], 'basic').device([4, 0, 0], 'energy_cell_nitro', TAKES).device([2, 1, 0], 'energy_cell_nitro', TAKES), [[4, 0, 0], [2, 1, 0]]),
    // 2 つの面でつながると、2 倍受け取る
    flow('cable-two-faces', ['PW-CABLE-RATE'], (b) => b.device([0, 0, 0], CREATIVE).line([1, 0, 0], 0, 2).cable([1, 1, 0]).device([2, 1, 0], 'energy_cell_nitro'), [[2, 1, 0]]),
    // 2 つの面から入れると、2 回配る
    flow('cable-two-inlets', ['PW-CABLE-RATE'], (b) => b.device([0, 0, 0], CREATIVE).cable([1, 0, 0]).cable([0, 1, 0]).cable([1, 1, 0]).device([2, 1, 0], 'energy_cell_nitro'), [[2, 1, 0]]),
    ...[ALL, EXTRACT, RECEIVE, NONE].flatMap((a) => [
      through(`side-source-${a}`, ['PW-SIDES'], {}, 'basic', { sides: { initial: a } }),
      through(`side-sink-${a}`, ['PW-SIDES'], {}, 'basic', {}, { sides: { initial: a } }),
      through(`side-cable-in-${a}`, ['PW-SIDES', 'PW-CABLE-SIDE'], { sides: { west: a } }),
      through(`side-cable-out-${a}`, ['PW-SIDES', 'PW-CABLE-SIDE'], { sides: { east: a } }),
      flow(`side-direct-${a}`, ['PW-SIDES'], (b) => b.device([1, 0, 0], CREATIVE).device(SINK, 'energy_cell_basic', { sides: { west: a, initial: NONE } })),
    ]),
    // 面の設定は、ケーブルどうしのつながりを切らない
    flow('side-cable-between', ['PW-CABLE-NET', 'PW-CABLE-SIDE'], (b) => b.device([0, 0, 0], CREATIVE).cable([1, 0, 0], 'basic', { sides: { east: NONE } }).cable([2, 0, 0], 'basic', { sides: { west: NONE } }).device([3, 0, 0], 'energy_cell_nitro'), [[3, 0, 0]]),
    ...DIRECTIONS.map((d) => flow(`push-${d}`, ['PW-PUSH'], (b) => b.device([1, 1, 1], CREATIVE, { sides: { initial: NONE, [d]: EXTRACT } }).device(next([1, 1, 1], d), 'energy_cell_basic').device(next([1, 1, 1], oppositeDirection(d)), 'energy_cell_basic'), [next([1, 1, 1], d), next([1, 1, 1], oppositeDirection(d))])),
    ...[1, 2].flatMap((mode) => [true, false].flatMap((signal) => {
      const red = (name: string, f: (b: PwBuild) => PwBuild): PwRig => flow(`red-${name}-${mode}-${signal}`, ['PW-REDSTONE'], (b) => f(b.device([0, 0, 0], CREATIVE)).block([1, 1, 0], signal ? 'minecraft:redstone_block' : 'minecraft:stone'))
      return [
        red('cell', (b) => b.device([1, 0, 0], 'energy_cell_basic', { redstone: mode }).device(SINK, 'energy_cell_basic', TAKES)),
        red('cable', (b) => b.cable([1, 0, 0], 'basic', { redstone: mode }).device(SINK, 'energy_cell_nitro')),
        flow(`red-in-${mode}-${signal}`, ['PW-REDSTONE'], (b) => b.device([1, 0, 0], CREATIVE).device(SINK, 'energy_cell_basic', { redstone: mode }).block([2, 1, 0], signal ? 'minecraft:redstone_block' : 'minecraft:stone')),
      ]
    })),
    // 赤石で止まるケーブルは、入口だけが閉じる
    flow('red-cable-middle', ['PW-REDSTONE', 'PW-CABLE-NET'], (b) => b.device([0, 0, 0], CREATIVE).cable([1, 0, 0]).cable([2, 0, 0], 'starter', { redstone: 1 }).cable([3, 0, 0]).device([4, 0, 0], 'energy_cell_nitro', TAKES).device([2, 0, 1], 'energy_cell_nitro', TAKES), [[4, 0, 0], [2, 0, 1]]),
    // 原子炉は、外側の真ん中のブロックへ出す
    ...DIRECTIONS.map((d) => {
      const at: Vec3 = d === 'down' ? [2, 0, 2] : d === 'up' ? [2, 5, 2] : addVec3([2, 1, 2], directionVector(d).map((v) => v * 2) as unknown as Vec3)
      const wrong: Vec3 = d === 'down' ? [1, 0, 2] : d === 'up' ? [1, 5, 2] : addVec3(at, [0, 1, 0])
      return flow(`reactor-out-${d}`, ['PW-REACTOR-OUT'], (b) => b.reactor([2, 1, 2], 'basic', { energy: 1_000_000 }).device(at, 'energy_cell_nitro', TAKES).device(wrong, 'energy_cell_nitro', TAKES), [at, wrong])
    }),
    ...(['furnator_basic', 'magmator_basic', 'thermo_generator_basic', 'energy_discharger_basic'] as const).map((id) => flow(`gen-out-${id}`, ['PW-PUSH', 'PW-GEN-SIDES'], (b) => b.device([1, 0, 0], id, { energy: 80_000 }).device(SINK, 'energy_cell_nitro'))),
    flow('gen-in', ['PW-GEN-SIDES'], (b) => b.device([1, 0, 0], CREATIVE).device(SINK, 'furnator_basic')),
    flow('solar-down', ['PW-GEN-SIDES'], (b) => b.device([0, 1, 0], 'solar_panel_basic', { energy: 80_000 }).device([0, 0, 0], 'energy_cell_nitro').device([1, 1, 0], 'energy_cell_nitro'), [[0, 0, 0], [1, 1, 0]]),
    ...enderRigs(),
  ]
}

/** 持ち主と番号が同じエンダーセルとゲート。容量は、ホッパーで入れる電池で決まる */
function enderRigs(): PwRig[] {
  let owner = 0
  const ender = (id: string, f: (b: PwBuild, data: (channel: number) => PwOptions) => void, sinks: readonly Vec3[]): PwRig => {
    owner++
    const data = (channel: number): PwOptions => ({ data: { owner_id: ownerTag(owner), owner_name: nbt.string('a'), channel: nbt.int(channel), energy_capacity_main_energy: nbt.long(4_000_000n) } as Record<string, NbtTag> })
    return rig(`ender-${id}`, ['PW-ENDER'], (b) => {
      f(b, data)
      // 電池で、この番号に容量を付ける
      b.device([0, 0, 6], 'ender_cell_starter', data(3)).block([0, 1, 6], 'minecraft:hopper', { facing: 'down', enabled: 'true' }, { id: nbt.string('minecraft:hopper'), Items: nbt.list('compound', [nbt.compound({ Slot: nbt.byte(0), id: nbt.string('powah:battery_basic'), Count: nbt.byte(1) })]) })
    }, { sinks })
  }
  return [
    ...T.map((t) => ender(`cell-${t}`, (b, data) => b.device([0, 0, 0], CREATIVE, { sides: { initial: NONE, east: EXTRACT } }).device([1, 0, 0], `ender_cell_${t}`, data(3)).device([3, 0, 0], `ender_cell_${t}`, data(3)).device([4, 0, 0], 'energy_cell_nitro', TAKES), [[4, 0, 0]])),
    ...T.map((t) => ender(`gate-${t}`, (b, data) => b.device([0, 0, 0], CREATIVE, { sides: { initial: NONE, east: EXTRACT } }).device([1, 0, 0], `ender_gate_${t}`, { ...data(3), facing: 'west' }).device([3, 0, 0], `ender_gate_${t}`, { ...data(3), facing: 'east' }).device([4, 0, 0], 'energy_cell_nitro', TAKES), [[4, 0, 0]])),
    ...T.flatMap((t) => DIRECTIONS.map((d) => ender(`gate-${t}-${d}`, (b, data) => b.device([5, 1, 1], CREATIVE, { sides: { initial: NONE, east: EXTRACT } }).device([6, 1, 1], 'ender_cell_nitro', data(3)).device([1, 1, 1], `ender_gate_${t}`, { ...data(3), facing: d }).device(next([1, 1, 1], d), 'energy_cell_nitro', TAKES), [next([1, 1, 1], d)]))),
    // 番号が違うと、つながらない
    ender('other', (b, data) => b.device([0, 0, 0], CREATIVE).device([1, 0, 0], 'ender_cell_basic', data(3)).device([3, 0, 0], 'ender_cell_basic', data(4)).device([4, 0, 0], 'energy_cell_nitro', TAKES), [[4, 0, 0]]),
    rig('ender-nobody', ['PW-ENDER'], (b) => b.device([0, 0, 0], CREATIVE).device([1, 0, 0], 'ender_cell_basic').device([2, 0, 0], 'energy_cell_basic', TAKES), { sinks: [[2, 0, 0]] }),
  ]
}

/** ロッドとオーブ。オーブはロッドより高く置き、あとから置かれるようにする */
export function orbRigs(): PwRig[] {
  return [
    ...T.map((t) => rig(`rod-${t}`, ['PW-ROD-RATE', 'PW-ORB-MATCH'], (b) => b.device([0, 0, 0], CREATIVE).device([0, 1, 0], `energizing_rod_${t}`, { facing: 'down' }).orb([1, 2, 0], [SLOW]))),
    ...T.flatMap((t) => DIRECTIONS.map((d) => rig(`rod-face-${t}-${d}`, ['PW-SIDES', 'PW-SURVIVE'], (b) => b.device(next([1, 1, 1], d), CREATIVE).device([1, 1, 1], `energizing_rod_${t}`, { facing: d }).orb([3, 3, 1], [SLOW])))),
    // 向きの違うオーブも、同じに動く
    ...DIRECTIONS.map((d) => rig(`orb-face-${d}`, ['PW-ROD-RATE'], (b) => b.device([1, 0, 0], CREATIVE).device([1, 1, 0], 'energizing_rod_basic', { facing: 'down' }).orb([2, 2, 0], [SLOW], d))),
    rig('orb-six-rods', ['PW-ROD-RATE'], (b) => {
      for (let x = 0; x < 6; x++) b.device([x, 1, 0], `energizing_rod_${T[x]!}`, { facing: 'down' })
      b.device([0, 0, 1], CREATIVE).cable([0, 0, 0], 'nitro').line([1, 0, 0], 0, 5, 'nitro').orb([3, 3, 0], [SLOW])
    }),
    rig('orb-pair', ['PW-ORB-MATCH'], (b) => b.device([0, 0, 0], CREATIVE).device([0, 1, 0], 'energizing_rod_basic', { facing: 'down' }).orb([1, 2, 0], [PAIR, PAIR, SLOW])),
    rig('orb-few', ['PW-ORB-MATCH'], (b) => b.device([0, 0, 0], CREATIVE).device([0, 1, 0], 'energizing_rod_basic', { facing: 'down' }).orb([1, 2, 0], [PAIR, SLOW])),
    rig('orb-extra', ['PW-ORB-MATCH'], (b) => b.device([0, 0, 0], CREATIVE).device([0, 1, 0], 'energizing_rod_basic', { facing: 'down' }).orb([1, 2, 0], [SLOW, SLOW])),
    rig('orb-empty', ['PW-ORB-MATCH'], (b) => b.device([0, 0, 0], CREATIVE).device([0, 1, 0], 'energizing_rod_basic', { facing: 'down' }).orb([1, 2, 0], [])),
    // 4 マスまで届く。角も同じ
    ...([['near', [4, 4, 4]], ['far', [5, 1, 0]], ['high', [0, 5, 0]]] as const).map(([name, at]) => rig(`link-${name}`, ['PW-ROD-LINK'], (b) => b.device([0, 0, 0], CREATIVE).cable([0, 0, 1]).device([0, 0, 2], 'energizing_rod_basic', { facing: 'north' }).orb([at[0], at[1], at[2] + 2], [SLOW]))),
    // 2 つのオーブ。置き直したロッドは、z、y、x の小さい順の 1 つ目につながる
    ...([['x', [4, 2, 2], [0, 2, 2]], ['y', [0, 3, 2], [4, 2, 2]], ['z', [0, 2, 3], [4, 3, 1]]] as const).map(([name, a, c]) =>
      rig(`link-order-${name}`, ['PW-ROD-LINK'], (b) => b.device([2, 0, 2], CREATIVE).device([2, 1, 2], 'energizing_rod_basic', { facing: 'down' }).orb(a, [SLOW]).orb(c, [SLOW]), { replace: [[2, 1, 2]] }),
    ),
    // 支えのないロッドとゲートは壊れる
    ...(['minecraft:stone', 'powah:uraninite_block', 'powah:energizing_orb'] as const).flatMap((id, i) => (['energizing_rod_basic', 'ender_gate_basic'] as const).map((rod) =>
      rig(`fall-${rod}-${i}`, ['PW-SURVIVE'], (b) => {
        b.device([1, 1, 0], rod, { facing: 'down' })
        if (i === 2) b.orb([1, 0, 0], [])
        else b.block([1, 0, 0], id)
      }, { checks: [{ at: 0, pos: [1, 1, 0], block: 'minecraft:air' }] }),
    )),
    rig('fall-solar', ['PW-SURVIVE'], (b) => b.device([0, 0, 0], 'solar_panel_basic').device([1, 0, 0], 'energizing_rod_basic', { facing: 'west' }), { checks: [{ at: 0, pos: [1, 0, 0], block: 'minecraft:air' }] }),
    rig('rod-none', ['PW-FLOW'], (b) => b.device([0, 0, 0], 'energy_cell_basic').device([0, 1, 0], 'energizing_rod_basic', { facing: 'down' }).orb([1, 2, 0], [SLOW])),
    rig('rod-blocked', ['PW-FLOW'], (b) => b.device([0, 0, 0], CREATIVE, { sides: { up: NONE } }).device([0, 1, 0], 'energizing_rod_basic', { facing: 'down' }).orb([1, 2, 0], [SLOW])),
    // 電気が足りない。届いた分だけ送る
    rig('rod-short', ['PW-FLOW'], (b) => {
      b.line([0, 1, 0], 0, 3)
      for (let x = 0; x < 3; x++) b.block([x, 0, 1], 'minecraft:magma_block').device([x, 1, 1], 'thermo_generator_starter', { fluid: WATER }).device([x, 2, 0], 'energizing_rod_starter', { facing: 'down' })
      b.orb([1, 4, 0], [SLOW])
    }, { balance: true }),
    // ためた電気で動く
    rig('rod-battery', ['PW-FLOW'], (b) => b.device([0, 0, 0], 'energy_cell_basic', { energy: 4_000_000 }).cable([1, 0, 0], 'basic').device([1, 1, 0], 'energizing_rod_basic', { facing: 'down' }).orb([1, 3, 0], [SLOW])),
    // 充電の枠の電池
    ...T.map((t) => rig(`charge-${t}`, ['PW-CHARGER'], (b) => {
      b.device([0, 0, 0], `energy_hopper_${t}`, { facing: 'up', energy: 1_000_000 }).block([0, 1, 0], 'minecraft:chest', { facing: 'north', type: 'single', waterlogged: 'false' }, { id: nbt.string('minecraft:chest'), Items: nbt.list('compound', [nbt.compound({ Slot: nbt.byte(0), id: nbt.string('powah:battery_nitro'), Count: nbt.byte(1) })]) })
    })),
    rig('craft-quick', ['PW-ORB-ENERGY', 'PW-ORB-TIME'], (b) => b.device([0, 0, 0], CREATIVE).device([0, 1, 0], 'energizing_rod_basic', { facing: 'down' }).orb([1, 2, 0], [QUICK]), { crafts: true }),
  ]
}

/** 決まった順の、でたらめに見える数 */
function seeded(seed: number): () => number {
  let s = (seed * 2654435761) >>> 0
  return () => {
    s = (Math.imul(s ^ (s >>> 15), 2246822519) + 0x9e3779b9) >>> 0
    return ((s ^ (s >>> 13)) >>> 0) / 2 ** 32
  }
}

/** ケーブル・セル・発電機・ロッドを、でたらめに並べる */
export function randomRigs(amount: number): PwRig[] {
  return Array.from({ length: amount }, (_, k) => {
    const rand = seeded(k + 1)
    const pick = <V>(list: readonly V[]): V => list[Math.floor(rand() * list.length)]!
    const sides = (): PwOptions => (rand() < 0.3 ? { sides: Object.fromEntries(DIRECTIONS.map((d) => [d, rand() < 0.6 ? ALL : pick([EXTRACT, RECEIVE, NONE])])) } : {})
    return rig(`random-${k}`, ['PW-FLOW', 'PW-CABLE-NET', 'PW-SIDES', 'PW-PUSH', 'PW-FILLING'], (b) => {
      const full = new Set<string>()
      const rods: Vec3[] = []
      for (let y = 1; y <= 2; y++) for (let x = 0; x < 4; x++) for (let z = 0; z < 3; z++) {
        const at: Vec3 = [x, y, z]
        const r = rand()
        if (r < 0.35) b.cable(at, pick(T.slice(0, 4)), sides())
        else if (r < 0.47) b.device(at, `energy_cell_${pick(T.slice(0, 3))}`, { ...(rand() < 0.5 ? { energy: 1_000_000 } : {}), ...sides() })
        else if (r < 0.55) b.device(at, `furnator_${pick(T.slice(0, 4))}`, { items: { 1: COAL } })
        else if (r < 0.6) b.device(at, `magmator_${pick(T.slice(0, 2))}`, { fluid: LAVA })
        else if (r < 0.9) {
          rods.push(at)
          continue
        } else continue
        full.add(at.join())
      }
      for (const at of rods) {
        const to = DIRECTIONS.filter((d) => full.has(next(at, d).join()))
        if (to.length > 0) b.device(at, `energizing_rod_${pick(T.slice(0, 3))}`, { facing: pick(to) })
      }
      b.block([0, 0, 0], 'minecraft:stone').orb([1, 4, 1], [SLOW])
    }, { balance: true })
  })
}

/** 実際の規模の設計図 */
export function plantRigs(): PwRig[] {
  const plant = (id: string, f: (b: PwBuild) => void, o: Partial<PwRig> = {}): PwRig => rig(`plant-${id}`, ['PW-FLOW', 'PW-CABLE-NET'], f, o)
  const rods = (b: PwBuild, y: number, tier: string, at: readonly (readonly [number, number])[]): void => at.forEach(([x, z]) => void b.device([x, y, z], `energizing_rod_${tier}`, { facing: 'down' }))
  return [
    // かまどの燃料の発電機 4 台と、オーブ 1 つ
    plant('start', (b) => {
      b.line([0, 0, 1], 0, 6)
      for (const x of [0, 1, 2, 3, 4]) b.device([x, 0, 0], 'furnator_basic', { items: { 1: COAL } })
      rods(b, 1, 'starter', [[1, 1], [2, 1], [3, 1], [4, 1]])
      b.orb([2, 3, 1], [SLOW])
    }, { balance: true }),
    // 太陽光パネルの屋根。電気はセルにためる
    plant('solar', (b) => {
      for (let x = 0; x < 6; x++) for (let z = 0; z < 6; z++) b.cable([x, 1, z], 'basic').device([x, 2, z], `solar_panel_${x % 2 ? 'hardened' : 'blazing'}`)
      b.device([2, 0, 2], 'energy_cell_blazing', TAKES)
    }, { balance: true, sinks: [[2, 0, 2]] }),
    // 原子炉と、上の段のオーブ
    plant('reactor', (b) => {
      b.reactor([1, 0, 1], 'hardened', { energy: 2_500_000, items: { 1: ['powah:uraninite', 64], 3: ['minecraft:redstone', 64], 4: ['minecraft:blue_ice', 64] }, fluid: ['minecraft:water', 1000] })
      b.line([3, 0, 1], 0, 6, 'blazing')
      rods(b, 1, 'hardened', [[5, 1], [7, 1]])
      b.orb([6, 3, 1], [SLOW]).device([9, 0, 1], 'energy_cell_hardened', { energy: 10_000_000 })
    }),
    // 熱の発電機の列と、電池のセル
    plant('thermo', (b) => {
      for (let x = 0; x < 8; x++) b.block([x, 0, 0], 'powah:blazing_crystal_block').device([x, 1, 0], 'thermo_generator_hardened', { fluid: WATER }).cable([x, 2, 0], 'hardened')
      b.device([8, 2, 0], 'energy_cell_blazing', { energy: 20_000_000 }).line([9, 2, 0], 0, 4, 'hardened')
      rods(b, 3, 'hardened', [[9, 0], [10, 0], [11, 0]])
      b.orb([10, 5, 0], [SLOW])
    }),
    // 2 つの建物。片方は発電機が足りない
    plant('two', (b) => {
      b.line([0, 0, 1], 0, 5).line([0, 0, 12], 0, 5)
      for (const x of [0, 2, 4]) b.device([x, 0, 0], 'magmator_hardened', { fluid: LAVA })
      rods(b, 1, 'starter', [[0, 1], [2, 1], [4, 1]])
      b.orb([2, 3, 1], [SLOW])
      b.device([0, 0, 13], 'furnator_starter', { items: { 1: COAL } })
      rods(b, 1, 'basic', [[0, 12], [2, 12]])
      b.orb([2, 3, 12], [SLOW])
    }, { balance: true }),
  ]
}

/** 本物のレシピを、ゲームと同じ材料で動かす */
export function recipeRigs(book: RecipeBook): PwRig[] {
  return book.recipes.filter((r) => r.type === 'powah:energizing').flatMap((r, k) => {
    const items = r.ingredients!.map((i) => i.items[0] ?? i.tags.flatMap((t) => book.itemTags[t] ?? [])[0])
    if (items.some((i) => i === undefined)) return []
    return [rig(`recipe-${k}`, ['PW-ORB-READ', 'PW-ORB-MATCH', 'PW-ORB-ENERGY'], (b) => b.device([0, 0, 0], CREATIVE).device([0, 1, 0], 'energizing_rod_nitro', { facing: 'down' }).orb([1, 2, 0], items as string[]), { crafts: true })]
  })
}
