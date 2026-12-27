// Custom Machinery の機械の計算プラグイン（docs/custom-machinery.md。#363）。
// 機械ごとに、周りの条件に合うレシピ・処理時間・使うものとできるものを出す。
// 応力は Create の計算に入れ（machineKinetics.ts）、ここでは先に走ったプラグインの回転数を使う。

import type { Blueprint } from '../../domain/blueprint'
import { AssumptionLog } from '../assumptionLog'
import type { CalcContext, CalcIssue, CalcModpack, CalcPlugin, CalcProbe, CalcResult, CalcSummaryItem, EarlierResult } from '../calcPlugin'
import { resolved } from '../provenance'
import { markUnverified } from '../unverified'
import type { MachineFlow, MachineRecipeSpec } from './machineRecipe'
import { CM_NAMESPACE, loadMachines, speedReached, type Machine, type RecipeProblem } from './machines'

export const CUSTOM_MACHINERY_PLUGIN_ID = 'custommachinery'

/** 問題の文に並べる、違うマスの数 */
const LISTED_CELLS = 5
/** 値に並べるレシピの数 */
const LISTED_RECIPES = 6
const TICKS_PER_SECOND = 20
/** Fabric の液体の単位。1 mB = 81 droplet */
const DROPLETS_PER_MB = 81

export function customMachineryPlugin(): CalcPlugin {
  return {
    id: CUSTOM_MACHINERY_PLUGIN_ID,
    label: 'Custom Machinery の機械',
    portKinds: [],
    supports: (bp: Blueprint, _pack: CalcModpack | null) => bp.namespaces.has(CM_NAMESPACE),
    run: runCustomMachinery,
  }
}

/** 先に走ったプラグインの回転数。過負荷は 0。回るブロックでなければ null */
function rotationAt(earlier: readonly EarlierResult[], machine: Machine): number | null {
  const key = machine.pos.join(',')
  for (const e of earlier) {
    const r = e.result.rotations?.find((x) => x.pos.join(',') === key)
    if (r) return r.overloaded ? 0 : r.rpm
  }
  return null
}

function number(value: number): string {
  return value.toLocaleString('en-US', { maximumFractionDigits: 2 })
}

/** 液体の単位（CM-FLUID-UNIT）。Fabric（`config/fabric/` がある）は droplet、ほかは mB */
async function fluidUnit(pack: CalcModpack | null): Promise<number> {
  try {
    return ((await pack?.list?.('config/')) ?? []).includes('fabric/') ? DROPLETS_PER_MB : 1
  } catch {
    // config/ がない Modpack もある
    return 1
  }
}

function flowText(f: MachineFlow, perMb: number): string {
  const chance = f.chance < 1 ? `（${number(f.chance * 100)}%）` : ''
  switch (f.kind) {
    case 'item':
      return `${f.id} ${number(f.amount)} 個${chance}`
    case 'fluid':
      return `${f.id} ${number(f.amount / perMb)} mB${chance}`
    case 'energy':
      return `電気 ${number(f.amount)} E${chance}`
  }
}

function flowsText(flows: readonly MachineFlow[], perMb: number): string {
  return flows.length === 0 ? 'なし' : flows.map((f) => flowText(f, perMb)).join('・')
}

/** 毎秒の量（CM-TIME）。確率も掛ける */
function perSecond(flows: readonly MachineFlow[], ticks: number): MachineFlow[] {
  return flows.map((f) => ({ ...f, amount: (f.amount * f.chance * TICKS_PER_SECOND) / ticks, chance: 1 }))
}

function recipeText(r: MachineRecipeSpec, perMb: number): string {
  const stress = [
    ...(r.requires ? [`応力 ${number(r.requires.stress)} SU/RPM（${number(r.requires.speed)} RPM 以上）`] : []),
    ...(r.inputs.length > 0 || !r.requires ? [flowsText(r.inputs, perMb)] : []),
  ].join('・')
  const made = [
    ...(r.produces ? [`回転 ${number(r.produces.speed)} RPM・${number(Math.abs(r.produces.speed) * r.produces.stress)} SU`] : []),
    ...(r.outputs.length > 0 || !r.produces ? [flowsText(r.outputs, perMb)] : []),
  ].join('・')
  const rates = [
    ...(r.inputs.length > 0 ? [`使う量 ${flowsText(perSecond(r.inputs, r.ticks), perMb)}`] : []),
    ...(r.outputs.length > 0 ? [`できる量 ${flowsText(perSecond(r.outputs, r.ticks), perMb)}`] : []),
  ]
  return `${stress} → ${made}。1 回 ${number(r.ticks / TICKS_PER_SECOND)} 秒${rates.length > 0 ? `（毎秒：${rates.join('、')}）` : ''}`
}

/** 材料とできる物が同じレシピを1つにする。形や回転数だけが違うものは、先に試すものを残す */
function distinct(recipes: readonly MachineRecipeSpec[]): MachineRecipeSpec[] {
  const seen = new Set<string>()
  return recipes.filter((r) => {
    const key = JSON.stringify([r.inputs.map((f) => [f.kind, f.id]), r.outputs.map((f) => [f.kind, f.id]), r.produces])
    if (seen.has(key)) return false
    seen.add(key)
    return true
  })
}

function structureIssue(machine: Machine, problem: RecipeProblem): CalcIssue {
  const cells = problem.mismatches.map((m) => m.pos)
  const listed = problem.mismatches.slice(0, LISTED_CELLS).map((m) => {
    const actual = m.outside ? '設計図の外' : (m.actual ?? '空き')
    return `(${m.pos.join(', ')}) は ${m.expected} が要る（今は ${actual}）`
  })
  const rest = problem.mismatches.length - listed.length
  const parts = [
    ...(listed.length > 0 ? [`一番近い形と違う所が ${problem.mismatches.length} か所あります。${listed.join('、')}${rest > 0 ? `、ほか ${rest} か所` : ''}`] : []),
    ...problem.blocks.map((b) => b.message),
  ]
  return {
    pos: machine.pos,
    severity: 'warning',
    message: `${machine.id} の周りが、どのレシピの条件にも合わないので動きません。${parts.join('。')}`,
    positions: [machine.pos, ...cells, ...problem.blocks.flatMap((b) => b.positions)],
  }
}

/** 画面に数を出す規則のうち、ゲームの値とまだ比べていないもの。tests/verification/ruleEffects.test.ts が一覧と合うかを調べる */
export const CUSTOM_MACHINERY_UNVERIFIED: ReadonlySet<string> = new Set(['CM-TIME'])

/** レシピの時間と毎秒の量を書いた値 */
function timed(item: CalcSummaryItem): CalcSummaryItem {
  return markUnverified(item, ['CM-TIME'], CUSTOM_MACHINERY_UNVERIFIED)
}

/** 機械1台の結果 */
interface MachineReport {
  readonly state: string
  readonly works: boolean
  readonly recipes: readonly MachineRecipeSpec[]
  readonly issue: CalcIssue | null
}

function report(machine: Machine, check: ReturnType<Awaited<ReturnType<typeof loadMachines>>['check']>, rpm: number | null): MachineReport {
  if (machine.recipes.length === 0) return { state: 'レシピが見つからない', works: false, recipes: [], issue: null }
  if (check.closest) return { state: '周りの条件が合わないので動かない', works: false, recipes: [], issue: structureIssue(machine, check.closest) }
  const reached = check.usable.filter((r) => speedReached(r.requires, rpm))
  if (reached.length > 0) return { state: '材料があれば動く', works: true, recipes: distinct(reached), issue: null }
  const needed = Math.min(...check.usable.map((r) => Math.trunc(r.requires!.speed)))
  const message = `${machine.id} の回転数が足りないので動きません（今は ${number(Math.abs(rpm ?? 0))} RPM。${number(needed)} RPM 以上が必要）`
  return { state: '回転数が足りないので動かない', works: false, recipes: distinct(check.usable), issue: { pos: machine.pos, severity: 'warning', message } }
}

export async function runCustomMachinery(bp: Blueprint, ctx: CalcContext): Promise<CalcResult> {
  const log = new AssumptionLog()
  const set = await loadMachines(bp, ctx.pack)
  if (!ctx.pack) log.add('Modpack がないので、Custom Machinery の機械の中身は分からない')
  else if (set.machines.length > 0 && !set.book) log.add('Modpack のレシピを読めなかったので、Custom Machinery の機械のレシピは分からない')
  const perMb = await fluidUnit(ctx.pack)
  const issues: CalcIssue[] = []
  const probes: CalcProbe[] = []
  const rows: CalcSummaryItem[] = []
  let working = 0
  for (const machine of set.machines) {
    if (machine.id === null) {
      log.add('機械の生データに machineID がないので、どの機械か分からない', machine.pos)
      continue
    }
    if (!set.book) {
      probes.push({ pos: machine.pos, values: [{ label: '機械', value: resolved(machine.id, 'blueprint') }] })
      continue
    }
    if (!machine.definition) {
      issues.push({ pos: machine.pos, severity: 'warning', message: `機械「${machine.id}」の定義が Modpack にありません。この Modpack では動きません` })
    }
    const r = report(machine, set.check(machine), rotationAt(ctx.earlier ?? [], machine))
    if (r.works) working++
    if (r.issue) issues.push(r.issue)
    const others = [...new Set(r.recipes.flatMap((x) => x.others))]
    if (others.length > 0) log.add(`${machine.id} のレシピの条件のうち、確かめないものは満たしているとみなした：${others.join('、')}`, machine.pos)
    const shown = r.recipes.slice(0, LISTED_RECIPES)
    const values: CalcSummaryItem[] = [
      { label: '機械', value: resolved(machine.id, 'blueprint') },
      { label: '状態', value: resolved(r.state, 'modpack') },
      ...shown.map((x, i) =>
        timed({ label: r.recipes.length > 1 ? `レシピ ${i + 1}` : 'レシピ', value: resolved(recipeText(x, perMb), 'modpack') }),
      ),
      ...(r.recipes.length > shown.length ? [{ label: 'ほかのレシピ', value: resolved(`${r.recipes.length - shown.length} 件`, 'modpack') }] : []),
    ]
    probes.push({ pos: machine.pos, values })
    rows.push(
      r.recipes.length === 1 && r.works
        ? timed({ label: machine.id, value: resolved(recipeText(r.recipes[0]!, perMb), 'modpack'), pos: machine.pos })
        : { label: machine.id, value: resolved(r.state, 'modpack'), pos: machine.pos },
    )
  }
  const summary: CalcSummaryItem[] =
    rows.length > 0 ? [{ label: '機械', value: resolved(`${rows.length} 台（周りの条件が合うもの ${working}）`, 'modpack') }, ...rows] : []
  return { summary, issues, assumptions: log.list(), probes }
}
