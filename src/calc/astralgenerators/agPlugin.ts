// Astral Generators の計算プラグイン（docs/astral-generators.md。#446）。
// 出すのは、組み立ての誤り、ボイラーと蒸気タービンの 1 tick の量、組立機の時間、レゾリスで届く相手。

import type { Blueprint } from '../../domain/blueprint'
import { directionVector, DIRECTIONS, isDirection, oppositeDirection } from '../../domain/direction'
import type { RawNbt } from '../../domain/nbt'
import { addVec3, type Vec3 } from '../../domain/vec3'
import type { RecipeBook } from '../../io/modpack/recipes'
import { AssumptionLog } from '../assumptionLog'
import type { CalcContext, CalcIssue, CalcPlugin, CalcProbe, CalcResult, CalcSummaryItem } from '../calcPlugin'
import { nbtNumber } from '../nbtValues'
import { resolved } from '../provenance'
import { assemblerRecipe, boilerRate, turbineRate } from './agMachines'
import { readResolith, resolithOrigin, resolithTargets, type ResolithNode } from './agResolith'
import { PORT_LABELS, readStructure, type Port, type PortKind, type StructureKind } from './agShapes'
import { receives } from './agTransport'
import { loadAgValues, type AgValues } from './agValues'

export const AG_PLUGIN_ID = 'astral-generators'
const CONTROLLERS: Readonly<Record<string, { readonly kind: StructureKind; readonly label: string }>> = {
  boiler_controller: { kind: 'boiler', label: 'ボイラー' },
  steam_turbine_controller: { kind: 'turbine', label: '蒸気タービン' },
}

export function astralGeneratorsPlugin(): CalcPlugin {
  return {
    id: AG_PLUGIN_ID,
    label: 'Astral Generators の機械',
    portKinds: [],
    supports: (bp) => bp.namespaces.has('astralgenerators') && machines(bp).length > 0,
    run: runAstralGenerators,
  }
}

interface Machine {
  readonly pos: Vec3
  readonly name: string
  readonly facing: string
  readonly data: RawNbt | null
}

function machines(bp: Blueprint): Machine[] {
  const list: Machine[] = []
  for (const region of bp.regions) {
    region.forEachBlock((x, y, z, state, data) => {
      const name = state.id.path
      const pos = addVec3([x, y, z], region.offset)
      if (state.id.namespace !== 'astralgenerators' || !(name in CONTROLLERS || name === 'assembler' || readResolith(pos, name, null))) return
      // 重なる位置は、先のリージョンだけを使う
      if (bp.locate(pos)?.region === region) list.push({ pos, name, facing: state.properties.facing ?? 'north', data })
    })
  }
  return list
}

const DROPLETS_PER_MB = 81
const TICKS_PER_SECOND = 20
const number = (v: number): string => v.toLocaleString('ja-JP', { maximumFractionDigits: 2 })
/** 1 tick の droplet を、1 秒の mB にして書く */
const flow = (droplets: number): string => `${number((droplets / DROPLETS_PER_MB) * TICKS_PER_SECOND)} mB/秒`

class Report {
  readonly issues: CalcIssue[] = []
  readonly probes: CalcProbe[] = []
  readonly log = new AssumptionLog()
  readonly total = { steamMade: 0, steamUsed: 0, energy: 0, boilers: 0, turbines: 0 }

  constructor(
    readonly bp: Blueprint,
    readonly values: AgValues,
    readonly book: RecipeBook | null,
  ) {}

  value(label: string, text: string): CalcSummaryItem {
    return { label, value: resolved(text, this.values.source) }
  }

  issue(positions: readonly Vec3[], message: string, severity?: CalcIssue['severity']): void {
    this.issues.push({ pos: positions[0]!, message, ...(severity ? { severity } : {}), ...(positions.length > 1 ? { positions } : {}) })
  }
}

export async function runAstralGenerators(bp: Blueprint, ctx: CalcContext): Promise<CalcResult> {
  const report = new Report(bp, await loadAgValues(ctx.pack), (await ctx.pack?.recipeBook?.()) ?? null)
  if (report.values.note) report.log.add(report.values.note)
  const list = machines(bp)
  const owners = new Map<string, Vec3[]>()
  for (const m of list) {
    if (m.name in CONTROLLERS) structure(report, m, owners)
    else if (m.name === 'assembler') assembler(report, m)
  }
  for (const [port, users] of owners) {
    if (users.length > 1) report.issue([port.split(',').map(Number) as unknown as Vec3, ...users], '1 つの口を、2 つの機械で使っています。口は先に組み上がった機械だけにつながり、もう 1 つは組み上がりません。')
  }
  resolith(report, list.flatMap((m) => readResolith(m.pos, m.name, m.data) ?? []))
  const { total } = report
  return {
    summary: [
      ...(total.boilers > 0 ? [report.value('ボイラーが作る蒸気', flow(total.steamMade))] : []),
      ...(total.turbines > 0 ? [report.value('蒸気タービンが使う蒸気', flow(total.steamUsed)), report.value('蒸気タービンが作る電気', `${number(total.energy)} E/t`)] : []),
    ],
    issues: report.issues,
    assumptions: report.log.list(),
    probes: report.probes,
  }
}

/** 止めてあるか（AG-SWITCH）。0 が「動かす」 */
const stopped = (m: Machine): boolean => (nbtNumber(m.data, 'isEnabled') ?? 0) !== 0

function structure(r: Report, m: Machine, owners: Map<string, Vec3[]>): void {
  const { kind, label } = CONTROLLERS[m.name]!
  const s = readStructure(r.bp, m.pos, m.facing, kind)
  for (const p of s.ports) owners.set(p.pos.join(), [...(owners.get(p.pos.join()) ?? []), m.pos])
  if (s.problems.length > 0) {
    const counts = new Map<string, number>()
    for (const p of s.problems) counts.set(p.wants, (counts.get(p.wants) ?? 0) + 1)
    r.issue([m.pos, ...s.problems.map((p) => p.pos)], `${label}の形ができていません。足りないブロック：${[...counts].map(([wants, n]) => `${wants} ${n} 個`).join('、')}。`)
    return
  }
  if (s.missing.length > 0) {
    r.issue([m.pos], `${label}に${s.missing.map((k) => PORT_LABELS[k]).join('・')}がありません。形はできていますが、動きません。`)
    return
  }
  const same = s.ports.filter((p) => s.ports.some((q) => q !== p && q.kind === p.kind))
  if (same.length > 0) r.issue([m.pos, ...same.map((p) => p.pos)], `${label}に同じ種類の口が 2 つ以上あります。使われるのは 1 つだけで、どれになるかは分かりません。`, 'warning')
  for (const p of s.ports) autoExport(r, p)
  if (stopped(m)) {
    r.issue([m.pos], `${label}は、画面のボタンで止めてあります。`, 'warning')
    return
  }
  const size = (k: PortKind): number => Math.min(...s.ports.filter((p: Port) => p.kind === k).map((p) => p.size))
  if (kind === 'boiler') boiler(r, m, size)
  else turbine(r, m, size)
}

/** 口は、1 つの隣へ送ったあと、次の隣へ送ろうとして例外を出す。自動で送る設定は、0 が「送る」（AG-PORT-EXPORT） */
function autoExport(r: Report, { pos, kind }: Port): void {
  const data = r.bp.blockEntityAt(pos)
  if ((kind !== 'energyOutput' && kind !== 'fluidOutput') || !data || (nbtNumber(data, 'autoExport') ?? 0) !== 0) return
  const around = DIRECTIONS.map((d) => addVec3(pos, directionVector(d))).filter((p) => {
    const state = r.bp.get(p)
    return state !== null && receives(kind, state)
  })
  if (around.length < 2) return
  const what = kind === 'energyOutput' ? '電気' : '液体'
  r.issue([pos, ...around], `${PORT_LABELS[kind]}の隣に、${what}を受けるブロックが 2 つ以上あります。この Mod の誤りで、送るときに例外が出て、口が止まるかゲームが落ちます。受けるブロックを 1 つにしてください。`)
}

function boiler(r: Report, m: Machine, size: (k: PortKind) => number): void {
  const rate = boilerRate(r.values, size('fluidInput'), size('fluidOutput'))
  r.total.boilers++
  r.total.steamMade += rate.steam
  if (rate.steam === 0) r.issue([m.pos], '設定では、ボイラーの熱が水の沸く熱まで上がらないか、使う水が 0 です。蒸気を作れません。')
  r.log.add('ボイラーに水と燃料が足りるだけ届き、作った蒸気が全部運び出されるとみなした')
  r.probes.push({
    pos: m.pos,
    values: [
      r.value('作る蒸気', flow(rate.steam)),
      r.value('使う水', flow(rate.water)),
      r.value('燃料 1 個の時間', '石炭の仲間 80 秒、丸太 40 秒、板材 20 秒'),
      r.value('熱が上がりきるまで', '30 秒'),
    ],
  })
}

function turbine(r: Report, m: Machine, size: (k: PortKind) => number): void {
  const rate = turbineRate(r.values, size('fluidInput'), size('energyOutput'))
  r.total.turbines++
  r.total.steamUsed += rate.steam
  r.total.energy += rate.energy
  r.log.add('蒸気タービンに蒸気が足りるだけ届き、作った電気が全部運び出されるとみなした')
  r.probes.push({ pos: m.pos, values: [r.value('作る電気（平均）', `${number(rate.energy)} E/t`), r.value('使う蒸気（平均）', flow(rate.steam)), r.value('出る水', flow(Math.min(Math.trunc(r.values.get('maxSteamIntake')), size('fluidOutput'))))] })
}

const ASSEMBLER_PROBLEMS = {
  noBook: 'Modpack のレシピがないので、分からない',
  empty: '材料が入っていない',
  noRecipe: '入っている物と液体に合うレシピがない',
} as const

function assembler(r: Report, m: Machine): void {
  if (stopped(m)) return r.issue([m.pos], '組立機は、画面のボタンで止めてあります。', 'warning')
  const found = assemblerRecipe(m.data, r.book)
  if ('problem' in found) return void r.probes.push({ pos: m.pos, values: [r.value('動き', ASSEMBLER_PROBLEMS[found.problem])] })
  const { recipe } = found
  if (found.uncertain) r.log.add(`材料に合うレシピが2つ以上あり、ゲームがどれを使うか分からない。${recipe.id} とみなした`, m.pos)
  r.log.add('組立機に電気が足りるだけ届くとみなした。途中で足りなくなると、進みは 0 に戻る')
  // 材料を取る tick が 1 つ要る（AG-ASSEMBLER-TIME）
  const seconds = (recipe.duration + 1) / TICKS_PER_SECOND
  r.probes.push({ pos: m.pos, values: [r.value('レシピ', recipe.id), r.value('1 回の時間', `${number(seconds)} 秒`), r.value('使う電気', `${number(recipe.powered!.power)} E/t`)] })
}

export const RESOLITH_MESSAGE =
  'レゾリスのつながりは、保存した場所の座標で記録されています。別の場所に置くと、つながりが元の場所を指したままになります。置いたあとにつなぎ直してください。'

function resolith(r: Report, nodes: readonly ResolithNode[]): void {
  const linked = nodes.filter((n) => n.links.length > 0)
  if (linked.length > 0) r.issue(linked.map((n) => n.pos), RESOLITH_MESSAGE, 'warning')
  for (const [sender, targets] of resolithTargets(nodes, resolithOrigin(nodes))) {
    const facing = r.bp.get(sender.pos)?.properties.facing ?? 'down'
    const source = isDirection(facing) ? addVec3(sender.pos, directionVector(oppositeDirection(facing))) : sender.pos
    r.probes.push({
      pos: sender.pos,
      values: [
        r.value('送る量の上限', `${number(r.values.get(`${sender.tier}TransceiverTransferRate`))} E/t`),
        r.value('電気を取り出すブロック', r.bp.get(source)?.id.toString() ?? 'なし'),
        r.value('届く受け手', targets.length > 0 ? targets.map((t) => t.pos.join(', ')).join(' / ') : 'なし'),
      ],
    })
  }
}

