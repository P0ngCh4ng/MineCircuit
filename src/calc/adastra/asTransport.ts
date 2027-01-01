// Create に渡す、Ad Astra の物と液体の口の表（calc/create/createAddons.ts の CreateKineticAddon と同じ形。docs/design.md「アドオンの表」）。
// 回るブロックはない。機械の中の流れは計算していないと知らせる（AS-PORTS）。

import type { BlockState } from '../../domain/blockState'
import { DIRECTIONS, type Direction } from '../../domain/direction'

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
/** 生データはあるが、物も液体も出し入れできないブロック */
const CLOSED = /^(solar_panel|oxygen_sensor|(steel|desh)_cable|(desh|ostrum)_fluid_pipe|.+_sliding_door|airlock|reinforced_door|.+_globe|.+_flag)$/

function contact(state: BlockState) {
  const { path } = state.id
  const machine = Object.hasOwn(MACHINES, path) ? MACHINES[path]! : null
  if (!machine) return CLOSED.test(path) ? { items: false, fluids: NONE, solid: NONE } : null
  return { items: machine.items, fluids: machine.tank ? DIRECTIONS : NONE, solid: NONE, ...(machine.items ? { unhandled: IN_ONLY } : {}) }
}

export const AD_ASTRA_TRANSPORT = {
  namespace: 'ad_astra',
  passive: true,
  load: () => Promise.resolve({ notes: NO_NOTES, block: () => null, contact }),
} as const
