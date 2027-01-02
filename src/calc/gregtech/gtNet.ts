// 電線の電気の通り道（docs/gregtech.md「電線」。GT-CABLE-ROUTE・GT-CABLE-LOSS・GT-CABLE-HEAT）。

import { DIRECTIONS, directionVector, oppositeDirection, type Direction } from '../../domain/direction'
import { addVec3, type Vec3 } from '../../domain/vec3'
import { tierOf, type Cable } from './gtBlocks'

/** 電線の、つながっていない面の温度と、燃える温度・被覆が溶けうる温度 */
export const COLD = 293
export const BURN = 3000
export const MELT = 1500
/** 1500 度以上で、被覆が 1 tick に溶ける確率は 10 分の 1。平均の 10 tick で溶けるとみなす */
const MELT_TICKS = 10

export interface CableNode {
  readonly pos: Vec3
  readonly spec: Cable
  /** つながっている面 */
  readonly sides: ReadonlySet<Direction>
  loss: number
  temperature: number
  heat: number
  /** この tick に流れた電流 */
  amps: number
  /** 被覆が溶けうる温度でいた tick の数 */
  melting: number
  state: 'whole' | 'melted' | 'burnt'
  // 調べた結果
  peakAmps: number
  peakTemperature: number
  /** 調べた間に流れた電流と電気の合計 */
  totalAmps: number
  totalEnergy: number
  /** 上限より高い電圧が来た。そのいちばん高い電圧 */
  overVoltage: number
}

/** 電気を受け渡すブロックの口 */
export interface Port {
  /** その面から受けるか */
  accepts(side: Direction): boolean
  /** 空きがあるか */
  hasSpace(): boolean
  /** voltage の電圧を、多くて amps だけ受ける。受けた電流を返す */
  accept(side: Direction, voltage: number, amps: number): number
}

interface Route {
  readonly cables: readonly CableNode[]
  readonly pos: Vec3
  /** 電線から見た、相手の向き */
  readonly out: Direction
  readonly key: string
  readonly loss: number
}

export const posKey = (p: Vec3): string => p.join(',')
export const neighbor = (pos: Vec3, d: Direction): Vec3 => addVec3(pos, directionVector(d))

/**
 * 電線とパイプのつながりを、ゲームと同じ順にたどる（GT-CABLE-ROUTE・GT-ITEM-ROUTE）。
 * 分かれ道で、分かれた先を 1 歩ずつ順に進める。end は、つながりのない隣に着くたびに呼ぶ
 */
export function walkNet<N extends { readonly pos: Vec3; readonly sides: ReadonlySet<Direction> }>(
  start: N,
  at: (pos: Vec3) => N | undefined,
  enters: (node: N, face: Direction) => boolean,
  end: (path: readonly N[], out: Direction) => void,
): void {
  interface Walker {
    path: readonly N[]
    from: Direction | null
    subs: Walker[] | null
  }
  const walked = new Set<N>([start])
  const walk = (w: Walker): boolean => {
    if (!w.subs) {
      const node = w.path.at(-1)!
      walked.add(node)
      const next: [Direction, N][] = []
      for (const d of DIRECTIONS) {
        if (d === w.from || !node.sides.has(d)) continue
        const other = at(neighbor(node.pos, d))
        if (!other) end(w.path, d)
        else if (enters(other, oppositeDirection(d)) && !walked.has(other)) next.push([d, other])
      }
      if (next.length === 0) return true
      if (next.length === 1) {
        const [d, other] = next[0]!
        w.path = [...w.path, other]
        w.from = oppositeDirection(d)
        return false
      }
      w.subs = next.map(([d, other]) => ({ path: [...w.path, other], from: oppositeDirection(d), subs: null }))
    }
    w.subs = w.subs.filter((s) => !walk(s))
    return w.subs.length === 0
  }
  const root: Walker = { path: [start], from: null, subs: null }
  while (!walk(root));
}

export class CableNet {
  private readonly nodes = new Map<string, CableNode>()
  private routes = new Map<string, readonly Route[]>()
  /** 損失が電圧以上で届かなかった相手 */
  readonly tooFar = new Set<string>()

  constructor(
    cables: readonly CableNode[],
    private readonly portAt: (key: string) => Port | undefined,
  ) {
    for (const c of cables) this.nodes.set(posKey(c.pos), c)
  }

  get cables(): Iterable<CableNode> {
    return this.nodes.values()
  }

  /** pos の side の面につながっている電線 */
  at(pos: Vec3, side: Direction): CableNode | undefined {
    const c = this.nodes.get(posKey(pos))
    return c && c.state !== 'burnt' && c.sides.has(side) ? c : undefined
  }

  /** 電線から行ける相手。近い順（GT-CABLE-ROUTE） */
  routesFrom(start: CableNode): readonly Route[] {
    const key = posKey(start.pos)
    const known = this.routes.get(key)
    if (known) return known
    const found: Route[] = []
    walkNet(
      start,
      (pos) => {
        const c = this.nodes.get(posKey(pos))
        return c?.state === 'burnt' ? undefined : c
      },
      (other, face) => other.sides.has(face),
      (cables, out) => {
        const { pos } = cables.at(-1)!
        const portKey = posKey(neighbor(pos, out))
        if (this.portAt(portKey)) found.push({ cables, pos, out, key: portKey, loss: cables.reduce((n, c) => n + c.loss, 0) })
      },
    )
    const sorted = found.sort((a, b) => a.cables.length - b.cables.length)
    this.routes.set(key, sorted)
    return sorted
  }

  /** start の side の面から電気を入れる。流れた電流を返す */
  accept(start: CableNode, side: Direction, voltage: number, amps: number): number {
    let used = 0
    for (const route of this.routesFrom(start)) {
      if (route.cables.length === 1 && route.out === side) continue
      const port = this.portAt(route.key)
      const face = oppositeDirection(route.out)
      if (!port?.accepts(face)) continue
      if (route.loss >= voltage) {
        this.tooFar.add(route.key)
        continue
      }
      if (!port.hasSpace()) continue
      let arriving = voltage - route.loss
      for (const c of route.cables) {
        if (c.spec.voltage >= voltage) continue
        c.heat += Math.trunc(Math.log(tierOf(voltage) - tierOf(c.spec.voltage)) * 45 + 36.5)
        c.overVoltage = Math.max(c.overVoltage, voltage)
        arriving = Math.min(arriving, c.spec.voltage)
      }
      const taken = port.accept(face, arriving, amps - used)
      if (taken === 0) continue
      used += taken
      let travelling = voltage
      for (const c of route.cables) {
        travelling -= c.loss
        c.amps += taken
        c.totalAmps += taken
        c.totalEnergy += taken * travelling
        c.peakAmps = Math.max(c.peakAmps, c.amps)
        const over = c.amps - c.spec.amps
        if (over > 0) c.heat += over * 40
      }
      if (used === amps) break
    }
    return used
  }

  /** 1 tick の終わり。温度を変え、燃えるか溶けるかを決める（GT-CABLE-HEAT） */
  endTick(): void {
    for (const c of this.nodes.values()) {
      c.amps = 0
      if (c.state === 'burnt' || (c.heat === 0 && c.temperature <= COLD)) continue
      const heated = c.heat > 0
      c.temperature += c.heat
      c.heat = 0
      c.peakTemperature = Math.max(c.peakTemperature, c.temperature)
      if (c.temperature >= BURN) {
        c.state = 'burnt'
        this.routes.clear()
        continue
      }
      if (c.spec.bareLoss !== undefined && c.state === 'whole' && c.temperature >= MELT && ++c.melting >= MELT_TICKS) {
        c.state = 'melted'
        c.loss = c.spec.bareLoss
        this.routes.clear()
        continue
      }
      if (!heated) c.temperature = Math.trunc(c.temperature - (c.temperature - COLD) ** 0.35)
    }
  }
}

export function cableNode(pos: Vec3, spec: Cable, sides: ReadonlySet<Direction>, temperature: number): CableNode {
  return { pos, spec, sides, loss: spec.loss, temperature, heat: 0, amps: 0, melting: 0, state: 'whole', peakAmps: 0, peakTemperature: temperature, totalAmps: 0, totalEnergy: 0, overVoltage: 0 }
}
