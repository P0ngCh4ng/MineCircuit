// Vinery の試験台（docs/vinery.md「ゲームと比べる」）。期待値は、アプリの計算（1 回ごとの枠の変わり方）から作る。
import { nbt, type NbtTag, type RawNbt } from '../../../src/domain/nbt'
import type { Vec3 } from '../../../src/domain/vec3'
import { greedy, pairs, SHELF_SLOTS, STORAGE_SLOTS, type VnItem, type VnSlots } from '../../../src/calc/vinery/vnBlocks'
import { ovenHeat, runOut, type Machine } from '../../../src/calc/vinery/vnMachines'
import { readRecipe, type RecipeBook } from '../../../src/io/modpack/recipes'
import { blueprintFixture, type BlueprintFixture } from '../blueprintFixture'

/** 置いてから、生データを写す tick */
export const SNAPSHOTS = [20, 60, 300, 700, 1290] as const

const BONE = 'minecraft:bone_block'
const SPONGE = 'minecraft:sponge'
const WET = 'minecraft:wet_sponge'
const ICE = 'minecraft:blue_ice'
const WATER = 'minecraft:water_bucket'
const BOTTLE = 'vinery:wine_bottle'
const BOWL = 'minecraft:bowl'
const COAL = 'minecraft:coal'
const STONE = 'minecraft:stone'

const list = (...ids: string[]) => ids.map((item) => ({ item }))
const oven = (name: string, count: number, ...from: string[]) => ({ id: `rigs:oven_${name}`, json: { type: 'vinery:wood_fired_oven_cooking', ingredients: list(...from), item: `minecraft:${name}`, count, experience: 0 } })
const pot = (name: string, ...from: string[]) => ({ id: `rigs:pot_${name}`, json: { type: 'vinery:pot_cooking', ingredients: list(...from), container: { item: BOWL }, result: { item: `minecraft:${name}` } } })
const wine = (name: string, ...from: string[]) => ({ id: `rigs:wine_${name}`, json: { type: 'vinery:wine_fermentation', ingredients: list(...from), result: { item: `minecraft:${name}` } } })
const meal = (name: string, more: Record<string, unknown>, ...from: string[]) => ({ id: `rigs:meal_${name}`, json: { type: 'farmersdelight:cooking', ingredients: list(...from), cookingtime: 100, result: { item: `minecraft:${name}` }, experience: 0, ...more } })

/** 試験台のワールドに足すレシピ。材料は、ほかのレシピに使わない物だけ */
export const TEST_RECIPES = [
  oven('coal', 1, BONE),
  oven('diamond', 3, SPONGE, SPONGE),
  oven('emerald', 1, WET, ICE, WATER),
  pot('coal', BONE),
  pot('diamond', SPONGE, SPONGE),
  pot('emerald', WET, ICE),
  wine('coal', BONE),
  wine('diamond', SPONGE, SPONGE),
  wine('emerald', WET, ICE, SPONGE),
  meal('lapis_lazuli', { container: { item: BOWL } }, 'minecraft:packed_ice', 'minecraft:packed_ice'),
  meal('redstone', {}, 'minecraft:target'),
]
export const TEST_BOOK: RecipeBook = { recipes: TEST_RECIPES.map((r) => readRecipe(r.id, r.json)!), itemTags: {}, scriptsChangeRecipes: false }

export interface VnCheck {
  readonly at: number
  readonly pos: Vec3
  readonly path: string
  readonly value: number | string | null
}
export interface VnRig {
  readonly id: string
  readonly rules: readonly string[]
  readonly build: BlueprintFixture
  readonly checks: readonly VnCheck[]
}
export type Slots = Readonly<Record<number, readonly [id: string, count: number]>>
type More = Readonly<Record<string, NbtTag>>

const plain = (id: string, slots: Slots, more: More = {}): RawNbt =>
  nbt.compound({ id: nbt.string(id), Items: nbt.list('compound', Object.entries(slots).map(([n, [item, count]]) => nbt.compound({ Slot: nbt.byte(Number(n)), id: nbt.string(item), Count: nbt.byte(count) }))), ...more })

const BLOCKS = {
  oven: { name: 'wood_fired_oven', props: { facing: 'north', lit: 'false' } },
  pot: { name: 'cooking_pot', props: { facing: 'north', cooking: 'false', lit: 'false' } },
  barrel: { name: 'fermentation_barrel', props: { facing: 'north' } },
  press: { name: 'wine_press', props: { facing: 'north' } },
} as const

export const machine = (fx: BlueprintFixture, pos: Vec3, kind: keyof typeof BLOCKS, slots: Slots, more: More = {}): BlueprintFixture =>
  fx.place(pos, `vinery:${BLOCKS[kind].name}`, BLOCKS[kind].props, plain(`vinery:${BLOCKS[kind].name}`, slots, more))
/** 焼く時間の入った、かまどの生データ */
export const TIMED: More = { CookTimeTotal: nbt.short(240) }

/** 物の入る入れ物と棚 */
export function store(fx: BlueprintFixture, pos: Vec3, name: string, slots: Slots = {}): BlueprintFixture {
  const facing = name === 'barrel' || name === 'storage_pot' ? 'up' : 'north'
  const open: Readonly<Record<string, string>> = ['barrel', 'storage_pot', 'wine_rack_3', 'wine_rack_5', 'wine_box'].includes(name) ? { open: 'false' } : {}
  const id = name in SHELF_SLOTS ? 'vinery:storage' : name.startsWith('wine_rack') ? 'vinery:wine_rack_storage' : 'minecraft:barrel'
  return fx.place(pos, `vinery:${name}`, { facing, ...open }, plain(id, slots, name in SHELF_SLOTS ? { size: nbt.int(SHELF_SLOTS[name]!) } : {}))
}
export const heat = (fx: BlueprintFixture, pos: Vec3, id: string, lit: boolean): BlueprintFixture =>
  fx.place(pos, id, id === 'minecraft:campfire' ? { facing: 'north', lit: String(lit), signal_fire: 'false', waterlogged: 'false' } : { facing: 'north', lit: String(lit) }, id === 'vinery:stove' ? undefined : plain(id, {}))

const hopper = (fx: BlueprintFixture, pos: Vec3, slots: Slots = {}, facing = 'down'): BlueprintFixture => fx.place(pos, 'minecraft:hopper', { enabled: 'true', facing }, plain('minecraft:hopper', slots, { TransferCooldown: nbt.int(0) }))

const P: Vec3 = [1, 2, 1]
const UP: Vec3 = [1, 3, 1]
const DOWN: Vec3 = [1, 1, 1]
const SIDE: Vec3 = [2, 2, 1]
const TICKS = { oven: 240, pot: 600, barrel: 50 } as const

export const slotMap = (slots: Slots): VnSlots => new Map(Object.entries(slots).map(([n, [id, count]]) => [Number(n), { id, count }]))

export function vineryRigs(): VnRig[] {
  const at = (t: number, pos: Vec3, path: string, value: VnCheck['value']): VnCheck => ({ at: t, pos, path, value })
  const holds = (t: number, pos: Vec3, n: number, item: VnItem | undefined): VnCheck[] => [at(t, pos, `Items[{Slot:${n}b}].id`, item?.id ?? null), at(t, pos, `Items[{Slot:${n}b}].Count`, item?.count ?? null)]
  const rigs: VnRig[] = []
  const add = (id: string, rules: string, build: BlueprintFixture, checks: readonly VnCheck[]): void => void rigs.push({ id, rules: rules.split(' '), build, checks })
  /** t 番目の写しでの全部の枠。計算で 1 回ずつ進めた値。skip は比べない枠 */
  const after = (kind: Machine, slots: Slots, t: number, limit = Infinity, skip: readonly number[] = []): VnCheck[] => {
    const end = runOut(kind, TEST_BOOK, slotMap(slots), Math.min(limit, Math.floor(SNAPSHOTS[t]! / TICKS[kind])), false).slots
    const size = { oven: 5, pot: 8, barrel: 6 }[kind]
    return Array.from({ length: size }, (_, n) => n).filter((n) => !skip.includes(n)).flatMap((n) => holds(t, P, n, end.get(n)))
  }

  const bake = (id: string, rules: string, slots: Slots, more: More = TIMED): void => {
    const limit = more.CookTimeTotal ? Math.floor(ovenHeat(slotMap(slots), 0) / 240) : 0
    add(`oven-${id}`, rules, machine(blueprintFixture(), P, 'oven', slots, more), [2, 3, 4].flatMap((t) => after('oven', slots, t, limit, [3])))
  }
  const F = { 3: [COAL, 5] } as const
  bake('one', 'VN-OVEN-TICK', { 0: [BONE, 2], ...F })
  bake('many', 'VN-OVEN-TICK VN-OVEN-USE', { 1: [BONE, 9], ...F })
  bake('extra', 'VN-OVEN-RECIPE', { 0: [STONE, 4], 1: [BONE, 4], ...F })
  bake('short', 'VN-OVEN-RECIPE', { 0: [SPONGE, 9], ...F })
  bake('two', 'VN-OVEN-USE', { 0: [SPONGE, 9], 1: [SPONGE, 9], ...F })
  bake('spread', 'VN-OVEN-USE', { 1: [BONE, 9], 2: [BONE, 9], ...F })
  bake('three-same', 'VN-OVEN-USE', { 1: [SPONGE, 9], 2: [SPONGE, 9], ...F })
  bake('leftover', 'VN-OVEN-USE', { 0: [WET, 3], 1: [ICE, 3], 2: [WATER, 1], ...F })
  bake('shuffled', 'VN-OVEN-USE VN-OVEN-RECIPE', { 0: [WATER, 1], 1: [WET, 3], 2: [ICE, 3], ...F })
  bake('full', 'VN-FULL', { 0: [BONE, 9], ...F, 4: [COAL, 64] })
  bake('full-other', 'VN-FULL', { 0: [BONE, 9], ...F, 4: [STONE, 1] })
  bake('over', 'VN-FULL', { 0: [SPONGE, 9], 1: [SPONGE, 9], ...F, 4: ['minecraft:diamond', 62] })
  bake('unset', 'VN-OVEN-TICK', { 0: [BONE, 9], ...F }, {})
  for (const [name, id, n] of [['none', COAL, 0], ['coal-last', COAL, 1], ['stick-3', 'minecraft:stick', 3], ['stick-4', 'minecraft:stick', 4], ['planks-1', 'minecraft:oak_planks', 1], ['planks-2', 'minecraft:oak_planks', 2], ['fence', 'vinery:cherry_fence', 2], ['gate', 'vinery:cherry_fence_gate', 2], ['log', 'vinery:stackable_log', 2], ['cask', 'vinery:fermentation_barrel', 2], ['lava', 'minecraft:lava_bucket', 1]] as const)
    bake(`fuel-${name}`, 'VN-OVEN-FUEL', n > 0 ? { 0: [BONE, 9], 3: [id, n] } : { 0: [BONE, 9] })
  add('oven-fuel-used', 'VN-OVEN-FUEL', machine(blueprintFixture(), P, 'oven', { 0: [BONE, 9], ...F }, TIMED), holds(1, P, 3, { id: COAL, count: 4 }))
  add('oven-fuel-kept', 'VN-OVEN-FUEL', machine(blueprintFixture(), P, 'oven', { ...F }, TIMED), holds(3, P, 3, { id: COAL, count: 5 }))

  const boil = (id: string, rules: string, slots: Slots, under = 'vinery:stove', lit = true): void => {
    const hot = lit && under !== 'minecraft:campfire'
    add(`pot-${id}`, rules, machine(heat(blueprintFixture(), DOWN, under, lit), P, 'pot', slots), [3, 4].flatMap((t) => after('pot', slots, t, hot ? Infinity : 0)))
  }
  const B = { 6: [BOWL, 9] } as const
  for (const under of ['vinery:stove', 'vinery:wood_fired_oven', 'minecraft:smoker', 'farmersdelight:stove', 'minecraft:campfire']) boil(`on-${under.split(':').join('-')}`, 'VN-POT-HEAT VN-POT-TICK', { 0: [BONE, 9], ...B }, under)
  boil('unlit', 'VN-POT-HEAT', { 0: [BONE, 9], ...B }, 'vinery:stove', false)
  add('pot-ground', 'VN-POT-HEAT', machine(blueprintFixture(), P, 'pot', { 0: [BONE, 9], ...B }), holds(4, P, 7, undefined))
  boil('no-bowl', 'VN-POT-VESSEL', { 0: [BONE, 9] })
  boil('wrong-bowl', 'VN-POT-VESSEL', { 0: [BONE, 9], 6: [BOTTLE, 9] })
  boil('one-bowl', 'VN-POT-VESSEL', { 0: [BONE, 9], 6: [BOWL, 1] })
  boil('extra', 'VN-POT-RECIPE', { 0: [STONE, 4], 3: [BONE, 4], ...B })
  boil('spread', 'VN-POT-USE', { 1: [BONE, 9], 2: [BONE, 9], 5: [BONE, 9], ...B })
  boil('two', 'VN-POT-USE', { 0: [SPONGE, 9], 1: [SPONGE, 9], ...B })
  boil('two-spread', 'VN-POT-USE', { 2: [SPONGE, 9], 3: [SPONGE, 9], 4: [SPONGE, 9], ...B })
  boil('full', 'VN-FULL', { 0: [BONE, 9], ...B, 7: [COAL, 64] })
  boil('full-other', 'VN-FULL', { 0: [BONE, 9], ...B, 7: [STONE, 1] })
  // Farmer's Delight のレシピでは、何も作らない
  boil('meal', 'VN-POT-FD', { 0: ['minecraft:packed_ice', 9], 1: ['minecraft:packed_ice', 9], ...B })
  boil('meal-plain', 'VN-POT-FD', { 0: ['minecraft:target', 9] })
  const timer: More = { CookingTime: nbt.int(300) }
  add('pot-time-kept', 'VN-POT-TICK', machine(heat(blueprintFixture(), DOWN, 'vinery:stove', false), P, 'pot', { 0: [BONE, 1], ...B }, timer), [at(1, P, 'CookingTime', 300)])
  add('pot-time-lost', 'VN-POT-TICK', machine(heat(blueprintFixture(), DOWN, 'vinery:stove', true), P, 'pot', { 0: [STONE, 1], ...B }, timer), [at(1, P, 'CookingTime', 0)])

  // 樽は、瓶をホッパーで入れて動かす
  const ferment = (id: string, rules: string, slots: Slots): void => {
    const filled: Slots = { ...slots, 0: [BOTTLE, 5] }
    add(`barrel-${id}`, rules, hopper(machine(blueprintFixture(), P, 'barrel', slots), UP, { 0: [BOTTLE, 5] }), after('barrel', filled, 2))
  }
  ferment('one', 'VN-BARREL-TICK', { 2: [BONE, 9] })
  ferment('two', 'VN-BARREL-USE', { 2: [SPONGE, 9], 3: [SPONGE, 9] })
  ferment('two-far', 'VN-BARREL-USE', { 3: [SPONGE, 9], 5: [SPONGE, 1] })
  ferment('one-slot', 'VN-BARREL-RECIPE', { 2: [SPONGE, 9] })
  ferment('extra', 'VN-BARREL-RECIPE', { 2: [BONE, 9], 3: [STONE, 1] })
  ferment('three', 'VN-BARREL-RECIPE', { 2: [SPONGE, 4], 3: [WET, 4], 5: [ICE, 4] })
  ferment('full', 'VN-FULL', { 1: [COAL, 1], 2: [BONE, 9] })
  const still: Slots = { 0: [BOTTLE, 5], 2: [BONE, 9] }
  add('barrel-placed', 'VN-BARREL-LOAD', machine(blueprintFixture(), P, 'barrel', still), [...holds(4, P, 1, undefined), ...holds(4, P, 2, { id: BONE, count: 9 })])
  add('barrel-no-bottle', 'VN-BARREL-VESSEL', hopper(machine(blueprintFixture(), P, 'barrel', { 2: [BONE, 9] }), UP, { 0: [STONE, 2] }), [...holds(3, P, 1, undefined), ...holds(3, P, 2, { id: BONE, count: 9 })])

  const mash = (id: string, apples: number, slots: Slots = {}): void => {
    const made = (t: number): number => Math.min(apples, Math.floor(SNAPSHOTS[t]! / 72))
    add(`press-${id}`, 'VN-PRESS', machine(blueprintFixture(), P, 'press', { 0: ['minecraft:apple', apples], ...slots }), [3, 4].flatMap((t) => (Object.keys(slots).length > 0 ? holds(t, P, 0, { id: 'minecraft:apple', count: apples }) : [...holds(t, P, 0, apples > made(t) ? { id: 'minecraft:apple', count: apples - made(t) } : undefined), ...holds(t, P, 1, { id: 'vinery:apple_mash', count: made(t) })])))
  }
  mash('few', 5)
  mash('many', 64)
  mash('full', 9, { 1: ['vinery:apple_mash', 64] })
  mash('other', 9, { 1: [STONE, 1] })
  add('press-stone', 'VN-PRESS', machine(blueprintFixture(), P, 'press', { 0: ['minecraft:golden_apple', 3] }), holds(3, P, 0, { id: 'minecraft:golden_apple', count: 3 }))

  // 物の口。どの機械も、番号の若い枠から入り、若い枠から出る
  for (const kind of ['oven', 'pot', 'barrel', 'press'] as const) {
    add(`port-${kind}-up`, 'VN-PORTS', hopper(machine(blueprintFixture(), P, kind, {}), UP, { 0: [COAL, 3] }), holds(1, P, 0, { id: COAL, count: 3 }))
    add(`port-${kind}-side`, 'VN-PORTS', hopper(machine(blueprintFixture(), P, kind, { 0: [STONE, 64] }), SIDE, { 0: [COAL, 3] }, 'west'), holds(1, P, 1, { id: COAL, count: 3 }))
    add(`port-${kind}-down`, 'VN-PORTS', hopper(machine(blueprintFixture(), P, kind, { 0: [STONE, 1], 1: [COAL, 1] }), DOWN), [...holds(1, DOWN, 0, { id: STONE, count: 1 }), ...holds(1, DOWN, 1, { id: COAL, count: 1 })])
  }
  for (const [name, size] of Object.entries(STORAGE_SLOTS)) {
    const full: Slots = Object.fromEntries(Array.from({ length: size - 1 }, (_, n) => [n, [STONE, 64] as const]))
    add(`store-${name}`, 'VN-STORAGE', hopper(store(blueprintFixture(), P, name, full), UP, { 0: [COAL, 1], 1: [BONE, 1] }), [...holds(1, P, size - 1, { id: COAL, count: 1 }), ...holds(1, UP, 1, { id: BONE, count: 1 })])
  }
  for (const name of Object.keys(SHELF_SLOTS)) add(`shelf-${name}`, 'VN-SHELF', hopper(hopper(store(blueprintFixture(), P, name, { 0: [BOTTLE, 1] }), UP, { 0: [COAL, 3] }), DOWN), [...holds(1, UP, 0, { id: COAL, count: 3 }), ...holds(1, P, 0, { id: BOTTLE, count: 1 }), ...holds(1, DOWN, 0, undefined)])
  return rigs
}

/** でたらめな材料を入れた、かまど・鍋・樽（VN-OVEN-USE など）。種を決めて、毎回同じ物にする */
export function randomRigs(count: number): VnRig[] {
  let n = 7
  const next = (limit: number): number => ((n = (Math.imul(n, 1103515245) + 12345) >>> 0) >>> 8) % limit
  const items = [BONE, SPONGE, SPONGE, WET, ICE]
  const rigs: VnRig[] = []
  for (let i = 0; rigs.length < count; i++) {
    const kind = (['oven', 'pot', 'barrel'] as const)[i % 3]!
    const [from, to] = { oven: [0, 2], pot: [0, 5], barrel: [2, 5] }[kind] as [number, number]
    const inputs: Slots = Object.fromEntries(Array.from({ length: to - from + 1 }, (_, k) => k + from).filter(() => next(3) > 0).map((k) => [k, [items[next(items.length)]!, 1 + next(6)] as const]))
    const ids = Object.values(inputs).map(([id]) => id)
    // 合うレシピが 1 つの並びだけを比べる。2 つ以上あると、選ばれるレシピが順で変わる
    const type = { oven: 'vinery:wood_fired_oven_cooking', pot: 'vinery:pot_cooking', barrel: 'vinery:wine_fermentation' }[kind]
    if (TEST_BOOK.recipes.filter((r) => r.type === type && (kind === 'barrel' ? pairs : greedy)(TEST_BOOK, r.ingredients!, ids)).length !== 1) continue
    const t = { oven: 2, pot: 3, barrel: 2 }[kind]
    const bare = blueprintFixture()
    const build =
      kind === 'oven' ? machine(bare, P, kind, { ...inputs, 3: [COAL, 5] }, TIMED) : kind === 'pot' ? machine(heat(bare, DOWN, 'vinery:stove', true), P, kind, { ...inputs, 6: [BOWL, 1] }) : hopper(machine(bare, P, kind, inputs), UP, { 0: [BOTTLE, 1] })
    const start: Slots = { ...inputs, ...(kind === 'oven' ? { 3: [COAL, 5] as const } : kind === 'pot' ? { 6: [BOWL, 1] as const } : { 0: [BOTTLE, 1] as const }) }
    const end = runOut(kind, TEST_BOOK, slotMap(start), 1, false).slots
    const checks = Array.from({ length: to - from + 1 }, (_, k) => k + from).map((k): VnCheck => ({ at: t, pos: P, path: `Items[{Slot:${k}b}].Count`, value: end.get(k)?.count ?? null }))
    rigs.push({ id: `random-${kind}-${i}`, rules: [`VN-${kind.toUpperCase()}-USE`], build, checks })
  }
  return rigs
}
