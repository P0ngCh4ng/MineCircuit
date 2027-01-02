// Create Mechanical Extruder の試験台（docs/create-mechanical-extruder.md「ゲームとの比べ方」）。Forge 1.20.1 のサーバーで比べる。
import { cycleTicks, EXTRUDER, findRecipe, sidesOf, type ExtruderConfig } from '../../../src/calc/createextruder/extruder'
import { directionVector, DIRECTIONS, oppositeDirection, type Direction } from '../../../src/domain/direction'
import { nbt, type NbtTag, type RawNbt } from '../../../src/domain/nbt'
import { addVec3, type Vec3 } from '../../../src/domain/vec3'
import type { RecipeBook } from '../../../src/io/modpack/recipes'
import { blueprintFixture, type BlueprintFixture } from '../blueprintFixture'
import { DATA_VERSION_1_20_1, motor } from '../create/rigHelpers'

/** 生データを写す tick。間は、比べる回転数の 1 回の長さで割り切れる */
export const SNAPSHOTS = [60, 620] as const
const WINDOW = SNAPSHOTS[1] - SNAPSHOTS[0]

const TYPE = 'create_mechanical_extruder:extruding'
const LAVA = { fluid: 'minecraft:lava', nbt: {}, amount: 1000 }
const item = (id: string) => ({ item: `minecraft:${id}` })
const recipe = (sides: readonly object[], result: object, more: object = {}) => ({ type: TYPE, ingredients: sides, result, ...more })

/** 試験台のワールドに足すレシピ。左の材料は、どれも Modpack のレシピと重ならない */
const RECIPES: Readonly<Record<string, object>> = {
  plain: recipe([item('gold_block'), LAVA], item('dirt')),
  triple: recipe([item('iron_block'), LAVA], { ...item('clay'), count: 3 }),
  bonks: recipe([item('diamond_block'), LAVA], item('sand'), { requiredBonks: 4 }),
  speed: recipe([item('emerald_block'), LAVA], item('gravel'), { min_speed: 100 }),
  world: recipe([item('lapis_block'), LAVA], item('bricks'), { min_height: -1000, max_height: 1000, biome: 'minecraft:the_void' }),
  never: recipe([item('coal_block'), LAVA], { ...item('tuff'), chance: 0 }),
  any: recipe([item('bone_block'), item('bone_block')], item('calcite')),
  catalyst: recipe([item('bone_block'), item('bone_block')], item('diorite'), { catalyst: item('hay_block') }),
  one: recipe([item('bookshelf'), LAVA], item('andesite')),
  two: recipe([item('bookshelf'), LAVA], item('granite')),
  single: recipe([item('sponge')], item('cobweb')),
}
export const TEST_RECIPES = Object.entries(RECIPES).map(([name, json]) => ({ id: `rigs:${name}`, json }))

export type ExtruderCheck =
  | { readonly at: number; readonly pos: Vec3; readonly path: string; readonly value: number | string | null }
  | { readonly from: number; readonly to: number; readonly pos: Vec3; readonly path: string; readonly change: number }
export interface ExtruderRig {
  readonly id: string
  readonly rules: readonly string[]
  readonly build: BlueprintFixture
  readonly checks: readonly ExtruderCheck[]
}

const C: Vec3 = [2, 2, 2]
const LIQUID = /^minecraft:(water|lava)$/
interface Setup {
  readonly facing?: Direction
  readonly left: string
  readonly right?: string
  readonly below?: string
  readonly rpm?: number
  readonly filter?: string
  readonly output?: readonly [string, number]
}

const stack = (id: string, count: number): Record<string, NbtTag> => ({ id: nbt.string(id), Count: nbt.byte(count) })

function build({ facing = 'north', left, right = 'minecraft:lava', below, rpm = 64, filter, output }: Setup): BlueprintFixture {
  const fx = blueprintFixture({ size: [5, 5, 5], dataVersion: DATA_VERSION_1_20_1 })
  const sides: readonly Direction[] = facing === 'north' || facing === 'south' ? ['west', 'east'] : ['north', 'south']
  for (const [d, id] of [[sides[0]!, left], [sides[1]!, right]] as const) {
    const at = addVec3(C, directionVector(d))
    if (id === 'minecraft:air') continue
    fx.place(at, id, LIQUID.test(id) ? { level: '0' } : id === 'minecraft:bone_block' ? { axis: 'y' } : {})
    if (LIQUID.test(id)) for (const e of DIRECTIONS) if (e !== oppositeDirection(d)) fx.place(addVec3(at, directionVector(e)), 'minecraft:glass')
  }
  if (below) fx.place(addVec3(C, [0, -1, 0]), below, below === 'minecraft:hay_block' ? { axis: 'y' } : {})
  const data: RawNbt = nbt.compound({
    id: nbt.string(EXTRUDER),
    ...(filter ? { Filter: nbt.compound(stack(filter, 1)), FilterAmount: nbt.int(64) } : {}),
    ...(output ? { OutputInventory: nbt.compound({ Size: nbt.int(1), Items: nbt.list('compound', [nbt.compound({ Slot: nbt.int(0), ...stack(...output) })]) }) } : {}),
  })
  fx.place(C, EXTRUDER, { facing }, data)
  if (rpm !== 0) fx.place(addVec3(C, directionVector(oppositeDirection(facing))), 'create:creative_motor', { facing }, motor(rpm))
  return fx
}

const at = (path: string, value: number | string | null, pos = C): ExtruderCheck => ({ at: 1, pos, path, value })
const change = (path: string, n: number, pos = C): ExtruderCheck => ({ from: 0, to: 1, pos, path, change: n })
const COUNT = 'OutputInventory.Items[0].Count'
const ITEM = 'OutputInventory.Items[0].id'

export function extruderRigs(book: RecipeBook, config: ExtruderConfig): ExtruderRig[] {
  const runsIn = (rpm: number): number => WINDOW / cycleTicks(rpm, config.cycle)!
  /** できた数を比べる速さ。写す間の回数が most 回までで、いっぱいにならない。回数が割り切れない速さなら、その速さに一番近い、割り切れる速さにする */
  const rpms = Array.from({ length: 256 }, (_, n) => n + 1).filter((n) => Number.isInteger(runsIn(n)))
  const near = (rpm: number, most = 57, bonks = 1): number => rpms.filter((n) => runsIn(n) <= most * bonks && runsIn(n) % bonks === 0).sort((a, b) => Math.abs(a - rpm) - Math.abs(b - rpm))[0]!
  const made = (id: string, rules: readonly string[], s: Setup, rpm = 64, most?: number, bonks?: number): ExtruderRig => {
    const setup = { ...s, rpm: Math.sign(rpm) * near(Math.abs(rpm), most, bonks) }
    const fx = build(setup)
    const r = findRecipe(book, sidesOf(fx.toBlueprint(), C, setup.facing ?? 'north'), setup.filter ?? null)
    if (!r?.known) throw new Error(`${id} のレシピが決まらない`)
    const { results, extruding } = r.recipe
    return { id, rules, build: fx, checks: [at(ITEM, results[0]!.item), change(COUNT, (runsIn(setup.rpm) / extruding!.bonks) * results[0]!.count)] }
  }
  const idle = (id: string, rules: readonly string[], s: Setup): ExtruderRig => ({ id, rules, build: build(s), checks: [at(ITEM, null), at('Running', 0), at('Speed', s.rpm === 0 ? 0 : -(s.rpm ?? 64))] })
  const plain = { left: 'minecraft:gold_block' }
  const drained = build({ ...plain, rpm: near(64) })
  const under: Vec3 = [2, 1, 2]
  const over: Vec3 = [2, 3, 2]
  const hopper = (slot: readonly NbtTag[]): RawNbt => nbt.compound({ id: nbt.string('minecraft:hopper'), Items: nbt.list('compound', [...slot]), TransferCooldown: nbt.int(0) })
  drained.place(under, 'minecraft:hopper', { facing: 'down', enabled: 'true' }, hopper([]))
  const refused = build({ ...plain, rpm: 0 }).place(over, 'minecraft:hopper', { facing: 'down', enabled: 'true' }, hopper([nbt.compound({ Slot: nbt.byte(0), ...stack('minecraft:dirt', 5) })]))
  return [
    ...(['north', 'south', 'west', 'east'] as const).flatMap((facing) => [
      made(`facing-${facing}`, ['CX-SHAFT', 'CX-SIDES', 'CX-MATCH', 'CX-RATE'], { ...plain, facing }),
      made(`swapped-${facing}`, ['CX-SIDES', 'CX-MATCH'], { facing, left: 'minecraft:lava', right: 'minecraft:gold_block' }),
    ]),
    ...rpms.filter((n, i) => cycleTicks(n, config.cycle) !== cycleTicks(rpms[i - 1] ?? 0, config.cycle)).filter((n) => runsIn(n) <= 57).map((n) => made(`rpm-${n}`, ['CX-CYCLE', 'CX-RATE'], plain, n)),
    made('rpm-back', ['CX-CYCLE'], plain, -64),
    ...[1, 16, 32, 200].map((rpm): ExtruderRig => ({
      id: `step-${rpm}`,
      rules: ['CX-CYCLE', 'CX-CONFIG'],
      build: build({ ...plain, rpm }),
      checks: [at('Speed', -rpm), at('Network.AddedStress', config.impact.value)],
    })),
    made('triple', ['CX-RATE', 'CX-FULL'], { left: 'minecraft:iron_block', output: ['minecraft:clay', 50] }, 64, 21),
    made('bonks', ['CX-BONKS'], { left: 'minecraft:diamond_block' }, 256, 57, 4),
    made('speed-ok', ['CX-CONDITION'], { left: 'minecraft:emerald_block' }, 128),
    idle('speed-slow', ['CX-CONDITION'], { left: 'minecraft:emerald_block', rpm: 99 }),
    made('world', ['CX-CONDITION'], { left: 'minecraft:lapis_block' }),
    { id: 'chance-zero', rules: ['CX-RATE'], build: build({ left: 'minecraft:coal_block' }), checks: [at(ITEM, null), at('Running', 1)] },
    made('no-catalyst', ['CX-PICK'], { left: 'minecraft:bone_block', right: 'minecraft:bone_block' }),
    made('catalyst', ['CX-PICK'], { left: 'minecraft:bone_block', right: 'minecraft:bone_block', below: 'minecraft:hay_block' }),
    made('catalyst-filter', ['CX-PICK', 'CX-FILTER'], { left: 'minecraft:bone_block', right: 'minecraft:bone_block', below: 'minecraft:hay_block', filter: 'minecraft:calcite' }),
    made('filter-one', ['CX-FILTER'], { left: 'minecraft:bookshelf', filter: 'minecraft:andesite' }),
    made('filter-two', ['CX-FILTER'], { left: 'minecraft:bookshelf', filter: 'minecraft:granite' }),
    idle('filter-none', ['CX-FILTER'], { ...plain, filter: 'minecraft:granite' }),
    idle('one-side', ['CX-MATCH'], { ...plain, right: 'minecraft:air' }),
    idle('single', ['CX-MATCH'], { left: 'minecraft:sponge', right: 'minecraft:air' }),
    idle('stopped', ['CX-CYCLE'], { ...plain, rpm: 0 }),
    { id: 'full', rules: ['CX-FULL'], build: build({ ...plain, rpm: 256, output: ['minecraft:dirt', 62] }), checks: [at(COUNT, 64), at('Running', 0)] },
    { id: 'other', rules: ['CX-FULL'], build: build({ ...plain, output: ['minecraft:stone', 3] }), checks: [at(ITEM, 'minecraft:stone'), at(COUNT, 3), at('Running', 0)] },
    { id: 'drained', rules: ['CX-PORT', 'CX-RATE'], build: drained, checks: [change('Items[0].Count', runsIn(near(64)), under)] },
    { id: 'refused', rules: ['CX-PORT'], build: refused, checks: [at('Items[0].Count', 5, over), at(ITEM, null)] },
  ]
}
