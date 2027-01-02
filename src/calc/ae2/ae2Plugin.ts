// AE2 のネットワークの計算プラグイン（docs/ae2.md）。チャンネルが足りずに止まる装置と、使う電力を出す。

import { transformDirection, type BlockTransform } from '../../domain/blockTransform'
import type { BlockState } from '../../domain/blockState'
import type { Blueprint } from '../../domain/blueprint'
import { DIRECTIONS, isDirection, type Direction } from '../../domain/direction'
import type { NbtTag, RawNbt } from '../../domain/nbt'
import type { Vec3 } from '../../domain/vec3'
import type { BlockEntityTransform } from '../../edit/regionTransform'
import { AssumptionLog } from '../assumptionLog'
import type { CalcContext, CalcIssue, CalcPlugin, CalcProbe, CalcResult, CalcSummaryItem } from '../calcPlugin'
import { resolved, type Provenance, type Resolved } from '../provenance'
import { AE2_NAMESPACE, CABLE_BUS } from './ae2Blocks'
import { channelUsers, CONTROLLER_MAX_SIDE } from './ae2Channels'
import { forEachAeBlock, type AeNode } from './ae2Graph'
import { generated } from './ae2Power'
import { evaluateAe2, positionsOf, type Ae2Evaluation, type NetworkReport, type NodeState, type PowerGroup } from './ae2Network'
import { capacity, loadAe2Values, type Ae2Values } from './ae2Values'
import { transformAe2State } from './ae2Turn'
import { ae2VersionOf, type Ae2Version } from './ae2Version'

export const AE2_PLUGIN_ID = 'ae2-network'

export function ae2Plugin(): CalcPlugin {
  return {
    id: AE2_PLUGIN_ID,
    label: 'AE2 のネットワーク',
    portKinds: [],
    supports: (bp) => bp.namespaces.has(AE2_NAMESPACE) && hasNetworkBlock(bp),
    run: runAe2,
    transformBlockEntity: transformAe2BlockEntity,
    transformState: transformAe2State,
  }
}

function hasNetworkBlock(bp: Blueprint): boolean {
  let found = false
  forEachAeBlock(bp, () => (found = true))
  return found
}

export async function runAe2(bp: Blueprint, ctx: CalcContext): Promise<CalcResult> {
  const log = new AssumptionLog()
  const values = await loadAe2Values(ctx.pack, ae2VersionOf(bp))
  for (const note of values.notes) log.add(note)
  const evaluation = evaluateAe2(bp, values, log)
  for (const n of evaluation.lonelyLinks) log.add('同じ特異点を入れた量子リンクが設計図の中にないので、どこにもつながっていないとみなした', n.pos)
  if (evaluation.networks.some((n) => n.power.supply.inlets > 0)) log.add('エネルギーアクセプターとコントローラーには、外から足りるだけの電気が来るとみなした')
  const networks = evaluation.networks.filter(isListed)
  return {
    summary: summarize(networks, values),
    issues: [...shapeIssues(evaluation), ...networks.flatMap((n) => [...networkIssues(n, values), ...(evaluation.graph.version === '11' ? anchorIssues(n) : [])]), ...powerIssues(networks), ...cannonIssues(evaluation)],
    assumptions: log.list(),
    probes: probes(evaluation, networks, values),
  }
}

/** 一覧に出すネットワーク。ケーブルだけ・部品の外側だけ・形ができていない CPU と量子リングだけのものは出さない */
function isListed(n: NetworkReport): boolean {
  const broken = (node: AeNode): boolean => node.device.shape !== undefined && node.device.shape !== 'pylon' && !node.shape
  return n.nodes.some((node) => node.place !== 'cable' && !node.outer && !broken(node))
}

const number = (v: number): string => v.toLocaleString('ja-JP', { maximumFractionDigits: 2 })
const ae = (v: number): string => `${number(v)} AE/t`

function valueSource(values: Ae2Values): Provenance {
  return values.channelMode.source
}

function summarize(networks: readonly NetworkReport[], values: Ae2Values): CalcSummaryItem[] {
  if (networks.length === 0) return []
  const source = valueSource(values)
  const stopped = networks.reduce((n, net) => n + channelUsers(net.nodes).filter((g) => g.every((x) => net.states.get(x.index) === 'noChannel')).length, 0)
  const drain = networks.reduce((n, net) => n + net.drain, 0)
  return [
    { label: '消費（待機）', value: powerText(drain, values) },
    { label: 'チャンネルのない装置', value: resolved(`${stopped} 個`, source) },
    ...networks.map((net, i): CalcSummaryItem => ({
      label: `AE2 ${i + 1}`,
      value: resolved(`${channelText(net, values)} / ${ae(net.drain)}${net.power.powered ? '' : '（電力なし）'}`, source),
      pos: anchor(net),
      network: true,
    })),
  ]
}

/** AE と、外の電気（E か FE）での量 */
function powerText(drain: number, values: Ae2Values): Resolved<string> {
  return resolved(`${ae(drain)}（${number(drain / values.aePerE.value)} ${values.unit}/t）`, values.aePerE.source, '動作中の追加の消費は含まない')
}

function channelText(net: NetworkReport, values: Ae2Values): string {
  const wanted = channelUsers(net.nodes).length
  const limit = net.channels.kind === 'adhoc' ? capacity(values.channelMode.value, 'normal') : Infinity
  return `チャンネル ${net.channels.total} / 必要 ${wanted}${limit === Infinity ? '' : `（上限 ${limit}）`}`
}

/** ネットワークの代表の位置。コントローラーがあればそこ */
function anchor(net: NetworkReport): Vec3 {
  return (net.nodes.find((n) => n.id === 'controller') ?? net.nodes.find((n) => n.place !== 'cable')!).pos
}

function issueAt(nodes: readonly AeNode[], message: string, severity?: CalcIssue['severity']): CalcIssue {
  const positions = positionsOf(nodes)
  return { pos: positions[0]!, message, ...(severity ? { severity } : {}), ...(positions.length > 1 ? { positions } : {}) }
}

/** スキーマティキャノンは、AE2 のブロックの生データを置かない（AE-CANNON） */
const cannonMessage = (lost: string): string =>
  `Create のスキーマティキャノンでは、AE2 のケーブルと部品は置かれません。ほかの AE2 のブロックは、${lost}が消えます。ストラクチャーブロックなどで置いてください。`
/** 15 は向きをブロック状態で持つので、消えるのは中身だけ */
export const CANNON_MESSAGE: Readonly<Record<Ae2Version, string>> = { '11': cannonMessage('向きと中身'), '15': cannonMessage('中身') }

function cannonIssues({ graph }: Ae2Evaluation): CalcIssue[] {
  const bus = graph.nodes.find((n) => n.place !== null)
  return bus ? [{ pos: bus.pos, message: CANNON_MESSAGE[graph.version], severity: 'info' }] : []
}

function shapeIssues({ graph }: Ae2Evaluation): CalcIssue[] {
  return graph.shapes.flatMap((s) => (s.problem === null ? [] : [{ pos: s.cells[0]!, message: s.problem, ...(s.cells.length > 1 ? { positions: s.cells } : {}) }]))
}

const CONTROLLER_MESSAGES = {
  split: '1つのネットワークに、離れたコントローラーがあります。このネットワークの装置はすべて止まります。コントローラーを1か所にまとめるか、ネットワークを分けてください。',
  large: `コントローラーが、${CONTROLLER_MAX_SIDE}×${CONTROLLER_MAX_SIDE}×${CONTROLLER_MAX_SIDE} の大きさを超えています。このネットワークの装置はすべて止まります。小さくしてください。`,
  cross: 'コントローラーが、縦・横・奥行きの2つ以上の向きで両隣にコントローラーを持っています。このネットワークの装置はすべて止まります。真ん中のコントローラーを外してください。',
} as const

/** Fabric 1.18.2 版は、チャンクを読み込む処理を持たない（AE-ANCHOR） */
function anchorIssues(net: NetworkReport): CalcIssue[] {
  const anchors = net.nodes.filter((n) => n.id === 'spatial_anchor')
  return anchors.length === 0 ? [] : [issueAt(anchors, 'Fabric 1.18.2 版の AE2（11.7.6）では、空間アンカーを置いてもチャンクは読み込まれません。電力だけを使います。', 'info')]
}

function networkIssues(net: NetworkReport, values: Ae2Values): CalcIssue[] {
  const { problem } = net.channels
  const users = channelUsers(net.nodes)
  const controllers = net.nodes.filter((n) => n.id === 'controller')
  switch (problem) {
    case 'split':
    case 'large':
    case 'cross':
      return [issueAt(controllers, CONTROLLER_MESSAGES[problem])]
    case 'tooMany':
      return [
        issueAt(
          users.flat(),
          `コントローラーのないネットワークで使えるチャンネルは ${capacity(values.channelMode.value, 'normal')} までです。${users.length} 必要なので、装置はすべて止まります。コントローラーを置くか、装置を減らしてください。`,
        ),
      ]
    case 'nested':
      return [issueAt(users.flat(), 'コントローラーのないネットワークに、ME の P2P トンネルの内側と外側の両方がつながっています。装置はすべて止まります。どちらかを別のネットワークにしてください。')]
    case null:
      break
  }
  const inState = (s: NodeState): AeNode[][] => users.filter((g) => g.every((n) => net.states.get(n.index) === s))
  const never = inState('noChannel')
  const maybe = users.filter((g) => g.some((n) => net.states.get(n.index) === 'maybe'))
  const issues: CalcIssue[] = []
  if (never.length > 0) {
    issues.push(issueAt(never.flat(), `チャンネルが足りず、装置 ${never.length} 個が止まります。コントローラーの別の面から線を引くか、dense のケーブルに替えてください。`))
  }
  if (maybe.length > 0) {
    issues.push(issueAt(maybe.flat(), `チャンネルが足りず、装置 ${maybe.length} 個のうちのどれかが止まります。どれが止まるかは、ブロックを置いた順で変わります。コントローラーの別の面から線を引くか、dense のケーブルに替えてください。`))
  }
  return issues
}

function powerIssues(networks: readonly NetworkReport[]): CalcIssue[] {
  const groups = new Map<PowerGroup, AeNode[]>()
  for (const n of networks) groups.set(n.power, [...(groups.get(n.power) ?? []), ...n.nodes])
  return [...groups].flatMap(([power, nodes]): CalcIssue[] => {
    const { supply, drain } = power
    if (supply.creative || supply.inlets > 0) return []
    if (power.runs !== 'always') {
      return [issueAt(nodes, `電力が途切れて、${power.runs === 'never' ? 'このネットワークは動きません' : '止まることをくり返します'}。振動チャンバーは 10 tick 以上の間をあけて電力を入れますが、このネットワークがためられるのは ${number(supply.storage)} AE だけです。エネルギーセルをつないでください。`)]
    }
    if (generated(supply) > 0 && !power.powered) {
      const makers = [supply.chambers > 0 ? '振動チャンバー' : '', supply.resonance > 0 ? 'クリスタル共振発電機（何台あっても1台分）' : ''].filter((x) => x !== '').join('と')
      return [issueAt(nodes, `電力が足りず、このネットワークは動きません。${ae(drain)} 要りますが、${makers}が作るのは最大 ${ae(generated(supply))} です。`)]
    }
    if (!power.powered) {
      const devices = nodes.filter((n) => n.place !== 'cable')
      // 電力を使わず、チャンネルも要らないもの（充電器だけなど）は知らせない
      if (!devices.some((n) => n.device.needsChannel)) return []
      return [issueAt(devices, 'このネットワークには電力が来ません。エネルギーアクセプターなどをつないでください。', 'warning')]
    }
    if (generated(supply) >= drain) return []
    const seconds = supply.stored / (drain - generated(supply)) / 20
    return [issueAt(nodes, `ためた電力が減り続け、約 ${number(Math.floor(seconds))} 秒で止まります。エネルギーアクセプターなどをつないでください。`, 'warning')]
  })
}

const STATE_TEXT: Readonly<Record<NodeState, string>> = {
  ok: '動く',
  noPower: '電力がなく止まる',
  noChannel: 'チャンネルがなく止まる',
  maybe: '置いた順によって止まる',
}
const FACE_NAMES: Readonly<Record<Direction, string>> = { up: '上', down: '下', north: '北', south: '南', east: '東', west: '西' }

function probes(evaluation: Ae2Evaluation, listed: readonly NetworkReport[], values: Ae2Values): CalcProbe[] {
  const at = new Map<string, { pos: Vec3; network: number; values: CalcSummaryItem[]; idle: number }>()
  const source = valueSource(values)
  listed.forEach((net, i) => {
    for (const n of net.nodes) {
      const key = n.pos.join(',')
      let probe = at.get(key)
      if (!probe) at.set(key, (probe = { pos: n.pos, network: i, values: [], idle: 0 }))
      probe.idle += evaluation.idle.get(n.index)!
      if (n.outer) continue
      const state = resolved(STATE_TEXT[net.states.get(n.index)!], source)
      if (n.place === 'cable') {
        probe.network = i
        const limit = capacity(values.channelMode.value, n.device.carry)
        probe.values.push({ label: 'チャンネル', value: resolved(`${net.channels.used.get(n.index)!} / ${limit === Infinity ? '制限なし' : limit}`, source) })
      } else if (n.place !== null) probe.values.push({ label: `部品（${FACE_NAMES[n.place]}）`, value: state })
      else probe.values.push({ label: '状態', value: state })
    }
  })
  return [...at.values()].map(({ pos, network, values: list, idle }) => ({
    pos,
    network,
    values: [...list, { label: '消費（待機）', value: resolved(ae(idle * values.usageMultiplier.value), 'builtin') }],
  }))
}

const FACADE_KEYS = new Map(DIRECTIONS.map((d) => [d, `facade${d[0]!.toUpperCase()}${d.slice(1)}`]))

/**
 * 回転・反転で、生データの中の向きを直す（AE-NBT-TURN）。ケーブルの部品と外装は面の名前で、ほかのブロックは forward・up で保存される
 */
export function transformAe2BlockEntity(state: BlockState, nbt: RawNbt, t: BlockTransform): BlockEntityTransform | null {
  if (state.id.namespace !== AE2_NAMESPACE) return null
  const value = new Map(nbt.value)
  if (state.id.path === CABLE_BUS) {
    for (const nameOf of [(d: Direction): string => d, (d: Direction): string => FACADE_KEYS.get(d)!]) {
      for (const d of DIRECTIONS) value.delete(nameOf(d))
      for (const d of DIRECTIONS) {
        const part = nbt.value.get(nameOf(d))
        if (part) value.set(nameOf(transformDirection(t, d)), part)
      }
    }
  } else {
    for (const key of ['forward', 'up']) {
      const turned = turnName(nbt.value.get(key), t)
      if (turned) value.set(key, turned)
    }
  }
  return { nbt: { type: 'compound', value }, unresolved: false }
}

function turnName(tag: NbtTag | undefined, t: BlockTransform): NbtTag | null {
  const name = tag?.type === 'string' ? tag.value.toLowerCase() : ''
  return isDirection(name) ? { type: 'string', value: transformDirection(t, name).toUpperCase() } : null
}
