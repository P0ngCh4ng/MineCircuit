// Create に渡す、Powah の物と液体の口の表（calc/modContact.ts。docs/design.md「アドオンの表」）。

import { portTable } from '../modContact'
import { ORB, PW_NAMESPACE, pwBlock, type PwKind } from './pwBlocks'

const FLUIDS: readonly PwKind[] = ['magmator', 'thermo_generator', 'reactor']
const NO_ITEMS: readonly PwKind[] = ['energy_cable', 'energizing_rod', 'energy_hopper']
/** 水浸しにできて、すき間のないブロック */
const SOLID: readonly PwKind[] = ['furnator', 'energy_cell']
const UNHANDLED = 'Powah のブロックに入れた物の行き先と、できた物の流れ（PW-PORTS）'

export const POWAH_TRANSPORT = portTable(PW_NAMESPACE, (state) => {
  if (state.id.toString() === ORB) return { items: true, unhandled: UNHANDLED }
  const kind = pwBlock(state)?.kind
  if (!kind) return null
  const solid = SOLID.includes(kind) ? { solid: true } : kind === 'solar_panel' ? { solid: ['down'] as const } : {}
  if (NO_ITEMS.includes(kind) || (kind === 'player_transmitter' && state.properties.top === 'true')) return solid
  return { ...solid, items: true, fluids: FLUIDS.includes(kind), unhandled: UNHANDLED }
})
