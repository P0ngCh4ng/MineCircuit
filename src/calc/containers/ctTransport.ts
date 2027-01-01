// Create に渡す、入れ物の Mod の物の口の表（calc/create/createAddons.ts の CreateKineticAddon と同じ形。docs/design.md「アドオンの表」）。
// 回るブロックはない。ファンネル・シュート・ホッパー・管から見た形だけを答える。

import type { BlockState } from '../../domain/blockState'
import type { Blueprint } from '../../domain/blueprint'
import { DIRECTIONS, type Direction } from '../../domain/direction'
import type { Vec3 } from '../../domain/vec3'
import type { CalcModpack } from '../calcPlugin'
import type { UncalculatedTable } from '../uncalculated'
import { DISK_DRIVE, forgetsItems, isLootr, isReinforcedChest, loadTableConfig, PACKAGE, PACKAGE_MAKER, packageRoute, PRINTER, PROJECT_TABLE, readPackage } from './ctContainers'
import { readTrashCan, trashAccepts, trashKind } from './ctTrash'

const NONE: readonly Direction[] = []
const shape = (items: boolean, solid: readonly Direction[] = NONE) => ({ items, fluids: NONE, solid }) as const
/** 当たり判定が 1 マスを埋めない、CC: Restitched のブロック */
const NOT_FULL = /^computercraft:(cable|turtle_|wireless_modem_)/
const base = { notes: [] as readonly string[], block: () => null }

export const REINFORCED_CHESTS_TRANSPORT = {
  namespace: 'reinfchest',
  passive: true,
  load: () => Promise.resolve({ ...base, contact: () => shape(true), pairsLikeChest: (state: BlockState) => isReinforcedChest(state.id.toString()) }),
} as const

export const PACKAGES_TRANSPORT = {
  namespace: 'packages',
  passive: true,
  load: (_pack: CalcModpack | null, bp: Blueprint) =>
    Promise.resolve({
      ...base,
      contact: (state: BlockState) =>
        state.id.toString() === PACKAGE_MAKER
          ? { ...shape(true), unhandled: 'パッケージ製造台に入れた物が、どの枠に入るか。パッケージは、赤石の信号が入るたびに 1 個できる（CT-MAKER-REDSTONE）' }
          : shape(true, DIRECTIONS),
      itemRoute: (pos: Vec3, item: string) => (bp.get(pos)?.id.toString() === PACKAGE ? packageRoute(pos, readPackage(bp, pos), item) : null),
    }),
} as const

export const PROJECT_TABLE_TRANSPORT = {
  namespace: 'projecttable',
  passive: true,
  load: async (pack: CalcModpack | null) => {
    const config = await loadTableConfig(pack)
    const items = config.open && (config.rows > 0 || config.intoGrid)
    return {
      ...base,
      contact: (state: BlockState) =>
        state.id.toString() !== PROJECT_TABLE
          ? null
          : config.intoGrid && items
            ? { ...shape(true, DIRECTIONS), unhandled: '設定（insertIntoGrid）で、作業机の上から入れた物は作業台の枠に入り、取り出せない（CT-TABLE-CONFIG）', keepsItems: true }
            : shape(items, DIRECTIONS),
    }
  },
} as const

export const TRASH_CANS_TRANSPORT = {
  namespace: 'trashcans',
  passive: true,
  load: (_pack: CalcModpack | null, bp: Blueprint) =>
    Promise.resolve({
      ...base,
      contact: (state: BlockState) => {
        const kind = trashKind(state.id.toString())
        return kind && { items: kind.items, fluids: kind.fluids ? DIRECTIONS : NONE, solid: NONE }
      },
      itemRoute: (pos: Vec3, item: string) => {
        const filter = readTrashCan(bp.get(pos)!.id.toString(), bp.blockEntityAt(pos))?.items
        if (!filter) return null
        return trashAccepts(filter, item) ? { outlets: [], notes: ['ごみ箱に入った物は消える'] } : { outlets: [], refused: `ごみ箱の絞り込みで、${item} を受け取らない`, notes: [] }
      },
    }),
} as const

export const LOOTR_TRANSPORT = {
  namespace: 'lootr',
  passive: true,
  load: (_pack: CalcModpack | null, bp: Blueprint) => {
    const forgets = (state: BlockState) => forgetsItems(state.id.toString())
    return Promise.resolve({
      ...base,
      contact: (state: BlockState) => shape(isLootr(state.id.toString()), forgets(state) ? DIRECTIONS : NONE),
      itemRoute: (pos: Vec3) => (forgets(bp.get(pos)!) ? { outlets: [pos], notes: ['Lootr の樽とシュルカーボックスに残った物は、ワールドを読み直すと消える'] } : null),
    })
  },
} as const

/** 物の口があるのは、プリンター・タートル・ディスクドライブだけ */
export const COMPUTERCRAFT_TRANSPORT = {
  namespace: 'computercraft',
  passive: true,
  load: () =>
    Promise.resolve({
      ...base,
      contact: (state: BlockState) => {
        const id = state.id.toString()
        if (id === PRINTER) return { ...shape(true, DIRECTIONS), unhandled: 'プリンターに入れた紙とインクの行き先。印刷は、つないだコンピューターのプログラムで決まる（CT-CC-PRINTER）' }
        if (id.startsWith('computercraft:turtle_')) return { ...shape(true), unhandled: 'タートルのプログラムによる物の移動（CT-CC-TURTLE）', keepsItems: true }
        return shape(id === DISK_DRIVE, NOT_FULL.test(id) ? NONE : DIRECTIONS)
      },
    }),
} as const

export const COMPUTERCRAFT_UNCALCULATED: UncalculatedTable = {
  namespace: 'computercraft',
  blocks: [
    { names: /^(computer_|turtle_)/, reason: 'プログラムによる動き' },
    { names: /^(cable|wired_modem_full|wireless_modem_)/, reason: 'モデムと電線のつながり' },
    { names: /^(monitor_|speaker$|printer$)/, reason: 'プログラムによる表示・音・印刷' },
  ],
}
