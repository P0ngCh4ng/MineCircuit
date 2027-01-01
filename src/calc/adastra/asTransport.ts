// Create に渡す、Ad Astra の物と液体の口の表（calc/create/createAddons.ts の CreateKineticAddon と同じ形。docs/design.md「アドオンの表」）。
// 回るブロックはない。機械の中の流れは計算していないと知らせる（AS-PORTS）。

import type { BlockState } from '../../domain/blockState'
import { DIRECTIONS, oppositeDirection, type Direction } from '../../domain/direction'
import { modContact } from '../modContact'
import type { UncalculatedTable } from '../uncalculated'

const NONE: readonly Direction[] = []
const NO_NOTES: readonly string[] = []
const IN_ONLY = '届いた物は材料の枠に入る。できた物の流れは計算していない（AS-PORTS）'

/** 物の枠と、タンクを持つ機械。タンクはどの面からも出し入れできる */
const MACHINES: Readonly<Record<string, { readonly items: boolean; readonly tank: boolean }>> = {
  coal_generator: { items: true, tank: false },
  compressor: { items: true, tank: false },
  energizer: { items: true, tank: false },
  nasa_workbench: { items: true, tank: false },
  fuel_refinery: { items: true, tank: true },
  oxygen_loader: { items: true, tank: true },
  oxygen_distributor: { items: true, tank: true },
  cryo_freezer: { items: true, tank: true },
  water_pump: { items: false, tank: true },
}
/** 世界に置ける液体 */
const FLUIDS = new Set(['oil', 'fuel', 'cryo_fuel', 'oxygen'])

/** 機械でないブロック。酸素の感知器と太陽光パネルは、口はあるが枠がない */
function plain(state: BlockState) {
  const { path } = state.id
  if (FLUIDS.has(path)) return modContact(state, { fluidBlock: state.id.toString() })
  if (path.endsWith('_ladder')) return modContact(state, { solid: [oppositeDirection(state.properties.facing as Direction)] })
  if (path === 'launch_pad') return modContact(state, { solid: ['down'] })
  return modContact(state, path.endsWith('_chest') ? { items: true } : null)
}

function contact(state: BlockState) {
  const { path } = state.id
  const machine = Object.hasOwn(MACHINES, path) ? MACHINES[path]! : null
  if (!machine) return plain(state)
  return { items: machine.items, fluids: machine.tank ? DIRECTIONS : NONE, solid: NONE, ...(machine.items ? { unhandled: IN_ONLY } : {}) }
}

export const AD_ASTRA_TRANSPORT = {
  namespace: 'ad_astra',
  passive: true,
  load: () => Promise.resolve({ notes: NO_NOTES, block: () => null, contact }),
} as const

export const AD_ASTRA_UNCALCULATED: UncalculatedTable = {
  namespace: 'ad_astra',
  blocks: [
    { names: /^nasa_workbench$/, reason: '材料を手で入れて組む動き' },
    { names: /^oxygen_sensor$/, reason: '酸素の有無を赤石の信号にする動き' },
    { names: /^launch_pad$/, reason: 'ロケットを載せる動き' },
  ],
}
