// Create に渡す、Extended Drawers の物の口の表（calc/create/createAddons.ts の CreateKineticAddon と同じ形。docs/design.md「アドオンの表」）。
// 回るブロックはない。ファンネル・シュート・ホッパーから入れた物の行き先だけを答える（ED-PORTS）。

import type { BlockState } from '../../domain/blockState'
import type { Blueprint } from '../../domain/blueprint'
import type { Direction } from '../../domain/direction'
import type { Vec3 } from '../../domain/vec3'
import type { CalcModpack } from '../calcPlugin'
import { drawerNetworks, ED_NAMESPACE, loadDrawerConfig, routeItem } from './edNetwork'

const NO_FACES: readonly Direction[] = []

/** ファンネル・管から見た形（ED-PORTS）。コネクターのほかは、どの面からも物を出し入れできる */
export const drawerContact = (state: BlockState) => ({ items: state.id.path !== 'connector', fluids: NO_FACES, solid: NO_FACES }) as const

export const EXTENDED_DRAWERS_TRANSPORT = {
  namespace: ED_NAMESPACE,
  passive: true,
  load: async (pack: CalcModpack | null, bp: Blueprint) => {
    const at = new Map(drawerNetworks(bp, await loadDrawerConfig(pack)).flatMap((n) => n.cells.map((c) => [c.join(','), n] as const)))
    return {
      notes: [] as readonly string[],
      block: () => null,
      contact: drawerContact,
      itemRoute: (pos: Vec3, item: string) => {
        const network = at.get(pos.join(','))
        return network ? routeItem(network, pos, item) : null
      },
    }
  },
} as const
