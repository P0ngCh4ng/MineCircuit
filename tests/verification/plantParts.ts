// 全部を試せる設計図の、区画の切り出しと、計算結果の書き出し（plantExport.test.ts・addonPlantExport.test.ts が使う）。
import type { CalcResult } from '../../src/calc/calcPlugin'
import type { Blueprint } from '../../src/domain/blueprint'
import { addVec3, subVec3, type Vec3 } from '../../src/domain/vec3'
import { copyRegion } from '../../src/edit/regionClip'
import { blueprintFixture } from '../fixtures/blueprintFixture'
import type { PlantPart } from '../fixtures/create/plant'

const lastOf = (p: PlantPart): Vec3 => subVec3(addVec3(p.origin, p.size), [1, 1, 1])

/** 区画だけを切り出した設計図 */
export function alone(bp: Blueprint, p: PlantPart): Blueprint {
  const fx = blueprintFixture({ size: p.size, dataVersion: bp.dataVersion })
  for (const { pos, cell } of copyRegion(bp, { min: p.origin, max: lastOf(p) }).cells) {
    if (cell.blockEntity) fx.place(pos, cell.state!, cell.blockEntity)
    else fx.place(pos, cell.state!)
  }
  return fx.toBlueprint()
}

/** 区画の中の回転と物の流れを、区画の中の座標で書いたもの */
export function describePart(result: CalcResult, p: PlantPart, origin: Vec3): string[] {
  const at = (pos: Vec3): string => subVec3(pos, origin).join()
  const inside = (pos: Vec3): boolean => pos.every((v, k) => v >= origin[k]! && v < origin[k]! + p.size[k]!)
  return [
    ...(result.rotations ?? []).filter((r) => inside(r.pos)).map((r) => `${at(r.pos)} ${r.rpm} ${r.overloaded}`),
    ...(result.itemMoves ?? []).filter((m) => inside(m.from)).map((m) => `${at(m.from)} > ${at(m.to)} ${m.item} ${m.rate.toFixed(4)}`),
  ].sort()
}
