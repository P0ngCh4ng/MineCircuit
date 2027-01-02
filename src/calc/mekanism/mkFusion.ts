// 核融合炉と SPS（docs/mekanism.md「組み立てる形」。MK-FUSION・MK-SPS）。

import type { Blueprint } from '../../domain/blueprint'
import { directionVector, oppositeDirection } from '../../domain/direction'
import { addVec3, type Vec3 } from '../../domain/vec3'
import type { AssumptionLog } from '../assumptionLog'
import type { CalcIssue, CalcProbe } from '../calcPlugin'
import { solveFlow } from '../energyFlow'
import { resolved, type Provenance } from '../provenance'
import type { DeviceContext, MkDevice } from './mkDevices'
import { rateAt } from './mkFission'
import { ambientOf } from './mkHeat'
import { findShapes, type Shape, type ShapeProblem, type ShapeSpec } from './mkShape'
import { isOut, type Valve } from './mkTubes'
import type { MkValues } from './mkValues'

const FUSION: ShapeSpec = {
  frame: 'fusion_reactor_frame', valve: 'fusion_reactor_port', others: ['fusion_reactor_logic_adapter', 'laser_focus_matrix'], controller: 'fusion_reactor_controller', reactor: true,
  grid: ['  f  ', ' fwf ', 'fwwwf', ' fwf ', '  f  '],
}
const SPS: ShapeSpec = { frame: 'sps_casing', valve: 'sps_port', inner: /^mekanism:supercharged_coil$/, grid: ['  fff  ', ' fwwwf ', 'fwwwwwf', 'fwwwwwf', 'fwwwwwf', ' fwwwf ', '  fff  '] }

export type FusionProblem = 'top' | 'coilport'
type Found<T, P> = { readonly formed: readonly T[]; readonly broken: readonly { readonly pos: Vec3; readonly problem: ShapeProblem | P }[] }

export interface Fusion extends Shape {
  readonly outlets: readonly Valve[]
  readonly focused: boolean
}

export interface Fusing extends Fusion {
  readonly rate: number
  /** 口に液体の管かタンクがある */
  readonly watered: boolean
  /** 水で冷える */
  readonly cooled: boolean
  readonly plasma: number
  readonly casing: number
  readonly steam: number
  /** 壁から空気と水へ逃げる熱の割合 */
  readonly out: number
  /** 温度が足りて、燃え続ける */
  readonly lasts: boolean
  readonly device: MkDevice
}

export interface Sps extends Shape {
  readonly outlets: readonly Valve[]
  readonly coils: number
  readonly device: MkDevice
}

/** 燃える温度（K） */
export const IGNITION = 100_000_000
/** プラズマから壁へ伝わる割合 */
const TO_CASING = 0.2
const EFFICIENCY = 0.2
/** 画面で入れられる、燃料の速さの上限 */
const FASTEST = 98
/** 始めの速さ */
const FIRST = 2

/** 火のついていない炉で、レーザー 1 J が上げるプラズマの温度（K） */
const PER_JOULE = 0.1
const PLASMA_CAPACITY = 100

/** shot（J）を period（tick）ごとに受け続けたとき、プラズマが届く温度（MK-IGNITE）。壁から逃げる割合は out */
export const peakOf = (shot: number, period: number, out: number): number => (shot * PER_JOULE) / (1 - (1 - (TO_CASING * out) / (TO_CASING + out) / PLASMA_CAPACITY) ** period)

const key = (p: Vec3): string => p.join()

export function findFusions(bp: Blueprint): Found<Fusion, 'top'> {
  const shapes = findShapes(bp, FUSION)
  const at = (s: Shape): string => key(addVec3(s.min, [2, 4, 2]))
  const controlled = (s: Shape): boolean => s.walls.some((p) => key(p) === at(s) && bp.get(p)!.id.path === 'fusion_reactor_controller')
  return {
    formed: shapes.formed.filter(controlled).map((s) => ({ ...s, outlets: s.valves.filter((v) => isOut(bp, v.pos)), focused: s.walls.some((p) => bp.get(p)!.id.path === 'laser_focus_matrix') })),
    broken: [...shapes.broken, ...shapes.formed.filter((s) => !controlled(s)).map((s) => ({ pos: s.min, problem: 'top' as const }))],
  }
}

/** コイルは、どれも口のすぐ内側に置く。コイルのある口だけが電気を使う */
export function findSps(bp: Blueprint, values: MkValues): Found<Sps, 'coilport'> {
  const shapes = findShapes(bp, SPS)
  const inside = (v: Valve): string => key(addVec3(v.pos, directionVector(oppositeDirection(v.side))))
  const made = shapes.formed.map((s) => {
    const coils = new Set(s.inner.map(key))
    const fed = s.valves.filter((v) => coils.has(inside(v)))
    const loose = s.inner.find((p) => !fed.some((v) => inside(v) === key(p)))
    if (loose) return { pos: loose, problem: 'coilport' as const, formed: null }
    const doors = fed.map((v) => ({ pos: v.pos, input: [v.side], eject: [], pull: [] }))
    // 受けた電気を全部使う。満ちない入れ物として数える
    const device: MkDevice = { pos: s.min, id: 'sps', kind: 'storage', input: [], eject: [], pull: [], doors, ejectRate: fed.length * values.get('storage.spsPort'), capacity: Infinity, stored: 0, make: 0, use: 0, unknownUse: 0 }
    return { formed: { ...s, outlets: s.valves.filter((v) => isOut(bp, v.pos)), coils: coils.size, device } }
  })
  return { formed: made.flatMap((m) => m.formed ?? []), broken: [...shapes.broken, ...made.flatMap((m) => (m.formed ? [] : [{ pos: m.pos, problem: m.problem }]))] }
}

export function evaluateFusions(ctx: DeviceContext, list: readonly Fusion[]): readonly Fusing[] {
  const { bp, values } = ctx
  const ambient = ambientOf(ctx)
  /** 液体の管かタンクが、口につながっている */
  const wet = (v: Valve): boolean => /_(mechanical_pipe|fluid_tank)$/.test(bp.get(addVec3(v.pos, directionVector(v.side)))?.id.path ?? '')
  return list.map((f) => {
    // 燃料は 2 種類を半分ずつ入れるので、奇数は 1 少ない偶数になる
    const rate = 2 * Math.floor(Math.min(rateAt(ctx, f) ?? FIRST, FASTEST) / 2)
    const watered = f.valves.some(wet)
    // 始めの値のままだと、水の入る量が 0 になる。水で冷やすには、ほかの速さに変える
    const cooled = watered && rate !== FIRST
    const heat = rate * values.get('generators.energyPerFusionFuel')
    const air = values.get('generators.fusion_reactor.casingThermalConductivity')
    const water = cooled ? values.get('generators.fusion_reactor.waterHeatingRatio') : 0
    const over = heat / (air + water)
    const plasma = ambient + over + heat / TO_CASING
    const lasts = rate > 0 && plasma >= IGNITION
    const doors = f.valves.map((v) => ({ pos: v.pos, input: [], eject: f.outlets.includes(v) ? [v.side] : [], pull: [v.side] }))
    const device: MkDevice = { pos: f.min, id: 'fusion_reactor', kind: 'generator', input: [], eject: [], pull: [], doors, ejectRate: Infinity, capacity: values.get('generators.fusion_reactor.energyCapacity'), stored: 0, make: lasts ? over * air * values.get('generators.fusion_reactor.thermocoupleEfficiency') : 0, use: 0, unknownUse: 0 }
    return { ...f, out: air + water, rate, watered, cooled, plasma, casing: ambient + over, lasts, steam: lasts ? Math.trunc((EFFICIENCY * water * over) / values.get('general.energy_conversion.maxEnergyPerSteam')) : 0, device }
  })
}

const number = (v: number): string => v.toLocaleString('ja-JP', { maximumFractionDigits: 3 })

export function fusionAssumptions(list: readonly Fusing[], log: AssumptionLog): void {
  for (const f of list) log.add(`核融合炉は点火してあり、燃料は足りるだけ来るとみなした。入れる速さは設計図に入っていないので、始めの値（2 mB/t）か、仮の入出力で付けた値を使った。${f.watered ? '口に液体の管かタンクがあるので、水で冷やすとみなした。ただし、入れる速さが 2 mB/t のときは、ゲームで水が入らない' : '口に液体の管もタンクもないので、水で冷やさないとみなした'}`, f.min)
}

export function fusionIssues(fusions: readonly Fusing[], sps: readonly Sps[]): CalcIssue[] {
  const warn = (pos: Vec3, message: string): CalcIssue => ({ pos, message, severity: 'warning' })
  return [
    ...fusions.flatMap((f) => [
      ...(f.lasts ? [] : [warn(f.min, `核融合炉は、燃え続けません。プラズマは ${number(Math.round(f.plasma))} K で、1 億 K 要ります。燃料を入れる速さを上げてください。`)]),
      ...(f.watered && !f.cooled ? [warn(f.min, '核融合炉に、水が入りません。燃料を入れる速さが始めの値（2 mB/t）のときは、水をためられません。4 mB/t 以上に変えてください。')] : []),
      ...(f.outlets.length === 0 ? [warn(f.min, '核融合炉に、出す設定の口がありません。電気と蒸気を出すには、口を「出力」に変えてください。')] : []),
      ...(f.focused ? [] : [warn(f.min, '核融合炉に、レーザー集束行列がありません。点火のレーザーを当てるために、壁に置いてください。')]),
    ]),
    ...sps.flatMap((s) => [
      ...(s.coils === 0 ? [warn(s.min, 'SPS にコイルがないので、動きません。口のすぐ内側に置いてください。')] : []),
      ...(s.outlets.length === 0 ? [warn(s.min, 'SPS に、反物質を出す設定の口がありません。口を「出力」に変えてください。')] : []),
      ...(s.outlets.length === s.valves.length ? [warn(s.min, 'SPS に、ポロニウムを入れる設定の口がありません。口を「入力」に変えてください。')] : []),
    ]),
  ]
}

export const fusionValues = (list: readonly Fusing[], d: MkDevice, source: Provenance): CalcProbe['values'] =>
  list.flatMap((f) =>
    f.device !== d
      ? []
      : [
          { label: '燃料を入れる速さ', value: resolved(`${number(f.rate)} mB/t`, source) },
          { label: 'プラズマと壁の温度', value: resolved(`${number(Math.round(f.plasma))} K と ${number(Math.round(f.casing))} K`, source) },
          ...(f.cooled ? [{ label: 'できる蒸気', value: resolved(`${number(f.steam)} mB/t`, source) }] : []),
        ],
  )

/** SPS が受ける電気。ほかの機械が使ったあとの残り（MK-SPS） */
export function spsPower(graph: { readonly count: number; readonly edges: Parameters<typeof solveFlow>[0]; readonly charged: readonly number[] }, devices: readonly MkDevice[]): ReadonlyMap<MkDevice, number> {
  const list = devices.flatMap((d, i) => (d.id === 'sps' ? [i] : []))
  const total = (demand: readonly number[]): number => solveFlow(graph.edges, graph.charged, demand).met.reduce((a, b) => a + b, 0)
  const demand = Array.from({ length: graph.count }, (_, i) => devices[i]?.use ?? 0)
  const power = new Map<MkDevice, number>()
  for (const i of list) power.set(devices[i]!, total(demand.map((v, k) => (k === i ? devices[i]!.ejectRate : v))) - total(demand))
  return power
}

export const spsValues = (power: ReadonlyMap<MkDevice, number>, list: readonly Sps[], d: MkDevice, values: MkValues): CalcProbe['values'] =>
  list.flatMap((s) => {
    if (s.device !== d) return []
    const used = power.get(d)! / values.get('general.sps.energyPerInput')
    const made = (used * 20) / values.get('general.sps.inputPerAntimatter')
    return [
      { label: 'コイル', value: resolved(`${s.coils} 個`, 'blueprint') },
      { label: '受ける電気（多くて）', value: resolved(`${number(power.get(d)!)} J/t`, values.source) },
      { label: '使うポロニウム', value: resolved(`${number(used * 20)} mB/秒`, values.source) },
      { label: 'できる反物質', value: resolved(`${number(made)} mB/秒`, values.source) },
    ]
  })
