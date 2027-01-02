// Farmer's Delight の試験台（docs/farmers-delight.md「ゲームと比べる」）。
import { directionVector, DIRECTIONS, type Direction } from '../../../src/domain/direction'
import { nbt, type NbtCompound, type NbtTag, type RawNbt } from '../../../src/domain/nbt'
import { addVec3, type Vec3 } from '../../../src/domain/vec3'
import type { CalcModpack } from '../../../src/calc/calcPlugin'
import { boardRecipes, potRecipes, readFdConfig, servedStack, type FdConfig, type FdThing, type FdVersion } from '../../../src/calc/farmersdelight/fdBlocks'
import { parseSnbtCompound } from '../../../src/io/nbt/snbt'
import type { RecipeOrder } from '../../../src/calc/recipeOrder'
import { readRecipe, servingOf, type CraftingIngredient, type ProcessingRecipe, type RecipeBook } from '../../../src/io/modpack/recipes'
import { blueprintFixture, type BlueprintFixture } from '../blueprintFixture'

/** 置いてから、生データを写す tick */
export const SNAPSHOTS = [20, 40, 840] as const
const TICKS = SNAPSHOTS[2] - SNAPSHOTS[1]
const MANY = 16

/** 試験台のワールドに足すレシピ。同じ材料のもので、調理鍋がどれを選ぶかを見る */
export const TEST_RECIPES = ['coal', 'diamond', 'emerald', 'lapis_lazuli'].map((name) => ({
  id: `rigs:${name}`,
  json: { type: 'farmersdelight:cooking', ingredients: [{ item: 'minecraft:bone_block' }], cookingtime: 100, result: { item: `minecraft:${name}` }, experience: 0 },
}))

export type FdCheck =
  | { readonly at: number; readonly pos: Vec3; readonly path: string; readonly value: number | string | null }
  | { readonly from: number; readonly to: number; readonly pos: Vec3; readonly path: string; readonly change: number }
  /** 入れ物の中の、1 種類の物の合計 */
  | { readonly at: number; readonly total: readonly Vec3[]; readonly item: string; readonly min: number; readonly max: number }

export interface FdRig {
  readonly id: string
  readonly rules: readonly string[]
  readonly build: BlueprintFixture
  readonly checks: readonly FdCheck[]
}

/** 枠 → 物の ID と個数と、あれば NBT */
export type Slots = Readonly<Record<number, readonly [string, number, NbtCompound?]>>

/** 試験台を作る版。ゲームの版が違うと、ブロックの名前・プロパティ・生データの形が違う（FD-VERSION） */
let rigsFor: FdVersion = '1.2'
/** 期待値に使う設定 */
let config: FdConfig = readFdConfig(null, '1.2')
const DATA_VERSION_1_20_1 = 3465
const fixture = (): BlueprintFixture => (rigsFor === '1.3' ? blueprintFixture({ dataVersion: DATA_VERSION_1_20_1 }) : blueprintFixture())

type More = Readonly<Record<string, NbtTag>>
const stacks = (items: Slots, slot: (n: number) => NbtTag): NbtTag =>
  nbt.list('compound', Object.entries(items).map(([n, [id, count, tag]]) => nbt.compound({ Slot: slot(Number(n)), id: nbt.string(id), Count: nbt.byte(count), ...(tag ? { tag } : {}) })))
/** 入れ物の Items（枠はバイト） */
export const plain = (id: string, items: Slots, more: More = {}): RawNbt => nbt.compound({ id: nbt.string(id), Items: stacks(items, nbt.byte), ...more })
/** この Mod の Inventory（枠は整数） */
export const inner = (id: string, size: number, items: Slots, more: More = {}): RawNbt =>
  nbt.compound({ id: nbt.string(id), Inventory: nbt.compound({ Size: nbt.int(size), Items: stacks(items, nbt.int) }), ...more })

const FD = 'farmersdelight:'
const RICE = `${FD}rice`
const BOWL = 'minecraft:bowl'
const COOKED = `${FD}cooked_rice`
const MAGMA = 'minecraft:magma_block'

export const pot = (fx: BlueprintFixture, pos: Vec3, items: Slots, more: More = {}): BlueprintFixture =>
  fx.place(pos, `${FD}cooking_pot`, { facing: 'north', support: 'none', waterlogged: 'false' }, inner(`${FD}cooking_pot`, 9, items, more))
const hopper = (fx: BlueprintFixture, pos: Vec3, facing: string, items: Slots = {}): BlueprintFixture =>
  fx.place(pos, 'minecraft:hopper', { facing, enabled: 'true' }, plain('minecraft:hopper', items, { TransferCooldown: nbt.int(0) }))
const stoveAt = (fx: BlueprintFixture, pos: Vec3, lit: boolean, items: Slots = {}, more: More = {}): BlueprintFixture =>
  fx.place(pos, `${FD}stove`, { facing: 'north', lit: String(lit) }, rigsFor === '1.3' ? inner(`${FD}stove`, 6, items, more) : plain(`${FD}stove`, items, more))
const thrower = (fx: BlueprintFixture, pos: Vec3, block: 'dropper' | 'dispenser', facing: Direction, item: string): BlueprintFixture =>
  fx.place(pos, `minecraft:${block}`, { facing, triggered: 'false' }, plain(`minecraft:${block}`, { 0: [item, 1] }))

const change = (path: string, n: number, pos: Vec3, from = 1, to = 2): FdCheck => ({ from, to, pos, path, change: n })
const at = (path: string, value: number | string | null, pos: Vec3, k = 2): FdCheck => ({ at: k, pos, path, value })
const sum = (pos: Vec3, item: string, min: number, max = min): FdCheck => ({ at: 2, total: [pos], item, min, max })

type Put = (fx: BlueprintFixture, p: Vec3) => BlueprintFixture

/** 熱源のちがい。下のブロックから上へ積み、その上に鍋を置く */
function heatRigs(): FdRig[] {
  const campfire = { facing: 'north', lit: 'true', signal_fire: 'false', waterlogged: 'false' }
  const put = (id: string, props: Record<string, string> = {}): Put => (fx, p) => fx.place(p, id, props)
  const [magma, stove, off] = [put(MAGMA), ((fx, p) => stoveAt(fx, p, true)) as Put, ((fx, p) => stoveAt(fx, p, false)) as Put]
  const pipe: Put = (fx, p) => hopper(fx, p, 'down')
  const pool: Put = (fx, p) => {
    for (const d of DIRECTIONS) if (d !== 'up') fx.place(addVec3(p, directionVector(d)), 'minecraft:glass')
    return fx.place(p, 'minecraft:lava', { level: '0' })
  }
  const cases: Record<string, readonly [boolean, ...Put[]]> = {
    magma: [true, magma],
    cauldron: [true, put('minecraft:lava_cauldron')],
    'water-cauldron': [false, put('minecraft:water_cauldron', { level: '3' })],
    stove: [true, stove],
    'stove-off': [false, off],
    campfire: [true, put('minecraft:campfire', campfire)],
    'campfire-off': [false, put('minecraft:campfire', { ...campfire, lit: 'false' })],
    'soul-campfire': [true, put('minecraft:soul_campfire', campfire)],
    fire: [true, put('minecraft:netherrack'), put('minecraft:fire', { age: '0', north: 'false', south: 'false', east: 'false', west: 'false', up: 'false' })],
    'soul-fire': [true, put('minecraft:soul_sand'), put('minecraft:soul_fire')],
    lava: [true, pool],
    'hopper-magma': [true, magma, pipe],
    'hopper-stove-off': [false, off, pipe],
    'hopper-stone': [false, put('minecraft:stone'), pipe],
    'hopper-twice': [false, magma, pipe, pipe],
    'chute-stove': [true, stove, put('create:chute', { facing: 'down', shape: 'normal', powered: 'false', waterlogged: 'false' })],
    'stone-magma': [false, magma, put('minecraft:stone')],
    none: [false],
  }
  return Object.entries(cases).map(([name, [on, ...below]]) => {
    const build = fixture()
    below.forEach((f, i) => f(build, [1, 1 + i, 1]))
    const top: Vec3 = [1, 1 + below.length, 1]
    pot(build, top, { 2: [RICE, MANY], 7: [BOWL, MANY] })
    return { id: `heat-${name}`, rules: /hopper|chute/.test(name) ? ['FD-HEAT', 'FD-CONDUCT'] : ['FD-HEAT'], build, checks: [change('Inventory.Items[0].Count', on ? -TICKS / 100 : 0, top)] }
  })
}

function potRigs(): FdRig[] {
  const P: Vec3 = [1, 1, 1]
  const rig = (id: string, rules: readonly string[], items: Slots, checks: readonly FdCheck[], more: More = {}, heat = true): FdRig => {
    const build = fixture()
    if (heat) build.place([1, 0, 1], MAGMA)
    return { id: `pot-${id}`, rules, build: pot(build, P, items, more), checks }
  }
  const still = (path = 'Inventory.Items[0].Count') => change(path, 0, P)
  const runs = change('Inventory.Items[0].Count', -TICKS / 100, P)
  const sides = hopper(hopper(hopper(fixture().place([1, 0, 1], MAGMA), [1, 1, 1], 'down'), [1, 3, 1], 'down', { 0: [RICE, 6] }), [0, 2, 1], 'east', { 0: [BOWL, 6] })
  pot(sides, [1, 2, 1], {})
  const drain = (items: Slots) => hopper(pot(fixture(), P, items), [1, 0, 1], 'down')
  return [
    rig('serve', ['FD-POT-SLOTS', 'FD-POT-SERVE', 'FD-POT-TICK'], { 0: [RICE, MANY], 7: [BOWL, 2] }, [
      runs,
      at('Inventory.Items[1].Slot', 6, P),
      at('Inventory.Items[1].id', COOKED, P),
      at('Inventory.Items[2].Slot', 8, P),
      at('Inventory.Items[2].Count', 2, P),
    ]),
    rig('no-bowl', ['FD-POT-SERVE'], { 0: [RICE, MANY] }, [runs, at('Inventory.Items[1].Slot', 6, P), at('Inventory.Items[2].id', null, P)]),
    rig('wrong-bowl', ['FD-POT-SERVE'], { 0: [RICE, MANY], 7: ['minecraft:glass_bottle', 5] }, [runs, at('Inventory.Items[1].Slot', 6, P), at('Inventory.Items[2].Count', 5, P)]),
    rig('other-meal', ['FD-POT-FULL'], { 0: [RICE, MANY], 6: [`${FD}beef_stew`, 1] }, [still(), at('Inventory.Items[1].Count', 1, P)]),
    rig('full', ['FD-POT-FULL'], { 0: [RICE, MANY], 6: [COOKED, 64] }, [still(), at('Inventory.Items[1].Count', 64, P)]),
    rig('almost-full', ['FD-POT-FULL'], { 0: [RICE, MANY], 6: [COOKED, 62] }, [at('Inventory.Items[0].Count', MANY - 2, P), at('Inventory.Items[1].Count', 64, P)]),
    rig('out-full', ['FD-POT-FULL'], { 0: [RICE, MANY], 6: [COOKED, 64], 7: [BOWL, 5], 8: [COOKED, 16] }, [still(), change('Inventory.Items[2].Count', 0, P)]),
    rig('served', ['FD-POT-FULL'], { 0: [RICE, MANY], 6: [COOKED, 64], 7: [BOWL, MANY] }, [runs], rigsFor === '1.3' ? { Container: nbt.compound({ id: nbt.string(BOWL), Count: nbt.byte(1) }) } : {}),
    rig('two-slots', ['FD-POT-RECIPE'], { 0: [RICE, MANY], 1: [RICE, MANY] }, [still(), still('Inventory.Items[1].Count')]),
    rig('extra', ['FD-POT-RECIPE'], { 0: [RICE, MANY], 5: ['minecraft:dirt', MANY] }, [still()]),
    rig('cool', ['FD-POT-TICK'], { 0: [RICE, MANY] }, [change('CookTime', -40, P, 0, 1), at('CookTime', 0, P)], { CookTime: nbt.int(150), CookTimeTotal: nbt.int(200) }, false),
    { id: 'pot-sides', rules: ['FD-POT-SIDES'], build: sides, checks: [sum([1, 1, 1], COOKED, 6), sum([0, 2, 1], BOWL, 0), sum([1, 3, 1], RICE, 0)] },
    { id: 'pot-drain', rules: ['FD-POT-SIDES'], build: drain({ 8: [COOKED, 5] }), checks: [sum([1, 0, 1], COOKED, 5)] },
    { id: 'pot-drain-bowl', rules: ['FD-POT-SIDES'], build: drain({ 7: [BOWL, 5] }), checks: [sum([1, 0, 1], BOWL, 0), at('Inventory.Items[0].Count', 5, P)] },
  ]
}

function otherRigs(): FdRig[] {
  const BEEF = 'minecraft:beef'
  const S: Vec3 = [0, 0, 0]
  const modern = rigsFor === '1.3'
  const own = modern ? 'Inventory.' : ''
  const stove = (id: string, lit: boolean, above: string | null, checks: readonly FdCheck[], props: Record<string, string> = {}): FdRig => {
    const build = stoveAt(fixture(), S, lit, { 0: [BEEF, 1], 5: [BEEF, 1] }, { CookingTimes: nbt.intArray(Int32Array.from([10, 0, 0, 0, 0, 0])), CookingTotalTimes: nbt.intArray(Int32Array.from([600, 0, 0, 0, 0, 2000])) })
    if (above) build.place([0, 1, 0], above, props)
    return { id: `stove-${id}`, rules: ['FD-STOVE'], build, checks }
  }
  const skillet = (id: string, heat: boolean, wet = false): FdRig => {
    const data = inner(`${FD}skillet`, 1, { 0: [BEEF, MANY] }, { CookTime: nbt.int(0), CookTimeTotal: nbt.int(100), Skillet: nbt.compound({ id: nbt.string(`${FD}skillet`), Count: nbt.byte(1) }) })
    const build = fixture().place([0, 1, 0], `${FD}skillet`, { facing: 'north', support: 'false', ...(modern ? { waterlogged: String(wet) } : {}) }, data)
    if (heat) build.place([0, 0, 0], MAGMA)
    return { id: `skillet-${id}`, rules: ['FD-SKILLET', 'FD-HEAT'], build, checks: [wet ? at('Inventory.Items[0].id', null, [0, 1, 0], 0) : change('Inventory.Items[0].Count', heat ? -TICKS / 100 : 0, [0, 1, 0])] }
  }
  /** かごの向く先のマスに、ドロッパーで物を落とす。against は、逆の側に落とす */
  const basket = (facing: Direction, powered: boolean, against: boolean, name = modern ? 'wooden_basket' : 'basket'): FdRig => {
    const B: Vec3 = [4, 4, 4]
    const f = directionVector(facing)
    const back: Vec3 = [-f[0], -f[1], -f[2]]
    const side: Vec3 = f[0] === 0 ? [1, 0, 0] : [0, 0, 1]
    const cell = addVec3(B, against ? back : f)
    const from = addVec3(cell, side)
    const build = fixture().place(B, FD + name, { facing, enabled: String(!powered), waterlogged: 'false' }, plain(FD + name, {}, { TransferCooldown: nbt.int(0) }))
    thrower(build, from, 'dropper', side[0] ? 'west' : 'north', 'minecraft:diamond').place(addVec3(from, side), 'minecraft:redstone_block')
    const taken = new Set([B, from].map(String))
    for (const d of DIRECTIONS) {
      const p = addVec3(cell, directionVector(d))
      if (!taken.has(String(p))) build.place(p, 'minecraft:glass')
    }
    if (powered) build.place(addVec3(B, back), 'minecraft:redstone_block')
    return { id: `${name}-${facing}${powered ? '-powered' : ''}${against ? '-against' : ''}`, rules: ['FD-BASKET'], build, checks: [sum(B, 'minecraft:diamond', powered || against ? 0 : 1), sum(from, 'minecraft:diamond', 0)] }
  }
  // 27 枠の最後だけを空けて、上のホッパーから 2 種類を入れる。1 種類だけ入る
  const slots = Object.fromEntries(Array.from({ length: 26 }, (_, i): [number, readonly [string, number]] => [i, ['minecraft:stick', 64]]))
  const store = (name: string, props: Record<string, string>): FdRig => {
    const build = hopper(fixture().place([0, 0, 0], FD + name, props, plain(FD + name, slots)), [0, 1, 0], 'down', { 0: ['minecraft:diamond', 1], 1: ['minecraft:emerald', 1] })
    return { id: `store-${name}`, rules: ['FD-STORAGE-SLOTS'], build, checks: [at('Items[26].Slot', 26, [0, 0, 0]), at('Items[26].id', 'minecraft:diamond', [0, 0, 0]), at('Items[27].Slot', null, [0, 0, 0]), sum([0, 1, 0], 'minecraft:emerald', 1), sum([0, 1, 0], 'minecraft:diamond', 0)] }
  }
  return [
    stove('lit', true, null, [at(own + 'Items[0].Slot', 5, S), at(own + 'Items[1].id', null, S), change('CookingTimes[5]', 20, S, 0, 1)]),
    stove('off', false, null, [at(own + 'Items[1].Slot', 5, S), at('CookingTimes[0]', 0, S)]),
    stove('stone', true, 'minecraft:stone', [at(own + 'Items[0].id', null, S, 0)]),
    stove('pot', true, `${FD}cooking_pot`, [at(own + 'Items[0].id', null, S, 0)], { facing: 'north', support: 'none', waterlogged: 'false' }),
    stove('water', true, 'minecraft:water', [at(own + 'Items[0].Slot', 0, S, 0)], { level: '0' }),
    skillet('hot', true),
    skillet('cold', false),
    ...DIRECTIONS.map((d) => basket(d, false, false)),
    basket('up', true, false),
    basket('north', false, true),
    ...(modern ? [skillet('wet', true, true), basket('up', false, false, 'bamboo_basket'), basket('west', false, true, 'bamboo_basket')] : []),
    ...(modern ? ['wooden_basket', 'bamboo_basket'] : ['basket']).map((name) => store(name, { facing: 'up', enabled: 'true', waterlogged: 'false' })),
    ...['oak', 'birch', 'spruce', 'jungle', 'acacia', 'dark_oak', 'crimson', 'warped', ...(modern ? ['mangrove', 'bamboo', 'cherry'] : [])].map((w) => store(`${w}_cabinet`, { facing: 'north', open: 'false' })),
  ]
}

type Pack = Pick<CalcModpack, 'hasNamespace'>

/** 本物のレシピを 1 つずつ。同じ材料のレシピが 2 つ以上あれば、ゲームが選ぶ方で比べる */
function recipeRigs(book: RecipeBook, pack: Pack): FdRig[] {
  const first = (i: CraftingIngredient, ok: (id: string) => boolean = () => true): string | undefined => [...i.items, ...i.tags.flatMap((t) => book.itemTags[t] ?? [])].find((id) => ok(id) && pack.hasNamespace(id.split(':')[0]!))
  const chosen = (order: RecipeOrder): ProcessingRecipe | null => (order.known ? (order.recipes[0] ?? null) : null)
  return book.recipes.flatMap((r, n): FdRig[] => {
    if (r.type !== `${FD}cooking` && r.type !== `${FD}cutting`) return []
    const inputs = (r.ingredients ?? []).map((i) => first(i))
    if (inputs.includes(undefined)) return []
    const ids = inputs as string[]
    // NBT の条件のある材料は、その NBT を付けて入れる
    const things = ids.map((id, i): FdThing => ({ id, tag: r.ingredients![i]!.nbt ? parseSnbtCompound(r.ingredients![i]!.nbt!.snbt) : null }))
    // 比べる間に終わる回数
    const runs = (duration: number): number => Math.floor(SNAPSHOTS[2] / duration) - Math.floor(SNAPSHOTS[1] / duration)
    if (r.type === `${FD}cutting`) {
      // Hephaestus の道具は、材料の生データがないと使えない
      const tool = first(r.tool!, (id) => !id.startsWith('tconstruct:'))
      const use = tool ? chosen(boardRecipes(book, things[0]!, tool)) : null
      return use && tool && !things[0]!.tag ? [boardRig(`cut-${n}`, ids[0]!, tool, use)] : []
    }
    const use = chosen(potRecipes(book, things))
    if (!use) return []
    const P: Vec3 = [1, 1, 1]
    const serving = servingOf(use)
    const result = use.results[0]!
    // レシピと逆の順に入れる
    const filled = [...things].reverse().map(({ id, tag }, i) => [i, [id, MANY, tag ?? undefined] as const] as const)
    const items: Slots = Object.fromEntries<Slots[number]>([...filled, ...(serving ? [[7, [serving, 64]] as const] : [])])
    const all = Math.floor(SNAPSHOTS[2] / use.duration) * result.count
    const made = serving ? Math.min(all, servedStack(result.item, config)) : all
    // よそえない分は、料理の枠に残る
    const cups = ids.length + (made < all ? 1 : 0)
    const out = cups + (serving ? 1 : 0)
    return [
      {
        id: `cook-${n}`,
        rules: ['FD-RECIPE-READ', 'FD-POT-RECIPE', 'FD-POT-TICK', 'FD-POT-SERVE', 'FD-POT-PICK'],
        build: pot(fixture().place([1, 0, 1], MAGMA), P, items),
        checks: [
          ...ids.map((_, i) => change(`Inventory.Items[${i}].Count`, -runs(use.duration), P)),
          ...(serving ? [at(`Inventory.Items[${cups}].Count`, 64 - made, P)] : []),
          at(`Inventory.Items[${out}].Slot`, 8, P),
          at(`Inventory.Items[${out}].id`, result.item, P),
          at(`Inventory.Items[${out}].Count`, made, P),
        ],
      },
    ]
  })
}

/** ディスペンサーの道具で、まな板の物を切る。落ちた物は、下のホッパーが受ける */
function boardRig(id: string, item: string, tool: string, recipe: ProcessingRecipe | null, count = 1): FdRig {
  const r = config.boardTools ? recipe : null
  const modern = rigsFor === '1.3'
  // 1.3 のまな板は入れ物なので、下のホッパーは、まな板の物を取り出し、落ちた物を拾わない。できた物は、facing の左（北）のマスで拾う
  const B: Vec3 = modern ? [2, 1, 2] : [2, 1, 1]
  const C: Vec3 = [2, 0, 1]
  const build = hopper(fixture(), C, 'down')
  build.place(B, `${FD}cutting_board`, { facing: modern ? 'east' : 'north', waterlogged: 'false' }, inner(`${FD}cutting_board`, 1, { 0: [item, count] }, { IsItemCarved: nbt.byte(0) }))
  if (modern) build.place([2, 0, 2], 'minecraft:stone')
  for (const p of modern ? ([[3, 1, 2], [2, 1, 3], [2, 2, 2], [1, 1, 1], [3, 1, 1], [2, 1, 0], [2, 2, 1]] as const) : ([[3, 1, 1], [2, 1, 0], [2, 1, 2], [2, 2, 1]] as const)) build.place(p, 'minecraft:glass')
  thrower(build, [1, 1, B[2]], 'dispenser', 'east', tool).place([0, 1, B[2]], 'minecraft:redstone_block')
  const range = new Map<string, [number, number]>()
  for (const x of r?.results ?? []) {
    const [min, max] = range.get(x.item) ?? [0, 0]
    range.set(x.item, [min + (x.chance >= 1 ? x.count : 0), max + x.count])
  }
  return { id, rules: ['FD-BOARD-DISPENSER', 'FD-BOARD-CUT', 'FD-RECIPE-READ'], build, checks: [r && count > 1 ? at('Inventory.Items[0].Count', count - 1, B) : at('Inventory.Items[0].id', r ? null : item, B), ...[...range].map(([i, [min, max]]) => sum(C, i, min, max))] }
}

/** 1.3 だけの動き。まな板は重なった物を 1 個ずつ切り、ホッパーからも入る。調理鍋は横からも料理を取り出せる */
function modernRigs(book: RecipeBook): FdRig[] {
  const [B, P]: [Vec3, Vec3] = [[0, 1, 0], [1, 2, 1]]
  const put = fixture().place([0, 0, 0], 'minecraft:stone').place(B, `${FD}cutting_board`, { facing: 'north', waterlogged: 'false' }, inner(`${FD}cutting_board`, 1, {}, { IsItemCarved: nbt.byte(0) }))
  hopper(put, [0, 2, 0], 'down', { 0: ['minecraft:beef', 5] })
  const drain = hopper(fixture(), [0, 0, 0], 'down').place(B, `${FD}cutting_board`, { facing: 'north', waterlogged: 'false' }, inner(`${FD}cutting_board`, 1, { 0: ['minecraft:beef', 5] }, { IsItemCarved: nbt.byte(0) }))
  const side = hopper(pot(fixture(), P, { 7: [BOWL, 5], 8: [COOKED, 5] }), [2, 1, 1], 'down')
  side.place([2, 2, 1], 'create:andesite_funnel', { facing: 'east', extracting: 'true', powered: 'false', waterlogged: 'false' }, nbt.compound({ id: nbt.string('create:funnel') }))
  for (const p of [[3, 2, 1], [2, 2, 0], [2, 2, 2], [3, 1, 1]] as const) side.place(p, 'minecraft:glass')
  const beef = boardRecipes(book, { id: 'minecraft:beef', tag: null }, `${FD}iron_knife`).recipes[0]
  return [
    ...(beef ? [boardRig('cut-stack', 'minecraft:beef', `${FD}iron_knife`, beef, 5)] : []),
    { id: 'board-hopper', rules: ['FD-BOARD-CUT'], build: put, checks: [at('Inventory.Items[0].Count', 5, B), sum([0, 2, 0], 'minecraft:beef', 0)] },
    { id: 'board-drain', rules: ['FD-BOARD-CUT'], build: drain, checks: [at('Inventory.Items[0].id', null, B), sum([0, 0, 0], 'minecraft:beef', 5)] },
    { id: 'pot-drain-side', rules: ['FD-POT-SIDES'], build: side, checks: [sum([2, 1, 1], COOKED, 5), at('Inventory.Items[0].Count', 5, P), at('Inventory.Items[1].id', null, P)] },
  ]
}

export function farmersDelightRigs(book: RecipeBook, pack: Pack, version: FdVersion = '1.2', configText: string | null = null): FdRig[] {
  rigsFor = version
  config = readFdConfig(configText, version)
  return [...(version === '1.3' ? modernRigs(book) : []), ...sharedRigs(book, pack)]
}

const sharedRigs = (book: RecipeBook, pack: Pack): FdRig[] => [
  ...heatRigs(),
  ...potRigs(),
  ...otherRigs(),
  boardRig('cut-wrong-tool', 'minecraft:beef', 'minecraft:iron_axe', null),
  boardRig('cut-hoe', 'minecraft:beef', 'minecraft:iron_hoe', null),
  ...recipeRigs({ ...book, recipes: [...book.recipes, ...TEST_RECIPES.map((r) => readRecipe(r.id, r.json)!)] }, pack),
]
