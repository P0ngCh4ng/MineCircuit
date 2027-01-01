// 電線と液体のパイプの、つながりと流れる量（docs/ad-astra.md「電線とパイプ」。AS-PIPE-SCAN・AS-PIPE-RATE）。

import { DIRECTIONS, directionVector, type Direction } from '../../domain/direction'
import { addVec3, type Vec3 } from '../../domain/vec3'

export type PipeKind = 'energy' | 'fluid'

/** 1 回に運ぶ量。電線は E、パイプは droplet（1 バケツ = 81,000） */
const RATES: Readonly<Record<string, { readonly kind: PipeKind; readonly rate: number }>> = {
  steel_cable: { kind: 'energy', rate: 256 },
  desh_cable: { kind: 'energy', rate: 1024 },
  desh_fluid_pipe: { kind: 'fluid', rate: 8100 },
  ostrum_fluid_pipe: { kind: 'fluid', rate: 16_200 },
}
export const isPipe = (path: string): boolean => Object.hasOwn(RATES, path)
/** 5 tick のうち 1 tick は、つながりを調べるだけで運ばない */
export const WORKING = 4 / 5

export interface PipeCell {
  readonly pos: Vec3
  readonly path: string
  readonly sides: Readonly<Record<string, string>>
}

/** 管の口。pos はつながる相手の位置 */
export interface PipeEnd {
  readonly cell: PipeCell
  readonly dir: Direction
  readonly pos: Vec3
}

/** 1 つの管が運ぶ流れ。source から取り、ends のそれぞれへ each ずつ（1 回の量。1 tick の平均は WORKING を掛ける） */
export interface PipeFeed {
  readonly source: PipeEnd
  readonly ends: readonly PipeEnd[]
  readonly each: number
}

export interface PipeGroup {
  readonly cells: readonly PipeCell[]
  readonly feeds: Readonly<Record<PipeKind, readonly PipeFeed[]>>
  /** 相手のある口 */
  readonly ends: Readonly<Record<PipeKind, readonly PipeEnd[]>>
}

/** 相手が、取り出せるか・入れられるか。口を持たなければ null */
export type PortTest = (end: PipeEnd, kind: PipeKind) => { readonly gives: boolean; readonly takes: boolean } | null

/** つながった管ごとに、流れを調べる。電線とパイプは、隣り合うと 1 つのつながりとしてたどる */
export function pipeGroups(cells: readonly PipeCell[], port: PortTest): PipeGroup[] {
  const at = new Map(cells.map((c) => [c.pos.join(), c]))
  const seen = new Set<string>()
  const groups: PipeGroup[] = []
  for (const first of cells) {
    if (seen.has(first.pos.join())) continue
    seen.add(first.pos.join())
    const members = [first]
    for (const c of members) {
      for (const d of DIRECTIONS) {
        const key = addVec3(c.pos, directionVector(d)).join()
        const next = at.get(key)
        if (!next || seen.has(key)) continue
        seen.add(key)
        members.push(next)
      }
    }
    const scan = (kind: PipeKind): { feeds: PipeFeed[]; ends: PipeEnd[] } => {
      const faces = members.flatMap((cell) => DIRECTIONS.map((dir): PipeEnd => ({ cell, dir, pos: addVec3(cell.pos, directionVector(dir)) }))).filter((e) => !at.has(e.pos.join()) && port(e, kind) !== null)
      // 口の数には、向きが閉じている口も、電線に付いた別の種類の管の口も入る
      const ends = faces.filter((e) => port(e, kind)!.takes)
      const feeds = members.flatMap((cell): PipeFeed[] => {
        const source = RATES[cell.path]!.kind === kind ? faces.find((e) => e.cell === cell && port(e, kind)!.gives) : undefined
        return source && ends.length > 0 ? [{ source, ends, each: Math.floor(RATES[cell.path]!.rate / ends.length) }] : []
      })
      return { feeds, ends: faces.filter((e) => RATES[e.cell.path]!.kind === kind) }
    }
    const [energy, fluid] = [scan('energy'), scan('fluid')]
    groups.push({ cells: members, feeds: { energy: energy.feeds, fluid: fluid.feeds }, ends: { energy: energy.ends, fluid: fluid.ends } })
  }
  return groups
}

/** 電線の口が開いているか（AS-CABLE-SIDE）。取る口と入れる口の両方が開いていれば流れる */
export const cableFlows = (feed: PipeFeed, end: PipeEnd): boolean => RATES[end.cell.path]!.kind === 'energy' && feed.source.cell.sides[feed.source.dir] === 'true' && end.cell.sides[end.dir] === 'true'

/** パイプの口の設定から決まる流れの向き（AS-PIPE-STATE）。流れなければ null */
export function fluidDirection(feed: PipeFeed, end: PipeEnd): { readonly from: Vec3; readonly to: Vec3 } | null {
  if (RATES[end.cell.path]!.kind !== 'fluid' || feed.source.pos.join() === end.pos.join()) return null
  const [near, far] = [feed.source.cell.sides[feed.source.dir] ?? 'none', end.cell.sides[end.dir] ?? 'none']
  if (near === 'none' || far === 'none' || near === far) return null
  const out = far === 'insert' || (far === 'normal' && near === 'extract')
  return out ? { from: feed.source.pos, to: end.pos } : { from: end.pos, to: feed.source.pos }
}

export interface FluidFlow {
  readonly from: Vec3
  readonly to: Vec3
  /** 1 tick に運べる量（droplet の平均） */
  readonly rate: number
}

export function fluidFlows(group: PipeGroup): FluidFlow[] {
  const sum = new Map<string, FluidFlow>()
  for (const feed of group.feeds.fluid) {
    for (const end of feed.ends) {
      const way = fluidDirection(feed, end)
      if (!way) continue
      const key = `${way.from.join()} ${way.to.join()}`
      sum.set(key, { ...way, rate: (sum.get(key)?.rate ?? 0) + feed.each * WORKING })
    }
  }
  return [...sum.values()]
}
