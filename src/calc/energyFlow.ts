// 電気が、出どころから使うブロックまで足りて届くかを調べる。
// Crafts & Additions（docs/createaddition-power.md の CA-FLOW）・TechReborn（docs/techreborn.md の TR-FLOW）・Mekanism（docs/mekanism.md の MK-FLOW）が使う。
// 向きと上限のある道の集まりとして数え、道の上限を守って届けられる最大の量を求める。

/** 電気の道。from から to へ、1 tick に cap まで流れる */
export interface EnergyEdge {
  readonly from: number
  readonly to: number
  readonly cap: number
}

/** 道をたどって、starts から電気が届くところ（starts も含む） */
export function reachable(count: number, edges: readonly EnergyEdge[], starts: Iterable<number>): ReadonlySet<number> {
  const next = Array.from({ length: count }, (): number[] => [])
  for (const e of edges) next[e.from]!.push(e.to)
  const seen = new Set(starts)
  for (const i of seen) for (const j of next[i]!) seen.add(j)
  return seen
}

export interface FlowResult {
  /** 番号ごとの、届いた量 */
  readonly met: readonly number[]
  /** 使う量が必ず届くとは言えない番号。届かないものと、届いた分をほかへ回せてしまうもの */
  readonly short: ReadonlySet<number>
}

/**
 * 出どころ supply と使う量 demand（どちらも番号ごと）から、最大の流れを求める。
 * どのブロックが先に受け取るかはゲームの動く順で変わるので、足りないときは、分け合う相手も short に入れる
 */
export function solveFlow(edges: readonly EnergyEdge[], supply: readonly number[], demand: readonly number[]): FlowResult {
  const count = supply.length
  const [source, sink] = [count, count + 1]
  const to: number[] = []
  /** 残りの量。番号 e の逆向きは e ^ 1 */
  const rest: number[] = []
  const out = Array.from({ length: count + 2 }, (): number[] => [])
  // Infinity どうしの引き算を避けるため、使う量の合計より大きい数を上限にする
  const most = demand.reduce((a, b) => a + b, 0) + 1
  const link = (a: number, b: number, cap: number): void => {
    out[a]!.push(to.length)
    to.push(b)
    rest.push(Math.min(cap, most))
    out[b]!.push(to.length)
    to.push(a)
    rest.push(0)
  }
  for (const e of edges) link(e.from, e.to, e.cap)
  supply.forEach((v, i) => v > 0 && link(source, i, v))
  const sinkEdge = demand.map((v, i) => {
    link(i, sink, v)
    return to.length - 2
  })
  for (;;) {
    // 一番短い道から足す
    const via = new Map<number, number>([[source, -1]])
    for (const i of via.keys()) for (const e of out[i]!) if (rest[e]! > 0 && !via.has(to[e]!)) via.set(to[e]!, e)
    if (!via.has(sink)) break
    const path: number[] = []
    for (let i = sink; i !== source; i = to[path.at(-1)! ^ 1]!) path.push(via.get(i)!)
    const amount = Math.min(...path.map((e) => rest[e]!))
    for (const e of path) {
      rest[e]! -= amount
      rest[e ^ 1]! += amount
    }
  }
  const met = demand.map((v, i) => Math.min(v, most) - rest[sinkEdge[i]!]!)
  // 足りないところから、残りのある道を逆にたどる。着いたところの分は、足りないところへ回せる
  const back = new Set(demand.flatMap((v, i) => (met[i]! < v ? [i] : [])))
  for (const i of back) for (const e of out[i]!) if (rest[e ^ 1]! > 0 && to[e]! < count) back.add(to[e]!)
  return { met, short: new Set([...back].filter((i) => demand[i]! > 0)) }
}

/**
 * 受け取る順が悪いと足りなくなる番号（TR-FLOW-ORDER・MK-FLOW-ORDER）。
 * 届く発電機が全部ふさがると、その先の機械は足りなくなる。ふさがるのは、その発電機から受け取れる機械の使う量の合計が、作る量より多いとき。
 * ほかの発電機から受け取れる機械も、どちらから受け取るかを選ばない
 */
export function crowdedAt(count: number, edges: readonly EnergyEdge[], supply: readonly number[], demand: readonly number[]): (i: number) => boolean {
  const back = edges.map(({ from, to, cap }) => ({ from: to, to: from, cap }))
  return (i) => {
    const makers = [...reachable(count, back, [i])].filter((j) => supply[j]! > 0)
    const users = [...reachable(count, edges, makers)]
    return makers.reduce((s, j) => s + supply[j]!, 0) < users.reduce((s, j) => s + demand[j]!, 0)
  }
}

/** 道の向きに関わらず、つながるものに同じ番号を付ける */
export function groups(count: number, edges: readonly EnergyEdge[]): number[] {
  const parent = Array.from({ length: count }, (_, i) => i)
  const root = (i: number): number => {
    while (parent[i] !== i) i = parent[i] = parent[parent[i]!]!
    return i
  }
  for (const e of edges) parent[root(e.from)] = root(e.to)
  return parent.map((_, i) => root(i))
}
