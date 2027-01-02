// 蒸発塔とボイラーの、つり合った温度と速さ（docs/mekanism.md「組み立てる形」。MK-TOWER・MK-BOIL）。

import type { Blueprint } from '../../domain/blueprint'
import { addVec3, type Vec3 } from '../../domain/vec3'
import type { RecipeBook } from '../../io/modpack/recipes'
import type { AssumptionLog } from '../assumptionLog'
import type { CalcIssue, CalcProbe } from '../calcPlugin'
import { resolved, type Provenance } from '../provenance'
import type { Boiler } from './mkBoiler'
import type { DeviceContext, MkDevice } from './mkDevices'
import { ambientOf } from './mkHeat'
import type { ShapeEvaluation } from './mkMatrix'
import type { Shape } from './mkShape'

export interface Tower extends Shape {
  readonly temperature: number
  readonly heat: number
  /** 角の上の、空の見える発展型太陽光発電機 */
  readonly solars: number
  /** 1 tick にレシピを処理する回数。1 より小さいときもある */
  readonly runs: number
}

export interface Boiling extends Boiler {
  readonly temperature: number
  readonly heat: number
  /** 1 tick にできる蒸気（mB）。同じ量の水が減る */
  readonly rate: number
  /** 核分裂炉の熱いナトリウムを受ける */
  readonly hot: boolean
  /** 過熱器の数で決まる上限に届いている */
  readonly capped: boolean
}

export interface ThermalEvaluation {
  readonly towers: readonly Tower[]
  readonly boilers: readonly Boiling[]
}

const key = (p: Vec3): string => p.join()
/** 速さの元になる温度（K）：始まりと、上限 */
const [BASE, HOTTEST] = [300, 3000]
/** 蒸発塔の高さの上限 */
const TALLEST = 18
/** 水が沸く温度（K） */
const BOILING = 373.15
/** 熱を蒸気に変える割合 */
const EFFICIENCY = 0.2
/** ボイラーの壁 1 個の熱容量と、空気への伝わりにくさ */
const [WALL_HEAT, WALL_AIR] = [50, 110_001]

/** 熱を受ける位置 → 組み立てる形の番号。蒸発塔は口だけ、ボイラーはガラスのほかの壁が受ける（MK-HEAT-SHAPE） */
export function heatSinks(bp: Blueprint, { towers, boilers }: ShapeEvaluation): ReadonlyMap<string, number> {
  const walls = boilers.map((b) => b.walls.filter((p) => !bp.get(p)!.id.path.endsWith('_glass')))
  return new Map([...towers.map((t) => t.valves.map((v) => v.pos)), ...walls].flatMap((list, i) => list.map((p) => [key(p), i] as const)))
}

export function evaluateThermal(ctx: DeviceContext, { towers, boilers }: ShapeEvaluation, given: ReadonlyMap<number, number>, devices: readonly MkDevice[], hot: ReadonlyMap<number, number> = new Map()): ThermalEvaluation {
  const sunny = new Set(devices.flatMap((d) => (d.id === 'advanced_solar_generator' && d.idle !== 'sky' ? [key(d.pos)] : [])))
  const ambient = ambientOf(ctx)
  const heatOf = (i: number): number => given.get(i) ?? 0
  return {
    towers: towers.map((t, i) => towerOf(ctx, t, heatOf(i), ambient, sunny)),
    boilers: boilers.map((b, i) => boilingOf(ctx, b, heatOf(towers.length + i) + (hot.get(i) ?? 0), ambient, hot.has(i))),
  }
}

/** 逃げる熱は、周りの温度との差の平方根に比例する */
function towerOf({ values }: DeviceContext, t: Shape, heat: number, ambient: number, sunny: ReadonlySet<string>): Tower {
  const height = t.size[1]
  const solars = [[0, 0], [3, 0], [0, 3], [3, 3]].filter(([x, z]) => sunny.has(key(addVec3(t.min, [x!, height - 1, z!])))).length
  const rise = solars * values.get('general.thermal_evaporation.solarMultiplier') + heat / (values.get('general.thermal_evaporation.heatCapacity') * height)
  const temperature = ambient + (rise / values.get('general.thermal_evaporation.heatDissipation')) ** 2
  return { ...t, temperature, heat, solars, runs: towerRuns((Math.min(temperature, HOTTEST) - BASE) * values.get('general.thermal_evaporation.tempMultiplier') * (height / TALLEST)) }
}

/** 1 より遅いときは、何 tick かに 1 回 */
export const towerRuns = (speed: number): number => (speed <= 0 ? 0 : speed < 1 ? 1 / Math.ceil(1 / speed) : Math.trunc(speed))

/** 沸く温度より高い分の熱の、決まった割合が蒸気になる */
function boilingOf({ values }: DeviceContext, b: Boiler, heat: number, ambient: number, hot: boolean): Boiling {
  const capacity = WALL_HEAT * b.walls.length
  const leak = capacity / WALL_AIR
  const perHeat = EFFICIENCY / values.get('general.energy_conversion.maxEnergyPerSteam')
  const most = values.get('general.superheatingHeatTransfer') * b.elements
  const still = ambient + heat / leak
  if (still <= BOILING) return { ...b, hot, heat, temperature: still, rate: 0, capped: false }
  const used = capacity * values.get('general.boilerWaterConductivity')
  const boiling = (heat + ambient * leak + BOILING * used) / (leak + used)
  const capped = (boiling - BOILING) * used > most
  const temperature = capped ? ambient + (heat - most) / leak : boiling
  return { ...b, hot, heat, temperature, capped, rate: Math.floor(perHeat * (capped ? most : (boiling - BOILING) * used)) }
}

const number = (v: number): string => v.toLocaleString('ja-JP', { maximumFractionDigits: 1 })

export function thermalAssumptions(e: ThermalEvaluation, log: AssumptionLog): void {
  for (const t of [...e.towers, ...e.boilers]) log.add('蒸発塔とボイラーの速さは、温度がつり合ったあとの値とした。つり合うまで 10 分より長くかかることがある。水などの液体は、足りるだけ来るとみなした', t.min)
}

export function thermalIssues(e: ThermalEvaluation): CalcIssue[] {
  const warn = (pos: Vec3, message: string): CalcIssue => ({ pos, message, severity: 'warning' })
  return [
    ...e.towers.flatMap((t) => (t.runs === 0 ? [warn(t.min, '蒸発塔が温まらないので、動きません。上の角に発展型太陽光発電機を置くか、口に加熱器か熱の導体をつないでください。')] : [])),
    ...e.boilers.flatMap((b) => [
      ...(b.rate === 0 ? [warn(b.min, `ボイラーの水が沸きません。温度は ${number(b.temperature)} K で、${BOILING} K 要ります。壁に加熱器か熱の導体をつないでください。`)] : []),
      ...(b.capped ? [warn(b.min, '過熱器が足りないので、熱が余ります。過熱器を増やしてください。')] : []),
      ...(b.hot && !b.returns ? [warn(b.min, 'ボイラーに、冷えたナトリウムを出す設定の口がありません。たまると、熱を受けなくなります。口の設定を変えてください。')] : []),
      ...(b.outlets.length > 0 ? [] : [warn(b.min, 'ボイラーに、蒸気を出す設定の口がありません。口を「蒸気を出す」に変えてください。')]),
    ]),
  ]
}

export function thermalProbes(e: ThermalEvaluation, book: RecipeBook | null, source: Provenance): CalcProbe[] {
  const common = (s: Tower | Boiling) => [
    { label: '大きさ', value: resolved(s.size.join(' × '), 'blueprint') },
    { label: '1 tick に受ける熱', value: resolved(number(s.heat), source) },
    { label: 'つり合ったあとの温度', value: resolved(`${number(s.temperature)} K`, source) },
  ]
  const recipes = book?.recipes.filter((r) => r.type === 'mekanism:evaporating') ?? []
  return [
    ...e.towers.map((t) => ({
      pos: t.min,
      values: [
        ...common(t),
        { label: '太陽光の発電機', value: resolved(`${t.solars} 台`, 'blueprint') },
        ...recipes.map((r) => {
          const [from, to] = [r.flux!.inputs[0]!, r.flux!.outputs[0]!]
          return { label: 'できる量', value: resolved(`${from.id} ${number(from.amount * t.runs * 20)} mB/秒 → ${to.id} ${number(to.amount * t.runs * 20)} mB/秒`, source) }
        }),
      ],
    })),
    ...e.boilers.map((b) => ({
      pos: b.min,
      values: [
        ...common(b),
        { label: 'できる蒸気', value: resolved(`${number(b.rate)} mB/t`, source) },
        { label: '過熱器', value: resolved(`${b.elements} 個`, 'blueprint') },
        { label: '水と蒸気の入る量', value: resolved(`${number(b.water)} mB と ${number(b.steam)} mB`, source) },
      ],
    })),
  ]
}
