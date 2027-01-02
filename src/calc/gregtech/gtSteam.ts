// 蒸気のボイラーと、蒸気で動く機械の動き（docs/gregtech.md「蒸気」）。ためる量も受け渡しも、電気でなく蒸気（mB）で数える。

import { DIRECTIONS, type Direction } from '../../domain/direction'
import type { Vec3 } from '../../domain/vec3'
import { tierOf, type BoilerFuel } from './gtBlocks'
import { Device, Machine, type GtWorld, type Work } from './gtSim'
import type { GtRecipe } from './gtRecipes'

/** 蒸気・水・液体の燃料のタンク（mB） */
export const STEAM_TANK = 16_000
export const STEAM = 'gtceu:steam'
/** 蒸気が出始める温度 */
export const BOILING = 100
/** タンクがいっぱいのときに捨てる蒸気（mB） */
const VENT = 4000

/** いちばん熱いときに 1 秒に作る蒸気（mB。初めの設定の値。GT-BOILER-OUTPUT） */
const OUTPUT: Readonly<Record<BoilerFuel, readonly [low: number, high: number]>> = { solid: [120, 300], liquid: [240, 600], solar: [120, 360] }

export interface BoilerSpec {
  /** 1 秒に作る蒸気の、いちばん多い量 */
  readonly output: number
  readonly hottest: number
  /** 温度が 1 上がるのにかかる tick */
  readonly heating: number
  /** 下がる温度と、次に下がるまでの tick */
  readonly cooling: readonly [step: number, wait: number]
}

/** GT-BOILER-HEAT・GT-BOILER-OUTPUT */
export function boilerSpec(fuel: BoilerFuel, tier: 0 | 1): BoilerSpec {
  const solar = fuel === 'solar'
  return { output: OUTPUT[fuel][tier], hottest: tier ? 1000 : 500, heating: tier ? 12 : 24, cooling: [solar ? 3 : 1, tier ? (solar ? 50 : 40) : 45] }
}

/** 10 tick ごとに作る蒸気（GT-BOILER-OUTPUT） */
export function steamBatch(spec: BoilerSpec, temperature: number): number {
  return temperature < BOILING ? 0 : Math.trunc(Math.fround(spec.output * Math.fround(temperature / spec.hottest)) / 2)
}

/** ボイラー。ゲームでは、数える tick の始まりがブロックごとに決まっていない。ふつうは 0 とする */
export class Boiler extends Device {
  /** 作った蒸気と、いっぱいで捨てた蒸気 */
  made = 0
  vented = 0
  /** 次に冷えるまでの tick */
  wait = 0
  /** 燃えている tick の数 */
  private lit = 0
  /** 蒸気を出す仕事が動いている。読み込んだ次の tick から（最初の tick から動くこともある） */
  exporting = false
  private readonly sides: readonly Direction[]
  private readonly solar: boolean
  constructor(
    pos: Vec3,
    readonly spec: BoilerSpec,
    front: Direction,
    stored: number,
    public temperature: number,
    public water: number,
    /** 燃料があと何 tick 燃えるか */
    public burning: number,
    /** 数える tick の始まり */
    private clock = 0,
  ) {
    super(pos, STEAM_TANK, stored)
    this.solar = spec.cooling[0] === 3
    this.sides = DIRECTIONS.filter((d) => d !== front && d !== 'down')
  }
  accepts(): boolean {
    return false
  }
  input(): readonly [number, number] {
    return [0, 0]
  }
  override reset(): void {
    super.reset()
    this.made = this.vented = 0
  }
  /** 蒸気を出す面（GT-BOILER-EXPORT） */
  get exits(): readonly Direction[] {
    return this.sides
  }
  tick(world: GtWorld): void {
    this.clock++
    this.heat()
    if (this.clock % 10 === 0) this.boil()
    if (this.clock % 5 === 0 && this.exporting) this.give(world)
    this.exporting = true
  }
  private heat(): void {
    const { hottest, heating, cooling } = this.spec
    if (this.burning > 0) {
      this.burning--
      // 燃料に火が付くと、すぐに 1 度になる。太陽光は、次に上がるときから
      if (!this.solar && ++this.lit > 2) this.temperature = Math.max(1, this.temperature)
      if (this.clock % heating === 0 && this.temperature < hottest) this.temperature++
      if (this.burning === 0) this.wait = cooling[1]
    } else if (this.wait > 0) this.wait--
    else if (this.temperature > 0) {
      this.temperature = Math.max(0, this.temperature - cooling[0])
      this.wait = cooling[1]
    }
  }
  private boil(): void {
    if (this.temperature < BOILING || this.water <= 0) return
    this.water--
    const made = Math.min(steamBatch(this.spec, this.temperature), this.capacity - this.stored)
    if (made === 0) {
      this.stored -= VENT
      this.vented += VENT
    }
    this.stored += made
    this.made += made
  }
  private give(world: GtWorld): void {
    for (const side of this.sides) {
      const moved = world.pour(this.pos, side, STEAM, this.stored, true)
      this.stored -= moved
      this.sent += moved
    }
  }
}

/** 蒸気で動く機械。stored は蒸気（GT-STEAM-RUN） */
export class SteamMachine extends Machine {
  constructor(
    pos: Vec3,
    tier: 0 | 1,
    stored: number,
    work: Work | null,
    /** 隣にボイラーがないので、蒸気がいつも足りるとみなす */
    readonly fed: boolean,
  ) {
    super(pos, tier, stored, work, null, STEAM_TANK)
  }
  override accepts(): boolean {
    return false
  }
  override pour(_face: Direction, fluid: string, amount: number, execute: boolean): number {
    if (fluid !== STEAM) return 0
    return execute ? this.fill(amount) : Math.min(amount, this.capacity - this.stored)
  }
  private fill(amount: number): number {
    const moved = Math.min(amount, this.capacity - this.stored)
    if (moved <= 0) return 0
    this.stored += moved
    this.received += moved
    this.changed()
    return moved
  }
  override tick(world: GtWorld): void {
    if (this.fed) this.fill(this.capacity)
    super.tick(world)
  }
}

/** 蒸気の機械でのレシピの値。電圧の代わりに、1 tick に使う蒸気が入る。LV より上のレシピは動かない（GT-STEAM-RUN） */
export function steamWork(r: Pick<GtRecipe, 'voltage' | 'amps' | 'duration'>, tier: 0 | 1): Work | null {
  return tierOf(r.voltage) > 1 ? null : { voltage: r.voltage * r.amps * (tier + 1), amps: 1, duration: r.duration * (2 - tier) }
}
