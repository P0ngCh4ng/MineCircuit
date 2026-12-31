// 物の入れ物を足す Mod の計算プラグイン（docs/containers.md。#456）。
// 出すのは、枠の数・空き・中身と、消える物や足りない物の知らせ。

import type { Blueprint } from '../../domain/blueprint'
import type { Vec3 } from '../../domain/vec3'
import { AssumptionLog } from '../assumptionLog'
import type { CalcContext, CalcIssue, CalcPlugin, CalcProbe, CalcResult, CalcSummaryItem } from '../calcPlugin'
import { resolved } from '../provenance'
import { findContainers, loadTableConfig, PACKAGE, PACKAGE_MAKER, PACKAGE_SLOTS, PROJECT_TABLE, readPackage, type Container, type StoredItem } from './ctContainers'

export const CT_PLUGIN_ID = 'containers'
export const CT_NAMESPACES = ['reinfchest', 'packages', 'projecttable'] as const
/** 並べる物の種類の数 */
const NAMED = 8
/** パッケージ製造台の枠（CT-MAKER-SLOTS） */
const MAKER_SLOTS = ['外側のブロック', '内側のブロック', '染料', '銅インゴット', 'できたパッケージ'] as const

export function containersPlugin(): CalcPlugin {
  return { id: CT_PLUGIN_ID, label: '物の入れ物', portKinds: [], supports: (bp) => CT_NAMESPACES.some((ns) => bp.namespaces.has(ns)), run: runContainers }
}

const amount = (n: number): string => `${n.toLocaleString('ja-JP')} 個`
const nameOf = (i: { id: string; tagged: boolean }): string => `${i.id}${i.tagged ? '（データ付き）' : ''}`

/** 物ごとの数。多い順 */
function contents(items: readonly StoredItem[]): string {
  const total = new Map<string, number>()
  for (const i of items) total.set(nameOf(i), (total.get(nameOf(i)) ?? 0) + i.count)
  if (total.size === 0) return 'なし'
  const list = [...total].sort((a, b) => b[1] - a[1])
  return [...list.slice(0, NAMED).map(([id, n]) => `${id} ${amount(n)}`), ...(list.length > NAMED ? [`ほか ${list.length - NAMED} 種類`] : [])].join('、')
}

const same = (a: Vec3, b: Vec3): boolean => a.join() === b.join()

export async function runContainers(bp: Blueprint, ctx: CalcContext): Promise<CalcResult> {
  const config = await loadTableConfig(ctx.pack)
  const log = new AssumptionLog()
  const issues: CalcIssue[] = []
  const probes: CalcProbe[] = []
  const summary: CalcSummaryItem[] = []
  const found = findContainers(bp, config)
  const value = (label: string, text: string, source: 'blueprint' | 'builtin' | 'modpack' = 'blueprint'): CalcSummaryItem => ({ label, value: resolved(text, source) })
  const slots = (label: string, size: number, items: readonly StoredItem[], source: 'builtin' | 'modpack'): CalcSummaryItem => value(label, `${size} 枠（空き ${size - items.length} 枠）`, source)

  const chest = (c: Container): CalcSummaryItem[] => {
    const other = found.find((o) => c.partner !== null && same(o.pos, c.partner))
    const items = [...c.items, ...(other?.items ?? [])]
    return [slots(other ? '大きいチェストの枠' : '枠', c.size * (other ? 2 : 1), items, 'builtin'), value('中身', contents(items))]
  }
  const parcel = (c: Container): CalcSummaryItem[] => {
    const p = readPackage(bp, c.pos)
    if (p.saved > p.capacity) issues.push({ pos: c.pos, severity: 'error', message: `パッケージに、入る数（${amount(p.capacity)}）より多い ${amount(p.saved)}が入っています。置くと、超えた ${amount(p.saved - p.capacity)}は消えます。${amount(p.capacity)}以下に減らしてください。` })
    log.add('パッケージに入る数は、物が 64 個まで重なるとみなした。重なる数が少ない物では、入る数も減る')
    return [
      value('枠', `${PACKAGE_SLOTS} 枠`, 'builtin'),
      value('中身', p.item ? `${nameOf(p.item)} ${amount(p.saved)} / ${amount(p.capacity)}` : `空き（1 種類だけ、${amount(p.capacity)}まで入る）`),
      ...(!p.item && p.sticky ? [value('覚えている物', nameOf(p.sticky))] : []),
    ]
  }
  const maker = (c: Container): CalcSummaryItem[] => {
    const at = (slot: number): StoredItem | undefined => c.items.find((i) => i.slot === slot)
    const missing = MAKER_SLOTS.slice(0, 4).filter((_, slot) => !at(slot))
    const times = Math.min(...[0, 1, 2, 3].map((slot) => at(slot)?.count ?? 0))
    return [
      ...MAKER_SLOTS.map((label, slot) => value(label, at(slot) ? `${nameOf(at(slot)!)} ${amount(at(slot)!.count)}` : 'なし')),
      value('赤石の信号が入ると', missing.length > 0 ? `何もできない（足りない物: ${missing.join('、')}）` : `1 個できる（材料は ${times} 回分）`),
    ]
  }
  const table = (c: Container): CalcSummaryItem[] => {
    const source = config.fromPack ? 'modpack' : 'builtin'
    if (!config.fromPack) log.add('Project Table の設定ファイルがないので、枠の数は Mod の初期値で計算した')
    const grid = c.items.filter((i) => i.slot < 9)
    const rest = c.items.filter((i) => i.slot >= 9)
    return [slots('入れ物の枠', c.size - 9, rest, source), value('中身', contents(rest)), value('作業台の枠の物', contents(grid)), value('ホッパーなどでの出し入れ', config.open ? 'できる' : '設定でできない', source)]
  }

  const kinds: Readonly<Record<string, (c: Container) => CalcSummaryItem[]>> = { [PACKAGE]: parcel, [PACKAGE_MAKER]: maker, [PROJECT_TABLE]: table }
  for (const c of found) probes.push({ pos: c.pos, values: (kinds[c.id] ?? chest)(c) })
  if (found.length > 0) summary.push(value('入れ物', `${found.length} 個`))
  return { summary, issues, probes, assumptions: log.list() }
}
