// AE2 の計算の本体（docs/ae2.md「計算の手順」）：節をネットワークに分け、P2P と量子リングをつなぎ、チャンネルと電力を決める。

import type { Blueprint } from '../../domain/blueprint'
import type { Vec3 } from '../../domain/vec3'
import type { AssumptionLog } from '../assumptionLog'
import { nbtNumber } from '../nbtValues'
import { savedItems } from './ae2Blocks'
import { assignChannels, type AeGrid, type ChannelResult, type Order } from './ae2Channels'
import { buildGraph, type AeGraph, type AeLink, type AeNode } from './ae2Graph'
import { chambersKeepUp, coversDrain, gridDrain, hasPower, idleDrain, powerSupply, type PowerSupply } from './ae2Power'
import type { Ae2Values } from './ae2Values'

/** 装置1つの動き。maybe は、置いた順によって止まることがある */
export type NodeState = 'ok' | 'noPower' | 'noChannel' | 'maybe'

/** 電力を分け合うネットワークの組 */
export interface PowerGroup {
  readonly supply: PowerSupply
  /** 動くだけの電力があるか */
  powered: boolean
  /** 使う電力の合計（AE/t） */
  drain: number
  /** 作る量が足りるときに、動き続けるか。ためられる量が少ないと、止まることをくり返すか、動き出さない（AE-PW-CHAMBER-BUFFER） */
  runs: 'always' | 'sometimes' | 'never'
}

export interface NetworkReport extends AeGrid {
  readonly channels: ChannelResult
  readonly power: PowerGroup
  /** このネットワークだけが使う電力（AE/t） */
  readonly drain: number
  readonly states: ReadonlyMap<number, NodeState>
}

export interface Ae2Evaluation {
  readonly graph: AeGraph
  readonly networks: readonly NetworkReport[]
  /** 節の番号 → 待機の消費（AE/t） */
  readonly idle: ReadonlyMap<number, number>
  /** 相手が設計図の中にない量子リンク */
  readonly lonelyLinks: readonly AeNode[]
}

/** P2P のつながりが決まるまで計算をくり返す回数の上限 */
const ROUNDS = 12
/** 並べ替えて試す回数 */
const SHUFFLES = 6

export function evaluateAe2(bp: Blueprint, values: Ae2Values, log: AssumptionLog): Ae2Evaluation {
  const graph = buildGraph(bp, log)
  const { pairs, lonely } = quantumPairs(graph)
  const mode = values.channelMode.value

  let extra: AeLink[] = []
  let layout = split(graph, extra, values)
  for (let round = 0; ; round++) {
    const next = bridges(layout)
    if (sameLinks(next, extra)) break
    if (round === ROUNDS) {
      log.add('ME の P2P のつながりが決まらないので、途中の状態で計算した')
      break
    }
    extra = next
    layout = split(graph, extra, values)
  }

  /** いまの割り当てでつながる、P2P と量子リングの線（AE-P2P-LINK・AE-QN-PAIR） */
  function bridges(now: Layout): AeLink[] {
    // 15 の量子リングは、電力がなくてもつながる
    const links = pairs.filter(({ a, b }) => graph.version === '15' || (now.powerOf(a).powered && now.powerOf(b).powered))
    for (const grid of now.grids) {
      if (!now.powerOf(grid.nodes[0]!).powered) continue
      const channels = assignChannels(grid, mode, graph.tunnels, natural, graph.version)
      const own = new Set(grid.nodes.map((n) => n.index))
      const online = graph.tunnels.filter((t) => t.frequency !== 0 && own.has(t.inner.index) && channels.used.get(t.inner.index)! > 0)
      for (const out of online) {
        if (!out.output) continue
        const input = online.find((t) => !t.output && t.frequency === out.frequency)
        if (input) links.push({ a: input.outer, b: out.outer })
      }
    }
    return links
  }

  const idle = new Map<number, number>()
  const drained = layout.grids.map((grid) => {
    const channels = assignChannels(grid, mode, graph.tunnels, natural, graph.version)
    const power = layout.powerOf(grid.nodes[0]!)
    const chunks = graph.version === '11' ? null : new Set(grid.nodes.map((n) => `${Math.floor(n.pos[0] / 16)},${Math.floor(n.pos[2] / 16)}`)).size
    for (const n of grid.nodes) idle.set(n.index, idleDrain(n, values, log, chunks))
    const drain = gridDrain(grid.nodes.reduce((sum, n) => sum + idle.get(n.index)!, 0), channels.steps, values)
    power.drain += drain
    return { ...grid, channels, power, drain }
  })
  // 振動チャンバーとクリスタル共振発電機だけで足りないネットワークは、動かない（AE-PW-CHAMBER）
  for (const { power } of drained) {
    if (!coversDrain(power.supply, power.drain)) power.powered = false
    else if (graph.version === '15' && power.powered && !power.supply.creative && power.supply.inlets === 0 && power.supply.stored === 0) {
      power.runs = chambersKeepUp(power.supply, power.drain, values.chamberMin.value)
      if (power.runs !== 'always') power.powered = false
    }
  }
  const networks = drained.map((n): NetworkReport => ({ ...n, states: nodeStates(n, n.channels, n.power.powered) }))
  return { graph, networks, idle, lonelyLinks: lonely }

  function nodeStates(grid: AeGrid, channels: ChannelResult, powered: boolean): Map<number, NodeState> {
    const users = grid.nodes.filter((n) => n.device.needsChannel)
    const served = new Map(users.map((n) => [n.index, 0]))
    // 足りないときに誰が止まるかは、ゲームでは置いた順で変わる（AE-CH-ORDER）。並びを変えて何通りか試す
    const orders = channels.kind === 'adhoc' || channels.problem ? [natural] : [natural, reversed, ...Array.from({ length: SHUFFLES }, (_, k) => shuffled(k + 1))]
    for (const order of orders) {
      const { used } = order === natural ? channels : assignChannels(grid, mode, graph.tunnels, order, graph.version)
      for (const n of users) if (used.get(n.index)! > 0) served.set(n.index, served.get(n.index)! + 1)
    }
    return new Map(
      grid.nodes.map((n): [number, NodeState] => {
        const times = served.get(n.index)
        if (times === 0) return [n.index, 'noChannel']
        if (!powered) return [n.index, 'noPower']
        return [n.index, times === undefined || times === orders.length ? 'ok' : 'maybe']
      }),
    )
  }
}

const natural: Order = (i) => i
const reversed: Order = (i) => -i
/** 種 seed で決まる並べ替え。同じ設計図なら、いつも同じ結果になる */
function shuffled(seed: number): Order {
  return (i) => {
    const x = Math.sin((i + 1) * 12.9898 + seed * 78.233) * 43758.5453
    return x - Math.floor(x)
  }
}

interface Layout {
  readonly grids: readonly AeGrid[]
  powerOf(node: AeNode): PowerGroup
}

/** 線でつながった節をネットワークに分け、quartz_fiber で電力を分け合う組も作る（AE-NET-FIBER） */
function split(graph: AeGraph, extra: readonly AeLink[], values: Ae2Values): Layout {
  const links = [...graph.links, ...extra]
  const net = groups(graph.nodes.length, links)
  const power = groups(graph.nodes.length, [...links, ...graph.powerLinks])
  const byNet = new Map<number, { nodes: AeNode[]; links: AeLink[] }>()
  const byPower = new Map<number, AeNode[]>()
  for (const n of graph.nodes) {
    const root = net(n.index)
    if (!byNet.has(root)) byNet.set(root, { nodes: [], links: [] })
    byNet.get(root)!.nodes.push(n)
    const source = power(n.index)
    if (!byPower.has(source)) byPower.set(source, [])
    byPower.get(source)!.push(n)
  }
  for (const l of links) byNet.get(net(l.a.index))!.links.push(l)
  const powers = new Map(
    [...byPower].map(([root, nodes]): [number, PowerGroup] => {
      const supply = powerSupply(nodes, graph.version, values)
      return [root, { supply, powered: hasPower(supply), drain: 0, runs: 'always' }]
    }),
  )
  return { grids: [...byNet.values()], powerOf: (n) => powers.get(power(n.index))! }
}

/** 線でつながった番号の組。返す関数は、組を代表する番号を返す */
function groups(count: number, links: readonly AeLink[]): (i: number) => number {
  const parent = Array.from({ length: count }, (_, i) => i)
  const find = (i: number): number => {
    let at = i
    while (parent[at] !== at) at = parent[at] = parent[parent[at]!]!
    return at
  }
  for (const { a, b } of links) parent[find(b.index)] = find(a.index)
  return find
}

function sameLinks(a: readonly AeLink[], b: readonly AeLink[]): boolean {
  const names = (l: readonly AeLink[]): string => l.map((x) => `${x.a.index}-${x.b.index}`).sort().join()
  return names(a) === names(b)
}

/** 同じ量子もつれの特異点（tag の freq が同じ）を入れた、2つの量子リング */
function quantumPairs(graph: AeGraph): { pairs: AeLink[]; lonely: AeNode[] } {
  const byFrequency = new Map<number, AeNode[]>()
  for (const n of graph.nodes) {
    if (n.id !== 'quantum_link' || !n.shape) continue
    const frequency = savedItems(n.data).map((i) => nbtNumber(i.tag, 'freq')).find((f) => f !== null) ?? 0
    if (frequency === 0) continue
    byFrequency.set(frequency, [...(byFrequency.get(frequency) ?? []), n])
  }
  const all = [...byFrequency.values()]
  return {
    pairs: all.flatMap(([a, b]) => (a && b ? [{ a, b }] : [])),
    lonely: all.flatMap((l) => (l.length === 1 ? l : [])),
  }
}

/** 節の位置の一覧（重なりを除く） */
export function positionsOf(nodes: readonly AeNode[]): Vec3[] {
  return [...new Map(nodes.map((n) => [n.pos.join(','), n.pos])).values()]
}
