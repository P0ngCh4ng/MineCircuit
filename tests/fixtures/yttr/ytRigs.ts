// Yttr の試験台（docs/yttr.md「ゲームと比べる」。#466）。
import { clockwiseOf } from '../../../src/calc/yttr/ytBlocks'
import { directionVector, HORIZONTAL_DIRECTIONS, oppositeDirection, type Direction } from '../../../src/domain/direction'
import { nbt, type NbtCompound, type NbtTag, type RawNbt } from '../../../src/domain/nbt'
import { addVec3, type Vec3 } from '../../../src/domain/vec3'
import { readRecipe, type RecipeBook } from '../../../src/io/modpack/recipes'
import { blueprintFixture, entityNbt, type BlueprintFixture } from '../blueprintFixture'

/** 生データを写す tick */
export const SNAPSHOTS = [20, 40, 440] as const
const TICKS = SNAPSHOTS[2] - SNAPSHOTS[1]

export type YtCheck =
  | { readonly at: number; readonly pos: Vec3; readonly path: string; readonly value: number | string | null }
  | { readonly from: number; readonly to: number; readonly pos: Vec3; readonly path: string; readonly change: number; readonly within?: number }
  | { readonly at: number; readonly total: readonly Vec3[]; readonly item: string; readonly min: number; readonly max: number }

export interface YtRig {
  readonly id: string
  readonly rules: readonly string[]
  readonly build: BlueprintFixture
  readonly checks: readonly YtCheck[]
  /** エンティティも置く */
  readonly entities?: true
}

const Y = 'yttr:'
const STONE = 'minecraft:stone'
const DIRT = 'minecraft:dirt'
const CAKE = 'minecraft:cake'
const CHEST = 'minecraft:chest'
type Slots = Readonly<Record<number, readonly [id: string, count: number, tag?: NbtCompound]>>

/** 試験台のワールドに足すレシピ。ID の順は、同じ材料のレシピを選ぶ順に関わらない（材料が重ならない） */
export const TEST_RECIPES = [
  { id: 'rigs:spin', json: { type: 'yttr:centrifuging', ingredient: { item: 'minecraft:flint', count: 3 }, results: [{ item: 'minecraft:diamond' }, { item: 'minecraft:emerald', count: 2 }], time: 50 } },
  { id: 'rigs:spin_default', json: { type: 'yttr:centrifuging', ingredient: { item: 'minecraft:brick' }, results: [{ item: 'minecraft:coal' }] } },
  { id: 'rigs:planks', json: { type: 'minecraft:crafting_shapeless', ingredients: [{ item: 'minecraft:feather' }], result: { item: 'minecraft:stick', count: 4 } } },
  { id: 'rigs:honey', json: { type: 'minecraft:crafting_shapeless', ingredients: [{ item: 'minecraft:honey_bottle' }, { item: 'minecraft:feather' }], result: { item: 'minecraft:sugar' } } },
]
export const TEST_BOOK: RecipeBook = { recipes: TEST_RECIPES.map((r) => readRecipe(r.id, r.json)!), itemTags: {}, scriptsChangeRecipes: false }

const stacks = (items: Slots, slot: (n: number) => NbtTag): NbtTag =>
  nbt.list('compound', Object.entries(items).map(([n, [id, count, tag]]) => nbt.compound({ Slot: slot(Number(n)), id: nbt.string(id), Count: nbt.byte(count), ...(tag ? { tag } : {}) })))
export const plain = (id: string, items: Slots = {}): RawNbt => nbt.compound({ id: nbt.string(id), Items: stacks(items, nbt.byte) })
/** Yttr の生データ（枠は整数） */
export const inner = (id: string, items: Slots = {}, more: Readonly<Record<string, NbtTag>> = {}, key = 'Inventory'): RawNbt => nbt.compound({ id: nbt.string(Y + id), [key]: stacks(items, nbt.int), ...more })

export const chest = (fx: BlueprintFixture, pos: Vec3, items: Slots = {}): BlueprintFixture => fx.place(pos, CHEST, { facing: 'north', type: 'single', waterlogged: 'false' }, plain(CHEST, items))
export const hopper = (fx: BlueprintFixture, pos: Vec3, items: Slots = {}, facing = 'down'): BlueprintFixture => fx.place(pos, 'minecraft:hopper', { facing, enabled: 'true' }, plain('minecraft:hopper', items))
export const centrifuge = (fx: BlueprintFixture, pos: Vec3, items: Slots, more: Readonly<Record<string, NbtTag>> = {}): BlueprintFixture => fx.place(pos, `${Y}centrifuge`, { lit: 'false' }, inner('centrifuge', items, more))
export const filler = (fx: BlueprintFixture, pos: Vec3, items: Slots): BlueprintFixture => fx.place(pos, `${Y}can_filler`, { facing: 'north' }, inner('can_filler', items))
export const chute = (fx: BlueprintFixture, pos: Vec3, mode: string): BlueprintFixture => fx.place(pos, `${Y}chute`, { mode, plated: 'false', waterlogged: 'false' }, nbt.compound({ id: nbt.string(`${Y}chute`) }))
export const levitation = (fx: BlueprintFixture, pos: Vec3, obstruction: string, items: Slots): BlueprintFixture => fx.place(pos, `${Y}levitation_chamber`, { obstruction }, inner('levitation_chamber', items))
export const aware = (fx: BlueprintFixture, pos: Vec3, recipe: string | null, items: Slots, facing = 'down'): BlueprintFixture =>
  fx.place(pos, `${Y}aware_hopper`, { facing, blind: 'true' }, inner('aware_hopper', items, recipe ? { Recipe: nbt.string(recipe) } : {}))
export const dsu = (fx: BlueprintFixture, at: Vec3, items: Slots, look: { readonly facing: string; readonly open: string } = { facing: 'north', open: 'false' }): BlueprintFixture => {
  for (let i = 0; i < 8; i++) {
    const [x, y, z] = [i & 1, (i >> 1) & 1, i >> 2]
    fx.place(addVec3(at, [x, y, z]), `${Y}dsu`, { ...look, x: String(x), y: String(y), z: String(z) }, inner('dsu', i === 0 ? items : {}, {}, 'Contents'))
  }
  return fx
}
const FACE = { down: 0, up: 1, north: 2, south: 3, west: 4, east: 5 } as const

/** 仕分け屋。前に source、左右に空のチェスト。額縁は、前の入れ物の上 */
export function sorter(facing: Direction, hand: 'left' | 'right', source: Slots, frame: string | null, more: { readonly goggles?: true; readonly skip?: 'left' | 'right' } = {}): { readonly fx: BlueprintFixture; readonly left: Vec3; readonly right: Vec3 } {
  const at: Vec3 = [3, 0, 3]
  const go = (d: Direction, n = 1, up = 0): Vec3 => addVec3(at, directionVector(d).map((v, i) => v * n + (i === 1 ? up : 0)) as unknown as Vec3)
  const [right, left] = [go(clockwiseOf(facing)), go(oppositeDirection(clockwiseOf(facing)))]
  const fx = chest(blueprintFixture(), go(facing), source).place(at, `${Y}skeletal_sorter`, { facing, main_hand: hand, engoggled: String(more.goggles ?? false), muted: 'true', waterlogged: 'false', east: 'false', west: 'false', north: 'false', south: 'false' })
  if (more.skip !== 'left') chest(fx, left)
  if (more.skip !== 'right') chest(fx, right)
  fx.place(go(facing, 2, 1), STONE)
  if (frame) fx.entity(entityNbt(go(facing, 1, 1), 'minecraft:item_frame', nbt.compound({ Facing: nbt.byte(FACE[oppositeDirection(facing)]), Item: nbt.compound({ id: nbt.string(frame), Count: nbt.byte(1) }) })))
  return { fx, left, right }
}

const at = (pos: Vec3, path: string, value: number | string | null, k = 2): YtCheck => ({ at: k, pos, path, value })
const sum = (pos: Vec3, item: string, min: number, max = min): YtCheck => ({ at: 2, total: [pos], item, min, max })
const change = (pos: Vec3, path: string, n: number, within = 0): YtCheck => ({ from: 1, to: 2, pos, path, change: n, within })
const fresh = blueprintFixture

function machineRigs(): YtRig[] {
  const O: Vec3 = [1, 1, 1]
  const spin = (id: string, rules: readonly string[], items: Slots, checks: readonly YtCheck[], more: Readonly<Record<string, NbtTag>> = {}): YtRig => ({ id: `spin-${id}`, rules, build: centrifuge(fresh(), O, items, more), checks })
  const COAL = ['minecraft:coal', 3] as const
  const FLINT = ['minecraft:flint', 60] as const
  const S = `Inventory[{Slot:0}].Count`
  const fill = (id: string, items: Slots, checks: readonly YtCheck[]): YtRig => ({ id: `fill-${id}`, rules: ['YT-FILLER', 'YT-FILLER-SHOTS'], build: filler(fresh(), O, items), checks })
  const REDSTONE = ['minecraft:redstone', 20] as const
  const GAS = ['yttr:glowing_gas', 20] as const
  const can = (mode: string, shots: number, count = 1) => ['yttr:ammo_can', count, nbt.compound({ Mode: nbt.string(mode), Shots: nbt.int(shots) })] as const
  const shots = (slot: number) => `Inventory[{Slot:${slot}}].tag.Shots`
  return [
    spin('run', ['YT-CENTRIFUGE', 'YT-CENTRIFUGE-FUEL', 'YT-CENTRIFUGE-TICK', 'YT-RECIPE-READ'], { 0: FLINT, 5: COAL }, [change(O, S, (-3 * TICKS) / 50), at(O, 'Inventory[{Slot:1}].Count', Math.floor(SNAPSHOTS[2] / 50)), at(O, 'Inventory[{Slot:5}].Count', 2)]),
    spin('default', ['YT-CENTRIFUGE-TICK', 'YT-RECIPE-READ'], { 0: ['minecraft:brick', 10], 5: COAL }, [change(O, S, -1)]),
    spin('few', ['YT-CENTRIFUGE'], { 0: ['minecraft:flint', 2], 5: COAL }, [at(O, S, 2), at(O, 'Inventory[{Slot:5}].Count', 3)]),
    spin('no-fuel', ['YT-CENTRIFUGE-FUEL'], { 0: FLINT }, [at(O, S, 60), at(O, 'SpinTime', 0)]),
    spin('not-fuel', ['YT-CENTRIFUGE-FUEL'], { 0: FLINT, 5: ['minecraft:cobblestone', 3] }, [at(O, S, 60)]),
    spin('burning', ['YT-CENTRIFUGE-FUEL'], { 0: FLINT }, [change(O, S, (-3 * TICKS) / 50)], { FuelTime: nbt.int(2000), MaxFuelTime: nbt.int(2000) }),
    spin('full', ['YT-CENTRIFUGE-FULL'], { 0: FLINT, 2: ['minecraft:emerald', 63], 5: COAL }, [at(O, S, 60)]),
    spin('fits', ['YT-CENTRIFUGE-FULL'], { 0: ['minecraft:flint', 3], 2: ['minecraft:emerald', 62], 5: COAL }, [at(O, 'Inventory[{Slot:2}].Count', 64)]),
    spin('other', ['YT-CENTRIFUGE-FULL'], { 0: FLINT, 1: [STONE, 1], 5: COAL }, [at(O, S, 60)]),
    // 上のホッパーの物は材料、横のホッパーの物は燃料の枠。下のホッパーが、できた物を全部吸い出す
    {
      id: 'spin-sides',
      rules: ['YT-CENTRIFUGE-SIDES'],
      build: hopper(hopper(hopper(centrifuge(fresh(), O, {}), [1, 2, 1], { 0: ['minecraft:flint', 3] }), [0, 1, 1], { 0: ['minecraft:flint', 2], 1: ['minecraft:coal', 2] }, 'east'), [1, 0, 1]),
      checks: [sum([1, 0, 1], 'minecraft:diamond', 1), sum([1, 0, 1], 'minecraft:emerald', 2), sum([0, 1, 1], 'minecraft:flint', 2), sum([0, 1, 1], 'minecraft:coal', 0)],
    },
    fill('one', { 0: REDSTONE, 1: GAS, 2: can('DAMAGE', 100) }, [change(O, shots(2), (18 * 400) / 60, 18)]),
    fill('empty', { 0: REDSTONE, 1: GAS, 2: ['yttr:empty_ammo_can', 2] }, [at(O, shots(3), 18), at(O, 'Inventory[{Slot:2}].Count', 1), at(O, 'Inventory[{Slot:4}].id', 'minecraft:glass_bottle')]),
    ...([['gunpowder', 'EXPLODE', 2], ['chorus_fruit', 'TELEPORT', 5], ['blaze_powder', 'FIRE', 3], ['glowstone_dust', 'LIGHT', 12]] as const).map(([item, mode, n]) =>
      fill(mode.toLowerCase(), { 0: [`minecraft:${item}`, 1], 1: GAS, 2: ['yttr:empty_ammo_can', 1] }, [at(O, shots(3), n), at(O, 'Inventory[{Slot:3}].tag.Mode', mode)]),
    ),
    fill('void', { 0: ['yttr:void_bucket', 1], 1: GAS, 2: ['yttr:empty_ammo_can', 1] }, [at(O, shots(2), 2), at(O, 'Inventory[{Slot:0}].id', 'minecraft:bucket')]),
    fill('other-mode', { 0: REDSTONE, 1: GAS, 2: can('FIRE', 100) }, [at(O, shots(2), 100)]),
    fill('full', { 0: REDSTONE, 1: GAS, 2: can('DAMAGE', 1024) }, [at(O, shots(2), 1024), at(O, 'Inventory[{Slot:0}].Count', 20)]),
    fill('almost', { 0: REDSTONE, 1: GAS, 2: can('DAMAGE', 1020) }, [at(O, shots(3), 1024)]),
    fill('no-gas', { 0: REDSTONE, 2: can('DAMAGE', 100) }, [at(O, shots(2), 100)]),
    fill('done', { 0: REDSTONE, 1: GAS, 2: can('DAMAGE', 100), 3: can('DAMAGE', 1024) }, [at(O, shots(2), 100)]),
    fill('rest', { 0: REDSTONE, 1: GAS, 2: can('DAMAGE', 100), 4: [STONE, 1] }, [at(O, shots(2), 100)]),
    {
      id: 'fill-sides',
      rules: ['YT-FILLER-SIDES'],
      build: hopper(hopper(hopper(hopper(filler(fresh(), O, {}), [1, 2, 1], { 0: ['yttr:empty_ammo_can', 1] }), [0, 1, 1], { 0: ['minecraft:redstone', 1] }, 'east'), [2, 1, 1], { 0: ['yttr:glowing_gas', 1] }, 'west'), [1, 0, 1]),
      checks: [at([1, 0, 1], 'Items[0].id', 'yttr:ammo_can'), sum([1, 0, 1], 'minecraft:glass_bottle', 1)],
    },
    {
      id: 'void-filter',
      rules: ['YT-VOID-FILTER'],
      build: fresh().place([1, 0, 1], 'minecraft:bedrock').place(O, `${Y}dormant_void_geyser`).place([1, 2, 1], `${Y}void_filter`, { independent: 'true' }, inner('void_filter', {}, { OpTocks: nbt.int(3) })),
      checks: [at([1, 2, 1], 'OpTocks', 3)],
    },
  ]
}

function pathRigs(): YtRig[] {
  const five: Slots = { 0: [DIRT, 5] }
  const H: Vec3 = [1, 3, 1]
  const down = (id: string, modes: readonly string[], below: ((fx: BlueprintFixture) => void) | null, left: number): YtRig => {
    const fx = hopper(fresh(), H, five)
    modes.forEach((m, i) => chute(fx, [1, 2 - i, 1], m))
    below?.(fx)
    const into = below && left === 0 && id !== 'drop'
    return { id: `chute-${id}`, rules: ['YT-CHUTE-MODE', 'YT-CHUTE-PATH'], build: fx, checks: [sum(H, DIRT, left), ...(into ? [sum([1, 0, 1], DIRT, 5)] : [])] }
  }
  const up = (id: string, build: BlueprintFixture, end: Vec3 | null, rules: readonly string[] = ['YT-LEVITATE', 'YT-CHUTE-PATH']): YtRig => ({ id: `lift-${id}`, rules, build, checks: [end ? sum(end, DIRT, 64) : at([1, 0, 1], 'Inventory[{Slot:0}].Count', 64)] })
  const many: Slots = { 0: [DIRT, 64] }
  const hopperRig = (id: string, rules: readonly string[], build: BlueprintFixture, checks: readonly YtCheck[]): YtRig => ({ id, rules, build, checks })
  const special = (fx: BlueprintFixture, pos: Vec3, kind: string, facing: string, items: Slots = {}): BlueprintFixture => fx.place(pos, Y + kind, { facing, enabled: 'true' }, plain(Y + kind, items))
  const M: Vec3 = [1, 1, 1]
  const step = (d: Direction): Vec3 => addVec3(M, directionVector(d))
  const moved = TICKS / 8
  return [
    down('chest', ['pass', 'pass'], (fx) => void chest(fx, [1, 0, 1]), 0),
    down('stone', ['clogged', 'clogged'], (fx) => void fx.place([1, 0, 1], STONE), 5),
    down('depot', ['clogged', 'clogged'], (fx) => void fx.place([1, 0, 1], 'create:depot', { waterlogged: 'false' }, nbt.compound({ id: nbt.string('create:depot') })), 5),
    down('drop', ['pass', 'drop'], null, 0),
    // Create のシュートから入れる
    ...([
      ['chute', (fx) => void chute(chest(fx, [1, 0, 1]), [1, 1, 1], 'pass'), sum([1, 0, 1], DIRT, 25), 'YT-CHUTE-CREATE'],
      ['ssd', (fx) => void fx.place([1, 1, 1], `${Y}ssd`, { facing: 'up' }, inner('ssd', {}, { Slots: nbt.byte(3) })), at([1, 1, 1], 'Inventory[{Slot:0}].Count', 5), 'YT-SSD-CREATE'],
      ['dsu', (fx) => void dsu(fx, [1, 0, 1], {}), at([1, 0, 1], 'Contents[{Slot:0}].Count', null), 'YT-DSU'],
    ] as const satisfies readonly (readonly [string, (fx: BlueprintFixture) => void, YtCheck, string])[]).flatMap(([id, below, check, rule]): YtRig[] => {
      const fx = hopper(fresh(), H, five).place([1, 2, 1], 'create:chute', { facing: 'down', shape: 'normal', waterlogged: 'false' }, nbt.compound({ id: nbt.string('create:chute') }))
      below(fx)
      return [{ id: `create-${id}`, rules: [rule, 'YT-PORTS'], build: fx, checks: [check] }]
    }),
    // 上へ運ぶシュートは、上から入らない
    { id: 'chute-up', rules: ['YT-CHUTE-MODE'], build: hopper(chute(levitation(fresh(), [1, 0, 1], 'chute', {}), [1, 1, 1], 'levitate_clogged'), [1, 2, 1], five), checks: [sum([1, 2, 1], DIRT, 5)] },
    up('chest', chest(levitation(fresh(), [1, 0, 1], 'solid', many), [1, 1, 1]), [1, 1, 1]),
    up('chutes', chest(chute(chute(levitation(fresh(), [1, 0, 1], 'chute', many), [1, 1, 1], 'levitate'), [1, 2, 1], 'levitate_insert'), [1, 3, 1]), [1, 3, 1]),
    up('stone', levitation(fresh(), [1, 0, 1], 'solid', many).place([1, 1, 1], STONE), null),
    { id: 'lift-rate', rules: ['YT-LEVITATE'], build: chest(levitation(fresh(), [1, 0, 1], 'solid', { 0: [DIRT, 64], 1: [DIRT, 64], 2: [DIRT, 64] }), [1, 1, 1]), checks: [{ at: 2, total: [[1, 1, 1]], item: DIRT, min: 86, max: 89 }] },
    ...HORIZONTAL_DIRECTIONS.flatMap((d) => [
      hopperRig(`flopper-${d}`, ['YT-FLOPPER'], chest(chest(special(fresh(), M, 'flopper', d), step(d), { 0: [DIRT, 64] }), [1, 0, 1]), [change([1, 0, 1], 'Items[0].Count', moved, 1)]),
      hopperRig(`dopper-${d}`, ['YT-DOPPER'], chest(chest(chest(special(fresh(), M, 'dopper', d), [1, 2, 1], { 0: [DIRT, 64] }), step(d)), step(oppositeDirection(d))), [
        change(step(d), 'Items[0].Count', moved / 2, 1),
        change(step(oppositeDirection(d)), 'Items[0].Count', moved / 2, 1),
      ]),
    ]),
    // 赤石の信号で止まる。下向きは、どちらも下と上が相手になる
    ...(['down', ...HORIZONTAL_DIRECTIONS] as const).flatMap((d) => {
      const lever = d === 'down' ? step('east') : step(d === 'north' || d === 'south' ? 'east' : 'north')
      const stopped = (kind: string, from: Vec3, to: Vec3): YtRig =>
        hopperRig(`${kind}-off-${d}`, ['YT-FLOPPER', 'YT-DOPPER'], chest(chest(fresh().place(lever, 'minecraft:redstone_block').place(M, Y + kind, { facing: d, enabled: 'false' }, plain(Y + kind)), from, { 0: [DIRT, 64] }), to), [sum(from, DIRT, 64), sum(to, DIRT, 0)])
      return [stopped('flopper', d === 'down' ? [1, 2, 1] : step(d), [1, 0, 1]), stopped('dopper', [1, 2, 1], step(d))]
    }),
    hopperRig('flopper-down', ['YT-FLOPPER'], chest(chest(special(fresh(), M, 'flopper', 'down'), [1, 2, 1], { 0: [DIRT, 64] }), [1, 0, 1]), [sum([1, 2, 1], DIRT, 64), sum([1, 0, 1], DIRT, 0)]),
    // 下向きの dopper は、物を 1 回動かすとゲームが異常終了する（YT-DOPPER-DOWN）。ほかの試験台と一緒に動かせないので、動かす物を入れない
    hopperRig('dopper-down', ['YT-DOPPER-DOWN'], chest(chest(special(fresh(), M, 'dopper', 'down'), [1, 2, 1]), [1, 0, 1]), [sum([1, 0, 1], DIRT, 0)]),
    // 作業机は、ふつうの入れ物と同じに、上から入り下から出る
    ...([['project_table', {}], ['dyed_project_table', { color: 'red' }]] as const).map(([kind, more]) =>
      hopperRig(`table-${kind}`, ['YT-PORTS'], chest(hopper(hopper(fresh(), [1, 3, 1], five).place([1, 2, 1], Y + kind, { facing: 'north', ...more }, inner('project_table')), M), [1, 0, 1]), [sum([1, 0, 1], DIRT, 5)]),
    ),
    hopperRig('flopper-above', ['YT-FLOPPER-ABOVE'], chest(chest(special(fresh(), M, 'flopper', 'north'), [1, 2, 1], five), [1, 0, 1]), [sum([1, 0, 1], DIRT, 5)]),
    hopperRig('flopper-depot', ['YT-INVENTORY'], special(fresh(), M, 'flopper', 'north', five).place([1, 0, 1], 'create:depot', { waterlogged: 'false' }, nbt.compound({ id: nbt.string('create:depot') })), [at(M, 'Items[0].Count', 4)]),
    hopperRig('dopper-one', ['YT-DOPPER-STUCK'], chest(chest(special(fresh(), M, 'dopper', 'north'), [1, 2, 1], Object.fromEntries(Array.from({ length: 27 }, (_, i) => [i, [CAKE, 1] as const]))), step('north')), [sum(step('north'), CAKE, 4)]),
    hopperRig('dopper-lost', ['YT-DOPPER-SAVE'], chest(special(fresh(), M, 'dopper', 'north', five), step('north')), [sum(step('north'), DIRT, 0)]),
    hopperRig('cauldron', ['YT-VOID-CAULDRON'], hopper(fresh(), [1, 1, 1], five).place([1, 0, 1], `${Y}void_cauldron`, {}, nbt.compound({ id: nbt.string(`${Y}void_cauldron`) })), [sum([1, 1, 1], DIRT, 0)]),
    hopperRig('ssd', ['YT-SSD'], hopper(fresh().place([1, 0, 1], `${Y}ssd`, { facing: 'up' }, inner('ssd', {}, { Slots: nbt.byte(3) })), [1, 1, 1], { 0: [DIRT, 64] }), [sum([1, 1, 1], DIRT, 48), at([1, 0, 1], 'Inventory[{Slot:2}].Count', 8)]),
    hopperRig('ssd-all', ['YT-SSD'], hopper(fresh().place([1, 0, 1], `${Y}ssd`, { facing: 'up' }, inner('ssd', { 4: [DIRT, 31] }, { Slots: nbt.byte(8) })), [1, 1, 1], { 0: [DIRT, 40] }), [at([1, 0, 1], 'Inventory[{Slot:4}].Count', 32), at([1, 0, 1], 'Inventory[{Slot:5}].Count', 7)]),
    ...['north', 'east', 'south', 'west'].flatMap((facing) => ['false', 'forced', 'true'].map((open) =>
      hopperRig(`dsu-${facing}-${open}`, ['YT-DSU'], hopper(hopper(dsu(fresh(), [1, 1, 1], { 44: [STONE, 5] }, { facing, open }), [2, 3, 2], five), [2, 0, 2]), [sum([2, 3, 2], DIRT, 5), sum([2, 0, 2], STONE, 5)]),
    )),
    hopperRig('table', ['YT-TABLE'], hopper(fresh().place([1, 1, 1], `${Y}project_table`, {}, inner('project_table', { 26: [STONE, 5] })), [1, 0, 1]), [sum([1, 0, 1], STONE, 5)]),
  ]
}

function handRigs(): YtRig[] {
  const O: Vec3 = [1, 1, 1]
  const FEATHER = ['minecraft:feather', 20] as const
  const aw = (id: string, rules: readonly string[], build: BlueprintFixture, checks: readonly YtCheck[]): YtRig => ({ id: `aware-${id}`, rules, build, checks })
  const sort = (id: string, s: ReturnType<typeof sorter>, left: number, right: number, item = DIRT): YtRig => ({
    id: `sort-${id}`,
    rules: ['YT-SORTER', 'YT-SORTER-FRAME', 'YT-SORTER-TICK'],
    build: s.fx,
    checks: [sum(s.left, item, left), sum(s.right, item, right)],
    entities: true,
  })
  const LOTS: Slots = { 0: [DIRT, 64], 1: [DIRT, 64] }
  // 440 tick で、46 tick ごとに 8 個
  const moved = Math.floor(SNAPSHOTS[2] / 46) * 8
  return [
    aw('run', ['YT-AWARE', 'YT-AWARE-TICK'], chest(aware(fresh(), O, 'rigs:planks', { 0: FEATHER }), [1, 0, 1]), [sum([1, 0, 1], 'minecraft:stick', 12), at(O, 'Inventory[{Slot:0}].Count', 17)]),
    aw('no-recipe', ['YT-AWARE'], chest(aware(fresh(), O, null, { 0: FEATHER }), [1, 0, 1]), [sum([1, 0, 1], 'minecraft:stick', 0)]),
    aw('no-target', ['YT-AWARE'], aware(fresh(), O, 'rigs:planks', { 0: FEATHER }), [at(O, 'Inventory[{Slot:0}].Count', 19), at(O, 'Inventory[{Slot:27}].Count', 4)]),
    aw('head', ['YT-AWARE'], chest(aware(fresh(), O, 'rigs:planks', { 0: FEATHER }), [1, 0, 1]).place([1, 2, 1], STONE), [sum([1, 0, 1], 'minecraft:stick', 0), at(O, 'Inventory[{Slot:0}].Count', 20)]),
    aw('remainder', ['YT-AWARE'], chest(aware(fresh(), O, 'rigs:honey', { 0: ['minecraft:honey_bottle', 5], 1: FEATHER }), [1, 0, 1]), [sum([1, 0, 1], 'minecraft:sugar', 1), at(O, 'Inventory[{Slot:9}].id', 'minecraft:glass_bottle')]),
    ...HORIZONTAL_DIRECTIONS.flatMap((d) => [sort(`${d}-right`, sorter(d, 'right', LOTS, DIRT), 0, moved), sort(`${d}-left`, sorter(d, 'left', LOTS, DIRT), moved, 0), sort(`${d}-other`, sorter(d, 'right', LOTS, STONE), moved, 0)]),
    sort('no-frame', sorter('north', 'right', LOTS, null), 0, 0),
    sort('no-left', sorter('north', 'right', LOTS, DIRT, { skip: 'left' }), 0, 0),
  ]
}

export const yttrRigs = (): YtRig[] => [...machineRigs(), ...pathRigs(), ...handRigs()]
