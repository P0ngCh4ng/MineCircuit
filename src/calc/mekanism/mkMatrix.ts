// 誘導マトリクスとダイナミックタンクと、形の知らせ（docs/mekanism.md「組み立てる形」）。

import type { Vec3 } from '../../domain/vec3'
import type { Blueprint } from '../../domain/blueprint'
import { nbtString } from '../nbtValues'
import type { CalcIssue, CalcProbe } from '../calcPlugin'
import { resolved, type Provenance } from '../provenance'
import type { Tier } from './mkBlocks'
import { findBoilers, type Boiler, type BoilerProblem } from './mkBoiler'
import type { DeviceContext, MkDevice } from './mkDevices'
import { nbtEntries } from './mkMachines'
import { findFissions, type Fission, type FissionProblem } from './mkFission'
import { findFusions, findSps, type Fusion, type FusionProblem, type Sps } from './mkFusion'
import { findTurbines, type Turbine, type TurbineProblem } from './mkTurbine'
import { isOut } from './mkTubes'
import { findShapes, type Shape, type ShapeProblem, type ShapeSpec } from './mkShape'

const MATRIX: ShapeSpec = { frame: 'induction_casing', valve: 'induction_port', inner: /^mekanism:\w+_induction_(cell|provider)$/ }
const TANK: ShapeSpec = { frame: 'dynamic_tank', valve: 'dynamic_valve' }
const TOWER: ShapeSpec = { frame: 'thermal_evaporation_block', valve: 'thermal_evaporation_valve', controller: 'thermal_evaporation_controller', tower: true }
export const SHAPED = /^(induction_(casing|port)|dynamic_(tank|valve)|boiler_(casing|valve)|thermal_evaporation_(block|controller|valve)|turbine_(casing|valve|vent)|fission_reactor_(casing|port|logic_adapter)|fusion_reactor_(controller|frame|port|logic_adapter)|sps_(casing|port))$/

type Problem = ShapeProblem | BoilerProblem | TurbineProblem | FissionProblem | FusionProblem

export interface ShapeEvaluation {
  readonly matrices: readonly (Shape & { readonly cells: number; readonly providers: number; readonly device: MkDevice })[]
  readonly tanks: readonly (Shape & { readonly fluid: number; readonly chemical: number })[]
  readonly towers: readonly Shape[]
  readonly boilers: readonly Boiler[]
  readonly turbines: readonly Turbine[]
  readonly fissions: readonly Fission[]
  readonly fusions: readonly Fusion[]
  readonly sps: readonly Sps[]
  readonly broken: readonly { readonly pos: Vec3; readonly problem: Problem; readonly name: string }[]
}

export function evaluateShapes({ bp, values }: Pick<DeviceContext, 'bp' | 'values'>): ShapeEvaluation {
  const matrices = findShapes(bp, MATRIX)
  const tanks = findShapes(bp, TANK)
  const towers = findShapes(bp, TOWER)
  const boilers = findBoilers(bp, values)
  const turbines = findTurbines(bp, values)
  const fissions = findFissions(bp, values)
  const fusions = findFusions(bp)
  const sps = findSps(bp, values)
  const broken = (s: { readonly broken: readonly { readonly pos: Vec3; readonly problem: Problem }[] }, name: string) => s.broken.map((b) => ({ ...b, name }))
  return {
    matrices: matrices.formed.map((s) => ({ ...s, ...matrixOf(bp, s, values) })),
    tanks: tanks.formed.map((s) => {
      const volume = s.size.reduce((n, v) => n * v, 1)
      return { ...s, fluid: volume * values.get('general.dynamic_tank.fluidPerTank'), chemical: volume * values.get('general.dynamic_tank.chemicalPerTank') }
    }),
    towers: towers.formed,
    boilers: boilers.formed,
    turbines: turbines.formed,
    fissions: fissions.formed,
    fusions: fusions.formed,
    sps: sps.formed,
    broken: [...broken(matrices, '誘導マトリクス'), ...broken(tanks, 'ダイナミックタンク'), ...broken(towers, '蒸発塔'), ...broken(boilers, 'ボイラー'), ...broken(turbines, '蒸気タービン'), ...broken(fissions, '核分裂炉'), ...broken(fusions, '核融合炉'), ...broken(sps, 'SPS')],
  }
}

/** 誘導マトリクス（MK-MATRIX）。ためる量はセルの合計、出し入れの上限はプロバイダーの合計 */
function matrixOf(bp: Blueprint, s: Shape, values: DeviceContext['values']): { readonly cells: number; readonly providers: number; readonly device: MkDevice } {
  let [capacity, stored, rate, cells] = [0, 0, 0, 0]
  for (const pos of s.inner) {
    const [tier, , kind] = bp.get(pos)!.id.path.split('_') as [Tier, string, 'cell' | 'provider']
    if (kind === 'provider') {
      rate += values.get(`tier.induction.${tier}Output`)
      continue
    }
    cells++
    capacity += values.get(`tier.induction.${tier}Storage`)
    stored += Number(nbtString(nbtEntries(bp.blockEntityAt(pos), 'EnergyContainers')[0] ?? null, 'stored') ?? 0)
  }
  const doors = s.valves.map(({ pos, side }) => {
    const out = isOut(bp, pos)
    return { pos, input: out ? [] : [side], eject: out ? [side] : [], pull: out ? [side] : [] }
  })
  const device: MkDevice = { pos: s.min, id: 'induction_matrix', kind: 'storage', input: [], eject: [], pull: [], doors, ejectRate: rate, capacity, stored, make: 0, use: 0, unknownUse: 0 }
  return { cells, providers: s.inner.length - cells, device }
}

const PROBLEM_TEXT: Readonly<Record<Problem, string>> = {
  size: '外側の大きさは、どの向きも 3〜18 ブロックにしてください。蒸発塔は、横が 4 × 4 ブロックです。蒸気タービンの横は、17 ブロックまでです。核融合炉は 5 × 5 × 5、SPS は 7 × 7 × 7 です。',
  hole: 'この位置に壁のブロックがありません。壁のブロックが外へ出ているときは、除いてください。',
  edge: '角と辺には、枠のブロックだけを置けます。枠のブロックに替えてください。',
  inner: '中に置けないブロックがあります。除いてください。',
  wet: 'このブロックに入っている水か溶岩が中に流れ出て、組み上がりません。液体を抜いてください。',
  controller: '制御装置は、壁にちょうど 1 個だけ置いてください。',
  disperser: '圧力分散器は、1 つの段だけに、すき間なく敷き詰めてください。',
  element: '過熱器は、圧力分散器より下に、全部つながるように置いてください。1 個は要ります。',
  even: '横の大きさは、2 つの向きとも奇数にしてください。',
  complex: '回転機構を、真ん中の柱に 1 個だけ置いてください。',
  rotor: 'ローターは、床のすぐ上から回転機構のすぐ下まで、真ん中の柱に、すき間なく置いてください。',
  narrow: 'ローターの数に対して、横が狭すぎます。横を広げるか、回転機構を下げてください。',
  coil: '電磁コイルは、回転機構のすぐ上から、全部つながるように置いてください。',
  ring: '圧力分散器は、回転機構と同じ段だけに、回転機構を囲むように、すき間なく置いてください。',
  condenser: '復水器は、回転機構より上の段に置いてください。',
  fuel: '燃料集合体を 1 個以上入れてください。',
  rod: '燃料集合体は柱ごとにすき間なく積み、その上に制御棒を 1 個置いてください。',
  top: '制御装置は、上の面の真ん中に置いてください。',
  coilport: 'コイルは、どれも口のすぐ内側に置いてください。',
  vent: '通気口は、回転機構と同じ段か、それより上に置いてください。',
}

export function shapeIssues(e: ShapeEvaluation): CalcIssue[] {
  const warn = (pos: Vec3, message: string): CalcIssue => ({ pos, message, severity: 'warning' })
  return [
    ...e.broken.map((b) => warn(b.pos, `${b.name}が組み上がりません。${PROBLEM_TEXT[b.problem]}`)),
    ...e.matrices.flatMap((m) => [
      ...(m.cells === 0 ? [warn(m.min, '誘導マトリクスにセルがないので、電気をためられません。中にセルを置いてください。')] : []),
      ...(m.providers === 0 ? [warn(m.min, '誘導マトリクスにプロバイダーがないので、電気を出し入れできません。中にプロバイダーを置いてください。')] : []),
      ...(m.valves.length === 0 ? [warn(m.min, '誘導マトリクスに口がないので、電気を出し入れできません。壁の面に口を置いてください。')] : []),
    ]),
  ]
}

const sizeText = (s: Shape): string => s.size.join(' × ')
const number = (v: number): string => v.toLocaleString('ja-JP')

export const shapeProbes = (e: ShapeEvaluation, source: Provenance): CalcProbe[] =>
  e.tanks.map((t) => ({
    pos: t.min,
    values: [
      { label: '大きさ', value: resolved(sizeText(t), 'blueprint') },
      { label: '液体の入る量', value: resolved(`${number(t.fluid)} mB`, source) },
      { label: '気体などの入る量', value: resolved(`${number(t.chemical)} mB`, source) },
      { label: '中のもの', value: resolved('設計図に入っていない', 'blueprint') },
    ],
  }))

export const matrixValues = (e: ShapeEvaluation, d: MkDevice): { label: string; value: ReturnType<typeof resolved<string>> }[] =>
  e.matrices.flatMap((m) => (m.device === d ? [{ label: '大きさ', value: resolved(sizeText(m), 'blueprint') }, { label: 'セルとプロバイダー', value: resolved(`${m.cells} 個と ${m.providers} 個`, 'blueprint') }] : []))
