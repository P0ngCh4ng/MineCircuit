// 核分裂炉（docs/mekanism.md「組み立てる形」。MK-FISSION-SHAPE・MK-FISSION）。

import type { Blueprint } from '../../domain/blueprint'
import { DIRECTIONS, directionVector } from '../../domain/direction'
import { addVec3, type Vec3 } from '../../domain/vec3'
import type { AssumptionLog } from '../assumptionLog'
import type { CalcIssue, CalcProbe } from '../calcPlugin'
import { resolved, type Provenance } from '../provenance'
import type { DeviceContext } from './mkDevices'
import { ambientOf } from './mkHeat'
import { findShapes, type Shape, type ShapeProblem, type ShapeSpec } from './mkShape'
import { inletsOf, reachOf, type Valve } from './mkTubes'
import type { MkValues } from './mkValues'

const FISSION: ShapeSpec = { frame: 'fission_reactor_casing', valve: 'fission_reactor_port', others: ['fission_reactor_logic_adapter'], reactor: true, inner: /^mekanismgenerators:(fission_fuel|control_rod)_assembly$/ }

export type FissionProblem = 'fuel' | 'rod'

export interface Fission extends Shape {
  readonly assemblies: number
  /** 燃料集合体の、ほかの燃料集合体に触れていない面の数 */
  readonly surface: number
  /** 1 tick に燃やせる上限（mB） */
  readonly most: number
  readonly modes: Readonly<Record<'input' | 'output_coolant' | 'output_waste', readonly Valve[]>>
}

export interface Burning extends Fission {
  readonly rate: number
  readonly sodium: boolean
  readonly temperature: number
  /** 1 tick に熱くなる冷却材（mB）。水なら、同じ量の蒸気になる */
  readonly coolant: number
  /** 壊れ始めない、燃やす速さの上限 */
  readonly safe: number
}

/** 冷却材ごとの、1 mB が受け取る熱と、熱の伝わりやすさ */
export const SODIUM_HEAT = 5
const [WATER_SHARE, SODIUM_SHARE] = [0.5, 1]
const EFFICIENCY = 0.2
const BOILING = 373.15
/** この温度（K）を超えると壊れ始める */
const DANGER = 1200
/** 空気への伝わりにくさ */
const AIR = 20_010

const key = (p: Vec3): string => p.join()

export function findFissions(bp: Blueprint, values: MkValues): { readonly formed: readonly Fission[]; readonly broken: readonly { readonly pos: Vec3; readonly problem: ShapeProblem | FissionProblem }[] } {
  const shapes = findShapes(bp, FISSION)
  const made = shapes.formed.map((s) => fissionOf(bp, s, values))
  return { formed: made.flatMap((m) => ('problem' in m ? [] : [m])), broken: [...shapes.broken, ...made.flatMap((m) => ('problem' in m ? [m] : []))] }
}

/** 柱ごとに、すき間なく積んだ燃料集合体の、すぐ上に制御棒が 1 個 */
function fissionOf(bp: Blueprint, s: Shape, values: MkValues): Fission | { readonly pos: Vec3; readonly problem: FissionProblem } {
  const isFuel = (p: Vec3): boolean => bp.get(p)!.id.path === 'fission_fuel_assembly'
  const fuels = s.inner.filter(isFuel)
  if (s.inner.length === 0) return { pos: s.min, problem: 'fuel' }
  const columns = new Map<string, Vec3[]>()
  for (const p of s.inner) columns.set(`${p[0]} ${p[2]}`, [...(columns.get(`${p[0]} ${p[2]}`) ?? []), p])
  for (const list of columns.values()) {
    const column = [...list].sort((a, b) => a[1] - b[1])
    const gap = column.find((p, i) => p[1] !== column[0]![1] + i || isFuel(p) !== i < column.length - 1)
    if (gap || column.length < 2) return { pos: gap ?? column[0]!, problem: 'rod' }
  }
  const placed = new Set(fuels.map(key))
  const mode = (name: string): readonly Valve[] => s.valves.filter((v) => bp.get(v.pos)!.properties.mode === name)
  return {
    ...s,
    assemblies: fuels.length,
    surface: fuels.reduce((n, p) => n + DIRECTIONS.filter((d) => !placed.has(key(addVec3(p, directionVector(d))))).length, 0),
    most: fuels.length * values.get('generators.fission_reactor.burnPerAssembly'),
    modes: { input: mode('input'), output_coolant: mode('output_coolant'), output_waste: mode('output_waste') },
  }
}

/** 設定した速さは、設計図に入っていない。仮の入出力がなければ、始めの値とみなす */
export const rateAt = (ctx: DeviceContext, s: Shape): number | undefined => s.walls.map((p) => ctx.rates?.get(key(p))).find((r) => r !== undefined)

/** boilers は、熱い冷却材を受けるボイラーの口。つながっていれば、冷却材はナトリウム */
export function evaluateFissions(ctx: DeviceContext, list: readonly Fission[], boilers: readonly { readonly valves: readonly Valve[] }[]): readonly { readonly burning: Burning; readonly boilers: ReadonlySet<number> }[] {
  const { values } = ctx
  const ambient = ambientOf(ctx)
  const inlets = inletsOf(boilers)
  return list.map((f) => {
    const reached = reachOf(ctx, f.modes.output_coolant, inlets)
    const sodium = reached.size > 0
    const rate = Math.min(rateAt(ctx, f) ?? values.get('generators.fission_reactor.defaultBurnRate'), f.most)
    const each = values.get('generators.fission_reactor.energyPerFissionFuel')
    const capacity = f.walls.length * values.get('generators.fission_reactor.casingHeatCapacity')
    const leak = capacity / AIR
    const cooled = capacity * Math.min(1, f.surface / f.assemblies / values.get('generators.fission_reactor.surfaceAreaTarget')) * (sodium ? SODIUM_SHARE : WATER_SHARE)
    const still = ambient + (rate * each) / leak
    const hot = (rate * each + ambient * leak + BOILING * cooled) / (leak + cooled)
    const temperature = still <= BOILING ? still : hot
    const perHeat = sodium ? 1 / SODIUM_HEAT : EFFICIENCY / values.get('general.energy_conversion.maxEnergyPerSteam')
    return {
      boilers: reached,
      burning: { ...f, rate, sodium, temperature, coolant: Math.max(0, (temperature - BOILING) * cooled * perHeat), safe: Math.min(f.most, ((DANGER - BOILING) * cooled + (DANGER - ambient) * leak) / each) },
    }
  })
}

const number = (v: number): string => v.toLocaleString('ja-JP', { maximumFractionDigits: 2 })

export function fissionAssumptions(list: readonly Burning[], log: AssumptionLog): void {
  for (const f of list) log.add('核分裂炉と核融合炉は動いていて、燃料と冷却材は足りるだけ来るとみなした。燃やす速さは設計図に入っていないので、始めの値か、仮の入出力で付けた値を使った。つり合ったあとの値を出した', f.min)
}

export function fissionIssues(list: readonly Burning[]): CalcIssue[] {
  return list.flatMap((f) => {
    const warn = (message: string): CalcIssue => ({ pos: f.min, message, severity: 'warning' })
    return [
      ...(f.temperature > DANGER ? [warn(`核分裂炉が熱くなりすぎて、壊れ始めます。燃やす速さを ${number(Math.floor(f.safe * 100) / 100)} mB/t 以下にしてください。`)] : []),
      ...(f.modes.input.length === 0 ? [warn('核分裂炉に、燃料と冷却材を入れる設定の口がありません。口を「入力」に変えてください。')] : []),
      ...(f.modes.output_coolant.length === 0 ? [warn('核分裂炉に、熱い冷却材を出す設定の口がありません。口の設定を変えてください。')] : []),
      ...(f.modes.output_waste.length === 0 ? [warn('核分裂炉に、廃棄物を出す設定の口がありません。廃棄物があふれると、放射線がもれます。口の設定を変えてください。')] : []),
    ]
  })
}

export const fissionProbes = (list: readonly Burning[], source: Provenance): CalcProbe[] =>
  list.map((f) => ({
    pos: f.min,
    values: [
      { label: '大きさ', value: resolved(f.size.join(' × '), 'blueprint') },
      { label: '燃料集合体', value: resolved(`${f.assemblies} 個`, 'blueprint') },
      { label: '燃やす速さ', value: resolved(`${number(f.rate)} mB/t（上限 ${number(f.most)} mB/t）`, source) },
      { label: 'つり合ったあとの温度', value: resolved(`${number(f.temperature)} K`, source) },
      { label: '壊れ始めない速さの上限', value: resolved(`${number(Math.floor(f.safe * 100) / 100)} mB/t`, source) },
      { label: f.sodium ? '熱くなるナトリウム' : '減る水と、できる蒸気', value: resolved(`${number(f.coolant)} mB/t`, source) },
      { label: '出る廃棄物', value: resolved(`${number(f.rate)} mB/t`, source) },
    ],
  }))
