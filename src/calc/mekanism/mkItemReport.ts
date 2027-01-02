// 物の輸送管と自動の搬出の結果を、画面に出す形にする（docs/mekanism.md「物の輸送管」）。

import type { Vec3 } from '../../domain/vec3'
import type { AssumptionLog } from '../assumptionLog'
import type { CalcIssue, CalcProbe, CalcSummaryItem } from '../calcPlugin'
import { resolved, type Provenance } from '../provenance'
import type { ItemEvaluation, ItemFlow } from './mkItems'
import type { MkEvaluation } from './mkPower'
import type { MkValues } from './mkValues'

const number = (v: number): string => v.toLocaleString('ja-JP', { maximumFractionDigits: 2 })
const same = (a: Vec3, b: Vec3 | null): boolean => b !== null && a.join() === b.join()
const place = (p: Vec3): string => `(${p.join(', ')})`
const rateOf = ({ period }: ItemFlow, amount: number): string => `${number((amount * 20) / period)} 個/秒まで`
const FLOW_TEXT: Readonly<Record<ItemFlow['kind'], string>> = { pull: '引き出す速さ', eject: '自分から出す速さ', sort: '送る速さ', import: '吸い込む速さ' }

export function itemAssumptions({ items, devices }: MkEvaluation, log: AssumptionLog): void {
  for (const pos of items.unknown) log.add('この入れ物が受け取る物は、計算していない。何でも受け取るとみなした', pos)
  const machines = new Set(devices.map((d) => d.pos.join()))
  for (const f of items.flows) for (const i of f.items) for (const e of i.ends) if (machines.has(e.pos.join())) log.add('物の輸送管と自動の搬出で届く物は、足りるだけ届くとみなした', e.pos)
}

export function itemIssues({ flows, voids, sorters }: ItemEvaluation): CalcIssue[] {
  const idle = sorters.filter((s) => s.filters === 0 && !s.rest).map((s): CalcIssue => ({ pos: s.pos, message: '仕分け機に決まりがなく、自動の搬出も切ってあるので、何も送りません。どちらかを設定してください。', severity: 'warning' }))
  const gone = voids.map((pos): CalcIssue => ({ pos, message: '空のクリエイティブの箱に入った物は消えます。別の入れ物に替えてください。', severity: 'warning' }))
  return [...gone, ...idle, ...flows.flatMap((f): CalcIssue[] => {
    const lost = f.items.filter((i) => i.ends.length === 0).map((i) => i.id)
    // 搬出機から出ない物は、QIO の中に残る
    if (lost.length === 0 || f.importer) return []
    const names = lost.slice(0, 3).join('・') + (lost.length > 3 ? ` など ${lost.length} 種類` : '')
    const message = f.tube
      ? `つながった輸送管の先に、${names} を受け取る所がありません。管の色とつなぎ方、受け取る側の面の設定を確かめてください。`
      : `隣の入れ物が ${names} を受け取らないので、この面から出ません。面の設定を確かめてください。`
    return [{ pos: f.sorter?.pos ?? f.tube ?? f.from, message, severity: 'warning' }]
  })]
}

export const itemSummary = ({ nets, flows }: ItemEvaluation, source: Provenance): CalcSummaryItem[] =>
  nets.map((n, i) => {
    const cells = new Set(n.cells.map((c) => c.join()))
    const own = flows.filter((f) => f.tube && cells.has(f.tube.join()))
    const ends = new Set(own.flatMap((f) => f.items.flatMap((x) => x.ends.map((e) => e.pos.join()))))
    return { label: `Mekanism の物の輸送管 ${i + 1}`, value: resolved(`物の入口 ${own.length} / 行き先 ${ends.size}`, source), pos: n.cells[0]!, network: true }
  })

/** 1 つの面から出ていく物と、行き先 */
export function flowValues(f: ItemFlow, source: Provenance): CalcSummaryItem[] {
  return [
    { label: FLOW_TEXT[f.kind], value: resolved(rateOf(f, Math.max(0, ...f.items.map((i) => i.amount ?? f.amount))), source) },
    ...f.items.map(({ id, ends, least = 1 }) => ({
      label: `${id} の行き先`,
      value: resolved(ends.length === 0 ? (f.importer ? 'QIO の中に残る' : 'なし') : ends.map((e) => `${place(e.pos)}${e.ticks > 0 ? ` ${number(e.ticks / 20)} 秒` : ''}`).join(' → '), source, [...(ends.length > 1 ? [f.importer ? 'どの搬出機から出るかは決まっていない' : f.sorter?.turns ? '順番に 1 回ずつ送る' : '近い順。前の行き先がいっぱいになると、次へ行く'] : []), ...(least > 1 ? [`${least} 個そろうまで送らない`] : [])].join('。') || undefined),
    })),
  ]
}

/** 機械の値に足す、自分から出す物 */
export const sentValues = ({ flows }: ItemEvaluation, pos: Vec3, source: Provenance): CalcSummaryItem[] =>
  flows.flatMap((f) => (f.kind === 'eject' && same(pos, f.from) ? flowValues(f, source) : []))

/** 管と、自分から出す箱の値。機械の値は sentValues で足す */
export const itemProbes = ({ items: { nets, flows, sorters }, devices }: MkEvaluation, first: number, { source }: MkValues): CalcProbe[] => [
  ...flows.filter((f) => f.kind === 'eject' && !devices.some((d) => same(d.pos, f.from))).map((f): CalcProbe => ({ pos: f.from, values: flowValues(f, source) })),
  ...sorters.map((s): CalcProbe => ({
    pos: s.pos,
    values: [
      { label: '仕分けの決まり', value: resolved(`${s.filters} 個${s.rest ? '。ほかの物も送る' : ''}`, 'blueprint') },
      ...flows.flatMap((f) => (f.sorter === s ? flowValues(f, source) : [])),
    ],
  })),
  ...nets.flatMap((n, i) =>
    n.cells.map((pos): CalcProbe => {
      const own = flows.filter((f) => f.kind === 'pull' && same(pos, f.tube))
      return { pos, network: first + i, values: own.length > 0 ? own.flatMap((f) => flowValues(f, source)) : [{ label: '引き出す物', value: resolved('なし', 'blueprint') }] }
    }),
  ),
]
