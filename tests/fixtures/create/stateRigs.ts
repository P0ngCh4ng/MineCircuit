// 回るブロックの状態ごとの試験台（docs/create-verification.md「状態ごとにゲームと比べる」）。
// ブロックの一覧（tests/verification/blocks/）から、状態1つずつに小さな設計図を作る。手で並べないので、状態の抜けが出ない。
import { planBeltConnection } from '../../../src/calc/create/createBeltConnector'
import { axisDirections, AXES, kineticShape, type Axis, type KineticShape } from '../../../src/calc/create/kineticBlocks'
import { BlockState } from '../../../src/domain/blockState'
import { DIRECTIONS, directionAxis, directionVector, oppositeDirection, type Direction } from '../../../src/domain/direction'
import { nbt } from '../../../src/domain/nbt'
import type { Vec3 } from '../../../src/domain/vec3'
import { blueprintFixture, type BlueprintFixture } from '../blueprintFixture'
import { motor, W } from './rigHelpers'

export interface StateRig {
  /** ファイル名（.nbt を除く） */
  readonly id: string
  /** 確かめる状態（BlockState.key） */
  readonly states: readonly string[]
  readonly title: string
  readonly build: () => BlueprintFixture
}

const RPM = 16
const CENTER: Vec3 = [2, 2, 2]

const add = (a: Vec3, b: Vec3): Vec3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]]
const step = (p: Vec3, d: Direction): Vec3 => add(p, directionVector(d))

/** 自分で回転を出すブロック。モーターをつなぐと向きがぶつかるので、置くだけにする */
const OWN_SOURCE: ReadonlySet<string> = new Set(['creative_motor'])

/** 1つのブロックのまわりに軸を並べるだけでは比べられないブロック → 理由。専用の置き方を作ったら消す */
export const NEEDS_OWN_LAYOUT: Readonly<Record<string, string>> = {
  hand_crank: '人が回す操作が要る',
  water_wheel: '水を流す置き方が要る',
  large_water_wheel: '3×3 の大きさがあり、水を流す置き方が要る',
  windmill_bearing: '帆を付けて組み立てる操作が要る',
  powered_shaft: '蒸気エンジンにつないだときだけこのブロックになる',
  gantry_carriage: 'ガントリーのシャフトに付けたときだけ回る',
}

export function ownLayoutReason(path: string): string | null {
  return path.endsWith('valve_handle') ? NEEDS_OWN_LAYOUT.hand_crank! : (NEEDS_OWN_LAYOUT[path] ?? null)
}

const slug = (key: string): string => key.replace(/^create:/, '').replace(/[^a-z0-9_]+/g, '-').replace(/-+$/, '')

/** 面 d の隣に、ブロックの方へ軸を出すモーターを置く */
function motorAt(fx: BlueprintFixture, pos: Vec3, d: Direction): void {
  fx.place(step(pos, d), 'create:creative_motor', { facing: oppositeDirection(d) }, motor(RPM))
}

function shaftAt(fx: BlueprintFixture, pos: Vec3, d: Direction): void {
  fx.place(step(pos, d), 'create:shaft', { axis: directionAxis(d), ...W })
}

/** powered=true は、信号がないとゲームが false に戻す。軸の口でない面を1つ、信号を出すブロックに使う */
function signalFace(state: BlockState, shape: KineticShape, source: Direction | null): Direction | null {
  if (state.properties.powered !== 'true') return null
  return DIRECTIONS.find((d) => directionAxis(d) !== shape.axis && d !== source && !shape.shaftFaces.includes(d)) ?? null
}

/** 真ん中に状態を置き、source の面をモーターで回し、残りの面に軸を置く。軸がつながらない面も置いて、回らないことを比べる */
function shaftRig(state: BlockState, shape: KineticShape, source: Direction | null, dataVersion: number): BlueprintFixture {
  const fx = blueprintFixture({ size: [5, 5, 5], dataVersion })
  if (source) fx.place(CENTER, state)
  else fx.place(CENTER, state, motor(RPM))
  const signal = signalFace(state, shape, source)
  for (const d of DIRECTIONS) if (d !== source && d !== signal) shaftAt(fx, CENTER, d)
  if (signal) fx.place(step(CENTER, signal), 'minecraft:redstone_block')
  if (source) motorAt(fx, CENTER, source)
  return fx
}

/** 歯車から回す。小さい歯車は隣の小さい歯車、大きい歯車は斜めの小さい歯車と噛み合う */
function cogRig(state: BlockState, shape: KineticShape, dataVersion: number): BlueprintFixture {
  const [a, b] = AXES.filter((x) => x !== shape.axis).map((x) => axisDirections(x)[0]) as [Direction, Direction]
  const cog = shape.cog === 'large' ? step(step(CENTER, a), b) : step(CENTER, a)
  const fx = blueprintFixture({ size: [5, 5, 5], dataVersion })
    .place(CENTER, state)
    .place(cog, 'create:cogwheel', { axis: shape.axis, ...W })
  motorAt(fx, cog, axisDirections(shape.axis)[1])
  for (const d of axisDirections(shape.axis)) shaftAt(fx, CENTER, d)
  return fx
}

/** 回るブロックの状態1つの試験台。軸の口ごとに1つと、歯車があればもう1つ */
export function kineticStateRigs(state: BlockState, dataVersion: number): StateRig[] {
  const path = state.id.path
  const shape = kineticShape(path, state)
  if (!shape || path === 'belt' || ownLayoutReason(path)) return []
  const make = (suffix: string, how: string, build: () => BlueprintFixture): StateRig => ({
    id: `state-${slug(state.key)}--${suffix}`,
    states: [state.key],
    title: `${state.key}：${how}`,
    build,
  })
  if (OWN_SOURCE.has(path)) return [make('self', '自分で回る', () => shaftRig(state, shape, null, dataVersion))]
  const rigs = shape.shaftFaces.map((d) => make(d, `${d} の面から回す`, () => shaftRig(state, shape, d, dataVersion)))
  if (shape.cog !== 'none') rigs.push(make('cog', '歯車から回す', () => cogRig(state, shape, dataVersion)))
  return rigs
}

/** ベルトを掛ける。両端と、間のプーリー1つ。始めの軸をモーターで回し、ほかの軸の口に軸を置く */
function beltRig(axis: Axis, diff: Vec3, cased: boolean, dataVersion: number): BlueprintFixture | null {
  const LENGTH = 3
  const start: Vec3 = [4, 4, 4]
  const at = (n: number): Vec3 => [start[0] + diff[0] * n, start[1] + diff[1] * n, start[2] + diff[2] * n]
  const fx = blueprintFixture({ size: [9, 9, 9], dataVersion })
  const pulleys = [0, 1, LENGTH].map(at)
  for (const p of pulleys) fx.place(p, 'create:shaft', { axis, ...W })
  const plan = planBeltConnection(fx.toBlueprint(), at(0), at(LENGTH))
  if (plan === null || typeof plan === 'string') return null
  for (const s of plan.segments) {
    const be = s.after.blockEntity!
    if (cased) fx.place(s.pos, s.after.state!, { casing: 'true' }, nbt.compound([...be.value, ['Casing', nbt.string('ANDESITE')] as const]))
    else fx.place(s.pos, s.after.state!, be)
  }
  const [pos, neg] = axisDirections(axis)
  motorAt(fx, at(0), neg)
  shaftAt(fx, at(0), pos)
  for (const p of pulleys.slice(1)) for (const d of [pos, neg]) shaftAt(fx, p, d)
  return fx
}

/** ゲームでシャフト2本に掛けられるベルトの、軸と向きのすべて */
export function beltStateRigs(dataVersion: number): StateRig[] {
  const rigs: StateRig[] = []
  const steps = [-1, 0, 1]
  for (const axis of AXES) {
    for (const x of steps) {
      for (const y of steps) {
        for (const z of steps) {
          if (x === 0 && y === 0 && z === 0) continue
          const diff: Vec3 = [x, y, z]
          const name = diff.map((n) => (n < 0 ? 'm' : n > 0 ? 'p' : '0')).join('')
          for (const cased of [false, true]) {
            const fx = beltRig(axis, diff, cased, dataVersion)
            if (!fx) continue
            rigs.push({
              id: `state-belt--${axis}-${name}${cased ? '-cased' : ''}`,
              states: fx.sortedBlocks().filter((s) => s.state.id.path === 'belt').map((s) => s.state.key),
              title: `ベルト：軸 ${axis}、向き (${diff.join(', ')})${cased ? '、ケース付き' : ''}`,
              build: () => beltRig(axis, diff, cased, dataVersion)!,
            })
          }
        }
      }
    }
  }
  return rigs
}
