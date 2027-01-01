// Ad Astra の計算プラグイン（docs/ad-astra.md。#468）。
// 電気が足りるか、液体のパイプの流れ、機械が動くかと止まる理由、酸素の広がる広さを出す。

import type { Blueprint } from '../../domain/blueprint'
import { DIRECTIONS, directionVector } from '../../domain/direction'
import { addVec3, type Vec3 } from '../../domain/vec3'
import { AssumptionLog } from '../assumptionLog'
import type { CalcContext, CalcIssue, CalcPlugin, CalcProbe, CalcResult, CalcSummaryItem } from '../calcPlugin'
import { reachable, solveFlow, type EnergyEdge } from '../energyFlow'
import { resolved } from '../provenance'
import { isMachine, mb, NAMESPACE, pumpTargets, readDevice, type AsDevice } from './asMachines'
import { cableFlows, fluidFlows, isPipe, pipeGroups, WORKING, type PipeCell, type PipeGroup, type PipeKind, type PortTest } from './asPipes'
import { loadAsValues } from './asValues'

export const AS_PLUGIN_ID = 'ad-astra'
const number = (v: number): string => v.toLocaleString('ja-JP', { maximumFractionDigits: 2 })

/** 電気が届くか（AS-POWER）。battery は、ためた電気がなくなるまで */
type Supply = 'enough' | 'battery' | 'short' | 'none'
const SUPPLY_TEXT: Readonly<Record<Supply, string>> = { enough: '足りる', battery: 'ためた電気がなくなるまで足りる', short: '足りない', none: '来ない' }

export function adAstraPlugin(): CalcPlugin {
  return { id: AS_PLUGIN_ID, label: 'Ad Astra', portKinds: [], supports: (bp) => bp.namespaces.has(NAMESPACE) && found(bp).length > 0, run: runAdAstra }
}

interface Found {
  readonly pos: Vec3
  readonly path: string
}

function found(bp: Blueprint): Found[] {
  const list: Found[] = []
  for (const region of bp.regions) {
    region.forEachBlock((x, y, z, state) => {
      const { namespace, path } = state.id
      if (namespace !== NAMESPACE || !(isMachine(path) || isPipe(path))) return
      const pos = addVec3([x, y, z], region.offset)
      // 重なる位置は、先のリージョンだけを使う
      if (bp.locate(pos)?.region === region) list.push({ pos, path })
    })
  }
  return list
}

interface Power {
  readonly supply: ReadonlyMap<AsDevice, Supply>
}

/** 機械の間の電気の流れ（AS-POWER・AS-POWER-DIRECT・AS-CABLE-RATE） */
function power(devices: readonly AsDevice[], groups: readonly PipeGroup[]): Power {
  const index = new Map(devices.map((d, i) => [d.pos.join(), i]))
  const feeds = groups.flatMap((g) => g.feeds.energy)
  // 番号：機械、電気を取る電線、ほかの Mod のブロック（1 つにまとめる）
  const outside = devices.length + feeds.length
  const edges: EnergyEdge[] = []
  const at = (pos: Vec3): number => index.get(pos.join()) ?? outside
  devices.forEach((d, i) => {
    if (d.gives === 0 || d.state.properties.powered === 'true') return
    for (const dir of DIRECTIONS) {
      const to = index.get(addVec3(d.pos, directionVector(dir)).join())
      if (to !== undefined && devices[to]!.takes > 0) edges.push({ from: i, to, cap: Math.min(d.gives, devices[to]!.takes) })
    }
  })
  feeds.forEach((feed, n) => {
    const me = devices.length + n
    edges.push({ from: at(feed.source.pos), to: me, cap: Infinity })
    for (const end of feed.ends) {
      if (!cableFlows(feed, end) || end.pos.join() === feed.source.pos.join()) continue
      const to = at(end.pos)
      const source = devices[at(feed.source.pos)]
      edges.push({ from: me, to, cap: Math.min(feed.each, devices[to]?.takes ?? Infinity, source?.gives ?? Infinity) * WORKING })
    }
  })
  const list = (f: (d: AsDevice) => number, other: number): number[] => [...devices.map(f), ...feeds.map(() => 0), other]
  const demand = list((d) => d.use, 0)
  // ほかの Mod のブロックからは、足りるだけ来るとみなす
  const steady = solveFlow(edges, list((d) => d.make, Infinity), demand)
  const stored = list((d) => (d.gives > 0 && d.energy > 0 ? Infinity : d.make), Infinity)
  const charged = solveFlow(edges, stored, demand)
  const reached = reachable(outside + 1, edges, stored.flatMap((v, i) => (v > 0 ? [i] : [])))
  const supply = new Map<AsDevice, Supply>()
  devices.forEach((d, i) => {
    if (d.use === 0) return
    if (!steady.short.has(i)) supply.set(d, 'enough')
    else if (!charged.short.has(i) || d.energy > d.use) supply.set(d, 'battery')
    else supply.set(d, reached.has(i) ? 'short' : 'none')
  })
  return { supply }
}

export async function runAdAstra(bp: Blueprint, ctx: CalcContext): Promise<CalcResult> {
  const log = new AssumptionLog()
  const values = await loadAsValues(ctx.pack)
  if (values.note) log.add(values.note)
  const book = (await ctx.pack?.recipeBook?.()) ?? null
  const blocks = found(bp)
  const devices = blocks.filter((b) => isMachine(b.path)).map((b) => readDevice({ bp, values, book, log }, b.pos, bp.get(b.pos)!, bp.blockEntityAt(b.pos)))
  const byPos = new Map(devices.map((d) => [d.pos.join(), d]))
  const cells = blocks.filter((b) => isPipe(b.path)).map((b): PipeCell => ({ ...b, sides: bp.get(b.pos)!.properties }))
  const port: PortTest = ({ cell, dir, pos }, kind: PipeKind) => {
    const d = byPos.get(pos.join())
    if (d) {
      const own = kind === 'energy' ? { gives: d.gives > 0, takes: d.takes > 0 } : { gives: d.tank, takes: d.tank }
      return own.gives || own.takes ? own : null
    }
    const other = bp.get(pos)
    // ほかの Mod のブロックは、口がつながっていれば、取り出すことも入れることもできるとみなす
    if (!other || /(^|_)air$/.test(other.id.path) || other.id.namespace === NAMESPACE || (kind === 'energy' ? cell.sides[dir] !== 'true' : !/^(normal|insert|extract)$/.test(cell.sides[dir] ?? ''))) return null
    log.add(`${kind === 'energy' ? '電線' : '液体のパイプ'}につながった ${other.id.toString()} は、取り出すことも入れることもできるとみなした`, pos)
    return { gives: true, takes: true }
  }
  const groups = pipeGroups(cells, port)
  const { supply } = power(devices, groups)
  const issues: CalcIssue[] = devices.flatMap((d) => d.issues.map((message): CalcIssue => ({ pos: d.pos, severity: 'warning', message })))
  issues.push(...supplyIssues(supply))
  const source = values.source
  const probes: CalcProbe[] = devices.map((d) => {
    const s = supply.get(d)
    const lines = [
      ...d.lines,
      ...(d.make > 0 ? [{ label: '発電', text: `${number(d.make)} E/t` }] : []),
      ...(d.use > 0 ? [{ label: '使う電気', text: `${number(d.use)} E/t（${SUPPLY_TEXT[s!]}）` }] : []),
      { label: 'たまっている電気', text: `${number(d.energy)} / ${number(d.capacity)} E` },
      ...pumpTargets(d).flatMap((to) => (byPos.get(to.join())?.tank ? [{ label: '水を送る先', text: byPos.get(to.join())!.path }] : [])),
    ]
    return { pos: d.pos, values: lines.map((l): CalcSummaryItem => ({ label: l.label, value: resolved(l.text, source) })) }
  })
  const nameAt = (pos: Vec3): string => bp.get(pos)!.id.toString()
  for (const g of groups) {
    const flows = fluidFlows(g)
    const ends = new Set(g.ends.fluid.map((e) => e.pos.join()))
    if (ends.size > 1 && flows.length === 0) issues.push({ pos: g.ends.fluid[0]!.cell.pos, severity: 'warning', message: '液体のパイプが流れません。レンチで、取り出す側の口を「取り出し」（extract）か、入れる側の口を「搬入」（insert）にしてください。' })
    const shut = [...g.ends.energy, ...g.ends.fluid].filter((e) => byPos.has(e.pos.join()) && /^(none|false)$/.test(e.cell.sides[e.dir] ?? 'none'))
    if (shut.length > 0) issues.push({ pos: shut[0]!.cell.pos, severity: 'warning', message: `機械の隣で閉じている管の口が ${shut.length} か所あります。ゲームでは、置いたときや、隣の機械の状態が変わったときに開きます。閉じたまま使わず、管を離してください。` })
    const closed = g.feeds.energy.flatMap((f) => f.ends.filter((e) => e.pos.join() !== f.source.pos.join()).map((e) => cableFlows(f, e)))
    const text = [
      ...flows.map((f) => ({ label: '流れ', text: `${nameAt(f.from)} → ${nameAt(f.to)}（1 秒に ${mb(f.rate * 20)} まで）` })),
      ...(closed.length > 0 ? [{ label: '電気', text: closed.some(Boolean) ? '流れる' : '流れない（口が閉じている）' }] : []),
    ]
    for (const c of g.cells) probes.push({ pos: c.pos, values: text.map((l) => ({ label: l.label, value: resolved(l.text, 'builtin') })) })
  }
  const sum = (f: (d: AsDevice) => number): string => `${number(devices.reduce((s, d) => s + f(d), 0))} E/t`
  return {
    summary: [
      { label: 'Ad Astra の発電', value: resolved(sum((d) => d.make), source) },
      { label: 'Ad Astra の機械が使う電気', value: resolved(sum((d) => d.use), source) },
    ],
    issues,
    probes,
    assumptions: log.list(),
  }
}

const SUPPLY_ISSUES: Readonly<Partial<Record<Supply, string>>> = {
  none: 'に電気が来ません。発電機を隣に置くか、電線でつないでください。',
  short: 'の電気が足りません。遅くなるか止まります。発電機を増やすか、太い電線に替えてください。',
  battery: 'は、ためた電気がなくなると止まるか遅くなります。発電機をつなぐか増やしてください。',
}

function supplyIssues(supply: ReadonlyMap<AsDevice, Supply>): CalcIssue[] {
  return Object.entries(SUPPLY_ISSUES).flatMap(([kind, text]): CalcIssue[] => {
    const positions = [...supply].filter(([, s]) => s === kind).map(([d]) => d.pos)
    return positions.length === 0 ? [] : [{ pos: positions[0]!, message: `機械 ${positions.length} 台${text}`, severity: 'warning', ...(positions.length > 1 ? { positions } : {}) }]
  })
}
