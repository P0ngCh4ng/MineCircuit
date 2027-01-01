// 入れ物の Mod の試験台（docs/containers.md「ゲームと比べる」）。期待値の数と受け取るかは、アプリの計算から作る。
import { nbt, type NbtCompound, type NbtTag } from '../../../src/domain/nbt'
import type { Vec3 } from '../../../src/domain/vec3'
import { findContainers, forgetsItems, packageRoute, readPackage, type TableConfig } from '../../../src/calc/containers/ctContainers'
import { readTrashCan, trashAccepts } from '../../../src/calc/containers/ctTrash'
import { blueprintFixture, type BlueprintFixture } from '../blueprintFixture'

/** 置いてから、生データを写す tick。ホッパーは 8 tick に 1 個動かすので、5 個なら動き終わる */
export const SNAPSHOTS = [200, 260] as const

export type CtCheck = CtValue | CtChange
export interface CtChange {
  readonly from: number
  readonly to: number
  readonly pos: Vec3
  readonly path: string
  readonly change: number
}
export interface CtValue {
  readonly at: number
  readonly pos: Vec3
  readonly path: string
  readonly value: number | string | null
}
export interface CtRig {
  readonly id: string
  readonly rules: readonly string[]
  readonly build: BlueprintFixture
  readonly checks: readonly CtCheck[]
}
export type ItemSpec = readonly [id: string, count: number, tag?: NbtCompound]

export const NAMED = nbt.compound({ display: nbt.compound({ Name: nbt.string('{"text":"A"}') }) })
export const stack = ([id, count, tag]: ItemSpec, slot?: number): NbtCompound =>
  nbt.compound({ ...(slot === undefined ? {} : { Slot: nbt.byte(slot) }), id: nbt.string(id), Count: nbt.byte(count), ...(tag ? { tag } : {}) })
const list = (items: Readonly<Record<number, ItemSpec>>): NbtTag => nbt.list('compound', Object.entries(items).map(([slot, i]) => stack(i, Number(slot))))

export const reinforcedChest = (fx: BlueprintFixture, pos: Vec3, kind: string, props: Record<string, string>, items: Readonly<Record<number, ItemSpec>> = {}): BlueprintFixture =>
  fx.place(pos, `reinfchest:${kind}_chest`, { facing: 'north', type: 'single', waterlogged: 'false', ...props }, nbt.compound({ id: nbt.string(`reinfchest:${kind}_chest`), Items: list(items) }))

const contentsOf = (item: ItemSpec | null, count: number): NbtCompound => nbt.compound({ ...(item ? { stack: stack([item[0], 1, item[2]]) } : {}), realCount: nbt.int(count) })
/** 中身の入ったパッケージの、物としてのデータ */
export const packed = (item: string, count: number): NbtCompound => nbt.compound({ BlockEntityTag: nbt.compound({ PackageContents: contentsOf([item, 1], count) }) })
const STYLE = nbt.compound({ frame: nbt.string('minecraft:oak_log'), inner: nbt.string('minecraft:white_wool'), color: nbt.int(0) })
export const parcel = (fx: BlueprintFixture, pos: Vec3, item: ItemSpec | null, count = 0, sticky?: ItemSpec): BlueprintFixture =>
  fx.place(pos, 'packages:package', { facing: 'north' }, nbt.compound({ id: nbt.string('packages:package'), PackageContents: contentsOf(item, count), PackageStyle: STYLE, StickyStack: stack(sticky ?? ['minecraft:air', 0]) }))
export const maker = (fx: BlueprintFixture, pos: Vec3, items: Readonly<Record<number, ItemSpec>> = {}, version = 1): BlueprintFixture =>
  fx.place(pos, 'packages:package_maker', { facing: 'north', powered: 'false' }, nbt.compound({ id: nbt.string('packages:package_maker'), packages$dataVersion: nbt.int(version), Items: list(items) }))
export const projectTable = (fx: BlueprintFixture, pos: Vec3, items: Readonly<Record<number, ItemSpec>> = {}): BlueprintFixture =>
  fx.place(pos, 'projecttable:projecttable', {}, nbt.compound({ id: nbt.string('projecttable:projecttable_entity'), Items: list(items) }))

export const hopper = (fx: BlueprintFixture, pos: Vec3, item?: ItemSpec, facing = 'down'): BlueprintFixture =>
  fx.place(pos, 'minecraft:hopper', { enabled: 'true', facing }, nbt.compound({ id: nbt.string('minecraft:hopper'), Items: list(item ? { 0: item } : {}) }))
const barrel = (fx: BlueprintFixture, pos: Vec3): BlueprintFixture => fx.place(pos, 'minecraft:barrel', { facing: 'up', open: 'false' }, nbt.compound({ id: nbt.string('minecraft:barrel'), Items: list({}) }))
const chute = (fx: BlueprintFixture, pos: Vec3): BlueprintFixture => fx.place(pos, 'create:chute', { facing: 'down', shape: 'normal', waterlogged: 'false' }, nbt.compound({ id: nbt.string('create:chute') }))

const STONE = 'minecraft:stone'
const DIRT = 'minecraft:dirt'
const AT: Vec3 = [1, 2, 1]
const UP: Vec3 = [1, 3, 1]
const DOWN: Vec3 = [1, 1, 1]
const FLOOR: Vec3 = [1, 0, 1]
const SIDE: Vec3 = [2, 2, 1]
const fresh = blueprintFixture
const check = (pos: Vec3, path: string, value: number | string | null): CtCheck => ({ at: 0, pos, path, value })
const slotIs = (pos: Vec3, slot: number, count: number): CtCheck => check(pos, `Items[{Slot:${slot}b}].Count`, count === 0 ? null : count)
const first = (pos: Vec3, count: number): CtCheck => check(pos, 'Items[0].Count', count === 0 ? null : count)
const rig = (id: string, rules: readonly string[], build: BlueprintFixture, ...checks: readonly CtCheck[]): CtRig => ({ id, rules, build, checks })

function chestRigs(config: TableConfig): CtRig[] {
  const RIGHT: Readonly<Record<string, Vec3>> = { north: [2, 2, 1], east: [1, 2, 2], south: [0, 2, 1], west: [1, 2, 0] }
  return ['copper', 'iron', 'gold', 'diamond', 'netherite'].flatMap((kind) => {
    const size = findContainers(reinforcedChest(fresh(), AT, kind, {}).toBlueprint(), config)[0]!.size
    return [
      rig(`chest-${kind}-last`, ['CT-CHEST-SLOTS'], hopper(reinforcedChest(fresh(), AT, kind, {}, { [size - 1]: [STONE, 5], [size]: [DIRT, 5] }), DOWN), first(DOWN, 5), check(DOWN, 'Items[1].Count', null), check(AT, 'Items[0].Count', null)),
      rig(`chest-${kind}-in`, ['CT-CHEST-SLOTS'], hopper(reinforcedChest(fresh(), AT, kind, {}), UP, [STONE, 5]), slotIs(AT, 0, 5), first(UP, 0)),
      ...Object.entries(RIGHT).map(([facing, right]) => {
        // 左の半分の下にホッパーを置き、右の半分にだけ物を入れる
        const fx = reinforcedChest(reinforcedChest(fresh(), AT, kind, { facing, type: 'left' }), right, kind, { facing, type: 'right' }, { [size - 1]: [STONE, 5] })
        return rig(`chest-${kind}-double-${facing}`, ['CT-CHEST-DOUBLE'], hopper(fx, DOWN), first(DOWN, 5), first(right, 0))
      }),
    ]
  })
}

function packageRigs(): CtRig[] {
  const insert = (id: string, rules: readonly string[], fx: BlueprintFixture, item: string, before: number): CtRig => {
    const contents = readPackage(fx.toBlueprint(), AT)
    const room = packageRoute(AT, contents, item).refused === undefined ? Math.min(5, contents.capacity - before) : 0
    return rig(id, rules, hopper(fx, UP, [item, 5]), check(AT, 'PackageContents.realCount', before + room), first(UP, 5 - room))
  }
  const slime = (fx: BlueprintFixture) => fx.place(SIDE, 'minecraft:slime_block')
  const over = (id: string, item: ItemSpec, count: number): CtRig => {
    const fx = parcel(fresh(), AT, item, count)
    return rig(id, ['CT-PACKAGE-SLOTS', 'CT-PACKAGE-OVER', 'CT-PACKAGE-NEST'], fx, check(AT, 'PackageContents.realCount', Math.min(count, readPackage(fx.toBlueprint(), AT).capacity)))
  }
  const inner = packed(STONE, 3)
  return [
    insert('package-empty', ['CT-PACKAGE-ONE'], parcel(fresh(), AT, null), STONE, 0),
    insert('package-same', ['CT-PACKAGE-ONE'], parcel(fresh(), AT, [STONE, 1], 3), STONE, 3),
    insert('package-other', ['CT-PACKAGE-ONE'], parcel(fresh(), AT, [STONE, 1], 3), DIRT, 3),
    insert('package-tagged', ['CT-PACKAGE-ONE'], parcel(fresh(), AT, [STONE, 1, NAMED], 3), STONE, 3),
    insert('package-nearly-full', ['CT-PACKAGE-SLOTS'], parcel(fresh(), AT, [STONE, 1], 510), STONE, 510),
    insert('package-full', ['CT-PACKAGE-SLOTS'], parcel(fresh(), AT, [STONE, 1], 512), STONE, 512),
    insert('package-sticky-same', ['CT-PACKAGE-STICKY'], slime(parcel(fresh(), AT, null, 0, [STONE, 1])), STONE, 0),
    insert('package-sticky-other', ['CT-PACKAGE-STICKY'], slime(parcel(fresh(), AT, null, 0, [STONE, 1])), DIRT, 0),
    insert('package-sticky-alone', ['CT-PACKAGE-STICKY'], parcel(fresh(), AT, null, 0, [STONE, 1]), DIRT, 0),
    insert('package-in-package', ['CT-PACKAGE-NEST'], parcel(fresh(), AT, null), 'packages:package', 0),
    over('package-over', [STONE, 1], 600),
    over('package-nested-over', ['packages:package', 1, inner], 10),
    over('package-nested-empty', ['packages:package', 1], 10),
    rig('package-hopper-out', ['CT-PACKAGE-ONE'], hopper(parcel(fresh(), AT, [STONE, 1], 5), DOWN), first(DOWN, 5), check(AT, 'PackageContents.realCount', 0)),
    rig('package-chute-out', ['CT-PACKAGE-ONE'], barrel(chute(parcel(fresh(), AT, [STONE, 1], 5), DOWN), FLOOR), first(FLOOR, 5), check(AT, 'PackageContents.realCount', 0)),
  ]
}

function makerRigs(): CtRig[] {
  const all: Readonly<Record<number, ItemSpec>> = { 0: ['minecraft:oak_log', 3], 1: ['minecraft:white_wool', 3], 2: ['minecraft:red_dye', 3], 3: ['minecraft:copper_ingot', 3] }
  const power = (fx: BlueprintFixture) => fx.place(SIDE, 'minecraft:redstone_block')
  const side = (item: string) => hopper(maker(fresh(), AT), SIDE, [item, 5], 'west')
  const top = (item: string) => hopper(maker(fresh(), AT), UP, [item, 5])
  return [
    rig('maker-pulse', ['CT-MAKER-REDSTONE', 'CT-MAKER-SLOTS'], power(maker(fresh(), AT, all)), slotIs(AT, 4, 1), slotIs(AT, 0, 2), slotIs(AT, 1, 2), slotIs(AT, 2, 2), slotIs(AT, 3, 2)),
    rig('maker-idle', ['CT-MAKER-REDSTONE'], maker(fresh(), AT, all), slotIs(AT, 4, 0), slotIs(AT, 0, 3)),
    ...[0, 1, 2, 3].map((slot) => rig(`maker-without-${slot}`, ['CT-MAKER-SLOTS'], power(maker(fresh(), AT, Object.fromEntries(Object.entries(all).filter(([k]) => Number(k) !== slot)))), slotIs(AT, 4, 0))),
    rig('maker-top-block', ['CT-MAKER-SIDES'], top('minecraft:oak_log'), slotIs(AT, 0, 5), slotIs(AT, 1, 0)),
    rig('maker-side-block', ['CT-MAKER-SIDES'], side('minecraft:oak_log'), slotIs(AT, 1, 5), slotIs(AT, 0, 0)),
    rig('maker-top-dye', ['CT-MAKER-SIDES'], top('minecraft:red_dye'), slotIs(AT, 2, 5)),
    rig('maker-side-copper', ['CT-MAKER-SIDES'], side('minecraft:copper_ingot'), slotIs(AT, 3, 5)),
    rig('maker-top-other', ['CT-MAKER-SIDES'], top('minecraft:stick'), first(UP, 5)),
    rig('maker-out', ['CT-MAKER-SIDES'], hopper(maker(fresh(), AT, { ...all, 4: ['packages:package', 2] }), DOWN), first(DOWN, 2), slotIs(AT, 0, 3)),
    rig('maker-old', ['CT-MAKER-SLOTS'], hopper(maker(fresh(), AT, { 3: ['packages:package', 2] }, 0), DOWN), first(DOWN, 2)),
  ]
}

function tableRigs(config: TableConfig): CtRig[] {
  const size = findContainers(projectTable(fresh(), AT).toBlueprint(), config)[0]!.size
  const can = config.open && config.rows > 0
  const last = size - 1
  const topSlot = config.intoGrid ? 0 : 9
  const intoTop = config.open && (config.intoGrid || config.rows > 0)
  return [
    rig('table-top', ['CT-TABLE-CONFIG'], hopper(projectTable(fresh(), AT), UP, [STONE, 5]), slotIs(AT, topSlot, intoTop ? 5 : 0), first(UP, intoTop ? 0 : 5)),
    rig('table-side', ['CT-TABLE-CONFIG'], hopper(projectTable(fresh(), AT), SIDE, [STONE, 5], 'west'), slotIs(AT, 9, can ? 5 : 0), slotIs(AT, 0, 0), first(SIDE, can ? 0 : 5)),
    rig('table-out', ['CT-TABLE-SLOTS'], hopper(projectTable(fresh(), AT, { 0: [DIRT, 4], [last]: [STONE, 5] }), DOWN), first(DOWN, can ? 5 : 0), slotIs(AT, 0, 4)),
    rig('table-size', ['CT-TABLE-SLOTS'], projectTable(fresh(), AT, { [last]: [STONE, 5], [size]: [DIRT, 4] }), slotIs(AT, last, 5), slotIs(AT, size, 0)),
  ]
}

const EAST: Vec3 = [2, 2, 1]
const WEST: Vec3 = [0, 2, 1]
const FULL = 81000
/** ごみ箱。data は設定（絞り込みと上限） */
export const trashCan = (fx: BlueprintFixture, pos: Vec3, kind: string, data: Record<string, NbtTag> = {}): BlueprintFixture =>
  fx.place(pos, `trashcans:${kind}_trash_can`, { waterlogged: 'false' }, nbt.compound({ id: nbt.string(`trashcans:${kind}_trash_can_tile`), data: nbt.compound(data) }))
export const itemFilter = (only: boolean, ...ids: string[]): Record<string, NbtTag> => ({
  ...Object.fromEntries(ids.map((id, i) => [`itemFilter${i}`, stack([id, 1])])),
  itemFilterWhitelist: nbt.byte(only ? 1 : 0),
})
export const fluidFilter = (only: boolean, ...ids: string[]): Record<string, NbtTag> => ({
  ...Object.fromEntries(ids.map((fluid, i) => [`liquidFilter${i}`, nbt.compound({ id: nbt.string('fluid'), filter: nbt.compound({ fluid: nbt.string(fluid) }) })])),
  liquidFilterWhitelist: nbt.byte(only ? 1 : 0),
})
/** 液体タンクからポンプで east のブロックへ水を送る */
export const pumped = (fx: BlueprintFixture): BlueprintFixture =>
  fx
    .place(WEST, 'create:fluid_tank', { bottom: 'true', top: 'true', shape: 'window', light_level: '0' }, nbt.compound({ id: nbt.string('create:fluid_tank'), Size: nbt.int(1), Height: nbt.int(1), TankContent: nbt.compound({ Variant: nbt.compound({ fluid: nbt.string('minecraft:water') }), Amount: nbt.long(BigInt(FULL)) }) }))
    .place(AT, 'create:mechanical_pump', { facing: 'east', waterlogged: 'false' }, nbt.compound({ id: nbt.string('create:mechanical_pump') }))
    .place([1, 2, 2], 'create:cogwheel', { axis: 'x', waterlogged: 'false' }, nbt.compound({ id: nbt.string('create:simple_kinetic') }))
    .place([0, 2, 2], 'create:creative_motor', { facing: 'east', waterlogged: 'false' }, nbt.compound({ id: nbt.string('create:creative_motor'), ScrollValue: nbt.int(-256) }))

function trashRigs(): CtRig[] {
  const item = (id: string, kind: string, data: Record<string, NbtTag>, given = STONE): CtRig => {
    const fx = trashCan(fresh(), AT, kind, data)
    const can = readTrashCan(`trashcans:${kind}_trash_can`, fx.toBlueprint().blockEntityAt(AT))!
    const gone = can.items !== null && trashAccepts(can.items, given)
    return rig(`trash-${id}`, ['CT-TRASH', 'CT-TRASH-FILTER'], hopper(fx, UP, [given, 5]), first(UP, gone ? 0 : 5))
  }
  const fluid = (id: string, kind: string, data: Record<string, NbtTag>): CtRig => {
    const fx = pumped(trashCan(fresh(), EAST, kind, data))
    const can = readTrashCan(`trashcans:${kind}_trash_can`, fx.toBlueprint().blockEntityAt(EAST))!
    const gone = can.fluids !== null && trashAccepts(can.fluids, 'minecraft:water')
    return rig(`trash-${id}`, ['CT-TRASH', 'CT-TRASH-FILTER'], fx, check(WEST, 'TankContent.Amount', gone ? 0 : FULL))
  }
  const energy = (id: string, kind: string, data: Record<string, NbtTag>): CtRig => {
    const fx = trashCan(fresh(), AT, kind, data).place(UP, 'ad_astra:coal_generator', { facing: 'north', lit: 'false' }, nbt.compound({ id: nbt.string('ad_astra:coal_generator'), energy: nbt.long(2000n) }))
    const limit = readTrashCan(`trashcans:${kind}_trash_can`, fx.toBlueprint().blockEntityAt(AT))!.energy
    // 上限があると、1 tick に上限の分だけ減る
    return { id: `trash-${id}`, rules: ['CT-TRASH', 'CT-TRASH-LIMIT'], build: fx, checks: limit === null ? [check(UP, 'energy', 2000)] : limit === Infinity ? [check(UP, 'energy', 0)] : [{ from: 0, to: 1, pos: UP, path: 'energy', change: -limit * (SNAPSHOTS[1] - SNAPSHOTS[0]) }] }
  }
  const limit = (on: boolean, n?: number): Record<string, NbtTag> => ({ useEnergyLimit: nbt.byte(on ? 1 : 0), ...(n === undefined ? {} : { energyLimit: nbt.int(n) }) })
  return [
    item('item', 'item', {}),
    item('ultimate', 'ultimate', {}),
    item('item-into-liquid', 'liquid', {}),
    item('item-into-energy', 'energy', {}),
    item('except', 'item', itemFilter(false, STONE)),
    item('except-other', 'item', itemFilter(false, STONE), DIRT),
    item('only', 'item', itemFilter(true, STONE)),
    item('only-other', 'item', itemFilter(true, STONE), DIRT),
    item('only-empty', 'item', itemFilter(true)),
    item('only-tagged', 'ultimate', { ...itemFilter(true), itemFilter0: stack([STONE, 1, NAMED]) }),
    rig('trash-out', ['CT-TRASH'], hopper(hopper(trashCan(fresh(), AT, 'item'), UP, [STONE, 5]), DOWN), first(UP, 0), first(DOWN, 0)),
    fluid('liquid', 'liquid', {}),
    fluid('liquid-ultimate', 'ultimate', {}),
    fluid('liquid-except', 'liquid', fluidFilter(false, 'minecraft:water')),
    fluid('liquid-except-other', 'liquid', fluidFilter(false, 'minecraft:lava')),
    fluid('liquid-only', 'ultimate', fluidFilter(true, 'minecraft:water')),
    fluid('liquid-only-other', 'liquid', fluidFilter(true, 'minecraft:lava')),
    energy('energy', 'energy', {}),
    energy('energy-ultimate', 'ultimate', {}),
    energy('energy-into-item', 'item', {}),
    energy('energy-limit', 'energy', limit(true, 3)),
    energy('energy-limit-off', 'energy', limit(false, 3)),
  ]
}

const LOOT = 'minecraft:chests/simple_dungeon'
const LOOTR_ENTITY: Readonly<Record<string, string>> = { lootr_trapped_chest: 'special_trapped_loot_chest' }
export const lootr = (fx: BlueprintFixture, pos: Vec3, name: string, items: Readonly<Record<number, ItemSpec>> = {}, table = false): BlueprintFixture => {
  const props: Record<string, string> = name === 'lootr_barrel' ? { facing: 'up', open: 'false' } : name === 'lootr_shulker' ? { facing: 'up' } : { facing: 'north', type: 'single', waterlogged: 'false' }
  return fx.place(pos, `lootr:${name}`, props, nbt.compound({ id: nbt.string(`lootr:${LOOTR_ENTITY[name] ?? name.replace('lootr_', 'special_loot_')}`), Items: list(items), ...(table ? { LootTable: nbt.string(LOOT) } : {}) }))
}

function lootrRigs(): CtRig[] {
  const size = findContainers(lootr(fresh(), AT, 'lootr_chest').toBlueprint(), { rows: 2, open: true, intoGrid: false, fromPack: false })[0]!.size
  const kinds = ['lootr_chest', 'lootr_trapped_chest', 'lootr_barrel', 'lootr_shulker', 'lootr_inventory']
  const vanilla: readonly (readonly [string, Record<string, string>, string])[] = [
    ['chest', { facing: 'north', type: 'single', waterlogged: 'false' }, 'special_loot_chest'],
    ['trapped_chest', { facing: 'north', type: 'single', waterlogged: 'false' }, 'special_trapped_loot_chest'],
    ['barrel', { facing: 'up', open: 'false' }, 'special_loot_barrel'],
    ['shulker_box', { facing: 'up' }, 'special_loot_shulker'],
  ]
  return [
    ...kinds.flatMap((k) => [
      rig(`lootr-${k}-in`, ['CT-LOOTR', 'CT-LOOTR-FORGET'], hopper(lootr(fresh(), AT, k), UP, [STONE, 5]), slotIs(AT, 0, forgetsItems(`lootr:${k}`) ? 0 : 5), first(UP, 0)),
      rig(`lootr-${k}-through`, ['CT-LOOTR'], hopper(hopper(lootr(fresh(), AT, k), UP, [STONE, 5]), DOWN), first(DOWN, 5)),
      rig(`lootr-${k}-last`, ['CT-LOOTR', 'CT-LOOTR-FORGET'], hopper(lootr(fresh(), AT, k, { [size - 1]: [STONE, 5], [size]: [DIRT, 5] }), DOWN), first(DOWN, forgetsItems(`lootr:${k}`) ? 0 : 5)),
      rig(`lootr-${k}-table`, ['CT-LOOTR-LOOT'], hopper(lootr(fresh(), AT, k, {}, true), DOWN), first(DOWN, 0), check(AT, 'LootTable', LOOT)),
    ]),
    ...vanilla.map(([name, props, to]) =>
      rig(`lootr-convert-${name}`, ['CT-LOOTR-CONVERT'], hopper(fresh().place(AT, `minecraft:${name}`, props, nbt.compound({ id: nbt.string(`minecraft:${name}`), LootTable: nbt.string(LOOT) })), DOWN), check(AT, 'id', `lootr:${to}`), first(DOWN, 0)),
    ),
  ]
}

export const computerBlock = (fx: BlueprintFixture, pos: Vec3, name: string, items: Readonly<Record<number, ItemSpec>> = {}): BlueprintFixture =>
  name === 'printer'
    ? fx.place(pos, 'computercraft:printer', { bottom: 'false', facing: 'north', top: 'false' }, nbt.compound({ id: nbt.string('computercraft:printer'), Items: list(items) }))
    : name === 'disk_drive'
      ? fx.place(pos, 'computercraft:disk_drive', { facing: 'north', state: items[0] ? 'invalid' : 'empty' }, nbt.compound({ id: nbt.string('computercraft:disk_drive'), ...(items[0] ? { Item: stack(items[0]) } : {}) }))
      : fx.place(pos, `computercraft:${name}`, { facing: 'north', waterlogged: 'false' }, nbt.compound({ id: nbt.string(`computercraft:${name}`), Items: list(items) }))

function computerRigs(): CtRig[] {
  const INK = 'minecraft:black_dye'
  const PAPER = 'minecraft:paper'
  const into = (name: string, pos: Vec3, item: string, facing: string) => hopper(computerBlock(fresh(), AT, name), pos, [item, 5], facing)
  return [
    rig('printer-top-paper', ['CT-CC-PRINTER'], into('printer', UP, PAPER, 'down'), slotIs(AT, 1, 5), first(UP, 0)),
    rig('printer-top-ink', ['CT-CC-PRINTER'], into('printer', UP, INK, 'down'), slotIs(AT, 0, 0), first(UP, 5)),
    rig('printer-top-other', ['CT-CC-PRINTER'], into('printer', UP, STONE, 'down'), first(UP, 5)),
    rig('printer-side-ink', ['CT-CC-PRINTER'], into('printer', SIDE, INK, 'west'), slotIs(AT, 0, 5), first(SIDE, 0)),
    rig('printer-side-paper', ['CT-CC-PRINTER'], into('printer', SIDE, PAPER, 'west'), first(SIDE, 5)),
    rig('printer-out', ['CT-CC-PRINTER'], hopper(computerBlock(fresh(), AT, 'printer', { 0: [INK, 4], 1: [PAPER, 4], 12: ['computercraft:printed_page', 1] }), DOWN), first(DOWN, 1), slotIs(AT, 0, 4), slotIs(AT, 1, 4)),
    ...['turtle_normal', 'turtle_advanced'].flatMap((t) => [
      rig(`${t}-in`, ['CT-CC-TURTLE'], into(t, UP, STONE, 'down'), slotIs(AT, 0, 5)),
      rig(`${t}-out`, ['CT-CC-TURTLE'], hopper(computerBlock(fresh(), AT, t, { 15: [STONE, 5], 16: [DIRT, 5] }), DOWN), first(DOWN, 5), check(DOWN, 'Items[0].id', STONE)),
    ]),
    rig('drive-in', ['CT-CC-DRIVE'], into('disk_drive', UP, STONE, 'down'), check(AT, 'Item.Count', 5), first(UP, 0)),
    rig('drive-other', ['CT-CC-DRIVE'], hopper(computerBlock(fresh(), AT, 'disk_drive', { 0: [DIRT, 2] }), UP, [STONE, 5]), check(AT, 'Item.Count', 2), first(UP, 5)),
    rig('drive-out', ['CT-CC-DRIVE'], hopper(computerBlock(fresh(), AT, 'disk_drive', { 0: [STONE, 5] }), DOWN), first(DOWN, 5)),
  ]
}

export function containerRigs(config: TableConfig): CtRig[] {
  return [...chestRigs(config), ...packageRigs(), ...makerRigs(), ...tableRigs(config), ...trashRigs(), ...lootrRigs(), ...computerRigs()]
}
