// Create に渡す、Custom Machinery の機械の表（calc/create/createAddons.ts の CreateKineticAddon と同じ形。#363）。
// 応力を作るレシピは最初から動かし、応力を使うレシピは、回転の結果で要る回転数に届いたら動かす（CM-STRESS-IN・CM-STRESS-OUT）。

import type { BlockState } from '../../domain/blockState'
import type { Blueprint } from '../../domain/blueprint'
import type { RawNbt } from '../../domain/nbt'
import type { Vec3 } from '../../domain/vec3'
import type { CalcMode, CalcModpack } from '../calcPlugin'
import { nbtString } from '../nbtValues'
import { resolved } from '../provenance'
import type { MachineRecipeSpec } from './machineRecipe'
import { CM_NAMESPACE, loadMachines, shaftFaces, speedReached, type Machine, type MachineSet } from './machines'

/** 保存された状態で動いている機械か（生データの `status`。CM-SAVED） */
export function savedRunning(machine: Machine): boolean {
  return nbtString(machine.be, 'status')?.toLowerCase() === 'running'
}

/** 計算1回分の表。選んだレシピは変えないので、計算し直しは機械の数より多くならない */
export function machineKineticTable(set: MachineSet) {
  const byPos = new Map(set.machines.filter((m) => m.definition?.contraption).map((m) => [m.pos.join(','), m]))
  const chosen = new Map<string, MachineRecipeSpec>()
  const runs = (m: Machine, mode: CalcMode) => mode === 'running' || savedRunning(m)
  const recipeOf = (m: Machine, mode: CalcMode): MachineRecipeSpec | null => {
    if (!runs(m, mode)) return null
    const key = m.pos.join(',')
    // 応力を作るレシピは、回転を待たずに動く
    const recipe = chosen.get(key) ?? set.check(m).usable.find((r) => r.produces !== null && r.requires === null)
    if (recipe) chosen.set(key, recipe)
    return recipe ?? null
  }
  return {
    notes: [] as readonly string[],
    block: (_state: BlockState, _be: RawNbt | null, mode: CalcMode, pos: Vec3) => {
      const machine = byPos.get(pos.join(','))
      const contraption = machine?.definition?.contraption
      if (!machine || !contraption) return null
      const recipe = recipeOf(machine, mode)
      return {
        axis: 'y' as const,
        shaftFaces: shaftFaces(contraption, machine.facing),
        impact: resolved(recipe ? (recipe.requires?.stress ?? 0) : contraption.baseImpact, 'modpack'),
        source: recipe?.produces ? { speed: resolved(recipe.produces.speed, 'modpack'), capacity: resolved(recipe.produces.stress, 'modpack') } : null,
        notes: recipe ? [`${machine.id} は、レシピの材料があって動いているとみなした`] : [],
      }
    },
    settle: (rpmAt: (pos: Vec3) => number | null, mode: CalcMode): boolean => {
      let changed = false
      for (const [key, machine] of byPos) {
        if (chosen.has(key) || !runs(machine, mode)) continue
        const rpm = rpmAt(machine.pos)
        const recipe = set.check(machine).usable.find((r) => r.requires !== null && speedReached(r.requires, rpm))
        if (!recipe) continue
        chosen.set(key, recipe)
        changed = true
      }
      return changed
    },
  }
}

export const CUSTOM_MACHINERY_KINETICS = {
  namespace: CM_NAMESPACE,
  load: async (pack: CalcModpack | null, bp: Blueprint) => machineKineticTable(await loadMachines(bp, pack)),
}
