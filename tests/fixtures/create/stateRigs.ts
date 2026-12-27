// 回るブロックの状態ごとの試験台（docs/create-verification.md「状態ごとにゲームと比べる」）。
// ブロックの一覧（tests/verification/blocks/）から、状態1つずつに小さな設計図を作る。手で並べないので、状態の抜けが出ない。
import { planBeltConnection } from '../../../src/calc/create/createBeltConnector'
import { axisDirections, AXES, isPositive, kineticShape, type Axis, type KineticShape } from '../../../src/calc/create/kineticBlocks'
import type { CalcMode } from '../../../src/calc/calcPlugin'
import { BlockState } from '../../../src/domain/blockState'
import { DIRECTIONS, directionAxis, directionVector, isDirection, oppositeDirection, type Direction } from '../../../src/domain/direction'
import { nbt, type RawNbt } from '../../../src/domain/nbt'
import type { Vec3 } from '../../../src/domain/vec3'
import { blueprintFixture, type BlueprintFixture } from '../blueprintFixture'
import { ownStateRigs, type RigAction } from './ownStateRigs'
import { motor, W } from './rigHelpers'

export interface StateRig {
  /** ファイル名（.nbt を除く） */
  readonly id: string
  /** 確かめる状態（BlockState.key） */
  readonly states: readonly string[]
  readonly title: string
  readonly build: () => BlueprintFixture
  /** 置いたあとに順に行うこと。.nbt には入らない */
  readonly actions?: readonly RigAction[]
  /** 計算の見方。なければ保存された状態 */
  readonly mode?: CalcMode
}

const RPM = 16
const CENTER: Vec3 = [2, 2, 2]
const SIZE: Vec3 = [5, 5, 5]

const add = (a: Vec3, b: Vec3): Vec3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]]
const step = (p: Vec3, d: Direction): Vec3 => add(p, directionVector(d))

/** 自分で回転を出すブロック。モーターをつなぐと向きがぶつかるので、置くだけにする */
const OWN_SOURCE: ReadonlySet<string> = new Set(['creative_motor'])

/** 1つのブロックのまわりに軸を並べるだけでは比べられないブロック → 理由。専用の置き方を作ったら消す */
export const NEEDS_OWN_LAYOUT: Readonly<Record<string, string>> = {
  powered_shaft: '蒸気エンジンにつないだときだけこのブロックになる',
}

/** 前の面に置いたブロックを壊すか、取り込むブロック（ドリル・ベアリング） → その面。ここには軸を置かない */
const TAKES_FRONT: ReadonlySet<string> = new Set(['mechanical_drill', 'mechanical_bearing', 'clockwork_bearing'])

function takenFace(state: BlockState): Direction | null {
  const facing = state.properties.facing
  if (TAKES_FRONT.has(state.id.path) && facing && isDirection(facing)) return facing
  return state.id.path === 'rope_pulley' ? 'down' : null
}

export function ownLayoutReason(state: BlockState): string | null {
  const path = state.id.path
  if (path === 'sequenced_gearshift' && state.properties.state !== '0') return '命令を実行している途中だけの状態。実行中に読む仕組みが要る'
  return NEEDS_OWN_LAYOUT[path] ?? null
}

const slug = (key: string): string => key.replace(/^create:/, '').replace(/[^a-z0-9_]+/g, '-').replace(/-+$/, '')

/** 面 d の隣に、ブロックの方へ軸を出すモーターを置く */
function motorAt(fx: BlueprintFixture, pos: Vec3, d: Direction, rpm = RPM): void {
  fx.place(step(pos, d), 'create:creative_motor', { facing: oppositeDirection(d) }, motor(rpm))
}

function shaftAt(fx: BlueprintFixture, pos: Vec3, d: Direction): void {
  fx.place(step(pos, d), 'create:shaft', { axis: directionAxis(d), ...W })
}

/** powered=true は、信号がないとゲームが false に戻す。軸の口でない面を1つ、信号を出すブロックに使う */
function signalFace(state: BlockState, shape: KineticShape, source: Direction | null, mates: ReadonlyMap<Direction, BlockState>): Direction | null {
  if (state.properties.powered !== 'true') return null
  return DIRECTIONS.find((d) => directionAxis(d) !== shape.axis && d !== source && !shape.shaftFaces.includes(d) && !mates.has(d)) ?? null
}

/**
 * 状態を保つのに要る、隣の同じブロック（向き → 状態）。隣にないと、ゲームが別の状態に変える。
 * チェーンドライブとガントリーのシャフトは part、表示板は up・down が、隣で決まる
 */
function partners(state: BlockState, shape: KineticShape): Map<Direction, BlockState> {
  const out = new Map<Direction, BlockState>()
  const put = (d: Direction, props: Record<string, string>) => out.set(d, new BlockState(state.id, { ...state.properties, ...props }))
  if (shape.chain) {
    const [pos, neg] = axisDirections(shape.chain.connectionAxis)
    const off: Record<string, string> = state.properties.powered === undefined ? {} : { powered: 'false' }
    if (shape.chain.positive) put(pos, { part: 'end', ...off })
    if (shape.chain.negative) put(neg, { part: 'start', ...off })
  }
  if (shape.gantry?.part === 'shaft') {
    const { part } = state.properties
    if (part === 'start' || part === 'middle') put(shape.gantry.facing, { part: 'end' })
    if (part === 'end' || part === 'middle') put(oppositeDirection(shape.gantry.facing), { part: 'start' })
  }
  if (state.id.path === 'display_board') {
    if (state.properties.up === 'true') put('up', { up: 'false', down: 'true' })
    if (state.properties.down === 'true') put('down', { up: 'true', down: 'false' })
  }
  return out
}

/** 状態を保つのに要る、隣の同じブロック（partners）。要らなければ空 */
export function statePartners(state: BlockState): ReadonlyMap<Direction, BlockState> {
  const shape = kineticShape(state.id.path, state)
  return shape ? partners(state, shape) : new Map()
}

/** 真ん中に状態を置き、source の面をモーターで回し、残りの面に軸を置く。軸がつながらない面も置いて、回らないことを比べる */
function shaftRig(state: BlockState, shape: KineticShape, source: Direction | null, dataVersion: number, addon?: AddonShape): BlueprintFixture {
  const fx = blueprintFixture({ size: SIZE, dataVersion })
  // 信号の強さは生データに残る。1個隣の信号ブロックは 15
  const be = state.id.path === 'adjustable_chain_gearshift' && state.properties.powered === 'true' ? nbt.compound({ Signal: nbt.int(15) }) : addon?.nbt
  if (source) fx.place(CENTER, state, be)
  else fx.place(CENTER, state, motor(RPM))
  const mates = partners(state, shape)
  const signal = signalFace(state, shape, source, mates)
  const taken = takenFace(state)
  const signals = addon?.signals ?? (signal ? [signal] : [])
  for (const [d, s] of mates) fx.place(step(CENTER, d), s)
  for (const d of DIRECTIONS) if (d !== source && !signals.includes(d) && d !== taken && !mates.has(d)) shaftAt(fx, CENTER, d)
  for (const d of signals) fx.place(step(CENTER, d), 'minecraft:redstone_block')
  // 回す面に相手のブロックがあれば、その先から回す
  if (source) motorAt(fx, mates.has(source) ? step(CENTER, source) : CENTER, source, addon?.rpm ?? motorSpeed(state, source))
  return fx
}

/** 液体バルブは、回る向きが正なら開き、負なら閉じる。確かめる状態になる向きに回す */
function motorSpeed(state: BlockState, source: Direction): number {
  if (state.id.path !== 'fluid_valve') return RPM
  const want = state.properties.enabled === 'true' ? 1 : -1
  return isPositive(oppositeDirection(source)) ? want * RPM : -want * RPM
}

/** 歯車から回す。小さい歯車は隣の小さい歯車、大きい歯車は斜めの小さい歯車と噛み合う */
function cogRig(state: BlockState, shape: KineticShape, dataVersion: number): BlueprintFixture {
  // 水平の向きを先に使う（表示板の上下は、相手の表示板を置く）
  const [a, b] = (['x', 'z', 'y'] as const).filter((x) => x !== shape.axis).map((x) => axisDirections(x)[0]) as [Direction, Direction]
  const cog = shape.cog === 'large' ? step(step(CENTER, a), b) : step(CENTER, a)
  const fx = blueprintFixture({ size: SIZE, dataVersion })
    .place(CENTER, state)
    .place(cog, 'create:cogwheel', { axis: shape.axis, ...W })
  for (const [d, s] of partners(state, shape)) fx.place(step(CENTER, d), s)
  motorAt(fx, cog, axisDirections(shape.axis)[1])
  for (const d of axisDirections(shape.axis)) shaftAt(fx, CENTER, d)
  return fx
}

/** アドオンの回るブロックの、計算が見る形と、その状態を保つための置き方 */
export interface AddonShape {
  readonly shape: KineticShape
  readonly nbt?: RawNbt
  /** 信号を出すブロックを置く面 */
  readonly signals?: readonly Direction[]
  /** モーターの設定の回転数 */
  readonly rpm?: number
}

/** 回るブロックの状態1つの試験台。軸の口ごとに1つと、歯車があればもう1つ */
export function kineticStateRigs(state: BlockState, dataVersion: number, addonFor?: (source: string) => AddonShape): StateRig[] {
  const path = state.id.path
  const shape = addonFor ? addonFor('').shape : kineticShape(path, state)
  if (!shape || path === 'belt' || ownLayoutReason(state)) return []
  const make = (suffix: string, how: string, build: () => BlueprintFixture): StateRig => ({
    id: `state-${slug(state.key)}--${suffix}`,
    states: [state.key],
    title: `${state.key}：${how}`,
    build,
  })
  const own = addonFor ? [] : ownStateRigs(state, dataVersion)
  if (own.length > 0) return own.map((r) => ({ ...make(r.suffix, r.how, r.build), ...(r.actions ? { actions: r.actions } : {}), ...(r.mode ? { mode: r.mode } : {}) }))
  if (OWN_SOURCE.has(path)) return [make('self', '自分で回る', () => shaftRig(state, shape, null, dataVersion))]
  const rigs = shape.shaftFaces.map((d) => make(d, `${d} の面から回す`, () => shaftRig(state, shape, d, dataVersion, addonFor?.(d))))
  if (shape.cog !== 'none') rigs.push(make('cog', '歯車から回す', () => cogRig(state, shape, dataVersion)))
  return rigs
}

const BELT_LENGTH = 3
const beltAt = (diff: Vec3, n: number): Vec3 => [5 + diff[0] * n, 4 + diff[1] * n, 5 + diff[2] * n]

interface BeltOptions {
  readonly cased: boolean
  readonly rpm: number
  /** 両端の先に、物を受けるデポを置く */
  readonly depots: boolean
}

/** ベルトを掛ける。両端と、間のプーリー1つ。始めの軸をモーターで回し、ほかの軸の口に軸を置く */
function beltRig(axis: Axis, diff: Vec3, o: BeltOptions, dataVersion: number): BlueprintFixture | null {
  const at = (n: number): Vec3 => beltAt(diff, n)
  const fx = blueprintFixture({ size: [11, 9, 11], dataVersion })
  const pulleys = [0, 1, BELT_LENGTH].map(at)
  for (const p of pulleys) fx.place(p, 'create:shaft', { axis, ...W })
  const plan = planBeltConnection(fx.toBlueprint(), at(0), at(BELT_LENGTH))
  if (plan === null || typeof plan === 'string') return null
  for (const s of plan.segments) {
    const be = s.after.blockEntity!
    if (o.cased) fx.place(s.pos, s.after.state!, { casing: 'true' }, nbt.compound([...be.value, ['Casing', nbt.string('ANDESITE')] as const]))
    else fx.place(s.pos, s.after.state!, be)
  }
  const [pos, neg] = axisDirections(axis)
  motorAt(fx, at(0), neg, o.rpm)
  shaftAt(fx, at(0), pos)
  for (const p of pulleys.slice(1)) for (const d of [pos, neg]) shaftAt(fx, p, d)
  if (o.depots && (diff[0] !== 0 || diff[2] !== 0)) {
    fx.place(add(at(0), [-diff[0], 0, -diff[2]]), 'create:depot')
    fx.place(add(at(BELT_LENGTH), [diff[0], 0, diff[2]]), 'create:depot')
  }
  return fx
}

export interface BeltLayout {
  readonly name: string
  readonly title: string
  readonly states: readonly string[]
  /** プーリーでない真ん中の区間 */
  readonly middle: Vec3
  readonly build: () => BlueprintFixture
}

/** ゲームでシャフト2本に掛けられるベルトの、軸と向きとケースの有無のすべて */
export function beltLayouts(dataVersion: number, rpm: number, depots: boolean): BeltLayout[] {
  const steps = [-1, 0, 1]
  const diffs = steps.flatMap((x) => steps.flatMap((y) => steps.map((z): Vec3 => [x, y, z])))
  return AXES.flatMap((axis) =>
    diffs.flatMap((diff) =>
      [false, true].flatMap((cased) => {
        const build = () => beltRig(axis, diff, { cased, rpm, depots }, dataVersion)
        const fx = diff.some((n) => n !== 0) ? build() : null
        if (!fx) return []
        const name = diff.map((n) => (n < 0 ? 'm' : n > 0 ? 'p' : '0')).join('')
        return [
          {
            name: `${axis}-${name}${cased ? '-cased' : ''}`,
            title: `軸 ${axis}、向き (${diff.join(', ')})${cased ? '、ケース付き' : ''}`,
            states: fx.sortedBlocks().filter((s) => s.state.id.path === 'belt').map((s) => s.state.key),
            middle: beltAt(diff, 2),
            build: () => build()!,
          },
        ]
      }),
    ),
  )
}

export function beltStateRigs(dataVersion: number): StateRig[] {
  return beltLayouts(dataVersion, RPM, false).map((b) => ({ id: `state-belt--${b.name}`, states: b.states, title: `ベルト：${b.title}`, build: b.build }))
}
