// 物の入れ物を足す Mod の計算プラグイン（docs/containers.md。#456・#470）。
// 出すのは、枠の数・空き・中身と、消える物や足りない物の知らせ。

import type { Blueprint } from '../../domain/blueprint'
import type { RawNbt } from '../../domain/nbt'
import { addVec3, type Vec3 } from '../../domain/vec3'
import { AssumptionLog } from '../assumptionLog'
import type { CalcContext, CalcIssue, CalcPlugin, CalcProbe, CalcResult, CalcSummaryItem } from '../calcPlugin'
import { resolved } from '../provenance'
import { nbtString } from '../nbtValues'
import { findContainers, forgetsItems, isLootr, loadTableConfig, PACKAGE, PACKAGE_MAKER, PACKAGE_SLOTS, PRINTER, PROJECT_TABLE, readPackage, type Container, type StoredItem } from './ctContainers'
import { readTrashCan, type TrashCan, type TrashFilter } from './ctTrash'

export const CT_PLUGIN_ID = 'containers'
export const CT_NAMESPACES = ['reinfchest', 'packages', 'projecttable', 'trashcans', 'lootr', 'computercraft'] as const
/** 並べる物の種類の数 */
const NAMED = 8
/** パッケージ製造台の枠（CT-MAKER-SLOTS） */
const MAKER_SLOTS = ['外側のブロック', '内側のブロック', '染料', '銅インゴット', 'できたパッケージ'] as const

export function containersPlugin(): CalcPlugin {
  return { id: CT_PLUGIN_ID, label: '物の入れ物', portKinds: [], supports: (bp, pack) => CT_NAMESPACES.some((ns) => bp.namespaces.has(ns)) || (pack?.hasNamespace('lootr') === true && lootChests(bp).length > 0), run: runContainers }
}

/** 戦利品表が付いていると、Lootr が自分の入れ物に替えるブロック（CT-LOOTR-CONVERT） */
const CONVERTED: Readonly<Record<string, string>> = { 'minecraft:chest': 'lootr_chest', 'minecraft:trapped_chest': 'lootr_trapped_chest', 'minecraft:barrel': 'lootr_barrel', 'minecraft:shulker_box': 'lootr_shulker' }

/** 設計図のブロック全部 */
function blocksOf(bp: Blueprint): { pos: Vec3; id: string; be: RawNbt | null }[] {
  const found: { pos: Vec3; id: string; be: RawNbt | null }[] = []
  for (const region of bp.regions) region.forEachBlock((x, y, z, state, be) => found.push({ pos: addVec3([x, y, z], region.offset), id: state.id.toString(), be }))
  return found
}

/** 戦利品表の付いた Minecraft の入れ物と、替わる先 */
function lootChests(bp: Blueprint): { pos: Vec3; to: string }[] {
  return blocksOf(bp).flatMap(({ pos, id, be }) => {
    const to = CONVERTED[id]
    return to !== undefined && nbtString(be, 'LootTable') !== null ? [{ pos, to: `lootr:${to}` }] : []
  })
}

/** ごみ箱の絞り込みの説明（CT-TRASH-FILTER） */
function filterText(f: TrashFilter): string {
  if (f.names.length === 0) return f.only ? '何も受け取らない（受け取る物の一覧が空）' : '全部'
  return `${f.names.join('、')} ${f.only ? 'だけ' : '以外の全部'}`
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

const PROGRAMMED = ['computer_normal', 'computer_advanced', 'computer_command', 'turtle_normal', 'turtle_advanced'].map((n) => `computercraft:${n}`)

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

  const lootr = (c: Container): CalcSummaryItem[] => {
    const table = nbtString(bp.blockEntityAt(c.pos), 'LootTable')
    return [
      slots('枠', c.size, forgetsItems(c.id) ? [] : c.items, 'builtin'),
      value('中身', forgetsItems(c.id) ? '保存されない（入れた物は、ワールドを読み直すと消える）' : contents(c.items)),
      ...(table === null ? [] : [value('戦利品', `${table}（プレイヤーが開くと、1 人ずつ別に出る。ホッパーでは取り出せない）`)]),
    ]
  }
  const printer = (c: Container): CalcSummaryItem[] => {
    const part = (from: number, to: number) => contents(c.items.filter((i) => i.slot >= from && i.slot <= to))
    return [value('インクの枠（横から入る）', part(0, 0)), value('紙の 6 枠（上から入る）', part(1, 6)), value('印刷した紙の 6 枠（下から取り出す）', part(7, 12))]
  }
  const trash = (t: TrashCan): CalcSummaryItem[] => [
    ...(t.items ? [value('消す物', filterText(t.items))] : []),
    ...(t.fluids ? [value('消す液体', filterText(t.fluids))] : []),
    ...(t.energy === null ? [] : [value('消す電気', t.energy === Infinity ? '上限なし' : `1 回に ${t.energy.toLocaleString('ja-JP')} E まで`)]),
  ]

  const kinds: Readonly<Record<string, (c: Container) => CalcSummaryItem[]>> = { [PACKAGE]: parcel, [PACKAGE_MAKER]: maker, [PROJECT_TABLE]: table, [PRINTER]: printer }
  for (const c of found) probes.push({ pos: c.pos, values: (kinds[c.id] ?? (isLootr(c.id) ? lootr : chest))(c) })
  for (const { pos, be, id } of blocksOf(bp)) {
    const t = readTrashCan(id, be)
    if (!t) continue
    probes.push({ pos, values: trash(t) })
    for (const [what, f] of [['物', t.items], ['液体', t.fluids]] as const)
      if (f?.only && f.names.length === 0) issues.push({ pos, severity: 'warning', message: `ごみ箱は、どの${what}も受け取りません。受け取る${what}だけを並べる設定なのに、一覧が空です。画面で${what}を足すか、設定を切り替えてください。` })
  }
  if (bp.namespaces.has('lootr') || ctx.pack?.hasNamespace('lootr'))
    for (const { pos, to } of lootChests(bp))
      issues.push({ pos, severity: 'warning', message: `戦利品表が付いているので、置くと Lootr が ${to} に替えます。中の戦利品は、ホッパーやファンネルでは取り出せません。` })
  if (PROGRAMMED.some((id) => bp.regions.some((r) => r.palette.some((s) => s.id.toString() === id))))
    log.add('CC: Restitched のコンピューターとタートルのプログラムは、設計図に入っていない。動き・赤石の信号・物の移動は計算しない')
  if (found.length > 0) summary.push(value('入れ物', `${found.length} 個`))
  return { summary, issues, probes, assumptions: log.list() }
}
