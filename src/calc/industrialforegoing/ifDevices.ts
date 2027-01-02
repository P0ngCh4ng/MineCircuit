// ブロック 1 つ分の、作る電気・使う電気・1 回の長さ（docs/industrial-foregoing.md「発電機」「電気で動く機械」）。

import type { BlockState } from '../../domain/blockState'
import { DIRECTIONS } from '../../domain/direction'
import type { RawNbt } from '../../domain/nbt'
import type { Vec3 } from '../../domain/vec3'
import { furnaceTicks } from '../furnaceFuel'
import { nbtCompound, nbtNumber, nbtString } from '../nbtValues'
import { CHARGER, CHARGER_STORE, IF_GENERATORS, IF_MACHINES, MYCELIAL_STORE, mycelialOf, REACTOR, type IfMachine } from './ifBlocks'
import { burnOf, isWet, WET } from './ifFuels'
import { planOf, type Plan, type PlanContext } from './ifPlans'
import { workArea, type Box } from './ifRange'
import { facingOf, readAddons, readSlots, readTank, redstoneMode } from './ifStores'

export interface IfDevice {
  readonly pos: Vec3
  /** namespace を除いた名前 */
  readonly id: string
  readonly kind: 'generator' | 'machine' | 'charger'
  readonly stored: number
  readonly capacity: number
  /** 1 tick に 1 つの面を通る上限 */
  readonly transfer: number
  /** 1 tick に作る電気 */
  readonly make: number
  /** 仕事を続けるのに使う電気（1 tick の平均） */
  readonly use: number
  /** 仕事があるかを、設計図から決められない機械の、仕事が続いたときの電気 */
  readonly unknownUse: number
  /** たまっていないと動かないが、減らない電気（IF-PLACER） */
  readonly holds?: number
  /** 1 回の長さ（tick） */
  readonly cycle?: number
  /** 電気がないときの、1 回の長さ */
  readonly slowCycle?: number
  /** 1 回に処理する回数（処理アドオン） */
  readonly operations?: number
  readonly plan?: Plan
  readonly area?: Box
  /** 範囲アドオンで広げられる */
  readonly spec?: IfMachine
  /** 赤石の設定で止まっている。once は、信号が来るたびに 1 回だけ動く */
  readonly paused?: 'redstone' | 'once'
  readonly burning?: { readonly what: string; readonly ticks: number; readonly unit: '個' | 'mB'; readonly each: number; /** 今の燃料でもつ tick */ readonly lasts: number }
  /** 菌糸の発電機の持ち主 */
  readonly owner?: string
}

/** 赤石の信号が来ているか。隣のレッドストーンブロックだけを調べる */
function powered({ bp, log }: PlanContext, pos: Vec3): boolean {
  log.add('赤石の信号は、隣のレッドストーンブロックだけを調べた。ほかの出どころはないとみなした', pos)
  return DIRECTIONS.some((d) => bp.neighbor(pos, d)?.id.toString() === 'minecraft:redstone_block')
}

/** 赤石の設定（IF-REDSTONE） */
export function pausedBy(ctx: PlanContext, pos: Vec3, data: RawNbt | null): Pick<IfDevice, 'paused'> {
  const mode = redstoneMode(data)
  if (mode === 'once') return { paused: 'once' }
  return mode !== 'ignore' && powered(ctx, pos) !== (mode === 'with_redstone') ? { paused: 'redstone' } : {}
}

/** ためた電気。充電器だけは、もう 1 つ内側にある */
const storedOf = (data: RawNbt | null): number => nbtNumber(data, 'energyStorage') ?? nbtNumber(nbtCompound(data, 'energyStorage'), 'energy') ?? 0

/** 実数のアドオンの値を掛けて切り捨てる（IF-ADDON）。ゲームは 32 ビットの小数で計算する */
export const shortened = (ticks: number, efficiency: number): number => Math.floor(Math.fround(ticks * Math.fround(efficiency)))

/** 機械。レーザードリルは、基部が見つかったか（found）で動くかが決まる */
function machine(ctx: PlanContext, pos: Vec3, id: string, state: BlockState, data: RawNbt | null, made: string | undefined, found: boolean): IfDevice {
  const spec = IF_MACHINES[id]!
  const { speed, efficiency, processing, range } = readAddons(data)
  const area = spec.range ? workArea(spec.range, pos, facingOf(state), spec.ranged ? range : null) : null
  const plan: Plan = id === 'laser_drill' && !found ? { uses: [], makes: [], runs: 0, idle: 'target' } : planOf(id, { ...ctx, pos, data, spec, area, made })
  const max = shortened(spec.fixedTicks ? (plan.ticks ?? 100) : (plan.ticks ?? ctx.values.get(spec, 'maxProgress')), efficiency)
  const power = spec.fixedPower ?? ctx.values.get(spec, spec.type === 'processing' ? 'powerPerTick' : 'powerPerOperation')
  const paused = pausedBy(ctx, pos, data)
  const on = plan.runs > 0 && !paused.paused
  // IF-PROCESS は 1 tick ごと、IF-WORK は 1 回ごとに電気を使う
  const turn = (wait: number): number => Math.max(1, Math.ceil((spec.type === 'processing' ? max : Math.trunc(max * wait)) / speed))
  const cycle = turn(spec.wait ?? 1)
  const rate = on && !spec.free ? (spec.type === 'processing' ? power : (power * processing) / cycle) : 0
  const sure = !plan.unsure && id !== 'mechanical_dirt'
  const capacity = ctx.values.get(spec, 'maxStoredPower')
  return {
    pos, id, kind: 'machine', stored: storedOf(data), capacity, transfer: capacity, make: 0, use: sure ? rate : 0, unknownUse: sure ? 0 : rate,
    cycle, operations: processing, plan, spec, ...(spec.free ? { holds: power } : {}), ...(plan.unpowered ? { slowCycle: turn(plan.unpowered.wait) } : {}), ...(area ? { area } : {}), ...paused,
  }
}

type Made = Pick<IfDevice, 'make' | 'burning'>

/** 燃料を、使い切るまで燃やす。left は、今燃えている分の残り */
function burn({ mode, log }: PlanContext, left: number, now: number, fuel: { what: string; unit: '個' | 'mB'; each: number; times: number; ticks: number | null; make: number } | null): Made {
  if (fuel && fuel.ticks !== null) {
    const { what, unit, each, times, ticks, make } = fuel
    return { make, burning: { what, unit, each, ticks, lasts: left + times * ticks } }
  }
  if (fuel) log.add(`${fuel.what} の燃える時間が分からない。燃料として、燃え続けるとみなした`)
  if (fuel || left > 0) return { make: fuel?.make ?? now }
  if (mode === 'saved' || now === 0) return { make: 0 }
  log.add('燃料の入っていない発電機に、足りるだけ入るとみなした')
  return { make: now }
}

/** 発電機（IF-GENERATOR） */
function generator(ctx: PlanContext, pos: Vec3, id: string, data: RawNbt | null): IfDevice {
  const left = nbtNumber(nbtCompound(data, 'progressBar'), 'Tick') ?? 0
  const common = { pos, id, kind: 'generator' as const, stored: storedOf(data), use: 0, unknownUse: 0 }
  const type = mycelialOf(id)
  if (type) {
    const wet = isWet(type)
    const tank = wet ? readTank(data, 'input_0') : null
    const item = readSlots(data, wet ? 'input_1' : 'input_0').get(0)
    const out = type === 'disenchantment' && readSlots(data, 'input_1').size > 0
    const found = out ? null : burnOf(type, item, tank)
    const times = wet ? Math.min(Math.floor((tank?.amount ?? 0) / WET[type].amount), type === 'magma' ? Infinity : (item?.count ?? 0)) : (item?.count ?? 0)
    const fuel = found && { what: wet ? tank!.id : item!.id, unit: wet ? ('mB' as const) : ('個' as const), each: wet ? WET[type].amount : 1, times, ticks: found[0], make: found[1] }
    return { ...common, capacity: MYCELIAL_STORE, transfer: MYCELIAL_STORE, owner: nbtString(data, 'owner') ?? '', ...burn(ctx, left, left > 0 ? (nbtNumber(data, 'powerGeneration') ?? 0) : 0, fuel) }
  }
  if (!(id in IF_GENERATORS)) return { ...common, capacity: REACTOR.capacity, transfer: REACTOR.capacity, owner: nbtString(data, 'owner') ?? '', make: 0 }
  const spec = IF_GENERATORS[id as keyof typeof IF_GENERATORS]
  const make = ctx.values.get(spec, 'powerPerTick')
  const item = readSlots(data, 'fuel').get(0)
  const tank = readTank(data, 'biofuel')
  const fuel =
    id === 'pitiful_generator'
      ? item && { what: item.id, unit: '個' as const, each: 1, times: item.count, ticks: furnaceTicks(item.id), make }
      : tank && { what: tank.id, unit: 'mB' as const, each: 1, times: tank.amount, ticks: BIOFUEL_TICKS, make }
  return { ...common, capacity: ctx.values.get(spec, 'maxStoredPower'), transfer: ctx.values.get(spec, 'extractionRate'), ...burn(ctx, left, make, fuel ?? null) }
}
/** バイオ燃料 1 mB で動く時間 */
const BIOFUEL_TICKS = 4

/** 基部以外のブロック */
export function readDevice(ctx: PlanContext, pos: Vec3, id: string, state: BlockState, made: string | undefined, found: boolean): IfDevice {
  const data = ctx.bp.blockEntityAt(pos)
  if (id in IF_MACHINES) return machine(ctx, pos, id, state, data, made, found)
  if (id === CHARGER) return { pos, id, kind: 'charger', stored: storedOf(data), capacity: CHARGER_STORE, transfer: Infinity, make: 0, use: 0, unknownUse: 0 }
  return generator(ctx, pos, id, data)
}
