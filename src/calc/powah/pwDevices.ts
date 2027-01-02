// Powah の電気のブロックを、作る量・使う量・出す面・受ける面にする（docs/powah.md「発電機」「ためるブロック」）。

import type { BlockState } from '../../domain/blockState'
import type { Blueprint } from '../../domain/blueprint'
import { DIRECTIONS, directionVector, oppositeDirection, type Direction } from '../../domain/direction'
import type { RawNbt } from '../../domain/nbt'
import { addVec3, type Vec3 } from '../../domain/vec3'
import type { AssumptionLog } from '../assumptionLog'
import type { CalcMode } from '../calcPlugin'
import { furnaceTicks } from '../furnaceFuel'
import { nbtBoolean, nbtNumber } from '../nbtValues'
import { ORB, PW_KINDS, PW_TIERS, pwBlock, type PwBlock, type PwKind, type PwTier } from './pwBlocks'
import { readFluid, readItems } from './pwItems'
import { FUEL, reactorBurn, reactorMake, REDSTONE, SOLID_COOLANTS, targetTemperature, type ReactorState } from './pwReactor'
import type { PwValues } from './pwValues'

/** 電気を作らない理由 */
export type Idle = 'fuel' | 'heat' | 'coolant' | 'sky' | 'unbuilt' | 'support'

/** 発電機の中身 */
export interface Burning {
  /** 1 秒に減る燃料。単位は unit */
  readonly perSecond: number
  readonly unit: string
  /** 今入っている分でもつ秒数。分からなければ null */
  readonly lasts: number | null
}

export interface PwDevice {
  readonly pos: Vec3
  readonly kind: PwKind
  readonly tier: PwBlock['tier']
  readonly stored: number
  readonly capacity: number
  /** 1 つの面から 1 tick に出せる量と、1 回に受け取れる量 */
  readonly transfer: number
  readonly make: number
  /** 使うと分かっている量（オーブに送るロッド） */
  readonly use: number
  /** 動くと使うが、動くかどうかは分からない量 */
  readonly unknownUse: number
  /** 電気を出す面と、その先の位置 */
  readonly outs: readonly (readonly [face: Direction, to: Vec3])[]
  readonly ins: readonly Direction[]
  /** 赤石の設定で止まっている */
  readonly paused?: true
  readonly idle?: Idle
  readonly burning?: Burning
  readonly reactor?: ReactorState
  /** エンダーセル・ゲートの、電気を分け合う相手の名前 */
  readonly channel?: string
}

export interface DeviceContext {
  readonly bp: Blueprint
  readonly values: PwValues
  readonly mode: CalcMode
  readonly log: AssumptionLog
}

/** 赤石の信号が来ているか。隣のレッドストーンブロックだけを調べる */
function powered({ bp, log }: DeviceContext, pos: Vec3): boolean {
  log.add('赤石の信号は、隣のレッドストーンブロックだけを調べた。ほかの出どころはないとみなした', pos)
  return DIRECTIONS.some((d) => bp.neighbor(pos, d)?.id.toString() === 'minecraft:redstone_block')
}

/** 赤石の設定（PW-REDSTONE）。0 は無視、1 は信号があるとき、2 はないとき */
export function allowed(ctx: DeviceContext, pos: Vec3, data: RawNbt | null): boolean {
  const mode = nbtNumber(data, 'redstone_mode') ?? 0
  return mode === 0 || powered(ctx, pos) === (mode === 1)
}

/** 電気を出すだけのブロック */
const EXTRACT_ONLY: readonly PwKind[] = ['furnator', 'magmator', 'thermo_generator', 'solar_panel', 'reactor', 'energy_discharger']
/** 電気を隣へ押し出さないブロック */
const KEEPS: readonly PwKind[] = ['energizing_rod', 'energy_hopper', 'player_transmitter']
/** 赤石の設定で、電気の出し入れも止まるブロック */
const STOPS_ALL: readonly PwKind[] = ['energy_cell', 'ender_cell', 'ender_gate', 'energy_cable']

/** 面の種類の番号。0 両方、1 出す、2 受ける、3 なし */
export interface Sides {
  readonly out: (d: Direction) => boolean
  readonly in: (d: Direction) => boolean
}

/** 電気の口のある面か。太陽光パネルは下だけ、ロッドとエンダーゲートは向いている面だけ */
function hasPort({ kind }: PwBlock, state: BlockState, d: Direction): boolean {
  if (kind === 'solar_panel') return d === 'down'
  return STANDS.includes(kind) ? d === state.properties.facing : true
}
/** 向いている先に電気の口がないと、置いておけないブロック（PW-SURVIVE） */
const STANDS: readonly PwKind[] = ['energizing_rod', 'ender_gate']

function supported({ bp }: DeviceContext, { kind }: PwBlock, pos: Vec3, facing: Direction): boolean {
  if (!STANDS.includes(kind)) return true
  const next = bp.neighbor(pos, facing)
  const block = pwBlock(next)
  if (block) return hasPort(block, next!, oppositeDirection(facing))
  return next !== null && next.id.namespace !== 'minecraft' && next.id.toString() !== ORB && bp.blockEntityAt(addVec3(pos, directionVector(facing))) !== null
}

/** 面の設定（PW-SIDES） */
export function sidesOf(block: PwBlock, state: BlockState, data: RawNbt | null): Sides {
  const { kind, tier } = block
  const saved = data?.value.get('side_transfer_type')
  const initial = EXTRACT_ONLY.includes(kind) || tier === 'creative' ? 1 : 0
  const type = (d: Direction): number => {
    if (!hasPort(block, state, d)) return 3
    return saved?.type === 'intArray' ? saved.value[DIRECTIONS.indexOf(d)] ?? 3 : initial
  }
  return { out: (d) => type(d) <= 1, in: (d) => type(d) === 0 || type(d) === 2 }
}

/** 上のマスが全部、光を通すと分かっているブロックか（PW-SKY） */
const CLEAR = /^(minecraft:(air|(?!tinted)(\w+_)?glass(_pane)?|\w*(torch|lantern|rail)|chain|iron_bars|ladder|lever|redstone_wire)|powah:(energy_cable_|energizing_)\w+)$/
function underSky(bp: Blueprint, pos: Vec3): boolean {
  for (let y = pos[1] + 1; y < bp.size[1]; y++) {
    const s = bp.get([pos[0], y, pos[2]])
    if (s && (!CLEAR.test(s.id.toString()) || s.properties.waterlogged === 'true')) return false
  }
  return true
}

type Made = Pick<PwDevice, 'make' | 'idle' | 'burning' | 'reactor'>
const idle = (why: Idle): Made => ({ make: 0, idle: why })

interface Common {
  readonly pos: Vec3
  readonly data: RawNbt | null
  readonly tier: PwTier
  readonly rate: number
}

/** 燃料がないとき、止まっている物を動かす見方なら、あるとみなす */
function fueled({ mode, log }: DeviceContext, has: boolean): boolean {
  if (has || mode === 'saved') return has
  log.add('燃料や冷却材の入っていない発電機に、足りるだけ入るとみなした')
  return true
}

/** 燃料の枠の番号 */
const [FURNATOR_FUEL, REACTOR_FUEL, REACTOR_CARBON, REACTOR_REDSTONE, REACTOR_SOLID] = [1, 1, 2, 3, 4]

/** かまどの燃料の発電機（PW-FURNATOR） */
function furnator(ctx: DeviceContext, { pos, data, rate }: Common): Made {
  const left = nbtNumber(data, 'carbon_ticks') ?? 0
  const fuel = readItems(data).get(FURNATOR_FUEL)
  if (!fueled(ctx, left > 0 || fuel !== undefined)) return idle('fuel')
  const ticks = fuel ? furnaceTicks(fuel.id) : null
  if (fuel && ticks === null) ctx.log.add(`${fuel.id} の燃える時間が分からない。燃料として、いつも最大の量を作るとみなした`, pos)
  if (!fuel || ticks === null) return { make: rate, burning: { perSecond: 20 * rate, unit: 'FE', lasts: fuel || left === 0 ? null : left / rate / 20 } }
  // 1 個の終わりの tick は、残った分だけを作る
  const each = ticks * ctx.values.general('energy_per_fuel_tick')
  const time = Math.ceil(each / rate)
  return { make: each / time, burning: { perSecond: 20 / time, unit: '個', lasts: (Math.ceil(left / rate) + fuel.count * time) / 20 } }
}

/** 1 回に吸う液体 */
const SIP = 100

/** 溶岩の発電機（PW-MAGMATOR）。100 mB ずつ吸い、使い切るまで次を吸わない。読み込んだあとの始めの 100 mB は、電気にならない */
function magmator(ctx: DeviceContext, { data, rate }: Common): Made {
  const tank = readFluid(data)
  const heats = ctx.values.table('magmatic_fluids')
  const heat = heats[tank?.id ?? 'minecraft:lava'] ?? 0
  if (heat <= 0 || !fueled(ctx, tank !== null)) return idle('fuel')
  const ticks = Math.ceil(heat / rate)
  return { make: heat / ticks, burning: { perSecond: (20 * SIP) / ticks, unit: 'mB', lasts: tank ? ((Math.max(0, tank.amount - SIP) / SIP) * ticks) / 20 : null } }
}

/** 熱の発電機（PW-THERMO）。下のブロックの熱と、冷やす液体で決まる */
function thermo(ctx: DeviceContext, { pos, data, rate }: Common): Made {
  const below = ctx.bp.neighbor(pos, 'down')
  const heat = ctx.values.table('heat_blocks')[below?.id.toString() ?? ''] ?? 0
  if (heat === 0) return idle('heat')
  const tank = readFluid(data)
  const cold = ctx.values.table('coolant_fluids')[tank?.id ?? 'minecraft:water'] ?? 0
  if (cold === 0 || !fueled(ctx, tank !== null)) return idle('coolant')
  const level = Number(below!.properties.level ?? 0)
  const make = Math.trunc((Math.trunc(heat / (level + 1)) / 1000) * Math.max(1, (1 + Math.abs(cold)) / 2) * rate)
  return { make, burning: { perSecond: 0.5, unit: 'mB', lasts: tank ? tank.amount * 2 : null } }
}

/** 太陽光パネル（PW-SOLAR） */
function solar(ctx: DeviceContext, { pos, data, rate }: Common): Made {
  ctx.log.add('太陽光パネルは、昼の量とした。夜と雷雨の間は作らない')
  return nbtBoolean(data, 'has_lens_of_ender') === true || underSky(ctx.bp, pos) ? { make: rate } : idle('sky')
}

/** 原子炉（PW-REACTOR-MAKE）。温度がつり合ったあとの量 */
function reactor(ctx: DeviceContext, { data, rate, tier }: Common): Made {
  if (nbtBoolean(data, 'built') !== true) return idle('unbuilt')
  const items = readItems(data)
  const left = (name: string): number => nbtNumber(data, `${name}_ticks`) ?? 0
  const more = (items.get(REACTOR_FUEL)?.id === 'powah:uraninite' && items.get(REACTOR_FUEL)!.count) || 0
  const saved = left('fuel')
  if (!fueled(ctx, saved + more > 0)) return idle('fuel')
  ctx.log.add('原子炉の量は、温度がつり合ったあとの量とした。温度が上がるまでは、電気が多く、燃料の減りが少ない')
  const tank = readFluid(data)
  const cold = tank ? (ctx.values.table('coolant_fluids')[tank.id] ?? 0) : null
  const state = {
    // 枠にあれば 900 と 1000 の間を行き来する。なければ、今の量から減っていく
    fuel: more > 0 || saved === 0 ? FUEL.refill + FUEL.each / 2 : saved,
    carbon: left('carbon') > 0 || (furnaceTicks(items.get(REACTOR_CARBON)?.id ?? '') ?? 0) > 0,
    redstone: left('redstone') > 0 || (items.get(REACTOR_REDSTONE)?.id ?? '') in REDSTONE,
    fluid: cold,
    solid: left('solid_coolant') > 0 ? (nbtNumber(data, 'solid_coolant_temp') ?? 0) : (SOLID_COOLANTS[items.get(REACTOR_SOLID)?.id ?? '']?.[1] ?? 0),
  }
  const now: ReactorState = { ...state, temperature: targetTemperature(state) }
  const burn = reactorBurn(now, PW_TIERS.indexOf(tier))
  return { make: reactorMake(now, rate), reactor: now, burning: { perSecond: (20 * burn) / FUEL.each, unit: '個（ウラニナイト）', lasts: saved + more > 0 ? (saved + more * FUEL.each) / burn / 20 : null } }
}

const MAKERS = { furnator, magmator, thermo_generator: thermo, solar_panel: solar, reactor } as const
const isMaker = (kind: PwKind): kind is keyof typeof MAKERS => kind in MAKERS

/** 電池を充電する枠 */
const CHARGE_SLOTS: Readonly<Partial<Record<PwKind, readonly number[]>>> = { energy_cell: [0, 1], ender_cell: [1, 2], ender_gate: [1, 2], furnator: [0], magmator: [0], thermo_generator: [0], solar_panel: [0], reactor: [0] }

/** 電気を出す先。原子炉は組み上がった形の外側（PW-REACTOR-OUT） */
function target(kind: PwKind, pos: Vec3, d: Direction): Vec3 {
  const reach = kind !== 'reactor' || d === 'down' ? 1 : d === 'up' ? 4 : 2
  const [x, y, z] = directionVector(d)
  return addVec3(pos, [x * reach, y * reach, z * reach])
}

/** ケーブル以外のブロックを読む。原子炉の本体でない部品と、送信機の上の半分は null */
export function readDevice(ctx: DeviceContext, pos: Vec3, block: PwBlock, state: BlockState): PwDevice | null {
  const { kind, tier } = block
  const { values, log } = ctx
  if ((kind === 'reactor' && state.properties.core !== 'true') || state.properties.top === 'true') return null
  const data = ctx.bp.blockEntityAt(pos)
  const on = allowed(ctx, pos, data)
  const sides = sidesOf(block, state, data)
  const stands = supported(ctx, block, pos, state.properties.facing as Direction)
  const open = !stands ? false : on || !STOPS_ALL.includes(kind)
  const faces = {
    outs: open && !KEEPS.includes(kind) ? DIRECTIONS.filter(sides.out).map((d) => [d, target(kind, pos, d)] as const) : [],
    ins: open ? DIRECTIONS.filter(sides.in) : [],
  }
  const items = readItems(data)
  if (CHARGE_SLOTS[kind]?.some((s) => items.has(s))) log.add('充電の枠に入っている物が受け取る電気は、数えていない', pos)
  const shared = { pos, kind, tier, ...faces, make: 0, use: 0, unknownUse: 0, ...(on ? {} : { paused: true as const }), ...(stands ? {} : { idle: 'support' as const }) }
  // PW-CREATIVE
  if (tier === 'creative') return { ...shared, stored: 0, capacity: Infinity, transfer: Infinity, make: open ? Infinity : 0 }
  const section = PW_KINDS[kind]
  const transfer = values.rate(section, 'transfer_rates', tier)
  const own = nbtNumber(data, 'energy_stored_main_energy') ?? 0
  if (kind === 'ender_cell' || kind === 'ender_gate') {
    // PW-ENDER
    const owner = data?.value.get('owner_id')
    const capacity = nbtNumber(data, 'energy_capacity_main_energy') ?? 0
    const channel = owner?.type === 'intArray' && capacity > 0 ? `${owner.value.join()} ${nbtNumber(data, 'channel') ?? 0}` : undefined
    return { ...shared, stored: own, capacity, transfer, ...(channel === undefined ? { outs: [], ins: [] } : { channel }) }
  }
  const capacity = values.rate(section, 'capacities', tier)
  const base = { ...shared, stored: own, capacity, transfer }
  if (isMaker(kind)) return on ? { ...base, ...MAKERS[kind](ctx, { pos, data, tier, rate: values.rate(section, 'generation_rates', tier) }) } : base
  if (kind === 'energy_hopper' || kind === 'player_transmitter') return { ...base, unknownUse: on ? values.rate(section, 'charging_rates', tier) : 0 }
  if (kind === 'energy_discharger' && on) {
    // PW-DISCHARGER
    for (const s of items.values()) if (s.energy === 0) log.add(`${s.id} にたまった電気が分からないので、数えていない`, pos)
    return { ...base, stored: own + [...items.values()].reduce((n, s) => n + s.energy, 0) }
  }
  return base
}
