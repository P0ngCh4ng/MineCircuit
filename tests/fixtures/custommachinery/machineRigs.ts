// Custom Machinery の機械をゲームと比べるための試験台（docs/create-verification.md「Custom Machinery の機械をゲームと比べる」。#237）。
// 機械の定義とレシピは、どれもこのファイルで作る。Modpack のものは写さない。
// 試験台ごとに別の機械（`mc_check:<試験台の名前>`）を使うので、レシピは混ざらない。
import { nbt, type RawNbt } from '../../../src/domain/nbt'
import type { Vec3 } from '../../../src/domain/vec3'
import { blueprintFixture, type BlueprintFixture } from '../blueprintFixture'

export const CHECK_NAMESPACE = 'mc_check'
const MACHINE_BLOCK = 'custommachinery:custom_machine_block'

export type Requirement = Readonly<Record<string, unknown>>

/** JSON で書くレシピ。名前は試験台の中で1つ */
interface JsonRecipe {
  readonly name: string
  readonly requirements: readonly unknown[]
  readonly time?: number
  readonly priority?: number
}

export interface MachineRig {
  readonly id: string
  readonly rules: readonly string[]
  readonly machine: Vec3
  /** 定義の JSON。null なら定義を置かない */
  readonly definition: Readonly<Record<string, unknown>> | null
  readonly recipes: readonly JsonRecipe[]
  /** KubeJS の文。`e.recipes.custommachinery.custom_machine(ID, 時間)` のあとに続ける */
  readonly scripts: readonly string[]
  readonly build: () => BlueprintFixture
}

const FACINGS = ['south', 'west', 'north', 'east'] as const
type Facing = (typeof FACINGS)[number]
const CENTER: Vec3 = [2, 2, 2]

const definition = (components: readonly unknown[] = []) => ({
  name: { text: 'check' },
  appearance: {},
  components,
})
const contraption = (over: Readonly<Record<string, unknown>> = {}) => definition([{ type: 'custommachinery:contraption', ...over }])

const machineNbt = (id: string, more: Readonly<Record<string, RawNbt>> = {}): RawNbt =>
  nbt.compound({ machineID: nbt.string(`${CHECK_NAMESPACE}:${id}`), ...more })

const structure = (pattern: readonly (readonly string[])[], keys: Readonly<Record<string, unknown>>): Requirement => ({ type: 'custommachinery:structure', pattern, keys })
const block = (over: Requirement): Requirement => ({ type: 'custommachinery:block', mode: 'input', action: 'check', whitelist: true, ...over })
const stress = (mode: 'input' | 'output', speed: number, su: number): Requirement => ({ type: 'custommachinery:contraption', mode, speed, stress: su })

type Around = readonly (readonly [Vec3, string, RawNbt?])[]

/** 機械を中央に置き、周りにブロックを置いた試験台 */
function rig(
  id: string,
  rules: readonly string[],
  facing: string,
  around: Around,
  parts: { readonly recipes?: readonly JsonRecipe[]; readonly scripts?: readonly string[]; readonly definition?: MachineRig['definition'] },
): MachineRig {
  return {
    id,
    rules,
    machine: CENTER,
    definition: parts.definition === undefined ? definition() : parts.definition,
    recipes: parts.recipes ?? [],
    scripts: parts.scripts ?? [],
    build: () => {
      const fx = blueprintFixture({ size: [5, 5, 5] }).place(CENTER, MACHINE_BLOCK, { facing }, machineNbt(id))
      for (const [pos, state, be] of around) {
        if (be) fx.place(pos, state, be)
        else fx.place(pos, state)
      }
      return fx
    },
  }
}

const one = (...requirements: readonly unknown[]): { recipes: JsonRecipe[] } => ({ recipes: [{ name: 'only', requirements }] })

/** 南向きの機械から見た位置を、機械の向きまで時計回りに回した、試験台の中の位置 */
function at(facing: Facing, [x, y, z]: Vec3): Vec3 {
  let [px, pz] = [x, z]
  for (let i = 0; i < FACINGS.indexOf(facing); i++) [px, pz] = [-pz, px]
  return [CENTER[0] + px, CENTER[1] + y, CENTER[2] + pz]
}
const turned = (facing: Facing, direction: Facing) => FACINGS[(FACINGS.indexOf(direction) + FACINGS.indexOf(facing)) % 4]!

// ---- 周りの形 ----

/** 左右も前後も上下も違う形。下の段・機械の段・上の段 */
const SHAPE = structure([['   ', ' b ', '  a'], [' f ', ' ma', '   '], ['   ', ' c ', '   ']], {
  a: 'minecraft:stone',
  b: 'minecraft:dirt',
  c: 'minecraft:glass',
  f: 'minecraft:furnace[facing=north]',
})
const shapeCells = (facing: Facing): [Vec3, string][] => [
  [at(facing, [1, 0, 0]), 'minecraft:stone'],
  [at(facing, [1, -1, 1]), 'minecraft:stone'],
  [at(facing, [0, -1, 0]), 'minecraft:dirt'],
  [at(facing, [0, 1, 0]), 'minecraft:glass'],
  [at(facing, [0, 0, -1]), `minecraft:furnace[facing=${turned(facing, 'north')},lit=false]`],
]

const STRUCTURES: MachineRig[] = FACINGS.flatMap((facing) => {
  const cells = shapeCells(facing)
  return [
    rig(`shape-${facing}`, ['CM-STRUCTURE', 'CM-FACING', 'CM-RECIPE', 'CM-DEFINITION'], facing, cells, one(SHAPE)),
    // 1マスずつ欠けた形
    ...cells.map((_, i) => rig(`shape-${facing}-without-${i}`, ['CM-STRUCTURE'], facing, cells.filter((_, k) => k !== i), one(SHAPE))),
    // 向きだけが違う炉
    rig(`shape-${facing}-furnace-turned`, ['CM-STRUCTURE', 'CM-INGREDIENT'], facing, [...cells.slice(0, 4), [cells[4]![0], `minecraft:furnace[facing=${turned(facing, 'east')},lit=false]`]], one(SHAPE)),
    // 隣の向きに回した形
    rig(`shape-${facing}-placed-for-next`, ['CM-STRUCTURE', 'CM-FACING'], facing, shapeCells(turned(facing, 'west')), one(SHAPE)),
  ]
})

/** 形の1マス（南向きのときの東）に書いたものと、置いたもの */
const ingredient = (name: string, facing: Facing, text: string, state: string | null, be?: RawNbt) =>
  rig(`ingredient-${name}-${facing}`, ['CM-INGREDIENT'], facing, state === null ? [] : [be ? [at(facing, [1, 0, 0]), state, be] : [at(facing, [1, 0, 0]), state]], one(structure([['ma']], { a: text })))
const motor = (rpm: number) => nbt.compound({ ScrollValue: nbt.int(rpm) })

const INGREDIENTS: MachineRig[] = [
  ingredient('tag', 'south', `#${CHECK_NAMESPACE}:shell`, 'minecraft:stone'),
  ingredient('tag-other', 'south', `#${CHECK_NAMESPACE}:shell`, 'minecraft:oak_planks'),
  ingredient('tag-no-hash', 'south', `${CHECK_NAMESPACE}:shell`, 'minecraft:dirt'),
  ingredient('tag-none', 'south', `#${CHECK_NAMESPACE}:nothing`, 'minecraft:stone'),
  ingredient('no-namespace', 'south', 'stone', 'minecraft:stone'),
  ingredient('air', 'south', 'minecraft:air', null),
  ingredient('air-filled', 'south', 'minecraft:air', 'minecraft:stone'),
  ingredient('property', 'south', 'minecraft:furnace[lit=true]', 'minecraft:furnace[facing=west,lit=true]'),
  ingredient('property-other', 'south', 'minecraft:furnace[lit=true]', 'minecraft:furnace[facing=west,lit=false]'),
  ingredient('property-default', 'south', 'minecraft:furnace', 'minecraft:furnace[facing=west,lit=true]'),
  ingredient('nbt', 'south', 'create:creative_motor[facing=up]{ScrollValue:48}', 'create:creative_motor[facing=up]', motor(48)),
  ingredient('nbt-other', 'south', 'create:creative_motor[facing=up]{ScrollValue:48}', 'create:creative_motor[facing=up]', motor(32)),
  ingredient('nbt-missing', 'south', 'create:creative_motor[facing=up]{NotThere:1}', 'create:creative_motor[facing=up]', motor(48)),
  // 形と一緒に回るプロパティ。水平の4向きだけの facing・上下も含む facing・axis・四方の接続
  ...FACINGS.flatMap((facing) =>
    FACINGS.flatMap((placed) => [
      ingredient(`horizontal-${placed}`, facing, 'minecraft:furnace[facing=north]', `minecraft:furnace[facing=${placed},lit=false]`),
      ingredient(`six-ways-${placed}`, facing, 'minecraft:barrel[facing=north]', `minecraft:barrel[facing=${placed},open=false]`),
      ingredient(`motor-${placed}`, facing, 'create:creative_motor[facing=north]', `create:creative_motor[facing=${placed}]`, motor(0)),
      ingredient(`machine-${placed}`, facing, `${MACHINE_BLOCK}[facing=north]`, `${MACHINE_BLOCK}[facing=${placed}]`),
    ]),
  ),
  ...FACINGS.flatMap((facing) =>
    ['x', 'y', 'z'].flatMap((axis) => [
      ingredient(`log-${axis}`, facing, 'minecraft:oak_log[axis=x]', `minecraft:oak_log[axis=${axis}]`),
      ingredient(`shaft-${axis}`, facing, 'create:shaft[axis=x]', `create:shaft[axis=${axis},waterlogged=false]`),
    ]),
  ),
  ...FACINGS.map((facing) => ingredient('six-ways-up', facing, 'minecraft:barrel[facing=up]', 'minecraft:barrel[facing=up,open=false]')),
]

// ---- ブロックの条件 ----

const COMPARATORS = ['>>', '>=', '==', '<=', '<<', 'GREATER', 'greater_or_equals', 'EQUALS', 'LESSER_OR_EQUALS', 'lesser'] as const
/** 南向きのとき東の2マス */
const PAIR: Around = [[[3, 2, 2], 'minecraft:stone'], [[3, 2, 3], 'minecraft:dirt']]
const RANGE = { pos: [1, 0, 0, 1, 0, 1], filter: ['minecraft:stone', 'minecraft:dirt'] }

const BLOCKS: MachineRig[] = [
  ...COMPARATORS.flatMap((comparator, i) =>
    [1, 2, 3].map((amount) => rig(`block-${i}-${amount}`, ['CM-BLOCK'], 'south', PAIR, one(block({ ...RANGE, comparator, amount })))),
  ),
  rig('block-default', ['CM-BLOCK'], 'south', PAIR, one(block(RANGE))),
  rig('block-default-none', ['CM-BLOCK'], 'south', [], one(block(RANGE))),
  rig('block-one-cell', ['CM-BLOCK'], 'south', PAIR, one(block({ ...RANGE, pos: [1, 0, 1], filter: ['minecraft:dirt'] }))),
  rig('block-reversed-range', ['CM-BLOCK'], 'south', PAIR, one(block({ ...RANGE, pos: [1, 0, 1, 1, 0, 0], amount: 2 }))),
  rig('block-tag', ['CM-BLOCK', 'CM-INGREDIENT'], 'south', PAIR, one(block({ ...RANGE, filter: [`#${CHECK_NAMESPACE}:shell`], amount: 2 }))),
  rig('block-tag-no-hash', ['CM-BLOCK', 'CM-INGREDIENT'], 'south', PAIR, one(block({ ...RANGE, filter: [`${CHECK_NAMESPACE}:shell`], amount: 2 }))),
  rig('block-tag-and-id', ['CM-BLOCK', 'CM-INGREDIENT'], 'south', PAIR, one(block({ ...RANGE, filter: ['#minecraft:dirt', 'minecraft:stone'], comparator: '==' }))),
  rig('block-blacklist', ['CM-BLOCK'], 'south', PAIR, one(block({ ...RANGE, whitelist: false }))),
  rig('block-blacklist-one', ['CM-BLOCK'], 'south', PAIR, one(block({ ...RANGE, filter: ['minecraft:stone'], whitelist: false, comparator: '==' }))),
  rig('block-blacklist-air', ['CM-BLOCK'], 'south', [PAIR[0]!], one(block({ ...RANGE, whitelist: false, comparator: '==' }))),
  rig('block-no-whitelist', ['CM-BLOCK'], 'south', PAIR, one(block({ ...RANGE, whitelist: undefined, comparator: '==', amount: 0 }))),
  rig('block-no-filter', ['CM-BLOCK'], 'south', PAIR, one(block({ pos: RANGE.pos, whitelist: false, comparator: '==', amount: 2 }))),
  ...FACINGS.flatMap((facing) =>
    FACINGS.flatMap((side) => [
      rig(`block-side-${facing}-${side}`, ['CM-BLOCK', 'CM-FACING'], facing, [[at(side, [1, 0, 1]), 'minecraft:stone']], one(block({ pos: [1, 0, 0, 1, 0, 2], filter: ['minecraft:stone'] }))),
      rig(`block-facing-${facing}-${side}`, ['CM-BLOCK'], facing, [[at(facing, [1, 0, 0]), `minecraft:furnace[facing=${side},lit=false]`]], one(block({ pos: [1, 0, 0], filter: ['minecraft:furnace[facing=north]'] }))),
    ]),
  ),
]

// ---- レシピ ----

const EAST_STONE = structure([['ma']], { a: 'minecraft:stone' })
const EAST_DIRT = structure([['ma']], { a: 'minecraft:dirt' })
const STONE: Around = [[[3, 2, 2], 'minecraft:stone']]

const RECIPES: MachineRig[] = [
  // 足すレシピの順と優先度の順を変え、並びだけでは合わないようにする
  ...[[1, 2, 3], [3, 2, 1], [2, 3, 1], [0, -1, -2], [-3, -2, -1]].map((priorities, i) =>
    rig(`order-${i}`, ['CM-RECIPE-ORDER'], 'south', STONE, { recipes: priorities.map((priority, k) => ({ name: 'abc'[k]!, requirements: [EAST_STONE], priority })) }),
  ),
  rig('order-default', ['CM-RECIPE-ORDER'], 'south', STONE, {
    recipes: [{ name: 'a', requirements: [EAST_STONE], priority: -1 }, { name: 'b', requirements: [EAST_STONE] }, { name: 'c', requirements: [EAST_STONE], priority: -2 }],
  }),
  rig('order-first-unusable', ['CM-RECIPE-ORDER'], 'south', STONE, {
    recipes: [{ name: 'a', requirements: [EAST_DIRT], priority: 5 }, { name: 'b', requirements: [EAST_STONE], priority: 1 }],
  }),
  rig('recipe-empty', ['CM-RECIPE'], 'south', [], one()),
  rig('recipe-two-shapes', ['CM-RECIPE', 'CM-STRUCTURE'], 'south', STONE, one(EAST_STONE, EAST_DIRT)),
  rig('recipe-short-type', ['CM-RECIPE'], 'south', STONE, one({ ...EAST_STONE, type: 'structure' })),
  rig('recipe-unknown-type', ['CM-RECIPE'], 'south', STONE, {
    recipes: [{ name: 'bad', requirements: [EAST_STONE, { type: `${CHECK_NAMESPACE}:unknown` }], priority: 5 }, { name: 'good', requirements: [EAST_STONE] }],
  }),
  rig('recipe-no-requirement-type', ['CM-RECIPE'], 'south', STONE, {
    recipes: [{ name: 'bad', requirements: [EAST_STONE, { pattern: [['m']] }], priority: 5 }, { name: 'good', requirements: [EAST_STONE] }],
  }),
  rig('recipe-broken-structure', ['CM-RECIPE'], 'south', STONE, {
    recipes: [{ name: 'bad', requirements: [{ type: 'custommachinery:structure', pattern: [['ma']] }], priority: 5 }, { name: 'good', requirements: [EAST_STONE] }],
  }),
  rig('recipe-broken-block', ['CM-RECIPE', 'CM-BLOCK'], 'south', STONE, {
    recipes: [{ name: 'bad', requirements: [block({ ...RANGE, comparator: '?', amount: 1 })], priority: 5 }, { name: 'good', requirements: [EAST_STONE] }],
  }),
  rig('recipe-broken-comparator', ['CM-RECIPE', 'CM-BLOCK'], 'south', STONE, {
    recipes: [{ name: 'bad', requirements: [block({ ...RANGE, comparator: '?', amount: 5 })], priority: 5 }, { name: 'good', requirements: [EAST_STONE] }],
  }),
  rig('recipe-unknown-block', ['CM-RECIPE', 'CM-INGREDIENT'], 'south', STONE, {
    recipes: [{ name: 'bad', requirements: [structure([['ma']], { a: `${CHECK_NAMESPACE}:no_block[a=b]` })], priority: 5 }, { name: 'good', requirements: [EAST_STONE] }],
  }),
  rig('structure-no-machine', ['CM-STRUCTURE'], 'south', [], {
    recipes: [{ name: 'bad', requirements: [structure([['a']], { a: 'minecraft:stone' })], priority: 5 }, { name: 'good', requirements: [] }],
  }),
  rig('structure-unknown-letter', ['CM-STRUCTURE'], 'south', STONE, {
    recipes: [{ name: 'bad', requirements: [structure([['m?']], { a: 'minecraft:stone' })], priority: 5 }, { name: 'good', requirements: [EAST_STONE] }],
  }),
  rig('definition-none', ['CM-DEFINITION'], 'south', STONE, { ...one(EAST_STONE), definition: null }),
]

const S = "'minecraft:stone'"
const SCRIPTS: MachineRig[] = [
  rig('script-structure', ['CM-KUBEJS'], 'south', STONE, { scripts: [`.requireStructure([['ma']], { a: ${S} })`] }),
  rig('script-structure-wrong', ['CM-KUBEJS'], 'south', [], { scripts: [`.requireStructure([['ma']], { a: ${S} })`] }),
  rig('script-block', ['CM-KUBEJS'], 'south', PAIR, { scripts: [".requireBlock(['minecraft:stone', 'minecraft:dirt'], true, 1, 0, 0, 1, 0, 1, 2, '==')"] }),
  rig('script-block-wrong', ['CM-KUBEJS'], 'south', PAIR, { scripts: [".requireBlock(['minecraft:stone'], true, 1, 0, 0, 1, 0, 1, 2, '==')"] }),
  rig('script-block-blacklist', ['CM-KUBEJS'], 'south', PAIR, { scripts: [".requireBlock(['minecraft:stone'], false, 1, 0, 0, 1, 0, 1, 1, '==')"] }),
  rig('script-block-default', ['CM-KUBEJS'], 'south', PAIR, { scripts: [".requireBlock(['minecraft:stone'], true, 1, 0, 0, 1, 0, 1)"] }),
  rig('script-priority', ['CM-KUBEJS', 'CM-RECIPE-ORDER'], 'south', STONE, {
    scripts: [`.requireStructure([['ma']], { a: ${S} }).priority(1)`, `.requireStructure([['ma']], { a: ${S} }).priority(3)`, `.requireStructure([['ma']], { a: ${S} }).priority(2)`],
  }),
  rig('script-jei', ['CM-KUBEJS'], 'south', STONE, { scripts: [`.requireStructure([['ma']], { a: ${S} }).jei().requireStructure([['ma']], { a: 'minecraft:dirt' })`] }),
  rig('script-structure-tag', ['CM-KUBEJS', 'CM-INGREDIENT'], 'south', STONE, { scripts: [`.requireStructure([['ma']], { a: '${CHECK_NAMESPACE}:shell' })`] }),
  rig('script-block-tag', ['CM-KUBEJS', 'CM-INGREDIENT'], 'south', PAIR, { scripts: [`.requireBlock(['${CHECK_NAMESPACE}:shell'], true, 1, 0, 0, 1, 0, 1, 2, '==')`] }),
  rig('script-structure-no-machine', ['CM-KUBEJS'], 'south', STONE, {
    scripts: [`.requireStructure([['ma']], { a: ${S} })`, `.requireStructure([['a']], { a: ${S} }).priority(5)`],
  }),
  rig('script-structure-unknown-letter', ['CM-KUBEJS'], 'south', STONE, {
    scripts: [`.requireStructure([['ma']], { a: ${S} })`, `.requireStructure([['m?']], { a: ${S} }).priority(5)`],
  }),
  rig('script-structure-unused-letter', ['CM-KUBEJS'], 'south', STONE, { scripts: [`.requireStructure([['ma']], { a: ${S}, b: ${S} })`] }),
  rig('script-bad-block', ['CM-KUBEJS'], 'south', STONE, {
    // 比べ方を読めないと投げるので、その前に足したレシピだけが残る
    scripts: [`.requireStructure([['ma']], { a: ${S} })`, `.requireBlock(['minecraft:stone'], true, 1, 0, 0, 1, 0, 1, 1, '?').priority(5)`],
  }),
]

// ---- 応力 ----

/** 機械の上からモーターで回す（軸を1つはさむ） */
const above = (rpm: number): Around => [[[2, 4, 2], 'create:creative_motor[facing=down]', motor(rpm)], [[2, 3, 2], 'create:shaft[axis=y,waterlogged=false]']]
const FACES: readonly (readonly [string, Vec3, string, string])[] = [
  ['up', [2, 3, 2], 'y', 'down'],
  ['down', [2, 1, 2], 'y', 'up'],
  ['north', [2, 2, 1], 'z', 'south'],
  ['south', [2, 2, 3], 'z', 'north'],
  ['west', [1, 2, 2], 'x', 'east'],
  ['east', [3, 2, 2], 'x', 'west'],
]
/** source の面からモーターで回し、ほかの5面に軸を置く */
const around6 = (source: string): Around =>
  FACES.map(([name, pos, axis, toward]) =>
    name === source ? ([pos, `create:creative_motor[facing=${toward}]`, motor(48)] as const) : ([pos, `create:shaft[axis=${axis},waterlogged=false]`] as const),
  )

const SIDES: MachineRig[] = [
  rig('sides-all', ['CM-STRESS-SIDES'], 'north', around6('up'), { definition: contraption({ stress_impact: 2 }) }),
  ...FACINGS.flatMap((facing) =>
    ['top', 'bottom', 'front', 'back', 'left', 'right'].flatMap((side) =>
      // 閉じた面から回す回と、ほかの面から回す回
      ['up', 'down', 'north', 'west'].map((source) =>
        rig(`sides-${facing}-${side}-from-${source}`, ['CM-STRESS-SIDES', 'CM-FACING'], facing, around6(source), { definition: contraption({ config: { [side]: 'none' } }) }),
      ),
    ),
  ),
  ...['none', 'both', 'input', 'output'].map((mode) => rig(`sides-mode-${mode}`, ['CM-STRESS-SIDES'], 'north', around6('up'), { definition: contraption({ config: { left: mode } }) })),
  rig('sides-default-none', ['CM-STRESS-SIDES'], 'north', around6('up'), { definition: contraption({ config: { default: 'none', top: 'both', left: 'both' } }) }),
  rig('sides-short-type', ['CM-STRESS-SIDES'], 'north', around6('up'), { definition: definition([{ type: 'contraption', stress_impact: 2 }]) }),
  rig('sides-other-type', ['CM-STRESS-SIDES'], 'north', around6('up'), { definition: definition([{ type: 'custommachinerycreate:contraption', stress_impact: 2 }]) }),
  rig('sides-no-contraption', ['CM-STRESS-SIDES'], 'north', around6('up'), {}),
]

const uses = (name: string, speed: number, su: number, priority = 0): JsonRecipe => ({ name, requirements: [stress('input', speed, su)], priority })

const STRESS_IN: MachineRig[] = [
  ...[
    [64, 63], [64, 64], [64, 65], [64, -64], [64, -63], [64.9, 64], [64.9, 63], [0, 0], [0, 16], [1, 0], [-64, 64], [-64, 32],
  ].map(([needs, given]) => rig(`in-${needs}-at-${given}`, ['CM-STRESS-IN'], 'north', above(given!), { recipes: [uses('only', needs!, 8)], definition: contraption({ stress_impact: 2 }) })),
  // 整数でない回転数（33 RPM を歯車で半分にした 16.5 RPM）
  ...[16, 16.2, 16.5, 16.9, 17].map((needs) =>
    rig(`in-${needs}-at-16.5`, ['CM-STRESS-IN'], 'north', [
      [[2, 3, 2], 'create:large_cogwheel[axis=y,waterlogged=false]'],
      [[3, 3, 3], 'create:cogwheel[axis=y,waterlogged=false]'],
      [[3, 2, 3], 'create:creative_motor[facing=up]', motor(33)],
    ], { recipes: [uses('only', needs, 8)], definition: contraption({ stress_impact: 2 }) }),
  ),
  rig('in-not-connected', ['CM-STRESS-IN'], 'north', [], { recipes: [uses('only', 16, 8)], definition: contraption() }),
  rig('in-overload-idle', ['CM-STRESS-IN'], 'north', above(64), { recipes: [uses('only', 16, 8)], definition: contraption({ stress_impact: 1000000 }) }),
  rig('in-overload-recipe', ['CM-STRESS-IN'], 'north', above(64), { recipes: [uses('only', 16, 1000000)], definition: contraption({ stress_impact: 2 }) }),
  rig('in-second-recipe', ['CM-STRESS-IN', 'CM-RECIPE-ORDER'], 'north', above(64), { recipes: [uses('fast', 128, 16, 2), uses('slow', 32, 4, 1)], definition: contraption() }),
  rig('in-first-recipe', ['CM-STRESS-IN', 'CM-RECIPE-ORDER'], 'north', above(128), { recipes: [uses('fast', 128, 16, 2), uses('slow', 32, 4, 1)], definition: contraption() }),
  rig('in-with-structure', ['CM-STRESS-IN', 'CM-STRUCTURE'], 'north', [...above(64), [[1, 2, 2], 'minecraft:stone']], {
    recipes: [{ name: 'only', requirements: [stress('input', 32, 4), EAST_STONE] }],
    definition: contraption(),
  }),
  // 応力を使わないレシピと使うレシピがある機械
  rig('in-plain-first', ['CM-STRESS-IN', 'CM-RECIPE-ORDER'], 'north', above(64), { recipes: [{ name: 'plain', requirements: [], priority: 2 }, uses('su', 32, 4, 1)], definition: contraption({ stress_impact: 2 }) }),
  rig('in-plain-last', ['CM-STRESS-IN', 'CM-RECIPE-ORDER'], 'north', above(64), { recipes: [{ name: 'plain', requirements: [], priority: 1 }, uses('su', 32, 4, 2)], definition: contraption({ stress_impact: 2 }) }),
  rig('in-plain-only', ['CM-STRESS-IN'], 'north', above(64), { recipes: [{ name: 'plain', requirements: [] }], definition: contraption({ stress_impact: 2 }) }),
  rig('in-no-contraption', ['CM-STRESS-IN'], 'north', above(64), { recipes: [uses('only', 32, 4)] }),
  rig('script-uses-stress', ['CM-KUBEJS', 'CM-STRESS-IN'], 'north', above(64), { scripts: ['.requireSU(32, 4)'], definition: contraption({ stress_impact: 1 }) }),
  rig('script-negative', ['CM-KUBEJS', 'CM-STRESS-IN'], 'north', above(64), { scripts: ['.requireSU(32, 4).priority(9)', '.requireSU(-16, 4)'], definition: contraption({ stress_impact: 1 }) }),
  rig('script-uses-speed-only', ['CM-KUBEJS', 'CM-STRESS-IN'], 'north', above(64), { scripts: ['.requireSU(32)'], definition: contraption({ stress_impact: 1 }) }),
]

const LINE: Around = [[[2, 3, 2], 'create:shaft[axis=y,waterlogged=false]'], [[2, 1, 2], 'create:shaft[axis=y,waterlogged=false]']]
const makesStress = (speed: number, su: number, ...more: readonly unknown[]): JsonRecipe => ({ name: 'only', requirements: [stress('output', speed, su), ...more], time: 200 })

const STRESS_OUT: MachineRig[] = [
  ...[[32, 64], [-32, 64], [64, 1.5], [0, 64], [256, 4], [32, 0], [17.5, 3]].map(([speed, su]) =>
    rig(`out-${speed}-${su}`, ['CM-STRESS-OUT'], 'north', LINE, { recipes: [makesStress(speed!, su!)], definition: contraption() }),
  ),
  rig('out-with-load', ['CM-STRESS-OUT'], 'north', [...LINE, [[2, 4, 2], 'create:encased_fan[facing=up]']], { recipes: [makesStress(32, 64)], definition: contraption() }),
  rig('out-overload', ['CM-STRESS-OUT'], 'north', [...LINE, [[2, 4, 2], 'create:encased_fan[facing=up]']], { recipes: [makesStress(32, 1)], definition: contraption() }),
  rig('out-with-impact', ['CM-STRESS-OUT'], 'north', LINE, { recipes: [makesStress(32, 64)], definition: contraption({ stress_impact: 3 }) }),
  rig('out-structure-wrong', ['CM-STRESS-OUT'], 'north', LINE, { recipes: [makesStress(32, 64, EAST_STONE)], definition: contraption({ stress_impact: 3 }) }),
  rig('out-structure', ['CM-STRESS-OUT'], 'north', [...LINE, [[1, 2, 2], 'minecraft:stone']], { recipes: [makesStress(32, 64, EAST_STONE)], definition: contraption() }),
  // 上からのモーターが、同じ向き・逆の向きに、機械より速く・遅く回す
  ...[64, -64, 16, -16, 32, -32].map((rpm) => rig(`out-with-motor-${rpm}`, ['CM-STRESS-OUT'], 'north', above(rpm), { recipes: [makesStress(32, 64)], definition: contraption() })),
  rig('out-plain-first', ['CM-STRESS-OUT', 'CM-RECIPE-ORDER'], 'north', LINE, { recipes: [{ name: 'plain', requirements: [], priority: 2 }, makesStress(32, 64)], definition: contraption() }),
  rig('out-and-in', ['CM-STRESS-OUT', 'CM-STRESS-IN'], 'north', above(-64), { recipes: [{ name: 'only', requirements: [stress('input', 32, 4), stress('output', 128, 64)] }], definition: contraption() }),
  rig('out-then-in', ['CM-STRESS-OUT', 'CM-STRESS-IN'], 'north', above(-64), { recipes: [{ name: 'only', requirements: [stress('output', 128, 64), stress('input', 32, 4)] }], definition: contraption() }),
  rig('out-closed-side', ['CM-STRESS-OUT', 'CM-STRESS-SIDES'], 'north', LINE, { recipes: [makesStress(32, 64)], definition: contraption({ config: { top: 'none' } }) }),
  rig('script-makes-stress', ['CM-KUBEJS', 'CM-STRESS-OUT'], 'north', LINE, { scripts: ['.produceSU(32, 64)'], definition: contraption() }),
]

// ---- 材料 ----

const STORAGE = [
  { type: 'custommachinery:item', id: 'in', mode: 'input', capacity: 64 },
  { type: 'custommachinery:item', id: 'out', mode: 'output', capacity: 64 },
  { type: 'custommachinery:fluid', id: 'tank_in', mode: 'input', capacity: 810000 },
  { type: 'custommachinery:fluid', id: 'tank_out', mode: 'output', capacity: 810000 },
  { type: 'custommachinery:energy', capacity: 100000 },
]
/** 材料の入った機械の生データ（componentManager）。石 64 個・水 1000 mB・電気 50000 */
const stored = nbt.compound({
  items: nbt.list('compound', [nbt.compound({ slotID: nbt.string('in'), id: nbt.string('minecraft:stone'), Count: nbt.byte(64) })]),
  fluids: nbt.list('compound', [nbt.compound({ id: nbt.string('tank_in'), stack: nbt.compound({ id: nbt.string('minecraft:water'), amount: nbt.long(81000n) }) })]),
  energy: nbt.long(50000n),
})
/** 1つずつ、材料があるときにレシピが動くかを見る。時間は長くし、読む前に材料がなくならないようにする */
const MATERIAL_CHAINS: readonly (readonly [string, string, Requirement])[] = [
  ['item', ".requireItem('minecraft:stone')", { type: 'custommachinery:item', mode: 'input', item: 'minecraft:stone', amount: 1 }],
  ['item-many', ".requireItem('2x minecraft:stone', 'in')", { type: 'custommachinery:item', mode: 'input', item: 'minecraft:stone', amount: 2, slot: 'in' }],
  ['item-tag', `.requireItemTag('#${CHECK_NAMESPACE}:shell', 2)`, { type: 'custommachinery:item', mode: 'input', item: `#${CHECK_NAMESPACE}:shell`, amount: 2 }],
  ['item-made', ".produceItem('minecraft:dirt')", { type: 'custommachinery:item', mode: 'output', item: 'minecraft:dirt', amount: 1 }],
  ['item-chance', ".produceItem('minecraft:dirt').chance(0.5)", { type: 'custommachinery:item', mode: 'output', item: 'minecraft:dirt', amount: 1, chance: 0.5 }],
  ['fluid', ".requireFluid(Fluid.of('minecraft:water', 81))", { type: 'custommachinery:fluid', mode: 'input', fluid: 'minecraft:water', amount: 81 }],
  ['fluid-tag', ".requireFluidTag('#minecraft:water', 81)", { type: 'custommachinery:fluid', mode: 'input', fluid: '#minecraft:water', amount: 81 }],
  ['fluid-made', ".produceFluid(Fluid.of('minecraft:lava', 81))", { type: 'custommachinery:fluid', mode: 'output', fluid: 'minecraft:lava', amount: 81 }],
  ['fluid-tick', ".requireFluidPerTick(Fluid.of('minecraft:water', 1))", { type: 'custommachinery:fluid_per_tick', mode: 'input', fluid: 'minecraft:water', amount: 1 }],
  ['fluid-tag-tick', ".requireFluidTagPerTick('#minecraft:water', 1)", { type: 'custommachinery:fluid_per_tick', mode: 'input', fluid: '#minecraft:water', amount: 1 }],
  ['fluid-made-tick', ".produceFluidPerTick(Fluid.of('minecraft:lava', 1))", { type: 'custommachinery:fluid_per_tick', mode: 'output', fluid: 'minecraft:lava', amount: 1 }],
  ['energy', '.requireEnergy(10)', { type: 'custommachinery:energy', mode: 'input', amount: 10 }],
  ['energy-made', '.produceEnergy(10)', { type: 'custommachinery:energy', mode: 'output', amount: 10 }],
  ['energy-tick', '.requireEnergyPerTick(1)', { type: 'custommachinery:energy_per_tick', mode: 'input', amount: 1 }],
  ['energy-made-tick', '.produceEnergyPerTick(1)', { type: 'custommachinery:energy_per_tick', mode: 'output', amount: 1 }],
]
const withStorage = (r: MachineRig): MachineRig => ({ ...r, build: () => r.build().place(CENTER, MACHINE_BLOCK, { facing: 'south' }, machineNbt(r.id, { componentManager: stored })) })
const MATERIALS: MachineRig[] = MATERIAL_CHAINS.flatMap(([name, chain, requirement]) => [
  withStorage(rig(`material-${name}`, ['CM-RECIPE'], 'south', [], { ...one(requirement), definition: definition(STORAGE) })),
  withStorage(rig(`script-material-${name}`, ['CM-KUBEJS'], 'south', [], { scripts: [chain], definition: definition(STORAGE) })),
])

export const MACHINE_RIGS: readonly MachineRig[] = [...STRUCTURES, ...INGREDIENTS, ...BLOCKS, ...RECIPES, ...SCRIPTS, ...SIDES, ...STRESS_IN, ...STRESS_OUT, ...MATERIALS]

const SHELL = JSON.stringify({ values: ['minecraft:stone', 'minecraft:dirt'] })

/** 試験台が使う機械の定義・レシピ・タグ・スクリプト。Modpack のフォルダからの相対パス → 中身 */
export function machineRigFiles(rigs: readonly MachineRig[] = MACHINE_RIGS): Map<string, string> {
  const data = `kubejs/data/${CHECK_NAMESPACE}`
  const files = new Map([[`${data}/tags/blocks/shell.json`, SHELL]])
  files.set(`${data}/tags/items/shell.json`, SHELL)
  const lines: string[] = []
  for (const r of rigs) {
    const machine = `${CHECK_NAMESPACE}:${r.id}`
    if (r.definition) files.set(`${data}/machines/${r.id}.json`, JSON.stringify(r.definition))
    for (const { name, requirements, time, priority } of r.recipes) {
      files.set(`${data}/recipes/${r.id}/${name}.json`, JSON.stringify({ type: 'custommachinery:custom_machine', machine, time: time ?? 20, requirements, ...(priority === undefined ? {} : { priority }) }))
    }
    // 1つが投げても、ほかの試験台のレシピは足されるように、試験台ごとに分ける
    if (r.scripts.length > 0) lines.push(`onEvent('recipes', (e) => {\n${r.scripts.map((s, i) => `  e.recipes.custommachinery.custom_machine('${machine}', 20)${s}.id('${machine}/${i}')\n`).join('')}})\n`)
  }
  files.set('kubejs/server_scripts/check.js', lines.join(''))
  return files
}
