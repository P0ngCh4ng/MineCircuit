// 専用の置き方が要る、回るブロックの状態ごとの試験台（docs/create-verification.md「状態ごとにゲームと比べる」）。
// まわりに軸を並べるだけでは回らないか、壊れるもの：ハンドル、水車、ガントリーの台車。
import type { CalcMode } from '../../../src/calc/calcPlugin'
import { axisDirections, AXES, isCrank, kineticShape } from '../../../src/calc/create/kineticBlocks'
import { clockwiseAround } from '../../../src/calc/create/waterWheel'
import { BlockState } from '../../../src/domain/blockState'
import { DIRECTIONS, directionAxis, directionVector, isDirection, oppositeDirection, type Direction } from '../../../src/domain/direction'
import { ResourceLocation } from '../../../src/domain/resourceLocation'
import { nbt } from '../../../src/domain/nbt'
import type { Vec3 } from '../../../src/domain/vec3'
import { blueprintFixture, type BlueprintFixture } from '../blueprintFixture'
import { motor, W } from './rigHelpers'

/** 置いたあとに、1つのブロックを置き換える（空気なら取り除く） */
export interface RigAction {
  readonly pos: Vec3
  /** setblock に渡す形（'create:shaft[axis=x]{…}'） */
  readonly block: string
  /** 行ったあとに待つ秒数 */
  readonly wait: number
}

export interface OwnRig {
  readonly suffix: string
  readonly how: string
  readonly actions?: readonly RigAction[]
  readonly mode?: CalcMode
  readonly build: () => BlueprintFixture
}

const RPM = 16
/** 人が回している残りの tick。比べている間に 0 にならない大きさ */
const IN_USE = 1_000_000_000

const add = (a: Vec3, b: Vec3): Vec3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]]
/** p から、向き d に n マス進んだ位置 */
const go = (p: Vec3, d: Direction, n = 1): Vec3 => {
  const v = directionVector(d)
  return add(p, [v[0] * n, v[1] * n, v[2] * n])
}
const facingOf = (s: BlockState): Direction => {
  const f = s.properties.facing
  if (!f || !isDirection(f)) throw new Error(`向きがない：${s.key}`)
  return f
}

const AIR = 'minecraft:air'

/**
 * ハンドル。回している途中の生データを入れ、後ろの軸を回す。
 * ゲームは、生データだけでは回し始めない。モーターで一度回してから外すと、ハンドルが自分の回転数を決め直す（GeneratingKineticBlockEntity.removeSource）
 */
function crankRigs(state: BlockState, dataVersion: number): OwnRig[] {
  const c: Vec3 = [2, 2, 2]
  const facing = facingOf(state)
  const back = oppositeDirection(facing)
  const end = go(c, back, 2)
  const spin: RigAction[] = [
    { pos: end, block: `create:creative_motor[facing=${facing}]{ScrollValue:${RPM}}`, wait: 2 },
    { pos: end, block: AIR, wait: 2 },
  ]
  return [false, true].map((backwards) => ({
    suffix: backwards ? 'backwards' : 'forwards',
    how: `${backwards ? '逆向きに' : ''}回している途中`,
    actions: spin,
    build: () => {
      const be = nbt.compound({ InUse: nbt.int(IN_USE), Backwards: nbt.byte(backwards ? 1 : 0) })
      return blueprintFixture({ size: [5, 5, 5], dataVersion })
        .place(c, state, be)
        .place(go(c, back), 'create:shaft', { axis: directionAxis(facing), ...W })
    },
  }))
}

/**
 * 水車。水源から水車の縁を流れて落ちる水を、ガラスで囲む。流れの向きを2通り作る。
 * 大きな水車は、まわりの羽の台8マスも置く。extension=true は、軸の負の側にもう1つ大きな水車があるときの状態
 */
function wheelRigs(state: BlockState, dataVersion: number): OwnRig[] {
  const large = state.id.path === 'large_water_wheel'
  const axis = large ? (state.properties.axis as 'x' | 'y' | 'z') : directionAxis(facingOf(state))
  const r = large ? 2 : 1
  const c: Vec3 = large ? [3, 3, 3] : [2, 2, 2]
  const size = c[0] * 2 + 1
  const [front, back] = axisDirections(axis)
  // 水が縁を流れる側。軸が水平なら上
  const u: Direction = axis === 'y' ? 'north' : 'up'
  const v = axisDirections(AXES.find((a) => a !== axis && a !== directionAxis(u))!)
  const placeWheel = (fx: BlueprintFixture, at: Vec3, s: BlockState): void => {
    fx.place(at, s)
    if (!large) return
    for (const side of DIRECTIONS.filter((d) => directionAxis(d) !== axis)) {
      const corner = clockwiseAround(side, axis)
      fx.place(go(at, side), 'create:water_wheel_structure', { facing: oppositeDirection(side) })
      fx.place(go(go(at, side), corner), 'create:water_wheel_structure', { facing: oppositeDirection(corner) })
    }
  }
  return v.map((flow) => ({
    suffix: `flow-${flow}`,
    how: `水が ${flow} へ流れる`,
    build: () => {
      const fx = blueprintFixture({ size: [size, size, size], dataVersion })
      const path = Array.from({ length: 2 * r + 1 }, (_, i) => go(go(c, u, r), flow, i - r))
      placeWheel(fx, c, state)
      if (state.properties.extension === 'true') placeWheel(fx, go(c, back), new BlockState(state.id, { ...state.properties, extension: 'false' }))
      const used = new Set([...fx.sortedBlocks().map((b) => b.pos.join()), ...path.map(String)])
      const last = path[path.length - 1]!
      for (const p of path) {
        for (const d of DIRECTIONS) {
          const n = go(p, d)
          // 最後のマスから下へ落とす
          if (used.has(n.join()) || (p === last && d === 'down') || n.some((x) => x < 0 || x >= size)) continue
          used.add(n.join())
          fx.place(n, 'minecraft:glass')
        }
      }
      fx.place(path[0]!, 'minecraft:water', { level: '0' })
      return fx.place(go(c, front), 'create:shaft', { axis, ...W })
    },
  }))
}

/** ガントリーの台車。後ろのシャフトを、信号を入れて回す。信号がないと、台車は仕掛けになって動き出す */
function carriageRigs(state: BlockState, dataVersion: number): OwnRig[] {
  const c: Vec3 = [2, 2, 2]
  const facing = facingOf(state)
  const turning = kineticShape(state.id.path, state)!.axis
  // 台車の軸とも向きとも違う軸のシャフトだけが、台車の状態を変えない
  const along = AXES.find((a) => a !== turning && a !== directionAxis(facing))!
  const base = go(c, oppositeDirection(facing))
  return axisDirections(along).map((to) => ({
    suffix: `shaft-${to}`,
    how: `${to} を向いたシャフトに付ける`,
    build: () => {
      const fx = blueprintFixture({ size: [5, 5, 5], dataVersion })
        .place(c, state)
        .place(base, 'create:gantry_shaft', { facing: to, part: 'single', powered: 'true' })
        .place(go(base, oppositeDirection(facing)), 'minecraft:redstone_block')
        .place(go(base, to), 'create:creative_motor', { facing: oppositeDirection(to) }, motor(RPM))
      for (const d of axisDirections(turning)) fx.place(go(c, d), 'create:shaft', { axis: turning, ...W })
      return fx
    },
  }))
}

/**
 * 風車の軸受。前に帆を 3×3 で付け、素手のデプロイヤーで1回押して組み立てる。
 * デプロイヤーは 16 RPM で、約 2.4 秒後に1回目、約 7 秒後に2回目を押す。2回目は解体になるので、その前に外す
 */
function windmillRigs(state: BlockState, dataVersion: number): OwnRig[] {
  const c: Vec3 = [3, 3, 3]
  const facing = facingOf(state)
  const axis = directionAxis(facing)
  const [side, other] = AXES.filter((a) => a !== axis).map((a) => axisDirections(a)[0]) as [Direction, Direction]
  const deployer = go(c, side, 2)
  const motorPos = go(deployer, other)
  // デプロイヤーの軸は、向きと違う2つの軸のどちらか。other の軸になる方を選ぶ
  const turns = (along: string): boolean =>
    kineticShape('deployer', new BlockState(ResourceLocation.parse('create:deployer'), { axis_along_first: along, facing: oppositeDirection(side) }))!.axis === directionAxis(other)
  const along = turns('true') ? 'true' : 'false'
  return [0, 1].map((direction) => ({
    suffix: direction === 0 ? 'clockwise' : 'counterclockwise',
    how: `組み立てて${direction === 0 ? '時計回り' : '反時計回り'}に回す`,
    mode: 'running',
    actions: [
      { pos: deployer, block: `create:deployer[axis_along_first=${along},facing=${oppositeDirection(side)}]`, wait: 0 },
      { pos: motorPos, block: `create:creative_motor[facing=${oppositeDirection(other)}]{ScrollValue:16}`, wait: 4 },
      { pos: motorPos, block: AIR, wait: 0 },
      { pos: deployer, block: AIR, wait: 2 },
    ],
    build: () => {
      const fx = blueprintFixture({ size: [7, 7, 7], dataVersion })
        .place(c, state, nbt.compound({ ScrollValue: nbt.int(direction) }))
        .place(go(c, oppositeDirection(facing)), 'create:shaft', { axis, ...W })
      const hub = go(c, facing)
      for (const i of [-1, 0, 1]) for (const j of [-1, 0, 1]) fx.place(go(go(hub, side, i), other, j), 'create:white_sail', { facing, ...W })
      return fx
    },
  }))
}

/** 専用の置き方。なければ空 */
export function ownStateRigs(state: BlockState, dataVersion: number): OwnRig[] {
  const path = state.id.path
  if (isCrank(path)) return crankRigs(state, dataVersion)
  if (path === 'water_wheel' || path === 'large_water_wheel') return wheelRigs(state, dataVersion)
  if (path === 'windmill_bearing') return windmillRigs(state, dataVersion)
  return path === 'gantry_carriage' ? carriageRigs(state, dataVersion) : []
}
