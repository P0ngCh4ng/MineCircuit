// Astral Additions の試験台（docs/astral-additions.md「ゲームと比べる」。#464）。
import { cellItem, desizerCells, desizerRecipes, wrongCasings } from '../../../src/calc/astraladditions/aaDesizer'
import { directionVector, HORIZONTAL_DIRECTIONS, oppositeDirection, type Direction } from '../../../src/domain/direction'
import { nbt, type NbtTag, type RawNbt } from '../../../src/domain/nbt'
import { addVec3, type Vec3 } from '../../../src/domain/vec3'
import { readRecipe, type RecipeBook } from '../../../src/io/modpack/recipes'
import { blueprintFixture, type BlueprintFixture } from '../blueprintFixture'

/** 生データを写す tick */
export const SNAPSHOTS = [40, 200, 600] as const
const STONE = 'minecraft:stone'

export type AaCheck =
  | { readonly at: number; readonly pos: Vec3; readonly path: string; readonly value: number | string | null }
  | { readonly at: number; readonly total: readonly Vec3[]; readonly item: string; readonly min: number; readonly max: number }

export interface AaRig {
  readonly id: string
  readonly rules: readonly string[]
  readonly build: BlueprintFixture
  readonly checks: readonly AaCheck[]
}

/** 向きを取り違えると合わない並び。上の段から、奥から手前、左から右 */
const PATTERN = Array.from({ length: 27 }, (): string | null => STONE)
PATTERN[0] = 'minecraft:gold_block'
PATTERN[2] = 'minecraft:iron_block'
PATTERN[6] = 'minecraft:diamond_block'
PATTERN[13] = 'minecraft:coal_block'
PATTERN[18] = 'minecraft:emerald_block'
PATTERN[10] = null
const shimmer = (item: string, count: number, output: string, made: number, more: Record<string, boolean> = {}) => ({
  id: `rigs:${item}`,
  json: { type: 'astraladditions:shimmer_transmute', input: { item: `minecraft:${item}`, count, ...more }, output: [{ item: `minecraft:${output}`, count: made }] },
})

/** 試験台のワールドに足すレシピ */
export const TEST_RECIPES = [
  { id: 'rigs:desizer', json: { type: 'astraladditions:desizer', ingredients: PATTERN.map((item) => ({ item: item ?? 'minecraft:bedrock' })), output: { item: 'minecraft:nether_star', count: 3 } } },
  shimmer('flint', 5, 'diamond', 1),
  shimmer('brick', 8, 'emerald', 2, { soft_ignore_count: true }),
  shimmer('feather', 3, 'coal', 4, { ignore_count: true }),
]
export const TEST_BOOK: RecipeBook = { recipes: TEST_RECIPES.map((r) => readRecipe(r.id, r.json)!), itemTags: {}, scriptsChangeRecipes: false }

const stacks = (list: readonly (readonly [string, number])[]): NbtTag =>
  nbt.list('compound', list.map(([id, count], i) => nbt.compound({ Slot: nbt.byte(i), id: nbt.string(id), Count: nbt.byte(count) })))
export const container = (id: string, list: readonly (readonly [string, number])[] = []): RawNbt => nbt.compound({ id: nbt.string(id), Items: stacks(list) })

const TYPES = [['topright', 'topmiddle', 'topleft'], ['middleright', null, 'middleleft'], ['bottomright', 'bottommiddle', 'bottomleft']] as const

/** pos に facing を向いた圧縮装置を組み、正面に blocks を並べる。skip 番目の枠は、形の合わない枠にする */
export function desizer(fx: BlueprintFixture, pos: Vec3, facing: Direction, blocks: readonly (string | null)[], skip = -1): BlueprintFixture {
  const right = directionVector(HORIZONTAL_DIRECTIONS[(HORIZONTAL_DIRECTIONS.indexOf(facing) + 1) % 4]!)
  fx.place(pos, 'astraladditions:desizer_controller', { facing })
  let n = 0
  TYPES.forEach((row, i) =>
    row.forEach((type, k) => {
      if (type) fx.place(addVec3(pos, [right[0] * (k - 1), 1 - i, right[2] * (k - 1)]), 'astraladditions:desizer_base', { facing, type: n++ === skip ? 'base' : type })
    }),
  )
  desizerCells(pos, facing).forEach((at, i) => {
    if (blocks[i]) fx.place(at, blocks[i])
  })
  return fx
}

const C: Vec3 = [6, 2, 6]
function desizerRig(id: string, facing: Direction, blocks: readonly (string | null)[], skip = -1): AaRig {
  const fx = desizer(blueprintFixture(), C, facing, blocks, skip)
  const back = directionVector(oppositeDirection(facing))
  const behind = (n: number, up = 0): Vec3 => addVec3(C, [back[0] * n, up, back[2] * n])
  // 信号は、置いてから 32 tick あとに届く
  for (let i = 1; i <= 4; i++) fx.place(behind(i, -1), STONE).place(behind(i), 'minecraft:repeater', { facing: oppositeDirection(facing), delay: '4', locked: 'false', powered: 'false' })
  fx.place(behind(5), 'minecraft:redstone_block')
  const floor = desizerCells(C, facing).slice(18).map((p) => addVec3(p, [0, -1, 0]))
  for (const p of floor) fx.place(p, 'minecraft:hopper', { facing: 'down', enabled: 'true' }, container('minecraft:hopper'))
  const bp = fx.toBlueprint()
  const works = wrongCasings(bp, C, facing).length === 0
  const recipe = desizerRecipes(TEST_BOOK, desizerCells(C, facing).map((p) => cellItem(bp, p))).recipes[0]
  const total = (item: string, n: number): AaCheck => ({ at: 1, total: floor, item, min: n, max: n })
  return {
    id,
    rules: ['AA-DESIZER-FRAME', 'AA-DESIZER-CELL', 'AA-DESIZER-MATCH', 'AA-DESIZER-RESULT', 'AA-DESIZER-MISS'],
    build: fx,
    checks: [total('minecraft:nether_star', works && recipe ? 1 : 0), total('minecraft:coal_block', works && !recipe && blocks.includes('minecraft:coal_block') ? 1 : 0)],
  }
}

/** ホッパー：上（above）から吸い込むか、初めから持っている物を、東の target へ送る */
function hopperRig(id: string, kind: string, above: string | null, target: string, moved: number, more: { stone?: number; signal?: boolean } = {}): AaRig {
  const hopper = `astraladditions:${kind}`
  const many = Array.from({ length: 5 }, (): [string, number] => [STONE, 64])
  const inside = above ? [] : more.stone ? [[STONE, more.stone] as const] : many
  const [cooldown, rate] = kind === 'desh_hopper' ? [16, 16] : [16, 1]
  const data = nbt.compound({ id: nbt.string(hopper), Items: stacks(inside), TransferCooldown: nbt.int(-1), MaxCooldown: nbt.int(cooldown), AcceptsItemEntities: nbt.byte(1), ItemRate: nbt.int(rate) })
  const fx = blueprintFixture().place([0, 0, 0], hopper, { facing: 'east', enabled: 'true' }, data)
  if (above === 'minecraft:chest') fx.place([0, 1, 0], above, { facing: 'north', type: 'single', waterlogged: 'false' }, container(above, many))
  if (above === 'create:depot') fx.place([0, 1, 0], above, { waterlogged: 'false' }, nbt.compound({ id: nbt.string(above), HeldItem: nbt.compound({ Item: nbt.compound({ id: nbt.string(STONE), Count: nbt.byte(64) }) }) }))
  if (more.signal) fx.place([0, 0, 1], 'minecraft:redstone_block')
  const rules = ['AA-HOPPER', 'AA-HOPPER-INVENTORY', 'AA-HOPPER-SIGNAL']
  if (target === 'create:depot') {
    fx.place([1, 0, 0], target, { waterlogged: 'false' }, nbt.compound({ id: nbt.string(target) }))
    return { id, rules, build: fx, checks: [{ at: 1, pos: [1, 0, 0], path: 'HeldItem.Item.Count', value: null }] }
  }
  fx.place([1, 0, 0], target, { facing: 'north', type: 'single', waterlogged: 'false' }, container(target))
  // 置いたときの数 tick の違いで、1 回分だけ前後する
  const slack = kind === 'desh_hopper' && !above ? 16 : 1
  const free = moved === 0 || more.stone !== undefined
  return { id, rules, build: fx, checks: [{ at: 1, total: [[1, 0, 0]], item: STONE, min: free ? moved : moved - slack, max: free ? moved : moved + slack }] }
}

/** 向き（facing）の先のチェストに送る。enabled=false で置いても、信号がなければ動く */
function facingRigs(kind: string): AaRig[] {
  const hopper = `astraladditions:${kind}`
  return (['down', ...HORIZONTAL_DIRECTIONS] as const).flatMap((facing) =>
    ['true', 'false'].map((enabled) => {
      const to = addVec3([1, 1, 1], directionVector(facing))
      const data = nbt.compound({ id: nbt.string(hopper), Items: stacks([[STONE, 5]]), TransferCooldown: nbt.int(-1), MaxCooldown: nbt.int(16), AcceptsItemEntities: nbt.byte(1), ItemRate: nbt.int(kind === 'desh_hopper' ? 16 : 1) })
      const fx = blueprintFixture().place([1, 1, 1], hopper, { facing, enabled }, data).place(to, 'minecraft:chest', { facing: 'north', type: 'single', waterlogged: 'false' }, container('minecraft:chest'))
      return { id: `${kind}-${facing}-${enabled}`, rules: ['AA-HOPPER'], build: fx, checks: [{ at: 1, total: [to], item: STONE, min: 5, max: 5 }] }
    }),
  )
}

/** 扇風機の風を、きらめく液体に通して、デポの物に当てる */
export function shimmerFan(item: string, count: number): BlueprintFixture {
  const held = nbt.compound({ Item: nbt.compound({ id: nbt.string(item), Count: nbt.byte(count) }) })
  const fx = blueprintFixture()
    .place([0, 1, 1], 'create:creative_motor', { facing: 'east' }, nbt.compound({ id: nbt.string('create:motor'), ScrollValue: nbt.int(128) }))
    .place([1, 1, 1], 'create:encased_fan', { facing: 'east' }, nbt.compound({ id: nbt.string('create:encased_fan') }))
    .place([2, 1, 1], 'kubejs:shimmer', { level: '0' })
    .place([3, 0, 1], 'create:depot', { waterlogged: 'false' }, nbt.compound({ id: nbt.string('create:depot'), HeldItem: held }))
  const walls: Vec3[] = [[2, 0, 1], [2, 1, 0], [2, 1, 2], [3, 1, 0], [3, 1, 2], [4, 1, 1], [4, 0, 1], [3, 0, 0], [3, 0, 2]]
  for (const w of walls) fx.place(w, 'minecraft:glass')
  return fx
}

function fanRig(id: string, item: string, count: number, output: string, made: number): AaRig {
  const at = (path: string, value: string | number): AaCheck => ({ at: 2, pos: [3, 0, 1], path, value })
  return { id, rules: ['AA-FAN', 'AA-FAN-COUNT'], build: shimmerFan(`minecraft:${item}`, count), checks: [at('HeldItem.Item.id', `minecraft:${output}`), at('HeldItem.Item.Count', made)] }
}

export function astralAdditionsRigs(): AaRig[] {
  const mirrored = PATTERN.map((_, i) => PATTERN[i - (i % 3) + 2 - (i % 3)]!)
  const chest = 'minecraft:chest'
  return [
    ...HORIZONTAL_DIRECTIONS.flatMap((d) => [
      desizerRig(`desizer-${d}`, d, PATTERN),
      desizerRig(`desizer-${d}-mirrored`, d, mirrored),
      desizerRig(`desizer-${d}-filled`, d, PATTERN.map((b) => b ?? STONE)),
      ...[0, 1, 2, 3, 4, 5, 6, 7].map((n) => desizerRig(`desizer-${d}-frame-${n}`, d, PATTERN, n)),
      desizerRig(`desizer-${d}-empty`, d, []),
    ]),
    // 200 tick までに、16 tick ごとの 1 回が 13 回前後
    ...(['andesite_hopper', 'desh_hopper'] as const).flatMap((k) => [
      hopperRig(`${k}-pull`, k, chest, chest, 12),
      hopperRig(`${k}-push`, k, null, chest, k === 'desh_hopper' ? 200 : 12),
      hopperRig(`${k}-few`, k, null, chest, 5, { stone: 5 }),
      hopperRig(`${k}-signal`, k, null, chest, 5, { stone: 5, signal: true }),
      hopperRig(`${k}-to-depot`, k, null, 'create:depot', 0),
      hopperRig(`${k}-from-depot`, k, 'create:depot', chest, 0),
      ...facingRigs(k),
    ]),
    // ちょうど 5 個の山だけ
    fanRig('fan-exact', 'flint', 5, 'diamond', 1),
    fanRig('fan-exact-few', 'flint', 4, 'flint', 4),
    fanRig('fan-exact-many', 'flint', 10, 'flint', 10),
    // 8 個ごとに 1 回分。余りは消える
    fanRig('fan-multiple', 'brick', 16, 'emerald', 4),
    fanRig('fan-multiple-rest', 'brick', 15, 'emerald', 2),
    fanRig('fan-multiple-few', 'brick', 7, 'brick', 7),
    // 何個でも 1 回分
    fanRig('fan-any', 'feather', 10, 'coal', 4),
    fanRig('fan-any-one', 'feather', 1, 'coal', 4),
    fanRig('fan-none', 'stick', 5, 'stick', 5),
  ]
}
