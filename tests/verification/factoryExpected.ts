// 実際に使う規模の設計図の期待値。書き出し（factoryRigsExport.test.ts・addonPlantExport.test.ts）が使う。
import type { CalcResult } from '../../src/calc/calcPlugin'
import type { VirtualPort } from '../../src/calc/virtualPort'
import type { Blueprint } from '../../src/domain/blueprint'
import type { Vec3 } from '../../src/domain/vec3'
import type { FactoryRig } from '../fixtures/create/lineParts'
import { expectedBlocks } from './expectedBlocks'

/** チェストに届くと計算した物の、1分あたりの個数。batch は、1回にまとまって届く個数 */
function outputs(bp: Blueprint, result: CalcResult, inputs: readonly VirtualPort[]) {
  const chests: { pos: Vec3; rates: Record<string, number> }[] = []
  for (let y = 0; y < bp.size[1]; y++) {
    bp.forEachInLayer(y, (pos, state) => {
      if (String(state.id) !== 'minecraft:chest' || inputs.some((p) => p.pos.join() === pos.join())) return
      const rates: Record<string, number> = {}
      for (const m of result.itemMoves ?? []) if (m.to.join() === pos.join() && m.from.join() !== m.to.join()) rates[m.item] = (rates[m.item] ?? 0) + m.rate * 60
      chests.push({ pos: [...pos], rates })
    })
  }
  return chests
}

function burners(bp: Blueprint) {
  const out: { pos: Vec3; level: number }[] = []
  for (let y = 0; y < bp.size[1]; y++) {
    bp.forEachInLayer(y, (pos, state) => {
      const blaze = String(state.id) === 'create:blaze_burner' && state.properties.blaze
      if (blaze === 'kindled' || blaze === 'seething') out.push({ pos: [...pos], level: blaze === 'seething' ? 2 : 1 })
    })
  }
  return out
}

/** 設計図1つの期待値。jammed なら、何も届かないと計算した出口に印を付ける */
export function factoryExpected(f: FactoryRig, id: string, bp: Blueprint, result: CalcResult, ports: readonly VirtualPort[], jammed = false) {
  const ids = new Set<string>()
  for (let y = 0; y < bp.size[1]; y++) bp.forEachInLayer(y, (_, state) => ids.add(String(state.id)))
  return {
    id,
    title: f.title,
    size: bp.size,
    palette: [...ids].sort(),
    blocks: expectedBlocks(bp, result),
    itemRuns: [],
    flow: {
      inputs: ports.map((p) => ({ pos: p.pos, item: p.items!.item! })),
      burners: burners(bp),
      outputs: outputs(bp, result, ports).map((o) => ({ ...o, chance: f.chance, batch: f.batch, ...(jammed && Object.keys(o.rates).length === 0 ? { none: true } : {}) })),
    },
  }
}
