// 溶岩が固まる所と、できるブロックの計算プラグイン（docs/cobblegen.md。#458）。
// CobbleGen がなくても、Minecraft の決まりで動く。

import type { Blueprint } from '../../domain/blueprint'
import { AssumptionLog } from '../assumptionLog'
import type { CalcContext, CalcIssue, CalcPlugin, CalcProbe, CalcResult, CalcSummaryItem } from '../calcPlugin'
import { resolved } from '../provenance'
import { dimensionsOf, heightsOf, loadHardenRules, outcomes, type HardenRules, type Outcome, type Surroundings } from './cgConfig'
import { findHardenSpots, type HardenSpot } from './cgSpots'

export const CG_PLUGIN_ID = 'cobblegen'
const DIMENSIONS: Readonly<Record<string, string>> = { 'minecraft:overworld': 'オーバーワールド', 'minecraft:the_nether': 'ネザー', 'minecraft:the_end': 'エンド' }

export function cobbleGenPlugin(): CalcPlugin {
  const LAVA = 'minecraft:lava'
  return { id: CG_PLUGIN_ID, label: '溶岩が固まる所', portKinds: [], supports: (bp) => bp.regions.some((r) => r.palette.some((s) => s.id.toString() === LAVA)), run: runCobbleGen }
}

const percent = (chance: number): string => `${Number((chance * 100).toFixed(1))}%`
const text = (list: readonly Outcome[] | null): string => (list ? list.map((o) => (o.chance === 1 ? o.id : `${o.id} ${percent(o.chance)}`)).join('、') : '固まらない')
const range = (from: number, to: number): string => (from === to ? `y=${from}` : from === -Infinity ? `y=${to} 以下` : to === Infinity ? `y=${from} 以上` : `y=${from}〜${to}`)

/** 高さとディメンションごとの答え。同じ答えはまとめる */
function rows(rules: HardenRules, s: Surroundings): { readonly label: string; readonly text: string }[] {
  const tables = new Map<string, string[]>()
  for (const dimension of dimensionsOf(rules)) {
    const steps: { from: number; to: number; text: string }[] = []
    for (const h of heightsOf(rules)) {
      const now = text(outcomes(rules, s, h.from === -Infinity ? h.to : h.from, dimension))
      const last = steps.at(-1)
      if (last?.text === now) last.to = h.to
      else steps.push({ ...h, text: now })
    }
    const name = JSON.stringify(steps.map((t) => [t.from === -Infinity && t.to === Infinity ? '' : range(t.from, t.to), t.text]))
    tables.set(name, [...(tables.get(name) ?? []), DIMENSIONS[dimension] ?? dimension])
  }
  return [...tables].flatMap(([table, names]) =>
    (JSON.parse(table) as [string, string][]).map(([heights, now]) => {
      const where = [...(tables.size > 1 ? [names.join('・')] : []), ...(heights ? [heights] : [])].join('、')
      return { label: `できるブロック${where ? `（${where}）` : ''}`, text: now }
    }),
  )
}

function hasBlock(bp: Blueprint, id: string): boolean {
  let found = false
  for (const r of bp.regions) r.forEachBlock((_x, _y, _z, state) => (found ||= state.id.toString() === id))
  return found
}

export async function runCobbleGen(bp: Blueprint, ctx: CalcContext): Promise<CalcResult> {
  const rules = await loadHardenRules(ctx.pack)
  const log = new AssumptionLog()
  for (const note of rules.notes) log.add(note)
  const source = rules.fromPack ? 'modpack' : 'builtin'
  const value = (label: string, now: string): CalcSummaryItem => ({ label, value: resolved(now, source) })
  const issues: CalcIssue[] = []
  const probes: CalcProbe[] = []
  // オーバーワールドで固まらず、設定で名前の出たほかのディメンションだけで固まる所も出す
  const spots = new Map<string, HardenSpot>()
  let cut = false
  for (const dimension of dimensionsOf(rules)) {
    const search = findHardenSpots(bp, rules, dimension)
    cut ||= search.cut
    for (const s of search.spots) if (!spots.has(s.pos.join())) spots.set(s.pos.join(), s)
  }
  let repeating = 0
  for (const { pos, around, now } of spots.values()) {
    const once = around.kind === 'source'
    const results = rows(rules, around)
    if (once) {
      const touched = around.water ? '水' : [...around.beside].join('・')
      issues.push({ pos, severity: 'warning', message: `溶岩の水源が${touched}に触れて固まり、溶岩がなくなります。続けて使うなら、触れないように離してください。` })
    } else repeating++
    probes.push({ pos, values: [value('溶岩が固まる', once ? '1 回だけ' : now === null ? '空いているので固まる' : '壊すと、また固まる'), ...results.map((r) => value(r.label, r.text))] })
  }
  if (spots.size > 0) {
    log.add('溶岩と水は、設計図の外からは入らず、ブロックは壊されるまで変わらないとみなした')
    if (heightsOf(rules).length > 1) log.add('できるブロックは、置いた高さで変わる。設計図からは高さが分からないので、高さごとに出した')
  }
  if (spots.size > 0 && ctx.pack?.hasNamespace('ad_astra')) log.add('Ad Astra が酸素のない場所とするディメンション（エンドなど）では、置いた水が消えることがある。計算では、水が残るとみなした')
  if (spots.size > 0 && hasBlock(bp, 'doodads:portable_nether')) {
    log.add('Doodads の portable_nether は、真上のマスの溶岩が流れる距離と速さを変える。計算では、変わらないとみなした')
  }
  if (cut) log.add('溶岩と水が多いので、固まる所を全部は調べていない')
  return { summary: repeating > 0 ? [value('溶岩が固まる所', `${repeating} か所`)] : [], issues, probes, assumptions: log.list() }
}
