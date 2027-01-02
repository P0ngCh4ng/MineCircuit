// Create Crafts & Additions の電力のネットワーク（docs/createaddition-power.md「電力の規則」）。
// 接続と電線からネットワークを作り、ネットワークごとに作る量と使う量を数える。

import type { BlockState } from '../../domain/blockState'
import type { Blueprint } from '../../domain/blueprint'
import { DIRECTIONS, directionVector, oppositeDirection, type Direction } from '../../domain/direction'
import type { RawNbt } from '../../domain/nbt'
import { addVec3, type Vec3 } from '../../domain/vec3'
import type { AssumptionLog } from '../assumptionLog'
import type { CalcIssue, CalcMode } from '../calcPlugin'
import { nbtCompound, nbtNumber } from '../nbtValues'
import { CA_NAMESPACE, caFacing, motorActive, motorSetSpeed } from './createAdditionBlocks'
import type { CaValues } from './createAdditionValues'
import { reachable, solveFlow, type EnergyEdge } from '../energyFlow'

export type DeviceKind = 'motor' | 'alternator' | 'creative' | 'accumulator' | 'connector' | 'unknown'

/**
 * モーターの状態。on：回る。off：止めてある（CA-MOTOR-ACTIVE）。no-input・no-source：電気が来ないので回らない（CA-MOTOR-FEED）。
 * short：動かしたとき、電気が足りないので止まる（CA-MOTOR-SETTLE）
 */
export type MotorState = 'on' | 'off' | 'no-input' | 'no-source' | 'short'

export type ConnectorSize = 'small' | 'large' | 'light'

/** passive は Fabric 版だけで働く（CA-CONNECTOR-MODE） */
export type ConnectorMode = 'none' | 'push' | 'pull' | 'passive'

/** ネットワークに入るブロック1つ分 */
export interface PowerDevice {
  readonly pos: Vec3
  readonly id: string
  readonly kind: DeviceKind
  /** 発電機の回転数（整数に切り捨てたもの）。発電機でなければ 0 */
  readonly rpm: number
  /** 作る量（FE/t）。クリエイティブの電源は Infinity */
  readonly output: number
  /** 使う量（FE/t） */
  readonly use: number
  /** モーターなら回すか（CA-MOTOR-ACTIVE・CA-MOTOR-FEED。足りなくて止まるものも含む）。それ以外は false */
  readonly active: boolean
  /** モーターなら状態。それ以外は null */
  readonly motorState: MotorState | null
  /** 使う量の分からないブロック（CA-UNKNOWN-USE）が受け取れる上限（FE/t）。それ以外は 0 */
  readonly unknownUse: number
  /** モーターなら設定の回転数 */
  readonly setSpeed: number
  /** 接続の大きさ・向き・上限・長さ。接続でなければ null */
  readonly connector: { readonly size: ConnectorSize; readonly mode: ConnectorMode; readonly maxIn: number; readonly maxOut: number; readonly maxLength: number } | null
  /** 蓄電池の1ブロックの容量と、蓄えた量（生データ） */
  readonly capacity: number
  readonly stored: number
}

/** ネットワーク1つ分の結果 */
export interface PowerNetwork {
  /** 1 から */
  readonly index: number
  readonly devices: readonly number[]
  /** 入る量（FE/t）。クリエイティブの電源があれば Infinity */
  readonly supply: number
  /** 出る量（FE/t）。使う量の分からないブロックは入れない */
  readonly demand: number
  /** 使う量の分からないブロックの上限の合計（FE/t。CA-UNKNOWN-USE） */
  readonly unknownDemand: number
  /** 電気を出せる蓄電池の容量と蓄えた量（FE） */
  readonly storageCapacity: number
  readonly storageStored: number
  /** 発電機・電源・蓄えのある電気を出せる蓄電池があるか（CA-MOTOR-FEED） */
  readonly hasSource: boolean
}

export interface PowerEvaluation {
  readonly devices: readonly PowerDevice[]
  readonly networks: readonly PowerNetwork[]
  /** 位置 → ネットワークの番号 */
  readonly networkAt: ReadonlyMap<string, number>
  readonly wires: number
  readonly issues: readonly CalcIssue[]
}

export function posKey(p: Vec3): string {
  return `${p[0]},${p[1]},${p[2]}`
}

/** モーターが回転の計算で動力源として回るか（CA-MOTOR-FEED を満たし、止めていない） */
export function motorTurns(d: PowerDevice): boolean {
  return d.motorState === 'on' || d.motorState === 'short'
}

/** 回転数の引き方。位置の回転数（符号付き）。分からなければ null */
export type RpmLookup = (pos: Vec3) => number | null

/** 蓄電池の蓄え（CA-STORED）。ゲームは `EnergyContent: {energy: 数}` と保存する。なければ null */
function storedEnergy(be: RawNbt | null): number | null {
  return nbtNumber(nbtCompound(be, 'EnergyContent'), 'energy')
}

/** C&A のブロックから、ネットワークに入るものを作る。入らなければ null */
function makeDevice(
  pos: Vec3,
  state: BlockState,
  be: RawNbt | null,
  values: CaValues,
  mode: CalcMode,
  rpmAt: RpmLookup,
  log: AssumptionLog,
  issues: CalcIssue[],
): PowerDevice | null {
  const base = { pos, id: state.id.toString(), rpm: 0, output: 0, use: 0, active: false, motorState: null, unknownUse: 0, setSpeed: 0, connector: null, capacity: 0, stored: 0 }
  switch (state.id.path) {
    case 'alternator': {
      // CA-ALT-OUTPUT。回転数は整数に切り捨ててから使う
      const raw = rpmAt(pos)
      const rpm = Math.trunc(Math.abs(raw ?? 0))
      const output = Math.floor((values.value('feAtMaxRpm') * rpm) / 256 * values.value('alternatorEfficiency'))
      // CA-ALT-IDLE
      if (rpm === 0) issues.push({ pos, severity: 'warning', message: '発電機が回っていないか、回転数が足りないので、電気を作りません。' })
      return { ...base, kind: 'alternator', rpm, output }
    }
    case 'electric_motor': {
      // CA-MOTOR-USE・CA-MOTOR-ACTIVE。使う量は設定の回転数で決まる
      const set = motorSetSpeed(be).value
      const { active, note } = motorActive(state, be, mode)
      if (note) log.add(note, pos)
      const use = active && set !== 0 ? Math.floor(Math.max((values.value('feAtMaxRpm') * Math.abs(set)) / 256, values.value('motorMinConsumption'))) : 0
      return { ...base, kind: 'motor', use, active, motorState: active ? 'on' : 'off', setSpeed: set }
    }
    case 'creative_energy':
      // CA-CREATIVE
      return { ...base, kind: 'creative', output: Infinity }
    case 'modular_accumulator':
    case 'accumulator':
      // CA-STORED。EnergyContent がなければ空とみなす（仮定に載せるのは、電気を出せる蓄電池だけ。下のネットワークで）
      return { ...base, kind: 'accumulator', capacity: values.value('accumulatorCapacity'), stored: storedEnergy(be) ?? 0 }
    case 'connector':
    case 'large_connector':
    case 'small_light_connector': {
      const size: ConnectorSize = state.id.path === 'connector' ? 'small' : state.id.path === 'large_connector' ? 'large' : 'light'
      const m = state.properties.mode
      const connectorMode: ConnectorMode = m === 'push' || m === 'pull' || (m === 'passive' && values.profile === 'fabric-1.18') ? m : 'none'
      const large = size === 'large'
      const connector = {
        size,
        mode: connectorMode,
        maxIn: values.value(large ? 'largeConnectorMaxInput' : 'smallConnectorMaxInput'),
        maxOut: values.value(large ? 'largeConnectorMaxOutput' : 'smallConnectorMaxOutput'),
        maxLength: values.value(large ? 'largeConnectorWireLength' : 'smallConnectorWireLength'),
      }
      // CA-LIGHT-USE
      const use = size === 'light' ? values.value('lightConnectorConsumption') : 0
      return { ...base, kind: 'connector', connector, use }
    }
    case 'rolling_mill':
      // 回るだけのブロック。Create の計算で扱う
      return null
    default:
      // CA-UNKNOWN-BLOCK。電気を受け取れる位置にあれば、上限で数える（CA-UNKNOWN-USE）
      return { ...base, kind: 'unknown' }
  }
}

/** 使う量がないとき、電線の網が接続1つにつきためておく量（1.7.2 の EnergyNetwork.getMaxBuff） */
const NETWORK_IDLE_BUFFER = 10

const MODULAR_ACCUMULATOR = `${CA_NAMESPACE}:modular_accumulator`

/**
 * 蓄電池を、ゲームが置いたときに作る組に分ける（CA-ACC-FORM。CAConnectivityHandler.formMulti）。
 * 下の段の角から、幅 × 幅の段が上へ続くだけ積む。入る数が一番多い幅を選び、同じなら広い方にする
 */
export function accumulatorGroups(positions: readonly Vec3[], maxWidth: number, maxHeight: number): Vec3[][] {
  const free = new Map(positions.map((p) => [posKey(p), p]))
  const order = [...positions].sort((a, b) => a[1] - b[1] || a[2] - b[2] || a[0] - b[0])
  return order.flatMap((corner) => {
    if (!free.has(posKey(corner))) return []
    let best: Vec3[] = []
    for (let width = 1; width <= maxWidth; width++) {
      const members: Vec3[] = []
      for (let y = 0; y < maxHeight; y++) {
        const layer = Array.from({ length: width * width }, (_, k) => addVec3(corner, [k % width, y, Math.floor(k / width)]))
        if (!layer.every((p) => free.has(posKey(p)))) break
        members.push(...layer)
      }
      if (members.length >= best.length) best = members
    }
    for (const p of best) free.delete(posKey(p))
    return [best]
  })
}

class UnionFind {
  private readonly parent: number[]

  constructor(n: number) {
    this.parent = Array.from({ length: n }, (_, i) => i)
  }

  find(i: number): number {
    while (this.parent[i] !== i) {
      this.parent[i] = this.parent[this.parent[i]]
      i = this.parent[i]
    }
    return i
  }

  union(a: number, b: number): void {
    const ra = this.find(a)
    const rb = this.find(b)
    if (ra !== rb) this.parent[Math.max(ra, rb)] = Math.min(ra, rb)
  }
}

export interface WireNode {
  /** 相手の位置（この接続からの相対） */
  readonly offset: Vec3
  readonly type: number
  /** この接続の口と、相手の口の番号 */
  readonly id: number
  readonly other: number
}

/** 接続の生データの電線（CA-WIRE-NODES） */
export function wireNodes(be: RawNbt | null): WireNode[] {
  const tag = be?.value.get('nodes')
  if (tag?.type !== 'list') return []
  const result: WireNode[] = []
  for (const item of tag.value) {
    if (item.type !== 'compound') continue
    const x = nbtNumber(item, 'x')
    const y = nbtNumber(item, 'y')
    const z = nbtNumber(item, 'z')
    if (x === null || y === null || z === null) continue
    result.push({ offset: [x, y, z], type: nbtNumber(item, 'type') ?? 0, id: nbtNumber(item, 'id') ?? 0, other: nbtNumber(item, 'other') ?? 0 })
  }
  return result
}

/** 大きい接続どうしには張れない電線。銅（0）と、1.7.2 では飾り（3）（CA-WIRE-LARGE） */
function isLowCurrentWire(type: number, values: CaValues): boolean {
  return type === 0 || (type === 3 && values.profile === '1.7')
}

/** 秒を「N 秒」か「N 分」（小数1桁）にする */
function durationText(seconds: number): string {
  return seconds < 60 ? `${formatFe(Math.round(seconds))} 秒` : `${formatFe(Math.round(seconds / 6) / 10)} 分`
}

export function formatFe(value: number): string {
  return new Intl.NumberFormat('ja-JP', { maximumFractionDigits: 2 }).format(value)
}

/** 電力のネットワークを作って数える */
export function evaluatePower(bp: Blueprint, values: CaValues, mode: CalcMode, rpmAt: RpmLookup, log: AssumptionLog): PowerEvaluation {
  const issues: CalcIssue[] = []
  const devices: PowerDevice[] = []
  const byPos = new Map<string, number>()
  for (const region of bp.regions) {
    region.forEachBlock((x, y, z, state, be) => {
      if (state.id.namespace !== CA_NAMESPACE) return
      const pos = addVec3([x, y, z], region.offset)
      const key = posKey(pos)
      if (byPos.has(key) || bp.locate(pos)?.region !== region) return
      const device = makeDevice(pos, state, be, values, mode, rpmAt, log, issues)
      if (!device) return
      byPos.set(key, devices.length)
      devices.push(device)
    })
  }
  const at = (p: Vec3): number | undefined => byPos.get(posKey(p))
  const uf = new UnionFind(devices.length)
  /** 電線だけでつながった網 */
  const wired = new UnionFind(devices.length)
  /** 電気の道（CA-FLOW）。つながったブロックは、同じネットワークにする */
  const edges: EnergyEdge[] = []
  const join = (from: number, to: number, cap: number): void => {
    uf.union(from, to)
    edges.push({ from, to, cap })
  }

  // 電線（CA-WIRE-NODES・CA-WIRE-LENGTH・CA-WIRE-LARGE）。両端に同じ電線があるので、組で数える
  const wires = new Set<string>()
  devices.forEach((d, i) => {
    if (!d.connector) return
    for (const node of wireNodes(bp.blockEntityAt(d.pos))) {
      const target = addVec3(d.pos, node.offset)
      if (!bp.locate(target)) {
        issues.push({ pos: d.pos, severity: 'warning', message: `電線の先（${target.join(', ')}）が設計図の範囲の外なので、計算に入れていません。` })
        continue
      }
      const j = at(target)
      const other = j === undefined ? null : devices[j]
      if (j === undefined || !other?.connector) {
        issues.push({ pos: d.pos, severity: 'warning', message: `電線の先（${target.join(', ')}）に接続がありません。` })
        continue
      }
      // CA-WIRE-MUTUAL。1.7.2 は、相手の nodes に口の番号まで合う電線がなければ、電気を通さない
      const back =
        values.profile !== '1.7' ||
        wireNodes(bp.blockEntityAt(other.pos)).some((n) => n.offset.every((v, k) => v === -node.offset[k]) && n.id === node.other && n.other === node.id)
      if (!back) {
        issues.push({
          pos: d.pos,
          positions: [d.pos, other.pos],
          severity: 'warning',
          message: `電線の先（${target.join(', ')}）の接続に、この電線が書かれていません。ゲームでは電気が通らないので、計算に入れていません。`,
        })
        continue
      }
      const key = i < j ? `${i}-${j}` : `${j}-${i}`
      if (wires.has(key)) continue
      wires.add(key)
      const limit = Math.min(d.connector.maxLength, other.connector.maxLength)
      const distSq = node.offset[0] ** 2 + node.offset[1] ** 2 + node.offset[2] ** 2
      if (distSq > limit * limit) {
        issues.push({
          pos: d.pos,
          positions: [d.pos, other.pos],
          message: `電線が長すぎます（${formatFe(Math.sqrt(distSq))} ブロック。上限 ${limit}）。ゲームではこの電線を張れません。`,
        })
      }
      if (d.connector.size === 'large' && other.connector.size === 'large' && isLowCurrentWire(node.type, values)) {
        issues.push({
          pos: d.pos,
          positions: [d.pos, other.pos],
          message: '大きい接続どうしは、銅の電線ではつなげません。金かエレクトラムの電線にしてください。',
        })
      }
      join(i, j, Infinity)
      join(j, i, Infinity)
      wired.union(i, j)
    }
  })

  const fabric = values.profile === 'fabric-1.18'
  /** 接続は、付いている面だけで電気をやりとりする（CA-CONNECTOR-SIDE）。1.7.2 だけ、ほかの面からも受け取る */
  const facingOnly = values.profile !== '1.7'
  const facings = devices.map((d) => (d.connector ? caFacing(bp.get(d.pos)!) : null))
  /** 接続が、付いているブロックから電線へ取り込める量。Fabric 版は、取り込んだ電気を出力の上限までしか電線へ渡さない（CA-CONNECTOR-LIMIT） */
  const intake = (c: NonNullable<PowerDevice['connector']>): number => (fabric ? Math.min(c.maxIn, c.maxOut) : c.maxIn)
  const takes = (d: PowerDevice): boolean => d.kind === 'motor' || d.kind === 'accumulator' || d.kind === 'unknown'
  /** 機械が1 tick に受け取れる量。使う量の分からないブロックは、発電機の出す上限までとみなす（CA-UNKNOWN-USE） */
  const accepts = (d: PowerDevice): number =>
    d.kind === 'motor' ? values.value('motorMaxInput') : values.value(d.kind === 'accumulator' ? 'accumulatorMaxInput' : 'alternatorMaxOutput')

  // 接続が付いているブロック（CA-CONNECTOR-SIDE・CA-CONNECTOR-MODE）
  devices.forEach((d, i) => {
    const facing = facings[i]
    if (!d.connector || d.connector.mode === 'none' || !facing) return
    const j = at(addVec3(d.pos, directionVector(facing)))
    if (j === undefined) return
    const { mode: own, maxOut } = d.connector
    const other = devices[j]!
    if (other.connector) {
      // CA-CONNECTOR-PAIR。接続から接続へ。1.7.2 は相手の向きを問わず、ほかの版は向かい合わせのときだけ
      const next = other.connector
      if (facingOnly && facings[j] !== oppositeDirection(facing)) return
      if (fabric) {
        if (own !== 'pull' && next.mode !== 'push' && next.mode !== 'none') join(i, j, Math.min(maxOut, intake(next)))
      } else if (own === 'push' && next.mode === 'pull') join(i, j, Math.min(maxOut, next.maxIn))
      else if (own === 'pull' && next.mode === 'push') {
        // 引き出す側は、相手の電線の網に使う量を伝えない。網がためておける分（接続1つにつき 10 FE）だけが通る
        const size = devices.filter((x, k) => x.connector && wired.find(k) === wired.find(j)).length
        join(j, i, Math.min(d.connector.maxIn, next.maxOut, size * NETWORK_IDLE_BUFFER))
      }
      return
    }
    uf.union(i, j)
    if (own === 'pull') {
      if (other.kind === 'accumulator') join(j, i, Math.min(intake(d.connector), values.value('accumulatorMaxOutput')))
      else if (!takes(other)) join(j, i, intake(d.connector))
    } else if (takes(other)) join(i, j, Math.min(maxOut, accepts(other)))
  })

  // 蓄電池の組（CA-ACC-FORM）。1つの組は、どのブロックからも出し入れできる
  const batteries = devices.flatMap((d, i) => (d.id === MODULAR_ACCUMULATOR ? [i] : []))
  const groupsOfBatteries = accumulatorGroups(batteries.map((i) => devices[i]!.pos), values.value('accumulatorMaxWidth'), values.value('accumulatorMaxHeight'))
  /** 組の一番上・一番下の段の蓄電池。ゲームは組を作るときに top・bottom を書き直すので、設計図の値は使わない */
  const ends = new Map<number, Direction[]>()
  for (const group of groupsOfBatteries) {
    const heights = group.map((p) => p[1])
    for (const p of group) ends.set(at(p)!, [...(p[1] === Math.max(...heights) ? (['up'] as const) : []), ...(p[1] === Math.min(...heights) ? (['down'] as const) : [])])
    const [first, ...others] = group.map((p) => at(p)!)
    for (const i of others) {
      join(first!, i, Infinity)
      join(i, first!, Infinity)
    }
  }
  if (groupsOfBatteries.length < batteries.length) log.add('並んだ蓄電池は、ゲームが置いたときに作る組にまとめた（生データの Controller は見ていない）')

  // 発電機・電源は6面の隣へ、蓄電池は上下の隣へ、自分から出す（CA-ADJ-OUTPUT・CA-ACC-OUTPUT）
  devices.forEach((d, i) => {
    const sides = d.kind === 'alternator' || d.kind === 'creative' ? DIRECTIONS : ends.get(i)
    if (!sides) return
    const cap = d.kind === 'creative' ? Infinity : values.value(d.kind === 'alternator' ? 'alternatorMaxOutput' : 'accumulatorMaxOutput')
    for (const dir of sides) {
      const j = at(addVec3(d.pos, directionVector(dir)))
      if (j === undefined) continue
      const other = devices[j]!
      if (takes(other)) join(i, j, Math.min(cap, accepts(other)))
      else if (other.connector) {
        const { mode: m } = other.connector
        if (facingOnly && facings[j] !== oppositeDirection(dir)) continue
        // 1.7.2 の取り込む接続は、付いていない面からも受け取る。付いているブロックからは、自分で取り込む分と合わせて2倍まで入る
        if (fabric ? m === 'passive' && d.kind !== 'accumulator' : m === 'pull') join(i, j, Math.min(cap, intake(other.connector)))
      }
    }
  })

  /** 電気が入る道・出る道の上限の合計 */
  const [inCap, outCap] = [devices.map(() => 0), devices.map(() => 0)]
  for (const e of edges) {
    inCap[e.to]! += e.cap
    outCap[e.from]! += e.cap
  }

  // 使う量の分からないブロック（CA-UNKNOWN-BLOCK・CA-UNKNOWN-USE）。受け取れる上限を使うとみなす
  devices.forEach((d, i) => {
    if (d.kind !== 'unknown') return
    const upper = inCap[i]!
    if (upper === 0) {
      log.add(`${d.id} の電気の出入りは計算に入れていない`, d.pos)
      return
    }
    log.add(`${d.id} の使う量は分からないので、受け取れる上限（${formatFe(upper)} FE/t）まで使うとみなした`, d.pos)
    devices[i] = { ...d, unknownUse: upper }
  })

  // CA-MOTOR-FEED。電気の出どころ（発電機・電源・蓄えのある蓄電池）と、そこから電気が届くところ
  const isStore = (i: number): boolean => devices[i]!.kind === 'accumulator' && devices[i]!.stored > 0
  const isSource = (i: number): boolean => devices[i]!.kind === 'alternator' || devices[i]!.kind === 'creative' || isStore(i)
  const fed = reachable(devices.length, edges, devices.flatMap((_d, i) => (isSource(i) ? [i] : [])))

  // ネットワークごとに数える。どこにもつながらない、使う量の分からないブロックはネットワークにしない
  const groups = new Map<number, number[]>()
  devices.forEach((_d, i) => {
    const r = uf.find(i)
    groups.set(r, [...(groups.get(r) ?? []), i])
  })
  const networks: PowerNetwork[] = []
  const networkAt = new Map<string, number>()
  for (const members of groups.values()) {
    if (members.every((i) => devices[i].kind === 'unknown')) continue
    const index = networks.length + 1
    let supply = 0
    let demand = 0
    let unknownDemand = 0
    let storageCapacity = 0
    let storageStored = 0
    // 蓄電池のまとまりが電気を出せるか（電線か隣へ出す道があるか）
    const accumulatorOut = members.some((i) => devices[i].kind === 'accumulator' && edges.some((e) => e.from === i && devices[e.to]!.kind !== 'accumulator'))
    const unread = accumulatorOut && members.every((i) => devices[i].kind !== 'accumulator' || storedEnergy(bp.blockEntityAt(devices[i].pos)) === null)
    for (const i of members) {
      const d = devices[i]
      networkAt.set(posKey(d.pos), index)
      if (d.kind === 'alternator' || d.kind === 'creative') {
        // CA-NET-SUPPLY。接続を通すものは入力の上限で頭打ち
        const direct = edges.some((e) => e.from === i && takes(devices[e.to]!))
        const limit = direct ? Infinity : outCap[i]!
        const through = Math.min(d.output, limit)
        if (d.output > limit && d.output !== Infinity) {
          // CA-CONNECTOR-LIMIT
          issues.push({ pos: d.pos, severity: 'warning', message: `接続の入力の上限（${formatFe(limit)} FE/t）より多く作っています。上限までしか電線に入りません。` })
        }
        supply += through
      }
      if (d.kind === 'accumulator' && accumulatorOut) {
        // CA-STORED
        if (unread) log.add('蓄電池の生データに EnergyContent がないので、空とみなした', d.pos)
        storageCapacity += d.capacity
        storageStored += d.stored
      }
      if (d.connector?.size === 'light') demand += d.use
      unknownDemand += d.unknownUse
    }
    const hasSource = members.some(isSource)
    for (const i of members) {
      const d = devices[i]
      if (d.kind !== 'motor' || !d.active) continue
      const input = inCap[i]! > 0
      if (!fed.has(i)) {
        // CA-MOTOR-NO-POWER
        devices[i] = { ...d, active: false, use: 0, motorState: input ? 'no-source' : 'no-input' }
        issues.push({
          pos: d.pos,
          severity: 'warning',
          message: input
            ? '電気モーターが、発電機・蓄えのある蓄電池・電源のどれにもつながっていないので、回りません。'
            : '電気モーターに電気が来ていないので、回りません。接続（電線から出す向き）か発電機をつないでください。',
        })
        continue
      }
      // CA-NET-DEMAND
      const limit = inCap[i]!
      if (d.use > limit) {
        issues.push({ pos: d.pos, severity: 'warning', message: `電気モーターの使う量（${formatFe(d.use)} FE/t）が、接続の出力の上限（${formatFe(limit)} FE/t）を超えています。` })
      }
      demand += d.use
    }
    networks.push({ index, devices: members, supply, demand, unknownDemand, storageCapacity, storageStored, hasSource })
  }

  // CA-FLOW。電気が届くモーターと明かりについて、道の向きと上限を守って足りるか
  const demands = devices.map((d, i) => (fed.has(i) ? d.use : 0))
  const outputs = devices.map((d) => d.output)
  const withStores = solveFlow(edges, devices.map((d, i) => (isStore(i) ? Infinity : d.output)), demands)
  const withoutStores = solveFlow(edges, outputs, demands)

  for (const net of networks) {
    const motorIndexes = net.devices.filter((i) => devices[i].kind === 'motor' && devices[i].active)
    const positions = motorIndexes.length > 0 ? motorIndexes.map((i) => devices[i].pos) : [devices[net.devices[0]].pos]
    if (!net.hasSource) continue
    const shortNow = net.devices.filter((i) => withStores.short.has(i))
    const shortLater = net.devices.some((i) => withoutStores.short.has(i))
    if (shortNow.length === 0 && !shortLater) {
      // CA-NET-SHORTAGE（使う量の分からないブロックが上限まで使うとき）
      if (net.supply < net.demand + net.unknownDemand) {
        issues.push({
          pos: positions[0],
          positions,
          severity: 'warning',
          message: `電力 ${net.index}：使う量の分からないブロックが上限（${formatFe(net.unknownDemand)} FE/t）まで使うと、電気が足りません（作る ${formatFe(net.supply)} FE/t、使う最大 ${formatFe(net.demand + net.unknownDemand)} FE/t）。`,
        })
      }
      continue
    }
    if (shortNow.length === 0) {
      const deficit = net.devices.reduce((s, i) => s + demands[i]! - withoutStores.met[i]!, 0)
      // CA-NET-SHORTAGE（蓄えあり）。今の蓄えで空になるまでの時間
      issues.push({
        pos: positions[0],
        positions,
        severity: 'warning',
        message: `電力 ${net.index}：作る量より ${formatFe(deficit)} FE/t 多く使います。蓄電池の今の蓄え（${formatFe(net.storageStored)} FE）でおよそ ${durationText(net.storageStored / deficit / 20)}もち、そのあと電気が足りなくなります。`,
      })
      continue
    }
    // CA-NET-SHORTAGE。動かしたときは、電気が足りないモーターが止まる（CA-MOTOR-SETTLE）
    const [arrived, wanted] = [withStores.met, demands].map((v) => net.devices.reduce((s, i) => s + v[i]!, 0))
    const ending = arrived! > 0 ? 'ゲームではモーターが、回ったり止まったりを繰り返します。' : 'ゲームではモーターが止まります。'
    const starved = shortNow.filter((i) => devices[i]!.kind === 'motor')
    const where = starved.length > 0 ? starved.map((i) => devices[i]!.pos) : positions
    issues.push({
      pos: where[0]!,
      positions: where,
      message:
        net.supply < net.demand && net.storageStored === 0
          ? `電力 ${net.index}：電気が足りません（作る ${formatFe(net.supply)} FE/t、使う ${formatFe(net.demand)} FE/t）。${ending}`
          : `電力 ${net.index}：接続の上限か、電気を出し入れする向きのために、電気が足りません（届く ${formatFe(arrived!)} FE/t、使う ${formatFe(wanted!)} FE/t）。${ending}`,
    })
    if (mode === 'running') for (const i of starved) devices[i] = { ...devices[i]!, motorState: 'short' }
  }

  return { devices, networks, networkAt, wires: wires.size, issues }
}
