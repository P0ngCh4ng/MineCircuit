// Ad Astra の試験台（docs/ad-astra.md「ゲームと比べる」。#468）。
import { nbt, type NbtTag } from '../../../src/domain/nbt'
import { DIRECTIONS, directionVector, type Direction } from '../../../src/domain/direction'
import { addVec3, type Vec3 } from '../../../src/domain/vec3'
import { readRecipe, type RecipeBook } from '../../../src/io/modpack/recipes'
import { AS_DEFAULTS, type AsValues } from '../../../src/calc/adastra/asValues'
import { blueprintFixture, type BlueprintFixture } from '../blueprintFixture'

/** 生データを写す tick。最後の 2 つは、空の明るさが決まるまで待つ太陽光パネルのため。遅い機械では、440 tick でもまだ決まらない */
export const SNAPSHOTS = [20, 40, 100, 140, 440, 1240, 1440] as const
/** 写しの番号 */
const [T0, T1, T2, T3, END, LIT, LATE] = [0, 1, 2, 3, 4, 5, 6] as const

export type AsCheck =
  | { readonly at: number; readonly pos: Vec3; readonly path: string; readonly value: number | string | null }
  | { readonly from: number; readonly to: number; readonly pos: Vec3; readonly path: string; readonly change: number; readonly within?: number }

export interface AsRig {
  readonly id: string
  readonly rules: readonly string[]
  readonly build: BlueprintFixture
  readonly checks: readonly AsCheck[]
  /** 全部を置いたあとに、置き直すブロック（隣の更新で変わった状態を、元に戻す） */
  readonly after?: readonly { readonly pos: Vec3; readonly block: string }[]
}

export const AS = 'ad_astra:'
const STONE = 'minecraft:stone'
const IRON = 'minecraft:iron_ingot'
const PLATE = `${AS}iron_plate`
const WATER = 'minecraft:water'
const OXYGEN = `${AS}oxygen`
const BUCKET = 81_000

/** 試験で使うレシピ。Ad Astra の初めのレシピと同じ内容 */
const RECIPES: readonly (readonly [string, Record<string, unknown>])[] = [
  ['ad_astra:compressing/iron_plate', { type: 'ad_astra:compressing', input: { item: IRON }, output: { item: PLATE, count: 1 }, cookTime: 200 }],
  ['ad_astra:conversion/fuel', { type: 'ad_astra:fuel_conversion', input: { fluid: 'ad_astra:oil' }, output: { name: 'ad_astra:fuel' }, conversion_ratio: 1 }],
  ['ad_astra:conversion/oxygen', { type: 'ad_astra:oxygen_conversion', input: { tag: OXYGEN }, output: { name: OXYGEN }, conversion_ratio: 1 }],
  ['ad_astra:conversion/water', { type: 'ad_astra:oxygen_conversion', input: { tag: WATER }, output: { name: OXYGEN }, conversion_ratio: 0.05 }],
  ...(['ice 0.001', 'packed_ice 0.002', 'blue_ice 0.005'] as const).map((s): readonly [string, Record<string, unknown>] => {
    const [ice, ratio] = s.split(' ') as [string, string]
    return [`ad_astra:conversion/${ice}`, { type: 'ad_astra:cryo_fuel_conversion', input: { item: `minecraft:${ice}` }, output: { name: 'ad_astra:cryo_fuel' }, conversion_ratio: Number(ratio) }]
  }),
]
export const TEST_BOOK: RecipeBook = { recipes: RECIPES.map(([id, json]) => readRecipe(id, json)!), itemTags: {}, scriptsChangeRecipes: false }

type Slots = Readonly<Record<number, readonly [id: string, count: number]>>
type Fluid = readonly [id: string, amount: number]
export interface MachineData {
  readonly energy?: number
  readonly items?: Slots
  readonly input?: Fluid
  readonly output?: Fluid
  readonly cook?: readonly [time: number, total: number]
  readonly facing?: string
  readonly powered?: boolean
}

const items = (slots: Slots): NbtTag => nbt.list('compound', Object.entries(slots).map(([slot, [id, count]]) => nbt.compound({ Slot: nbt.byte(Number(slot)), id: nbt.string(id), Count: nbt.byte(count) })))

/** 機械を 1 台置く。生データの ID は、ブロックの ID に _entity が付く */
export function machine(fx: BlueprintFixture, pos: Vec3, name: string, d: MachineData = {}): BlueprintFixture {
  const fluid = (key: string, f?: Fluid): Record<string, NbtTag> => (f ? { [`${key}Fluid`]: nbt.compound({ fluid: nbt.string(f[0]) }), [`${key}Amount`]: nbt.long(BigInt(f[1])) } : {})
  const data = nbt.compound({
    id: nbt.string(`${AS}${name}_entity`),
    energy: nbt.long(BigInt(d.energy ?? 0)),
    Items: items(d.items ?? {}),
    ...fluid('input', d.input),
    ...fluid('output', d.output),
    ...(d.cook ? { cookTime: nbt.short(d.cook[0]), cookTimeTotal: nbt.short(d.cook[1]) } : {}),
  })
  const props = { facing: d.facing ?? 'north', powered: String(d.powered ?? false), ...(name === 'water_pump' ? {} : { lit: 'false' }), ...(name === 'energizer' ? { power: '0' } : {}) }
  return fx.place(pos, AS + name, props, data)
}

/** 電線とパイプ。open に書かない口は閉じる */
export function pipe(fx: BlueprintFixture, pos: Vec3, name: string, open: Partial<Record<Direction, string>>): BlueprintFixture {
  const cable = name.endsWith('_cable')
  const sides = Object.fromEntries(DIRECTIONS.map((d) => [d, open[d] ?? (cable ? 'false' : 'none')]))
  return fx.place(pos, AS + name, { ...sides, waterlogged: 'false' }, nbt.compound({ id: nbt.string(AS + (cable ? 'cable' : 'fluid_pipe')) }))
}

const STAIRS = { facing: 'north', half: 'bottom', shape: 'straight', waterlogged: 'false' }

/** 石の箱の中に酸素供給機を置く。inner は中の広さ（供給機は下の角。供給機の分を除いた数が酸素の入るマス） */
export function room(fx: BlueprintFixture, inner: Vec3, d: MachineData): BlueprintFixture {
  const [w, h, l] = inner
  for (let x = 0; x <= w + 1; x++) for (let y = 0; y <= h + 1; y++) for (let z = 0; z <= l + 1; z++) if (x === 0 || y === 0 || z === 0 || x === w + 1 || y === h + 1 || z === l + 1) fx.place([x, y, z], STONE)
  return machine(fx, [1, 1, 1], 'oxygen_distributor', d)
}

const P: Vec3 = [1, 1, 1]
const E: Vec3 = [2, 1, 1]
const FAR: Vec3 = [3, 1, 1]

/** 設定の値。渡さなければ、Ad Astra の初期の値 */
export type AsGet = AsValues['get']

/** 酸素の入るマスの数から、1 tick に使う酸素（droplet）と電気を求める（AS-OXYGEN-USE） */
export const airUse = (get: AsGet, cells: number): { readonly oxygen: number; readonly energy: number } => ({
  oxygen: Math.max(1, Math.floor((cells * get('oxygenDistributor.oxygenMultiplier')) / 40)),
  energy: Math.max(1, Math.floor((cells * get('oxygenDistributor.energyMultiplier')) / 75)),
})

export function adAstraRigs(get: AsGet = (key) => AS_DEFAULTS[key]): AsRig[] {
  /** 機械が 20 tick に使う電気 */
  const uses = (machine: 'compressor' | 'fuelRefinery' | 'oxygenLoader' | 'waterPump'): number => -20 * get(`${machine}.energyPerTick`)
  /** 石炭の発電機が 400 tick に作る量 */
  const burned = 400 * get('coalGenerator.energyPerTick')
  const rigs: AsRig[] = []
  const add = (id: string, rules: string, put: (fx: BlueprintFixture) => unknown, ...checks: AsCheck[]): void => {
    const build = blueprintFixture()
    put(build)
    rigs.push({ id, rules: rules.split(' '), build, checks })
  }
  const at = (t: number, pos: Vec3, path: string, value: number | string | null): AsCheck => ({ at: t, pos, path, value })
  const moved = (pos: Vec3, path: string, change: number, from: number = T0, to: number = T1, within = 0): AsCheck => ({ from, to, pos, path, change, ...(within ? { within } : {}) })
  /** 電線とパイプを、置いたあとに同じ状態で置き直す。構造物ブロックで置くと、閉じた口が開くため */
  const closed = (id: string, rules: string, put: (fx: BlueprintFixture) => unknown, pos: Vec3, ...checks: AsCheck[]): void => {
    add(id, rules, put, ...checks)
    const rig = rigs.at(-1)!
    const state = rig.build.toBlueprint().get(pos)!
    rigs[rigs.length - 1] = { ...rig, after: [{ pos, block: state.key }] }
  }
  const one = (id: string, rules: string, name: string, d: MachineData, ...checks: AsCheck[]): void => add(id, rules, (fx) => machine(fx, P, name, d), ...checks)

  // 発電
  one('coal-run', 'AS-COAL', 'coal_generator', { items: { 0: ['minecraft:coal', 5] } }, moved(P, 'energy', burned, T1, END))
  one('coal-bucket', 'AS-COAL', 'coal_generator', { items: { 0: ['minecraft:lava_bucket', 1] } }, at(END, P, 'energy', 0), at(END, P, 'Items[0].id', 'minecraft:lava_bucket'))
  one('coal-full', 'AS-COAL', 'coal_generator', { energy: 9000, items: { 0: ['minecraft:coal', 5] } }, at(END, P, 'energy', 9000), at(END, P, 'Items[0].Count', 5))
  one('solar-sky', 'AS-SOLAR', 'solar_panel', {}, moved(P, 'energy', 6000, T1, END))
  add('solar-stone', 'AS-SOLAR-SKY', (fx) => machine(fx, P, 'solar_panel').place([1, 4, 1], STONE), moved(P, 'energy', 0, LIT, LATE))
  add('solar-glass', 'AS-SOLAR-SKY', (fx) => machine(fx, P, 'solar_panel').place([1, 4, 1], 'minecraft:glass'), moved(P, 'energy', 6000, T1, END))

  // 隣への電気
  const coal = { items: { 0: ['minecraft:coal', 5] } } as const
  add('next-coal', 'AS-POWER-DIRECT', (fx) => machine(machine(fx, P, 'coal_generator', coal), E, 'compressor'), moved(E, 'energy', burned, T1, END))
  add('next-solar', 'AS-POWER-DIRECT', (fx) => machine(machine(fx, P, 'solar_panel'), E, 'compressor'), moved(E, 'energy', 6000, T1, END))
  add('next-energizer', 'AS-POWER-DIRECT AS-POWER-LIMIT', (fx) => machine(machine(fx, P, 'energizer', { energy: 1_000_000 }), E, 'cryo_freezer'), moved(E, 'energy', 768 * 10, T0, T1, 768 * 10))
  add('next-off', 'AS-POWER-DIRECT', (fx) => machine(machine(fx, P, 'coal_generator', { ...coal, powered: true }), E, 'compressor').place([0, 1, 1], 'minecraft:redstone_block'), at(END, E, 'energy', 0), moved(P, 'energy', burned, T1, END))
  add('next-run', 'AS-POWER', (fx) => machine(machine(fx, P, 'coal_generator', coal), E, 'compressor', { items: { 0: [IRON, 5] } }), at(END, E, 'Items[{Slot:1b}].Count', 2))

  // 圧縮機
  const press = (id: string, rules: string, slots: Slots, more: MachineData, ...checks: AsCheck[]): void => one(id, rules, 'compressor', { energy: 9000, items: slots, ...more }, ...checks)
  press('press-run', 'AS-COMPRESS AS-COMPRESS-TICK', { 0: [IRON, 5] }, {}, at(END, P, 'Items[{Slot:1b}].Count', 2), at(END, P, 'Items[{Slot:1b}].id', PLATE), moved(P, 'energy', uses('compressor')))
  press('press-saved', 'AS-COMPRESS-TICK', { 0: [IRON, 5] }, { cook: [100, 200] }, at(END, P, 'Items[{Slot:1b}].Count', 1))
  press('press-other', 'AS-COMPRESS-FULL', { 0: [IRON, 5], 1: ['minecraft:dirt', 1] }, {}, at(END, P, 'Items[{Slot:0b}].Count', 5), at(END, P, 'energy', 9000))
  press('press-full', 'AS-COMPRESS-FULL', { 0: [IRON, 5], 1: [PLATE, 64] }, {}, at(END, P, 'Items[{Slot:0b}].Count', 5))
  press('press-last', 'AS-COMPRESS-FULL', { 0: [IRON, 5], 1: [PLATE, 63] }, {}, at(END, P, 'Items[{Slot:0b}].Count', 4))
  press('press-none', 'AS-COMPRESS', { 0: ['minecraft:dirt', 5] }, {}, at(END, P, 'Items[{Slot:0b}].Count', 5))
  press('press-no-power', 'AS-POWER', { 0: [IRON, 5] }, { energy: 10 }, at(END, P, 'Items[{Slot:0b}].Count', 5), at(END, P, 'energy', 10))
  add('press-redstone', 'AS-REDSTONE', (fx) => machine(fx, P, 'compressor', { energy: 9000, items: { 0: [IRON, 5] }, powered: true }).place([0, 1, 1], 'minecraft:redstone_block'), at(END, P, 'Items[{Slot:1b}].Count', 2))
  const hopper = (fx: BlueprintFixture, pos: Vec3, facing: string, slots: Slots): BlueprintFixture =>
    fx.place(pos, 'minecraft:hopper', { facing, enabled: 'true' }, nbt.compound({ id: nbt.string('minecraft:hopper'), Items: items(slots) }))
  add('press-hopper', 'AS-PORTS', (fx) => hopper(hopper(machine(fx, P, 'compressor', { energy: 9000 }), [1, 2, 1], 'down', { 0: [IRON, 5] }), [1, 0, 1], 'north', {}), at(END, [1, 0, 1], 'Items[0].id', PLATE), at(END, [1, 0, 1], 'Items[0].Count', 2))

  // 液体を変える機械
  const oil: Fluid = ['ad_astra:oil', BUCKET]
  one('refine-run', 'AS-CONVERT', 'fuel_refinery', { energy: 9000, input: oil }, moved(P, 'inputAmount', -16_200), moved(P, 'outputAmount', 16_200), moved(P, 'energy', uses('fuelRefinery')))
  one('refine-full', 'AS-CONVERT', 'fuel_refinery', { energy: 9000, input: oil, output: ['ad_astra:fuel', 3 * BUCKET] }, moved(P, 'inputAmount', 0))
  one('refine-other', 'AS-CONVERT', 'fuel_refinery', { energy: 9000, input: oil, output: [WATER, BUCKET] }, moved(P, 'inputAmount', 0))
  one('refine-none', 'AS-CONVERT', 'fuel_refinery', { energy: 9000, input: [WATER, BUCKET] }, moved(P, 'inputAmount', 0), at(END, P, 'energy', 9000))
  one('load-water', 'AS-CONVERT', 'oxygen_loader', { energy: 9000, input: [WATER, BUCKET] }, moved(P, 'inputAmount', -16_000), moved(P, 'outputAmount', 800), moved(P, 'energy', uses('oxygenLoader')))
  one('load-oxygen', 'AS-CONVERT', 'oxygen_loader', { energy: 9000, input: [OXYGEN, BUCKET] }, moved(P, 'inputAmount', -16_200), moved(P, 'outputAmount', 16_200))

  // 水ポンプ。下の水は石で囲む
  const pump = (fx: BlueprintFixture, d: MachineData = { energy: 9000 }, water = true): BlueprintFixture => {
    for (const p of [[1, 0, 1], [0, 1, 1], [2, 1, 1], [1, 1, 0], [1, 1, 2]] as const) fx.place(p, STONE)
    if (water) fx.place([1, 1, 1], WATER, { level: '0' })
    else fx.place([1, 1, 1], STONE)
    return machine(fx, [1, 2, 1], 'water_pump', d)
  }
  const PUMP: Vec3 = [1, 2, 1]
  add('pump-run', 'AS-PUMP', (fx) => pump(fx), moved(PUMP, 'inputAmount', 16_200), moved(PUMP, 'energy', uses('waterPump')))
  add('pump-last', 'AS-PUMP-SOURCE', (fx) => pump(fx), at(END, PUMP, 'inputAmount', BUCKET))
  add('pump-dry', 'AS-PUMP-SOURCE', (fx) => pump(fx, { energy: 9000 }, false), at(END, PUMP, 'inputAmount', 0), at(END, PUMP, 'energy', 9000))
  add('pump-redstone', 'AS-REDSTONE', (fx) => pump(fx, { energy: 9000, powered: true }).place([0, 2, 1], 'minecraft:redstone_block'), at(END, PUMP, 'inputAmount', 0))
  add('pump-up', 'AS-PUMP-SEND', (fx) => machine(pump(fx), [1, 3, 1], 'oxygen_loader'), moved([1, 3, 1], 'inputAmount', 16_200))
  for (const [facing, v] of [['north', [1, 2, 0]], ['east', [2, 2, 1]]] as const) {
    add(`pump-front-${facing}`, 'AS-PUMP-SEND', (fx) => machine(pump(fx, { energy: 9000, facing }), v, 'oxygen_loader'), moved(v, 'inputAmount', 16_200))
  }
  add('pump-back', 'AS-PUMP-SEND', (fx) => machine(pump(fx, { energy: 9000, facing: 'north' }), [1, 2, 2], 'oxygen_loader'), at(END, [1, 2, 2], 'inputAmount', 0))

  // 冷凍機。25 tick と、始める・終える 2 tick
  for (const [ice, each] of [['ice', 81], ['packed_ice', 162], ['blue_ice', 405]] as const) {
    one(`freeze-${ice}`, 'AS-CRYO', 'cryo_freezer', { energy: 30_000, items: { 0: [`minecraft:${ice}`, 5] } }, at(T2, P, 'inputAmount', each * 3), at(END, P, 'inputAmount', each * 5))
  }
  one('freeze-full', 'AS-CRYO', 'cryo_freezer', { energy: 30_000, items: { 0: ['minecraft:ice', 5] }, input: ['ad_astra:cryo_fuel', get('cryoFreezer.tankBuckets') * BUCKET] }, at(END, P, 'Items[0].Count', 5))
  one('freeze-other', 'AS-CRYO', 'cryo_freezer', { energy: 30_000, items: { 0: ['minecraft:ice', 5] }, input: [WATER, BUCKET] }, at(END, P, 'inputAmount', BUCKET), at(END, P, 'Items', '[]'))

  // 酸素供給機。1 tick に、酸素 floor(n × 0.8 ÷ 40)、電気 floor(n × 3 ÷ 75)
  const air: MachineData = { energy: 20_000, output: [OXYGEN, BUCKET] }
  const breathe = (id: string, rules: string, cells: number, put: (fx: BlueprintFixture) => unknown, pos: Vec3 = P): void =>
    add(id, rules, put, moved(pos, 'energy', cells ? -40 * airUse(get, cells).energy : 0, T2, T3), moved(pos, 'outputAmount', cells ? -40 * airUse(get, cells).oxygen : 0, T2, T3))
  breathe('air-small', 'AS-OXYGEN-USE AS-OXYGEN-FILL', 7, (fx) => room(fx, [2, 2, 2], air))
  breathe('air-room', 'AS-OXYGEN-USE AS-OXYGEN-FILL', 124, (fx) => room(fx, [5, 5, 5], air))
  breathe('air-wide', 'AS-OXYGEN-USE AS-OXYGEN-FILL', 399, (fx) => room(fx, [10, 5, 8], air))
  breathe('air-leak', 'AS-OXYGEN-FILL', get('oxygenDistributor.maxBlockChecks'), (fx) => machine(fx, P, 'oxygen_distributor', air))
  // 仕切りの手前は 5×5×2 マス（供給機を除いて 49）、仕切りの 25 マスには入り、奥の 50 マスに広がるかが変わる
  const split = (id: string, cells: number, block: string, props: Readonly<Record<string, string>> = {}): void =>
    breathe(id, 'AS-OXYGEN-BLOCKS', cells, (fx) => {
      room(fx, [5, 5, 5], air)
      for (let x = 1; x <= 5; x++) for (let y = 1; y <= 5; y++) fx.place([x, y, 3], block, props)
    })
  split('wall-stone', 49, STONE)
  split('wall-slab', 74, 'minecraft:stone_slab', { type: 'bottom', waterlogged: 'false' })
  split('wall-stairs', 74, 'minecraft:stone_stairs', STAIRS)
  split('wall-trapdoor-open', 124, 'minecraft:oak_trapdoor', { facing: 'north', half: 'bottom', open: 'true', powered: 'false', waterlogged: 'false' })
  split('wall-trapdoor', 74, 'minecraft:oak_trapdoor', { facing: 'north', half: 'bottom', open: 'false', powered: 'false', waterlogged: 'false' })
  split('wall-pane', 74, 'minecraft:glass_pane', { north: 'false', south: 'false', east: 'true', west: 'true', waterlogged: 'false' })
  split('wall-bars', 124, 'minecraft:iron_bars', { north: 'false', south: 'false', east: 'true', west: 'true', waterlogged: 'false' })
  split('wall-ice', 74, 'minecraft:ice')
  split('wall-packed-ice', 49, 'minecraft:packed_ice')
  split('wall-vent', 49, `${AS}vent`)
  split('wall-glass', 49, 'minecraft:glass')
  breathe('air-covered', 'AS-OXYGEN-FILL', 0, (fx) => machine(fx, P, 'oxygen_distributor', air).place([1, 2, 1], STONE))
  breathe('air-redstone', 'AS-REDSTONE', 0, (fx) => room(fx, [5, 5, 5], { ...air, powered: true }).place([0, 1, 1], 'minecraft:redstone_block'))
  breathe('air-empty', 'AS-OXYGEN', 0, (fx) => room(fx, [5, 5, 5], { energy: 20_000 }))
  add('air-water', 'AS-OXYGEN AS-CONVERT', (fx) => room(fx, [5, 5, 5], { energy: 20_000, input: [WATER, 3 * BUCKET] }), moved(P, 'inputAmount', -80_800), moved(P, 'outputAmount', 4040 - 20 * airUse(get, 124).oxygen), moved(P, 'energy', -20 * (get('oxygenDistributor.fluidConversionEnergyPerTick') + airUse(get, 124).energy)), moved(P, 'energy', -40 * airUse(get, 124).energy, T2, T3))

  // 電線。充電機は出し入れの両方ができるので、口の数に入る
  const cable = (id: string, rules: string, put: (fx: BlueprintFixture) => unknown, ...checks: AsCheck[]): void =>
    add(id, rules, (fx) => put(machine(fx, P, 'energizer', { energy: 1_000_000 })), ...checks)
  const OPEN = { west: 'true', east: 'true' } as const
  cable('cable-one', 'AS-PIPE-SCAN AS-CABLE-RATE', (fx) => machine(pipe(fx, E, 'steel_cable', OPEN), FAR, 'cryo_freezer'), moved(FAR, 'energy', 128 * 16))
  cable('cable-desh', 'AS-CABLE-RATE', (fx) => machine(pipe(fx, E, 'desh_cable', OPEN), FAR, 'cryo_freezer'), moved(FAR, 'energy', 512 * 16))
  cable('cable-limit', 'AS-POWER-LIMIT', (fx) => machine(pipe(fx, E, 'desh_cable', OPEN), FAR, 'compressor'), at(T2, FAR, 'energy', 9000))
  cable('cable-long', 'AS-PIPE-SCAN', (fx) => machine(pipe(pipe(pipe(fx, E, 'steel_cable', OPEN), FAR, 'steel_cable', OPEN), [4, 1, 1], 'steel_cable', OPEN), [5, 1, 1], 'cryo_freezer'), moved([5, 1, 1], 'energy', 128 * 16))
  cable('cable-two', 'AS-PIPE-RATE', (fx) => machine(machine(pipe(fx, E, 'steel_cable', { ...OPEN, up: 'true' }), FAR, 'cryo_freezer'), [2, 2, 1], 'cryo_freezer'), moved(FAR, 'energy', 85 * 16), moved([2, 2, 1], 'energy', 85 * 16))
  closed('cable-closed-far', 'AS-CABLE-SIDE', (fx) => machine(pipe(machine(fx, P, 'energizer', { energy: 1_000_000 }), E, 'steel_cable', { west: 'true' }), FAR, 'cryo_freezer'), E, moved(FAR, 'energy', 0))
  // 充電機は、たまった電気の段が変わるたびに隣を更新して口を開く。状態の変わらない発電機で比べる
  closed('cable-closed-near', 'AS-CABLE-SIDE', (fx) => machine(pipe(machine(fx, P, 'coal_generator', { energy: 9000 }), E, 'steel_cable', { east: 'true' }), FAR, 'cryo_freezer'), E, moved(FAR, 'energy', 0))
  closed('cable-closed-counts', 'AS-PIPE-RATE AS-CABLE-SIDE', (fx) => machine(machine(pipe(machine(fx, P, 'energizer', { energy: 1_000_000 }), E, 'steel_cable', OPEN), FAR, 'cryo_freezer'), [2, 2, 1], 'cryo_freezer'), E, moved(FAR, 'energy', 85 * 16), moved([2, 2, 1], 'energy', 0))
  cable('cable-middle', 'AS-PIPE-SCAN', (fx) => machine(pipe(pipe(fx, E, 'steel_cable', { west: 'true' }), FAR, 'steel_cable', { east: 'true' }), [4, 1, 1], 'cryo_freezer'), moved([4, 1, 1], 'energy', 128 * 16))
  add('cable-coal', 'AS-CABLE-RATE AS-POWER', (fx) => machine(pipe(machine(fx, P, 'coal_generator', coal), E, 'steel_cable', OPEN), FAR, 'cryo_freezer'), moved(FAR, 'energy', burned, T1, END, 50))

  add('cable-reopen', 'AS-PIPE-REOPEN', (fx) => machine(pipe(machine(fx, P, 'energizer', { energy: 1_000_000 }), E, 'steel_cable', {}), FAR, 'cryo_freezer'), moved(FAR, 'energy', 128 * 16))

  // 液体のパイプ
  const flow = (id: string, rules: string, name: string, west: string, east: string, change: number): void =>
    add(id, rules, (fx) => machine(pipe(machine(fx, P, 'oxygen_loader', { input: [WATER, 2 * BUCKET] }), E, name, { west, east }), FAR, 'oxygen_loader', { input: [WATER, BUCKET / 2] }), moved(FAR, 'inputAmount', change))
  add('pipe-out', 'AS-PIPE-STATE AS-PIPE-RATE', (fx) => machine(pipe(machine(fx, P, 'oxygen_loader', { input: [WATER, 3 * BUCKET] }), E, 'desh_fluid_pipe', { west: 'extract', east: 'normal' }), FAR, 'oxygen_loader'), moved(FAR, 'inputAmount', 4050 * 16))
  add('pipe-in', 'AS-PIPE-STATE', (fx) => machine(pipe(machine(fx, P, 'oxygen_loader', { input: [WATER, 3 * BUCKET] }), E, 'desh_fluid_pipe', { west: 'normal', east: 'insert' }), FAR, 'oxygen_loader'), moved(FAR, 'inputAmount', 4050 * 16))
  add('pipe-ostrum', 'AS-PIPE-RATE', (fx) => machine(pipe(machine(fx, P, 'oxygen_loader', { input: [WATER, 3 * BUCKET] }), E, 'ostrum_fluid_pipe', { west: 'extract', east: 'insert' }), FAR, 'oxygen_loader'), at(T2, FAR, 'inputAmount', 3 * BUCKET))
  add('pipe-back', 'AS-PIPE-STATE', (fx) => machine(pipe(machine(fx, P, 'oxygen_loader'), E, 'desh_fluid_pipe', { west: 'insert', east: 'extract' }), FAR, 'oxygen_loader', { input: [WATER, 3 * BUCKET] }), moved(P, 'inputAmount', 4050 * 16))
  add('pipe-cable', 'AS-PIPE-SCAN', (fx) => {
    machine(pipe(machine(fx, P, 'oxygen_loader', { input: [WATER, 3 * BUCKET] }), E, 'desh_fluid_pipe', { west: 'extract', east: 'normal' }), FAR, 'oxygen_loader')
    machine(pipe(fx, [2, 2, 1], 'steel_cable', {}), [2, 3, 1], 'oxygen_loader')
  }, moved(FAR, 'inputAmount', 2700 * 16), at(END, [2, 3, 1], 'inputAmount', 0))
  flow('pipe-normal', 'AS-PIPE-STATE', 'desh_fluid_pipe', 'normal', 'normal', 0)
  flow('pipe-reopen', 'AS-PIPE-REOPEN', 'desh_fluid_pipe', 'extract', 'none', 4050 * 16)
  closed('pipe-none', 'AS-PIPE-STATE', (fx) => machine(pipe(machine(fx, P, 'oxygen_loader', { input: [WATER, 3 * BUCKET] }), E, 'desh_fluid_pipe', { west: 'extract' }), FAR, 'oxygen_loader'), E, moved(FAR, 'inputAmount', 0))
  flow('pipe-same', 'AS-PIPE-STATE', 'desh_fluid_pipe', 'extract', 'extract', 0)
  add('pipe-output', 'AS-CONVERT-OUT', (fx) => machine(pipe(machine(fx, P, 'oxygen_loader', { output: [OXYGEN, BUCKET] }), E, 'desh_fluid_pipe', { west: 'extract', east: 'normal' }), FAR, 'oxygen_loader'), at(END, FAR, 'inputAmount', 0), at(END, P, 'outputAmount', BUCKET))

  // 電線とパイプの、口の開き方の全部。開いた口の 2 つに、送る側と受ける側をつなぐ。ほかの口の先は空き
  const step = (d: Direction): Vec3 => addVec3(E, directionVector(d))
  const source = (fx: BlueprintFixture, pos: Vec3): BlueprintFixture => machine(fx, pos, 'energizer', { energy: 1_000_000 })
  for (const name of ['steel_cable', 'desh_cable'] as const) {
    for (let bits = 0; bits < 64; bits++) {
      const on = DIRECTIONS.filter((_, i) => (bits >> i) & 1)
      const off = DIRECTIONS.filter((d) => !on.includes(d))
      const open = Object.fromEntries(on.map((d) => [d, 'true']))
      if (on.length > 1) add(`${name}-${bits}`, 'AS-CABLE-SIDE AS-PIPE-SCAN', (fx) => machine(pipe(source(fx, step(on[0]!)), E, name, open), step(on[1]!), 'cryo_freezer'), moved(step(on[1]!), 'energy', (name === 'steel_cable' ? 128 : 512) * 16))
      else closed(`${name}-${bits}`, 'AS-CABLE-SIDE', (fx) => machine(pipe(machine(fx, step(on[0] ?? off[1]!), 'coal_generator', { energy: 9000 }), E, name, open), step(off[0]!), 'cryo_freezer'), E, moved(step(off[0]!), 'energy', 0))
    }
  }
  const MODES = ['extract', 'insert', 'none', 'normal'] as const
  for (const name of ['desh_fluid_pipe', 'ostrum_fluid_pipe'] as const) {
    // 全部が同じ口の管から、1 つずつ変える
    for (const base of ['extract', 'normal'] as const)
      for (const side of DIRECTIONS)
        for (const mode of MODES) {
          // 全部が同じ管は、1 回だけ
          if (mode === base && side !== 'down') continue
          const open = Object.fromEntries(DIRECTIONS.map((d) => [d, d === side ? mode : base]))
          const other = DIRECTIONS.find((d) => d !== side)!
          // 片方だけが違う設定なら流れる（AS-PIPE-STATE）
          const [from, to] = mode === 'extract' ? [side, other] : [other, side]
          const flows = mode !== base && mode !== 'none'
          const put = (fx: BlueprintFixture): unknown => machine(pipe(machine(fx, step(from), 'oxygen_loader', { input: [WATER, 3 * BUCKET] }), E, name, open), step(to), 'oxygen_loader')
          const check = flows ? (name === 'desh_fluid_pipe' ? moved(step(to), 'inputAmount', 4050 * 16) : at(T2, step(to), 'inputAmount', 3 * BUCKET)) : moved(step(to), 'inputAmount', 0)
          closed(`${name}-${base}-${side}-${mode}`, 'AS-PIPE-STATE', put, E, check)
        }
  }
  return rigs
}
