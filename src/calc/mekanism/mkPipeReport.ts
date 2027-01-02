// 管と自動の搬出の結果を、画面に出す形にする（docs/mekanism.md「管」）。

import type { Vec3 } from '../../domain/vec3'
import type { AssumptionLog } from '../assumptionLog'
import type { CalcIssue, CalcProbe, CalcSummaryItem } from '../calcPlugin'
import { resolved, type Provenance } from '../provenance'
import type { MkDevice } from './mkDevices'
import type { Feed, PipeEvaluation, PipeNet } from './mkPipes'

const number = (v: number): string => v.toLocaleString('ja-JP', { maximumFractionDigits: 2 })
/** 1 tick の量を、1 秒の量で書く */
const perSecond = (v: number): string => `${number(v * 20)} mB/秒`
const label = (n: PipeNet): string => (n.fluid ? '液体のパイプ' : '気体の管')
const limit = (n: PipeNet): string => `${number(n.capacity)} mB/t`

/** 使うものの全部に、管か隣のブロックがつながっている機械 */
export const isFed = (p: PipeEvaluation, d: MkDevice, uses: number): boolean => p.feeds.filter((f) => f.device === d).length >= uses

export function pipeAssumptions(p: PipeEvaluation, log: AssumptionLog): void {
  for (const pos of p.stock) log.add('タンクの中身は、なくならないとみなした', pos)
  for (const n of p.nets) if (n.outside && n.content) log.add('計算しないブロックから、管に足りるだけ来るとみなした', n.cells[0]!)
}

export function pipeIssues(p: PipeEvaluation): CalcIssue[] {
  const at = (pos: Vec3, message: string): CalcIssue => ({ pos, message, severity: 'warning' })
  return [
    ...p.nets.flatMap((n) => (n.mixed ? [{ ...at(n.cells[0]!, `1 つながりの${label(n)}に、違うものが 2 種類以上入ります。先に入ったものだけが流れます。管を分けてください。`), positions: n.cells }] : [])),
    ...p.dry.map(({ device, id }) => at(device.pos, `つながった管から ${id} が来ません。管の先の出口と、面の設定を確かめてください。`)),
    ...shortIssues(p),
    ...p.excess.map(({ device, id }) => at(device.pos, `${id} は、つながった機械が使う量より多くできます。出口がいっぱいになると、この機械は遅くなります。使う機械かタンクを足してください。`)),
  ]
}

/** 届く量が足りない機械。分け合う機械は 1 件にまとめる */
function shortIssues({ feeds }: PipeEvaluation): CalcIssue[] {
  const groups = new Map<number, Feed[]>()
  for (const f of feeds) if (f.device && f.got < f.need * (1 - 1e-9)) groups.set(f.group, [...(groups.get(f.group) ?? []), f])
  return [...groups.values()].map((list): CalcIssue => {
    const sum = (v: (f: Feed) => number): number => list.reduce((n, f) => n + v(f), 0)
    const positions = list.map((f) => f.device!.pos)
    const id = list[0]!.id
    const got = sum((f) => f.got)
    const message =
      got === 0
        ? `${id} が届かないので、機械 ${list.length} 台は、中のものを使い切ると止まります。管の先の出口を確かめてください。`
        : `${id} が足りず、機械 ${list.length} 台が遅くなります。${perSecond(sum((f) => f.need))} 要りますが、届くのは ${perSecond(got)} です。作る機械を増やすか、上の段の管に替えてください。`
    return { pos: positions[0]!, positions, message, severity: 'warning' }
  })
}

export const pipeSummary = (p: PipeEvaluation, source: Provenance): CalcSummaryItem[] =>
  p.nets.map((n, i) => ({ label: `Mekanism の${label(n)} ${i + 1}`, value: resolved(`${n.content?.id ?? '流れるものは分からない'} / 上限 ${limit(n)}`, source), pos: n.cells[0]!, network: true }))

/** 管の値。番号は、電気のネットワークの続き */
export const pipeProbes = (p: PipeEvaluation, first: number, source: Provenance): CalcProbe[] =>
  p.nets.flatMap((n, i) =>
    n.cells.map((pos): CalcProbe => ({
      pos,
      network: first + i,
      values: [{ label: '流れるもの', value: resolved(n.content?.id ?? '分からない', 'blueprint') }, { label: '1 tick に通る上限', value: resolved(limit(n), source) }],
    })),
  )

/** 機械に届く量 */
export const feedValues = (p: PipeEvaluation, d: MkDevice, source: Provenance): CalcSummaryItem[] =>
  p.feeds.flatMap((f) => (f.device === d ? [{ label: '管から届く量', value: resolved(`${f.id} ${perSecond(f.got)}（使う量 ${perSecond(f.need)}）`, source) }] : []))

/** タンクの値 */
export const storeProbes = (p: PipeEvaluation, source: Provenance): CalcProbe[] =>
  p.stores.map(({ pos, content, rate }) => ({
    pos,
    values: [
      { label: '中のもの', value: resolved(content ? `${content.id} ${number(content.amount)} mB` : 'なし', 'blueprint') },
      { label: '自分から出す上限', value: resolved(rate === 0 ? '出さない' : `${number(rate)} mB/t`, source) },
    ],
  }))
