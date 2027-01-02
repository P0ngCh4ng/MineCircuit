// AE2 のチャンネルの割り当て（docs/ae2.md「チャンネル」）。1つのネットワークの節と線だけを見る。

import { capacity, type ChannelMode } from './ae2Values'
import type { AeLink, AeNode, MeTunnel } from './ae2Graph'
import type { Vec3 } from '../../domain/vec3'
import type { Ae2Version } from './ae2Version'

/** 1つのネットワーク */
export interface AeGrid {
  readonly nodes: readonly AeNode[]
  readonly links: readonly AeLink[]
}

/** コントローラーの置き方の誤り */
export type ControllerProblem = 'split' | 'large' | 'cross'

/** 割り当ての結果 */
export interface ChannelResult {
  /** controller はコントローラーから配る。adhoc はコントローラーのない小さなネットワーク */
  readonly kind: 'controller' | 'adhoc'
  readonly problem: ControllerProblem | 'tooMany' | 'nested' | null
  /** 節の番号 → 通っているチャンネルの数 */
  readonly used: ReadonlyMap<number, number>
  /** 使っているチャンネルの数（組み立てたものは1） */
  readonly total: number
  /** 電力の計算に使う、チャンネルが通ったブロックと線の数 */
  readonly steps: number
}

/** コントローラー全体の1辺の上限（AE-CT-SIZE） */
export const CONTROLLER_MAX_SIDE = 7

const key = (pos: Vec3): string => pos.join(',')

/** コントローラーの置き方を調べる（AE-CT-*） */
export function controllerProblem(cells: readonly Vec3[]): ControllerProblem | null {
  const all = new Set(cells.map(key))
  const has = (p: Vec3, axis: number, step: number): boolean => all.has(key(p.map((v, a) => (a === axis ? v + step : v)) as unknown as Vec3))
  const reached = new Set([key(cells[0]!)])
  const open = [cells[0]!]
  for (const p of open) {
    for (const axis of [0, 1, 2]) {
      for (const step of [-1, 1]) {
        const next = p.map((v, a) => (a === axis ? v + step : v)) as unknown as Vec3
        if (!all.has(key(next)) || reached.has(key(next))) continue
        reached.add(key(next))
        open.push(next)
      }
    }
  }
  if (reached.size !== cells.length) return 'split'
  const side = (a: number): number => Math.max(...cells.map((p) => p[a]!)) - Math.min(...cells.map((p) => p[a]!)) + 1
  if (Math.max(side(0), side(1), side(2)) > CONTROLLER_MAX_SIDE) return 'large'
  const crossed = cells.some((p) => [0, 1, 2].filter((axis) => has(p, axis, -1) && has(p, axis, 1)).length > 1)
  return crossed ? 'cross' : null
}

/** 並べる順。同じ条件の線や装置のどれを先に見るかを決める（ゲームでは置いた順で変わる） */
export type Order = (index: number) => number

export function assignChannels(grid: AeGrid, mode: ChannelMode, tunnels: readonly MeTunnel[], order: Order, version: Ae2Version): ChannelResult {
  const controllers = grid.nodes.filter((n) => n.id === 'controller')
  return controllers.length === 0 ? shareWithoutController(grid, mode, tunnels, version) : spread(grid, controllers, mode, tunnels, order, version)
}

/** チャンネルが要るもの1つ分ずつの組。組み立てたものは1つにまとめる */
export function channelUsers(nodes: readonly AeNode[]): AeNode[][] {
  const groups = new Map<unknown, AeNode[]>()
  for (const n of nodes) {
    if (!n.device.needsChannel) continue
    const owner = n.shape ?? n
    const group = groups.get(owner)
    if (group) group.push(n)
    else groups.set(owner, [n])
  }
  return [...groups.values()]
}

/** コントローラーなし：要る数が上限までなら全部動き、超えたら1つも動かない（AE-AH-*） */
function shareWithoutController(grid: AeGrid, mode: ChannelMode, tunnels: readonly MeTunnel[], version: Ae2Version): ChannelResult {
  const wanted = channelUsers(grid.nodes).length
  const own = new Set(grid.nodes.map((n) => n.index))
  const nested = tunnels.some((t) => own.has(t.inner.index)) && tunnels.some((t) => own.has(t.outer.index))
  const problem = nested ? 'nested' : wanted > capacity(mode, 'normal') ? 'tooMany' : null
  const total = problem ? 0 : wanted
  return { kind: 'adhoc', problem, used: new Map(grid.nodes.map((n) => [n.index, version === '15' && n.id === 'quartz_fiber' ? 0 : total])), total, steps: grid.nodes.length * total }
}

/** 節に着いた道 */
interface Step {
  readonly node: AeNode
  /** 1つ手前。コントローラーのすぐ隣なら null */
  readonly from: Step | null
  /** 手前とこの節の間の線を通っている数 */
  lineUsed: number
}

/** コントローラーから近い順に進み、着いた装置に、通ってきた道の空きがあればチャンネルを渡す（AE-CH-*） */
function spread(grid: AeGrid, controllers: readonly AeNode[], mode: ChannelMode, tunnels: readonly MeTunnel[], order: Order, version: Ae2Version): ChannelResult {
  const used = new Map(grid.nodes.map((n) => [n.index, 0]))
  const problem = controllerProblem(controllers.map((n) => n.pos))
  if (problem) return { kind: 'controller', problem, used, total: 0, steps: 0 }

  const near = neighbors(grid, order, version)
  const noTunnelInside = new Set(tunnels.map((t) => t.outer.index))
  const tunnelInner = new Set(tunnels.map((t) => t.inner.index))
  const reached = new Set(controllers.map((n) => n.index))
  /** 15 は、dense・ケーブル・装置の3つの列を順に空にする（AE-CH-DENSE-FIRST）。11 は1つの列 */
  const queues: [Step[], Step[], Step[]] = [[], [], []]
  /** まとめて1つのチャンネルをもらい終わった、組み立てたもの */
  const served = new Map<unknown, AeNode>()
  let total = 0
  let steps = 0

  const roomOnWay = (last: Step): boolean => {
    for (let s: Step | null = last; s; s = s.from) {
      const limit = capacity(mode, s.node.device.carry)
      if (used.get(s.node.index)! >= limit || s.lineUsed >= capacity(mode, 'dense')) return false
      if (tunnelInner.has(last.node.index) && noTunnelInside.has(s.node.index)) return false
    }
    return true
  }
  const arrive = (node: AeNode, from: Step | null, now: number): void => {
    reached.add(node.index)
    const step: Step = { node, from, lineUsed: 0 }
    queues[version === '11' ? 0 : Math.max(now, queueOf(node))]!.push(step)
    if (!node.device.needsChannel) return
    if (node.shape && served.has(node.shape)) {
      // 15 は、組み立てたものの残りの節の数を、割り当てが全部終わってから足す
      if (version === '11') used.set(node.index, used.get(node.index)! + 1)
      return
    }
    if (!roomOnWay(step)) return
    total++
    for (let s: Step | null = step; s; s = s.from) {
      used.set(s.node.index, used.get(s.node.index)! + 1)
      s.lineUsed++
      steps += 2
    }
    if (node.shape) served.set(node.shape, node)
  }

  // コントローラーのすぐ隣は、線を全部並べてから順に着く。どのコントローラーから先に見るかは、置いた順で変わる
  for (const c of [...controllers].sort((a, b) => order(a.index) - order(b.index))) {
    for (const n of near.get(c.index)!) if (!reached.has(n.index)) arrive(n, null, 0)
  }
  queues.forEach((queue, now) => {
    for (const step of queue) {
      for (const n of near.get(step.node.index)!) if (!reached.has(n.index)) arrive(n, step, now)
    }
  })
  if (version === '15') {
    for (const n of grid.nodes) if (n.shape && n.device.needsChannel && served.has(n.shape) && served.get(n.shape) !== n) used.set(n.index, used.get(n.index)! + 1)
  }
  return { kind: 'controller', problem: null, used, total, steps }
}

/** 15 の列の番号。dense が運べる節・ケーブルとトグルバス・そのほか（反転トグルバスは「そのほか」） */
function queueOf(n: AeNode): number {
  if (n.device.carry === 'dense') return 0
  return n.place === 'cable' || n.id === 'toggle_bus' ? 1 : 2
}

/** 節ごとの隣。11 はケーブルが先（AE-CH-CABLE-FIRST）、あとは order の順 */
function neighbors(grid: AeGrid, order: Order, version: Ae2Version): Map<number, AeNode[]> {
  const near = new Map<number, AeNode[]>(grid.nodes.map((n) => [n.index, []]))
  for (const { a, b } of grid.links) {
    near.get(a.index)!.push(b)
    near.get(b.index)!.push(a)
  }
  const rank = (n: AeNode): number => (version === '11' && n.place !== 'cable' ? 1 : 0)
  for (const list of near.values()) list.sort((a, b) => rank(a) - rank(b) || order(a.index) - order(b.index))
  return near
}
