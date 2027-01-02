// 設計図の Mekanism のブロックを、電気を受ける面・出す面・量に直す（docs/mekanism.md「電気の口」「発電機」）。

import type { BlockState } from '../../domain/blockState'
import type { Blueprint } from '../../domain/blueprint'
import { DIRECTIONS, directionVector, oppositeDirection, type Direction } from '../../domain/direction'
import type { RawNbt } from '../../domain/nbt'
import { addVec3, type Vec3 } from '../../domain/vec3'
import type { RecipeBook } from '../../io/modpack/recipes'
import type { AssumptionLog } from '../assumptionLog'
import type { CalcMode } from '../calcPlugin'
import { nbtCompound, nbtNumber, nbtString } from '../nbtValues'
import { CUBES, GENERATORS, OTHER_MACHINES, PROCESS_MACHINES, PROCESSES, SIDES, type GeneratorSpec, type OtherMachine, type ProcessMachine, type Side } from './mkBlocks'
import { findFlux, fluxRates, type FluxFound, type FluxRates } from './mkFlux'
import { FLUX_MACHINES, type FluxMachine } from './mkFluxMachines'
import { baseEnergy, findJobs, nbtEntries, readStacks, readTank, readUpgrades, slotsOf, times, upgraded, type Jobs, type Rates, type Stack } from './mkMachines'
import type { MkValues } from './mkValues'
import type { HeatEvaluation } from './mkHeat'

/** 気候。太陽光と熱の発電機の量が変わる（MK-CLIMATE） */
export interface Climate {
  readonly temperature: number
  readonly downfall: number
  /** 雨か雪が降るバイオーム */
  readonly rains: boolean
}
/** 平原 */
export const PLAINS: Climate = { temperature: 0.8, downfall: 0.4, rains: true }
/** 設計図の一番下の段の高さ。海面の 1 つ上 */
export const DEFAULT_HEIGHT = 64

export interface DeviceContext {
  readonly bp: Blueprint
  readonly values: MkValues
  readonly book: RecipeBook | null
  readonly mode: CalcMode
  readonly log: AssumptionLog
  /** 仮の入出力で機械に入れた物。位置 → 物 */
  readonly given: ReadonlyMap<string, GivenItems>
  /** 仮の入出力で付けた、原子炉の速さ（mB/t）。位置 → 速さ */
  readonly rates?: ReadonlyMap<string, number>
  readonly climate: Climate
  readonly height: number
}

export interface GivenItems {
  readonly input?: string
  readonly extra?: string
  /** 管で届く物。空いている枠だけに入れる（MK-ITEM-FEED） */
  readonly fills?: true
}

/** 電気の口のあるブロック 1 つ */
export type Door = Pick<MkDevice, 'pos' | 'input' | 'eject' | 'pull'>
export const doorsOf = (d: MkDevice): readonly Door[] => d.doors ?? [d]

export interface MkDevice {
  readonly pos: Vec3
  readonly id: string
  readonly kind: 'generator' | 'storage' | 'machine'
  /** 電気を受ける面 */
  readonly input: readonly Direction[]
  /** 電気の口が、ほかの位置にもある。input・eject・pull の代わりに使う（MK-MINER-PORT・MK-MATRIX） */
  readonly doors?: readonly Door[]
  /** 自分から電気を出す面（MK-EJECT） */
  readonly eject: readonly Direction[]
  /** ケーブルが引き出せる面（MK-PULL） */
  readonly pull: readonly Direction[]
  /** 自分から出す量の上限。出す面の全部の合計 */
  readonly ejectRate: number
  readonly capacity: number
  readonly stored: number
  /** 1 tick に作る量 */
  readonly make: number
  /** 1 tick に使う量 */
  readonly use: number
  /** 動くかが分からない機械の、動いているときの量 */
  readonly unknownUse: number
  /** unknownUse が、設定・距離・レシピで増える */
  readonly more?: true
  readonly process?: { readonly machine: ProcessMachine; readonly rates: Rates; readonly found: Jobs }
  readonly flux?: { readonly machine: FluxMachine; readonly rates: FluxRates; readonly found: FluxFound }
  /** 赤石の設定で止まっている */
  readonly paused?: true
  /** 発電機が電気を作らない理由 */
  readonly idle?: 'sky' | 'fuel'
}

/** 赤石の信号が来ているか。隣のレッドストーンブロックだけを調べる */
export function powered(ctx: Pick<DeviceContext, 'bp' | 'log'>, pos: Vec3): boolean {
  ctx.log.add('赤石の信号は、隣のレッドストーンブロックだけを調べた。ほかの出どころはないとみなした', pos)
  return DIRECTIONS.some((d) => ctx.bp.neighbor(pos, d)?.id.toString() === 'minecraft:redstone_block')
}

/** 赤石の設定（MK-REDSTONE）。0 は無視、1 は信号があるとき、2 はないとき、3 は信号が来た瞬間だけ */
export function allowed(ctx: DeviceContext, pos: Vec3, data: RawNbt | null): boolean {
  const mode = nbtNumber(data, 'controlType') ?? 0
  if (mode === 0) return true
  return mode !== 3 && powered(ctx, pos) === (mode === 1)
}

/** 東西南北を時計回りに 1 つ進める */
const CLOCKWISE: Readonly<Partial<Record<Direction, Direction>>> = { north: 'east', east: 'south', south: 'west', west: 'north' }

/** 正面から見た面 → 方角（MK-SIDES） */
export function directionOf(side: Side, facing: Direction): Direction {
  const vertical = facing === 'up' || facing === 'down'
  const left = CLOCKWISE[facing] ?? 'east'
  switch (side) {
    case 'front':
      return facing
    case 'back':
      return oppositeDirection(facing)
    case 'left':
      return left
    case 'right':
      return oppositeDirection(left)
    case 'top':
      return !vertical ? 'up' : facing === 'down' ? 'north' : 'south'
    case 'bottom':
      return !vertical ? 'down' : facing === 'down' ? 'south' : 'north'
  }
}

/** 生データの面の種類の番号。受ける、出す、両方。機械は 1 だけ、キューブは 3 つとも使える。ほかの番号は、受けも出しもしない */
const [INPUT, OUTPUT, BOTH] = [1, 4, 7]

interface Common {
  readonly pos: Vec3
  readonly id: string
  readonly facing: Direction
  readonly data: RawNbt | null
  readonly stored: number
  readonly on: boolean
  /** ブロックの中の液体 */
  readonly logged: string
}

/** 面の設定（MK-SIDES）。書いていない面は initial */
function energySides(c: Common, initial: (side: Side) => number): { input: Direction[]; output: Direction[]; ejecting: boolean | null } {
  const component = nbtCompound(c.data, 'componentConfig')
  const config = nbtCompound(component, 'config0')
  const types = SIDES.map((side, i) => [directionOf(side, c.facing), nbtNumber(config, `side${i}`) ?? initial(side)] as const)
  const ejecting = nbtNumber(component, 'eject0')
  return {
    input: types.flatMap(([d, t]) => (t === INPUT || (t === BOTH && c.id in CUBES) ? [d] : [])),
    output: types.flatMap(([d, t]) => (t === OUTPUT || t === BOTH ? [d] : [])),
    ejecting: ejecting === null ? null : ejecting !== 0,
  }
}

const shared = (c: Common) => ({ pos: c.pos, id: c.id, stored: c.stored, make: 0, use: 0, unknownUse: 0, eject: [], pull: [], ejectRate: 0, ...(c.on ? {} : { paused: true as const }) })

export function readDevice(ctx: DeviceContext, pos: Vec3, state: BlockState, data: RawNbt | null, heat: HeatEvaluation): MkDevice | null {
  const id = state.id.path
  const known = id in FLUX_MACHINES || id in GENERATORS || id in CUBES || id in PROCESS_MACHINES || id in OTHER_MACHINES
  if (!known) return null
  const c: Common = {
    pos,
    id,
    facing: (state.properties.facing ?? 'north') as Direction,
    data,
    stored: Number(nbtString(nbtEntries(data, 'EnergyContainers')[0] ?? null, 'stored') ?? 0),
    on: allowed(ctx, pos, data),
    logged: state.properties.fluid_logged ?? 'empty',
  }
  if (id in GENERATORS) return generator(ctx, c, GENERATORS[id]!, heat)
  if (id in CUBES) return cube(ctx, c)
  if (id in FLUX_MACHINES) return flux(ctx, c, FLUX_MACHINES[id]!)
  return id in PROCESS_MACHINES ? machine(ctx, c, PROCESS_MACHINES[id]!) : other(ctx, c, OTHER_MACHINES[id]!)
}

/** エネルギーキューブ（MK-CUBE） */
function cube(ctx: DeviceContext, c: Common): MkDevice {
  const tier = CUBES[c.id]!
  const sides = energySides(c, (side) => (side === 'front' ? 4 : 1))
  const creative = tier === 'creative'
  return {
    ...shared(c),
    kind: 'storage',
    input: sides.input,
    eject: c.on && (sides.ejecting ?? true) ? sides.output : [],
    pull: sides.output,
    ejectRate: creative ? Infinity : ctx.values.get(`tier.energy_cubes.${tier}Output`),
    capacity: creative ? Infinity : ctx.values.get(`tier.energy_cubes.${tier}Storage`),
    // クリエイティブのキューブは減らない。1 tick に出るのは、中の量まで
    make: creative ? c.stored : 0,
  }
}

/** 仮の入出力の物を、全部の処理の枠に入れる。数は、どの材料も足りる数にする */
const GIVEN_COUNT = 64
function stacksOf(ctx: DeviceContext, c: Common, lanes: readonly { readonly input: number }[], extra: number | undefined): ReadonlyMap<number, Stack> {
  const given = ctx.given.get(c.pos.join())
  if (!given) return readStacks(c.data)
  const put = (id: string): Stack => ({ id, count: GIVEN_COUNT, tagged: false })
  const placed = new Map([...(given.input ? lanes.map((l) => [l.input, put(given.input!)] as const) : []), ...(given.extra && extra !== undefined ? [[extra, put(given.extra)] as const] : [])])
  return given.fills ? new Map([...placed, ...readStacks(c.data)]) : placed
}

/** レシピで動く機械と工場（MK-RUN・MK-FACTORY） */
function machine(ctx: DeviceContext, c: Common, m: ProcessMachine): MkDevice {
  const base = baseEnergy(ctx.values, m)
  const rates = upgraded(ctx.values, readUpgrades(c.data, PROCESSES[m.process].upgrades), base.usage, base.storage)
  const { lanes, extra } = slotsOf(m)
  const ready = findJobs(m, c.data, stacksOf(ctx, c, lanes, extra), ctx.book, ctx.mode === 'running')
  // 1 tick に使う電気がたまらない機械は、動かない（MK-RUN）
  const found: Jobs = ready.jobs.length > 0 && rates.power > rates.capacity ? { ...ready, jobs: [], problems: ['capacity'] } : ready
  const waiting = found.empty || found.problems.includes('noBook')
  return {
    ...shared(c),
    kind: 'machine',
    input: energySides(c, () => 1).input,
    capacity: rates.capacity,
    process: { machine: m, rates, found },
    use: c.on ? rates.power * found.jobs.length : 0,
    unknownUse: waiting && c.on ? rates.power * lanes.length : 0,
  }
}

/** 気体・液体を使う機械（docs/mekanism.md「気体と液体の機械」） */
function flux(ctx: DeviceContext, c: Common, m: FluxMachine): MkDevice {
  const { values, climate } = ctx
  const { input, extra } = m.slots ?? {}
  const ready = findFlux(m, c.data, stacksOf(ctx, c, input === undefined ? [] : [{ input }], extra), ctx.book, ctx.mode === 'running', values)
  const sun = values.get('general.maxSolarNeutronActivatorRate') * sunPeak(climate)
  const rates = fluxRates(values, m, readUpgrades(c.data, m.upgrades), ready.recipe, sun)
  const dark = m.speed === 'sun' && !underSky(ctx.bp, addVec3(c.pos, [0, 1, 0]))
  if (m.speed === 'sun') ctx.log.add('太陽の光で動く機械の速さは、平原の晴れた日の正午の速さとみなした。朝と夕方は遅く、夜は止まる')
  // 1 回の電気がたまらない機械は、動かない（MK-RUN）
  const problem = rates.power > rates.capacity ? 'capacity' : dark ? 'noSun' : null
  const found: FluxFound = ready.recipe && problem ? { ...ready, recipe: null, problems: [problem] } : ready
  const power = rates.power * rates.times
  const waiting = found.empty || found.problems.includes('noBook')
  return {
    ...shared(c),
    kind: 'machine',
    input: m.power ? energySides(c, () => 1).input : [],
    capacity: rates.capacity,
    flux: { machine: m, rates, found },
    use: c.on && found.recipe ? power : 0,
    unknownUse: waiting && c.on ? power : 0,
    ...(m.speed === 'recipe' || m.speed === 'charge' || m.power?.usage === 'separator' ? { more: true } : {}),
  }
}

/** 使う量だけを出す機械（MK-OTHER） */
function other(ctx: DeviceContext, c: Common, spec: OtherMachine): MkDevice {
  const { values } = ctx
  const heater = heaterUsage(c.data)
  const usage = spec.usage === 'heater' ? heater : values.get(spec.usage)
  const storage = spec.storage === 'heater' ? heater * HEATER_TICKS : values.get(spec.storage)
  const rates = upgraded(values, readUpgrades(c.data, spec.upgrades ?? []), usage, storage)
  const input = spec.faces ? spec.faces.map((s) => directionOf(s, c.facing)) : energySides(c, () => 1).input
  // 採掘機の左右の口は、隣の外枠のブロックにある
  const doors = input.map((d): Door => ({ pos: d === 'down' ? c.pos : addVec3(c.pos, directionVector(d)), input: [d], eject: [], pull: [] }))
  return {
    ...shared(c),
    kind: 'machine',
    input,
    capacity: rates.capacity,
    ...(spec.always ? { use: rates.power } : { unknownUse: c.on ? rates.power : 0 }),
    ...(spec.more ? { more: true } : {}),
    ...(c.id === 'digital_miner' ? { doors } : {}),
  }
}
/** 抵抗加熱器の、初期の使う量と、ためる量（使う量の 400 tick 分） */
const HEATER_USAGE = 100
const HEATER_TICKS = 400
export const heaterUsage = (data: RawNbt | null): number => Number(nbtString(nbtEntries(data, 'EnergyContainers')[0] ?? null, 'energyUsage') ?? HEATER_USAGE)

/** 発電機。作る量と、出す量の上限（MK-GEN-OUT） */
function generator(ctx: DeviceContext, c: Common, spec: GeneratorSpec, heat: HeatEvaluation): MkDevice {
  const { values } = ctx
  const made = generated(ctx, c, spec, heat)
  const faces = spec.faces.map((s) => directionOf(s, c.facing))
  return {
    ...shared(c),
    kind: 'generator',
    input: [],
    eject: c.on ? faces : [],
    pull: faces,
    ejectRate: made.rate * 2,
    capacity: spec.storage === 'gas' ? values.get('general.energy_conversion.HydrogenEnergyDensity') * 1000 : values.get(spec.storage),
    // 熱の発電機は、赤石で止めても、周りの溶岩の熱では作る
    make: c.on || spec.kind === 'heat' ? made.make : 0,
    ...(made.idle && c.on ? { idle: made.idle } : {}),
  }
}

interface Made {
  readonly make: number
  /** 出す量の上限の元になる量 */
  readonly rate: number
  readonly idle?: 'sky' | 'fuel'
}

/** 燃料があるか。「動いているとき」の計算では、入っていなくても足りるとみなす */
export function assumeFuel({ mode, log }: Pick<DeviceContext, 'mode' | 'log'>, has: boolean): boolean {
  if (has || mode === 'saved') return has
  log.add('燃料の入っていない発電機と加熱器に、燃料が足りるだけ入るとみなした')
  return true
}

function generated(ctx: DeviceContext, c: Common, spec: GeneratorSpec, found: HeatEvaluation): Made {
  const { values, climate, bp, log } = ctx
  const fueled = (has: boolean): boolean => assumeFuel(ctx, has)
  switch (spec.kind) {
    case 'solar':
    case 'advancedSolar': {
      // MK-SOLAR
      const peak = sunPeak(climate)
      const advanced = spec.kind === 'advancedSolar'
      const rate = values.get(advanced ? 'generators.advancedSolarGeneration' : 'generators.solarGeneration') * peak
      const open = advanced ? PANEL.filter((o) => underSky(bp, addVec3(c.pos, o))).length / PANEL.length : Number(underSky(bp, c.pos) && c.logged === 'empty')
      log.add('太陽光の発電機の量は、平原の晴れた日の正午の量とみなした。朝と夕方は減り、雨の日は 1/5 より少なくなり、夜は 0 になる')
      return open > 0.5 ? { make: times(rate, open), rate } : { make: 0, rate, idle: 'sky' }
    }
    case 'wind': {
      // MK-WIND
      const top = addVec3(c.pos, [0, 4, 0])
      const [low, high] = [values.get('generators.wind_generator.windGenerationMin'), values.get('generators.wind_generator.generationMax')]
      const [minY, maxY] = [Math.max(values.get('generators.wind_generator.minY'), WORLD_BOTTOM), Math.min(values.get('generators.wind_generator.maxY'), WORLD_HEIGHT)]
      const y = Math.min(Math.max(top[1] + ctx.height, minY), maxY)
      log.add(`風力の発電機の量は、設計図の一番下の段を高さ ${ctx.height} に置いたときの量とみなした。高く置くほど増える`)
      return underSky(bp, top) ? { make: low + ((high - low) * (y - minY)) / (maxY - minY), rate: high } : { make: 0, rate: high, idle: 'sky' }
    }
    case 'bio': {
      // MK-BIO
      const rate = values.get('generators.bio_generator.bioGeneration')
      const has = tankAmount(c.data) > 0 || readStacks(c.data).has(0)
      return fueled(has) ? { make: rate, rate } : { make: 0, rate, idle: 'fuel' }
    }
    case 'heat':
      return heat(ctx, c, found)
    case 'gas':
      return gas(ctx, c, fueled)
  }
}

/** 気候で変わる、太陽の光の強さ（MK-SOLAR） */
const sunPeak = (c: Climate): number => 1 + 0.3 * (0.8 - c.temperature) - (c.rains ? 0.3 * c.downfall : 0)

/** オーバーワールドの一番下と、一番上 */
const WORLD_BOTTOM = -64
const WORLD_HEIGHT = 384

/** 発展型ソーラー発電機のパネルの位置 */
const PANEL: readonly Vec3[] = [-1, 0, 1].flatMap((x) => [-1, 0, 1].map((z): Vec3 => [x, 2, z]))

export const tankAmount = (data: RawNbt | null): number => nbtNumber(nbtCompound(nbtEntries(data, 'FluidTanks')[0] ?? null, 'stored'), 'Amount') ?? 0

/** 上のマスが全部、光を通すと分かっているブロックか（MK-SKY） */
const CLEAR = /^(minecraft:(air|(?!tinted)(\w+_)?glass(_pane)?|\w*(torch|lantern|rail)|chain|iron_bars|ladder|lever|redstone_wire)|mekanism:(bounding_block|\w+_(universal_cable|mechanical_pipe|pressurized_tube|logistical_transporter|thermodynamic_conductor)))$/
function underSky(bp: Blueprint, pos: Vec3): boolean {
  for (let y = pos[1] + 1; y < bp.size[1]; y++) if (!CLEAR.test(bp.get([pos[0], y, pos[2]])?.id.toString() ?? 'minecraft:air')) return false
  return true
}

/** 熱の発電機（MK-HEAT）。つり合った温度での量。下の面からもらう熱も入る（MK-HEAT-FLOW） */
function heat(ctx: DeviceContext, c: Common, found: HeatEvaluation): Made {
  const { values, log } = ctx
  // 隣の 6 面と自分、ネザーの分も入れた上限
  const most = 7 * values.get('generators.heat_generator.heatGenerationLava') + values.get('generators.heat_generator.heatGenerationNether') + values.get('generators.heat_generator.heatGeneration')
  const { over, temperature } = found.at.get(c.pos.join())!
  log.add('熱の発電機の量は、温度がつり合ったあとの量とした。動き始めは、これより少ない')
  return over > 0 ? { make: Math.min((over / 2) * (over / temperature), most), rate: most } : { make: 0, rate: most, idle: 'fuel' }
}

/** 気体を燃やす発電機（MK-GAS-BURN）。中の気体が減ると、燃やす量も減る */
function gas(ctx: DeviceContext, c: Common, fueled: (has: boolean) => boolean): Made {
  const { values } = ctx
  const hydrogen = values.get('general.energy_conversion.HydrogenEnergyDensity')
  const ticks = values.get('generators.gas_generator.ethyleneBurnTicks')
  const ethylene = (hydrogen + 2 * values.get('generators.bio_generator.bioGeneration') * values.get('generators.gas_generator.ethyleneDensityMultiplier')) / ticks
  const tank = readTank(c.data, 'gas')
  const fuel = tank?.id === 'mekanism:ethene' ? { rate: ethylene, ticks } : tank === null || tank.id === 'mekanism:hydrogen' ? { rate: hydrogen, ticks: 1 } : null
  if (!fuel || !fueled(tank !== null)) return { make: 0, rate: hydrogen, idle: 'fuel' }
  const share = tank === null ? 1 : tank.amount / values.get('generators.gas_generator.tankCapacity')
  if (tank === null) ctx.log.add('中身のない気体の発電機は、水素がいっぱいに入るとみなした', c.pos)
  const burnt = Math.min(Math.ceil(GAS_MOST * share), (tank?.amount ?? Infinity) * fuel.ticks)
  return { make: fuel.rate * burnt, rate: Math.max(hydrogen, fuel.rate * burnt) }
}
/** 1 tick に燃やす量の上限 */
const GAS_MOST = 256
