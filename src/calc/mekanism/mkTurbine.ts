// 蒸気タービン（docs/mekanism.md「組み立てる形」。MK-TURBINE・MK-STEAM）。

import type { Blueprint } from '../../domain/blueprint'
import { directionVector, oppositeDirection, DIRECTIONS, type Direction } from '../../domain/direction'
import { addVec3, type Vec3 } from '../../domain/vec3'
import type { AssumptionLog } from '../assumptionLog'
import type { CalcIssue, CalcProbe } from '../calcPlugin'
import { nbtNumber } from '../nbtValues'
import { resolved, type Provenance } from '../provenance'
import { connected } from './mkBoiler'
import { powered, type DeviceContext, type MkDevice } from './mkDevices'
import { findShapes, type Shape, type ShapeProblem, type ShapeSpec } from './mkShape'
import type { Boiling } from './mkThermal'
import type { MkValues } from './mkValues'

const TURBINE: ShapeSpec = {
  frame: 'turbine_casing',
  valve: 'turbine_valve',
  others: ['turbine_vent'],
  widest: 17,
  inner: /^mekanism(:pressure_disperser|generators:(turbine_rotor|rotational_complex|electromagnetic_coil|saturating_condenser))$/,
}
/** 羽根の数の上限。1 mB の蒸気の電気は、羽根がこの数のときの割合で決まる */
const MOST_BLADES = 28

export type TurbineProblem = 'even' | 'complex' | 'rotor' | 'narrow' | 'coil' | 'ring' | 'condenser' | 'vent'

export interface Turbine extends Shape {
  readonly blades: number
  readonly coils: number
  readonly condensers: number
  readonly vents: number
  /** 1 tick に使える蒸気の上限（mB） */
  readonly most: number
  /** 蒸気 1 mB からできる電気（J） */
  readonly perSteam: number
  /** 蒸気の入る量（mB） */
  readonly steam: number
  readonly capacity: number
  /** 1 tick に水に戻せる量（mB） */
  readonly condensed: number
}

export interface Spinning extends Turbine {
  /** 1 tick に使う蒸気。ボイラーの蒸気で足りなければ、most より少ない */
  readonly used: number
  /** つながったボイラーの蒸気だけで動く */
  readonly fed: boolean
  readonly device: MkDevice
}

const key = (p: Vec3): string => p.join()

export function findTurbines(bp: Blueprint, values: MkValues): { readonly formed: readonly Turbine[]; readonly broken: readonly { readonly pos: Vec3; readonly problem: ShapeProblem | TurbineProblem }[] } {
  const shapes = findShapes(bp, TURBINE)
  const made = shapes.formed.map((s) => turbineOf(bp, s, values))
  return { formed: made.flatMap((m) => ('problem' in m ? [] : [m])), broken: [...shapes.broken, ...made.flatMap((m) => ('problem' in m ? [m] : []))] }
}

/** 真ん中の柱は、下からローター、回転機構、コイルの順。回転機構の段を、圧力分散器で囲む */
function turbineOf(bp: Blueprint, s: Shape, values: MkValues): Turbine | { readonly pos: Vec3; readonly problem: TurbineProblem } {
  const bad = (problem: TurbineProblem, pos: Vec3 = s.min): { readonly pos: Vec3; readonly problem: TurbineProblem } => ({ pos, problem })
  const [length, height, width] = s.size
  if (length % 2 === 0 || width % 2 === 0) return bad('even')
  const [x, z] = [s.min[0] + (length - 1) / 2, s.min[2] + (width - 1) / 2]
  const of = (name: string): readonly Vec3[] => s.inner.filter((p) => bp.get(p)!.id.path === name)
  const centered = (p: Vec3): boolean => p[0] === x && p[2] === z

  const complexes = of('rotational_complex')
  const level = complexes[0]?.[1]
  if (level === undefined || complexes.length > 1 || !centered(complexes[0]!)) return bad('complex', complexes.at(-1))
  const floors = level - s.min[1] - 1
  const rotors = of('turbine_rotor')
  const stray = rotors.find((p) => !centered(p) || p[1] > level)
  if (stray || rotors.length !== floors) return bad('rotor', stray ?? complexes[0])
  const radius = (Math.min(length, width) - 3) / 2
  if (radius < Math.floor((floors + 2) / 4)) return bad('narrow', complexes[0])

  const coils = of('electromagnetic_coil')
  const placed = new Set(coils.map(key))
  const above: Vec3 = [x, level + 1, z]
  if (!placed.has(key(above)) || connected(above, (p) => placed.has(key(p))).length !== coils.length) return bad('coil', coils[0])
  const ring = of('pressure_disperser')
  if (ring.length !== (radius * 2 + 1) ** 2 - 1 || ring.some((p) => p[1] !== level || Math.abs(p[0] - x) > radius || Math.abs(p[2] - z) > radius)) return bad('ring', ring[0])
  const condensers = of('saturating_condenser')
  const low = condensers.find((p) => p[1] <= level)
  if (low) return bad('condenser', low)
  const vents = s.walls.filter((p) => bp.get(p)!.id.path === 'turbine_vent')
  const under = vents.find((p) => p[1] < level)
  if (under) return bad('vent', under)

  const blades = rotors.reduce((n, p) => n + (nbtNumber(bp.blockEntityAt(p), 'blades') ?? 0), 0)
  const volume = length * width * floors
  // 流れる量の元になる数は、囲んだ数ではなく、段の広さから決まる
  const flow = volume * ((length - 2) * (width - 2) - 1) * values.get('generators.turbine.turbineDisperserGasFlow')
  const steam = volume * values.get('generators.turbine.gasPerTank')
  // ゲームは、電気の量を小数 4 桁で切り捨てる
  const each = Math.floor((values.get('general.energy_conversion.maxEnergyPerSteam') / MOST_BLADES) * 10_000) / 10_000
  return {
    ...s,
    blades,
    coils: coils.length,
    condensers: condensers.length,
    vents: vents.length,
    most: Math.min(flow, vents.length * values.get('generators.turbine.turbineVentGasFlow'), steam),
    perSteam: each * Math.min(blades, coils.length * values.get('generators.turbine.turbineBladesPerCoil')),
    steam,
    capacity: length * width * height * values.get('generators.turbine.energyCapacityPerVolume'),
    condensed: condensers.length * values.get('generators.turbine.condenserRate'),
  }
}

/** 管の面の設定。1 送る、2 引き出す、3 つながない */
const [PUSH, PULL, NONE] = [1, 2, 3]

/** ボイラーの蒸気が届くタービンは、その量を、使える量の割合で分ける。ほかは、足りるだけ来るとみなす（MK-STEAM） */
export function evaluateTurbines(ctx: DeviceContext, turbines: readonly Turbine[], boilers: readonly Boiling[]): readonly Spinning[] {
  const { bp } = ctx
  const side = (pos: Vec3, d: Direction): number => {
    const data = bp.blockEntityAt(pos)
    return nbtNumber(data, 'redstone') === 1 && powered(ctx, pos) ? NONE : (nbtNumber(data, `connection${DIRECTIONS.indexOf(d)}`) ?? 0)
  }
  const isTube = (p: Vec3): boolean => /^mekanism:\w+_pressurized_tube$/.test(bp.get(p)?.id.toString() ?? '')
  const inlets = new Map(turbines.flatMap((t, i) => t.valves.map((v) => [`${key(v.pos)} ${v.side}`, i] as const)))
  /** ボイラーごとの、蒸気が届くタービン */
  const reach = boilers.map((b) => {
    const found = new Set<number>()
    const tubes: Vec3[] = []
    const seen = new Set<string>()
    const visit = (from: Vec3, d: Direction, first: boolean): void => {
      const at = addVec3(from, directionVector(d))
      const back = oppositeDirection(d)
      const inlet = inlets.get(`${key(at)} ${back}`)
      if (inlet !== undefined && (first || side(from, d) !== PULL)) found.add(inlet)
      if (!isTube(at) || seen.has(key(at)) || side(at, back) === NONE || (first && side(at, back) === PUSH)) return
      seen.add(key(at))
      tubes.push(at)
    }
    for (const v of b.valves) if (bp.get(v.pos)!.properties.mode === 'output_steam') visit(v.pos, v.side, true)
    for (const t of tubes) for (const d of DIRECTIONS) if (side(t, d) !== NONE) visit(t, d, false)
    return found
  })
  const fed = new Set(reach.flatMap((r) => [...r]))
  const got = turbines.map((t, i) =>
    !fed.has(i)
      ? t.most
      : boilers.reduce((n, b, k) => {
          const all = [...reach[k]!].reduce((m, j) => m + turbines[j]!.most, 0)
          return n + (reach[k]!.has(i) && all > 0 ? (b.rate * t.most) / all : 0)
        }, 0),
  )
  return turbines.map((t, i) => {
    const used = Math.min(t.most, got[i]!)
    const doors = t.valves.map((v) => ({ pos: v.pos, input: [], eject: [v.side], pull: [v.side] }))
    const device: MkDevice = { pos: t.min, id: 'turbine', kind: 'generator', input: [], eject: [], pull: [], doors, ejectRate: Infinity, capacity: t.capacity, stored: 0, make: used * t.perSteam, use: 0, unknownUse: 0 }
    return { ...t, used, fed: fed.has(i), device }
  })
}

const number = (v: number): string => v.toLocaleString('ja-JP', { maximumFractionDigits: 1 })

export function turbineAssumptions(list: readonly Spinning[], log: AssumptionLog): void {
  for (const t of list) log.add(t.fed ? 'ボイラーにつながった蒸気タービンは、ボイラーの蒸気だけで動くとみなした' : 'ボイラーにつながっていない蒸気タービンには、蒸気が足りるだけ来るとみなした', t.min)
}

export function turbineIssues(list: readonly Spinning[]): CalcIssue[] {
  return list.flatMap((t) => {
    const warn = (message: string): CalcIssue => ({ pos: t.min, message, severity: 'warning' })
    const reasons = [
      ...(t.valves.length === 0 ? ['蒸気タービンに口がありません。蒸気を入れ、電気を出す口を、壁の面に置いてください。'] : []),
      ...(t.blades === 0 ? ['蒸気タービンに羽根がないので、電気を作りません。ローターに羽根を付けてください。'] : []),
      ...(t.vents === 0 ? ['蒸気タービンに通気口がないので、動きません。回転機構の段か、それより上の壁に置いてください。'] : []),
      ...(t.steam === 0 ? ['蒸気タービンにローターがないので、動きません。回転機構を上げて、下にローターを置いてください。'] : []),
      ...(t.steam > 0 && t.size[0] * t.size[2] === 9 ? ['横が 3 × 3 の蒸気タービンは、圧力分散器を置けないので動きません。5 × 5 より大きくしてください。'] : []),
    ]
    if (reasons.length > 0) return reasons.map(warn)
    return t.used < t.most ? [warn(`ボイラーの蒸気が足りないので、蒸気タービンは一番速いときの ${number((t.used / t.most) * 100)}% で動きます。`)] : []
  })
}

export const turbineValues = (list: readonly Spinning[], d: MkDevice, source: Provenance): CalcProbe['values'] =>
  list.flatMap((t) =>
    t.device !== d
      ? []
      : [
          { label: '大きさ', value: resolved(t.size.join(' × '), 'blueprint') },
          { label: '使う蒸気', value: resolved(`${number(t.used)} mB/t（上限 ${number(t.most)} mB/t）`, source) },
          { label: '水に戻る量', value: resolved(`${number(Math.min(t.used, t.condensed))} mB/t`, source) },
          { label: '羽根・コイル・通気口・復水器', value: resolved(`${t.blades} 枚・${t.coils} 個・${t.vents} 個・${t.condensers} 個`, 'blueprint') },
        ],
  )
