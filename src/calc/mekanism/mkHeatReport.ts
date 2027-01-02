// 熱の結果を、画面に出す形にする（docs/mekanism.md「熱」）。

import type { AssumptionLog } from '../assumptionLog'
import type { CalcIssue, CalcProbe, CalcSummaryItem } from '../calcPlugin'
import type { Vec3 } from '../../domain/vec3'
import { resolved, type Provenance } from '../provenance'
import type { HeatEvaluation, HeatNode } from './mkHeat'

const number = (v: number): string => v.toLocaleString('ja-JP', { maximumFractionDigits: 1 })
const kelvin = (n: HeatNode): string => `${number(n.temperature)} K`
/** 熱の入る組だけを出す */
const warm = (h: HeatEvaluation): readonly (readonly HeatNode[])[] => h.groups.filter((g) => g.some((n) => n.input > 0) && (g.length > 1 || g[0]!.id !== 'heat_generator'))
const total = (g: readonly HeatNode[]): number => g.reduce((s, n) => s + n.input, 0)
const isHeater = (n: HeatNode): boolean => n.id.endsWith('_heater')

export function heatAssumptions(h: HeatEvaluation, log: AssumptionLog): void {
  for (const pos of h.open) log.add('量子もつれ転送装置へ流れる熱は、まだ計算していない。温度は、流れないときの値', pos)
  for (const n of h.at.values()) if (isHeater(n) && n.input > 0) log.add('加熱器と熱の導体の温度は、つり合ったあとの値とした。つり合うまで数分かかることがある', n.pos)
}

export function heatIssues(h: HeatEvaluation): CalcIssue[] {
  const open = new Set(h.open.map((p) => p.join()))
  return h.groups.flatMap((g): CalcIssue[] => {
    const heaters = g.filter(isHeater)
    const cold = heaters.filter((n) => n.id === 'fuelwood_heater' && n.input === 0).map((n): CalcIssue => ({ pos: n.pos, message: '燃料がないので、熱を作りません。燃料を入れてください。', severity: 'warning' }))
    const used = g.some((n) => n.id === 'heat_generator' || h.senders.has(n.pos.join()) || open.has(n.pos.join()))
    if (used || !heaters.some((n) => n.input > 0)) return cold
    return [...cold, { pos: heaters[0]!.pos, positions: heaters.map((n) => n.pos), message: '作った熱を使うブロックがつながっていません。熱の発電機などを、隣か熱の導体の先に置いてください。', severity: 'warning' }]
  })
}

export const heatSummary = (h: HeatEvaluation, source: Provenance): CalcSummaryItem[] =>
  warm(h).map((g, i) => ({ label: `Mekanism の熱 ${i + 1}`, value: resolved(`1 tick に ${number(total(g))} / 一番高い温度 ${number(Math.max(...g.map((n) => n.temperature)))} K`, source), pos: g[0]!.pos, network: true }))

export function heatValues(h: HeatEvaluation, pos: Vec3, source: Provenance): CalcSummaryItem[] {
  const n = h.at.get(pos.join())
  if (!n) return []
  return [...(n.input > 0 ? [{ label: '1 tick に受ける熱', value: resolved(number(n.input), source) }] : []), { label: 'つり合ったあとの温度', value: resolved(kelvin(n), source) }]
}

/** 導体と薪の加熱器の値。電気を使うブロックの値は、電気の値と一緒に出す */
export const heatProbes = (h: HeatEvaluation, first: number, source: Provenance): CalcProbe[] =>
  h.groups.flatMap((g, i) => g.flatMap((n) => (n.id === 'heat_generator' || n.id === 'resistive_heater' ? [] : [{ pos: n.pos, network: first + i, values: heatValues(h, n.pos, source) }])))
