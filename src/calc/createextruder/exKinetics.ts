// Create に渡す、押し出し機の表（calc/create/createAddons.ts の CreateKineticAddon と同じ形。docs/create-mechanical-extruder.md）。

import type { BlockState } from '../../domain/blockState'
import type { Direction } from '../../domain/direction'
import type { CalcModpack } from '../calcPlugin'
import { EXTRUDER, EXTRUDER_NAMESPACE, loadExtruderConfig, shaftOf } from './extruder'

const NOTHING: readonly Direction[] = []

export const EXTRUDER_KINETICS = {
  namespace: EXTRUDER_NAMESPACE,
  load: async (pack: CalcModpack | null) => {
    const { impact } = await loadExtruderConfig(pack)
    return {
      notes: impact.source === 'builtin' ? ['Create Mechanical Extruder の設定がないので、応力は内蔵の初期値を使った'] : NOTHING,
      block: (state: BlockState) => {
        if (state.id.toString() !== EXTRUDER) return null
        const { axis, face } = shaftOf(state)
        return { axis, shaftFaces: [face], impact, source: null, notes: [] }
      },
      contact: () => ({ items: true, fluids: NOTHING, solid: NOTHING, unhandled: '押し出し機で作った物の流れは計算しない。作る速さは「押し出し機」に出す', keepsItems: true }),
    }
  },
}
