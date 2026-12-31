// Create のブロックの、範囲の回転・反転の規則（#132）。docs/create-stress.md「回転・反転」。
// ゲームが設計図を回して置くときと同じく、先に反転し、次に回す。各ブロックの rotate・mirror の規則を写した。

import { BlockState } from '../../domain/blockState'
import type { BlockTransform, MirrorAxis, QuarterTurns } from '../../domain/blockTransform'
import { transformDirection, transformVector } from '../../domain/blockTransform'
import { boxContains, type Box } from '../../domain/box'
import { DIRECTIONS, type Direction } from '../../domain/direction'
import type { NbtTag, RawNbt } from '../../domain/nbt'
import { addVec3, type Vec3 } from '../../domain/vec3'
import type { BlockEntityTransform } from '../../edit/regionTransform'
import { transformVanillaState, type MovedNeighbor } from '../../edit/stateTransform'
import { axisDirections, clockwise, type Axis } from './kineticBlocks'

type Props = Record<string, string>

const NO_TURN = { translate: [0, 0, 0], pivot: [0, 0, 0] } as const

function flip(props: Props, name: string): void {
  if (props[name] === 'true') {
    props[name] = 'false'
    return
  }
  /* v8 ignore else -- ゲームはこのプロパティに true・false のほかを残さない */
  if (props[name] === 'false') props[name] = 'true'
}

function swapParts(props: Props, name = 'part'): void {
  if (props[name] === 'start') props[name] = 'end'
  else if (props[name] === 'end') props[name] = 'start'
}

// 向きが正の向き（east・up・south）か
function isPositive(d: string | undefined): boolean {
  return d === 'east' || d === 'up' || d === 'south'
}

// チェーンドライブの、つながる向きの軸（ChainDriveBlock.getConnectionAxis）
function chainConnectionAxis(props: Props): 'x' | 'y' | 'z' {
  const axis = props.axis
  return props.axis_along_first === 'true' ? (axis === 'x' ? 'y' : 'x') : axis === 'z' ? 'y' : 'z'
}

// レールの向きに沿って、押す・組み立てる向きを backwards に持つブロック。トロッコの組み立て機も同じ規則なことを、ゲームに置いて確かめた
const HAS_BACKWARDS: ReadonlySet<string> = new Set(['controller_rail', 'cart_assembler'])

// 反転1回分の、Create 独自のプロパティ。before は反転の前、props はバニラの規則で変えたあと
function mirrorCreate(id: string, before: Props, props: Props, m: Exclude<MirrorAxis, 'none'>): void {
  // 鋸を上下に向けたときの flipped（SawBlock.mirror）
  if (id === 'mechanical_saw' && (before.facing === 'up' || before.facing === 'down')) {
    const alongX = before.axis_along_first === 'true'
    if ((alongX && m === 'x') || (!alongX && m === 'z')) flip(props, 'flipped')
  }
  // 歯車のケースの両側のシャフト（EncasedCogwheelBlock.mirror）
  if (before.top_shaft !== undefined && before.bottom_shaft !== undefined && before.axis === m) {
    props.top_shaft = before.bottom_shaft
    props.bottom_shaft = before.top_shaft
  }
  // チェーンドライブの part（つながる向きの正の端が負になるなら start ↔ end）
  if (isChainDrive(id) && chainConnectionAxis(before) === m) swapParts(props)
  // 液体タンクの窓
  const window = before.shape
  if (window?.startsWith('window_')) {
    const table: Readonly<Record<string, string>> =
      m === 'x'
        ? { window_ne: 'window_nw', window_nw: 'window_ne', window_se: 'window_sw', window_sw: 'window_se' }
        : { window_ne: 'window_se', window_se: 'window_ne', window_nw: 'window_sw', window_sw: 'window_nw' }
    /* v8 ignore next -- ゲームが残す窓は4つの向き（window_ne など）だけ */
    props.shape = table[window] ?? window
  }
  // コントローラーレールとトロッコの組み立て機の backwards（ControllerRailBlock.mirror。z の反転は Mirror.LEFT_RIGHT）
  if (HAS_BACKWARDS.has(id) && (m === 'z') === railPointsAlongZ(props.shape)) flip(props, 'backwards')
}

// 右回り1回分の窓の向き（FluidTankBlock.rotateOnce）
const WINDOW_TURN: Readonly<Record<string, string>> = {
  window_ne: 'window_se',
  window_se: 'window_sw',
  window_sw: 'window_nw',
  window_nw: 'window_ne',
}

// 回転1回分の、Create 独自のプロパティ。turns は 1（右）・2（180°）・3（左）
function rotateCreate(id: string, before: Props, props: Props, turns: QuarterTurns): void {
  const odd = turns % 2 === 1
  if (isChainDrive(id)) {
    rotateChainDrive(before, props, turns)
  } else if (odd && before.axis_along_first !== undefined) {
    // 機械の向きと回転の軸（DirectionalAxisKineticBlock.rotate）
    flip(props, 'axis_along_first')
  }
  if (odd && before.horizontal_axis !== undefined) {
    /* v8 ignore next -- ゲームは horizontal_axis に x・z のほかを残さない */
    props.horizontal_axis = before.horizontal_axis === 'x' ? 'z' : before.horizontal_axis === 'z' ? 'x' : before.horizontal_axis
  }
  // 桁の横のつながり（GirderBlock.rotate）
  if (odd && id === 'metal_girder' && before.x !== undefined && before.z !== undefined) {
    props.x = before.z
    props.z = before.x
  }
  // 鋸を上下に向けたときの flipped（SawBlock.rotate）
  if (id === 'mechanical_saw' && (before.facing === 'up' || before.facing === 'down')) {
    if (odd && (turns === 1) !== (before.axis_along_first === 'true')) flip(props, 'flipped')
    if (turns === 2) flip(props, 'flipped')
  }
  // 歯車のケースの両側のシャフト（EncasedCogwheelBlock.swapShaftsForRotation、y 軸まわり）
  if (before.top_shaft !== undefined && before.bottom_shaft !== undefined && before.axis !== 'y') {
    const swap = turns === 2 || (turns === 3 && before.axis === 'x') || (turns === 1 && before.axis === 'z')
    if (swap) {
      props.top_shaft = before.bottom_shaft
      props.bottom_shaft = before.top_shaft
    }
  }
  // 液体タンクの窓
  if (before.shape?.startsWith('window_')) {
    let shape = before.shape
    /* v8 ignore next -- ゲームが残す窓は4つの向き（window_ne など）だけ */
    for (let i = 0; i < turns; i++) shape = WINDOW_TURN[shape] ?? shape
    props.shape = shape
  }
  // コントローラーレールとトロッコの組み立て機の backwards（ControllerRailBlock.rotate。回したあとの向きで決める。3 は COUNTERCLOCKWISE_90）
  if (HAS_BACKWARDS.has(id) && (turns === 2 || (odd && railPointsAlongZ(props.shape) === (turns === 3)))) flip(props, 'backwards')
}

// コントローラーレールが向く軸が z か（ControllerRailBlock.getPointingTowards。東西と東西の坂のほかは north）
function railPointsAlongZ(shape: string | undefined): boolean {
  return shape !== 'east_west' && shape !== 'ascending_east' && shape !== 'ascending_west'
}

function isChainDrive(id: string): boolean {
  return id === 'encased_chain_drive' || id === 'adjustable_chain_gearshift'
}

// チェーンドライブの回転（ChainDriveBlock.rotate(state, rot, Axis.Y)）。軸とつながる向きを回し、正の端が負になれば start ↔ end
function rotateChainDrive(before: Props, props: Props, turns: QuarterTurns): void {
  const t: BlockTransform = { ...NO_TURN, quarterTurns: turns, mirror: 'none' }
  const connection = axisOf(transformVector(t, unitOf(chainConnectionAxis(before))))
  /* v8 ignore next -- ゲームはチェーンドライブに必ず axis を残す */
  const normal = axisOf(transformVector(t, unitOf((before.axis ?? 'y') as 'x' | 'y' | 'z')))
  if (connection.negative) swapParts(props)
  props.axis = normal.axis
  props.axis_along_first = String(
    (normal.axis === 'x' && connection.axis === 'y') || (normal.axis !== 'x' && connection.axis === 'x'),
  )
}

function unitOf(axis: 'x' | 'y' | 'z'): Vec3 {
  return axis === 'x' ? [1, 0, 0] : axis === 'y' ? [0, 1, 0] : [0, 0, 1]
}

function axisOf(v: Vec3): { axis: 'x' | 'y' | 'z'; negative: boolean } {
  const i = v.findIndex((n) => n !== 0)
  return { axis: (['x', 'y', 'z'] as const)[i]!, negative: v[i]! < 0 }
}

// 縦のベルトの part（BeltBlock.rotate）。向きの正負が変わったら start ↔ end。反転も 180° の回転として同じ
function fixVerticalBelt(id: string, before: Props, props: Props): void {
  if (id !== 'belt' || before.slope !== 'vertical') return
  const was = before.horizontal_facing ?? before.facing
  const now = props.horizontal_facing ?? props.facing
  if (isPositive(was) !== isPositive(now)) swapParts(props)
}

/**
 * シャーシの貼る面の名前が指す、ワールドの向き（LinearChassisBlock・RadialChassisBlock の getGlueableSide）。
 * 横を向いた放射状のシャーシでは、sticky_north・sticky_south が上下を、sticky_east・sticky_west が残りの水平の軸を指す。
 * 上下のどちらが north かは、y 軸まわりの回転と反転では結果に関わらない
 */
const STICKY_SIDES: Readonly<Record<string, Readonly<Record<string, Direction>>>> = {
  x: { sticky_top: 'east', sticky_bottom: 'west', sticky_north: 'up', sticky_south: 'down', sticky_east: 'south', sticky_west: 'north' },
  y: { sticky_top: 'up', sticky_bottom: 'down', sticky_north: 'north', sticky_south: 'south', sticky_east: 'east', sticky_west: 'west' },
  z: { sticky_top: 'south', sticky_bottom: 'north', sticky_north: 'up', sticky_south: 'down', sticky_east: 'east', sticky_west: 'west' },
}

/**
 * 柱（andesite_pillar など）のつながりの名前が指す、ワールドの向き（ConnectedPillarBlock.connection）。
 * 横に寝かせた柱では、north・east・south・west が上下も指す
 */
export const PILLAR_SIDES: Readonly<Record<string, Readonly<Record<string, Direction>>>> = {
  x: { north: 'north', south: 'south', east: 'up', west: 'down' },
  y: { north: 'north', south: 'south', east: 'east', west: 'west' },
  z: { north: 'east', south: 'west', east: 'down', west: 'up' },
}

// 名前の指す向きが axis で決まる面（シャーシの貼る面、柱のつながり）の値を、向きの行き先の名前へ移す
function moveNamedSides(sides: typeof STICKY_SIDES, before: Props, props: Props, t: BlockTransform): void {
  const from = sides[before.axis ?? '']
  const to = sides[props.axis ?? '']
  if (!from || !to) return
  for (const name of Object.keys(to)) delete props[name]
  for (const k of Object.keys(before).filter((n) => n in from)) {
    const moved = transformDirection(t, from[k]!)
    props[Object.keys(to).find((n) => to[n] === moved)!] = before[k]!
  }
}

/** 横のベルトにつながるトンネルの形。t_left は、軸の正の向きから見て右回りの側に出口がある（BeltTunnelBlock.getTunnelState） */
function moveTunnelSide(id: string, before: Props, props: Props, t: BlockTransform): void {
  if (!id.endsWith('_tunnel') || before.axis === undefined || (before.shape !== 't_left' && before.shape !== 't_right')) return
  const leftSide = (axis: string | undefined): Direction => clockwise(axisDirections(axis as Axis)[0])
  const wasLeft = transformDirection(t, leftSide(before.axis)) === leftSide(props.axis)
  props.shape = wasLeft === (before.shape === 't_left') ? 't_left' : 't_right'
}

/** 大きな水車の extension。軸の負の側の隣に、もう1つの大きな水車があるときに true（LargeWaterWheelBlock.updateShape） */
function wheelExtension(before: BlockState, after: BlockState, t: BlockTransform, near: MovedNeighbor): BlockState {
  const back = axisDirections(after.properties.axis as Axis)[1]
  const from = DIRECTIONS.find((d) => transformDirection(t, d) === back)!
  return new BlockState(after.id, { ...after.properties, extension: String(near(from)?.id.equals(before.id) ?? false) })
}

// 線路の形（TrackShape の clockwise・xMirror・zMirror）。
// ポータルの線路（te・tn・ts・tw）は、ゲームは変えない。向きの先にポータルがないと消えるので、アプリはポータルと一緒に回す
const TRACK_TURN: Readonly<Record<string, string>> = {
  xo: 'zo', zo: 'xo', pd: 'nd', nd: 'pd',
  an: 'ae', ae: 'as', as: 'aw', aw: 'an',
  cr_pdx: 'cr_ndz', cr_ndz: 'cr_pdx', cr_ndx: 'cr_pdz', cr_pdz: 'cr_ndx',
  tn: 'te', te: 'ts', ts: 'tw', tw: 'tn',
}
const TRACK_MIRROR_BOTH = { pd: 'nd', nd: 'pd', cr_pdx: 'cr_ndx', cr_ndx: 'cr_pdx', cr_pdz: 'cr_ndz', cr_ndz: 'cr_pdz' }
const TRACK_MIRROR: Readonly<Record<'x' | 'z', Readonly<Record<string, string>>>> = {
  x: { ...TRACK_MIRROR_BOTH, ae: 'aw', aw: 'ae', te: 'tw', tw: 'te' },
  z: { ...TRACK_MIRROR_BOTH, an: 'as', as: 'an', tn: 'ts', ts: 'tn' },
}

function transformTrack(shape: string, t: BlockTransform): string {
  let s = t.mirror === 'none' ? shape : (TRACK_MIRROR[t.mirror][shape] ?? shape)
  for (let i = 0; i < t.quarterTurns; i++) s = TRACK_TURN[s] ?? s
  return s
}

// 1段分（反転だけ、または回転だけ）
function step(state: BlockState, t: BlockTransform): BlockState {
  const id = state.id.path
  const before = state.properties
  const props: Props = { ...transformVanillaState(state, t).properties }
  if (t.mirror !== 'none') mirrorCreate(id, before, props, t.mirror)
  if (t.quarterTurns !== 0) rotateCreate(id, before, props, t.quarterTurns)
  fixVerticalBelt(id, before, props)
  moveNamedSides(STICKY_SIDES, before, props, t)
  if (id.endsWith('_pillar')) moveNamedSides(PILLAR_SIDES, before, props, t)
  moveTunnelSide(id, before, props, t)
  if (id === 'track' && before.shape !== undefined) props.shape = transformTrack(before.shape, t)
  return new BlockState(state.id, props)
}

/**
 * Create のブロック状態を、範囲の回転・反転に合わせて変える（バニラの向きのプロパティも含む）。Create のブロックでなければ null。
 * near は一緒に動く隣のブロック（変換の前の向きと状態）。大きな水車の extension を決め直すのに使う。なければ extension は変えない
 */
export function transformCreateState(state: BlockState, t: BlockTransform, near?: MovedNeighbor): BlockState | null {
  if (state.id.namespace !== 'create') return null
  let s = state
  if (t.mirror !== 'none') s = step(s, { ...NO_TURN, quarterTurns: 0, mirror: t.mirror })
  if (t.quarterTurns !== 0) s = step(s, { ...NO_TURN, quarterTurns: t.quarterTurns, mirror: 'none' })
  if (near && s.id.path === 'large_water_wheel' && s.properties.axis !== undefined) s = wheelExtension(state, s, t, near)
  return s.equals(state) ? state : s
}

// 位置の値（1.20.5 からの int 配列 [x, y, z]、それより前の compound {X, Y, Z}）を読む・同じ形で書く
function readPos(tag: NbtTag): Vec3 | null {
  if (tag.type === 'intArray' && tag.value.length === 3) return [tag.value[0]!, tag.value[1]!, tag.value[2]!]
  if (tag.type === 'compound') {
    const xyz = (['X', 'Y', 'Z'] as const).map((k) => tag.value.get(k))
    if (xyz.every((n) => n?.type === 'int')) return xyz.map((n) => (n as { value: number }).value) as unknown as Vec3
  }
  return null
}

function writePos(like: NbtTag, v: Vec3): NbtTag {
  if (like.type === 'intArray') return { type: 'intArray', value: Int32Array.from(v) }
  /* v8 ignore if -- 書き戻すのは readPos が読めた位置（int 配列か compound）だけ */
  if (like.type !== 'compound') return like
  const value = new Map(like.value)
  ;(['X', 'Y', 'Z'] as const).forEach((k, i) => value.set(k, { type: 'int', value: v[i]! }))
  return { type: 'compound', value }
}

/** 相対位置を書き直す道具。範囲の外を指していたものを数える */
class RelativeRewriter {
  unresolved = false

  constructor(
    private readonly t: BlockTransform,
    private readonly from: Vec3,
    private readonly source: Box,
  ) {}

  /** 相対位置の値を回して返す。読めなければ元のまま */
  pos(tag: NbtTag): NbtTag {
    const v = readPos(tag)
    if (!v) return tag
    if (!boxContains(this.source, addVec3(this.from, v))) this.unresolved = true
    return writePos(tag, transformVector(this.t, v))
  }

  /** compound の中の key の相対位置を回す */
  field(compound: RawNbt, key: string): RawNbt {
    const tag = compound.value.get(key)
    if (!tag) return compound
    const value = new Map(compound.value)
    value.set(key, this.pos(tag))
    return { type: 'compound', value }
  }

  /** compound の中の key のリストの各要素を map で書き直す */
  list(compound: RawNbt, key: string, map: (tag: NbtTag) => NbtTag): RawNbt {
    const tag = compound.value.get(key)
    if (tag?.type !== 'list') return compound
    const value = new Map(compound.value)
    value.set(key, { ...tag, value: tag.value.map(map) } as NbtTag)
    return { type: 'compound', value }
  }
}

/**
 * Create の生データの中の相対位置を、ブロックの変換に合わせて書き直す。Create のブロックでなく、位置の項目もなければ null。
 * - 機械アーム：InteractionPoints の各 Pos
 * - ディスプレイリンク：TargetOffset
 * - メカニカルクラフター：ConnectedInput の Data の各位置
 * - チェーンコンベア（6.0）：Connections の各位置
 * 範囲の外を指す位置は、回しても相手が一緒に動かないので unresolved にする。
 * ベルトの Controller などワールド座標の項目は、ゲームが置くときに作り直すので変えない
 */
export function transformCreateBlockEntity(
  state: BlockState,
  nbt: RawNbt,
  t: BlockTransform,
  from: Vec3,
  _to: Vec3,
  source: Box,
): BlockEntityTransform | null {
  if (state.id.namespace !== 'create') return null
  const r = new RelativeRewriter(t, from, source)
  let out = nbt
  switch (state.id.path) {
    case 'mechanical_arm':
      out = r.list(out, 'InteractionPoints', (p) => (p.type === 'compound' ? r.field(p, 'Pos') : p))
      break
    case 'display_link':
      out = r.field(out, 'TargetOffset')
      break
    case 'mechanical_crafter': {
      const input = out.value.get('ConnectedInput')
      if (input?.type === 'compound') {
        const value = new Map(out.value)
        value.set('ConnectedInput', r.list(input, 'Data', (p) => r.pos(p)))
        out = { type: 'compound', value }
      }
      break
    }
    case 'chain_conveyor':
      out = r.list(out, 'Connections', (p) => r.pos(p))
      break
    default:
      return null
  }
  return out === nbt ? null : { nbt: out, unresolved: r.unresolved }
}
