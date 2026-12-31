// 入れ物の Mod の試験台（docs/containers.md「ゲームと比べる」）。期待値の数と受け取るかは、アプリの計算から作る。
import { nbt, type NbtCompound, type NbtTag } from '../../../src/domain/nbt'
import type { Vec3 } from '../../../src/domain/vec3'
import { findContainers, packageRoute, readPackage, type TableConfig } from '../../../src/calc/containers/ctContainers'
import { blueprintFixture, type BlueprintFixture } from '../blueprintFixture'

/** 置いてから、生データを写す tick。ホッパーは 8 tick に 1 個動かすので、5 個なら動き終わる */
export const SNAPSHOTS = [200] as const

export interface CtCheck {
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

export function containerRigs(config: TableConfig): CtRig[] {
  return [...chestRigs(config), ...packageRigs(), ...makerRigs(), ...tableRigs(config)]
}
