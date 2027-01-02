// Create の回転のつながり（docs/create-stress.md「つながりの規則と速度比」「計算の手順」）。
// KineticGraph.build で設計図からノードと辺を作り、evaluate で回転数・応力・容量を求める。
// 結果はプローブ（#31）などで使えるように、ノードごとの値も返す。

import type { BlockState } from '../../domain/blockState'
import type { Blueprint } from '../../domain/blueprint'
import { DIRECTIONS, directionVector, isDirection, oppositeDirection, type Direction } from '../../domain/direction'
import type { RawNbt } from '../../domain/nbt'
import { addVec3, type Vec3 } from '../../domain/vec3'
import type { AssumptionLog } from '../assumptionLog'
import type { CalcIssue, CalcMode, IssueSeverity } from '../calcPlugin'
import { FluidField } from '../fluidFlow'
import { nbtBoolean, nbtNumber, nbtString } from '../nbtValues'
import { PROVENANCES, resolved, type Provenance, type Resolved } from '../provenance'
import type { VirtualPort } from '../virtualPort'
import {
  DEFAULT_SCROLL_SPEED,
  HAND_CRANK_SPEED,
  STEAM_ENGINE_BASE_SPEED,
  WATER_WHEEL_SPEED,
} from './createDefaults'
import {
  BoilerWaterFlow,
  glueBoxes,
  poweredShaftEngine,
  runningSteamEngines,
  runningWindmillSpeed,
  unmovableBySetting,
  type GlueBox,
  type RunningEngine,
  type WindmillSettings,
} from './createRunning'
import type { CreateAddonKineticTable, CreateAddonTables } from './createAddons'
import { BUILTIN_CREATE_TAGS, type CreateTags } from './createBlockTags'
import type { CreateValueResolver } from './createValueResolver'
import { largeWheelSpace, waterWheelFlow, waterWheelSideBarrier } from './waterWheel'
import { beltChains } from './beltChain'
import {
  axisIndex,
  directionAxis,
  faceFactor,
  isCrank,
  isPositive,
  isKineticBlock,
  kineticShape,
  type Axis,
  type ChainInfo,
  type CogKind,
  type KineticShape,
} from './kineticBlocks'

export const CREATE_STRESS_PLUGIN_ID = 'create-stress'

export const OUT_OF_RANGE_NOTE = '範囲外は空気とみなした'

/** 動力源の値 */
export interface KineticSource {
  /** 生む回転数（符号付き） */
  readonly speed: Resolved<number>
  /** SU/RPM */
  readonly capacity: Resolved<number>
  /** 動かしたときの蒸気エンジン。ほかの動力源と向きがぶつかるなら裏返す（ST-RUN-STEAM-FLIP） */
  readonly flippable?: boolean
}

/** 水車が周りの水の流れを調べるのに使うもの（#279）。液体の広がりは、水車があるときに1度だけ計算する */
interface WheelContext {
  readonly bp: Blueprint
  readonly mode: CalcMode
  readonly fluids: () => FluidField
}

/** 動かしたとき（#243）に動力源を決めるのに使うもの */
interface RunningContext {
  readonly bp: Blueprint
  /** 軸の位置ごとの蒸気エンジン */
  readonly engines: ReadonlyMap<string, RunningEngine>
  readonly glue: readonly GlueBox[]
  readonly windmill: WindmillSettings
}

export interface KineticNode {
  readonly pos: Vec3
  /** 'create:shaft'。仮の入出力なら 'virtual:<kind>' */
  readonly id: string
  readonly axis: Axis
  readonly shaftFaces: readonly Direction[]
  readonly cog: CogKind
  readonly shape: KineticShape
  /** SU/RPM */
  readonly impact: Resolved<number>
  /** 回転数によらない応力（仮の負荷）。なければ null */
  readonly fixedStress: Resolved<number> | null
  readonly source: KineticSource | null
  /** 必要回転数。なければ 0 */
  readonly minSpeed: number
  /** 離れていてもつながるアドオンのブロックの、つながる相手を決める文字列（AD-REMOTE）。なければ null */
  readonly remoteKey: string | null
  /** 仮の入出力のノードなら、その id */
  readonly portId: string | null
}

export type KineticEdgeKind = 'shaft' | 'cog' | 'large-small' | 'large-large' | 'chain' | 'belt' | 'chain-conveyor' | 'gantry' | 'remote'

export interface KineticEdge {
  readonly a: number
  readonly b: number
  /** b の回転数 = a の回転数 × ratio */
  readonly ratio: number
  readonly kind: KineticEdgeKind
}

export interface ControllerLink {
  /** 速度コントローラーのノード */
  readonly controller: number
  /** 真上の大歯車のノード */
  readonly cog: number
  /** ScrollValue */
  readonly target: Resolved<number>
}

/** 向きを決めた速度コントローラーのリンク（ST-STEP-CONTROLLER-REVERSE） */
interface OrientedLink {
  readonly link: ControllerLink
  /** 大歯車からコントローラーへ回すなら true */
  readonly reverse: boolean
  /** 回すほうのまとまり */
  readonly from: number
  /** 設定値で回るほうのまとまり */
  readonly to: number
}

/** 計算に使う設定 */
export interface KineticSettings {
  readonly maxRotationSpeed: number
  readonly disableStress: boolean
}

/** ノード1つ分の結果 */
export interface NodeResult {
  /** 実際の回転数。過負荷・衝突なら 0 */
  readonly speed: number
  /** 過負荷の前の回転数（応力はこれで数える） */
  readonly theoreticalSpeed: number
  /** 応力（SU） */
  readonly stress: number
  /** ネットワークの番号（networks の添字） */
  readonly network: number
  /** 回転数の出どころ（決めた動力源の出どころ） */
  readonly speedSource: Provenance
}

export interface NetworkResult {
  readonly nodes: readonly number[]
  readonly stress: number
  readonly capacity: number
  readonly overloaded: boolean
  /** 回転数の絶対値の範囲（回っていなければ 0） */
  readonly minSpeed: number
  readonly maxSpeed: number
  /** 使った値のうち一番信頼できない出どころ */
  readonly source: Provenance
  /** 動力源（仮の入出力を含む）か、消費があるノードを含む */
  readonly active: boolean
}

export interface KineticEvaluation {
  readonly nodes: readonly NodeResult[]
  readonly networks: readonly NetworkResult[]
  readonly issues: readonly CalcIssue[]
}

const SPEED_TOLERANCE = 1 / 65536

const UNPOWERED_MESSAGE = '動力源につながっていません。回りません。'
const STOPPED_MESSAGE = '回転数が 0 です。つながっている動力源が止まっています。'
/** 応力の使用率がこれを超えたら警告する（#159）。負荷を少し足すだけで過負荷になる */
export const HIGH_STRESS_USAGE = 0.9

/** 回るブロックなのに、回転軸を決めるブロック状態がないか読めないとき（docs/create-stress.md「手順」1.） */
function missingStateMessage(state: BlockState): string {
  const shown = Object.entries(state.properties).map(([k, v]) => `${k}=${v}`).join(',')
  return shown === ''
    ? 'ブロック状態がないので、回転軸が決まりません。計算に入れていません。向き（axis・facing など）を付けて置き直してください。'
    : `ブロック状態（${shown}）から回転軸が決まりません。計算に入れていません。向き（axis・facing など）を直してください。`
}

/** 出どころのうち、信頼できない方 */
export function weakerSource(a: Provenance, b: Provenance): Provenance {
  return PROVENANCES.indexOf(a) >= PROVENANCES.indexOf(b) ? a : b
}

function posKey(p: Vec3): string {
  return `${p[0]},${p[1]},${p[2]}`
}

/** 調べる相手の位置。6方向の隣と、斜めの12マス（差の2乗の和が 2） */
const NEIGHBOR_OFFSETS: readonly Vec3[] = (() => {
  const result: Vec3[] = []
  for (let x = -1; x <= 1; x++) {
    for (let y = -1; y <= 1; y++) {
      for (let z = -1; z <= 1; z++) {
        const n = x * x + y * y + z * z
        if (n === 1 || n === 2) result.push([x, y, z])
      }
    }
  }
  return result
})()

function unitDirection(diff: Vec3): Direction | null {
  for (const d of DIRECTIONS) {
    const v = directionVector(d)
    if (v[0] === diff[0] && v[1] === diff[1] && v[2] === diff[2]) return d
  }
  return null
}

function chainModifier(node: KineticNode, be: RawNbt | null): number {
  if (node.id !== 'create:adjustable_chain_gearshift') return 1
  const signal = nbtNumber(be, 'Signal') ?? 0
  return signal === 0 ? 1 : 1 + (signal + 1) / 16
}

export class KineticGraph {
  private constructor(
    readonly nodes: readonly KineticNode[],
    readonly edges: readonly KineticEdge[],
    readonly controllers: readonly ControllerLink[],
    private readonly log: AssumptionLog,
    /** build の中で見つけた問題（仮の入出力をつなげなかった、など） */
    private readonly buildIssues: readonly CalcIssue[],
    /** シャフトの口の先のブロックの位置（shaftNeighborOf） */
    private readonly shaftNeighbor: (pos: Vec3, d: Direction) => Vec3,
  ) {}

  /**
   * 設計図からノードと辺を作る。仮定（範囲外、nbt がない動力源など）は log に足す。
   * ports は 'create-stress' 宛ての仮の入出力。mode は見方（#243。docs/create-stress.md「動かしたとき」）。
   * addons はアドオンの回るブロックの表（#276。createAddons.ts）。
   * boilerWater は動かしたときのボイラーの水をポンプの送る量で決めるためのもの（#315。ST-RUN-BOILER-WATER-FLOW）
   */
  static build(
    bp: Blueprint,
    ports: readonly VirtualPort[],
    values: CreateValueResolver,
    log: AssumptionLog,
    mode: CalcMode = 'saved',
    addons: CreateAddonTables = new Map(),
    boilerWater: BoilerWaterFlow = new BoilerWaterFlow(values.pumpRange().value),
    /** ブロックのタグ（動かしたときのボイラーの熱・風車の帆・動かせないブロック。ST-RUN-TAGS） */
    tags: CreateTags = BUILTIN_CREATE_TAGS,
  ): KineticGraph {
    const nodes: KineticNode[] = []
    const byPos = new Map<string, number>()
    const blockEntities: (RawNbt | null)[] = []
    const issues: CalcIssue[] = []
    const mediumSpeed = values.mediumSpeed().value
    const running: RunningContext | null =
      mode === 'running'
        ? {
            bp,
            engines: runningSteamEngines(bp, log, issues, boilerWater, tags),
            glue: glueBoxes(bp),
            windmill: {
              minimumSails: values.minimumWindmillSails().value,
              sailsPerRPM: values.windmillSailsPerRPM().value,
              maxBlocksMoved: values.maxBlocksMoved().value,
              unmovable: unmovableBySetting((key) => values.contraptionMovement(key).value),
              tags,
            },
          }
        : null
    let fluids: FluidField | null = null
    const wheel: WheelContext = { bp, mode, fluids: () => (fluids ??= new FluidField(bp, undefined, waterWheelSideBarrier)) }

    // ベルトの並び（ST-LINK-BELT-CHAIN）。壊れる区間はノードにせず、残るシャフトをノードにする
    const belts = beltChains(bp, log)
    issues.push(...belts.issues)

    // 1. ノードを作る（リージョンが重なる位置は先のリージョンを使う）
    for (const region of bp.regions) {
      region.forEachBlock((x, y, z, state, be) => {
        const pos = addVec3([x, y, z], region.offset)
        const key = posKey(pos)
        if (byPos.has(key) || bp.locate(pos)?.region !== region ) return
        // 壊れるベルトは、残るシャフトだけを数える
        if (belts.isBroken(pos)) {
          const shaft = belts.shaftAt(pos)
          if (!shaft) return
          state = shaft
          be = null
        }
        if (CONTRAPTION_ANCHORS.has(state.id.toString())) log.add(CONTRAPTION_NOTE, pos)
        const node = makeNode(pos, state, be, values, log, mediumSpeed, issues, running, addons, wheel)
        if (!node) return
        byPos.set(key, nodes.length)
        nodes.push(node)
        blockEntities.push(be)
      })
    }
    const realCount = nodes.length
    const at = (p: Vec3): number | undefined => byPos.get(posKey(p))
    const inside = (p: Vec3): boolean => bp.locate(p) !== null
    const shaftNeighbor = (pos: Vec3, d: Direction): Vec3 => {
      const next = addVec3(pos, directionVector(d))
      const namespace = bp.get(next)?.id.namespace
      return (namespace === undefined ? undefined : addons.get(namespace)?.shaftNeighbor?.(pos, d)) ?? next
    }

    // 2. 辺を作る
    const edges: KineticEdge[] = []
    const connected = new Set<string>()
    const addEdge = (a: number, b: number, ratio: number, kind: KineticEdgeKind): void => {
      const key = a < b ? `${a}|${b}` : `${b}|${a}`
      if (connected.has(key)) return
      connected.add(key)
      edges.push({ a, b, ratio, kind })
    }
    for (let a = 0; a < realCount; a++) {
      const A = nodes[a]
      for (const off of NEIGHBOR_OFFSETS) {
        const b = at(addVec3(A.pos, off))
        if (b === undefined || b <= a) continue
        const B = nodes[b]
        let link = connection(A, B, blockEntities[a], blockEntities[b])
        if (!link) {
          const back = connection(B, A, blockEntities[b], blockEntities[a])
          if (back) link = { ratio: 1 / back.ratio, kind: back.kind }
        }
        if (link) addEdge(a, b, link.ratio, link.kind)
      }
      // 間のブロックがシャフトを通すなら、その先のシャフトとつながる（AD-PASS）
      for (const d of A.shaftFaces) {
        const far = shaftNeighbor(A.pos, d)
        const b = at(far)
        if (b === undefined || b === a || posKey(far) === posKey(addVec3(A.pos, directionVector(d)))) continue
        const back = oppositeDirection(d)
        if (nodes[b].shaftFaces.includes(back)) addEdge(a, b, faceFactor(A.shape, d) / faceFactor(nodes[b].shape, back), 'shaft')
      }
    }

    // ベルト：壊れない並びの、となりの区間どうし（ST-LINK-BELT）
    for (const chain of belts.chains) {
      for (let i = 1; i < chain.length; i++) {
        const a = at(chain[i - 1]!)
        const b = at(chain[i]!)
        /* v8 ignore if -- 並びの区間は、どれも facing を持つのでノードになる */
        if (a === undefined || b === undefined) continue
        addEdge(a, b, 1, 'belt')
      }
    }

    // チェーンコンベア（6.0）：nbt の Connections。相手の一覧にもこちらがあるときだけ（ST-LINK-CHAIN-CONVEYOR-MUTUAL）
    for (let a = 0; a < realCount; a++) {
      if (nodes[a].id !== 'create:chain_conveyor') continue
      for (const rel of chainConveyorConnections(blockEntities[a])) {
        const target = addVec3(nodes[a].pos, rel)
        if (!inside(target)) {
          log.add('チェーンコンベアのつながる先が設計図の外にある。範囲外は空気とみなした', nodes[a].pos)
          continue
        }
        const b = at(target)
        if (b === undefined || nodes[b].id !== 'create:chain_conveyor') continue
        const back = chainConveyorConnections(blockEntities[b])
        if (back.some((r) => r[0] === -rel[0] && r[1] === -rel[1] && r[2] === -rel[2])) addEdge(a, b, 1, 'chain-conveyor')
        else log.add(CHAIN_CONVEYOR_ONE_SIDED, nodes[a].pos)
      }
    }

    // アドオンの離れた送信機：同じ相手の文字列のブロックは、どれも r = 1 でつながる（AD-REMOTE）
    const remotes = new Map<string, number>()
    for (let a = 0; a < realCount; a++) {
      const key = nodes[a].remoteKey
      if (key === null) continue
      const first = remotes.get(key)
      if (first === undefined) remotes.set(key, a)
      else addEdge(first, a, 1, 'remote')
    }

    // 仮の入出力：付けたブロックと r = 1 でつながるノードを足す（面には付けない。#195）
    const portBlocks = new Set<string>()
    for (const port of ports) {
      // 物の入口（#127）は回転とつながない
      if (port.kind === ITEM_INPUT_PORT_KIND) continue
      const target = at(port.pos)
      const node = target === undefined ? null : nodes[target]
      if (target === undefined || !node) {
        issues.push({
          pos: [port.pos[0], port.pos[1], port.pos[2]],
          message: `仮の入出力${port.label ? `「${port.label}」` : ''}をつなげません。シャフトや歯車など、回転するブロックに付けてください。`,
        })
        continue
      }
      const virtual = makePortNode(port, node, log)
      if (!virtual) continue
      portBlocks.add(posKey(port.pos))
      const v = nodes.length
      nodes.push(virtual)
      // virtual の回転数 = node の回転数
      addEdge(target, v, 1, 'shaft')
    }

    // 3. 範囲外を記録する
    for (let a = 0; a < realCount; a++) {
      const node = nodes[a]
      // 仮の入出力を付けたブロックは、外とのつながりを仮の入出力で表したとみなす
      const outside =
        !portBlocks.has(posKey(node.pos)) && node.shaftFaces.some((f) => !inside(shaftNeighbor(node.pos, f)))
      // 歯車は、回転軸に垂直な面の上の隣と斜めにかみ合う
      const cogOutside =
        node.cog !== 'none' &&
        NEIGHBOR_OFFSETS.some((off) => off[axisIndex(node.axis)] === 0 && !inside(addVec3(node.pos, off)))
      if (outside || cogOutside) log.add(OUT_OF_RANGE_NOTE, node.pos)
    }

    // 速度コントローラー：真上の大歯車（軸が水平で、コントローラーの軸と違う）
    const controllers: ControllerLink[] = []
    for (let c = 0; c < realCount; c++) {
      const ctrl = nodes[c]
      if (ctrl.id !== 'create:rotation_speed_controller') continue
      const g = at(addVec3(ctrl.pos, [0, 1, 0]))
      if (g === undefined) continue
      const cog = nodes[g]
      if (cog.cog !== 'large' || cog.axis === 'y' || cog.axis === ctrl.axis) continue
      const scroll = nbtNumber(blockEntities[c], 'ScrollValue')
      const target = scroll === null ? resolved(DEFAULT_SCROLL_SPEED, 'builtin') : resolved(scroll, 'blueprint')
      controllers.push({ controller: c, cog: g, target })
    }

    return new KineticGraph(nodes, edges, controllers, log, issues, shaftNeighbor)
  }

  /** 回転数・応力・容量を求める */
  /**
   * 面の係数を持つブロック自身の回転数に掛ける値（ST-FACE-OWN-SPEED）。入ってきた面の係数。ほかのブロックは 1。
   * 入ってきた面は、まとまりの動力源から幅優先でたどって初めて着いたときの、隣のブロックの側の面
   */
  private ownSpeedFactors(
    groups: readonly (readonly number[])[],
    root: readonly number[],
    adjacency: readonly (readonly { to: number }[])[],
  ): number[] {
    const factors = new Array<number>(this.nodes.length).fill(1)
    groups.forEach((members, g) => {
      if (root[g] === -1 || !members.some((m) => this.nodes[m].shape.faceFactors)) return
      const seen = new Set([root[g]])
      const queue = [root[g]]
      for (let i = 0; i < queue.length; i++) {
        const a = queue[i]
        for (const { to } of adjacency[a]) {
          if (seen.has(to)) continue
          seen.add(to)
          queue.push(to)
          const node = this.nodes[to]
          if (!node.shape.faceFactors) continue
          const from = posKey(this.nodes[a].pos)
          const face = node.shaftFaces.find((f) => posKey(this.shaftNeighbor(node.pos, f)) === from)
          if (face) factors[to] = faceFactor(node.shape, face)
        }
      }
    })
    return factors
  }

  /**
   * 2つの面の間を切っているブロックのうち、つないだ側（軸の正の側）が止まっていて、切った側の隣が回っているものと、その隣。
   * ゲームでは、回転が入ってきた側と同じ回転数で回る（ST-FACE-CLUTCH）
   */
  private cutNeighbors(theoretical: readonly number[]): Map<number, number> {
    const result = new Map<number, number>()
    this.nodes.forEach(({ pos, shape: { cutFace } }, i) => {
      if (!cutFace || theoretical[i] !== 0) return
      const side = posKey(this.shaftNeighbor(pos, cutFace))
      const from = this.nodes.findIndex((o) => o.portId === null && posKey(o.pos) === side && o.shaftFaces.includes(oppositeDirection(cutFace)))
      if (from !== -1) result.set(i, from)
    })
    return result
  }

  evaluate(settings: KineticSettings): KineticEvaluation {
    const n = this.nodes.length
    const issues: CalcIssue[] = [...this.buildIssues]
    const issueKeys = new Set<string>()
    const addIssue = (pos: Vec3, message: string): void => {
      const key = `${posKey(pos)}|${message}`
      if (issueKeys.has(key)) return
      issueKeys.add(key)
      issues.push({ pos: [pos[0], pos[1], pos[2]], message })
    }

    // 4. 剛体のまとまりに分け、5. 比 k を決める
    const adjacency: { to: number; ratio: number }[][] = Array.from({ length: n }, () => [])
    for (const e of this.edges) {
      adjacency[e.a].push({ to: e.b, ratio: e.ratio })
      adjacency[e.b].push({ to: e.a, ratio: 1 / e.ratio })
    }
    const group = new Array<number>(n).fill(-1)
    const k = new Array<number>(n).fill(0)
    const groups: number[][] = []
    const broken: boolean[] = []
    for (let start = 0; start < n; start++) {
      if (group[start] !== -1) continue
      const g = groups.length
      const members = [start]
      group[start] = g
      k[start] = 1
      let isBroken = false
      for (let i = 0; i < members.length; i++) {
        const a = members[i]
        for (const { to, ratio } of adjacency[a]) {
          const expected = k[a] * ratio
          if (group[to] === -1) {
            group[to] = g
            k[to] = expected
            members.push(to)
            continue
          }
          if (Math.sign(expected) !== Math.sign(k[to])) {
            isBroken = true
            this.conflict(addIssue, a, to, '回転の向きがぶつかっています。ゲームではブロックが壊れます。')
          } else if (Math.abs(expected - k[to]) > SPEED_TOLERANCE * Math.max(Math.abs(expected), Math.abs(k[to]))) {
            isBroken = true
            this.conflict(addIssue, a, to, '回転数がぶつかっています（つながり方で回転数が1つに決まりません）。ゲームではブロックが壊れます。')
          }
        }
      }
      groups.push(members)
      broken.push(isBroken)
    }

    // 6. 7. まとまりの倍率 x を決める（速度コントローラーは向きを決めてから、依存の順に）
    const own = groups.map((members, g) => {
      if (broken[g]) return 0
      const xs = members.map((m) => {
        const speed = this.nodes[m].source?.speed.value ?? 0
        return speed === 0 || k[m] === 0 ? 0 : speed / k[m]
      })
      return xs.reduce((best, x) => (Math.abs(x) > Math.abs(best) ? x : best), 0)
    })
    const links = this.orientControllers(group, k, own)
    const incoming: OrientedLink[][] = groups.map(() => [])
    const outgoing: number[][] = groups.map(() => [])
    for (const o of links) {
      incoming[o.to].push(o)
      outgoing[o.from].push(o.to)
    }
    const order = this.topologicalOrder(groups.length, incoming, outgoing)
    const factor = new Array<number>(groups.length).fill(0)
    const factorSource = new Array<Provenance>(groups.length).fill('builtin')
    const solved = new Array<boolean>(groups.length).fill(false)
    /** まとまりの回転数を決めた動力源のノード（ST-FACE-OWN-SPEED） */
    const root = new Array<number>(groups.length).fill(-1)
    for (const g of order) {
      solved[g] = true
      if (broken[g]) continue
      const candidates: { x: number; source: Provenance; pos: Vec3; flippable: boolean; node: number }[] = []
      for (const m of groups[g]) {
        const src = this.nodes[m].source
        if (!src || src.speed.value === 0 || k[m] === 0) continue
        candidates.push({ x: src.speed.value / k[m], source: src.speed.source, pos: this.nodes[m].pos, flippable: src.flippable === true, node: m })
      }
      for (const { link, reverse, from: input } of incoming[g]) {
        if (!solved[input] || input === g) continue
        // 入力側は回すほうのブロック、出力側は設定値で回るほうのブロック（逆向きは ST-STEP-CONTROLLER-REVERSE）
        const driver = reverse ? link.cog : link.controller
        const driven = reverse ? link.controller : link.cog
        if (factor[input] * k[driver] === 0 || link.target.value === 0) continue
        candidates.push({
          x: link.target.value / k[driven],
          source: weakerSource(link.target.source, factorSource[input]),
          pos: this.nodes[driven].pos,
          flippable: false,
          node: driven,
        })
      }
      if (candidates.length === 0) continue
      // 動かしたときの蒸気エンジンは、ほかの動力源の向きに合わせて裏返す（ST-RUN-STEAM-FLIP）
      const lead = candidates.find((c) => !c.flippable) ?? candidates[0]
      for (const c of candidates) {
        if (!c.flippable || Math.sign(c.x) === Math.sign(lead.x)) continue
        c.x = -c.x
        this.log.add('蒸気エンジンの向きを、つながるほかの動力源に合わせて裏返した', c.pos)
      }
      const sign = Math.sign(candidates[0].x)
      if (candidates.some((c) => Math.sign(c.x) !== sign)) {
        for (const c of candidates) addIssue(c.pos, '動力源の回転の向きがぶつかっています。ゲームでは、置く順によって、ブロックが壊れるか、先に回った向きで回ります。')
        continue
      }
      let best = candidates[0]
      for (const c of candidates) if (Math.abs(c.x) > Math.abs(best.x)) best = c
      factor[g] = best.x
      factorSource[g] = best.source
      root[g] = best.node
    }
    const theoretical = k.map((kn, i) => factor[group[i]] * kn)
    const ownFactor = this.ownSpeedFactors(groups, root, adjacency)
    // 切っているクラッチは、回転が入ってくる側のまとまりに入る（ST-FACE-CLUTCH）
    const side = [...group]
    const cutSpeeds = [...this.cutNeighbors(theoretical)].map(([i, from]) => {
      const speed = theoretical[from] * faceFactor(this.nodes[from].shape, oppositeDirection(this.nodes[i].shape.cutFace!))
      return { i, from, speed }
    })
    for (const { i, from, speed } of cutSpeeds) {
      if (speed === 0) continue
      theoretical[i] = speed
      ownFactor[i] = 1
      side[i] = group[from]
    }

    // 8. 速度の上限
    for (let i = 0; i < n; i++) {
      if (this.nodes[i].portId !== null) continue
      if (Math.abs(theoretical[i]) > settings.maxRotationSpeed) {
        addIssue(
          this.nodes[i].pos,
          `回転が速すぎます（${formatNumber(Math.abs(theoretical[i]))} RPM、上限 ${formatNumber(settings.maxRotationSpeed)} RPM）。ゲームではブロックが壊れます。`,
        )
      }
    }

    // 9. ネットワークに分ける（まとまりを速度コントローラーでつなぐ）
    const parent = groups.map((_, i) => i)
    const find = (i: number): number => {
      while (parent[i] !== i) {
        parent[i] = parent[parent[i]]
        i = parent[i]
      }
      return i
    }
    for (const link of this.controllers) parent[find(group[link.controller])] = find(group[link.cog])
    const networkOf = new Map<number, number>()
    const networkNodes: number[][] = []
    for (let i = 0; i < n; i++) {
      const root = find(side[i])
      let net = networkOf.get(root)
      if (net === undefined) {
        net = networkNodes.length
        networkOf.set(root, net)
        networkNodes.push([])
      }
      networkNodes[net].push(i)
    }

    // 10. 応力と容量を足す、11. 判定する
    const stressOf = (i: number): number => {
      const node = this.nodes[i]
      // 応力は、ブロック自身の回転数で決まる（ST-FACE-OWN-SPEED）
      const fixed = node.fixedStress && theoretical[i] !== 0 ? node.fixedStress.value : 0
      return node.impact.value * Math.abs(theoretical[i] * ownFactor[i]) + fixed
    }
    const nodeNetwork = new Array<number>(n).fill(0)
    const networks: NetworkResult[] = networkNodes.map((members, net) => {
      let stress = 0
      let capacity = 0
      let source: Provenance = 'blueprint'
      let active = false
      for (const i of members) {
        nodeNetwork[i] = net
        const node = this.nodes[i]
        const s = stressOf(i)
        stress += s
        if (s !== 0) source = weakerSource(source, node.impact.source)
        if (node.impact.value !== 0 || node.fixedStress) active = true
        if (node.source) {
          active = true
          const add = node.source.capacity.value * Math.abs(node.source.speed.value)
          capacity += add
          if (add !== 0) source = weakerSource(source, weakerSource(node.source.capacity.source, node.source.speed.source))
        }
      }
      const overloaded = !settings.disableStress && capacity < stress
      const speeds = members.map((i) => Math.abs(theoretical[i])).filter((s) => s !== 0)
      return {
        nodes: members,
        stress,
        capacity,
        overloaded,
        minSpeed: speeds.length ? Math.min(...speeds) : 0,
        maxSpeed: speeds.length ? Math.max(...speeds) : 0,
        source,
        active,
      }
    })

    const nodes: NodeResult[] = this.nodes.map((_, i) => {
      const net = networks[nodeNetwork[i]]
      const own = theoretical[i] * ownFactor[i]
      const speed = net.overloaded ? 0 : own
      return {
        speed,
        theoreticalSpeed: own,
        stress: stressOf(i),
        network: nodeNetwork[i],
        speedSource: factorSource[side[i]],
      }
    })

    // ネットワーク全体の問題は1件にまとめる（#153）
    const addNetworkIssue = (members: readonly number[], message: string, severity?: IssueSeverity): void => {
      const positions = members.map((m) => this.nodes[m].pos).map((p): Vec3 => [p[0], p[1], p[2]])
      if (positions.length === 0) return
      const text = `${message}（ブロック ${formatNumber(positions.length)} 個）`
      issues.push(severity ? { pos: positions[0], message: text, severity, positions } : { pos: positions[0], message: text, positions })
    }
    for (const net of networks) {
      if (net.overloaded) {
        addNetworkIssue(
          net.nodes.filter((i) => this.nodes[i].portId === null),
          `応力が足りません（使用 ${formatNumber(net.stress)} SU / 供給 ${formatNumber(net.capacity)} SU）。ネットワーク全体が止まります。`,
        )
        continue
      }
      if (!settings.disableStress && net.capacity > 0 && net.stress > net.capacity * HIGH_STRESS_USAGE) {
        addNetworkIssue(
          net.nodes.filter((i) => this.nodes[i].portId === null),
          `応力の余裕が少なくなっています（使用 ${formatNumber(net.stress)} SU / 供給 ${formatNumber(net.capacity)} SU、使用率 ${formatNumber(Math.floor((net.stress / net.capacity) * 100))}%）。負荷を足すと止まります。`,
          'warning',
        )
      }
      for (const i of net.nodes) {
        const node = this.nodes[i]
        const s = Math.abs(theoretical[i])
        if (s !== 0 && s < node.minSpeed) {
          addIssue(
            node.pos,
            `回転数が足りません（${formatNumber(s)} RPM。${formatNumber(node.minSpeed)} RPM 以上が必要）。機械が動きません。`,
          )
        }
      }
    }

    // 12. 止まっているブロック（#148）。過負荷と衝突のまとまりは、もう問題に出しているので除く
    for (const net of networks) {
      if (net.overloaded) continue
      const powered = net.nodes.some((m) => this.nodes[m].source !== null)
      const stopped = net.nodes.filter((m) => this.nodes[m].portId === null && theoretical[m] === 0 && !broken[group[m]])
      addNetworkIssue(stopped, powered ? STOPPED_MESSAGE : UNPOWERED_MESSAGE, 'warning')
    }

    return { nodes, networks, issues }
  }

  private conflict(addIssue: (pos: Vec3, message: string) => void, a: number, b: number, message: string): void {
    for (const i of [a, b]) {
      /* v8 ignore else -- 仮の入出力は1本の辺だけでつながる端なので、ぶつかる2つのどちらにもならない */
      if (this.nodes[i].portId === null) addIssue(this.nodes[i].pos, message)
    }
  }

  /**
   * 速度コントローラーのリンクの向きを決める（ST-STEP-CONTROLLER-REVERSE）。
   * 動力源を持つまとまりからリンクをたどり、大歯車の側からたどったものだけを逆向きにする。
   * 両側に動力源があるときは、速さで決める（ST-STEP-CONTROLLER-BOTH）。
   * own は、まとまりの中の動力源だけで決まる倍率（動力源がなければ 0）。
   */
  private orientControllers(group: readonly number[], k: readonly number[], own: readonly number[]): OrientedLink[] {
    const reverse = this.controllers.map((link) => {
      const target = link.target.value
      const input = own[group[link.controller]] * k[link.controller]
      const output = own[group[link.cog]] * k[link.cog]
      if (group[link.controller] === group[link.cog] || input === 0 || output === 0 || target === 0) return false
      const sameDirection = Math.sign(input) === Math.sign(target) && Math.sign(output) === Math.sign(target)
      if (sameDirection && Math.abs(input) < Math.abs(target) && Math.abs(output) > Math.abs(target)) return true
      if (!sameDirection || (Math.abs(input) <= Math.abs(target) && Math.abs(output) <= Math.abs(target) && input !== output)) {
        this.log.add(
          '速度コントローラーの両側に動力源がある。ゲームでは、置く順によって回転数が変わり、ブロックが壊れることもある。コントローラーの側を先に回したものとして計算した',
          this.nodes[link.controller].pos,
        )
      }
      return false
    })
    const reached = own.map((x) => x !== 0)
    const queue: number[] = []
    reached.forEach((r, g) => {
      if (r) queue.push(g)
    })
    while (queue.length > 0) {
      const g = queue.shift() as number
      this.controllers.forEach((link, i) => {
        const input = group[link.controller]
        const output = group[link.cog]
        if (input === g && !reached[output]) {
          reached[output] = true
          queue.push(output)
        } else if (output === g && !reached[input]) {
          reverse[i] = true
          reached[input] = true
          queue.push(input)
        }
      })
    }
    return this.controllers.map((link, i) => ({
      link,
      reverse: reverse[i],
      from: reverse[i] ? group[link.cog] : group[link.controller],
      to: reverse[i] ? group[link.controller] : group[link.cog],
    }))
  }

  /** 速度コントローラーの依存の順。輪になったまとまりは最後に回し、仮定に載せる */
  private topologicalOrder(count: number, incoming: readonly OrientedLink[][], outgoing: readonly number[][]): number[] {
    const indegree = incoming.map((links) => links.filter((l) => l.from !== l.to).length)
    const order: number[] = []
    const queue: number[] = []
    for (let g = 0; g < count; g++) if (indegree[g] === 0) queue.push(g)
    const done = new Array<boolean>(count).fill(false)
    while (queue.length > 0) {
      const g = queue.shift() as number
      done[g] = true
      order.push(g)
      for (const to of outgoing[g]) {
        if (to === g) continue
        indegree[to]--
        if (indegree[to] === 0) queue.push(to)
      }
    }
    for (let g = 0; g < count; g++) {
      if (done[g]) continue
      order.push(g)
      for (const { link } of incoming[g]) {
        this.log.add('速度コントローラーの出力が入力に戻っているので、このコントローラーは計算に入れていない', this.nodes[link.controller].pos)
      }
    }
    for (const { link, from, to } of incoming.flat()) {
      if (from === to) {
        this.log.add('速度コントローラーの出力が入力に戻っているので、このコントローラーは計算に入れていない', this.nodes[link.controller].pos)
      }
    }
    return order
  }
}

/** 数を画面に出す形にする（3桁区切り、小数は2桁まで） */
export function formatNumber(value: number): string {
  return new Intl.NumberFormat('ja-JP', { maximumFractionDigits: 2 }).format(value === 0 ? 0 : value)
}

/** A から B へのつながり（docs/create-stress.md の規則 1〜5）。つながらなければ null */
function connection(
  A: KineticNode,
  B: KineticNode,
  beA: RawNbt | null,
  beB: RawNbt | null,
): { ratio: number; kind: KineticEdgeKind } | null {
  const diff: Vec3 = [B.pos[0] - A.pos[0], B.pos[1] - A.pos[1], B.pos[2] - A.pos[2]]
  const d = unitDirection(diff)

  // 1. シャフト同士
  if (d && A.shaftFaces.includes(d) && B.shaftFaces.includes(oppositeDirection(d))) {
    return { ratio: faceFactor(A.shape, d) / faceFactor(B.shape, oppositeDirection(d)), kind: 'shaft' }
  }
  // 2. チェーンドライブ同士
  if (d && A.shape.chain && B.shape.chain && chainConnects(A.shape.chain, B.shape.chain, d)) {
    return { ratio: chainModifier(A, beA) / chainModifier(B, beB), kind: 'chain' }
  }
  // 3. 大歯車同士（直角に組んだ斜め）
  if (A.cog === 'large' && B.cog === 'large' && A.axis !== B.axis) {
    const ia = axisIndex(A.axis)
    const ib = axisIndex(B.axis)
    const rest = 3 - ia - ib
    if (diff[ia] !== 0 && diff[ib] !== 0 && diff[rest] === 0) {
      return { ratio: diff[ia] > 0 !== diff[ib] > 0 ? -1 : 1, kind: 'large-large' }
    }
  }
  // 4. 大歯車と小歯車（同じ面の斜め）
  if (A.cog !== 'none' && B.cog !== 'none' && A.cog !== B.cog && A.axis === B.axis) {
    const ia = axisIndex(A.axis)
    const others = [0, 1, 2].filter((i) => i !== ia)
    if (diff[ia] === 0 && others.every((i) => Math.abs(diff[i]) === 1)) {
      return { ratio: A.cog === 'large' ? -2 : -0.5, kind: 'large-small' }
    }
  }
  // 5. 小歯車同士
  if (d && A.cog === 'small' && B.cog === 'small' && A.axis === B.axis && directionAxis(d) !== A.axis) {
    return { ratio: -1, kind: 'cog' }
  }
  // 9. 信号を受けたガントリーのシャフトと、その上の台車
  const shaft = A.shape.gantry
  const carriage = B.shape.gantry
  if (d && shaft?.part === 'shaft' && shaft.powered && carriage?.part === 'carriage' && carriage.facing === d) {
    return { ratio: gantryPinionModifier(shaft.facing, carriage.facing), kind: 'gantry' }
  }
  return null
}

/** ガントリーのシャフトと台車の速度比（GantryCarriageBlockEntity.getGantryPinionModifier）。どちら向きにも同じ値 */
function gantryPinionModifier(shaft: Direction, pinion: Direction): number {
  const step = isPositive(shaft) ? 1 : -1
  const flipped: Record<Axis, readonly Direction[]> = {
    y: ['north', 'east'],
    x: ['down', 'south'],
    z: ['up', 'west'],
  }
  return flipped[directionAxis(shaft)].includes(pinion) ? -step : step
}

function chainConnects(a: ChainInfo, b: ChainInfo, d: Direction): boolean {
  if (a.connectionAxis !== b.connectionAxis || directionAxis(d) !== a.connectionAxis) return false
  return isPositive(d) ? a.positive : a.negative
}

export { nextBeltSegment } from './beltChain'

/** 組み立てると仕掛けになるブロック（ST-CONTRAPTION-ASSEMBLY） */
const CONTRAPTION_ANCHORS: ReadonlySet<string> = new Set(
  [
    'mechanical_bearing',
    'windmill_bearing',
    'clockwork_bearing',
    'mechanical_piston',
    'sticky_mechanical_piston',
    'rope_pulley',
    'elevator_pulley',
    'gantry_carriage',
  ].map((p) => `create:${p}`),
)
export const CONTRAPTION_NOTE =
  '動く仕掛けは設計図に置かれたままの形でつなぎ、動かすブロックも回転のつながりに数えた（ゲームでは組み立てると、動かすブロックはつながりから抜ける）'

/** チェーンコンベアの相手の Connections に、こちらへのつながりがないとき（ST-LINK-CHAIN-CONVEYOR-MUTUAL） */
export const CHAIN_CONVEYOR_ONE_SIDED = 'チェーンコンベアのつながる先の Connections に、こちらへのつながりがない。ゲームはこのつながりを消すので、つながないとした'

/** チェーンコンベアの Connections（相対位置の一覧）。int 配列と {X, Y, Z} の両方を読む */
function chainConveyorConnections(be: RawNbt | null): Vec3[] {
  const tag = be?.value.get('Connections')
  if (!tag || tag.type !== 'list') return []
  const result: Vec3[] = []
  for (const item of tag.value) {
    if (item.type === 'intArray' && item.value.length === 3) {
      result.push([item.value[0], item.value[1], item.value[2]])
      continue
    }
    /* v8 ignore if -- ゲームは位置を3つの int 配列か {X, Y, Z} で残す */
    if (item.type !== 'compound') continue
    const x = nbtNumber(item, 'X')
    const y = nbtNumber(item, 'Y')
    const z = nbtNumber(item, 'Z')
    /* v8 ignore else -- ゲームは {X, Y, Z} の3つをそろえて残す */
    if (x !== null && y !== null && z !== null) result.push([x, y, z])
  }
  return result
}

/**
 * 水車の FlowScore（ST-WATER-WHEEL-FLOW）。保存された状態では生データの値を使い、ないときと動かしたときは
 * 周りの水の流れから決める。流れる水が当たっていなければ問題に出す
 */
function waterWheelScore(
  be: RawNbt | null,
  pos: Vec3,
  axis: Axis,
  large: boolean,
  wheel: WheelContext,
  log: AssumptionLog,
  issues: CalcIssue[],
): Resolved<number> {
  const saved = wheel.mode === 'saved' ? nbtNumber(be, 'FlowScore') : null
  const field = wheel.fluids()
  const flow = waterWheelFlow(wheel.bp, field, pos, axis, large)
  if (saved !== null) {
    // ゲームは FlowScore を 60 tick ごとに決め直す（WaterWheelBlockEntity.lazyTick）。設計図の水だけで決まり、回転数が変わるなら仮定に載せる
    const clamp = (s: number): number => Math.max(-1, Math.min(1, s))
    if (!flow.outside && !flow.simulated && field.settled && clamp(flow.score) !== clamp(saved)) {
      log.add(`保存された FlowScore（${saved}）は、設計図の水から決め直した値（${flow.score}）と違う。ゲームでは決め直した値で回る`, pos)
    }
    return resolved(saved, 'blueprint')
  }
  if (flow.outside) log.add('水車の周りのマスが設計図の外にあるので、外は空気とみなした', pos)
  if (flow.simulated) log.add('水車に当たる水の流れを、設計図の水を広げて計算した', pos)
  if (!field.settled) log.add('水の広がりが計算の上限までに落ち着かなかったので、そこまでの状態を使った', pos)
  if (flow.score === 0) {
    issues.push({ pos, message: '水車に流れる水が当たっていません。羽の周りのマスに、羽を回す向きに流れる水を置いてください' })
  }
  const exact = !flow.outside && !flow.simulated && field.settled
  return resolved(flow.score, exact ? 'blueprint' : 'assumed')
}

/** 信号で回転の伝え方を変えるブロックの名前と、信号が入っているときにしたこと（ST-REDSTONE-SAVED） */
const REDSTONE_BLOCKS: Readonly<Record<string, { readonly name: string; readonly effect: string }>> = {
  clutch: { name: 'クラッチ', effect: '回転を切る' },
  gearshift: { name: 'ギアシフト', effect: '片側の回る向きを逆にする' },
  gantry_shaft: { name: 'ガントリーのシャフト', effect: '台車を動かさず、台車の歯車を回す' },
}

const REDSTONE_OUTSIDE = '信号の源が設計図の外なら、置いた所では変わる'

/**
 * 保存した信号の状態を使ったことの仮定（ST-REDSTONE-SAVED）。信号が入っていて何かを変えたとき、
 * 保存した状態がないときに文を返す。どちらでもなければ null
 */
function redstoneNote(path: string, state: BlockState, be: RawNbt | null): string | null {
  if (path === 'adjustable_chain_gearshift') {
    const name = '調整できるチェーンギアシフト'
    const signal = nbtNumber(be, 'Signal')
    if (signal === null) return `${name}に信号が入っているか分からない（生データに Signal がない）ので、入っていないとした`
    if (signal === 0) return null
    return `${name}に強さ ${signal} の信号が入っている（保存した状態）ので、チェーンでつながる先との速度比を変えるとした。${REDSTONE_OUTSIDE}`
  }
  const block = REDSTONE_BLOCKS[path]
  if (!block) return null
  const powered = state.properties.powered
  if (powered === undefined) return `${block.name}に信号が入っているか分からない（ブロック状態に powered がない）ので、入っていないとした`
  if (powered !== 'true') return null
  return `${block.name}に信号が入っている（保存した状態）ので、${block.effect}とした。${REDSTONE_OUTSIDE}`
}

/** `create` で始まるが、回るブロックがないと確かめた namespace（AD-NONE。docs/create-addons.md） */
const NOT_KINETIC: ReadonlySet<string> = new Set(['createdeco', 'createastral'])

/** 設計図のブロック1つからノードを作る。回転に関わらなければ null */
function makeNode(
  pos: Vec3,
  state: BlockState,
  be: RawNbt | null,
  values: CreateValueResolver,
  log: AssumptionLog,
  mediumSpeed: number,
  issues: CalcIssue[],
  running: RunningContext | null,
  addons: CreateAddonTables,
  wheel: WheelContext,
): KineticNode | null {
  const mode = wheel.mode
  const ns = state.id.namespace
  const path = state.id.path
  if (ns !== 'create') {
    // アドオンの表があれば、その表で回るブロックを作る（#276）。表が答えないブロックは回らない
    const table = addons.get(ns)
    if (table) return addonNode(pos, state, be, table, mode, log, mediumSpeed, values)
    // 表のない Create の追加 Mod（create_enchantment_industry など）は自分の設定で値を持つ。対象外
    if (ns.startsWith('create') && !NOT_KINETIC.has(ns)) log.add(`${state.id.toString()} は Create の追加 Mod のブロックなので、計算に入れていない`, pos)
    return null
  }
  const shape = kineticShape(path, state)
  if (!shape) {
    if (isKineticBlock(path)) issues.push({ pos, message: missingStateMessage(state) })
    return null
  }
  if (shape.note) log.add(shape.note, pos)
  const signal = redstoneNote(path, state, be)
  if (signal) log.add(signal, pos)
  if (path === 'gantry_carriage' && !gantryCarriageSupported(wheel.bp, pos, state, log, issues)) return null
  const facing = state.properties.facing
  const negativeFacing = facing === 'down' || facing === 'north' || facing === 'west'
  return {
    pos,
    id: state.id.toString(),
    axis: shape.axis,
    shaftFaces: shape.shaftFaces,
    cog: shape.cog,
    shape,
    // 蒸気エンジンが回す軸は、ゲームでは powered_shaft に変わる（ST-RUN-STEAM-SHAFT）
    // ベルトの応力は、1本につき先頭の1ブロックだけにかかる（ST-IMPACT-BELT。BeltBlockEntity.calculateStressApplied）
    impact: path === 'belt' && state.properties.part !== 'start' ? resolved(0, 'builtin')
      : values.impact(running?.engines.has(posKey(pos)) ? 'powered_shaft' : path),
    fixedStress: null,
    source: makeSource(path, state, be, negativeFacing, values, log, pos, running, issues, shape.axis, wheel),
    minSpeed: path === 'mechanical_mixer' || path === 'display_board' ? mediumSpeed : 0,
    remoteKey: null,
    portId: null,
  }
}

/**
 * ガントリーの台車の後ろに、向きの合うガントリーのシャフトがあるか（ST-LINK-GANTRY-SUPPORT。GantryCarriageBlock.canSurvive）。
 * なければ台車は壊れるので問題に出す。後ろが設計図の外なら、あるとみなす
 */
function gantryCarriageSupported(bp: Blueprint, pos: Vec3, state: BlockState, log: AssumptionLog, issues: CalcIssue[]): boolean {
  const facing = state.properties.facing
  /* v8 ignore if -- 台車の形（kineticShape）は facing のあるときだけ作る */
  if (!facing || !isDirection(facing)) return true
  const behind = addVec3(pos, directionVector(oppositeDirection(facing)))
  if (!bp.locate(behind)) {
    log.add('ガントリーの台車の後ろが設計図の外にあるので、シャフトがあるとみなした', pos)
    return true
  }
  const shaft = bp.get(behind)
  const shaftFacing = shaft?.properties.facing
  if (shaft?.id.toString() === 'create:gantry_shaft' && shaftFacing && isDirection(shaftFacing) && directionAxis(shaftFacing) !== directionAxis(facing)) {
    return true
  }
  issues.push({ pos, message: 'ガントリーの台車の後ろにガントリーのシャフトがありません。台車は壊れて落ちます' })
  return false
}

/** アドオンの表のブロックからノードを作る（#276・#362） */
function addonNode(
  pos: Vec3,
  state: BlockState,
  be: RawNbt | null,
  table: CreateAddonKineticTable,
  mode: CalcMode,
  log: AssumptionLog,
  mediumSpeed: number,
  values: CreateValueResolver,
): KineticNode | null {
  const block = table.block(state, be, mode, pos)
  if (!block) return null
  for (const note of block.notes) log.add(note, pos)
  const cog = block.cog ?? 'none'
  const shape: KineticShape = {
    axis: block.axis,
    shaftFaces: block.shaftFaces,
    cog,
    faceFactors: block.faceFactors ?? null,
    chain: block.chain ?? null,
    ...(block.cutFace ? { cutFace: block.cutFace } : {}),
  }
  return {
    pos,
    id: state.id.toString(),
    axis: block.axis,
    shaftFaces: block.shaftFaces,
    cog,
    shape,
    impact: block.stressLike === undefined ? block.impact : values.impact(block.stressLike),
    fixedStress: null,
    source: block.source && block.stressLike !== undefined ? { ...block.source, capacity: values.capacity(block.stressLike) } : block.source,
    minSpeed: block.minSpeed === 'medium' ? mediumSpeed : (block.minSpeed ?? 0),
    remoteKey: block.remoteKey === undefined ? null : `${state.id.namespace}|${block.remoteKey}`,
    portId: null,
  }
}

/** 動力源の生む回転数と容量（docs/create-stress.md「動力源の回転数」）。動力源でなければ null */
function makeSource(
  path: string,
  state: BlockState,
  be: RawNbt | null,
  negativeFacing: boolean,
  values: CreateValueResolver,
  log: AssumptionLog,
  pos: Vec3,
  running: RunningContext | null,
  issues: CalcIssue[],
  axis: Axis,
  wheel: WheelContext,
): KineticSource | null {
  // 動かしたとき（#243）。生データで回っている風車と、エンジンの向いていない軸は保存された状態と同じ
  if (running && path === 'windmill_bearing') {
    const speed = runningWindmillSpeed(running.bp, pos, state, be, running.windmill, running.glue, log, issues)
    if (speed !== null) return { speed: resolved(speed === 0 ? 0 : speed, 'assumed'), capacity: values.capacity(path) }
  }
  if (running && (path === 'powered_shaft' || path === 'shaft')) {
    const engine = running.engines.get(posKey(pos))
    if (engine) return { ...steamSource(engine.efficiency, engine.direction, 'create:steam_engine', 'assumed', values), flippable: true }
  }
  if (path === 'creative_motor') {
    const scroll = nbtNumber(be, 'ScrollValue')
    const base = scroll === null ? resolved(DEFAULT_SCROLL_SPEED, 'builtin') : resolved(scroll, 'blueprint')
    const speed = negativeFacing ? -base.value : base.value
    return { speed: resolved(speed === 0 ? 0 : speed, base.source), capacity: values.capacity(path) }
  }
  if (path === 'water_wheel' || path === 'large_water_wheel') {
    const large = path === 'large_water_wheel'
    if (large) {
      const space = largeWheelSpace(wheel.bp, pos, axis)
      if (space.blocked) {
        issues.push({ pos, message: '大きな水車の周りがふさがっています。軸に垂直な 3×3 のマスを空けてください（水車は壊れます）' })
        return { speed: resolved(0, 'blueprint'), capacity: resolved(0, 'blueprint') }
      }
      if (space.outside) log.add('大きな水車の周りの 3×3 が設計図の外にかかるので、外は空いているとみなした', pos)
    }
    const flow = waterWheelScore(be, pos, axis, large, wheel, log, issues)
    const speed = (Math.max(-1, Math.min(1, flow.value)) * WATER_WHEEL_SPEED) / (large ? 2 : 1)
    return { speed: resolved(speed === 0 ? 0 : speed, flow.source), capacity: values.capacity(path) }
  }
  if (path === 'windmill_bearing') {
    const running = nbtBoolean(be, 'Running')
    const last = nbtNumber(be, 'LastGenerated')
    const speed =
      running !== null && last !== null
        ? resolved(running ? last : 0, 'blueprint')
        : log.resolve([], resolved(0, 'assumed', '風車が回っているかが分からないので、止まっているとみなした'), pos)
    return { speed, capacity: values.capacity(path) }
  }
  if (isCrank(path)) {
    log.add('ハンドルは回しているとみなした', pos)
    const backwards = nbtBoolean(be, 'Backwards')
    const sign = (backwards ? -1 : 1) * (negativeFacing ? -1 : 1)
    return {
      speed: resolved(sign * HAND_CRANK_SPEED, 'assumed'),
      // 色付きのバルブハンドルは copper_valve_handle の値を使う
      capacity: values.capacity(path === 'hand_crank' ? path : 'copper_valve_handle'),
    }
  }
  if (path === 'powered_shaft') {
    const engine = poweredShaftEngine(wheel.bp, pos, state.properties.axis)
    if (engine === 'invalid') {
      issues.push({ pos, message: '蒸気エンジンにつながっていないので、この軸は回りません（ふつうの軸に戻ります）' })
      return { speed: resolved(0, 'blueprint'), capacity: resolved(0, 'blueprint') }
    }
    if (engine === 'unknown') log.add('蒸気エンジンの軸の周りが設計図の外にかかるので、エンジンがあるとみなした', pos)
    const efficiency = nbtNumber(be, 'EnginePower')
    const direction = nbtNumber(be, 'Direction')
    if (efficiency === null || direction === null) {
      log.add('蒸気エンジンの状態（EnginePower・Direction）がないので、止まっているとみなした', pos)
      return { speed: resolved(0, 'assumed'), capacity: resolved(0, 'assumed') }
    }
    return steamSource(efficiency, direction, nbtString(be, 'EngineType') ?? 'create:steam_engine', 'blueprint', values)
  }
  return null
}

/** 蒸気エンジンの回す軸の回転数と容量（ST-SOURCE-STEAM-ENGINE） */
function steamSource(
  efficiency: number,
  direction: number,
  engineType: string,
  source: Provenance,
  values: CreateValueResolver,
): KineticSource {
  if (efficiency <= 0 || direction === 0) return { speed: resolved(0, source), capacity: resolved(0, source) }
  const k = efficiency >= 1 ? 4 : 1 + Math.min(2, Math.floor(efficiency * 4))
  const engineName = engineType.startsWith('create:') ? engineType.slice('create:'.length) : engineType
  const base = values.capacity(engineName)
  return {
    speed: resolved(Math.sign(direction) * STEAM_ENGINE_BASE_SPEED * k, source),
    capacity: resolved((efficiency * base.value) / k, weakerSource(source, base.source)),
  }
}

/** 仮の入出力のノード。付けたブロック（node）と同じ所で、同じ軸・同じ向きに回る（#195） */
function makePortNode(port: VirtualPort, node: KineticNode, log: AssumptionLog): KineticNode | null {
  const axis = node.axis
  const shape: KineticShape = { axis, shaftFaces: [], cog: 'none', faceFactors: null, chain: null }
  const base = {
    pos: [port.pos[0], port.pos[1], port.pos[2]] as Vec3,
    id: `virtual:${port.kind}`,
    axis,
    shaftFaces: shape.shaftFaces,
    cog: 'none' as const,
    shape,
    minSpeed: 0,
    remoteKey: null,
    portId: port.id,
  }
  if (port.kind === 'rotation-source') {
    log.add('仮の動力源は、付けたブロックと同じ向きに回るとみなした', port.pos)
    const rpm = port.params.rpm ?? 0
    const capacity = port.params.capacity ?? 0
    return {
      ...base,
      impact: resolved(0, 'virtual'),
      fixedStress: null,
      source: {
        speed: resolved(rpm, 'virtual'),
        capacity: resolved(rpm === 0 ? 0 : capacity / Math.abs(rpm), 'virtual'),
      },
    }
  }
  if (port.kind === 'rotation-load') {
    const stress = port.params.stress
    const impact = port.params.impact
    return {
      ...base,
      impact: resolved(stress === undefined ? (impact ?? 0) : 0, 'virtual'),
      fixedStress: stress === undefined ? null : resolved(stress, 'virtual'),
      source: null,
    }
  }
  // 物の入口（#127）は、呼ぶ前に除いている
  log.add(`仮の入出力の種類 ${port.kind} は Create の応力では使えないので、計算に入れていない`, port.pos)
  return null
}

/** 仮の入出力「物の入口」の種類（#127） */
export const ITEM_INPUT_PORT_KIND = 'item-input'

