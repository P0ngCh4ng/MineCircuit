// 熱の導体・薪の加熱器・抵抗加熱器・熱の発電機の、つり合った温度（docs/mekanism.md「熱」）。

import type { BlockState } from '../../domain/blockState'
import { DIRECTIONS, directionVector, oppositeDirection, type Direction } from '../../domain/direction'
import { addVec3, type Vec3 } from '../../domain/vec3'
import type { RawNbt } from '../../domain/nbt'
import { nbtNumber } from '../nbtValues'
import { isMekanism, type Tier } from './mkBlocks'
import { allowed, assumeFuel, heaterUsage, PLAINS, powered, tankAmount, type DeviceContext } from './mkDevices'
import { readStacks } from './mkMachines'

export const HEAT = /^(.+_thermodynamic_conductor|fuelwood_heater|resistive_heater)$/
const CONDUCTOR = /^(basic|advanced|elite|ultimate)_thermodynamic_conductor$/
/** 熱を受け取るが、受け取ったあとをまだ計算しないブロック */
const SINKS = /^quantum_entangloporter$/
/** つながない面（MK-CABLE-SIDE と同じ番号） */
const NONE = 3
/** 空気へ逃げるときに足す数 */
const AIR = 10_000

export interface HeatNode {
  readonly pos: Vec3
  readonly id: string
  /** 1 tick に受ける熱 */
  readonly input: number
  readonly capacity: number
  /** 熱の伝わりにくさ */
  readonly resistance: number
  /** 周りの温度より高い分（K） */
  readonly over: number
  readonly temperature: number
}

export interface HeatEvaluation {
  /** つながったブロックごとの組 */
  readonly groups: readonly (readonly HeatNode[])[]
  readonly at: ReadonlyMap<string, HeatNode>
  /** 組み立てる形の番号 → 1 tick に受ける熱 */
  readonly given: ReadonlyMap<number, number>
  /** 組み立てる形へ熱を送る位置 */
  readonly senders: ReadonlySet<string>
  /** まだ計算しないブロックへつながっている位置 */
  readonly open: readonly Vec3[]
}

type Draft = Omit<HeatNode, 'over' | 'temperature'> & {
  /** 熱を送る向き */
  readonly sides: readonly Direction[]
  /** この面から受けるか */
  readonly takes: (d: Direction) => boolean
  /** 空気へ逃げる割合の合計 */
  readonly air: number
}

const key = (p: Vec3): string => p.join(',')
/** 抵抗加熱器・薪の加熱器・発電機の、熱の伝わりにくさ */
const MACHINE_RESISTANCE = 5
/** ボイラーと蒸発塔の、熱の伝わりにくさ */
const SHAPE_RESISTANCE = 1
const SIX = DIRECTIONS.length

/** 周りの温度（MK-CLIMATE） */
export const ambientOf = ({ climate }: Pick<DeviceContext, 'climate'>): number => 300 + 25 * (climate.temperature - PLAINS.temperature)

const isLava = (s: BlockState | null): boolean => s?.id.toString() === 'minecraft:lava' || s?.properties.fluid_logged === 'lava'

/** 熱の発電機が受ける熱（MK-HEAT） */
function generatorInput(ctx: DeviceContext, pos: Vec3, data: RawNbt | null): number {
  const burning = assumeFuel(ctx, tankAmount(data) >= ctx.values.get('generators.heat_generator.heatGenerationFluidRate') || readStacks(data).has(0)) && allowed(ctx, pos, data)
  const around = [ctx.bp.get(pos), ...DIRECTIONS.map((d) => ctx.bp.neighbor(pos, d))].filter(isLava).length
  return around * ctx.values.get('generators.heat_generator.heatGenerationLava') + (burning ? ctx.values.get('generators.heat_generator.heatGeneration') : 0)
}

function draftOf(ctx: DeviceContext, pos: Vec3, state: BlockState): Draft | null {
  const { bp, values } = ctx
  const { path } = state.id
  const data = bp.blockEntityAt(pos)
  const tier = CONDUCTOR.exec(path)?.[1] as Tier | undefined
  if (tier) {
    // 面の設定と赤石は、ケーブルと同じ（MK-HEAT-NET）
    const cut = nbtNumber(data, 'redstone') === 1 && powered(ctx, pos)
    const open = (d: Direction): boolean => !cut && nbtNumber(data, `connection${DIRECTIONS.indexOf(d)}`) !== NONE
    const resistance = values.get(`tier.transmitters.heat.${tier}InverseConduction`)
    return {
      pos, id: path, input: 0, resistance, takes: open,
      capacity: values.get(`tier.transmitters.heat.${tier}HeatCapacity`),
      sides: DIRECTIONS.filter(open),
      air: SIX / (AIR + values.get(`tier.transmitters.heat.${tier}Insulation`) + resistance),
    }
  }
  const machine = { pos, id: path, resistance: MACHINE_RESISTANCE, takes: () => true }
  const air = (insulation: number, sides = SIX): number => sides / (AIR + insulation + MACHINE_RESISTANCE)
  switch (path) {
    case 'fuelwood_heater': {
      const input = assumeFuel(ctx, (nbtNumber(data, 'burnTime') ?? 0) > 0 || readStacks(data).has(0)) ? values.get('general.heatPerFuelTick') * values.get('general.fuelwoodTickMultiplier') : 0
      return { ...machine, capacity: 100, input, sides: DIRECTIONS, air: air(10) }
    }
    case 'resistive_heater':
      return { ...machine, capacity: 100, input: allowed(ctx, pos, data) ? heaterUsage(data) * values.get('general.resistiveHeaterEfficiency') : 0, sides: DIRECTIONS, air: air(100) }
    case 'heat_generator':
      // 下の面だけ、断熱がなく、隣へ熱を送る。温度の差の半分を、電気を作るのに使う
      return { ...machine, capacity: 10, input: generatorInput(ctx, pos, data), sides: ['down'], air: air(100, SIX - 1) + air(0, 1) + 1 / (2 * 10) }
    default:
      return null
  }
}

/**
 * つり合った温度（MK-HEAT-FLOW）。1 tick に隣へ送る熱は、周りの温度との差 × 熱容量 ÷ 両方の伝わりにくさの和。隣の温度は関係ない。
 * 熱の出入りが等しくなる温度を、連立の一次式で解く
 */
export function evaluateHeat(ctx: DeviceContext, sinks: ReadonlyMap<string, number> = new Map()): HeatEvaluation {
  const drafts: Draft[] = []
  ctx.bp.forEachBlock((pos, state) => {
    const draft = isMekanism(state.id.namespace) ? draftOf(ctx, pos, state) : null
    if (draft) drafts.push(draft)
  })
  const numbers = new Map(drafts.map((d, i) => [key(d.pos), i]))
  const open: Vec3[] = []
  const sent: { readonly from: number; readonly to: number; readonly rate: number }[] = []
  // 送る先と、その割合
  const links = drafts.map((d, from) =>
    d.sides.flatMap((side) => {
      const at = addVec3(d.pos, directionVector(side))
      const to = numbers.get(key(at))
      if (to === undefined) {
        const sink = sinks.get(key(at))
        if (sink !== undefined) sent.push({ from, to: sink, rate: 1 / (d.resistance + SHAPE_RESISTANCE) })
        const next = ctx.bp.get(at)?.id
        if (next && isMekanism(next.namespace) && SINKS.test(next.path)) open.push(d.pos)
        return []
      }
      return drafts[to]!.takes(oppositeDirection(side)) ? [{ to, rate: 1 / (d.resistance + drafts[to]!.resistance) }] : []
    }),
  )
  // 行は受ける側、列は送る側。数は、周りより多い熱
  const rows = drafts.map((d, i) => new Map([[i, d.air + links[i]!.reduce((s, l) => s + l.rate, 0)]]))
  links.forEach((list, i) => list.forEach(({ to, rate }) => rows[to]!.set(i, -rate)))
  // 組み立てる形は、受けた熱を返さない（MK-HEAT-SHAPE）
  for (const { from, rate } of sent) rows[from]!.set(from, rows[from]!.get(from)! + rate)
  const heat = solveLinear(rows, drafts.map((d) => d.input))
  const ambient = ambientOf(ctx)
  const nodes = drafts.map(({ pos, id, input, capacity, resistance }, i): HeatNode => ({ pos, id, input, capacity, resistance, over: heat[i]! / capacity, temperature: ambient + heat[i]! / capacity }))

  const seen = new Set<number>()
  const beside = nodes.map((): number[] => [])
  links.forEach((list, i) => list.forEach(({ to }) => (beside[i]!.push(to), beside[to]!.push(i))))
  const groups = nodes.flatMap((_, i) => {
    if (seen.has(i)) return []
    const group = new Set([i])
    for (const k of group) for (const j of beside[k]!) group.add(j)
    for (const k of group) seen.add(k)
    return [[...group].map((k) => nodes[k]!)]
  })
  const given = new Map<number, number>()
  for (const s of sent) given.set(s.to, (given.get(s.to) ?? 0) + heat[s.from]! * s.rate)
  return { given, senders: new Set(sent.map((s) => key(drafts[s.from]!.pos))), groups, at: new Map(nodes.map((n) => [key(n.pos), n])), open }
}

/** 0 の多い連立一次式を、つながりの少ない行から消して解く。対角の数が一番大きいので、行の入れ替えは要らない */
function solveLinear(rows: readonly Map<number, number>[], right: readonly number[]): number[] {
  const value = [...right]
  const users = rows.map(() => new Set<number>())
  rows.forEach((row, i) => [...row.keys()].forEach((k) => users[k]!.add(i)))
  const left = new Set(rows.keys())
  const order: number[] = []
  while (left.size > 0) {
    let at = -1
    for (const i of left) if (at < 0 || rows[i]!.size < rows[at]!.size) at = i
    left.delete(at)
    order.push(at)
    const pivot = rows[at]!
    for (const i of users[at]!) {
      if (!left.has(i)) continue
      const row = rows[i]!
      const factor = row.get(at)! / pivot.get(at)!
      row.delete(at)
      value[i]! -= factor * value[at]!
      for (const [k, v] of pivot) {
        if (k === at) continue
        row.set(k, (row.get(k) ?? 0) - factor * v)
        users[k]!.add(i)
      }
    }
  }
  const out = new Array<number>(rows.length).fill(0)
  for (const i of order.reverse()) {
    let sum = value[i]!
    for (const [k, v] of rows[i]!) if (k !== i) sum -= v * out[k]!
    out[i] = sum / rows[i]!.get(i)!
  }
  return out
}
