// 物の輸送管と、機械と箱の物の自動の搬出（docs/mekanism.md「物の輸送管」）。

import { DIRECTIONS, directionVector, oppositeDirection, type Direction } from '../../domain/direction'
import { addVec3, type Vec3 } from '../../domain/vec3'
import { nbtNumber } from '../nbtValues'
import { isMekanism, type Tier } from './mkBlocks'
import { powered, type DeviceContext, type GivenItems, type MkDevice } from './mkDevices'
import { evaluateQio, type QioEvaluation } from './mkQio'
import { readSorter, type Sorter } from './mkSorter'
import { PLAIN_COLOR, storeOf, type Store } from './mkStores'

/** 面ごとのつなぎ方。番号はケーブルと同じ（MK-CABLE-SIDE） */
const [NORMAL, PUSH, PULL, NONE] = [0, 1, 2, 3]
export const TRANSPORTER = /^((basic|advanced|elite|ultimate)_logistical|diversion|restrictive)_transporter$/

export const SORTER = /^mekanism:logistical_sorter$/

interface Tube {
  readonly pos: Vec3
  readonly tier: Tier
  /** 進むための道のりの重さ。小さい道を選ぶ（MK-ITEM-PATH） */
  readonly cost: number
  /** 1 本を進む tick */
  readonly ticks: number
  readonly pull: number
  readonly color: number
  readonly side: (d: Direction) => number
}

/** つながった輸送管の網（MK-ITEM-NET） */
export interface TubeNet {
  readonly cells: readonly Vec3[]
}

/** 行き先 1 つ */
export interface End {
  readonly pos: Vec3
  /** 入る面 */
  readonly side: Direction
  /** 機械の 2 つ目の材料の枠に入る */
  readonly extra: boolean
  /** 管の本数と、着くまでの tick。隣へ直接出すなら 0 */
  readonly length: number
  readonly ticks: number
  readonly cost: number
}

/** 1 つの面から、管か隣の入れ物へ出ていく物 */
export interface ItemFlow {
  readonly from: Vec3
  /** 始めの管。隣の入れ物へ直接出すなら null */
  readonly tube: Vec3 | null
  readonly kind: 'pull' | 'eject' | 'sort' | 'import'
  /** 間にある仕分け機 */
  readonly sorter?: Sorter
  /** QIO の搬入機 */
  readonly importer?: Vec3
  /** 1 回に運ぶ数の上限と、間隔（tick） */
  readonly amount: number
  readonly period: number
  /** 物ごとの行き先。近い順。前の行き先がいっぱいになると、次へ行く */
  readonly items: readonly { readonly id: string; readonly ends: readonly End[]; /** 仕分け機が 1 回に送る数と、そろうまで待つ数 */ readonly amount?: number; readonly least?: number }[]
}

export interface ItemEvaluation {
  readonly nets: readonly TubeNet[]
  readonly flows: readonly ItemFlow[]
  readonly sorters: readonly Sorter[]
  readonly qio: QioEvaluation
  /** 受けるかを計算しない行き先 */
  readonly unknown: readonly Vec3[]
  /** 入った物が消える行き先 */
  readonly voids: readonly Vec3[]
}

const key = (p: Vec3): string => p.join(',')
const step = (p: Vec3, d: Direction): string => key(addVec3(p, directionVector(d)))
const distance = (a: Vec3, b: Vec3): number => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2])

/** 信号で通す面を変える管の設定（MK-ITEM-GATE） */
const [WITH_SIGNAL, WITHOUT_SIGNAL] = [1, 2]
const RESTRICTIVE_COST = 1000

function tubesOf(ctx: DeviceContext): ReadonlyMap<string, Tube> {
  const { bp, values } = ctx
  const tubes = new Map<string, Tube>()
  bp.forEachBlock((pos, { id }) => {
    const m = isMekanism(id.namespace) ? TRANSPORTER.exec(id.path) : null
    if (!m) return
    const tier = (m[2] ?? 'basic') as Tier
    const data = bp.blockEntityAt(pos)
    const speed = values.get(`tier.transmitters.items.${tier}Speed`)
    const open = (d: Direction): boolean => {
      const mode = m[1] === 'diversion' ? nbtNumber(data, `mode${DIRECTIONS.indexOf(d)}`) : null
      return (mode !== WITH_SIGNAL && mode !== WITHOUT_SIGNAL) || powered(ctx, pos) === (mode === WITH_SIGNAL)
    }
    tubes.set(key(pos), {
      pos,
      tier,
      cost: m[1] === 'restrictive' ? RESTRICTIVE_COST : values.get('tier.transmitters.items.ultimateSpeed') / speed,
      ticks: 100 / speed,
      pull: values.get(`tier.transmitters.items.${tier}PullAmount`),
      color: m[2] ? (nbtNumber(data, 'color') ?? PLAIN_COLOR) : PLAIN_COLOR,
      side: (d) => (open(d) ? (nbtNumber(data, `connection${DIRECTIONS.indexOf(d)}`) ?? NORMAL!) : NONE!),
    })
  })
  return tubes
}

/** 色の違う管どうしはつながらない */
const sameColor = (a: number, b: number): boolean => a === PLAIN_COLOR || b === PLAIN_COLOR || a === b
const joined = (a: Tube, d: Direction, b: Tube): boolean => a.side(d) !== NONE && b.side(oppositeDirection(d)) !== NONE && sameColor(a.color, b.color)

function netsOf(tubes: ReadonlyMap<string, Tube>): TubeNet[] {
  const seen = new Set<Tube>()
  return [...tubes.values()].flatMap((first) => {
    if (seen.has(first)) return []
    seen.add(first)
    const cells = [first]
    for (const c of cells) {
      for (const d of DIRECTIONS) {
        const next = tubes.get(step(c.pos, d))
        if (!next || seen.has(next) || !joined(c, d, next)) continue
        seen.add(next)
        cells.push(next)
      }
    }
    return [{ cells: cells.map((c) => c.pos) }]
  })
}

interface Reached {
  readonly tube: Tube
  readonly cost: number
  readonly length: number
  readonly ticks: number
  /** 道の上で、始めの管から一番遠い所までの距離 */
  readonly far: number
}

/** start から、色 color の物が進める管。limit より遠い管の先へは進まない（MK-ITEM-PATH） */
function walk(tubes: ReadonlyMap<string, Tube>, start: Tube, color: number, limit: number): readonly Reached[] {
  const best = new Map<Tube, Reached>([[start, { tube: start, cost: 0, length: 1, ticks: start.ticks, far: 0 }]])
  const done: Reached[] = []
  const open = new Set([start])
  while (open.size > 0) {
    let at: Reached | null = null
    for (const t of open) {
      const r = best.get(t)!
      if (!at || r.cost < at.cost || (r.cost === at.cost && r.length < at.length)) at = r
    }
    open.delete(at!.tube)
    if (at!.far > limit) continue
    done.push(at!)
    for (const d of DIRECTIONS) {
      const next = tubes.get(step(at!.tube.pos, d))
      if (!next || !joined(at!.tube, d, next) || (next.color !== PLAIN_COLOR && next.color !== color)) continue
      const cost = at!.cost + next.cost
      const old = best.get(next)
      if (old && old.cost <= cost) continue
      best.set(next, { tube: next, cost, length: at!.length + 1, ticks: at!.ticks + next.ticks, far: Math.max(at!.far, distance(start.pos, next.pos)) })
      open.add(next)
    }
  }
  return done
}

/** 引き出しに失敗し続けたときの間隔（MK-ITEM-PULL） */
const PULL_PERIOD = 11
const FAILED_PERIOD = 41
/** 仕分け機の間隔と、1 回に送る数の上限（MK-SORTER） */
const [SORT_PERIOD, STACK] = [10, 64]
/** QIO の搬入機と搬出機の間隔（MK-QIO） */
export const QIO_PERIOD = 11

export function evaluateItems(ctx: DeviceContext, devices: readonly MkDevice[]): ItemEvaluation {
  const tubes = tubesOf(ctx)
  const deviceAt = new Map(devices.map((d) => [key(d.pos), d]))
  const stores = new Map<string, Store>()
  ctx.bp.forEachBlock((pos, state) => {
    const store = storeOf(ctx, pos, state, deviceAt.get(key(pos)) ?? null)
    if (store) stores.set(key(pos), store)
  })
  const unknown = new Map<string, Vec3>()

  /** 始めの管 start に入った物の行き先 */
  const endsOf = (start: Tube, home: Vec3, item: string, color: number): End[] => {
    const wide = walk(tubes, start, color, Infinity)
    const found = new Map<string, End>()
    const visit = (reached: readonly Reached[], only: Vec3 | null): void => {
      for (const { tube, cost, length, ticks, far } of reached) {
        for (const d of DIRECTIONS) {
          const store = tube.side(d) === NORMAL || tube.side(d) === PUSH ? stores.get(step(tube.pos, d)) : undefined
          const side = oppositeDirection(d)
          // 近い管から順に調べるので、先に見つけた道が一番近い
          if (!store || found.has(key(store.pos)) || key(store.pos) === key(home) || (only && key(only) !== key(store.pos)) || !store.takes(side, item, color)) continue
          const limit = Math.max(2 * distance(start.pos, store.pos), 4)
          if (far > limit) {
            // 近い道が、探す範囲の外を通る。範囲の中の道を探し直す
            visit(walk(tubes, start, color, limit), store.pos)
            continue
          }
          found.set(key(store.pos), { pos: store.pos, side, extra: store.extraAt(side), length, ticks, cost })
          if (store.unknown) unknown.set(key(store.pos), store.pos)
        }
      }
    }
    visit(wide, null)
    return [...found.values()].sort((a, b) => a.cost - b.cost || a.length - b.length)
  }

  /** 隣の入れ物 next へ、面 back から直接入れるときの行き先 */
  const beside = (next: Store, back: Direction, id: string): End[] => {
    if (next.unknown) unknown.set(key(next.pos), next.pos)
    return next.takes(back, id, PLAIN_COLOR) ? [{ pos: next.pos, side: back, extra: next.extraAt(back), length: 0, ticks: 0, cost: 0 }] : []
  }
  const flows: ItemFlow[] = []
  for (const tube of tubes.values()) {
    const pulls = DIRECTIONS.flatMap((d) => {
      const store = tube.side(d) === PULL ? stores.get(step(tube.pos, d)) : undefined
      const held = store?.holds(oppositeDirection(d)) ?? []
      return held.length > 0 ? [{ store: store!, items: held.map((id) => ({ id, ends: endsOf(tube, store!.pos, id, tube.color) })) }] : []
    })
    // 次に引き出すまでの間隔は、最後に調べた面で決まる
    const failed = pulls.length > 0 && pulls.at(-1)!.items.every((i) => i.ends.length === 0)
    for (const { store, items } of pulls) flows.push({ from: store.pos, tube: tube.pos, kind: 'pull', amount: tube.pull, period: failed ? FAILED_PERIOD : PULL_PERIOD, items })
  }
  for (const store of stores.values()) {
    for (const { side, items } of store.ejects) {
      const at = step(store.pos, side)
      const back = oppositeDirection(side)
      const [tube, next] = [tubes.get(at), stores.get(at)]
      const from = { from: store.pos, kind: 'eject', amount: 64, period: store.period } as const
      // 箱から出た物には、管の色が付く
      const color = deviceAt.has(key(store.pos)) ? store.color : (tube?.color ?? PLAIN_COLOR)
      if (tube) {
        const enters = (tube.side(back) === NORMAL || tube.side(back) === PULL) && (tube.color === PLAIN_COLOR || tube.color === color)
        if (enters) flows.push({ ...from, tube: tube.pos, items: items.map((id) => ({ id, ends: endsOf(tube, store.pos, id, color) })) })
      } else if (next) {
        flows.push({ ...from, tube: null, items: items.map((id) => ({ id, ends: beside(next, back, id) })) })
      }
    }
  }
  const sorters: Sorter[] = []
  ctx.bp.forEachBlock((pos, { id, properties }) => {
    if (SORTER.test(id.toString())) sorters.push(readSorter(ctx, pos, (properties.facing ?? 'north') as Direction))
  })
  for (const s of sorters) {
    const back = oppositeDirection(s.facing)
    const [source, tube, next] = [stores.get(step(s.pos, back)), tubes.get(step(s.pos, s.facing)), stores.get(step(s.pos, s.facing))]
    if (!s.on || !source || !(tube || next)) continue
    const enters = (color: number): boolean => (tube!.side(back) === NORMAL || tube!.side(back) === PULL) && (tube!.color === PLAIN_COLOR || tube!.color === color)
    const items = source.holds(s.facing).flatMap((id) => {
      const sent = s.routes(id).map((r) => ({ ...r, ends: tube ? (enters(r.color) ? endsOf(tube, s.pos, id, r.color) : []) : beside(next!, back, id) }))
      if (sent.length === 0) return []
      const { amount, least } = sent.find((r) => r.ends.length > 0) ?? sent[0]!
      // 前の決まりの行き先がいっぱいになると、次の決まりの行き先へ行く
      const all = sent.flatMap((r) => r.ends)
      const ends = all.filter((e, i) => all.findIndex((o) => key(o.pos) === key(e.pos)) === i)
      return [{ id, ends, amount, least }]
    })
    flows.push({ from: source.pos, tube: tube?.pos ?? null, kind: 'sort', sorter: s, amount: STACK, period: SORT_PERIOD, items })
  }
  // 搬入機が吸い込んだ物は、同じ周波数の搬出機から出る（MK-QIO）
  const qio = evaluateQio(ctx)
  for (const i of qio.ports) {
    const source = i.kind === 'importer' && i.on && i.frequency !== null ? stores.get(step(i.pos, oppositeDirection(i.facing))) : undefined
    if (!source) continue
    const outs = qio.ports.flatMap((o) => (o.kind === 'exporter' && o.on && o.frequency === i.frequency ? [{ ...o, next: stores.get(step(o.pos, oppositeDirection(o.facing))) }] : []))
    const items = source.holds(i.facing).filter(i.moves).map((id) => ({ id, ends: outs.flatMap((o) => (o.next && o.moves(id) ? beside(o.next, o.facing, id) : [])) }))
    flows.push({ from: source.pos, tube: null, kind: 'import', importer: i.pos, amount: i.amount, period: QIO_PERIOD, items })
  }
  const reached = new Set(flows.flatMap((f) => f.items.flatMap((i) => i.ends.map((e) => key(e.pos)))))
  return { nets: netsOf(tubes), flows, sorters, qio, unknown: [...unknown.values()], voids: [...stores.values()].flatMap((s) => (s.voids && reached.has(key(s.pos)) ? [s.pos] : [])) }
}

/** 輸送管と自動の搬出で、機械の枠に届く物（MK-ITEM-FEED） */
export function arrivals({ flows }: ItemEvaluation, devices: readonly MkDevice[]): ReadonlyMap<string, GivenItems> {
  const found = new Map<string, GivenItems>()
  const machines = new Set(devices.map((d) => key(d.pos)))
  for (const f of flows) {
    for (const { id, ends } of f.items) {
      for (const e of ends) {
        if (!machines.has(key(e.pos))) continue
        const slot = e.extra ? 'extra' : 'input'
        const old = found.get(key(e.pos))
        if (!old?.[slot]) found.set(key(e.pos), { ...old, [slot]: id, fills: true })
      }
    }
  }
  return found
}
