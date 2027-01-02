// QIO の結果を、画面に出す形にする（docs/mekanism.md「QIO」）。

import type { AssumptionLog } from '../assumptionLog'
import type { CalcIssue, CalcProbe } from '../calcPlugin'
import { resolved, type Provenance } from '../provenance'
import { flowValues } from './mkItemReport'
import { QIO_PERIOD, type ItemEvaluation } from './mkItems'
import type { QioEvaluation, QioPort } from './mkQio'

export { QIO } from './mkQio'

const number = (v: number): string => v.toLocaleString('ja-JP', { maximumFractionDigits: 2 })
const moving = (p: QioPort): boolean => p.kind === 'importer' || p.kind === 'exporter'

export function qioAssumptions({ ports, frequencies }: QioEvaluation, log: AssumptionLog): void {
  for (const p of ports) {
    if (p.frequency === null || !moving(p)) continue
    if (p.kind === 'exporter') log.add('QIO に始めから入っている物は、設計図から分からない。搬入機が吸い込む物だけを、行き先に出した', p.pos)
    if (frequencies.get(p.frequency)!.drives === 0) log.add('同じ周波数の QIO の記憶装置が設計図にないので、ほかの場所にあり、空きがあるとみなした', p.pos)
  }
}

export const qioIssues = ({ ports, frequencies }: QioEvaluation): CalcIssue[] =>
  ports.flatMap((p) => {
    const warn = (message: string): CalcIssue[] => [{ pos: p.pos, message, severity: 'warning' }]
    if (p.frequency === null) return warn('QIO の周波数が選ばれていないので、動きません。画面を開いて、周波数を選んでください。')
    if (moving(p) && p.filters === 0 && !p.rest) return warn(`QIO の${p.kind === 'importer' ? '搬入機' : '搬出機'}に決まりがなく、決まりなしで動かす設定も切ってあるので、何も動かしません。どちらかを設定してください。`)
    const f = frequencies.get(p.frequency)!
    return p.kind === 'importer' && f.drives > 0 && f.stored >= f.count ? warn('QIO の記憶装置がいっぱいなので、吸い込めません。記憶装置を増やしてください。') : []
  })

export const qioProbes = ({ qio: { ports, frequencies }, flows }: ItemEvaluation, source: Provenance): CalcProbe[] =>
  ports.map((p) => {
    const f = p.frequency === null ? null : frequencies.get(p.frequency)!
    return {
      pos: p.pos,
      values: [
        { label: 'QIO の周波数', value: resolved(f?.name ?? 'なし', 'blueprint') },
        ...(f && f.drives > 0 ? [{ label: 'QIO に入る数', value: resolved(`${number(f.count)} 個、${number(f.types)} 種類`, 'builtin') }, { label: 'QIO に入っている数', value: resolved(`${number(f.stored)} 個、${number(f.storedTypes)} 種類`, 'blueprint') }] : []),
        ...(moving(p) ? [{ label: '決まり', value: resolved(p.filters > 0 ? `${p.filters} 個` : p.rest ? 'なし。どの物も動かす' : 'なし', 'blueprint') }, { label: '1 回に動かす種類', value: resolved(`${p.types} 種類まで`, source) }] : []),
        ...(p.kind === 'exporter' ? [{ label: '出す速さ', value: resolved(`${number((p.amount * 20) / QIO_PERIOD)} 個/秒まで`, source) }] : []),
        ...flows.flatMap((w) => (w.importer?.join() === p.pos.join() ? flowValues(w, source) : [])),
        ...(p.kind === 'redstone_adapter' ? [{ label: '信号を出す条件', value: resolved(p.signal ? `${p.signal.item} が ${number(p.signal.count)} 個以上` : 'なし', 'blueprint') }] : []),
      ],
    }
  })
