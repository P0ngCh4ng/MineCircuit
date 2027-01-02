// GregTech の試験台（docs/gregtech.md「ゲームと比べる」）。
import { gtBlockOf, MACHINES, PIPES, GENERATORS, STEAM_MACHINES, TIERS, voltageOf, type MachineSpec } from '../../../src/calc/gregtech/gtBlocks'
import { fluidNature, HEAT } from '../../../src/calc/gregtech/gtFluids'
import { fluidOfTag, itemsOfTag, stackSize } from '../../../src/calc/gregtech/gtItems'
import type { ItemPipeSpec } from '../../../src/calc/gregtech/gtItemPipes'
import { DIRECTIONS, type Direction } from '../../../src/domain/direction'
import { nbt } from '../../../src/domain/nbt'
import { ResourceLocation } from '../../../src/domain/resourceLocation'
import type { Vec3 } from '../../../src/domain/vec3'
import { readRecipe, type RecipeBook } from '../../../src/io/modpack/recipes'
import type { BlueprintFixture } from '../blueprintFixture'
import { battery, GtBuild, GT_CATALOG, type GtFluid, type GtItem, type GtOptions, type Slots } from './gtBuild'

export interface GtRig {
  readonly id: string
  readonly rules: readonly string[]
  readonly fixture: BlueprintFixture
  /** 始めの一瞬だけを比べる（電線の温度など） */
  readonly early?: true
  /** ブロックがなくなる（燃える・爆発する）ので、周りを空ける */
  readonly breaks?: true
  /** 確率でできる物の数の、全部の機械の合計だけを比べる。最後に比べる tick */
  readonly average?: number
}

const T = TIERS.map((t) => t.toLowerCase())
const LV = 32

// ---- 試験用のレシピ。ほかのレシピにない物を材料にする。材料が減らず、1 回で水が 1 mB できる ----
const counter = (name: string, item: string, eu: unknown, duration: number): { id: string; json: object } => ({
  id: `rigs:${name}`,
  json: {
    type: 'gtceu:extractor',
    duration,
    tickInputs: { eu: [{ content: eu }] },
    inputs: { item: [{ content: { type: 'gtceu:sized', count: 1, ingredient: { item } }, chance: 0 }] },
    outputs: { fluid: [{ content: { amount: 1, value: [{ fluid: 'minecraft:water' }] } }] },
  },
})
const sized = (item: string, count = 1): object => ({ content: { type: 'gtceu:sized', count, ingredient: { item } } })
export const COUNTERS = {
  lv: 'minecraft:oak_button',
  ulv: 'minecraft:spruce_button',
  mv: 'minecraft:jungle_button',
  two: 'minecraft:acacia_button',
  long: 'minecraft:dark_oak_button',
  quick: 'minecraft:crimson_button',
  full: 'minecraft:birch_button',
} as const

/** 重なる数の少ない物と、始めに入れておく数 */
const STACKING = [
  { machine: 'forge_hammer', item: 'gtceu:iron_gear', count: 14 },
  { machine: 'compressor', item: 'gtceu:dense_steel_plate', count: 5 },
  { machine: 'bender', item: 'gtceu:double_iron_plate', count: 30 },
  { machine: 'polarizer', item: 'minecraft:acacia_boat', count: 0 },
  { machine: 'forming_press', item: 'minecraft:ender_pearl', count: 14 },
] as const

/** 確率でできる物のレシピ */
const CHANCES = [
  { name: 'ulv', button: 'warped_button', eu: 8, duration: 1 },
  { name: 'lv', button: 'mangrove_button', eu: 30, duration: 1 },
  { name: 'ulv_long', button: 'cherry_button', eu: 8, duration: 10 },
  { name: 'lv_long', button: 'bamboo_button', eu: 30, duration: 10 },
] as const

export const TEST_RECIPES: readonly { readonly id: string; readonly json: object }[] = [
  counter('lv', COUNTERS.lv, 30, 40),
  counter('ulv', COUNTERS.ulv, 4, 100),
  counter('mv', COUNTERS.mv, 120, 100),
  counter('two', COUNTERS.two, { voltage: 30, amperage: 2 }, 40),
  counter('long', COUNTERS.long, 30, 400),
  counter('quick', COUNTERS.quick, 8, 5),
  counter('full', COUNTERS.full, 32, 40),
  { id: 'rigs:lathe', json: { type: 'gtceu:lathe', duration: 50, tickInputs: { eu: [{ content: 16 }] }, inputs: { item: [sized('minecraft:warped_button', 2)] }, outputs: { item: [sized('minecraft:stone_button'), sized('minecraft:lever', 2)] } } },
  {
    id: 'rigs:mixer',
    json: {
      type: 'gtceu:mixer',
      duration: 50,
      tickInputs: { eu: [{ content: 16 }] },
      inputs: { item: [{ content: { type: 'gtceu:circuit', configuration: 7 }, chance: 0 }, sized('minecraft:warped_button', 3)], fluid: [{ content: { amount: 100, value: [{ fluid: 'minecraft:water' }] } }] },
      outputs: { item: [sized('minecraft:stone_button')] },
    },
  },
  {
    id: 'rigs:macerator',
    json: {
      type: 'gtceu:macerator',
      duration: 50,
      tickInputs: { eu: [{ content: 2 }] },
      inputs: { item: [sized('minecraft:warped_button')] },
      outputs: { item: ['stone_button', 'lever', 'tripwire_hook', 'bell'].map((n) => sized(`minecraft:${n}`)) },
    },
  },
  // 蒸気の機械で動かす。材料は減らず、1 回でレバーが 1 個できる
  ...([['lv', 30, 40], ['ulv', 4, 100], ['two', { voltage: 30, amperage: 2 }, 40], ['full', 32, 40], ['quick', 7, 13], ['long', 2, 900]] as const).map(([name, eu, duration]) => ({
    id: `rigs:steam_${name}`,
    json: {
      type: 'gtceu:forge_hammer',
      duration,
      tickInputs: { eu: [{ content: eu }] },
      inputs: { item: [{ ...sized(COUNTERS[name]), chance: 0 }] },
      outputs: { item: [sized('minecraft:lever')] },
    },
  })),
  // 重なる数の少ない物ができるレシピ（GT-STACK）
  ...STACKING.map(({ machine, item }) => ({
    id: `rigs:${machine}`,
    json: { type: `gtceu:${machine}`, duration: 20, tickInputs: { eu: [{ content: 16 }] }, inputs: { item: [sized('minecraft:warped_button')] }, outputs: { item: [sized(item)] } },
  })),
  // 確率でできる物。速くしても確率は変わらない（GT-CHANCE）
  ...CHANCES.map(({ name, button, eu, duration }) => ({
    id: `rigs:chance_${name}`,
    json: {
      type: 'gtceu:sifter',
      duration,
      tickInputs: { eu: [{ content: eu }] },
      inputs: { item: [{ ...sized(`minecraft:${button}`), chance: 0 }] },
      outputs: { item: [['stone_button', 2000, 1000], ['lever', 5000, 0], ['tripwire_hook', 9000, 2000], ['string', 9000, -2000]].map(([n, chance, tierChanceBoost]) => ({ ...sized(`minecraft:${n}`), chance, tierChanceBoost })) },
    },
  })),
]

export const TEST_BOOK: RecipeBook = {
  recipes: [
    ...TEST_RECIPES.map(({ id, json }) => readRecipe(id, json)!),
    // ゲームが持つ、ボイラーの燃料
    readRecipe('gtceu:steam_boiler/minecraft_coal', { type: 'gtceu:steam_boiler', duration: 1600, inputs: { item: [sized('minecraft:coal')] } })!,
    readRecipe('gtceu:steam_boiler/minecraft_lava', { type: 'gtceu:steam_boiler', duration: 900, inputs: { fluid: [{ content: { amount: 100, value: [{ tag: 'forge:lava' }] } }] } })!,
    readRecipe('minecraft:smooth_stone', { type: 'minecraft:smelting', ingredient: { item: 'minecraft:stone' }, result: 'minecraft:smooth_stone', cookingtime: 200 })!,
  ],
  scriptsChangeRecipes: false,
  itemTags: {},
}

const slotsOf = (name: string): Slots => MACHINES[name]?.slots ?? [0, 0, 1, 1]
/** 段 → 同じ段の電池 */
export const CELLS = ['tantalum_capacitor', 'lv_lithium_battery', 'mv_lithium_battery', 'hv_lithium_battery', 'ev_vanadium_battery', 'iv_vanadium_battery', 'luv_vanadium_battery', 'zpm_naquadria_battery', 'uv_naquadria_battery', 'max_battery'] as const
const HUGE = 2 ** 50
/** 中身が半分の、いくらでも入る電池 */
const cells = (tier: number, count: number, charge = HUGE / 2): GtItem[] => Array.from({ length: count }, () => battery(CELLS[tier]!, charge, HUGE))

const rig = (id: string, rules: readonly string[], f: (b: GtBuild) => void, more: Partial<GtRig> = {}): GtRig => {
  const b = new GtBuild()
  f(b)
  return { id, rules, fixture: b.done(), ...more }
}
/** 電気をいくらでも受ける箱。前面は下 */
const sink = (b: GtBuild, pos: Vec3, tier = 1, size = 16): GtBuild => b.box(pos, `${T[tier]}_battery_buffer_${size}x`, size, cells(tier, size), { facing: 'down' })
const extractor = (b: GtBuild, pos: Vec3, tier: number, item: string, o: GtOptions = {}): GtBuild => b.machine(pos, `${T[tier]}_extractor`, slotsOf('extractor'), { items: [[item]], ...o })
const firstSide = (pos: Vec3, side: Direction): Vec3 => pos.map((v, i) => v + { down: [0, -1, 0], up: [0, 1, 0], north: [0, 0, -1], south: [0, 0, 1], west: [-1, 0, 0], east: [1, 0, 0] }[side][i]!) as unknown as Vec3

/** 電線（GT-CABLE-…） */
export function cableRigs(): GtRig[] {
  const rigs: GtRig[] = []
  const add = (...args: Parameters<typeof rig>): void => void rigs.push(rig(...args))
  for (const n of [1, 2, 5, 30, 31, 32, 33]) add(`loss-${n}`, ['GT-CABLE-LOSS', 'GT-BUFFER-IN'], (b) => sink(b.creative([0, 0, 0], LV, 1).line([1, 0, 0], 0, n), [n + 1, 0, 0]))
  add('loss-zero', ['GT-CABLE-LOSS'], (b) => sink(b.creative([0, 0, 0], LV, 1).line([1, 0, 0], 0, 4, 'manganese_phosphide_single_wire'), [5, 0, 0]))
  add('loss-low', ['GT-CABLE-LOSS'], (b) => sink(b.creative([0, 0, 0], 20, 1).line([1, 0, 0], 0, 4), [5, 0, 0]))
  // 近い順。同じ遠さなら、先に見つかる面
  add('route-near', ['GT-CABLE-ROUTE'], (b) => {
    b.creative([0, 0, 2], LV, 1).line([1, 0, 2], 0, 5)
    sink(sink(b, [3, 0, 1]), [6, 0, 2])
  })
  add('route-overflow', ['GT-CABLE-ROUTE'], (b) => {
    b.creative([0, 0, 2], LV, 5).line([1, 0, 2], 0, 5, 'tin_hex_cable')
    sink(sink(b, [3, 0, 1], 1, 4), [6, 0, 2])
  })
  add('route-overflow-many', ['GT-CABLE-ROUTE', 'GT-BUFFER-IN'], (b) => {
    b.creative([0, 0, 2], LV, 14).line([1, 0, 2], 0, 5, 'tin_hex_cable')
    sink(sink(b, [3, 0, 1], 1, 4), [6, 0, 2])
  })
  for (const gap of DIRECTIONS) {
    add(`route-tie-${gap}`, ['GT-CABLE-ROUTE'], (b) => {
      const at: Vec3 = [2, 1, 2]
      b.cable(at)
      const source = firstSide(at, gap)
      b.creative(source, LV, 1)
      for (const d of DIRECTIONS) if (d !== gap) b.box(firstSide(at, d), 'lv_battery_buffer_4x', 4, cells(1, 4), { facing: d })
    })
  }
  add('route-branch', ['GT-CABLE-ROUTE'], (b) => {
    b.creative([0, 0, 3], LV, 3).line([1, 0, 3], 0, 3, 'tin_quadruple_cable').line([3, 0, 1], 2, 2, 'tin_quadruple_cable').line([3, 0, 4], 2, 3, 'tin_quadruple_cable')
    sink(sink(b, [3, 0, 0], 1, 4), [3, 0, 7], 1, 4)
  })
  add('route-loop', ['GT-CABLE-ROUTE', 'GT-CABLE-LOSS'], (b) => {
    b.creative([0, 0, 0], LV, 2).line([1, 0, 0], 0, 5, 'tin_double_cable').line([1, 0, 1], 2, 2, 'tin_double_cable').line([2, 0, 2], 0, 4, 'tin_double_cable').cable([5, 0, 1], 'tin_double_cable')
    sink(b, [6, 0, 2])
  })
  add('side-closed', ['GT-CABLE-CONNECT'], (b) => sink(b.creative([0, 0, 0], LV, 1).cable([1, 0, 0], undefined, ['east']), [2, 0, 0]))
  add('side-half', ['GT-CABLE-CONNECT'], (b) => sink(b.creative([0, 0, 0], LV, 1).cable([1, 0, 0]).cable([2, 0, 0], undefined, ['east']), [3, 0, 0]))
  add('side-end', ['GT-CABLE-CONNECT'], (b) => sink(b.creative([0, 0, 0], LV, 1).cable([1, 0, 0]).cable([2, 0, 0], undefined, ['west']), [3, 0, 0]))
  add('side-mixed', ['GT-CABLE-CONNECT', 'GT-CABLE-LOSS'], (b) => sink(b.creative([0, 0, 0], LV, 1).cable([1, 0, 0], 'copper_single_wire').cable([2, 0, 0], 'gold_double_cable').cable([3, 0, 0], 'iron_hex_wire'), [4, 0, 0]))
  // 出どころが 2 つ。同じ電線に、合計の電流が流れる
  add('two-sources', ['GT-CABLE-ROUTE', 'GT-CABLE-LOSS'], (b) => sink(b.creative([0, 0, 1], LV, 2).creative([1, 0, 0], LV, 1).line([1, 0, 1], 0, 3, 'tin_quadruple_cable'), [4, 0, 1]))
  return rigs
}

/** 電線の熱（GT-CABLE-HEAT） */
export function heatRigs(): GtRig[] {
  const rigs: GtRig[] = []
  const add = (id: string, f: (b: GtBuild) => void): void => void rigs.push(rig(id, ['GT-CABLE-HEAT', 'GT-CABLE-LOSS'], f, { early: true, breaks: true }))
  for (const amps of [1, 2, 3, 4, 6]) add(`heat-amps-${amps}`, (b) => sink(b.creative([1, 1, 1], LV, amps).line([2, 1, 1], 0, 2, 'tin_single_wire'), [4, 1, 1]))
  for (const amps of [2, 3, 5]) add(`heat-double-${amps}`, (b) => sink(b.creative([1, 1, 1], LV, amps).line([2, 1, 1], 0, 2, 'tin_double_wire'), [4, 1, 1]))
  add('heat-covered', (b) => sink(b.creative([1, 1, 1], LV, 2).line([2, 1, 1], 0, 2), [4, 1, 1]))
  for (const tier of [2, 3, 4]) add(`heat-volts-${T[tier]}`, (b) => sink(b.creative([1, 1, 1], voltageOf(tier), 1).line([2, 1, 1], 0, 3, 'tin_single_wire'), [5, 1, 1], 1))
  add('heat-volts-part', (b) => sink(b.creative([1, 1, 1], 128, 1).cable([2, 1, 1], 'copper_single_wire').cable([3, 1, 1], 'tin_single_wire').cable([4, 1, 1], 'copper_single_wire'), [5, 1, 1], 2))
  for (const t of [400, 1000, 1400, 2900]) add(`heat-cools-${t}`, (b) => b.creative([1, 1, 1], LV, 1).cable([2, 1, 1], 'tin_single_wire', null, t))
  // 熱くなってから、電池がいっぱいになって冷える
  for (const amps of [2, 3, 5]) add(`heat-cools-${amps}a`, (b) => b.creative([1, 1, 1], LV, amps).cable([2, 1, 1], 'tin_single_wire').box([3, 1, 1], 'lv_battery_buffer_4x', 4, [0, 1, 2].map(() => battery('lv_sodium_battery', 80_000 - 500))))
  add('heat-two-sources', (b) => sink(b.creative([1, 1, 2], LV, 1).creative([2, 1, 1], LV, 1).line([2, 1, 2], 0, 2, 'tin_single_wire'), [4, 1, 2]))
  return rigs
}

/** 全部の種類の電線（GT-WIRE-VALUES） */
export function wireRigs(): GtRig[] {
  return Object.keys(GT_CATALOG)
    .filter((id) => /_(single|double|quadruple|octal|hex)_(wire|cable)$/.test(id))
    .flatMap((id) => {
      const path = id.slice('gtceu:'.length)
      const tier = wireTier(path)
      const volts = voltageOf(tier)
      return [
        rig(`wire-${path}`, ['GT-WIRE-VALUES', 'GT-CABLE-LOSS'], (b) => sink(b.creative([0, 0, 0], volts, 1).line([1, 0, 0], 0, 3, path), [4, 0, 0], Math.min(tier, 9))),
      ]
    })
}
function wireTier(path: string): number {
  const b = gtCable(path)
  return TIERS.findIndex((_, t) => voltageOf(t) === b)
}
function gtCable(path: string): number {
  const b = gtBlockOf(ResourceLocation.parse(`gtceu:${path}`))
  if (b?.kind !== 'cable') throw new Error(`電線でない: ${path}`)
  return b.voltage
}
/** 太さと素材ごとの、流せる電流の上限。上限と、上限より 1 A 多いとき */
export function ampRigs(): GtRig[] {
  return Object.keys(GT_CATALOG).flatMap((id) => {
    const m = /^gtceu:(.+_(?:single|double|quadruple|octal|hex)_wire)$/.exec(id)
    const block = m && gtBlockOf(ResourceLocation.parse(id))
    if (!m || block?.kind !== 'cable' || block.amps > 64) return []
    const tier = wireTier(m[1]!)
    return [block.amps, block.amps + 1].map((amps) =>
      rig(
        `amps-${m[1]}-${amps}`,
        ['GT-WIRE-VALUES', 'GT-CABLE-HEAT'],
        (b) => {
          b.creative([1, 1, 2], block.voltage, amps).cable([2, 1, 2], m[1])
          sink(sink(sink(b, [3, 1, 2], Math.min(tier, 9)), [2, 1, 1], Math.min(tier, 9)), [2, 1, 3], Math.min(tier, 9))
        },
        { early: true, breaks: true },
      ),
    )
  })
}

/** 電池箱・充電器・変圧器・ダイオード・外枠・クリエイティブの電源 */
export function boxRigs(): GtRig[] {
  const rigs: GtRig[] = []
  const add = (...args: Parameters<typeof rig>): void => void rigs.push(rig(...args))
  for (const size of [4, 8, 16]) {
    add(`box-in-${size}`, ['GT-BUFFER-IN'], (b) => b.creative([0, 0, 0], LV, 40).box([1, 0, 0], `lv_battery_buffer_${size}x`, size, cells(1, size)))
    add(`box-few-${size}`, ['GT-BUFFER-IN'], (b) => b.creative([0, 0, 0], LV, 40).box([1, 0, 0], `lv_battery_buffer_${size}x`, size, cells(1, 3)))
    add(`box-out-${size}`, ['GT-BUFFER-OUT', 'GT-CREATIVE'], (b) => b.box([0, 0, 0], `lv_battery_buffer_${size}x`, size, cells(1, size), { facing: 'east' }).creative([1, 0, 0], LV, 99, false))
  }
  for (const d of DIRECTIONS) {
    const at: Vec3 = [1, 1, 1]
    add(`box-face-${d}`, ['GT-BUFFER-IN', 'GT-BUFFER-OUT'], (b) => b.box(at, 'lv_battery_buffer_4x', 4, cells(1, 4), { facing: 'up' }).creative(firstSide(at, d), LV, 1))
    add(`box-front-${d}`, ['GT-BUFFER-OUT'], (b) => b.box(at, 'lv_battery_buffer_4x', 4, cells(1, 4), { facing: d }).creative(firstSide(at, d), LV, 2, false))
    add(`charger-face-${d}`, ['GT-CHARGER'], (b) => b.box(at, 'lv_charger_4x', 4, cells(1, 4), { facing: 'up' === d ? 'up' : 'north' }).creative(firstSide(at, d), LV, 1))
  }
  const pair = (b: GtBuild, items: readonly GtItem[], amps: number, id = 'lv_battery_buffer_4x', o: GtOptions = {}): GtBuild => b.creative([0, 0, 0], LV, amps).box([1, 0, 0], id, 4, items, { facing: 'east', ...o })
  const taker = (b: GtBuild, amps: number, voltage = LV): GtBuild => b.creative([2, 0, 0], voltage, amps, false)
  add('box-through', ['GT-BUFFER-IN', 'GT-BUFFER-OUT'], (b) => taker(pair(b, cells(1, 4), 2), 1))
  add('box-through-more', ['GT-BUFFER-IN', 'GT-BUFFER-OUT'], (b) => taker(pair(b, cells(1, 2), 9), 9))
  add('box-nearly-full', ['GT-BUFFER-IN'], (b) => pair(b, [battery('lv_sodium_battery', 79_000), battery('lv_sodium_battery', 60_000)], 3))
  add('box-full', ['GT-BUFFER-IN'], (b) => pair(b, [battery('lv_sodium_battery', 80_000)], 1))
  add('box-nearly-empty', ['GT-BUFFER-OUT'], (b) => taker(pair(b, [battery('lv_sodium_battery', 5000), battery('lv_sodium_battery', 9000)], 0), 2))
  add('box-empty', ['GT-BUFFER-OUT'], (b) => taker(pair(b, [battery('lv_sodium_battery', 0), battery('lv_cadmium_battery', 0)], 1), 2))
  add('box-none', ['GT-BUFFER-IN'], (b) => taker(pair(b, [], 1), 2))
  add('box-uneven', ['GT-BUFFER-IN', 'GT-BATTERY-VALUES'], (b) => pair(b, [battery('tantalum_capacitor', 0), ...cells(1, 2)], 3))
  add('box-higher', ['GT-BUFFER-IN', 'GT-BUFFER-OUT'], (b) => taker(pair(b, [...cells(2, 1), ...cells(1, 1)], 3), 1))
  add('box-higher-only', ['GT-BUFFER-OUT'], (b) => taker(pair(b, cells(2, 2), 0), 1))
  add('box-lower', ['GT-BUFFER-IN'], (b) => b.creative([0, 0, 0], 128, 2).box([1, 0, 0], 'mv_battery_buffer_4x', 4, cells(1, 2)))
  add('box-low-volts', ['GT-BUFFER-IN'], (b) => b.creative([0, 0, 0], 20, 3).box([1, 0, 0], 'lv_battery_buffer_4x', 4, cells(1, 3)))
  add('box-stored', ['GT-BUFFER-IN'], (b) => pair(b, cells(1, 2), 1, undefined, { energy: 500 }))
  add('box-debt', ['GT-BUFFER-OUT'], (b) => taker(pair(b, cells(1, 2), 0, undefined, { energy: -500 }), 2))
  add('box-off', ['GT-BUFFER-IN', 'GT-BUFFER-OUT'], (b) => taker(pair(b, cells(1, 2), 1, undefined, { data: { isWorkingEnabled: nbt.byte(0) } }), 2))
  add('box-infinite', ['GT-BATTERY-VALUES'], (b) => taker(pair(b, [['gtceu:lv_lithium_battery', 1, { Infinite: nbt.byte(1) }]], 0), 2))
  add('box-chain', ['GT-BUFFER-IN', 'GT-BUFFER-OUT'], (b) => b.box([0, 0, 0], 'lv_battery_buffer_4x', 4, cells(1, 3), { facing: 'east' }).box([1, 0, 0], 'lv_battery_buffer_4x', 4, cells(1, 1), { facing: 'east' }))
  add('charger-more', ['GT-CHARGER'], (b) => b.creative([0, 0, 0], LV, 20).box([1, 0, 0], 'lv_charger_4x', 4, cells(1, 3)))
  add('charger-off', ['GT-CHARGER'], (b) => b.creative([0, 0, 0], LV, 20).box([1, 0, 0], 'lv_charger_4x', 4, cells(1, 3), { data: { isWorkingEnabled: nbt.byte(0) } }))
  for (let tier = 0; tier <= 9; tier++) {
    const name = T[tier]!
    add(`box-tier-${name}`, ['GT-BUFFER-IN', 'GT-TIERS'], (b) => b.creative([0, 0, 0], voltageOf(tier), 3).box([1, 0, 0], `${name}_battery_buffer_4x`, 4, cells(tier, 4)))
    add(`box-give-${name}`, ['GT-BUFFER-OUT', 'GT-TIERS'], (b) => b.box([0, 0, 0], `${name}_battery_buffer_8x`, 8, cells(tier, 8), { facing: 'east' }).creative([1, 0, 0], voltageOf(tier), 99, false))
    add(`charger-tier-${name}`, ['GT-CHARGER'], (b) => b.creative([0, 0, 0], voltageOf(tier), 20).box([1, 0, 0], `${name}_charger_4x`, 4, cells(tier, 4)))
    add(`hull-${name}`, ['GT-HULL'], (b) => sink(b.creative([0, 0, 0], voltageOf(tier), 3).device([1, 0, 0], `${name}_machine_hull`, { facing: 'east' }), [2, 0, 0], tier))
  }
  Object.entries({ tantalum_capacitor: 0, lv_sodium_battery: 1, lv_cadmium_battery: 1, lv_lithium_battery: 1, mv_sodium_battery: 2, mv_cadmium_battery: 2, mv_lithium_battery: 2, hv_sodium_battery: 3, hv_cadmium_battery: 3, hv_lithium_battery: 3, energy_crystal: 3, lapotron_crystal: 4, ev_vanadium_battery: 4, iv_vanadium_battery: 5, luv_vanadium_battery: 6, zpm_naquadria_battery: 7, uv_naquadria_battery: 8, lapotronic_energy_orb: 5, lapotronic_energy_orb_cluster: 6, energy_module: 7, energy_cluster: 8, zero_point_module: 7 }).forEach(([id, tier]) => {
    // 2 倍まで充電し、段の電圧まで放電する
    add(`cell-in-${id}`, ['GT-BATTERY-VALUES'], (b) => b.creative([0, 0, 0], voltageOf(9), 2).box([1, 0, 0], 'uhv_battery_buffer_4x', 4, [battery(id, 0)]))
    add(`cell-out-${id}`, ['GT-BATTERY-VALUES'], (b) => b.box([0, 0, 0], `${T[tier]}_battery_buffer_4x`, 4, [battery(id, voltageOf(tier) * 100)], { facing: 'east' }).creative([1, 0, 0], voltageOf(tier), 1, false))
  })
  for (const amps of [1, 2, 4, 16]) {
    for (const up of [false, true]) {
      const data = { isTransformUp: nbt.byte(up ? 1 : 0), isWorkingEnabled: nbt.byte(1) }
      const [input, output] = up ? [32, 2] : [128, 1]
      add(`transformer-${amps}a-${up ? 'up' : 'down'}`, ['GT-TRANSFORMER'], (b) => {
        b.creative([0, 0, 0], input, 99).device([1, 0, 0], `lv_transformer_${amps}a`, { facing: up ? 'east' : 'west', data })
        sink(sink(sink(b, [2, 0, 0], output), [1, 1, 0], 2), [1, 0, 1], 2)
      })
    }
  }
  for (let tier = 0; tier <= 8; tier++) {
    for (const up of [false, true]) {
      add(`transformer-${T[tier]}-${up ? 'up' : 'down'}`, ['GT-TRANSFORMER', 'GT-TIERS'], (b) => {
        b.creative([0, 0, 0], voltageOf(up ? tier : tier + 1), 9).device([1, 0, 0], `${T[tier]}_transformer_1a`, { facing: up ? 'east' : 'west', data: { isTransformUp: nbt.byte(up ? 1 : 0), isWorkingEnabled: nbt.byte(1) } })
        sink(b, [2, 0, 0], up ? tier + 1 : tier)
      })
    }
  }
  add('transformer-off', ['GT-TRANSFORMER'], (b) => sink(b.creative([0, 0, 0], 128, 9).device([1, 0, 0], 'lv_transformer_1a', { facing: 'west', data: { isTransformUp: nbt.byte(0), isWorkingEnabled: nbt.byte(0) } }), [2, 0, 0]))
  add('transformer-back', ['GT-TRANSFORMER'], (b) => sink(b.creative([0, 0, 0], 32, 9).device([1, 0, 0], 'lv_transformer_1a', { facing: 'east', data: { isTransformUp: nbt.byte(0), isWorkingEnabled: nbt.byte(1) } }), [2, 0, 0]))
  for (const mode of [1, 2, 4, 8, 16]) add(`diode-${mode}`, ['GT-DIODE'], (b) => sink(b.creative([0, 0, 0], LV, 99).device([1, 0, 0], 'lv_diode', { facing: 'east', data: { amp_mode: nbt.int(mode), workingEnabled: nbt.byte(1) } }), [2, 0, 0]))
  for (let tier = 1; tier <= 8; tier++) add(`diode-${T[tier]}`, ['GT-DIODE', 'GT-TIERS'], (b) => sink(b.creative([0, 0, 0], voltageOf(tier), 99).device([1, 0, 0], `${T[tier]}_diode`, { facing: 'east', data: { amp_mode: nbt.int(4), workingEnabled: nbt.byte(1) } }), [2, 0, 0], tier))
  add('diode-off', ['GT-DIODE'], (b) => sink(b.creative([0, 0, 0], LV, 99).device([1, 0, 0], 'lv_diode', { facing: 'east', data: { amp_mode: nbt.int(4), workingEnabled: nbt.byte(0) } }), [2, 0, 0]))
  add('diode-back', ['GT-DIODE'], (b) => sink(b.creative([0, 0, 0], LV, 99).device([1, 0, 0], 'lv_diode', { facing: 'west', data: { amp_mode: nbt.int(4), workingEnabled: nbt.byte(1) } }), [2, 0, 0]))
  add('diode-high', ['GT-DIODE', 'GT-OVERVOLTAGE'], (b) => sink(b.creative([0, 0, 0], 128, 3).device([1, 0, 0], 'lv_diode', { facing: 'east', data: { amp_mode: nbt.int(4), workingEnabled: nbt.byte(1) } }), [2, 0, 0]))
  add('creative-off', ['GT-CREATIVE'], (b) => sink(b.creative([0, 0, 0], LV, 3, true, false), [1, 0, 0]))
  add('creative-sides', ['GT-CREATIVE'], (b) => {
    b.creative([1, 1, 1], LV, 10)
    for (const d of DIRECTIONS) b.box(firstSide([1, 1, 1], d), 'lv_battery_buffer_4x', 4, cells(1, 2), { facing: d })
  })
  return rigs
}

/** 爆発（GT-OVERVOLTAGE） */
export function blastRigs(): GtRig[] {
  const add = (id: string, f: (b: GtBuild) => void): GtRig => rig(`blast-${id}`, ['GT-OVERVOLTAGE'], f, { breaks: true })
  return [
    add('machine', (b) => extractor(b.creative([3, 3, 3], 128, 1), [4, 3, 3], 1, COUNTERS.lv)),
    add('box', (b) => b.creative([3, 3, 3], 128, 1).box([4, 3, 3], 'lv_battery_buffer_4x', 4, cells(1, 1))),
    add('charger', (b) => b.creative([3, 3, 3], 128, 1).box([4, 3, 3], 'lv_charger_4x', 4, cells(1, 1))),
    add('transformer', (b) => b.creative([3, 3, 3], 512, 1).device([4, 3, 3], 'lv_transformer_1a', { facing: 'west', data: { isTransformUp: nbt.byte(0), isWorkingEnabled: nbt.byte(1) } })),
    add('safe', (b) => extractor(b.creative([3, 3, 3], 32, 1), [4, 3, 3], 2, COUNTERS.lv)),
    add('box-full', (b) => b.creative([3, 3, 3], 128, 1).box([4, 3, 3], 'lv_battery_buffer_4x', 4, [battery('lv_sodium_battery', 80_000)])),
    add('loss', (b) => extractor(b.creative([3, 3, 3], 34, 1).line([4, 3, 3], 0, 2, 'copper_single_cable'), [6, 3, 3], 1, COUNTERS.lv)),
  ]
}

/** 発電機（GT-GENERATOR・GT-FUELS） */
export const FUEL_NAMES: Readonly<Record<string, readonly string[]>> = {
  combustion: ['naphtha', 'sulfuric_light_fuel', 'methanol', 'ethanol', 'octane', 'bio_diesel', 'light_fuel', 'diesel', 'cetane_boosted_diesel', 'rocket_fuel', 'gasoline', 'high_octane_gasoline', 'toluene', 'oil_light', 'oil_medium'],
  steam_turbine: ['steam'],
  gas_turbine: ['natural_gas', 'wood_gas', 'sulfuric_gas', 'sulfuric_naphtha', 'coal_gas', 'methane', 'ethylene', 'refinery_gas', 'ethane', 'propene', 'butadiene', 'propane', 'butene', 'phenol', 'benzene', 'butane', 'lpg', 'nitrobenzene'],
}
const generator = (b: GtBuild, pos: Vec3, tier: number, name: string, fuel: string | null, o: GtOptions = {}): GtBuild => {
  // 入れ物より多く入れて、比べる間になくならないようにする
  return b.machine(pos, `${T[tier]}_${name}`, [0, 0, 1, name === 'steam_turbine' ? 1 : 0], { facing: 'east', ...(fuel ? { fluids: [[`gtceu:${fuel}`, 1e9]] as GtFluid[] } : {}), ...o })
}
export function generatorRigs(): GtRig[] {
  const rigs: GtRig[] = []
  const add = (...args: Parameters<typeof rig>): void => void rigs.push(rig(...args))
  for (const name of Object.keys(GENERATORS)) {
    for (const tier of [1, 2, 3]) {
      add(`gen-${name}-${T[tier]}`, ['GT-GENERATOR', 'GT-TIERS'], (b) => sink(generator(b, [0, 0, 0], tier, name, FUEL_NAMES[name]!.includes('methane') ? 'methane' : FUEL_NAMES[name]!.at(-1) === 'steam' ? 'steam' : 'diesel'), [1, 0, 0], tier))
    }
    for (const fuel of FUEL_NAMES[name]!) add(`fuel-${fuel}-${name}`, ['GT-FUELS'], (b) => sink(generator(b, [0, 0, 0], 1, name, fuel), [1, 0, 0]))
  }
  for (const d of DIRECTIONS) {
    add(`gen-front-${d}`, ['GT-GENERATOR'], (b) => {
      const at: Vec3 = [1, 1, 1]
      generator(b, at, 1, 'combustion', 'diesel', { facing: d })
      for (const side of DIRECTIONS) b.box(firstSide(at, side), 'lv_battery_buffer_4x', 4, cells(1, 1), { facing: side })
    })
  }
  add('gen-full', ['GT-GENERATOR'], (b) => generator(b, [0, 0, 0], 1, 'combustion', 'diesel', { energy: 1900 }))
  add('gen-filling', ['GT-GENERATOR'], (b) => generator(b, [0, 0, 0], 1, 'combustion', 'diesel'))
  add('gen-wrong', ['GT-FUELS'], (b) => sink(generator(b, [0, 0, 0], 1, 'combustion', 'methane'), [1, 0, 0]))
  add('gen-off', ['GT-GENERATOR'], (b) => sink(generator(b, [0, 0, 0], 1, 'combustion', 'diesel', { data: { recipeLogic: nbt.compound({ status: nbt.string('suspend') }) } }), [1, 0, 0]))
  add('gen-slow', ['GT-GENERATOR', 'GT-RECIPE-RUN'], (b) => extractor(generator(b, [0, 0, 0], 1, 'combustion', 'diesel'), [1, 0, 0], 1, COUNTERS.ulv))
  add('gen-to-machine', ['GT-GENERATOR', 'GT-RECIPE-RUN', 'GT-CABLE-LOSS'], (b) => extractor(generator(b, [0, 0, 0], 1, 'combustion', 'diesel').line([1, 0, 0], 0, 2), [3, 0, 0], 1, COUNTERS.lv))
  add('gen-far-machine', ['GT-GENERATOR', 'GT-RECIPE-RUN', 'GT-CABLE-LOSS'], (b) => extractor(generator(b, [0, 0, 0], 1, 'combustion', 'diesel').line([1, 0, 0], 0, 8), [9, 0, 0], 1, COUNTERS.lv))
  return rigs
}

/** 1 ブロックの機械（GT-RECIPE-…・GT-OVERCLOCK など） */
export function machineRigs(): GtRig[] {
  const rigs: GtRig[] = []
  const add = (...args: Parameters<typeof rig>): void => void rigs.push(rig(...args))
  const run = (id: string, rules: readonly string[], tier: number, item: string, o: GtOptions = {}, volts = voltageOf(tier), amps = 4): void => add(id, rules, (b) => extractor(b.creative([0, 0, 0], volts, amps), [1, 0, 0], tier, item, o))
  for (let tier = 1; tier <= 8; tier++) {
    for (const [name, item] of Object.entries(COUNTERS)) run(`oc-${name}-${T[tier]}`, ['GT-OVERCLOCK', 'GT-RECIPE-RUN', 'GT-TIERS'], tier, item)
    run(`idle-${T[tier]}`, ['GT-ENERGY-IN'], tier, 'minecraft:stick')
  }
  for (const limit of [1, 2, 3]) run(`oc-limit-${limit}`, ['GT-OVERCLOCK'], 3, COUNTERS.lv, { data: { overclockTier: nbt.int(limit) } })
  // 受ける電流。動いていて、ためた量が半分より少ないと 1 A 増える
  for (const [name, item] of Object.entries(COUNTERS)) run(`amps-${name}`, ['GT-ENERGY-IN', 'GT-RECIPE-RUN'], 1, item, {}, 32, 9)
  for (const energy of [0, 500, 1023, 1024, 1500, 2048]) run(`start-${energy}`, ['GT-ENERGY-IN', 'GT-RECIPE-RUN'], 1, COUNTERS.lv, { energy })
  // 電気が足りないと、進みが戻って待つ
  for (const volts of [3, 8, 16, 20, 25, 28, 29]) {
    run(`short-${volts}`, ['GT-RECIPE-RUN', 'GT-RECIPE-WAIT'], 1, COUNTERS.lv, {}, volts, 1)
    run(`short-long-${volts}`, ['GT-RECIPE-RUN', 'GT-RECIPE-WAIT'], 1, COUNTERS.long, {}, volts, 1)
  }
  run('short-none', ['GT-RECIPE-WAIT'], 1, COUNTERS.lv, { energy: 700 }, 32, 0)
  for (const d of DIRECTIONS) {
    const at: Vec3 = [1, 1, 1]
    add(`face-${d}`, ['GT-ENERGY-IN'], (b) => extractor(b.creative(firstSide(at, d), LV, 2), at, 1, COUNTERS.lv))
  }
  // 充電の枠
  const slot = (id: string, cell: GtItem, o: GtOptions = {}, amps = 2, tier = 1): void => run(`slot-${id}`, ['GT-CHARGER-SLOT', 'GT-BATTERY-VALUES'], tier, COUNTERS.lv, { battery: cell, ...o }, voltageOf(tier), amps)
  slot('give', battery('lv_lithium_battery', 100_000), {}, 0)
  slot('give-higher', battery('mv_lithium_battery', 100_000), {}, 0)
  slot('give-lower', battery('lv_lithium_battery', 100_000), {}, 0, 2)
  slot('give-little', battery('lv_lithium_battery', 1000), {}, 0)
  slot('fill', battery('lv_lithium_battery', 0), { energy: 2048 })
  slot('fill-higher', battery('mv_lithium_battery', 0), { energy: 2048 })
  slot('fill-lower', battery('lv_lithium_battery', 0), { energy: 8192 }, 2, 2)
  slot('fill-idle', battery('lv_lithium_battery', 0), { items: [['minecraft:stick']] })
  slot('fill-full', battery('lv_sodium_battery', 79_900), { energy: 2048 })
  run('suspended', ['GT-RECIPE-PICK'], 1, COUNTERS.lv, { data: { recipeLogic: nbt.compound({ status: nbt.string('suspend') }) } })
  // 材料・出口・回路
  const at: Vec3 = [1, 0, 0]
  const machine = (id: string, rules: readonly string[], name: string, tier: number, o: GtOptions): void => add(id, rules, (b) => b.creative([0, 0, 0], voltageOf(tier), 4).machine(at, `${T[tier]}_${name}`, slotsOf(name), o))
  const warped = (n: number): GtItem => ['minecraft:warped_button', n]
  for (const n of [1, 2, 3, 64]) machine(`lathe-${n}`, ['GT-RECIPE-PICK'], 'lathe', 1, { items: [warped(n)] })
  const water: GtFluid = ['minecraft:water', 8000]
  machine('mixer', ['GT-RECIPE-PICK'], 'mixer', 1, { items: [warped(64)], fluids: [water], circuit: 7 })
  machine('mixer-split', ['GT-RECIPE-PICK'], 'mixer', 1, { items: [warped(1), warped(1), warped(1)], fluids: [water], circuit: 7 })
  machine('mixer-circuit', ['GT-RECIPE-PICK'], 'mixer', 1, { items: [warped(64)], fluids: [water], circuit: 6 })
  machine('mixer-no-circuit', ['GT-RECIPE-PICK'], 'mixer', 1, { items: [warped(64)], fluids: [water] })
  machine('mixer-dry', ['GT-RECIPE-PICK'], 'mixer', 1, { items: [warped(64)], fluids: [['minecraft:water', 99]], circuit: 7 })
  machine('mixer-lava', ['GT-RECIPE-PICK'], 'mixer', 1, { items: [warped(64)], fluids: [['minecraft:lava', 8000]], circuit: 7 })
  for (let tier = 1; tier <= 8; tier++) machine(`macerator-${T[tier]}`, ['GT-MACERATOR'], 'macerator', tier, { items: [warped(64)] })
  const out = (id: string, itemsOut: readonly GtItem[]): void => machine(`out-${id}`, ['GT-OUTPUT'], 'lathe', 1, { items: [warped(64)], itemsOut })
  out('other', [['minecraft:stick'], ['minecraft:stick']])
  out('one-other', [['minecraft:stick']])
  out('room', [['minecraft:stone_button', 60], ['minecraft:lever', 10]])
  out('full', [['minecraft:stone_button', 64], ['minecraft:lever', 10]])
  out('odd', [['minecraft:stone_button', 10], ['minecraft:lever', 63]])
  run('out-tank', ['GT-OUTPUT', 'GT-SLOTS'], 1, COUNTERS.lv, { fluidsOut: [['minecraft:water', 7990]] })
  run('out-tank-other', ['GT-OUTPUT'], 1, COUNTERS.lv, { fluidsOut: [['minecraft:lava', 1]] })
  for (let tier = 2; tier <= 6; tier++) run(`out-tank-${T[tier]}`, ['GT-SLOTS', 'GT-OUTPUT'], tier, COUNTERS.lv, { fluidsOut: [['minecraft:water', [0, 0, 11_995, 15_990, 31_980, 63_960, 63_960][tier]!]] })
  for (let tier = 1; tier <= 8; tier++) machine(`smelt-${T[tier]}`, ['GT-SMELTING', 'GT-OVERCLOCK'], 'electric_furnace', tier, { items: [['minecraft:stone', 64]] })
  return rigs
}

/** できる物の重なる数と、確率（GT-STACK・GT-CHANCE） */
export function outputRigs(): GtRig[] {
  const powered = (b: GtBuild, x: number, tier: number, name: string, o: GtOptions): GtBuild =>
    b.creative([x, 0, 0], voltageOf(tier), 4).machine([x + 1, 0, 0], `${T[tier]}_${name}`, slotsOf(name), { energy: voltageOf(tier) * 64, ...o })
  return [
    ...STACKING.map(({ machine, item, count }) =>
      rig(`stack-${machine}`, ['GT-STACK', 'GT-OUTPUT'], (b) => powered(b, 0, 1, machine, { items: [['minecraft:warped_button', 64]], itemsOut: count === 0 ? [] : [[item, count]] })),
    ),
    ...[1, 2, 3, 5].flatMap((tier) =>
      CHANCES.map(({ button, duration }) =>
        rig(
          `chance-${T[tier]}-${button}`,
          ['GT-CHANCE'],
          (b) => {
            for (let i = 0; i < 16; i++) powered(b, i * 3, tier, 'sifter', { items: [[`minecraft:${button}`]] })
          },
          { average: duration > 1 && tier < 3 ? 260 : 60 },
        ),
      ),
    ),
  ]
}

const P = ['lp', 'hp'] as const
/** 置いた直後は、空の明るさがまだ変わっていない。その間に冷え始めないようにする */
const COOLING = { timeBeforeCoolingDown: nbt.int(48) }

/** 蒸気のボイラーと機械 */
export function steamRigs(): GtRig[] {
  const rigs: GtRig[] = []
  const add = (...args: Parameters<typeof rig>): void => void rigs.push(rig(...args))
  const hammer = (b: GtBuild, pos: Vec3, p: string, name: keyof typeof COUNTERS, steam: number, o: Parameters<GtBuild['steam']>[4] = {}): GtBuild =>
    b.steam(pos, `${p}_steam_forge_hammer`, [1, 1, 0, 0], steam, { items: [[COUNTERS[name]]], ...o })
  const FUELS = { solid: { fuel: ['minecraft:coal', 64] }, liquid: { liquid: ['minecraft:lava', 16_000] }, solar: {} } as const
  const RUN = ['GT-STEAM-RUN', 'GT-STEAM-SLOTS']
  for (const p of P) {
    for (const name of ['lv', 'ulv', 'two', 'full', 'quick', 'long'] as const) for (const steam of [16_000, 1000, 20]) add(`steam-${p}-${name}-${steam}`, RUN, (b) => hammer(b, [0, 0, 0], p, name, steam))
    add(`steam-${p}-furnace`, RUN, (b) => b.steam([0, 0, 0], `${p}_steam_furnace`, [1, 1, 0, 0], 16_000, { items: [['minecraft:stone', 64]] }))
    add(`steam-${p}-macerator`, RUN, (b) => b.steam([0, 0, 0], `${p}_steam_macerator`, [1, 4, 0, 0], 16_000, { items: [['minecraft:warped_button', 64]] }))
    add(`steam-${p}-compressor`, RUN, (b) => b.steam([0, 0, 0], `${p}_steam_compressor`, [1, 1, 0, 0], 16_000, { items: [['minecraft:warped_button', 64]] }))
    const vent = (id: string, block: string | null, o: Parameters<GtBuild['steam']>[4] = {}, props: Record<string, string> = {}): void =>
      add(`vent-${p}-${id}`, ['GT-STEAM-VENT'], (b) => {
        hammer(b, [1, 1, 1], p, 'quick', 16_000, o)
        const front = firstSide([1, 1, 1], o.vent ?? 'south')
        // 支えがないと落ちるブロックがある。下に石を置く
        if (block && /carpet|sign|snow$|torch/.test(block)) b.other([front[0], front[1] - 1, front[2]], 'minecraft:stone')
        if (block) b.other(front, block, props)
      })
    vent('free', null)
    vent('stone', 'minecraft:stone')
    vent('stone-needs', 'minecraft:stone', { venting: true })
    vent('free-needs', null, { venting: true })
    vent('stone-side', 'minecraft:stone', { vent: 'up' })
    vent('slab', 'minecraft:stone_slab', {}, { type: 'bottom', waterlogged: 'false' })
    vent('snow', 'minecraft:snow_block')
    for (const d of DIRECTIONS) vent(`bars-${d}`, 'minecraft:iron_bars', { vent: d, facing: d === 'north' ? 'south' : 'north' }, { north: 'false', south: 'false', east: 'false', west: 'false', waterlogged: 'false' })
    vent('carpet', 'minecraft:white_carpet')
    vent('water-sign', 'minecraft:oak_sign', {}, { rotation: '0', waterlogged: 'false' })
    vent('layer', 'minecraft:snow', {}, { layers: '3' })
    vent('glass', 'minecraft:glass')
    vent('torch', 'minecraft:torch')
    vent('ladder', 'minecraft:iron_bars', {}, { north: 'false', south: 'false', east: 'false', west: 'false', waterlogged: 'false' })
    add(`vent-${p}-cable`, ['GT-STEAM-VENT'], (b) => hammer(b.cable([1, 1, 2]), [1, 1, 1], p, 'quick', 16_000))
    add(`vent-${p}-machine`, ['GT-STEAM-VENT'], (b) => hammer(b.device([1, 1, 2], 'lv_machine_hull', { facing: 'north' }), [1, 1, 1], p, 'quick', 16_000))
    for (const fuel of ['solid', 'liquid', 'solar'] as const) {
      const id = `${p}_steam_${fuel}_boiler`
      const top = p === 'hp' ? 1000 : 500
      const more = FUELS[fuel] as Parameters<GtBuild['boiler']>[2]
      const boil = (name: string, rules: readonly string[], o: Parameters<GtBuild['boiler']>[2] = {}): void => add(`boiler-${id}-${name}`, rules, (b) => b.boiler([0, 0, 0], id, { water: 16_000, ...more, ...o }))
      for (const t of [0, 90, 99, 250, top - 3, top]) boil(`heat-${t}`, ['GT-BOILER-HEAT', 'GT-BOILER-OUTPUT', ...(fuel === 'solar' ? ['GT-BOILER-SOLAR'] : ['GT-BOILER-FUEL'])], { temperature: t })
      boil('full', ['GT-BOILER-OUTPUT'], { temperature: top, steam: 15_900 })
      boil('dry', ['GT-BOILER-OUTPUT'], { temperature: top, water: 30 })
      if (fuel !== 'solar') boil('cold', ['GT-BOILER-HEAT'], { temperature: 300, fuel: undefined, liquid: undefined })
      else add(`boiler-${id}-roof`, ['GT-BOILER-SOLAR'], (b) => b.boiler([0, 0, 0], id, { water: 16_000, temperature: 300, data: COOLING }).other([0, 3, 0], 'minecraft:stone'))
      if (fuel === 'solar') {
        add(`boiler-${id}-glass`, ['GT-BOILER-SOLAR'], (b) => b.boiler([0, 0, 0], id, { water: 16_000, temperature: 300 }).other([0, 3, 0], 'minecraft:glass'))
        add(`boiler-${id}-cable`, ['GT-BOILER-SOLAR'], (b) => b.boiler([0, 0, 0], id, { water: 16_000, temperature: 300 }).cable([0, 3, 0]))
        add(`boiler-${id}-leaves`, ['GT-BOILER-SOLAR'], (b) => b.boiler([0, 0, 0], id, { water: 16_000, temperature: 300, data: COOLING }).other([0, 3, 0], 'minecraft:oak_leaves', { distance: '7', persistent: 'true', waterlogged: 'false' }))
      }
      // 6 面に機械を置き、蒸気の出る面を調べる
      for (const d of DIRECTIONS) add(`export-${id}-${d}`, ['GT-BOILER-EXPORT'], (b) => hammer(b.boiler([2, 2, 2], id, { water: 16_000, temperature: top, facing: 'east', ...more, ...(fuel === 'solar' && d === 'up' ? { data: COOLING } : {}) }), firstSide([2, 2, 2], d), p, 'quick', 0, { facing: 'north', vent: d === 'up' || d === 'down' ? 'south' : d }))
      for (const name of ['lv', 'long'] as const) add(`supply-${id}-${name}`, ['GT-BOILER-EXPORT', 'GT-STEAM-RUN'], (b) => hammer(b.boiler([1, 0, 0], id, { water: 16_000, temperature: top, facing: 'north', ...more }), [2, 0, 0], p, name, 0))
    }
  }
  return rigs
}

const SIZES = ['tiny', 'small', 'normal', 'large', 'huge', 'quadruple', 'nonuple'] as const
/** 試す間になくならない量 */
const PLENTY = 1_000_000_000
const WATER = 'minecraft:water'

/** 液体のパイプとドラム */
export function pipeRigs(): GtRig[] {
  const rigs: GtRig[] = []
  const add = (...args: Parameters<typeof rig>): void => void rigs.push(rig(...args))
  const source = (b: GtBuild, pos: Vec3, amount = PLENTY, fluid = WATER): GtBuild => b.drum(pos, 'tungsten_steel_drum', [fluid, amount], true)
  const SPREAD = ['GT-PIPE-SPREAD', 'GT-DRUM']
  for (const size of SIZES) {
    // 少ない量と多い量
    for (const amount of [700, 90_000]) add(`pipe-line-${size}-${amount}`, [...SPREAD, 'GT-PIPE-VALUES'], (b) => source(b, [0, 1, 0], amount).pipe([0, 0, 0], `bronze_${size}_fluid_pipe`, ['up', 'east']).pipes([1, 0, 0], 3, `bronze_${size}_fluid_pipe`).drum([4, 0, 0], 'steel_drum'))
  }
  for (const d of DIRECTIONS) {
    const at: Vec3 = [1, 1, 1]
    const others = DIRECTIONS.filter((x) => x !== 'up')
    // 1 つの面だけをつなぐ
    add(`pipe-side-${d}`, ['GT-PIPE-CONNECT', ...SPREAD], (b) => {
      b.pipe(at, 'bronze_small_fluid_pipe', [d], [[WATER, 1500]])
      for (const x of DIRECTIONS) b.drum(firstSide(at, x), 'steel_drum')
    })
    // 入れない面からも、出すことはできる
    add(`pipe-blocked-out-${d}`, ['GT-PIPE-CONNECT', ...SPREAD], (b) => b.pipe(at, 'bronze_small_fluid_pipe', [d], [[WATER, 1500]], [d]).drum(firstSide(at, d), 'steel_drum'))
    if (d === 'up') continue
    add(`pipe-blocked-in-${d}`, ['GT-PIPE-CONNECT', ...SPREAD], (b) => {
      const to = firstSide(at, d)
      const back = DIRECTIONS.find((x) => firstSide(to, x).join() === at.join())!
      source(b, [1, 2, 1], 9000).pipe(at, 'bronze_small_fluid_pipe', ['up', ...others]).pipe(to, 'bronze_small_fluid_pipe', [back], [], [back])
      for (const x of others) if (x !== d) b.drum(firstSide(at, x), 'steel_drum')
    })
  }
  for (const n of [2, 3, 4, 5]) {
    for (const amount of [1003, 400_000]) {
      add(`pipe-split-${n}-${amount}`, SPREAD, (b) => {
        const at: Vec3 = [1, 1, 1]
        const sides = (['north', 'south', 'east', 'west', 'down'] as const).slice(0, n)
        source(b, [1, 2, 1], amount).pipe(at, 'bronze_normal_fluid_pipe', ['up', ...sides])
        // 空きの違うドラム
        sides.forEach((d, i) => b.drum(firstSide(at, d), i % 2 ? 'bronze_drum' : 'aluminium_drum', i === 1 ? [WATER, 31_500] : null))
      })
    }
  }
  add('pipe-loop', SPREAD, (b) => source(b, [0, 1, 0], 9000).pipe([0, 0, 0], 'bronze_small_fluid_pipe', ['up', 'east', 'south']).pipe([1, 0, 0], 'bronze_small_fluid_pipe', ['west', 'south']).pipe([0, 0, 1], 'bronze_small_fluid_pipe', ['north', 'east']).pipe([1, 0, 1], 'bronze_small_fluid_pipe', ['north', 'west', 'east']).drum([2, 0, 1], 'steel_drum'))
  for (const size of ['small', 'quadruple', 'nonuple'] as const) {
    // 別の液体を同じパイプに流す
    add(`pipe-channels-${size}`, ['GT-PIPE-VALUES', ...SPREAD], (b) => {
      const pipe = `tungsten_steel_${size}_fluid_pipe`
      b.pipe([1, 0, 1], pipe, ['west', 'east'], size === 'small' ? [[WATER, 300]] : [[WATER, 300], ['minecraft:lava', 300]])
      b.pipe([2, 0, 1], pipe, ['west', 'east', 'south', 'north'])
      b.drum([3, 0, 1], 'steel_drum', [WATER, 10]).drum([2, 0, 2], 'steel_drum', ['gtceu:diesel', 10]).drum([2, 0, 0], 'steel_drum').drum([0, 0, 1], 'tungsten_steel_drum', ['minecraft:lava', 10])
    })
  }
  // ドラムは、どの面からも入る。下へ出しているドラムにも、下から入るか
  for (const d of DIRECTIONS) {
    const at: Vec3 = [1, 1, 1]
    const side = firstSide(at, d)
    const back = DIRECTIONS.find((x) => firstSide(side, x).join() === at.join())!
    add(`drum-from-${d}`, SPREAD, (b) => b.drum(at, 'steel_drum').pipe(side, 'bronze_small_fluid_pipe', [back], [[WATER, 1700]]))
    add(`drum-emits-from-${d}`, SPREAD, (b) => b.drum(at, 'steel_drum', null, true).pipe(side, 'bronze_small_fluid_pipe', [back], [[WATER, 1700]]))
  }
  add('drum-other-fluid', ['GT-DRUM'], (b) => source(b, [0, 1, 0]).drum([0, 0, 0], 'steel_drum', ['gtceu:diesel', 10]))
  // 発電機の燃料。電気がいっぱいなら、タンクの大きさまでたまる
  const PER: Readonly<Record<string, string>> = { combustion: 'gtceu:diesel', steam_turbine: 'gtceu:steam', gas_turbine: 'gtceu:methane' }
  for (const [name, fuel] of Object.entries(PER)) {
    for (const tier of [1, 2, 3]) {
      add(`fuel-tank-${name}-${T[tier]}`, ['GT-GENERATOR-TANK'], (b) => generator(source(b, [0, 1, 0], PLENTY, fuel), [0, 0, 0], tier, name, null, { energy: voltageOf(tier) * 64 }))
      // 途中でなくなる量と、なくならない量
      for (const amount of [37, 91, 143, 2500, PLENTY]) {
        add(`fuel-pipe-${name}-${T[tier]}-${amount}`, ['GT-GENERATOR-TANK', ...SPREAD], (b) => sink(generator(source(b, [0, 1, 0], amount, fuel).pipe([0, 0, 0], 'stainless_steel_small_fluid_pipe', ['up', 'east']).pipe([1, 0, 0], 'stainless_steel_small_fluid_pipe', ['west', 'east']), [2, 0, 0], tier, name, null), [3, 0, 0], tier))
      }
    }
  }
  // いろいろな形。下へ出すドラムから始めて、つながる向きを決まった種で選ぶ
  for (let seed = 1; seed <= 40; seed++) {
    add(`pipe-random-${seed}`, [...SPREAD, 'GT-PIPE-CONNECT'], (b) => {
      let state = seed * 7919
      const next = (): number => (state = (state * 48_271) % 2_147_483_647) / 2_147_483_647
      const size = SIZES[Math.floor(next() * 5)]!
      const pipes = new Map<string, { pos: Vec3; sides: Set<Direction>; blocked: Direction[] }>([['2,2,2', { pos: [2, 2, 2], sides: new Set(['up']), blocked: [] }]])
      const ends = new Map<string, Vec3>()
      for (let tries = 0; tries < 14; tries++) {
        const from = [...pipes.values()][Math.floor(next() * pipes.size)]!
        const d = DIRECTIONS[Math.floor(next() * 6)]!
        const to = firstSide(from.pos, d)
        const key = to.join()
        if (key === '2,3,2' || to.some((v) => v < 0 || v > 4)) continue
        from.sides.add(d)
        const back = DIRECTIONS.find((x) => firstSide(to, x).join() === from.pos.join())!
        const old = pipes.get(key)
        if (old) old.sides.add(back)
        else if (!ends.has(key) && next() < 0.6) pipes.set(key, { pos: to, sides: new Set([back]), blocked: next() < 0.15 ? [back] : [] })
        else ends.set(key, to)
      }
      source(b, [2, 3, 2], Math.floor(200 + next() ** 3 * 200_000))
      for (const { pos, sides, blocked } of pipes.values()) b.pipe(pos, `bronze_${size}_fluid_pipe`, [...sides], [], blocked)
      for (const pos of ends.values()) b.drum(pos, next() < 0.5 ? 'bronze_drum' : 'aluminium_drum', next() < 0.3 ? [WATER, Math.floor(next() * 32_000)] : null)
    })
  }
  add('fuel-wrong', ['GT-GENERATOR-TANK'], (b) => generator(source(b, [0, 1, 0], PLENTY, 'gtceu:methane'), [0, 0, 0], 1, 'combustion', null))
  // 蒸気の機械に、蒸気でない液体は入らない
  for (const fluid of ['gtceu:steam', 'gtceu:methane', WATER]) add(`steam-from-drum-${fluid.split(':')[1]}`, SPREAD, (b) => source(b, [0, 1, 0], PLENTY, fluid).steam([0, 0, 0], 'lp_steam_forge_hammer', [1, 1, 0, 0], 0, { items: [[COUNTERS.long]] }))
  // ボイラーの蒸気がパイプを通る
  for (const p of P) {
    const boil = (b: GtBuild): GtBuild => b.boiler([0, 0, 0], `${p}_steam_solid_boiler`, { water: 16_000, temperature: p === 'hp' ? 1000 : 500, facing: 'north', fuel: ['minecraft:coal', 64] })
    const PIPED = ['GT-BOILER-EXPORT', ...SPREAD]
    add(`steam-pipe-${p}-hammer`, PIPED, (b) => boil(b).pipes([1, 0, 0], 2, 'bronze_small_fluid_pipe').steam([3, 0, 0], `${p}_steam_forge_hammer`, [1, 1, 0, 0], 0, { items: [[COUNTERS.long]] }))
    add(`steam-pipe-${p}-turbine`, [...PIPED, 'GT-GENERATOR-TANK'], (b) => sink(generator(boil(b).pipes([1, 0, 0], 2, 'bronze_small_fluid_pipe'), [3, 0, 0], 1, 'steam_turbine', null), [4, 0, 0], 1))
    add(`steam-direct-${p}-turbine`, [...PIPED, 'GT-GENERATOR-TANK'], (b) => sink(generator(boil(b), [1, 0, 0], 1, 'steam_turbine', null), [2, 0, 0], 1))
  }
  return rigs
}

/** 材料にならない、いろいろな物 */
const MANY = ['minecraft:cobblestone', 'minecraft:feather', 'minecraft:leather', 'minecraft:ender_pearl', 'minecraft:saddle', 'minecraft:bone']
const auto = (items: Direction | null, fluids: Direction | null = null): NonNullable<GtOptions['data']> => ({
  autoOutputItems: nbt.byte(items ? 1 : 0),
  autoOutputFluids: nbt.byte(fluids ? 1 : 0),
  ...(items ? { outputFacingItems: nbt.string(items) } : {}),
  ...(fluids ? { outputFacingFluids: nbt.string(fluids) } : {}),
})
const backOf = (pos: Vec3, to: Vec3): Direction => DIRECTIONS.find((x) => firstSide(to, x).join() === pos.join())!
/** できた物が入っていて、side の面へ自動で出す機械。前面は、出す面とその反対を避ける */
function exporter(b: GtBuild, pos: Vec3, side: Direction, itemsOut: readonly GtItem[], data: GtOptions['data'] = {}): GtBuild {
  const facing = (['north', 'east'] as const).find((d) => d !== side)!
  return b.machine(pos, 'lv_centrifuge', MACHINES.centrifuge!.slots, { facing, itemsOut, data: { ...auto(side), ...data } })
}

/** 物のパイプと、自動の搬出 */
export function itemRigs(): GtRig[] {
  const rigs: GtRig[] = []
  const add = (...args: Parameters<typeof rig>): void => void rigs.push(rig(...args))
  const at: Vec3 = [1, 1, 1]
  const stone = MANY[0]!
  const FULL: readonly GtItem[] = MANY.map((id) => [id, stackSize(id)])
  const LOTS: readonly GtItem[] = MANY.map(() => [stone, 64])
  const OUT = ['GT-AUTO-OUTPUT', 'GT-ITEM-STORE']
  for (const d of DIRECTIONS) {
    const to = firstSide(at, d)
    add(`exit-${d}`, OUT, (b) => {
      exporter(b, at, d, FULL)
      for (const x of DIRECTIONS) b.barrel(firstSide(at, x))
    })
    add(`exit-off-${d}`, OUT, (b) => exporter(b, at, d, FULL, { autoOutputItems: nbt.byte(0) }).barrel(to))
    // 機械に入れる。出口の面からは、設定がなければ入らない
    for (const allow of [0, 1]) {
      for (const [name, side] of [['front', backOf(at, to)], ['other', DIRECTIONS.find((x) => x !== backOf(at, to))!]] as const) {
        const facing = (['north', 'east', 'south'] as const).find((x) => x !== side && x !== backOf(at, to))!
        add(`into-machine-${d}-${name}-${allow}`, OUT, (b) => exporter(b, at, d, FULL).machine(to, 'lv_mixer', MACHINES.mixer!.slots, { facing, items: [[stone, 10]], data: { ...auto(null), outputFacingItems: nbt.string(side), allowInputFromOutputSideItems: nbt.byte(allow) } }))
      }
    }
    // 1 つの面だけがつながるパイプ、入れないパイプ、出せないパイプ
    const back = backOf(at, to)
    add(`item-side-${d}`, ['GT-PIPE-CONNECT', 'GT-ITEM-ROUTE'], (b) => {
      const from = firstSide(at, back)
      exporter(b, from, d, FULL).itemPipe(at, 'brass_normal_item_pipe', [back, d]).itemPipe(to, 'brass_normal_item_pipe', [back])
      for (const x of DIRECTIONS) if (x !== back && x !== d) b.barrel(firstSide(at, x))
    })
    for (const where of ['in', 'middle', 'out', 'unlinked'] as const) {
      add(`item-blocked-${where}-${d}`, ['GT-PIPE-CONNECT', 'GT-ITEM-ROUTE'], (b) => {
        const line = [0, 1, 2, 3].map((i) => [0, 1, 2].map((a) => 3 + (firstSide(at, d)[a]! - 1) * i) as unknown as Vec3)
        exporter(b, line[0]!, d, FULL)
        b.itemPipe(line[1]!, 'brass_normal_item_pipe', where === 'unlinked' ? [d] : [back, d], where === 'in' ? [back] : where === 'out' ? [d] : [])
        b.itemPipe(line[2]!, 'brass_normal_item_pipe', [back, d], where === 'middle' ? [back] : [])
        b.barrel(line[3]!)
      })
    }
    // 液体
    add(`fluid-exit-${d}`, OUT, (b) => {
      b.machine(at, 'lv_electrolyzer', MACHINES.electrolyzer!.slots, { facing: d === 'north' ? 'east' : 'north', fluidsOut: [[WATER, 20_000]], itemsOut: FULL, data: auto(back, d) })
      if (d === 'up') b.pipe(to, 'bronze_normal_fluid_pipe', ['down', 'up']).drum(firstSide(to, 'up'), 'steel_drum')
      else b.drum(to, 'bronze_drum')
      b.barrel(firstSide(at, back))
    })
  }
  add('exit-default', OUT, (b) => b.machine(at, 'lv_centrifuge', MACHINES.centrifuge!.slots, { facing: 'west', itemsOut: FULL, data: { autoOutputItems: nbt.byte(1) } }).barrel([2, 1, 1]).barrel([1, 2, 1]))
  for (const id of ['minecraft:chest', 'minecraft:trapped_chest']) add(`exit-${id.slice(10)}`, OUT, (b) => exporter(b, at, 'east', FULL).barrel([2, 1, 1], [], id))
  // 空きの少ないたる
  for (const free of [0, 1, 3]) {
    const packed: readonly GtItem[] = Array.from({ length: 27 - free }, (_, i) => (i % 9 === 0 ? [MANY[3]!, 5] : i % 9 === 1 ? [stone, 40] : ['minecraft:dirt', 64]))
    add(`exit-tight-${free}`, OUT, (b) => exporter(b, at, 'east', FULL).barrel([2, 1, 1], packed))
    add(`exit-tight-lots-${free}`, OUT, (b) => exporter(b, at, 'east', LOTS).barrel([2, 1, 1], packed))
    // 同じたるに、1 か所と 2 か所からつなぐ
    for (const ends of [1, 2]) {
      add(`item-twice-${ends}-${free}`, ['GT-ITEM-TWICE', 'GT-ITEM-ROUTE'], (b) => {
        exporter(b, [0, 0, 0], 'east', LOTS).itemPipe([1, 0, 0], 'americium_huge_item_pipe', ['west', 'east', 'south'])
        b.itemPipe([1, 0, 1], 'americium_huge_item_pipe', ends === 2 ? ['north', 'east'] : ['north']).barrel([2, 0, 0], packed)
        b.itemPipe([2, 0, 1], 'americium_huge_item_pipe', ['west', 'north'])
      })
    }
  }
  // パイプの量。数の多い物を流して、途中の数を比べる
  const pipes = Object.keys(GT_CATALOG).filter((id) => id.endsWith('_item_pipe')).map((id) => id.slice(6))
  const specOf = (path: string): ItemPipeSpec => (gtBlockOf(ResourceLocation.parse(`gtceu:${path}`)) as { spec: ItemPipeSpec }).spec
  for (const id of pipes) add(`item-rate-${id}`, ['GT-ITEM-PIPE-VALUES', 'GT-ITEM-RATE'], (b) => exporter(b, [0, 0, 0], 'east', LOTS).itemPipe([1, 0, 0], id, ['west', 'east']).barrel([2, 0, 0]))
  // 優先の値が隣り合う 2 つ。値の大きいほうを、先に調べる向きに置く
  const ranked = [...new Map(pipes.map((id) => [specOf(id).priority, id]))].sort(([a], [b]) => a - b).map(([, id]) => id)
  ranked.slice(1).forEach((id, i) => {
    add(`item-priority-${i}`, ['GT-ITEM-PIPE-VALUES', 'GT-ITEM-ROUTE'], (b) =>
      exporter(b, [0, 0, 1], 'east', [[stone, 5]]).itemPipe([1, 0, 1], 'brass_normal_item_pipe', ['west', 'north', 'south']).itemPipe([1, 0, 0], id, ['south', 'north', 'east']).itemPipe([1, 0, 2], ranked[i]!, ['north', 'south']).barrel([2, 0, 0]).barrel([1, 0, 3]),
    )
  })
  // 通る量は、いちばん細い所で決まる。入口を分けると、別々に数える
  add('item-narrow', ['GT-ITEM-RATE'], (b) => exporter(b, [0, 0, 0], 'east', LOTS).itemPipe([1, 0, 0], 'americium_huge_item_pipe', ['west', 'east']).itemPipe([2, 0, 0], 'tin_small_item_pipe', ['west', 'east']).itemPipe([3, 0, 0], 'americium_huge_item_pipe', ['west', 'east']).barrel([4, 0, 0]))
  for (const shared of [true, false]) {
    add(`item-two-${shared ? 'shared' : 'apart'}`, ['GT-ITEM-RATE'], (b) => {
      exporter(b, [0, 0, 0], 'east', LOTS).itemPipe([1, 0, 0], 'tin_small_item_pipe', ['west', 'east', 'south'])
      if (shared) exporter(b, [1, 0, 1], 'north', LOTS)
      else exporter(b.itemPipe([1, 0, 1], 'tin_small_item_pipe', ['north', 'south']), [1, 0, 2], 'north', LOTS)
      b.barrel([2, 0, 0])
    })
  }
  // 動いている機械
  const running = (b: GtBuild, side: Direction | null, itemsOut: readonly GtItem[] = []): GtBuild =>
    b.creative([0, 1, 1], LV, 2).machine(at, 'lv_lathe', MACHINES.lathe!.slots, { items: [['minecraft:warped_button', 64]], itemsOut, energy: LV * 64, data: auto(side) })
  const packed = (free: number): readonly GtItem[] => Array.from({ length: 27 - free }, () => ['minecraft:dirt', 64])
  for (const free of [0, 1, 2, 27]) {
    add(`exit-running-${free}`, OUT, (b) => running(b, 'east').barrel([2, 1, 1], packed(free)))
    add(`exit-unblocks-${free}`, OUT, (b) => running(b, 'east', [['minecraft:lever', 64], [stone, 64]]).barrel([2, 1, 1], packed(free)))
    add(`exit-running-pipe-${free}`, [...OUT, 'GT-ITEM-RATE'], (b) => running(b, 'east', [['minecraft:lever', 64], [stone, 64]]).itemPipe([2, 1, 1], 'tin_small_item_pipe', ['west', 'east']).barrel([3, 1, 1], packed(free)))
  }
  // 旋盤 8 台を 1 本のパイプにつなぎ、たる 3 つに分ける
  add('item-plant', [...OUT, 'GT-ITEM-ROUTE', 'GT-ITEM-RATE'], (b) => {
    for (let x = 0; x < 8; x++) {
      b.machine([x, 0, 1], 'lv_lathe', MACHINES.lathe!.slots, { facing: 'west', items: [['minecraft:warped_button', 64]], data: auto('north') }).cable([x, 0, 2], 'tin_quadruple_cable')
      b.itemPipe([x, 0, 0], x % 3 ? 'brass_small_item_pipe' : 'electrum_large_item_pipe', ['south', ...(x > 0 ? (['west'] as const) : []), 'east'])
    }
    b.creative([8, 0, 2], LV, 8).itemPipe([8, 0, 0], 'tin_normal_item_pipe', ['west', 'east', 'up', 'south'])
    b.barrel([9, 0, 0], packed(1)).barrel([8, 1, 0], packed(1)).barrel([8, 0, 1])
  })
  // 機械が作った液体が、発電機の燃料になる
  for (const pipe of [false, true]) {
    add(`exit-fuel-${pipe ? 'pipe' : 'direct'}`, [...OUT, 'GT-GENERATOR-TANK'], (b) => {
      b.machine([0, 0, 0], 'lv_electrolyzer', MACHINES.electrolyzer!.slots, { fluidsOut: [['gtceu:methane', 3001]], data: auto(null, 'east') })
      if (pipe) b.pipe([1, 0, 0], 'stainless_steel_small_fluid_pipe', ['west', 'east'])
      const x = pipe ? 2 : 1
      sink(generator(b, [x, 0, 0], 1, 'gas_turbine', null), [x + 1, 0, 0], 1)
    })
  }
  // いろいろな形
  for (let seed = 1; seed <= 60; seed++) {
    add(`item-random-${seed}`, ['GT-ITEM-ROUTE', 'GT-ITEM-RATE', 'GT-PIPE-CONNECT'], (b) => {
      let state = seed * 7919
      const next = (): number => (state = (state * 48_271) % 2_147_483_647) / 2_147_483_647
      const any = <X>(list: readonly X[]): X => list[Math.floor(next() * list.length)]!
      const net = new Map<string, { pos: Vec3; sides: Set<Direction>; blocked: Direction[] }>([['2,2,2', { pos: [2, 2, 2], sides: new Set(['up']), blocked: [] }]])
      const ends = new Map<string, Vec3>()
      for (let tries = 0; tries < 24; tries++) {
        const from = any([...net.values()])
        const d = any(DIRECTIONS)
        const to = firstSide(from.pos, d)
        const key = to.join()
        if (key === '2,3,2' || to.some((v) => v < 0 || v > 4)) continue
        const old = net.get(key)
        // 同じたるに 2 か所からはつながない
        if (ends.has(key)) continue
        from.sides.add(d)
        const back = backOf(from.pos, to)
        if (old) old.sides.add(back)
        else if (next() < 0.6) net.set(key, { pos: to, sides: new Set([back]), blocked: next() < 0.15 ? [back] : [] })
        else ends.set(key, to)
      }
      exporter(b, [2, 3, 2], 'down', Array.from({ length: 6 }, () => [any(MANY.slice(0, 3)), 1 + Math.floor(next() * 64)] as const))
      const kinds = [any(pipes), any(pipes), any(pipes)]
      for (const { pos, sides, blocked } of net.values()) b.itemPipe(pos, any(kinds), [...sides], blocked)
      for (const pos of ends.values()) b.barrel(pos, packed(Math.floor(next() * 3)))
    })
  }
  return rigs
}

/** 液体の性質を試すもの。h は耐える温度 */
function probesOf(heat: number): readonly string[] {
  const temperature = (f: string): number => fluidNature(f)!.temperature
  const metals = [...HEAT.keys()].map((f) => `gtceu:${f}`).filter((f) => fluidNature(f)!.state === 'liquid' && !fluidNature(f)!.acid && temperature(f) > 200)
  const below = metals.filter((f) => temperature(f) <= heat).sort((a, b) => temperature(b) - temperature(a))[0]!
  const above = metals.filter((f) => temperature(f) > heat).sort((a, b) => temperature(a) - temperature(b))[0]
  return [WATER, 'gtceu:oxygen', 'gtceu:sulfuric_acid', 'gtceu:liquid_oxygen', 'gtceu:helium_plasma', below, ...(above ? [above] : [])]
}

/** 素材ごとの、通れる液体と通れない液体。どのパイプにも入る量 */
export function proofRigs(): GtRig[] {
  const ids = Object.keys(GT_CATALOG)
  const name = (id: string): string => id.split(':')[1]!
  const pipes = ids.filter((id) => id.endsWith('_fluid_pipe')).map(name)
  const drums = ids.filter((id) => id.endsWith('_drum')).map(name)
  const fill = (b: GtBuild, fluid: string): GtBuild => b.drum([0, 1, 0], 'tungsten_steel_drum', [fluid, PLENTY], true)
  return [
    ...pipes.map((id) => rig(`size-${id}`, ['GT-PIPE-VALUES'], (b) => fill(b, WATER).pipe([0, 0, 0], id, ['up']))),
    ...Object.entries(PIPES).flatMap(([material, [heat]]) => {
      const id = pipes.find((p) => p.startsWith(`${material}_`) && p.endsWith('_fluid_pipe') && !p.includes('uple'))!
      return probesOf(heat).map((fluid) => rig(`proof-${material}-${name(fluid)}`, ['GT-PIPE-FIT'], (b) => fill(b, fluid).pipe([0, 0, 0], id, ['up']), { breaks: true }))
    }),
    ...drums.flatMap((id) => {
      const block = gtBlockOf(ResourceLocation.parse(`gtceu:${id}`))
      return probesOf(block?.kind === 'drum' ? block.proof.heat : 0).map((fluid) => rig(`proof-${id}-${name(fluid)}`, ['GT-PIPE-FIT', 'GT-DRUM'], (b) => fill(b, fluid).drum([0, 0, 0], id)))
    }),
  ]
}

/** 決まった種で作る、いろいろなつなぎ方 */
export function randomRigs(count: number): GtRig[] {
  let seed = 7
  const next = (n: number): number => {
    seed = (Math.imul(seed, 1_103_515_245) + 12_345) & 0x7fffffff
    return (seed >> 8) % n
  }
  return Array.from({ length: count }, (_, i) =>
    rig(`random-${i}`, ['GT-CABLE-ROUTE', 'GT-CABLE-LOSS', 'GT-RECIPE-RUN', 'GT-RECIPE-WAIT', 'GT-BUFFER-IN', 'GT-BUFFER-OUT', 'GT-GENERATOR', 'GT-TICK-ORDER'], (b) => {
      const length = 4 + next(6)
      const tier = 1 + (i % 3)
      b.line([0, 1, 1], 0, length, [['tin_hex_cable', 'copper_hex_cable', 'tin_hex_wire'], ['copper_hex_cable', 'copper_hex_wire', 'cupronickel_hex_cable'], ['gold_hex_cable', 'silver_hex_wire', 'electrum_hex_cable']][tier - 1]![next(3)])
      const fuels: readonly (readonly [string, string])[] = [['combustion', 'diesel'], ['gas_turbine', 'methane'], ['steam_turbine', 'steam']]
      const items = Object.values(COUNTERS)
      let given = false
      for (let x = 0; x < length; x++) {
        for (const [pos, facing] of [[[x, 1, 0], 'south'], [[x, 1, 2], 'north'], [[x, 2, 1], 'down']] as const) {
          const kind = next(8)
          if (kind <= 1 || !given) {
            generator(b, pos, tier, ...(fuels[i < 100 ? 0 : next(3)] ?? fuels[0]!), { facing })
            given = true
          } else if (kind <= 4) extractor(b, pos, tier, items[next(items.length)]!, { energy: next(voltageOf(tier) * 64 + 1) })
          else if (kind === 5) b.box(pos, `${T[tier]}_battery_buffer_4x`, 4, [battery(`${T[tier]}_lithium_battery`, next(120_000)), battery(`${T[tier]}_sodium_battery`, next(80_000))], { facing: next(2) === 0 ? facing : 'up' })
        }
      }
    }),
  )
}

/** 実際の規模の設計図。発電機・電池箱・変圧器・いろいろな段の機械 */
export function plantRigs(): GtRig[] {
  const plant = (id: string, f: (b: GtBuild) => void): GtRig => rig(`plant-${id}`, ['GT-CABLE-ROUTE', 'GT-GENERATOR', 'GT-BUFFER-IN', 'GT-BUFFER-OUT', 'GT-TRANSFORMER', 'GT-RECIPE-RUN', 'GT-OVERCLOCK', 'GT-TICK-ORDER'], f)
  return [
    plant('lv', (b) => {
      for (let i = 0; i < 6; i++) generator(b, [0, 0, i], 1, 'steam_turbine', 'steam')
      b.line([1, 0, 0], 2, 6, 'tin_hex_cable').box([2, 0, 2], 'lv_battery_buffer_8x', 8, cells(1, 4, 50_000), { facing: 'east' }).line([3, 0, 2], 0, 8, 'tin_hex_cable')
      for (let i = 0; i < 8; i++) extractor(extractor(b, [3 + i, 0, 1], 1, i % 2 ? COUNTERS.lv : COUNTERS.ulv), [3 + i, 0, 3], 1, COUNTERS.long)
    }),
    plant('mv', (b) => {
      for (let i = 0; i < 3; i++) generator(b, [0, 0, i], 2, 'gas_turbine', 'methane')
      b.line([1, 0, 0], 2, 3, 'copper_quadruple_cable').line([2, 0, 1], 0, 4, 'copper_quadruple_cable')
      extractor(extractor(b, [3, 0, 0], 2, COUNTERS.mv), [4, 0, 2], 2, COUNTERS.lv)
      b.device([6, 0, 1], 'lv_transformer_1a', { facing: 'west', data: { isTransformUp: nbt.byte(0), isWorkingEnabled: nbt.byte(1) } }).line([7, 0, 1], 0, 4, 'tin_quadruple_cable')
      for (let i = 0; i < 4; i++) extractor(b, [7 + i, 0, 2], 1, i === 0 ? COUNTERS.lv : COUNTERS.ulv)
    }),
    plant('weak', (b) => {
      generator(generator(b, [0, 0, 0], 1, 'combustion', 'diesel'), [0, 0, 1], 1, 'combustion', 'diesel')
      b.line([1, 0, 0], 2, 2, 'tin_quadruple_cable').line([2, 0, 1], 0, 6, 'tin_quadruple_cable')
      for (let i = 0; i < 5; i++) extractor(b, [3 + i, 0, 0], 1, i % 2 ? COUNTERS.long : COUNTERS.lv)
    }),
  ]
}

/** どの種類の機械でも動くレシピ。ほかのレシピにない物か液体を使い、レバーか水を作る */
const madeOf = (name: string): string => `minecraft:${name}_button`
function anyRecipe([name, { slots, recipe }]: [string, MachineSpec]): { id: string; json: object } | null {
  if (recipe === 'minecraft:smelting') return null
  const fluid = (id: string, amount: number): object => ({ content: { amount, value: [{ fluid: `minecraft:${id}` }] } })
  return {
    id: `rigs:any_${name}`,
    json: {
      type: recipe,
      duration: 20,
      tickInputs: { eu: [{ content: 7 }] },
      inputs: slots[0] > 0 ? { item: [sized(madeOf('polished_blackstone'))] } : { fluid: [fluid('lava', 1)] },
      outputs: slots[1] > 0 ? { item: [sized('minecraft:lever')] } : { fluid: [fluid('water', 1)] },
    },
  }
}
export const ANY_RECIPES = Object.entries(MACHINES).flatMap((m) => anyRecipe(m) ?? [])
export const ANY_BOOK: RecipeBook = { ...TEST_BOOK, recipes: [...TEST_BOOK.recipes, ...ANY_RECIPES.map(({ id, json }) => readRecipe(id, json)!)] }

/** 計算するブロックの、全部の段と状態 */
export function stateRigs(): GtRig[] {
  const at: Vec3 = [1, 1, 1]
  const [west, east]: [Vec3, Vec3] = [[0, 1, 1], [2, 1, 1]]
  return Object.entries(GT_CATALOG).flatMap(([id, { properties }]) => {
    const block = gtBlockOf(ResourceLocation.parse(id))
    if (!block || block.kind === 'creative') return []
    const path = id.slice('gtceu:'.length)
    const state = (name: string, f: (b: GtBuild) => void): GtRig => rig(`state-${path}-${name}`, ['GT-BLOCKS', 'GT-TIERS'], f)
    if (block.kind === 'cable') {
      const tier = Math.min(wireTier(path), 9)
      return [state('wet', (b) => sink(b.creative(west, block.voltage, 1).cable(at, path, null, 293, true), east, tier))]
    }
    if (block.kind === 'pipe' || block.kind === 'drum') {
      return (properties.waterlogged ?? ['']).map((wet) =>
        state(wet || 'whole', (b) => {
          if (block.kind === 'drum') b.drum(at, path, [WATER, 900], true)
          else b.pipe(at, path, ['down'], [[WATER, 90]], [], wet === 'true')
          b.drum([1, 0, 1], 'steel_drum')
        }),
      )
    }
    if (block.kind === 'itemPipe') {
      return properties.waterlogged!.map((wet) => state(wet, (b) => exporter(b, west, 'east', [[MANY[0]!, 64]]).itemPipe(at, path, ['west', 'east'], [], wet === 'true').barrel(east)))
    }
    const volts = voltageOf(block.tier)
    return (properties.facing ?? []).flatMap((f) => {
      const facing = f as Direction
      const front = firstSide(at, facing)
      const others = DIRECTIONS.filter((d) => d !== facing)
      const taker = (b: GtBuild, side: Direction, tier: number): GtBuild => b.box(firstSide(at, side), `${T[tier]}_battery_buffer_4x`, 4, cells(tier, 2), { facing: side })
      switch (block.kind) {
        case 'machine': {
          const items: GtItem[] = block.spec.slots[0] === 0 ? [] : [[block.name === 'electric_furnace' ? 'minecraft:stone' : madeOf('polished_blackstone'), 64]]
          return [state(facing, (b) => b.creative(firstSide(at, others[block.tier % 5]!), volts, 2).machine(at, path, block.spec.slots, { facing, items, fluids: items.length === 0 ? [['minecraft:lava', 64]] : [] }))]
        }
        case 'generator':
          return [state(facing, (b) => others.concat(facing).reduce((n, d) => taker(n, d, block.tier), generator(b, at, block.tier, block.name, FUEL_NAMES[block.name]!.at(-1)!, { facing })))]
        case 'buffer':
          return [state(facing, (b) => taker(b.box(at, path, block.slots, cells(block.tier, block.slots), { facing }), facing, block.tier).creative(firstSide(at, others[block.slots % 5]!), volts, 3))]
        case 'charger':
          return [state(facing, (b) => b.box(at, path, block.slots, cells(block.tier, block.slots), { facing }).creative(front, volts, 3))]
        case 'diode':
        case 'hull':
          return [state(facing, (b) => taker(b.device(at, path, { facing, data: block.kind === 'diode' ? { amp_mode: nbt.int(2), workingEnabled: nbt.byte(1) } : {} }), facing, block.tier).creative(firstSide(at, others[block.tier % 5]!), volts, 3))]
        case 'steam':
          return [state(facing, (b) => b.steam(at, path, block.spec.slots, 16_000, { facing, items: [[block.name === 'furnace' ? 'minecraft:stone' : madeOf('polished_blackstone'), 64]] }))]
        case 'boiler':
          return [state(facing, (b) => b.boiler(at, path, { facing, water: 16_000, temperature: 400, ...(block.fuel === 'solid' ? { fuel: ['minecraft:coal', 64] as const } : block.fuel === 'liquid' ? { liquid: ['minecraft:lava', 16_000] as const } : {}) }))]
        case 'transformer':
          return [false, true].map((up) =>
            state(`${facing}-${up ? 'up' : 'down'}`, (b) => {
              b.device(at, path, { facing, data: { isTransformUp: nbt.byte(up ? 1 : 0), isWorkingEnabled: nbt.byte(1) } })
              const side = others[block.amps % 5]!
              if (up) taker(b.creative(firstSide(at, side), volts, 99), facing, block.tier + 1)
              else taker(b.creative(front, volts * 4, 99), side, block.tier)
            }),
          )
      }
    })
  })
}

/** 蒸気の機械の、全部の種類のレシピから、少しずつ（GT-STEAM-SLOTS） */
export function steamRecipeRigs(book: RecipeBook, each: number): GtRig[] {
  return Object.entries(STEAM_MACHINES).flatMap(([name, spec]) => {
    const list = book.recipes
      .filter((r) => r.type === spec.recipe && !r.tiered?.conditions && r.duration <= 300 && (r.tiered?.use ?? 4) <= 128 && !r.tiered?.inputs.some((i) => i.chance || i.circuit !== undefined) && !r.results.some(({ item }) => /_lamp$|^gtceu:turbine_rotor$/.test(item)))
      .sort((a, b) => (a.id < b.id ? -1 : 1))
    const step = Math.max(1, Math.floor(list.length / each))
    return list.filter((_, i) => i % step === 0).flatMap((r, i) => {
      const items = (r.tiered?.inputs ?? [{ items: r.items, tags: r.tags, count: 1 }]).map((x): GtItem => [x.items[0] ?? itemsOfTag(book, x.tags[0]!)[0] ?? '', Math.min(64, x.count * 2)])
      if (items.some(([id]) => id === '')) return []
      return P.map((p) => rig(`recipe-${p}-${name}-${i}`, ['GT-STEAM-RUN', 'GT-STEAM-SLOTS', 'GT-RECIPE-PICK'], (b) => b.steam([0, 0, 0], `${p}_steam_${name}`, spec.slots, 16_000, { items })))
    })
  })
}

/** Modpack の全部の種類のレシピから、少しずつ。ランプとタービンの羽根車は、できた物の生データが比べる道具で読めないので除く（GT-RECIPE-READ・GT-TAGS） */
export function recipeRigs(book: RecipeBook, each: number): GtRig[] {
  return Object.entries(MACHINES).flatMap(([name, spec]: [string, MachineSpec]) => {
    const list = book.recipes.filter((r) => r.type === spec.recipe && !r.tiered?.conditions && r.duration <= 300 && !r.tiered?.inputs.some((i) => i.chance) && !r.results.some(({ item }) => /_lamp$|^gtceu:turbine_rotor$/.test(item)))
    const step = Math.max(1, Math.floor(list.length / each))
    return list.flatMap((r, i): GtRig[] => {
      if (i % step !== 0) return []
      const t = r.tiered
      const tier = Math.max(1, t ? TIERS.findIndex((_, n) => (t.use ?? 0) <= voltageOf(n)) : 1)
      if (!GT_CATALOG[`gtceu:${T[tier]}_${name}`]) return []
      const items = (t?.inputs ?? [{ items: r.items, tags: r.tags, count: 1 }]).filter((x) => x.circuit === undefined).map((x): GtItem => [x.items[0] ?? itemsOfTag(book, x.tags[0]!)[0] ?? '', Math.min(64, x.count * 2)])
      const fluids = (t?.fluidsIn ?? []).map((x): GtFluid => [x.fluids[0] ?? fluidOfTag(x.tags[0]!) ?? '', Math.max(1, x.amount)])
      const circuit = t?.inputs.find((x) => x.circuit !== undefined)?.circuit
      if (items.some(([id]) => id === '') || fluids.some(([id]) => id === '') || items.length > spec.slots[0]) return []
      return [
        rig(`recipe-${name}-${i}`, ['GT-RECIPE-READ', 'GT-TAGS', 'GT-RECIPE-PICK', 'GT-SLOTS'], (b) =>
          b.creative([0, 0, 0], voltageOf(tier), 4).machine([1, 0, 0], `${T[tier]}_${name}`, spec.slots, { items, fluids, energy: voltageOf(tier) * 64, ...(circuit === undefined ? {} : { circuit }) }),
        ),
      ]
    })
  })
}
