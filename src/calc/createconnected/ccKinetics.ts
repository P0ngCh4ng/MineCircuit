// Create: Connected の回るブロック（docs/create-connected.md）。Create に渡すアドオンの表と同じ形（docs/design.md「アドオンの表」）。
// 遠心クラッチ・フリーホイール・過負荷クラッチ・シアピン・回転の橋は、回転の結果で形か回転数が変わる（settle）。

import { BlockState } from '../../domain/blockState'
import { flipsHandedness, transformDirection, type BlockTransform } from '../../domain/blockTransform'
import type { Blueprint } from '../../domain/blueprint'
import { DIRECTIONS, directionAxis, directionVector, isDirection, oppositeDirection, type Direction } from '../../domain/direction'
import type { RawNbt } from '../../domain/nbt'
import { addVec3, type Vec3 } from '../../domain/vec3'
import { transformVanillaState } from '../../edit/stateTransform'
import type { CalcMode, CalcModpack } from '../calcPlugin'
import { nbtBoolean, nbtNumber } from '../nbtValues'
import { resolved, type Resolved } from '../provenance'
import { connectedContact } from './ccContact'
import { CONNECTED_SERVER_CONFIG, loadConnectedConfig, type ConnectedConfig } from './ccConfig'
import { connectedAsCreate, connectedChuteAmount, connectedPassThrough, connectedTank, connectedVaultAxis, transformConnectedBlockEntity } from './ccStorage'

export const CONNECTED_NAMESPACE = 'create_connected'

type Axis = 'x' | 'y' | 'z'

/** ハンドルの回転数（AD-CN-CRANK） */
const CRANK_SPEED = 32
/** 遠心クラッチがつながる回転数の初期値（AD-CN-CENTRIFUGAL） */
const DEFAULT_THRESHOLD = 64
/** 回転の橋の、応力の目盛りの初期値（AD-CN-BRIDGE） */
const DEFAULT_BRIDGE_SCROLL = 40
/** 過負荷クラッチが切れるまでの tick の初期値（AD-CN-OVERSTRESS） */
const DEFAULT_CLUTCH_DELAY = 1
/** シアピンが壊れるまでの tick の上限（AD-CN-SHEAR）。過負荷クラッチとどちらが先かを決めるのに使う */
const SHEAR_DELAY = 5
/** 電池の量の、SU×時間から SU×tick への倍率 */
const TICKS_PER_HOUR = 3600 * 20
/** 電池の目盛りの最大 */
const BATTERY_LEVELS = 5

const POSITIVE: ReadonlySet<Direction> = new Set(['east', 'up', 'south'])
const sign = (d: Direction): number => (POSITIVE.has(d) ? 1 : -1)
const keyOf = (pos: Vec3): string => pos.join(',')
const facesAlong = (axis: Axis): Direction[] => DIRECTIONS.filter((d) => directionAxis(d) === axis)
const facesAround = (axis: Axis): Direction[] => DIRECTIONS.filter((d) => directionAxis(d) !== axis)

function axisOf(state: BlockState): Axis | null {
  const { axis } = state.properties
  return axis === 'x' || axis === 'y' || axis === 'z' ? axis : null
}
function facingOf(state: BlockState): Direction | null {
  const { facing } = state.properties
  return facing !== undefined && isDirection(facing) ? facing : null
}

/** 面ごとの係数を作る */
function factors(faces: readonly Direction[], of: (d: Direction) => number): Partial<Record<Direction, number>> {
  return Object.fromEntries(faces.map((d) => [d, of(d)]))
}

/** 真鍮のギアボックスの、逆にした面か（AD-CN-BRASS）。番号は、軸に沿わない面を DIRECTIONS の順に数えた 1〜4 */
function flippedFace(state: BlockState, axis: Axis, face: Direction): boolean {
  return state.properties[`face_${facesAround(axis).indexOf(face) + 1}_flipped`] === 'true'
}

/**
 * 目盛りの値（ScrollValue）。生データがなければ Mod の初期値、生データに項目がなければ 0（AD-CN-SCROLL）。
 * 項目がないとき、ゲームは 0 として読む
 */
function scrollOf(be: RawNbt | null, initial: number): number {
  return be === null ? initial : (nbtNumber(be, 'ScrollValue') ?? 0)
}

/** 回転の橋の応力（SU/RPM。AD-CN-BRIDGE）。目盛りが 40 からは小数を切り捨てる */
export function bridgeImpact(scroll: number): number {
  const value = 2 ** (Math.abs(scroll) / 10)
  return Math.abs(scroll) < DEFAULT_BRIDGE_SCROLL ? Math.fround(value) : Math.trunc(value)
}

/** 電池の目盛り（0〜5。AD-CN-BATTERY） */
export function batteryLevel(stored: number, max: number): number {
  if (stored >= max) return BATTERY_LEVELS
  if (stored <= 0) return 0
  return Math.floor((stored / max) * (BATTERY_LEVELS - 1)) + 1
}

/** 回転しだいで、片方の面を切るブロックの種類 */
const ONE_WAY: ReadonlySet<string> = new Set(['centrifugal_clutch', 'freewheel_clutch'])
const CROSS_CONNECTORS: ReadonlySet<string> = new Set(['cross_connector', 'andesite_encased_cross_connector', 'brass_encased_cross_connector'])

/** 動きが回転の結果で決まるブロック */
interface Tracked {
  readonly pos: Vec3
  readonly state: BlockState
  readonly be: RawNbt | null
}

class ConnectedTable {
  readonly notes: readonly string[]
  private readonly tracked: Tracked[] = []
  /** 切れる面があるが、今はつながっている位置 */
  private readonly joined = new Set<string>()
  /** 応力が足りず、切れたか壊れた位置 */
  private readonly tripped = new Set<string>()
  /** 回転の橋の、入る側の回転数 */
  private readonly bridgeSpeeds = new Map<string, number>()
  private rounds = 0

  constructor(
    private readonly bp: Blueprint,
    private readonly config: ConnectedConfig,
  ) {
    this.notes = config.path === null ? [`${CONNECTED_SERVER_CONFIG} がないので、Create: Connected の内蔵の初期値を使った`] : []
    bp.forEachBlock((pos, state) => {
      if (state.id.namespace === CONNECTED_NAMESPACE) this.tracked.push({ pos, state, be: bp.blockEntityAt(pos) })
    })
  }

  readonly block = (state: BlockState, be: RawNbt | null, mode: CalcMode, pos: Vec3) => {
    const { path } = state.id
    const impact = this.config.impact(path)
    const base = { impact, source: null, notes: [] as readonly string[] }
    const facing = facingOf(state)
    // ハンドルには facing のほかに axis もある。向きは facing で決まる
    const axis = facing ? null : axisOf(state)
    const powered = state.properties.powered === 'true'
    if (axis) {
      const along = facesAlong(axis)
      const around = facesAround(axis)
      const [negative, positive] = along as [Direction, Direction]
      switch (path) {
        case 'parallel_gearbox':
          return { ...base, axis, shaftFaces: around, faceFactors: factors(around, sign) }
        case 'six_way_gearbox':
          return { ...base, axis, shaftFaces: DIRECTIONS, faceFactors: factors(DIRECTIONS, (d) => sign(d) * (directionAxis(d) === axis ? 1 : -2)) }
        case 'brass_gearbox':
          return { ...base, axis, shaftFaces: around, faceFactors: factors(around, (d) => sign(d) * (flippedFace(state, axis, d) ? -1 : 1)) }
        case 'inverted_gearshift':
          return { ...base, axis, shaftFaces: along, ...(powered ? {} : { faceFactors: { [positive]: 1, [negative]: -1 } }) }
        case 'inverted_clutch':
          return powered ? { ...base, axis, shaftFaces: along } : { ...base, axis, shaftFaces: [positive], cutFace: negative }
        case 'overstress_clutch':
          return this.isCut(state, mode, pos)
            ? { ...base, axis, shaftFaces: [positive], cutFace: negative, notes: this.tripped.has(keyOf(pos)) ? ['応力が足りないので、過負荷クラッチが切れるとした'] : [] }
            : { ...base, axis, shaftFaces: along }
        case 'shear_pin':
          return this.tripped.has(keyOf(pos))
            ? { ...base, axis, shaftFaces: [], notes: ['応力が足りないので、シアピンが壊れるとした。同じつながりに 2 つ以上あると、どれが先に壊れるかは決まらない'] }
            : { ...base, axis, shaftFaces: along }
        case 'brake':
          return { ...base, axis, shaftFaces: along, impact: powered ? this.config.brakeStress : impact }
        case 'encased_chain_cogwheel':
          return { ...base, axis, shaftFaces: along, cog: 'small', chain: chainOf(state, axis) } as const
        default:
          return null
      }
    }
    if (!facing) return null
    const back = oppositeDirection(facing)
    const own = { ...base, axis: directionAxis(facing) }
    switch (path) {
      case 'centrifugal_clutch':
      case 'freewheel_clutch':
        // 切れているときは、切る面の側から回しても、自分も回らない
        return { ...own, shaftFaces: this.isJoined(state, mode, pos) ? [facing, back] : [back] }
      case 'crank_wheel':
      case 'large_crank_wheel':
        return {
          ...own,
          shaftFaces: [back],
          cog: path === 'crank_wheel' ? 'small' : 'large',
          // ゲームは、この Mod の設定でなく、Create の銅のバルブハンドルの値を使う
          stressLike: 'copper_valve_handle',
          source: { speed: resolved(CRANK_SPEED * sign(facing) * (nbtBoolean(be, 'Backwards') ? -1 : 1), 'assumed'), capacity: this.config.capacity(path) },
          notes: ['ハンドルは回しているとみなした'],
        } as const
      case 'kinetic_bridge':
        return { ...own, shaftFaces: [back], impact: bridgeStress(be) }
      case 'kinetic_bridge_destination':
        return { ...own, shaftFaces: [facing], source: this.bridgeSource(pos, facing) }
      case 'kinetic_battery':
        return { ...own, ...this.battery(state, be, facing) }
      default:
        return null
    }
  }

  readonly contact = connectedContact
  readonly asCreate = connectedAsCreate
  readonly chuteAmount = connectedChuteAmount
  readonly vaultAxis = connectedVaultAxis
  readonly passThrough = connectedPassThrough
  readonly tank = (state: BlockState) => connectedTank(state, this.config)

  readonly settle = (rpmAt: (pos: Vec3) => number | null, mode: CalcMode, overloadedAt: (pos: Vec3) => boolean): boolean => {
    if (this.settleBridges(rpmAt)) return true
    return mode === 'running' && (this.settleOneWay(rpmAt) || this.settleOverload(overloadedAt))
  }

  /** クロスコネクターは、軸に沿わない向きのシャフトを、まっすぐ先の隣へ通す（AD-CN-CROSS） */
  readonly shaftNeighbor = (pos: Vec3, d: Direction): Vec3 => {
    let at = addVec3(pos, directionVector(d))
    for (;;) {
      const state = this.bp.get(at)
      if (!state || state.id.namespace !== CONNECTED_NAMESPACE || !CROSS_CONNECTORS.has(state.id.path) || axisOf(state) === directionAxis(d)) return at
      at = addVec3(at, directionVector(d))
    }
  }

  private isJoined(state: BlockState, mode: CalcMode, pos: Vec3): boolean {
    return this.joined.has(keyOf(pos)) || (mode === 'saved' && state.properties.uncoupled !== 'true')
  }

  private isCut(state: BlockState, mode: CalcMode, pos: Vec3): boolean {
    if (this.tripped.has(keyOf(pos))) return true
    return state.properties.state === 'uncoupled' && !(mode === 'running' && state.properties.powered === 'true')
  }

  private bridgeSource(pos: Vec3, facing: Direction): { speed: Resolved<number>; capacity: Resolved<number> } {
    const from = addVec3(pos, directionVector(oppositeDirection(facing)))
    const bridge = this.tracked.find((t) => t.state.id.path === 'kinetic_bridge' && keyOf(t.pos) === keyOf(from))
    return {
      speed: resolved(this.bridgeSpeeds.get(keyOf(from)) ?? 0, 'blueprint'),
      capacity: bridge ? bridgeStress(bridge.be) : resolved(0, 'blueprint'),
    }
  }

  private battery(state: BlockState, be: RawNbt | null, facing: Direction) {
    const max = this.config.batteryCapacity.value * TICKS_PER_HOUR
    const stored = nbtNumber(be, 'batteryLevel')
    const level = stored === null ? Number(state.properties.level ?? 0) : batteryLevel(stored, max)
    const discharging = state.properties.powered === 'true'
    const back = oppositeDirection(facing)
    const both = { shaftFaces: [facing, back], impact: resolved(0, 'blueprint') }
    if (level === (discharging ? 0 : BATTERY_LEVELS)) return both
    const notes = [`電池は、保存した残量のまま${discharging ? '回し続ける（放電）' : 'ためている途中（充電）'}とした。時間がたって${discharging ? '空' : '満タン'}になると、変わる`]
    if (!discharging) {
      const impact = this.config.impact('kinetic_battery')
      return { shaftFaces: [facing], impact, notes }
    }
    const turn = scrollOf(be, 0) === 1 ? 1 : -1
    const rpm = this.config.dischargeRpm
    return {
      shaftFaces: [facing],
      impact: resolved(0, 'blueprint'),
      source: { speed: resolved(rpm.value * sign(facing) * turn, rpm.source), capacity: this.config.capacity('kinetic_battery') },
      notes,
    }
  }

  /** 回転の橋の先は、入る側の回転数で回る（AD-CN-BRIDGE）。橋の先が自分の入る側を回す輪は、橋の数だけ繰り返して止める */
  private settleBridges(rpmAt: (pos: Vec3) => number | null): boolean {
    let changed = false
    const bridges = this.tracked.filter((t) => t.state.id.path === 'kinetic_bridge')
    if (this.rounds > bridges.length * 2) return false
    for (const { pos } of bridges) {
      const rpm = rpmAt(pos) ?? 0
      if (rpm === (this.bridgeSpeeds.get(keyOf(pos)) ?? 0)) continue
      this.bridgeSpeeds.set(keyOf(pos), rpm)
      changed = true
    }
    if (changed) this.rounds++
    return changed
  }

  /** 遠心クラッチとフリーホイールは、自分の回転数が条件に合えばつながる（AD-CN-CENTRIFUGAL・AD-CN-FREEWHEEL） */
  private settleOneWay(rpmAt: (pos: Vec3) => number | null): boolean {
    let changed = false
    for (const { pos, state, be } of this.tracked) {
      if (!ONE_WAY.has(state.id.path) || this.joined.has(keyOf(pos)) || !couples(state.id.path, be, rpmAt(pos) ?? 0)) continue
      this.joined.add(keyOf(pos))
      changed = true
    }
    return changed
  }

  /** 応力が足りないとき、過負荷クラッチは設定した tick のあとに切れ、シアピンは壊れる。一番早いものから順に切る（AD-CN-OVERSTRESS・AD-CN-SHEAR） */
  private settleOverload(overloadedAt: (pos: Vec3) => boolean): boolean {
    const waiting = this.tracked.flatMap(({ pos, state, be }) => {
      const key = keyOf(pos)
      if (this.tripped.has(key) || !overloadedAt(pos)) return []
      if (state.id.path === 'shear_pin') return [{ key, delay: SHEAR_DELAY, pin: true }]
      if (state.id.path !== 'overstress_clutch' || state.properties.powered === 'true' || state.properties.state === 'uncoupled') return []
      return [{ key, delay: scrollOf(be, DEFAULT_CLUTCH_DELAY), pin: false }]
    })
    if (waiting.length === 0) return false
    const first = Math.min(...waiting.map((w) => w.delay))
    const due = waiting.filter((w) => w.delay === first)
    const clutches = due.filter((w) => !w.pin)
    for (const w of clutches.length > 0 ? clutches : due.slice(0, 1)) this.tripped.add(w.key)
    return true
  }
}

/** 回転数 rpm で、つながる条件に合うか。止まっていれば合わない */
function couples(path: string, be: RawNbt | null, rpm: number): boolean {
  if (path === 'freewheel_clutch') return Math.sign(rpm) === scrollOf(be, 0) * 2 - 1
  const threshold = scrollOf(be, DEFAULT_THRESHOLD)
  return rpm !== 0 && (threshold < 0 ? Math.abs(rpm) <= -threshold : Math.abs(rpm) >= threshold)
}

function bridgeStress(be: RawNbt | null): Resolved<number> {
  return resolved(bridgeImpact(scrollOf(be, DEFAULT_BRIDGE_SCROLL)), be === null ? 'builtin' : 'blueprint')
}

/** チェーンのつながり（AD-CN-CHAIN-COG）。Create のチェーンドライブと同じ決まり */
function chainOf(state: BlockState, axis: Axis) {
  const { axis_along_first: alongFirst, part } = state.properties
  const connectionAxis: Axis = alongFirst === 'true' ? (axis === 'x' ? 'y' : 'x') : axis === 'z' ? 'y' : 'z'
  return { connectionAxis, positive: part === 'start' || part === 'middle', negative: part === 'end' || part === 'middle' }
}

export function connectedKineticTable(bp: Blueprint, config: ConnectedConfig) {
  return new ConnectedTable(bp, config)
}

/** 範囲を回す・反転するとき（AD-CN-TRANSFORM） */
export function transformConnectedState(state: BlockState, t: BlockTransform): BlockState {
  const next = transformVanillaState(state, t)
  switch (state.id.path) {
    case 'brass_gearbox':
      return transformBrassGearbox(state, next, t)
    case 'copycat_slab':
      // 負の端（下・北・西）にある半分が bottom、正の端が top
      return turnsOver(state, t) && state.properties.type !== 'double' ? withProps(next, { type: state.properties.type === 'top' ? 'bottom' : 'top' }) : next
    case 'fluid_vessel':
    case 'creative_fluid_vessel':
      return turnsOver(state, t) ? withProps(next, { negative: state.properties.positive!, positive: state.properties.negative! }) : next
    case 'inventory_bridge':
      // ゲームは、回しても橋の軸を変えない。アプリは、両側の入れ物から外れないように軸も回す
      return turnsOver(state, t) ? withProps(next, { attached_negative: state.properties.attached_positive!, attached_positive: state.properties.attached_negative! }) : next
    case 'encased_chain_cogwheel':
      return transformChainCogwheel(state, next, t)
    case 'copycat_vertical_step':
      return transformVerticalStep(state, next, t)
    default:
      return next
  }
}

const withProps = (state: BlockState, props: Readonly<Record<string, string>>): BlockState => new BlockState(state.id, { ...state.properties, ...props })

/** 軸の負の端が、変換のあとに正の端になるか */
function turnsOver(state: BlockState, t: BlockTransform): boolean {
  const axis = axisOf(state)
  return axis !== null && sign(transformDirection(t, facesAlong(axis)[0]!)) > 0
}

/** チェーンのつながる向きを回す。正の端が負の端になれば、start と end を入れ替える */
function transformChainCogwheel(state: BlockState, next: BlockState, t: BlockTransform): BlockState {
  const axis = axisOf(state)
  const nextAxis = axisOf(next)
  if (!axis || !nextAxis) return next
  const to = transformDirection(t, facesAlong(chainOf(state, axis).connectionAxis)[1]!)
  const { part } = state.properties
  return withProps(next, {
    axis_along_first: String(directionAxis(to) === (nextAxis === 'x' ? 'y' : 'x')),
    ...(sign(to) < 0 && (part === 'start' || part === 'end') ? { part: part === 'start' ? 'end' : 'start' } : {}),
  })
}

/** 縦の段は、facing と、その左の向きの間の角にある。角を移し、2 つの向きのうち、もう片方が左に来る方を facing にする */
function transformVerticalStep(state: BlockState, next: BlockState, t: BlockTransform): BlockState {
  const facing = facingOf(state)
  if (!facing || directionAxis(facing) === 'y') return next
  const a = transformDirection(t, facing)
  const b = transformDirection(t, leftOf(facing))
  return withProps(next, { facing: leftOf(a) === b ? a : b })
}

/** 横の向きの左（反時計回り） */
const leftOf = (d: Direction): Direction => ({ north: 'west', west: 'south', south: 'east', east: 'north', up: 'up', down: 'down' } as const)[d]

/** 逆にした面を、面と一緒に移す */
function transformBrassGearbox(state: BlockState, next: BlockState, t: BlockTransform): BlockState {
  const axis = axisOf(state)
  const nextAxis = axisOf(next)
  if (!axis || !nextAxis) return next
  // 軸に沿って反転すると、向きの符号が逆になる面がないので、ゲームは代わりに「逆にした面」を全部入れ替える
  const along = flipsHandedness(t) && t.mirror === axis
  const faces = facesAround(nextAxis)
  const flips = facesAround(axis).map((d) => [`face_${faces.indexOf(transformDirection(t, d)) + 1}_flipped`, String(flippedFace(state, axis, d) !== along)])
  return new BlockState(next.id, { ...next.properties, ...Object.fromEntries(flips) })
}

export const CREATE_CONNECTED_KINETICS = {
  namespace: CONNECTED_NAMESPACE,
  load: async (pack: CalcModpack | null, bp: Blueprint) => connectedKineticTable(bp, await loadConnectedConfig(pack)),
  transformState: transformConnectedState,
  transformBlockEntity: transformConnectedBlockEntity,
}
