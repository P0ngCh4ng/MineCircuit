// Extended Drawers の計算プラグイン（docs/extended-drawers.md。#453）。
// 出すのは、枠ごとの物と入る数、つながったドロワー全体の物、入れられない・あふれる枠の知らせ。

import type { Blueprint } from '../../domain/blueprint'
import type { Vec3 } from '../../domain/vec3'
import { AssumptionLog } from '../assumptionLog'
import type { CalcContext, CalcIssue, CalcPlugin, CalcProbe, CalcResult, CalcSummaryItem } from '../calcPlugin'
import { resolved } from '../provenance'
import { drawerNetworks, ED_NAMESPACE, isNested, loadDrawerConfig, type DrawerNetwork, type DrawerSlot, type ShadowDrawer } from './edNetwork'

export const ED_PLUGIN_ID = 'extended-drawers'
/** まとめに名前を並べる数 */
const NAMED = 8
/** 枠の場所の名前。枠の数 → 正面から見た並び（ED-SLOTS） */
const PLACES: Readonly<Record<number, readonly string[]>> = { 1: ['中身'], 2: ['左の枠', '右の枠'], 4: ['左上の枠', '右上の枠', '左下の枠', '右下の枠'] }

export function extendedDrawersPlugin(): CalcPlugin {
  return { id: ED_PLUGIN_ID, label: 'Extended Drawers', portKinds: [], supports: (bp) => bp.namespaces.has(ED_NAMESPACE), run: runExtendedDrawers }
}

const count = (n: number): string => (n === Infinity ? '上限なし' : `${n.toLocaleString('ja-JP')} 個`)
const itemName = (s: { item: string | null; tagged: boolean }): string => `${s.item}${s.tagged ? '（データ付き）' : ''}`

function slotText(s: DrawerSlot): string {
  const marks = [...(s.locked ? ['固定'] : []), ...(s.voiding ? ['あふれた物は消える'] : []), ...(s.upgrade ? [`強化 ${s.upgrade}`] : [])]
  const text = s.item === null ? `空き（${count(s.capacity)}まで入る）` : `${itemName(s)} ${count(s.amount)} / ${count(s.capacity)}`
  return [text, ...marks].join('・')
}

/** 物ごとの数。多い順 */
function contents(slots: readonly DrawerSlot[]): [string, number][] {
  const total = new Map<string, number>()
  for (const s of slots) if (s.item !== null) total.set(itemName(s), (total.get(itemName(s)) ?? 0) + s.amount)
  return [...total].sort((a, b) => b[1] - a[1])
}

function listText(list: readonly (readonly [string, number])[]): string {
  if (list.length === 0) return 'なし'
  const rest = list.length - NAMED
  return [...list.slice(0, NAMED).map(([id, n]) => `${id} ${count(n)}`), ...(rest > 0 ? [`ほか ${rest} 種類`] : [])].join('、')
}

const sameItem = (a: ShadowDrawer, b: DrawerSlot): boolean => a.item === b.item && a.tagged === b.tagged

export async function runExtendedDrawers(bp: Blueprint, ctx: CalcContext): Promise<CalcResult> {
  const config = await loadDrawerConfig(ctx.pack)
  const source = config.fromPack ? 'modpack' : 'builtin'
  const log = new AssumptionLog()
  const issues: CalcIssue[] = []
  const probes: CalcProbe[] = []
  const summary: CalcSummaryItem[] = []
  const value = (label: string, text: string): CalcSummaryItem => ({ label, value: resolved(text, source) })
  const warn = (pos: Vec3, message: string): void => void issues.push({ pos, severity: 'warning', message })
  if (!config.fromPack) log.add('Extended Drawers の設定ファイルがないので、枠に入る数は Mod の初期値で計算した')
  if (config.byStack) log.add('設定で、枠に入る数が物の重なる数で変わる。物ごとの重なる数は分からないので、64 個とみなした')

  drawerNetworks(bp, config).forEach((n: DrawerNetwork, index) => {
    const free = n.slots.filter((s) => s.item === null)
    const list = contents(n.slots)
    const total: CalcSummaryItem[] = [value('つながった枠', `${n.slots.length} 枠（空き ${free.length} 枠）`), value('つながった枠の物', listText(list))]
    const at = (pos: Vec3): string => pos.join(',')
    for (const pos of n.cells) {
      const own = n.slots.filter((s) => at(s.pos) === at(pos)).sort((a, b) => a.index - b.index)
      const shadow = n.shadows.find((s) => at(s.pos) === at(pos))
      const mine = own.map((s) => value(PLACES[own.length]![s.index]!, slotText(s)))
      if (shadow) {
        const same = n.slots.filter((s) => shadow.item !== null && sameItem(shadow, s))
        const amount = same.reduce((sum, s) => sum + s.amount, 0)
        mine.push(value('出し入れする物', shadow.item === null ? '決めていない' : `${itemName(shadow)} ${count(amount)}`))
        if (shadow.item === null) warn(pos, 'シャドウドロワーの物が決まっていないので、何も出し入れできません。物を持って正面を右クリックすると決まります。')
        else if (same.length === 0 && (free.length === 0 || isNested(shadow.item))) warn(pos, `シャドウドロワーの物（${itemName(shadow)}）の枠がつながった所になく、空いた枠もないので、出し入れできません。`)
      }
      probes.push({ pos, network: index, values: [...mine, ...total] })
      for (const s of own) {
        if (s.amount > s.capacity) issues.push({ pos, severity: 'error', message: `${PLACES[own.length]![s.index]}に、入る数（${count(s.capacity)}）より多い ${count(s.amount)}が入っています。ホッパーが同じ物を入れると、ゲームが落ちます。${count(s.capacity)}以下に減らしてください。` })
      }
    }
    if (n.slots.length === 0) for (const pos of n.controllers) warn(pos, 'アクセスポイントにつながったドロワーがないので、物を出し入れできません。')
    if (n.slots.length > 0) summary.push({ ...value(`ドロワーのまとまり ${summary.length + 1}`, `${n.slots.length} 枠（空き ${free.length} 枠）、${listText(list)}`), pos: n.slots[0]!.pos, network: true })
  })
  return { summary, issues, assumptions: log.list(), probes }
}
