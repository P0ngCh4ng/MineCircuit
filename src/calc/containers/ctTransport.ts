// Create に渡す、入れ物の Mod の物の口の表（calc/create/createAddons.ts の CreateKineticAddon と同じ形。docs/design.md「アドオンの表」）。
// 回るブロックはない。ファンネル・シュート・ホッパー・管から見た形だけを答える。

import type { BlockState } from '../../domain/blockState'
import type { Blueprint } from '../../domain/blueprint'
import { DIRECTIONS, type Direction } from '../../domain/direction'
import type { Vec3 } from '../../domain/vec3'
import type { CalcModpack } from '../calcPlugin'
import { isReinforcedChest, loadTableConfig, PACKAGE, PACKAGE_MAKER, packageRoute, PROJECT_TABLE, readPackage } from './ctContainers'

const NONE: readonly Direction[] = []
const shape = (items: boolean, solid: readonly Direction[] = NONE) => ({ items, fluids: NONE, solid }) as const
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
