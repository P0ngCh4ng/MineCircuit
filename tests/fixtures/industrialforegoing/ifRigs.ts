// Industrial Foregoing の試験台（docs/industrial-foregoing.md「ゲームと比べる」）。期待値は tests/verification/industrialForegoingExpected.ts がアプリの計算から作る。
import { DIRECTIONS, directionVector, HORIZONTAL_DIRECTIONS, oppositeDirection, type Direction } from '../../../src/domain/direction'
import { nbt, type NbtTag } from '../../../src/domain/nbt'
import { addVec3, type Vec3 } from '../../../src/domain/vec3'
import { MYCELIAL, mycelialOf, type Mycelial } from '../../../src/calc/industrialforegoing/ifBlocks'
import { burnOf, isWet, KNOWN_FUELS, WET } from '../../../src/calc/industrialforegoing/ifFuels'
import { workArea, type Box } from '../../../src/calc/industrialforegoing/ifRange'
import { directionOf, SIDES } from '../../../src/calc/industrialforegoing/ifStores'
import { readRecipe, type RecipeBook } from '../../../src/io/modpack/recipes'
import type { IfCheck } from '../../verification/industrialForegoingExpected'
import { entityNbt, type BlueprintFixture } from '../blueprintFixture'
import { IfBuild, type IfAddons, type IfItem, type IfOptions, type IfTank } from './ifBuild'

/** 比べる値。項目と、1 回に使う物かできる物の何番目か */
export type Watch = readonly [path: string, of: 'uses' | 'makes', index: number]

export interface IfRig {
  readonly id: string
  readonly rules: readonly string[]
  readonly fixture: BlueprintFixture
  /** 中身の変化を、1 回の量から比べる機械 */
  readonly watch?: Readonly<Record<string, readonly Watch[]>>
  /** 仕事が続く機械の、1 回ごとの変化。動くかどうかを、計算では決められないもの */
  readonly busy?: { readonly pos: Vec3; readonly path: string; readonly each: number }
  readonly entities?: true
  /** レーザーの基部 */
  readonly base?: Vec3
  /** 1 回だけ作って、できた物を比べる */
  readonly crafts?: true
  /** 石工工場の、使う段の数 */
  readonly stages?: number
  /** 300 tick から 700 tick までに、機械が使った物の量を比べる */
  readonly steady?: Readonly<Record<string, readonly Watch[]>>
  /** 作った電気を比べる発電機 */
  readonly gains?: readonly Vec3[]
  readonly checks?: readonly IfCheck[]
}

const IF = (s: string): string => `industrialforegoing:${s}`
const WATER = 'minecraft:water'
const LAVA = 'minecraft:lava'
/** ほかのレシピに使わない物 */
const [SHARD, HEART, SHELL, STAR, EGG] = ['minecraft:echo_shard', 'minecraft:heart_of_the_sea', 'minecraft:nautilus_shell', 'minecraft:nether_star', 'minecraft:dragon_egg']
const fluid = (id: string, amount: number): string => `{Amount:${amount},FluidName:"${id}"}`
const mix = (name: string, input: readonly object[], inputFluid: string, output: object, processingTime: number, outputFluid?: string) => ({ id: `rigs:${name}`, json: { type: IF('dissolution_chamber'), input, inputFluid, output, processingTime, ...(outputFluid ? { outputFluid } : {}) } })

const drill = (name: string, lens: string, output: string, entity = 'minecraft:empty') => ({ id: `rigs:drill_${name}`, json: { type: IF('laser_drill_fluid'), catalyst: { item: IF(lens) }, entity, output, pointer: 0, rarity: [{ depth_min: 0, depth_max: 100, weight: 8, whitelist: {}, blacklist: {} }] } })

/** 試験台のワールドに足すレシピ */
export const TEST_RECIPES = [
  mix('mix', [{ item: SHARD }, { tag: 'rigs:shells' }], fluid(WATER, 100), { item: STAR, count: 2 }, 50, fluid(LAVA, 30)),
  mix('one', [{ item: HEART }], fluid(LAVA, 10), { item: SHELL, count: 1 }, 7),
  drill('water', 'laser_lens5', fluid(WATER, 100)),
  drill('lava', 'laser_lens6', fluid(LAVA, 70), 'minecraft:pig'),
  { id: 'rigs:egg', json: { type: 'minecraft:smelting', ingredient: { item: EGG }, result: SHELL, experience: 0, cookingtime: 200 } },
  { id: 'rigs:star', json: { type: 'minecraft:smelting', ingredient: { item: STAR }, result: SHARD, experience: 0, cookingtime: 50 } },
]
/** 試験台のワールドに足すタグ */
export const TEST_TAGS = { 'rigs:shells': [SHELL, HEART], 'forge:dusts/iron': ['minecraft:gunpowder'], 'forge:dusts/copper': ['minecraft:sugar'] }
/** Modpack を読まないときのための、ゲームにあるレシピとタグ（試験台で使う分だけ） */
const KNOWN = [
  ...[['cobblestone', 0, 0, 1000, 1000], ['netherrack', 250, 200, 250, 400], ['obsidian', 0, 1000, 1000, 1000]].map(([item, waterConsume, lavaConsume, waterNeed, lavaNeed]) => ({ id: IF(`stonework_generate/${item}`), json: { type: IF('stonework_generate'), output: { item: `minecraft:${item}`, count: 1 }, waterConsume, lavaConsume, waterNeed, lavaNeed } })),
  ...[['cobblestone', 'gravel'], ['gravel', 'sand']].map(([a, b]) => ({ id: IF(`crusher/${a}`), json: { type: IF('crusher'), input: { tag: `forge:${a}` }, output: { item: `minecraft:${b}` } } })),
  ...[['cobblestone', 'stone'], ['stone', 'smooth_stone'], ['sand', 'glass'], ['netherrack', 'nether_brick']].map(([a, b]) => ({ id: `minecraft:${b}`, json: { type: 'minecraft:smelting', ingredient: { item: `minecraft:${a}` }, result: `minecraft:${b}` } })),
  { id: 'minecraft:stone_bricks', json: { type: 'minecraft:crafting_shaped', pattern: ['##', '##'], key: { '#': { item: 'minecraft:stone' } }, result: { item: 'minecraft:stone_bricks', count: 4 } } },
  { id: 'minecraft:sandstone', json: { type: 'minecraft:crafting_shaped', pattern: ['##', '##'], key: { '#': { item: 'minecraft:sand' } }, result: { item: 'minecraft:sandstone', count: 1 } } },
  { id: IF('fluid_extractor/default'), json: { type: IF('fluid_extractor'), input: { tag: 'minecraft:logs' }, output: fluid(IF('latex'), 1), result: 'minecraft:air', breakChance: 0.01, defaultRecipe: true } },
  { id: IF('fluid_extractor/acacia'), json: { type: IF('fluid_extractor'), input: { item: 'minecraft:acacia_log' }, output: fluid(IF('latex'), 4), result: 'minecraft:stripped_acacia_log', breakChance: 0.01, defaultRecipe: false } },
  { id: IF('laser_drill_ore/coal'), json: { type: IF('laser_drill_ore'), catalyst: { item: IF('laser_lens15') }, output: { item: 'minecraft:coal_ore' }, rarity: [{ depth_min: 5, depth_max: 132, weight: 10, whitelist: {}, blacklist: {} }] } },
]
export const TEST_BOOK: RecipeBook = {
  recipes: [...TEST_RECIPES, ...KNOWN].map((r) => readRecipe(r.id, r.json)!),
  itemTags: {
    ...TEST_TAGS,
    'forge:cobblestone': ['minecraft:cobblestone'],
    'forge:gravel': ['minecraft:gravel'],
    'forge:mushrooms': ['minecraft:red_mushroom', 'minecraft:brown_mushroom'],
    'forge:raw_materials/iron': ['minecraft:raw_iron'],
    'forge:raw_materials/gold': ['minecraft:raw_gold'],
    'minecraft:sand': ['minecraft:sand'],
    'minecraft:logs': ['minecraft:oak_log', 'minecraft:mangrove_log', 'minecraft:acacia_log'],
  },
  scriptsChangeRecipes: false,
}

const M: Vec3 = [1, 1, 1]
const AT = M.join()
function rig(id: string, rules: readonly string[], f: (b: IfBuild) => void, more: Partial<IfRig> = {}): IfRig {
  const build = new IfBuild()
  f(build)
  return { id, rules, fixture: build.fx, ...more }
}

const count = (key: string, slot = 0, inner = ''): string => `${key}${inner}.Items[{Slot:${slot}}].Count`
const amount = (key: string): string => `${key}.Amount`
const RAW = 'forge:raw_materials/iron'

/** 機械 1 台と、その中身。name は規則 */
interface Template {
  readonly id: string
  readonly name?: string
  readonly rule: string
  readonly options: IfOptions
  readonly watch: readonly Watch[]
  /** まわりに置くもの */
  readonly around?: (b: IfBuild) => void
}
const around4 = (b: IfBuild): void => void ([[0, 1, 1], [2, 1, 1]] as Vec3[]).forEach((p) => b.block(p, WATER, { level: '0' }))

export const TEMPLATES: readonly Template[] = [
  { id: 'dissolution_chamber', rule: 'IF-DISSOLUTION', options: { slots: { input: { 1: [SHARD, 60], 4: [HEART, 60] } }, tanks: { inputFluid: [WATER, 8000] } }, watch: [[amount('inputFluid'), 'uses', 2], ['output', 'makes', 0], [amount('outputFluid'), 'makes', 1], [count('input', 1, '.Inventory'), 'uses', 0]] },
  { id: 'dissolution_chamber', name: 'dissolution-one', rule: 'IF-DISSOLUTION', options: { slots: { input: { 7: [HEART, 50] } }, tanks: { inputFluid: [LAVA, 8000] } }, watch: [[amount('inputFluid'), 'uses', 1], [count('output'), 'makes', 0]] },
  { id: 'latex_processing_unit', rule: 'IF-LATEX', options: { tanks: { latex: [IF('latex'), 16_000], water: [WATER, 16_000] } }, watch: [[amount('latex'), 'uses', 0], [amount('water'), 'uses', 1], [count('output'), 'makes', 0]] },
  { id: 'sewage_composter', rule: 'IF-COMPOSTER', options: { tanks: { sewage: [IF('sewage'), 8000] } }, watch: [[amount('sewage'), 'uses', 0], [count('fertilizerOutput'), 'makes', 0]] },
  { id: 'sludge_refiner', rule: 'IF-SLUDGE', options: { tanks: { sludge: [IF('sludge'), 8000] } }, watch: [[amount('sludge'), 'uses', 0]] },
  { id: 'spores_recreator', rule: 'IF-SPORES', options: { slots: { input: { 1: ['minecraft:red_mushroom', 30] } }, tanks: { tank: [WATER, 1000] } }, watch: [[amount('tank'), 'uses', 1], [count('input', 1), 'uses', 0], [count('output'), 'makes', 0]] },
  { id: 'spores_recreator', name: 'spores-nether', rule: 'IF-SPORES', options: { slots: { input: { 0: ['minecraft:warped_fungus', 30] } }, tanks: { tank: [LAVA, 1000] } }, watch: [[amount('tank'), 'uses', 1], [count('output'), 'makes', 0]] },
  { id: 'resourceful_furnace', rule: 'IF-FURNACE', options: { slots: { input: { 0: [EGG], 1: [STAR], 2: [EGG] } } }, watch: [[count('input', 0), 'uses', 0], [count('input', 1), 'uses', 1], [count('input', 2), 'uses', 2], [count('output', 1), 'makes', 1]] },
  { id: 'resourceful_furnace', name: 'furnace-mixed', rule: 'IF-FURNACE', options: { slots: { input: { 0: ['minecraft:stick'], 2: [STAR] } } }, watch: [[count('input', 2), 'uses', 0], [count('output'), 'makes', 0]] },
  { id: 'washing_factory', rule: 'IF-WASH', options: { slots: { input: { 0: ['minecraft:raw_iron', 60] } }, tanks: { meatInput: [IF('meat'), 8000] } }, watch: [[count('input'), 'uses', 0], [amount('meatInput'), 'uses', 1], [amount('meatOutput'), 'makes', 0]] },
  { id: 'fluid_sieving_machine', rule: 'IF-SIEVE', options: { slots: { sand: { 0: ['minecraft:sand', 60] } }, tanks: { input: [IF('fermented_ore_meat'), 8000, RAW] } }, watch: [[amount('input'), 'uses', 0], [count('sand'), 'uses', 1], [count('output'), 'makes', 0]] },
  { id: 'fermentation_station', rule: 'IF-FERMENT', options: { tanks: { input: [IF('raw_ore_meat'), 4000, RAW] } }, watch: [[amount('input'), 'uses', 0], [amount('output'), 'makes', 0]] },
  { id: 'fermentation_station', name: 'ferment-seal1', rule: 'IF-FERMENT', options: { tanks: { input: [IF('raw_ore_meat'), 4000, RAW] }, data: { seal: nbt.int(1) } }, watch: [[amount('input'), 'uses', 0], [amount('output'), 'makes', 0]] },
  { id: 'fermentation_station', name: 'ferment-seal2', rule: 'IF-FERMENT', options: { tanks: { input: [IF('raw_ore_meat'), 3000, RAW] }, data: { seal: nbt.int(2) } }, watch: [[amount('input'), 'uses', 0], [amount('output'), 'makes', 0]] },
  { id: 'fermentation_station', name: 'ferment-x3', rule: 'IF-FERMENT', options: { tanks: { input: [IF('raw_ore_meat'), 4000, RAW] }, data: { seal: nbt.int(1), production: nbt.int(1) }, addons: { speed: 7 } }, watch: [[amount('input'), 'uses', 0], [amount('output'), 'makes', 0]] },
  { id: 'fermentation_station', name: 'ferment-x4', rule: 'IF-FERMENT', options: { tanks: { input: [IF('raw_ore_meat'), 4000, RAW], catalyst: [IF('pink_slime'), 500] }, data: { seal: nbt.int(1), production: nbt.int(2) }, addons: { speed: 17 } }, watch: [[amount('input'), 'uses', 0], [amount('catalyst'), 'uses', 1], [amount('output'), 'makes', 0]] },
  { id: 'fermentation_station', name: 'ferment-x5', rule: 'IF-FERMENT', options: { tanks: { input: [IF('raw_ore_meat'), 2500, RAW], catalyst: [IF('ether_gas'), 500] }, data: { seal: nbt.int(2), production: nbt.int(3) }, addons: { speed: 40 } }, watch: [[amount('input'), 'uses', 0], [amount('catalyst'), 'uses', 1], [amount('output'), 'makes', 0]] },
  ...Array.from({ length: 16 }, (_, dye): Template => ({
    id: 'dye_mixer',
    name: `dye-${dye}`,
    rule: 'IF-DYE',
    options: { slots: { inputRed: { 0: ['minecraft:red_dye', 64] }, inputGreen: { 0: ['minecraft:green_dye', 64] }, inputBlue: { 0: ['minecraft:blue_dye', 64] } }, data: { dye: nbt.int(dye) } },
    watch: [[count('output'), 'makes', 0]],
  })),
  ...([['cobblestone', [4, 4, 4, 4]], ['netherrack', [4, 4, 4, 4]], ['obsidian', [4, 4, 4, 4]]] as const).map(([name, stages]): Template => ({
    id: 'material_stonework_factory',
    name: `stonework-${name}`,
    rule: 'IF-STONEWORK',
    options: { tanks: { water: [WATER, 2000], lava: [LAVA, 2000] }, data: { generatorRecipe: nbt.string(IF(`stonework_generate/${name}`)), ...Object.fromEntries(['first', 'second', 'third', 'fourth'].map((s, i) => [`${s}RecipeId`, nbt.int(stages[i]!)])) } },
    watch: [[count('inventoryGenerator'), 'makes', 0]],
  })),
  { id: 'enchantment_sorter', rule: 'IF-SORTER', options: { slots: { input: { 0: ['minecraft:stone', 40] } } }, watch: [[count('input'), 'uses', 0]] },
  { id: 'enchantment_sorter', name: 'sorter-book', rule: 'IF-SORTER', options: { slots: { input: { 0: ['minecraft:iron_sword', 1, { Enchantments: nbt.list('compound', [nbt.compound({ id: nbt.string('minecraft:sharpness'), lvl: nbt.int(2) })]) }] } } }, watch: [[count('input'), 'uses', 0]] },
  { id: 'enchantment_factory', rule: 'IF-ENCHANT', options: { slots: { inputFirst: { 0: ['minecraft:iron_sword', 1] } }, tanks: { tank: [IF('essence'), 32_000] } }, watch: [[amount('tank'), 'uses', 0], [count('output'), 'makes', 0]] },
  { id: 'bioreactor', rule: 'IF-BIOREACTOR', options: { slots: { input: { 0: ['minecraft:carrot', 60] } }, tanks: { water: [WATER, 16_000] } }, watch: [[amount('water'), 'uses', 1], [amount('biofuel'), 'makes', 0], [count('input', 0, '.Inventory'), 'uses', 0]] },
  { id: 'bioreactor', name: 'bioreactor-4', rule: 'IF-BIOREACTOR', options: { slots: { input: { 0: ['minecraft:carrot', 60], 2: ['minecraft:potato', 60], 3: ['minecraft:wheat_seeds', 60], 8: ['minecraft:melon_slice', 60] } }, tanks: { water: [WATER, 16_000] } }, watch: [[amount('water'), 'uses', 4], [amount('biofuel'), 'makes', 0]] },
  { id: 'water_condensator', rule: 'IF-CONDENSATOR', options: {}, around: around4, watch: [[amount('water'), 'makes', 0]] },
  { id: 'fluid_extractor', rule: 'IF-EXTRACTOR', options: {}, around: (b) => void b.block([1, 1, 2], 'minecraft:acacia_log', { axis: 'y' }), watch: [[amount('tank'), 'makes', 0]] },
  { id: 'laser_drill', rule: 'IF-LASER', options: {}, around: (b) => void b.machine([1, 1, 3], 'ore_laser_base'), watch: [] },
  { id: 'stasis_chamber', rule: 'IF-WORK-WAIT', options: {}, watch: [] },
]

const WEAK = ['water_condensator', 'fluid_extractor']
const nameOf = (t: Template): string => t.name ?? t.id
/** 電気が来続ける試験台と、始めの電気だけの試験台 */
function pair(t: Template, suffix = '', addons: IfAddons = {}, rules: readonly string[] = []): IfRig[] {
  const o = { ...t.options, addons: { ...t.options.addons, ...addons } }
  const all = [t.rule, ...rules]
  const make = (b: IfBuild, energy: number): void => {
    b.machine(M, t.id, { ...o, energy })
    t.around?.(b)
  }
  return [
    ...(t.id === 'stasis_chamber' ? [] : [rig(`${nameOf(t)}${suffix}-fed`, all, (b) => (b.power([1, 2, 1]), make(b, 0)), { watch: { [AT]: t.watch } })]),
    // 水を集める機械と液体抽出機は、電気がなくても動く
    ...(WEAK.includes(t.id) ? [rig(`${nameOf(t)}${suffix}-weak`, [...all, 'IF-UNPOWERED'], (b) => make(b, 0), { watch: { [AT]: t.watch } })] : [rig(`${nameOf(t)}${suffix}-store`, all, (b) => make(b, 10_000), { watch: { [AT]: t.watch } })]),
  ]
}

export const machineRigs = (): IfRig[] => TEMPLATES.flatMap((t) => pair(t))

/** アドオンの組み合わせ（IF-ADDON） */
export function addonRigs(): IfRig[] {
  const sets: readonly IfAddons[] = [{ speed: 2 }, { speed: 3, efficiency: 0.8 }, { efficiency: 0.9 }, { processing: 3 }, { speed: 2, efficiency: 0.8, processing: 2 }]
  return TEMPLATES.filter((t) => !t.options.addons && !/^(dye-[1-9]|enchantment_factory|sorter)/.test(nameOf(t))).flatMap((t) => sets.flatMap((a, i) => pair(t, `-a${i}`, a, ['IF-ADDON'])))
    // 始めの写しまでに、ためた電気を使い切る
    .filter((r) => !/^(laser_drill|stasis_chamber)-a[134]-store$/.test(r.id))
}

/** 動かない機械（理由ごと） */
export function idleRigs(): IfRig[] {
  const off = (id: string, rule: string, machine: string, o: IfOptions, around?: (b: IfBuild) => void): IfRig =>
    rig(`off-${id}`, [rule], (b) => (b.power([1, 2, 1]).machine(M, machine, o), around?.(b)), { watch: { [AT]: [] } })
  return [
    off('mix-more', 'IF-DISSOLUTION', 'dissolution_chamber', { slots: { input: { 1: [SHARD, 60], 4: [HEART, 60], 5: [HEART, 1] } }, tanks: { inputFluid: [WATER, 8000] } }),
    off('mix-few', 'IF-DISSOLUTION', 'dissolution_chamber', { slots: { input: { 1: [SHARD, 60], 4: [HEART, 60] } }, tanks: { inputFluid: [WATER, 99] } }),
    off('mix-tag', 'IF-DISSOLUTION', 'dissolution_chamber', { slots: { input: { 1: [HEART, 9, { a: nbt.int(1) }] } }, tanks: { inputFluid: [LAVA, 8000] } }),
    off('latex-full', 'IF-OUTPUT', 'latex_processing_unit', { tanks: { latex: [IF('latex'), 16_000], water: [WATER, 16_000] }, slots: { output: Object.fromEntries(Array.from({ length: 9 }, (_, i) => [i, ['minecraft:stone', 64]])) } }),
    off('latex-few', 'IF-LATEX', 'latex_processing_unit', { tanks: { latex: [IF('latex'), 749], water: [WATER, 16_000] } }),
    off('wash-full', 'IF-OUTPUT', 'washing_factory', { slots: { input: { 0: ['minecraft:raw_iron', 60] } }, tanks: { meatInput: [IF('meat'), 8000], meatOutput: [IF('raw_ore_meat'), 7950, RAW] } }),
    off('wash-other', 'IF-OUTPUT', 'washing_factory', { slots: { input: { 0: ['minecraft:raw_iron', 60] } }, tanks: { meatInput: [IF('meat'), 8000], meatOutput: [IF('raw_ore_meat'), 100, 'forge:raw_materials/copper'] } }),
    off('ferment-few', 'IF-FERMENT', 'fermentation_station', { tanks: { input: [IF('raw_ore_meat'), 3999, RAW] } }),
    off('ferment-x4', 'IF-FERMENT', 'fermentation_station', { tanks: { input: [IF('raw_ore_meat'), 4000, RAW], catalyst: [IF('pink_slime'), 79] }, data: { production: nbt.int(2) } }),
    off('dye-few', 'IF-DYE', 'dye_mixer', { slots: { inputRed: { 0: ['minecraft:red_dye', 64] } } }),
    off('stone-dry', 'IF-STONEWORK', 'material_stonework_factory', { tanks: { water: [WATER, 999], lava: [LAVA, 2000] } }),
    off('spores-wet', 'IF-SPORES', 'spores_recreator', { slots: { input: { 0: ['minecraft:warped_fungus', 9] } }, tanks: { tank: [WATER, 1000] } }),
    off('red', 'IF-REDSTONE', 'sludge_refiner', { tanks: { sludge: [IF('sludge'), 8000] }, redstone: 'with_redstone' }),
    off('red2', 'IF-REDSTONE', 'sludge_refiner', { tanks: { sludge: [IF('sludge'), 8000] }, redstone: 'no_redstone' }, (b) => void b.block([0, 1, 1], 'minecraft:redstone_block')),
  ]
}

/** 赤石で動く機械（IF-REDSTONE） */
const redstoneRigs = (): IfRig[] =>
  (['with_redstone', 'no_redstone', 'ignore'] as const).map((redstone) =>
    rig(`red-on-${redstone}`, ['IF-REDSTONE'], (b) => {
      b.power([1, 2, 1]).machine(M, 'sludge_refiner', { tanks: { sludge: [IF('sludge'), 8000] }, redstone })
      if (redstone !== 'no_redstone') b.block([0, 1, 1], 'minecraft:redstone_block')
    }, { watch: { [AT]: [[amount('sludge'), 'uses', 0]] } }),
  )

/** 燃料の全部。時間と、1 tick に作る電気を比べる（IF-MYCELIAL） */
export function fuelRigs(): IfRig[] {
  const { items, foods, potions, containers, enchantments } = KNOWN_FUELS
  const ids = (table: object): string[] => Object.keys(table).map((id) => (id.includes(':') ? id : `minecraft:${id}`))
  const enchanted = (list: readonly (readonly [string, number])[]): NbtTag => nbt.list('compound', list.map(([id, lvl]) => nbt.compound({ id: nbt.string(id), lvl: nbt.int(lvl) })))
  const book = (...list: (readonly [string, number])[]): IfItem => ['minecraft:enchanted_book', 1, { StoredEnchantments: enchanted(list) }]
  const star = (o: Readonly<Record<string, NbtTag>>): NbtTag => nbt.compound(o)
  const fireworks = (flight: number, ...stars: NbtTag[]): IfItem => ['minecraft:firework_rocket', 1, { Fireworks: nbt.compound({ Flight: nbt.byte(flight), Explosions: nbt.list('compound', stars) }) }]
  const plain = (list: readonly string[]): IfItem[] => list.map((id) => [id])
  const special: Readonly<Partial<Record<Mycelial, readonly IfItem[]>>> = {
    furnace: plain(['lava_bucket', 'coal_block', 'dried_kelp_block', 'blaze_rod', 'coal', 'charcoal', 'stick', 'bamboo', 'oak_planks', 'stripped_birch_wood', 'acacia_log'].map((id) => `minecraft:${id}`)),
    culinary: plain(ids(foods)),
    potion: ids(potions).flatMap((p) => ids(containers).map((c): IfItem => [c, 1, { Potion: nbt.string(p) }])),
    disenchantment: [
      ...Object.entries(enchantments).flatMap(([id, [, most]]) => [...new Set([1, most])].map((lvl) => book([`minecraft:${id}`, lvl]))),
      book(['minecraft:sharpness', 3], ['minecraft:mending', 1], ['minecraft:unbreaking', 2]),
      ['minecraft:iron_sword', 1, { Enchantments: enchanted([['minecraft:looting', 2], ['minecraft:fire_aspect', 1]]) }],
    ],
    rocket: [
      fireworks(1),
      fireworks(3),
      ...[0, 1, 2, 3, 4].map((type) => fireworks(2, star({ Type: nbt.byte(type), Colors: nbt.intArray([1, 2, 3]), FadeColors: nbt.intArray([4]) }))),
      fireworks(1, star({ Type: nbt.byte(1), Trail: nbt.byte(1), Colors: nbt.intArray([1]) }), star({ Type: nbt.byte(3), Flicker: nbt.byte(1), Colors: nbt.intArray([1]), FadeColors: nbt.intArray([1, 2]) })),
    ],
    pink: plain(['pink_dye', 'pink_wool', 'pink_tulip', 'pink_petals'].map((id) => `minecraft:${id}`)),
  }
  return MYCELIAL.flatMap((type): IfRig[] => {
    const own: (readonly [IfItem | undefined, IfTank | undefined])[] = isWet(type)
      ? [[type === 'magma' ? ['minecraft:redstone', 4] : [type === 'slimey' ? 'minecraft:slime_ball' : 'minecraft:iron_ingot', 4], [WET[type].fluid, 1000]], ...(type === 'magma' ? [[undefined, [WET.magma.fluid, 1000]] as const] : [])]
      : (special[type] ?? plain(ids(items[type]!))).map((i) => [i, undefined] as const)
    const b = new IfBuild()
    const checks = own.flatMap(([item, tank], i): IfCheck[] => {
      const pos: Vec3 = [(i % 12) * 2, 0, Math.floor(i / 12) * 2]
      b.machine(pos, `mycelial_${type}`, { slots: item ? { [isWet(type) ? 'input_1' : 'input_0']: { 0: item } } : {}, tanks: tank ? { input_0: tank } : {} })
      const [ticks, make] = burnOf(type, item && { id: item[0], count: 1, tag: item[2] ? { type: 'compound', value: new Map(Object.entries(item[2])) } : null }, tank ? { id: tank[0], amount: tank[1], ore: null } : null)!
      return [{ at: 0, pos, path: 'progressBar.MaxProgress', value: ticks }, { at: 0, pos, path: 'powerGeneration', value: make }]
    })
    return own.length === 0 ? [] : [{ id: `fuel-${type}`, rules: ['IF-MYCELIAL', `IF-MYCELIAL-${type.toUpperCase()}`], fixture: b.fx, checks }]
  })
}

const COAL: IfItem = ['minecraft:coal', 64]
/** 発電機と、電気の流れ */
export function powerRigs(): IfRig[] {
  const gen = (b: IfBuild, pos: Vec3, id: string): void =>
    void b.machine(pos, id, id === 'pitiful_generator' ? { slots: { fuel: { 0: COAL } } } : id === 'biofuel_generator' ? { tanks: { biofuel: [IF('biofuel'), 4000] } } : { slots: { input_0: { 0: mycelialOf(id) === 'ender' ? ['minecraft:ender_eye', 16] : ['minecraft:gunpowder', 64] } } })
  const SLUDGE = { tanks: { sludge: [IF('sludge'), 8000] } } as const
  const BIO = { slots: { input: { 0: ['minecraft:carrot', 60] } }, tanks: { water: [WATER, 16_000] } } as const
  const sludge: readonly Watch[] = [[amount('sludge'), 'uses', 0]]
  const bio: readonly Watch[] = [[amount('water'), 'uses', 1]]
  const G: Vec3 = [1, 0, 1]
  return [
    ...['pitiful_generator', 'biofuel_generator', 'mycelial_ender', 'mycelial_explosive'].map((id) => rig(`gen-${id}`, ['IF-GENERATOR'], (b) => gen(b, M, id), { gains: [M] })),
    rig('gen-short-fuel', ['IF-GENERATOR'], (b) => void b.machine(M, 'pitiful_generator', { slots: { fuel: { 0: ['minecraft:stick', 1] } } }), { gains: [M] }),
    rig('gen-bio-few', ['IF-GENERATOR'], (b) => void b.machine(M, 'biofuel_generator', { tanks: { biofuel: [IF('biofuel'), 50] } }), { gains: [M] }),
    rig('gen-full', ['IF-GENERATOR'], (b) => void b.machine(M, 'biofuel_generator', { energy: 999_000, tanks: { biofuel: [IF('biofuel'), 4000] } }), { gains: [M], checks: [{ name: '満ちたあとの燃料', terms: [{ k: 1, pos: M, path: 'biofuel.Amount' }], from: 1, to: 2, change: 0 }] }),
    rig('gen-full-pitiful', ['IF-GENERATOR'], (b) => void b.machine(M, 'pitiful_generator', { energy: 99_990, slots: { fuel: { 0: ['minecraft:stick', 20] } } }), { gains: [M], checks: [{ name: '満ちても減る燃料', terms: [{ k: 1, pos: M, path: 'fuel.Items[{Slot:0}].Count' }], from: 1, to: 2, change: -4 }] }),
    rig('flow-one', ['IF-FLOW'], (b) => (gen(b, G, 'biofuel_generator'), b.machine(M, 'sludge_refiner', SLUDGE)), { watch: { [AT]: sludge } }),
    rig('flow-four', ['IF-FLOW'], (b) => {
      gen(b, M, 'mycelial_explosive')
      for (const p of [[0, 1, 1], [2, 1, 1], [1, 1, 0], [1, 1, 2]] as Vec3[]) b.machine(p, 'sludge_refiner', { ...SLUDGE, energy: 10_000 })
    }, { watch: { '0,1,1': sludge, '2,1,1': sludge, '1,1,0': sludge, '1,1,2': sludge } }),
    rig('flow-stop', ['IF-PROCESS-STOP'], (b) => (gen(b, G, 'pitiful_generator'), b.machine(M, 'sludge_refiner', SLUDGE)), { checks: [0, 1, 2].map((to) => ({ name: '電気の足りない機械の汚泥', terms: [{ k: 1, pos: M, path: amount('sludge') }], to, change: 8000 })) }),
    rig('flow-slow', ['IF-WORK-SLOW'], (b) => (gen(b, G, 'pitiful_generator'), b.machine(M, 'stasis_chamber')), { checks: [{ name: '作る量より多く使う機械の電気', terms: [{ k: 1, pos: M, path: 'energyStorage' }, { k: 1, pos: G, path: 'energyStorage' }], from: 1, to: 2, change: 0, within: 1100 }] }),
    rig('flow-apart', ['IF-FLOW'], (b) => (gen(b, [1, 0, 0], 'biofuel_generator'), b.machine(M, 'sludge_refiner', SLUDGE)), { checks: [{ name: '離れた機械の電気', terms: [{ k: 1, pos: M, path: 'energyStorage' }], to: 2, change: 0 }] }),
    rig('flow-two', ['IF-FLOW'], (b) => (gen(b, G, 'pitiful_generator'), gen(b, [1, 2, 1], 'pitiful_generator'), b.machine(M, 'sludge_refiner', SLUDGE)), { watch: { [AT]: sludge } }),
    // 下の充電器が先に取るので、上の機械には渡らない
    rig('order-charger-first', ['IF-PUSH-ORDER'], (b) => (gen(b, M, 'biofuel_generator'), b.machine([1, 0, 1], 'infinity_charger'), b.machine([1, 2, 1], 'bioreactor', BIO)), { checks: [{ name: '後の機械の電気', terms: [{ k: 1, pos: [1, 2, 1], path: 'energyStorage' }], to: 2, change: 0 }, { name: '充電器の電気', terms: [{ k: 1, pos: [1, 0, 1], path: 'energyStorage.energy' }], from: 1, to: 2, change: 160 * 400 }] }),
    rig('order-charger-last', ['IF-PUSH-ORDER'], (b) => (gen(b, M, 'mycelial_explosive'), b.machine([1, 2, 1], 'infinity_charger'), b.machine([1, 0, 1], 'bioreactor', BIO)), { watch: { '1,0,1': bio } }),
    ...(['mechanical_dirt', 'hydroponic_bed'] as const).flatMap((id) => [
      rig(`share-${id}`, ['IF-SHARE'], (b) => void b.machine([0, 0, 0], id, { energy: 10_000 }).machine([1, 0, 0], id).machine([2, 0, 0], id), { checks: [{ name: '分け合った先の電気', terms: [{ k: 1, pos: [2, 0, 0], path: 'energyStorage' }], to: 0, change: 3000, within: 400 }] }),
      rig(`share-up-${id}`, ['IF-SHARE'], (b) => void b.machine([0, 0, 0], id, { energy: 10_000 }).machine([0, 1, 0], id), { checks: [{ name: '上のブロックの電気', terms: [{ k: 1, pos: [0, 1, 0], path: 'energyStorage' }], to: 1, change: 0 }] }),
    ]),
  ]
}

/** 菌糸リアクター。16 種類の発電機の隣に、電気を受け取る充電器を置く（IF-REACTOR） */
export function reactorRigs(): IfRig[] {
  const fuel: Readonly<Record<Mycelial, IfOptions>> = {
    furnace: { slots: { input_0: { 0: COAL } } }, slimey: { slots: { input_1: { 0: ['minecraft:slime_ball', 64] } }, tanks: { input_0: ['minecraft:milk', 1000] } }, culinary: { slots: { input_0: { 0: ['minecraft:bread', 64] } } },
    potion: { slots: { input_0: { 0: ['minecraft:potion', 1, { Potion: nbt.string('minecraft:long_swiftness') }] } } }, disenchantment: { slots: { input_0: { 0: ['minecraft:enchanted_book', 1, { StoredEnchantments: nbt.list('compound', [nbt.compound({ id: nbt.string('minecraft:mending'), lvl: nbt.int(1) })]) }] } } },
    ender: { slots: { input_0: { 0: ['minecraft:ender_eye', 64] } } }, explosive: { slots: { input_0: { 0: ['minecraft:tnt', 64] } } }, frosty: { slots: { input_0: { 0: ['minecraft:blue_ice', 64] } } }, halitosis: { slots: { input_0: { 0: ['minecraft:dragon_breath', 64] } } },
    magma: { tanks: { input_0: [LAVA, 1000] } }, pink: { slots: { input_0: { 0: ['minecraft:pink_wool', 64] } } }, netherstar: { slots: { input_0: { 0: [STAR, 64] } } }, death: { slots: { input_0: { 0: ['minecraft:bone', 64] } } },
    rocket: { slots: { input_0: { 0: ['minecraft:firework_rocket', 64, { Fireworks: nbt.compound({ Flight: nbt.byte(1) }) }] } } }, crimed: { slots: { input_0: { 0: ['minecraft:shroomlight', 64] } } }, meatallurgic: { slots: { input_1: { 0: ['minecraft:iron_ingot', 64] } }, tanks: { input_0: [IF('meat'), 1000] } },
  }
  const make = (id: string, owner: string, leave: (m: Mycelial) => string | null, works: boolean): IfRig => {
    const R: Vec3 = [8, 1, 4]
    return rig(id, ['IF-REACTOR'], (b) => {
      MYCELIAL.forEach((m, i) => {
        const own = leave(m)
        if (own === null) return
        b.machine([(i % 8) * 2, 1, Math.floor(i / 8) * 2], `mycelial_${m}`, { ...fuel[m], data: { owner: nbt.string(own) } }).machine([(i % 8) * 2, 0, Math.floor(i / 8) * 2], 'infinity_charger')
      })
      b.machine(R, 'mycelial_reactor', { data: { owner: nbt.string(owner) } }).machine([8, 0, 4], 'infinity_charger')
    }, { checks: [{ name: 'リアクターの作った電気', terms: [{ k: 1, pos: [8, 0, 4], path: 'energyStorage.energy' }], from: 0, to: 1, change: works ? 25_000_000 * 200 : 0, within: works ? 25_000_000 * 12 : 0 }] })
  }
  return [make('reactor-all', 'a', () => 'a', true), make('reactor-lack', 'b', (m) => (m === 'frosty' ? null : 'b'), false), make('reactor-other', 'c', (m) => (m === 'pink' ? 'd' : 'c'), false)]
}

/** 向きで相手の位置が変わる機械 */
const facingRigs = (): IfRig[] => {
  const C: Vec3 = [2, 2, 2]
  return [
    ...DIRECTIONS.map((facing) => rig(`range-laser-${facing}`, ['IF-LASER', 'IF-RANGE'], (b) => void b.machine(C, 'laser_drill', { facing, energy: 10_000 }).machine(behind(C, facing, 2), 'ore_laser_base'), { watch: { [C.join()]: [] } })),
    // 基部は、真ん中から 1 マスずれていてもよい
    rig('range-laser-side', ['IF-LASER', 'IF-RANGE'], (b) => void b.machine(C, 'laser_drill', { energy: 10_000 }).machine([1, 1, 5], 'ore_laser_base').machine([1, 3, 3], 'ore_laser_base'), { watch: { [C.join()]: [] } }),
    rig('range-laser-far', ['IF-LASER', 'IF-RANGE'], (b) => void b.machine([2, 3, 2], 'laser_drill', { energy: 10_000 }).machine([2, 1, 4], 'ore_laser_base'), { checks: [{ name: '届かない基部', terms: [{ k: 1, pos: [2, 1, 4], path: 'work.Tick' }], to: 2, change: 0 }, { name: '届かないドリルの電気', terms: [{ k: 1, pos: [2, 3, 2], path: 'energyStorage' }], to: 2, change: 10_000 }] }),
    ...HORIZONTAL_DIRECTIONS.map((facing) => rig(`range-extract-${facing}`, ['IF-EXTRACTOR', 'IF-RANGE'], (b) => void b.machine(C, 'fluid_extractor', { facing }).block(behind(C, facing), 'minecraft:acacia_log', { axis: 'y' }), { watch: { [C.join()]: [[amount('tank'), 'makes', 0]] } })),
    rig('fuel-none', ['IF-MYCELIAL'], (b) => void b.machine(M, 'mycelial_slimey', { slots: { input_1: { 0: ['minecraft:slime_ball', 4] } } }), { checks: [{ name: '液体のない発電機の電気', terms: [{ k: 1, pos: M, path: 'energyStorage' }], to: 2, change: 0 }] }),
  ]
}

/** 仕事をする範囲（IF-RANGE） */
export function rangeRigs(): IfRig[] {
  const inside = ({ from, to }: Box, p: Vec3): boolean => p.every((v, i) => v >= from[i]! && v <= to[i]!)
  const C: Vec3 = [4, 3, 4]
  const rigs: IfRig[] = []
  for (const facing of DIRECTIONS) {
    const back = oppositeDirection(facing)
    const at = addVec3(C, directionVector(back))
    rigs.push(rig(`range-break-${facing}`, ['IF-RANGE'], (b) => {
      b.machine(C, 'block_breaker', { facing, energy: 10_000 })
      for (const d of DIRECTIONS) b.block(addVec3(C, directionVector(d)), 'minecraft:stone')
    }, { checks: DIRECTIONS.map((d) => ({ at: 2, pos: addVec3(C, directionVector(d)), block: d === back ? 'minecraft:air' : 'minecraft:stone' })) }))
    rigs.push(rig(`range-place-${facing}`, ['IF-RANGE'], (b) => void b.machine(C, 'block_placer', { facing, energy: 10_000, slots: { input: { 3: ['minecraft:stone', 5] } } }), { checks: [{ at: 2, pos: at, block: 'minecraft:stone' }] }))
  }
  for (const facing of HORIZONTAL_DIRECTIONS) for (const range of [null, 0, 1]) {
    const box = workArea('behind', C, facing, range)
    const field: Vec3[] = []
    for (let x = 0; x < 9; x++) for (let z = 0; z < 9; z++) if (x !== C[0] || z !== C[2]) field.push([x, C[1], z])
    rigs.push(rig(`range-gather-${facing}-${range ?? 'no'}`, ['IF-RANGE'], (b) => {
      b.machine(C, 'plant_gatherer', { facing, addons: { speed: 30, ...(range === null ? {} : { range }) } }).power([C[0], C[1] + 1, C[2]])
      for (const p of field) b.block([p[0], p[1] - 1, p[2]], 'minecraft:farmland', { moisture: '7' }).block(p, 'minecraft:wheat', { age: '7' })
    }, { checks: field.map((pos) => ({ at: 2, pos, block: inside(box, pos) ? 'minecraft:air' : 'minecraft:wheat' })) }))
  }
  for (const range of [null, 0, 1]) {
    const box = workArea('topUp', C, 'north', range)
    const field: Vec3[] = []
    for (let x = 1; x < 8; x++) for (let z = 1; z < 8; z++) field.push([x, C[1] + 2, z])
    rigs.push(rig(`range-sow-${range ?? 'no'}`, ['IF-RANGE'], (b) => {
      b.machine(C, 'plant_sower', { addons: { speed: 30, ...(range === null ? {} : { range }) }, slots: { input: { 0: ['minecraft:wheat_seeds', 64] } } }).power([C[0], C[1] - 1, C[2]])
      for (const p of field) b.block([p[0], p[1] - 1, p[2]], 'minecraft:farmland', { moisture: '7' })
    }, { checks: field.map((pos) => ({ at: 2, pos, block: inside(box, pos) ? 'minecraft:wheat' : 'minecraft:air' })) }))
  }
  const sea = (id: string, lack: Vec3 | null): IfRig =>
    rig(`fish-${id}`, ['IF-FISHER'], (b) => {
      b.machine([2, 1, 2], 'marine_fisher', { energy: 20_000 }).power([2, 2, 2])
      // 水が流れ出ないように、ガラスで囲む
      for (let x = 0; x < 5; x++) for (let z = 0; z < 5; z++) b.block([x, 0, z], x % 4 === 0 || z % 4 === 0 ? 'minecraft:glass' : lack?.join() === [x, 0, z].join() ? 'minecraft:stone' : WATER, x % 4 === 0 || z % 4 === 0 || lack?.join() === [x, 0, z].join() ? {} : { level: '0' })
    }, { checks: [{ name: '釣りの 1 つ目の枠', terms: [{ k: 1, pos: [2, 1, 2], path: count('output') }], to: 2, change: lack ? 0 : 3, within: lack ? 0 : 2.9 }] })
  return [...rigs, sea('all', null), sea('lack', [1, 0, 3])]
}

/** 自分から押し出す面と、引き込む面（IF-SIDES・IF-PUSH） */
export function pushRigs(): IfRig[] {
  const C: Vec3 = [1, 1, 1]
  const chest = (b: IfBuild, pos: Vec3, items: number): void =>
    void b.block(pos, 'minecraft:barrel', { facing: 'up', open: 'false' }, { id: nbt.string('minecraft:barrel'), Items: nbt.list('compound', items > 0 ? [nbt.compound({ Slot: nbt.byte(0), id: nbt.string('minecraft:stone'), Count: nbt.byte(items) })] : []) })
  const sizes = [4 * 10, 64]
  const rigs: IfRig[] = []
  for (const facing of DIRECTIONS) for (const side of SIDES) {
    const to = addVec3(C, directionVector(directionOf(facing, side)))
    const rest = DIRECTIONS.map((d) => addVec3(C, directionVector(d)))
    const common = { facing, redstone: 'with_redstone' } as const
    rigs.push(rig(`push-${facing}-${side.toLowerCase()}`, ['IF-SIDES', 'IF-PUSH'], (b) => {
      b.machine(C, 'block_breaker', { ...common, slots: { output: { 0: ['minecraft:stone', 64] } }, faces: { output: { [side]: 'PUSH' } } })
      for (const p of rest) chest(b, p, 0)
    }, { checks: rest.flatMap((pos) => [0, 1].map((k) => ({ name: '届いた数', terms: [{ k: 1, pos, path: 'Items[0].Count' }], to: k, change: pos.join() === to.join() ? sizes[k]! : 0, within: pos.join() === to.join() && k === 0 ? 4 : 0 }))) }))
    rigs.push(rig(`pull-${facing}-${side.toLowerCase()}`, ['IF-SIDES', 'IF-PUSH'], (b) => {
      b.machine(C, 'block_placer', { ...common, faces: { input: { [side]: 'PULL' } } })
      for (const p of rest) chest(b, p, 64)
    }, { checks: rest.map((pos) => ({ name: '残った数', terms: [{ k: 1, pos, path: 'Items[0].Count' }], to: 1, change: pos.join() === to.join() ? 0 : 64 })) }))
  }
  rigs.push(rig('push-fluid', ['IF-PUSH'], (b) => {
    b.machine(C, 'water_condensator', { redstone: 'with_redstone', tanks: { water: [WATER, 16_000] }, faces: { water: { TOP: 'PUSH' } } }).machine([1, 2, 1], 'latex_processing_unit', { redstone: 'with_redstone' })
  }, { checks: [{ name: '押し出した液体', terms: [{ k: 1, pos: [1, 2, 1], path: amount('water') }], to: 0, change: 4000, within: 400 }] }))
  return rigs
}

/** 向いている先の反対側 */
const behind = (p: Vec3, facing: Direction, distance = 1): Vec3 => addVec3(p, directionVector(oppositeDirection(facing)).map((v) => v * distance) as unknown as Vec3)

/** 生き物・植物・中の物で動く機械の、1 回の長さと電気（IF-WORK-WAIT・IF-NEEDS） */
export function busyRigs(): IfRig[] {
  const C: Vec3 = [5, 1, 5]
  const mobs = (b: IfBuild, pos: Vec3, id: string, n: number, more: Readonly<Record<string, NbtTag>> = {}): void => {
    if (id !== 'pig' || pos[1] === 1) b.block([pos[0], pos[1] - 1, pos[2]], 'minecraft:stone')
    for (let i = 0; i < n; i++) b.fx.entity(entityNbt(pos, `minecraft:${id}`, nbt.compound({ NoAI: nbt.byte(1), PersistenceRequired: nbt.byte(1), ...more })))
  }
  const field = (b: IfBuild, pos: Vec3, n: number, plant: boolean): void => {
    for (let x = -n; x <= n; x++) for (let z = -n; z <= n; z++) {
      const p: Vec3 = [pos[0] + x, pos[1], pos[2] + z]
      b.block([p[0], p[1] - 1, p[2]], 'minecraft:farmland', { moisture: '7' })
      if (plant) b.block(p, 'minecraft:wheat', { age: '7' })
    }
  }
  const sword: IfItem = ['minecraft:iron_sword', 1]
  const sharp = nbt.list('compound', [nbt.compound({ id: nbt.string('minecraft:sharpness'), lvl: nbt.short(2) })])
  const busyAt = (name: string, id: string, pos: Vec3, each: number, o: IfOptions, around: (b: IfBuild) => void, path = 'energyStorage'): IfRig =>
    rig(`busy-${name}`, ['IF-NEEDS', 'IF-WORK-WAIT'], (b) => (b.machine(pos, id, { energy: 10_000, ...o }), around(b)), { busy: { pos, path, each }, entities: true })
  /** 4 つの向きに置く。around の pos は、機械の後ろ（distance マス先） */
  const busy = (id: string, each: number, o: IfOptions, around: (b: IfBuild, pos: Vec3) => void, distance = 1): IfRig[] =>
    HORIZONTAL_DIRECTIONS.map((facing) => busyAt(`${id}-${facing}`, id, C, each, { ...o, facing }, (b) => around(b, behind(C, facing, distance))))
  const once = (id: string, name: string, used: number, o: IfOptions, around: (b: IfBuild) => void = () => undefined, checks: readonly IfCheck[] = []): IfRig =>
    rig(`once-${name}`, ['IF-NEEDS', ...(id === 'block_placer' ? ['IF-PLACER'] : [])], (b) => (b.machine(M, id, { energy: 10_000, ...o }), around(b)), { checks: [{ name: `${id} の使った電気`, terms: [{ k: 1, pos: M, path: 'energyStorage' }], to: 1, change: (o.energy ?? 10_000) - used }, ...checks] })
  return [
    // 実は 3 回で育ち切る。待ち時間の割合が分かるように、1 回を長くする
    ...busy('plant_fertilizer', -1000, { addons: { efficiency: 5 }, slots: { fertilizer: { 0: [IF('fertilizer'), 64] } } }, (b, p) => void b.block([p[0], p[1] - 1, p[2]], 'minecraft:dirt').block(p, 'minecraft:sweet_berry_bush', { age: '0' })),
    ...busy('plant_gatherer', -400, { addons: { range: 1 } }, (b, p) => field(b, p, 2, true), 3),
    busyAt('plant_sower', 'plant_sower', C, -1, { energy: 10_000, addons: { range: 1 }, slots: { input: { 0: ['minecraft:wheat_seeds', 64] } } }, (b) => (field(b, [5, 3, 5], 2, false), b.power([5, 0, 5])), count('input', 0, '.Inventory')),
    ...busy('mob_crusher', -50, { addons: { efficiency: 3 } }, (b, p) => mobs(b, p, 'pig', 16)),
    ...busy('mob_slaughter_factory', -400, {}, (b, p) => mobs(b, p, 'pig', 8)),
    ...busy('animal_rancher', -400, {}, (b, p) => mobs(b, p, 'sheep', 5)),
    ...busy('animal_baby_separator', -400, {}, (b, p) => mobs(b, p, 'cow', 7, { Age: nbt.int(-20_000) })),
    ...busy('animal_feeder', -400, { slots: { input: { 0: ['minecraft:wheat', 64] } } }, (b, p) => mobs(b, p, 'cow', 8)),
    busyAt('sewer', 'sewer', M, 100, {}, (b) => mobs(b, [1, 2, 1], 'pig', 2), amount('sewage')),
    ...DIRECTIONS.flatMap((facing) => [
      once('fluid_collector', `collect-${facing}`, 1000, { facing }, (b) => void b.block(behind(M, facing), LAVA, { level: '0' }), [{ name: '集めた液体', terms: [{ k: 1, pos: M, path: amount('tank') }], to: 1, change: 1000 }]),
      once('fluid_placer', `pour-${facing}`, 1000, { facing, tanks: { tank: [LAVA, 3000] } }, undefined, [{ at: 1, pos: behind(M, facing), block: LAVA }]),
    ]),
    // 2 つめの枠のブロックは、1 つめを置いた所の下に置く
    once('block_placer', 'place', 0, { slots: { input: { 0: ['minecraft:stone', 9], 1: ['minecraft:dirt', 9] } } }, undefined, [{ at: 1, pos: [1, 1, 2], block: 'minecraft:stone' }, { at: 1, pos: [1, 0, 2], block: 'minecraft:dirt' }]),
    once('block_placer', 'place-low', 0, { energy: 999, slots: { input: { 0: ['minecraft:stone', 9] } } }, undefined, [{ name: '残ったブロック', terms: [{ k: 1, pos: M, path: count('input') }], to: 2, change: 9 }]),
    once('block_breaker', 'break', 1000, {}, (b) => void b.block([1, 1, 2], 'minecraft:stone')),
    once('wither_builder', 'wither', 20_000, { energy: 50_000, slots: { top: { 0: ['minecraft:wither_skeleton_skull', 1], 1: ['minecraft:wither_skeleton_skull', 1] }, middle: { 0: ['minecraft:soul_sand', 1], 1: ['minecraft:soul_sand', 1], 2: ['minecraft:soul_sand', 1] }, bottom: { 0: ['minecraft:soul_sand', 1] } } }, undefined, [{ at: 1, pos: [1, 3, 1], block: 'minecraft:soul_sand' }]),
    once('enchantment_applicator', 'apply', 2000, { slots: { inputFirst: { 0: sword }, inputSecond: { 0: ['minecraft:enchanted_book', 1, { StoredEnchantments: sharp }] } }, tanks: { tank: [IF('essence'), 64_000] } }, undefined, [{ name: '付けた物', terms: [{ k: 1, pos: M, path: count('output') }], to: 1, change: 1 }]),
    once('enchantment_extractor', 'extract', 2000, { slots: { inputEnchantedItem: { 0: ['minecraft:iron_sword', 1, { Enchantments: sharp }] }, inputBook: { 0: ['minecraft:book', 5] } }, data: { extractEnchants: nbt.byte(1) } }, undefined, [{ name: '抜いた物', terms: [{ k: 1, pos: M, path: count('outputEnchantedBook') }], to: 1, change: 1 }]),
    rig('once-brew', ['IF-NEEDS'], (b) => void b.machine(M, 'potion_brewer', { energy: 10_000, slots: { bottleInput: { 0: ['minecraft:glass_bottle', 3] }, blazeInput: { 0: ['minecraft:blaze_powder', 3] } }, tanks: { water: [WATER, 1000] } }), { checks: [{ name: '醸造機の電気', terms: [{ k: 1, pos: M, path: 'energyStorage' }], to: 0, change: 10_000 - 80 * 99, within: 240 }] }),
    ...['mob_duplicator', 'simulated_hydroponic_bed', 'hydroponic_bed'].map((id) => once(id, `none-${id}`, 0, {})),
    ...PASSIVE.map((id) => rig(`red-off-${id}`, ['IF-REDSTONE'], (b) => void b.machine(M, id, { energy: 5000, redstone: 'with_redstone' }), { checks: [{ name: '止まった機械の電気', terms: [{ k: 1, pos: M, path: 'energyStorage' }], to: 2, change: 5000 }] })),
  ]
}
const PASSIVE = ['stasis_chamber', 'mechanical_dirt'] as const

export const ruleRigs = (): IfRig[] => [...machineRigs(), ...idleRigs(), ...redstoneRigs(), ...fuelRigs(), ...powerRigs(), ...busyRigs(), ...reactorRigs(), ...facingRigs(), ...rangeRigs(), ...pushRigs(), ...fluidBaseRigs()]

/** 1 tick に何回も仕事をするドリルと、すぐに終わる基部 */
function laser(b: IfBuild, base: string, o: IfOptions, depth: number, fast: IfAddons = { efficiency: 0.01 }): void {
  b.power([1, 2, 1]).machine(M, 'laser_drill', { energy: 10_000, addons: { speed: 50, processing: 2 } }).machine([1, 1, 3], base, { ...o, addons: fast, data: { miningDepth: nbt.int(depth) } })
}
const BASE: Vec3 = [1, 1, 3]
/** レーザーの基部。鉱石の確率は、Modpack のレシピで比べる（IF-LASER-WEIGHT） */
export const fluidBaseRigs = (): IfRig[] => [
  rig('base-water', ['IF-LASER', 'IF-LASER-FLUID'], (b) => laser(b, 'fluid_laser_base', { slots: { catalyst: { 0: [IF('laser_lens5')] } } }, 50), { base: BASE }),
  rig('base-slow', ['IF-LASER', 'IF-LASER-RATE'], (b) => laser(b, 'fluid_laser_base', { slots: { catalyst: { 0: [IF('laser_lens5')] } } }, 50, {}), { base: BASE }),
  rig('base-pig', ['IF-LASER-FLUID'], (b) => (laser(b, 'fluid_laser_base', { slots: { catalyst: { 0: [IF('laser_lens6')] } } }, 50), b.block([0, 0, 3], 'minecraft:stone').fx.entity(entityNbt([0, 1, 3], 'minecraft:pig', nbt.compound({ NoAI: nbt.byte(1), Health: nbt.float(10) })))), { entities: true, checks: [{ name: '生き物から取った液体', terms: [{ k: 1, pos: BASE, path: amount('output') }], to: 1, change: 70 }] }),
  rig('base-deep', ['IF-LASER-FLUID'], (b) => laser(b, 'fluid_laser_base', { slots: { catalyst: { 0: [IF('laser_lens5')] } } }, 101), { checks: [{ name: '高さの合わない基部', terms: [{ k: 1, pos: BASE, path: amount('output') }], to: 2, change: 0 }] }),
  rig('base-none', ['IF-LASER-FLUID'], (b) => laser(b, 'fluid_laser_base', {}, 50), { checks: [{ name: 'レンズのない基部', terms: [{ k: 1, pos: BASE, path: amount('output') }], to: 2, change: 0 }] }),
]
/** 鉱石の基部。高さとレンズの組み合わせ */
export const oreBaseRigs = (): IfRig[] =>
  [-50, 10, 60, 200].flatMap((depth) =>
    [[], [15], [15, 15, 15], [0, 4, 14, 3, 11, 9]].map((lenses, i) =>
      rig(`ore-${depth}-${i}`, ['IF-LASER-WEIGHT'], (b) => laser(b, 'ore_laser_base', { slots: { lens: Object.fromEntries(lenses.map((l, k) => [k, [IF(`laser_lens${l}`)] as const])) } }, depth), { base: BASE }),
    ),
  )

/** Modpack の溶解室の全部のレシピ（IF-RECIPE-READ） */
export function recipeRigs(book: RecipeBook): IfRig[] {
  const pick = (i: { items: readonly string[]; tags: readonly string[] }): string | undefined => i.items[0] ?? i.tags.flatMap((t) => book.itemTags[t] ?? [])[0]
  return book.recipes.filter((r) => r.type === IF('dissolution_chamber')).flatMap((r, k) => {
    const items = r.ingredients!.map(pick)
    if (items.some((i) => i === undefined)) return []
    return [rig(`recipe-${k}`, ['IF-RECIPE-READ', 'IF-DISSOLUTION'], (b) => b.power([1, 2, 1]).machine(M, 'dissolution_chamber', { slots: { input: Object.fromEntries(items.map((id, i) => [i, [id!] as const])) }, tanks: { inputFluid: [r.fluids![0]!, r.fluidAmount!] } }), { crafts: true })]
  })
}

/** 石工工場の段の組み合わせ。最後の段にたまる物の速さを比べる（IF-STONEWORK-STAGE） */
export function stoneworkRigs(): IfRig[] {
  const stages: readonly (readonly [string, readonly number[]])[] = [
    ['cobblestone', [0]], ['cobblestone', [1]], ['cobblestone', [1, 1]], ['cobblestone', [1, 1, 2]], ['cobblestone', [1, 1, 0]], ['cobblestone', [0, 0]], ['cobblestone', [0, 2]], ['cobblestone', [1, 1, 1]],
    ['cobblestone', [3]], ['netherrack', [0]], ['cobblestone', [0, 3]], ['cobblestone', [0, 2, 2]],
  ]
  // 仕事ができない段があると、その前の段にたまる
  const stop: Readonly<Record<string, number>> = { '111': 2, '3': 0, '03': 1 }
  return stages.map(([id, list]) =>
    rig(`stages-${id}-${list.join('')}`, ['IF-STONEWORK', 'IF-STONEWORK-STAGE'], (b) => b.power([1, 2, 1]).machine(M, 'material_stonework_factory', { addons: { speed: stop[list.join('')] === 0 ? 10 : 30 }, tanks: { water: [WATER, 2000], lava: [LAVA, 2000] }, data: { generatorRecipe: nbt.string(IF(`stonework_generate/${id}`)), ...Object.fromEntries(['first', 'second', 'third', 'fourth'].map((s, i) => [`${s}RecipeId`, nbt.int(list[i] ?? 4)])) } }), { stages: stop[list.join('')] ?? list.length }),
  )
}

const FULL = 10_000
/** 電気が来続けるかが分かるように、電気をためて始める。ためた分は、300 tick までになくなる */
const REFINER = { tanks: { sludge: [IF('sludge'), 8000] }, energy: FULL } as const
const REACTOR_IN = { slots: { input: { 0: ['minecraft:carrot', 60], 1: ['minecraft:potato', 60], 2: ['minecraft:wheat_seeds', 60] } }, tanks: { water: [WATER, 16_000] }, energy: FULL } as const
const USES_SLUDGE: readonly Watch[] = [[amount('sludge'), 'uses', 0]]
const USES_SEEDS: readonly Watch[] = [[count('input', 0, '.Inventory'), 'uses', 0]]
const GENERATORS: Readonly<Record<string, IfOptions>> = {
  pitiful_generator: { slots: { fuel: { 0: ['minecraft:coal', 64] } } },
  biofuel_generator: { tanks: { biofuel: [IF('biofuel'), 4000] } },
  mycelial_ender: { slots: { input_0: { 0: ['minecraft:ender_eye', 16] } } },
  mycelial_explosive: { slots: { input_0: { 0: ['minecraft:tnt', 16] } } },
}

/** 決まった順の、でたらめな数 */
function seeded(seed: number): () => number {
  let a = seed * 0x9e3779b9
  return () => {
    a = (a + 0x6d2b79f5) | 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

/** 発電機と機械を、でたらめに並べる */
export function randomRigs(amountOf: number): IfRig[] {
  return Array.from({ length: amountOf }, (_, k) => {
    const rand = seeded(k + 1)
    const steady: Record<string, readonly Watch[]> = {}
    const ids = Object.keys(GENERATORS)
    return rig(`random-${k}`, ['IF-FLOW', 'IF-PUSH-ORDER'], (b) => {
      b.block([0, 0, 0], 'minecraft:stone')
      for (let y = 1; y <= 3; y++) for (let x = 0; x < 4; x++) for (let z = 0; z < 3; z++) {
        const [at, r] = [[x, y, z] as Vec3, rand()]
        if (r < 0.3) {
          const id = ids[Math.floor(rand() * ids.length)]!
          b.machine(at, id, GENERATORS[id]!)
        } else if (r < 0.55) {
          b.machine(at, 'sludge_refiner', REFINER)
          steady[at.join()] = USES_SLUDGE
        } else if (r < 0.65) {
          b.machine(at, 'bioreactor', REACTOR_IN)
          steady[at.join()] = USES_SEEDS
        } else if (r < 0.68) b.machine(at, 'infinity_charger')
      }
    }, { steady })
  })
}

/** 実際に使う規模の設計図（docs/verification.md「完了の基準」の条件 4） */
export function plantRigs(): IfRig[] {
  const plant = (id: string, f: (b: IfBuild, watch: (pos: Vec3, w: readonly Watch[]) => void) => void, more: Partial<IfRig> = {}): IfRig => {
    const steady: Record<string, readonly Watch[]> = {}
    return rig(`plant-${id}`, ['IF-FLOW'], (b) => f(b, (pos, w) => void (steady[pos.join()] = w)), { steady, ...more })
  }
  const use = (id: string): Template => TEMPLATES.find((t) => nameOf(t) === id)!
  return [
    // バイオ燃料の発電機 8 台の列の、左右と上に、汚泥の精製機
    plant('sludge', (b, watch) => {
      for (let z = 0; z < 8; z++) {
        b.machine([1, 0, z], 'biofuel_generator', GENERATORS.biofuel_generator!)
        for (const p of [[0, 0, z], [2, 0, z], [1, 1, z]] as Vec3[]) {
          b.machine(p, 'sludge_refiner', REFINER)
          watch(p, USES_SLUDGE)
        }
      }
    }),
    // バイオリアクターの 5×5。市松に発電機を置く
    plant('biofuel', (b, watch) => {
      for (let x = 0; x < 5; x++) for (let z = 0; z < 5; z++) {
        if ((x + z) % 2 === 1) b.machine([x, 0, z], 'mycelial_ender', GENERATORS.mycelial_ender!)
        else {
          b.machine([x, 0, z], 'bioreactor', REACTOR_IN)
          watch([x, 0, z], USES_SEEDS)
        }
      }
    }),
    // 1 つの鉱石の基部を囲む、ドリル 4 台
    plant('laser', (b) => {
      const B: Vec3 = [3, 1, 3]
      b.machine(B, 'ore_laser_base', { addons: { efficiency: 0.05 }, data: { miningDepth: nbt.int(20) } })
      for (const facing of HORIZONTAL_DIRECTIONS) {
        const p = addVec3(B, directionVector(facing).map((v) => v * 2) as unknown as Vec3)
        b.machine(p, 'laser_drill', { facing, energy: FULL }).machine([p[0], 2, p[2]], 'mycelial_explosive', GENERATORS.mycelial_explosive!)
      }
    }, { base: [3, 1, 3] }),
    // 種類の違う機械を、強い発電機の両側に並べる
    plant('mixed', (b, watch) => {
      const line = ['latex_processing_unit', 'sewage_composter', 'washing_factory', 'fluid_sieving_machine', 'sludge_refiner', 'bioreactor-4'].map(use)
      line.forEach((t, i) => {
        b.machine([1, 0, i], 'mycelial_explosive', GENERATORS.mycelial_explosive!)
        for (const x of [0, 2]) {
          b.machine([x, 0, i], t.id, { ...t.options, energy: FULL })
          watch([x, 0, i], t.watch.filter(([, of]) => of === 'uses'))
        }
      })
    }),
    // 発電機 1 台で、静止の部屋と、できた物を下へ押し出す精製機を動かす。3 段に積む
    plant('stack', (b, watch) => {
      for (let y = 0; y < 12; y += 4) for (let x = 0; x < 6; x += 3) {
        b.machine([x + 1, y + 2, 1], 'biofuel_generator', GENERATORS.biofuel_generator!).machine([x + 1, y + 2, 0], 'stasis_chamber', { energy: FULL })
        b.machine([x, y + 2, 1], 'sludge_refiner', { ...REFINER, faces: { output: { BOTTOM: 'PUSH' } } }).block([x, y + 1, 1], 'minecraft:chest', { facing: 'north', type: 'single' })
        watch([x, y + 2, 1], USES_SLUDGE)
      }
    }),
  ]
}
