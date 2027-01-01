// Cooking for Blockheads の試験台（docs/cooking-for-blockheads.md「ゲームと比べる」）。期待値の時間と数は、アプリの計算から作る。
import { nbt, type NbtTag } from '../../../src/domain/nbt'
import type { Vec3 } from '../../../src/domain/vec3'
import { storageSlots, type CbConfig } from '../../../src/calc/cookingforblockheads/cbBlocks'
import { bakes, cookTicks, hasRoom, ovenTicks, readOven, smeltingFor } from '../../../src/calc/cookingforblockheads/cbOven'
import { readRecipe, type RecipeBook } from '../../../src/io/modpack/recipes'
import { blueprintFixture, type BlueprintFixture } from '../blueprintFixture'

/** 置いてから、生データを写す tick */
export const SNAPSHOTS = [20, 60, 320, 640] as const

interface At {
  readonly pos: Vec3
  readonly path: string
}
export type CbCheck = (At & { readonly at: number; readonly value: number | string | null }) | (At & { readonly from: number; readonly to: number; readonly change: number; readonly within?: number })
export interface CbRig {
  readonly id: string
  readonly rules: readonly string[]
  readonly build: BlueprintFixture
  readonly checks: readonly CbCheck[]
}
export type Slots = Readonly<Record<number, readonly [id: string, count: number]>>

const smelt = (from: string, to: string) => readRecipe(`minecraft:${to}_from_${from}`, { type: 'minecraft:smelting', ingredient: { item: `minecraft:${from}` }, result: `minecraft:${to}`, cookingtime: 200 })!
/** 試験台で使う、Minecraft のかまどのレシピ */
export const TEST_BOOK: RecipeBook = { recipes: [smelt('beef', 'cooked_beef'), smelt('potato', 'baked_potato'), smelt('cobblestone', 'stone'), smelt('kelp', 'dried_kelp')], itemTags: {}, scriptsChangeRecipes: false }

const items = (slots: Slots): NbtTag => nbt.list('compound', Object.entries(slots).map(([slot, [id, count]]) => nbt.compound({ Slot: nbt.int(Number(slot)), id: nbt.string(id), Count: nbt.byte(count) })))
const handler = (size: number, slots: Slots): NbtTag => nbt.compound({ Size: nbt.int(size), Items: items(slots) })
const CB = 'cookingforblockheads:'

export interface OvenData {
  readonly slots?: Slots
  readonly burn?: number
  readonly cook?: readonly number[]
  /** 電気の改造を付けて、ためておく電気 */
  readonly energy?: number
}
export const oven = (fx: BlueprintFixture, pos: Vec3, d: OvenData = {}): BlueprintFixture =>
  fx.place(pos, `${CB}oven`, { active: 'false', facing: 'north', powered: String(d.energy !== undefined) }, nbt.compound({
    id: nbt.string(`${CB}oven`),
    ItemHandler: handler(20, d.slots ?? {}),
    BurnTime: nbt.short(d.burn ?? 0),
    CurrentItemBurnTime: nbt.short(d.burn ?? 0),
    CookTimes: nbt.intArray(Array.from({ length: 9 }, (_, i) => d.cook?.[i] ?? 0)),
    HasPowerUpgrade: nbt.byte(d.energy === undefined ? 0 : 1),
    EnergyStored: nbt.int(d.energy ?? 0),
  }))
const PROPS: Readonly<Record<string, Record<string, string>>> = {
  counter: { color: 'white', facing: 'north', flipped: 'false', has_color: 'false' },
  cabinet: { color: 'white', facing: 'north', flipped: 'false', has_color: 'false' },
  sink: { color: 'white', facing: 'north', flipped: 'false', has_color: 'false' },
  fridge: { color: 'white', facing: 'north', flipped: 'false', has_color: 'false', ice_unit: 'false', model: 'small', preservation_chamber: 'false' },
  fruit_basket: { facing: 'north', lowered: 'false' },
  milk_jar: { facing: 'north', lowered: 'false' },
  cow_jar: { facing: 'north', lowered: 'false' },
  cutting_board: { facing: 'north', lowered: 'false' },
  spice_rack: { facing: 'north' },
  tool_rack: { facing: 'north' },
  toaster: { active: 'false', facing: 'north' },
  cooking_table: { color: 'white', facing: 'north', has_color: 'false' },
  corner: { color: 'white', facing: 'north', has_color: 'false' },
  hanging_corner: { color: 'white', facing: 'north', has_color: 'false' },
}
/** 台所のブロック。床と吊り戸棚の角には生データがない */
export const part = (fx: BlueprintFixture, pos: Vec3, name: string, data: Record<string, NbtTag> = {}, props: Record<string, string> = {}): BlueprintFixture =>
  fx.place(pos, CB + name, { ...PROPS[name], ...props }, name.endsWith('_floor') || name === 'hanging_corner' ? undefined : nbt.compound({ id: nbt.string(CB + name), ...data }))
export const store = (fx: BlueprintFixture, pos: Vec3, name: string, size: number, slots: Slots = {}): BlueprintFixture => part(fx, pos, name, { ItemHandler: handler(size, slots) })
export const milk = (amount: number): NbtTag => nbt.compound({ Fluid: nbt.string('balm-fabric:milk'), Amount: nbt.int(amount) })

const hopper = (fx: BlueprintFixture, pos: Vec3, slots: Slots = {}, facing = 'down'): BlueprintFixture =>
  fx.place(pos, 'minecraft:hopper', { enabled: 'true', facing }, nbt.compound({ id: nbt.string('minecraft:hopper'), Items: nbt.list('compound', Object.entries(slots).map(([slot, [id, count]]) => nbt.compound({ Slot: nbt.byte(Number(slot)), id: nbt.string(id), Count: nbt.byte(count) }))) }))

const P: Vec3 = [1, 2, 1]
const UP: Vec3 = [1, 3, 1]
const DOWN: Vec3 = [1, 1, 1]
const SIDE: Vec3 = [2, 2, 1]
const BEEF = 'minecraft:beef'
const STEAK = 'minecraft:cooked_beef'
const COAL = 'minecraft:coal'
const STONE = 'minecraft:stone'

export function cookingRigs(config: CbConfig): CbRig[] {
  const at = (t: number, pos: Vec3, path: string, value: number | string | null): CbCheck => ({ at: t, pos, path, value })
  const slot = (t: number, pos: Vec3, n: number, count: number): CbCheck => at(t, pos, `ItemHandler.Items[{Slot:${n}}].Count`, count === 0 ? null : count)
  const held = (t: number, pos: Vec3, count: number): CbCheck => at(t, pos, 'Items[0].Count', count === 0 ? null : count)
  const moved = (from: number, to: number, path: string, change: number, pos: Vec3 = P, within = 0): CbCheck => ({ from, to, pos, path, change, ...(within ? { within } : {}) })
  const rigs: CbRig[] = []
  const add = (id: string, rules: string, build: BlueprintFixture, ...checks: readonly CbCheck[]): void => void rigs.push({ id, rules: rules.split(' '), build, checks })
  const fresh = blueprintFixture

  // 焼く時間。置いた tick のずれは、残り時間の枠に余りを付けて吸収する
  const ticks = cookTicks(config)
  const fuel = ovenTicks(COAL, config)!
  /** n 回目の写しまでに焼き終わる数。材料は 1 tick に 1 個ずつ焼く枠に入る */
  const bakedBy = (n: number, all: number): number => Math.min(all, Math.floor(SNAPSHOTS[n]! / (ticks + 1)) * 9)
  for (const n of [5, 9, 12, 40]) add(`oven-${n}`, 'CB-OVEN-TICK CB-OVEN-RECIPE', oven(fresh(), P, { slots: { 0: [BEEF, n], 3: [COAL, 5] } }), at(2, P, 'ItemHandler.Items[{Slot:4}].id', STEAK), slot(2, P, 4, bakedBy(2, n)), slot(3, P, 4, bakedBy(3, n)))
  add('oven-three', 'CB-OVEN-TICK', oven(fresh(), P, { slots: { 0: [BEEF, 2], 1: ['minecraft:potato', 2], 2: ['minecraft:kelp', 2], 3: [COAL, 5] } }), slot(2, P, 4, 2), slot(2, P, 5, 2), slot(2, P, 6, 2))
  add('oven-saved', 'CB-OVEN-TICK', oven(fresh(), P, { slots: { 7: [BEEF, 1], 8: [BEEF, 1] }, burn: 500, cook: [ticks - 30, ticks - 50] }), slot(1, P, 4, 2))
  add('oven-done', 'CB-OVEN-TICK', oven(fresh(), P, { slots: { 7: [STEAK, 1] }, cook: [-1] }), slot(0, P, 4, 1), slot(0, P, 7, 0))

  // 燃料。石炭 1 個で焼ける時間
  add('oven-coal', 'CB-OVEN-FUEL', oven(fresh(), P, { slots: { 0: [BEEF, 64], 3: [COAL, 3] } }), slot(0, P, 3, 2), moved(0, 1, 'BurnTime', -(SNAPSHOTS[1] - SNAPSHOTS[0])), at(1, P, 'CurrentItemBurnTime', fuel))
  for (const [name, id] of [['stick', 'minecraft:stick'], ['planks', 'minecraft:oak_planks'], ['rod', 'minecraft:blaze_rod'], ['kelp', 'minecraft:dried_kelp_block'], ['bamboo', 'minecraft:bamboo'], ['coal-block', 'minecraft:coal_block'], ['log', 'minecraft:oak_log']] as const)
    add(`oven-fuel-${name}`, 'CB-OVEN-FUEL', oven(fresh(), P, { slots: { 0: [BEEF, 64], 3: [id, 64] } }), at(1, P, 'CurrentItemBurnTime', ovenTicks(id, config)))
  add('oven-lava', 'CB-OVEN-FUEL', oven(fresh(), P, { slots: { 0: [BEEF, 64], 3: ['minecraft:lava_bucket', 1] } }), at(1, P, 'CurrentItemBurnTime', ovenTicks('minecraft:lava_bucket', config)), at(1, P, 'ItemHandler.Items[{Slot:3}].id', 'minecraft:bucket'))
  add('oven-no-fuel', 'CB-OVEN-FUEL', oven(fresh(), P, { slots: { 0: [BEEF, 5] } }), slot(3, P, 4, 0), slot(3, P, 7, 1))
  add('oven-fuel-kept', 'CB-OVEN-FUEL', oven(fresh(), P, { slots: { 3: [COAL, 5] } }), slot(3, P, 3, 5))

  // できた物の枠。入る枠がないと、焼く枠に残る
  const jam = (id: string, slots: Slots): void => {
    const fx = oven(fresh(), P, { slots: { ...slots, 7: [BEEF, 1] }, burn: 500, cook: [ticks - 30] })
    const room = hasRoom(readOven(fx.toBlueprint().blockEntityAt(P)), STEAK)
    add(id, 'CB-OVEN-FULL', fx, slot(1, P, 7, room ? 0 : 1))
  }
  jam('oven-full', { 4: [STONE, 1], 5: [STONE, 1], 6: [STONE, 1] })
  jam('oven-full-steak', { 4: [STONE, 1], 5: [STONE, 1], 6: [STEAK, 64] })
  jam('oven-room-steak', { 4: [STONE, 1], 5: [STONE, 1], 6: [STEAK, 63] })
  jam('oven-room-empty', { 4: [STONE, 1], 5: [STEAK, 64] })

  // 電気の改造
  const upgraded = (energy: number) => oven(fresh(), P, { slots: { 0: [BEEF, 64] }, energy })
  add('oven-power', 'CB-OVEN-POWER', upgraded(5000), moved(0, 1, 'EnergyStored', -(SNAPSHOTS[1] - SNAPSHOTS[0])), slot(2, P, 4, bakedBy(2, 64)))
  add('oven-power-empty', 'CB-OVEN-POWER', upgraded(0), slot(3, P, 4, 0))
  add('oven-power-idle', 'CB-OVEN-POWER', oven(fresh(), P, { energy: 5000 }), at(3, P, 'EnergyStored', 5000))
  add('oven-power-none', 'CB-OVEN-POWER', oven(fresh(), P, { slots: { 0: [BEEF, 9], 3: [COAL, 1] }, energy: 0 }), slot(2, P, 4, 9))

  // 枠と面。焼けない物は上から入らない
  const into = (id: string, pos: Vec3, facing: string, item: string, n: number, takes: boolean): void =>
    add(id, 'CB-OVEN-PORTS CB-OVEN-RECIPE', hopper(oven(fresh(), P), pos, { 0: [item, 5] }, facing), held(1, pos, takes ? 0 : 5), ...(n === 3 ? [slot(1, P, 3, takes ? 5 : 0)] : []))
  const can = (item: string): boolean => smeltingFor(TEST_BOOK, item).some((r) => bakes(r) !== 'no')
  into('port-top-beef', UP, 'down', BEEF, 0, can(BEEF))
  into('port-top-cobblestone', UP, 'down', 'minecraft:cobblestone', 0, can('minecraft:cobblestone'))
  into('port-top-coal', UP, 'down', COAL, 0, can(COAL))
  into('port-side-coal', SIDE, 'west', COAL, 3, true)
  into('port-side-beef', SIDE, 'west', BEEF, 3, false)
  add('port-bottom', 'CB-OVEN-PORTS', hopper(oven(fresh(), P, { slots: { 0: [BEEF, 5], 3: [COAL, 1], 6: [STEAK, 5], 16: ['minecraft:bucket', 1] } }), DOWN), held(1, DOWN, 5), at(1, DOWN, 'Items[0].id', STEAK), at(1, DOWN, 'Items[1].id', null))

  // 入れ物
  for (const name of ['counter', 'cabinet', 'fridge', 'fruit_basket', 'spice_rack', 'tool_rack']) {
    const size = storageSlots(name, config)!
    add(`store-${name}-in`, 'CB-STORAGE', hopper(store(fresh(), P, name, size), UP, { 0: [STONE, 5] }), slot(1, P, 0, 5), held(1, UP, 0))
    add(`store-${name}-last`, 'CB-STORAGE', hopper(store(fresh(), P, name, size, { [size - 1]: [STONE, 5] }), DOWN), held(1, DOWN, 5))
    add(`store-${name}-size`, 'CB-STORAGE', part(fresh(), P, name), at(0, P, 'ItemHandler.Size', size))
  }
  add('store-fridge-two', 'CB-STORAGE', hopper(part(store(fresh(), UP, 'fridge', 27, { 0: [STONE, 5] }), P, 'fridge'), DOWN), held(1, DOWN, 0))

  // 牛乳・流し・トースター
  const grow = (compressed: boolean): number => Math.trunc(config.milkPerTick * (compressed ? config.compressedMilk : 1))
  add('milk-cow', 'CB-MILK', part(fresh(), P, 'cow_jar'), moved(0, 1, 'FluidTank.Amount', grow(false) * 40))
  add('milk-compressed', 'CB-MILK', part(fresh(), P, 'cow_jar', { CompressedCow: nbt.byte(1) }), moved(0, 1, 'FluidTank.Amount', grow(true) * 40))
  add('milk-full', 'CB-MILK', part(fresh(), P, 'cow_jar', { FluidTank: milk(31_990) }), at(3, P, 'FluidTank.Amount', 32_000))
  add('milk-jar', 'CB-MILK', part(fresh(), P, 'milk_jar', { FluidTank: milk(5000) }), at(3, P, 'FluidTank.Amount', 5000))
  const toaster = (active: boolean, left: number) => part(fresh(), P, 'toaster', { ItemHandler: handler(2, { 0: ['minecraft:bread', 1] }), Active: nbt.byte(active ? 1 : 0), ToastTicks: nbt.int(left) }, { active: String(active) })
  add('toaster-run', 'CB-TOASTER', toaster(true, 1000), moved(0, 1, 'ToastTicks', -40))
  add('toaster-end', 'CB-TOASTER', toaster(true, 30), at(1, P, 'Active', 0), slot(1, P, 0, 0))
  add('toaster-idle', 'CB-TOASTER', toaster(false, 0), slot(3, P, 0, 1))
  add('toaster-hopper', 'CB-TOASTER', hopper(part(fresh(), P, 'toaster'), UP, { 0: ['minecraft:bread', 5] }), held(1, UP, 5))
  return rigs
}
