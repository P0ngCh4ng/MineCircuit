// ブロックを置くときの規則（PL-COG-…・PL-BELT-…）を、ゲームと比べるための書き出し（docs/create-verification.md「置き方をゲームと比べる」）。
// デプロイヤーに歯車かベルトコネクターを持たせ、置けるかと、置いた結果を、アプリの計算と比べる。
// 環境変数 MINECIRCUIT_PLACEMENTS_OUT を渡したときだけ、版ごとの .json を書き出す。比べるのは scripts/gameCheck/place.mjs。
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { planBeltConnection } from '../../src/calc/create/createBeltConnector'
import { completeCreateState } from '../../src/calc/create/createDefaultStates'
import { placementProblem } from '../../src/calc/create/createPlacement'
import { AXES, axisDirections, kineticShape, type Axis } from '../../src/calc/create/kineticBlocks'
import { DIRECTIONS, directionAxis, directionVector, oppositeDirection, type Direction } from '../../src/domain/direction'
import { addVec3, type Vec3 } from '../../src/domain/vec3'

import { blueprintFixture, state } from '../fixtures/blueprintFixture'

const OUT = process.env.MINECIRCUIT_PLACEMENTS_OUT ?? ''
const VERSIONS = [
  { name: 'create-0.5.1-fabric', dataVersion: 2975, grass: 'minecraft:grass' },
  { name: 'create-6.0.8-forge', dataVersion: 3465, grass: 'minecraft:grass' },
  { name: 'create-6.0.10', dataVersion: 3955, grass: 'minecraft:short_grass' },
] as const

interface Cell {
  readonly pos: Vec3
  readonly state: string
  /** モーターの回転数 */
  readonly rpm?: number
}

/** 1つの試し方。デプロイヤーが item を target に使ったあとの、blocks の状態を比べる */
interface PlacementCase {
  readonly id: string
  readonly cells: readonly Cell[]
  readonly deployer: { readonly pos: Vec3; readonly state: string }
  readonly item: string
  /** ベルトの1本目のシャフト */
  readonly first?: Vec3
  readonly expected: readonly { readonly pos: Vec3; readonly state: string; readonly belt?: { readonly length: number; readonly index: number } }[]
  /** 置けると計算が予想しているか */
  readonly placed: boolean
  /** 置けないのに、手の物がなくなる */
  readonly consumed?: boolean
  /** 歯車だけ。アプリの計算で置ける軸。ゲームは隣を見て、ねらった軸と別の軸で置くことがある */
  readonly allowedAxes?: readonly Axis[]
}


/** target へ from の側から使うデプロイヤーと、それを回すモーター。間の1マスは空ける */
function deployerAt(target: Vec3, from: Direction): { deployer: PlacementCase['deployer']; motor: Cell } {
  const v = directionVector(from)
  const pos: Vec3 = [target[0] + v[0] * 2, target[1] + v[1] * 2, target[2] + v[2] * 2]
  const s = state('create:deployer', { facing: oppositeDirection(from), axis_along_first: 'false' })
  const face = kineticShape('deployer', s)!.shaftFaces[0]!
  return { deployer: { pos, state: s.key }, motor: { pos: addVec3(pos, directionVector(face)), state: `create:creative_motor[facing=${oppositeDirection(face)}]`, rpm: 256 } }
}

const blueprintOf = (cells: readonly Cell[], size: Vec3, dataVersion: number) => {
  const fx = blueprintFixture({ size, dataVersion })
  for (const c of cells) fx.place(c.pos, c.state)
  return fx.toBlueprint()
}

// ---- 歯車 ----

const COGS = ['create:cogwheel', 'create:large_cogwheel'] as const
const axes = (id: string, more = ''): string[] => AXES.map((a) => `${id}[axis=${a}${more}]`)
const NEIGHBORS: readonly string[] = [
  ...axes('create:cogwheel', ',waterlogged=false'),
  ...axes('create:large_cogwheel', ',waterlogged=false'),
  ...axes('create:andesite_encased_cogwheel', ',bottom_shaft=false,top_shaft=false'),
  ...axes('create:brass_encased_large_cogwheel', ',bottom_shaft=false,top_shaft=false'),
  ...axes('create:shaft', ',waterlogged=false'),
  ...['mechanical_mixer', 'millstone', 'mechanical_arm', 'mechanical_crafter', 'mechanical_pump', 'display_board', 'mechanical_press', 'gearbox', 'mechanical_drill', 'encased_fan'].map((p) => {
    const s = state(`create:${p}`)
    return (completeCreateState(s)?.state ?? s).key
  }),
  'minecraft:stone',
]

function cogCases(dataVersion: number): PlacementCase[] {
  const target: Vec3 = [4, 4, 4]
  return COGS.flatMap((cog) =>
    AXES.flatMap((axis) => {
      const [from, back] = axisDirections(axis)
      const { deployer, motor } = deployerAt(target, from)
      const placedState = state(cog, { axis, waterlogged: 'false' })
      const one = (name: string, around: readonly Cell[]): PlacementCase => {
        const bp = blueprintOf(around, [9, 9, 9], dataVersion)
        const allowedAxes = AXES.filter((a) => placementProblem(bp, target, state(cog, { axis: a, waterlogged: 'false' })) === null)
        const ok = allowedAxes.includes(axis)
        return {
          id: `cog ${cog.slice(7)} ${axis} ${name}`,
          cells: [...around, motor],
          deployer,
          item: cog,
          expected: [{ pos: target, state: ok ? placedState.key : 'minecraft:air' }],
          placed: ok,
          allowedAxes,
        }
      }
      // デプロイヤーの側の隣は空ける
      const sides = DIRECTIONS.filter((d) => directionAxis(d) !== axis || d === back)
      return [one('隣なし', []), ...sides.flatMap((d) => NEIGHBORS.map((n) => one(`${d} に ${n}`, [{ pos: addVec3(target, directionVector(d)), state: n }])))]
    }),
  )
}

// ---- ベルト ----

const shaft = (axis: Axis, wet = false): string => `create:shaft[axis=${axis},waterlogged=${wet}]`

/** 2本目のシャフトへ、軸の向きから使う */
function beltCase(id: string, dataVersion: number, a: Cell, b: Cell, from: Direction, between: readonly Cell[] = [], around: readonly Cell[] = []): PlacementCase {
  const { deployer, motor } = deployerAt(b.pos, from)
  // 支えを先に置く
  const cells = [...around, a, b, ...between]
  const plan = planBeltConnection(blueprintOf(cells, [30, 30, 30], dataVersion), a.pos, b.pos)
  const placed = plan !== null && typeof plan !== 'string'
  return {
    id: `belt ${id}`,
    cells: [...cells, motor],
    deployer,
    item: 'create:belt_connector',
    first: a.pos,
    expected: placed
      ? plan.segments.map((s, index) => ({ pos: s.pos, state: s.after.state!.key, belt: { length: plan.segments.length, index } }))
      : [a, b].map((c) => ({ pos: c.pos, state: c.state })),
    placed,
  }
}

function beltCases(dataVersion: number, grass: string): PlacementCase[] {
  const o: Vec3 = [4, 4, 4]
  const range = [-2, -1, 0, 1, 2]
  const offsets = range.flatMap((x) => range.flatMap((y) => range.map((z): Vec3 => [x, y, z]))).filter((d) => d.some((n) => n !== 0))
  const at = (d: Vec3): Vec3 => addVec3(o, d)
  const out: PlacementCase[] = []
  // 差の全部（−2〜2）。軸の向きにずれたもの、45 度でない斜めも入る
  for (const axis of AXES) {
    for (const d of offsets) {
      const from = axisDirections(axis)[d[AXES.indexOf(axis)]! >= 0 ? 0 : 1]!
      out.push(beltCase(`${axis} の軸、差 ${d.join(' ')}`, dataVersion, { pos: o, state: shaft(axis) }, { pos: at(d), state: shaft(axis) }, from))
    }
  }
  const a = { pos: o, state: shaft('z') }
  const b = { pos: at([3, 0, 0]), state: shaft('z') }
  // 長さ
  for (const n of [18, 19, 20, 21]) out.push(beltCase(`長さ ${n}`, dataVersion, a, { pos: at([n, 0, 0]), state: shaft('z') }, 'south'))
  // 斜めの長さは、位置の差の長さで決まる（14 マスで 19.8、15 マスで 21.2）
  for (const n of [14, 15]) out.push(beltCase(`斜めの長さ ${n}`, dataVersion, a, { pos: at([n, n, 0]), state: shaft('z') }, 'south'))
  // 軸の違い・シャフトでないもの
  for (const s of ['create:shaft[axis=y,waterlogged=false]', 'create:cogwheel[axis=z,waterlogged=false]', 'create:andesite_encased_shaft[axis=z]', 'create:large_cogwheel[axis=z,waterlogged=false]', 'create:gearbox[axis=z]']) {
    out.push(beltCase(`2本目が ${s}`, dataVersion, a, { pos: b.pos, state: s }, 'south'))
    out.push(beltCase(`1本目が ${s}`, dataVersion, { pos: o, state: s }, b, 'south'))
  }
  // 回転の向き
  const drive = (p: Vec3, rpm: number): Cell => ({ pos: addVec3(p, [0, 0, -1]), state: 'create:creative_motor[facing=south]', rpm })
  for (const [x, y] of [[16, 16], [16, -16], [-16, 16], [16, 32]] as const) {
    out.push(speedCase(`回転数 ${x} と ${y}`, dataVersion, a, b, [drive(o, x), drive(b.pos, y)], x * y < 0))
  }
  // 間のマス。支えの要るものは、下か上に支えを置く
  const m = at([1, 0, 0])
  const under = (s: string): Cell[] => [{ pos: addVec3(m, [0, -1, 0]), state: s }]
  const middles: readonly (readonly [string, readonly Cell[]])[] = [
    [shaft('z'), []],
    [shaft('x'), []],
    [shaft('y'), []],
    ['create:cogwheel[axis=z,waterlogged=false]', []],
    ['minecraft:stone', []],
    ['minecraft:cobweb', []],
    ['minecraft:torch', under('minecraft:stone')],
    ['minecraft:dandelion', under('minecraft:dirt')],
    ['minecraft:white_carpet', under('minecraft:stone')],
    ['minecraft:oak_fence', []],
    [grass, under('minecraft:dirt')],
    ['minecraft:fern', under('minecraft:dirt')],
    ['minecraft:dead_bush', under('minecraft:sand')],
    ['minecraft:crimson_roots', under('minecraft:dirt')],
    ['minecraft:warped_roots', under('minecraft:dirt')],
    ['minecraft:nether_sprouts', under('minecraft:dirt')],
    ['minecraft:tall_grass[half=lower]', [...under('minecraft:dirt'), { pos: addVec3(m, [0, 1, 0]), state: 'minecraft:tall_grass[half=upper]' }]],
    ['minecraft:large_fern[half=lower]', [...under('minecraft:dirt'), { pos: addVec3(m, [0, 1, 0]), state: 'minecraft:large_fern[half=upper]' }]],
    ['minecraft:snow[layers=1]', under('minecraft:stone')],
    ['minecraft:snow[layers=2]', under('minecraft:stone')],
    ['minecraft:soul_fire', under('minecraft:soul_sand')],
    ['minecraft:fire', under('minecraft:netherrack')],
    ['minecraft:structure_void', []],
    ['minecraft:hanging_roots', [{ pos: addVec3(m, [0, 1, 0]), state: 'minecraft:dirt' }]],
    ['minecraft:vine[up=true]', [{ pos: addVec3(m, [0, 1, 0]), state: 'minecraft:stone' }]],
    ['minecraft:glow_lichen[down=true]', under('minecraft:stone')],
  ]
  for (const [s, around] of middles) out.push(beltCase(`間に ${s}`, dataVersion, a, b, 'south', [{ pos: m, state: s }], around))
  // ゲームは途中まで敷いてから壊すので、シャフトが残らない。間にベルトがないことだけを見る
  const light = beltCase('間に minecraft:light', dataVersion, a, b, 'south', [{ pos: m, state: 'minecraft:light' }])
  out.push({ ...light, expected: [{ pos: m, state: 'minecraft:light' }], consumed: true })
  // 同じシャフトを2回選んだとき
  out.push(beltCase('同じシャフト', dataVersion, a, a, 'south'))
  // 液体を含むものは、まわりをガラスで囲む
  const near = { pos: at([2, 0, 0]), state: shaft('z') }
  const glass = (['up', 'down', 'north', 'south'] as const).map((d) => ({ pos: addVec3(m, directionVector(d)), state: 'minecraft:glass' }))
  const wet: readonly string[] = ['minecraft:water[level=0]', 'minecraft:lava[level=0]', 'minecraft:seagrass', 'minecraft:tall_seagrass[half=lower]', shaft('z', true)]
  for (const w of wet) out.push(beltCase(`2マス先、間に ${w}`, dataVersion, a, near, 'south', [{ pos: m, state: w }], glass))
  out.push(beltCase('2マス先、両端が水浸し', dataVersion, { pos: o, state: shaft('z', true) }, { pos: near.pos, state: shaft('z', true) }, 'south', [{ pos: m, state: 'minecraft:stone' }]))
  return out
}

/** 両方をモーターで回す。アプリの計算では、つなぐ前の回転数で決まる */
function speedCase(id: string, dataVersion: number, a: Cell, b: Cell, motors: readonly Cell[], opposite: boolean): PlacementCase {
  const { deployer, motor } = deployerAt(b.pos, 'south')
  const speeds = new Map(motors.map((m) => [addVec3(m.pos, [0, 0, 1]).join(), m.rpm!]))
  const plan = planBeltConnection(blueprintOf([a, b], [30, 30, 30], dataVersion), a.pos, b.pos, { speedAt: (p) => speeds.get(p.join()) ?? null })
  const placed = plan !== null && typeof plan !== 'string'
  expect(placed).toBe(!opposite)
  return {
    id: `belt ${id}`,
    cells: [a, b, ...motors, motor],
    deployer,
    item: 'create:belt_connector',
    first: a.pos,
    // 速さの違うモーターは、つないだあとに壊れることがあるので、間の区間だけを見る
    expected: placed ? plan.segments.slice(1, -1).map((s) => ({ pos: s.pos, state: s.after.state!.key })) : [a, b].map((c) => ({ pos: c.pos, state: c.state })),
    placed,
  }
}

describe('置き方の書き出し', () => {
  for (const v of VERSIONS) {
    it(`${v.name}：置けるものと置けないものの両方があり、id が重ならない`, () => {
      const cases = [...cogCases(v.dataVersion), ...beltCases(v.dataVersion, v.grass)]
      expect(new Set(cases.map((c) => c.id)).size).toBe(cases.length)
      for (const kind of ['cog ', 'belt ']) for (const placed of [true, false]) expect(cases.some((c) => c.id.startsWith(kind) && c.placed === placed)).toBe(true)
      if (!OUT) return
      mkdirSync(OUT, { recursive: true })
      writeFileSync(join(OUT, `${v.name}.json`), JSON.stringify(cases))
    })
  }
})

