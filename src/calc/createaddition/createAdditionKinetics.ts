// Create に渡すアドオンの表（calc/create/createAddons.ts の CreateKineticAddon と同じ形。docs/design.md「アドオンの表」）。
// Create の場所は import しない。形が同じなので、登録の場所（calc/builtinPlugins.ts）でそのまま渡せる。
// 電気 → 回転の順に決める（docs/createaddition-power.md「計算の手順」）：電気の来ないモーターは回さず（CA-MOTOR-FEED）、
// 動かしたときは、回転の結果で電気が足りないネットワークのモーターを止める（CA-MOTOR-SETTLE）。

import type { BlockState } from '../../domain/blockState'
import type { Blueprint } from '../../domain/blueprint'
import type { RawNbt } from '../../domain/nbt'
import type { Vec3 } from '../../domain/vec3'
import { AssumptionLog } from '../assumptionLog'
import type { CalcMode, CalcModpack } from '../calcPlugin'
import { CA_NAMESPACE, caKineticBlock } from './createAdditionBlocks'
import { caFluidMachine, caItemMachine } from './createAdditionMachines'
import { loadCaValues, type CaValues } from './createAdditionValues'
import { evaluatePower, motorTurns, posKey, type RpmLookup } from './powerNetwork'

/** 計算1回分の表。設計図の電気の形から、回すモーターを決める */
export function caKineticTable(bp: Blueprint, values: CaValues) {
  /** 見方ごとの、電気の来るモーターの位置（CA-MOTOR-FEED。回転数は見ない） */
  const fed = new Map<CalcMode, ReadonlySet<string>>()
  /** 電気が足りないので止めたモーターの位置（CA-MOTOR-SETTLE） */
  const stopped = new Set<string>()
  const fedIn = (mode: CalcMode): ReadonlySet<string> => {
    let set = fed.get(mode)
    if (!set) {
      const ev = evaluatePower(bp, values, mode, () => null, new AssumptionLog())
      set = new Set(ev.devices.filter(motorTurns).map((d) => posKey(d.pos)))
      fed.set(mode, set)
    }
    return set
  }
  return {
    notes: [] as readonly string[],
    block: (state: BlockState, be: RawNbt | null, mode: CalcMode, pos: Vec3) => {
      const key = posKey(pos)
      return caKineticBlock(state, be, mode, values, fedIn(mode).has(key) && !stopped.has(key))
    },
    settle: (rpmAt: RpmLookup, mode: CalcMode): boolean => {
      if (mode !== 'running') return false
      const ev = evaluatePower(bp, values, mode, rpmAt, new AssumptionLog())
      let changed = false
      for (const d of ev.devices) {
        const key = posKey(d.pos)
        if (d.motorState !== 'short' || stopped.has(key)) continue
        stopped.add(key)
        changed = true
      }
      return changed
    },
    itemMachine: (state: BlockState) => caItemMachine(state, values),
    fluidMachine: (state: BlockState) => caFluidMachine(state, values),
  }
}

export const CREATE_ADDITION_KINETICS = {
  namespace: CA_NAMESPACE,
  async load(pack: CalcModpack | null, bp: Blueprint) {
    const { values } = await loadCaValues(pack, bp)
    return caKineticTable(bp, values)
  },
}
