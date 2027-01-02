// 「動かしたとき」の動力源（#243。docs/create-stress.md「動かしたとき」）。
// 保存された状態では止まっているボイラーの蒸気エンジンと風車を、設計図の中身から動かしたものとして計算する。
// 推測で埋めた値はすべて仮定に載せる。
// ゲームがブロックのタグで決めるもの（ボイラーの熱・風車の帆・動かせないブロック）は、Modpack のタグで決める（ST-RUN-TAGS。#313）。

import type { BlockState } from '../../domain/blockState'
import type { Blueprint } from '../../domain/blueprint'
import { DIRECTIONS, directionVector, isDirection, oppositeDirection, type Direction } from '../../domain/direction'
import type { NbtTag, RawNbt } from '../../domain/nbt'
import { addVec3, type Vec3 } from '../../domain/vec3'
import type { AssumptionLog } from '../assumptionLog'
import type { CalcIssue } from '../calcPlugin'
import { nbtBoolean, nbtCompound, nbtNumber, nbtPos, nbtString } from '../nbtValues'
import { isFueledBurner, type FedHeat } from './blazeBurner'
import { BUILTIN_CREATE_TAGS, type CreateTags } from './createBlockTags'
import type { ContraptionMovementKey } from './createConfig'
import {
  BOILER_WATER_PER_LEVEL,
  DEFAULT_CONTRAPTION_MOVEMENT,
  FLUID_TANK_MAX_HEIGHT,
  FLUID_TANK_MAX_WIDTH,
  MAX_BOILER_LEVEL,
  PASSIVE_ENGINE_EFFICIENCY,
} from './createDefaults'
import { AXES, directionAxis, isPositive } from './kineticBlocks'
import { DEFAULT_FLUID_RANGES, spoutFluid } from './spoutDrain'
import { faceKey, PipePressure, type PipeFace, type PumpSpeed } from './pipePressure'
import { smartPipeAxis, smartPipeFilter, testFluidFilter } from './smartFluidPipe'
import { createVersionOf, type CauldronRule } from './createVersion'
import { addonView } from './addonView'
import type { CreateAddonTank } from './createAddons'
import { engineAttachedDirection } from './steamBoiler'

export { engineAttachedDirection }

/** 動かしたときの蒸気エンジン1台が軸に与えるもの */
export interface RunningEngine {
  /** 0〜1 */
  readonly efficiency: number
  /** +1 か −1 */
  readonly direction: number
  readonly enginePos: Vec3
}

function key(p: Vec3): string {
  return `${p[0]},${p[1]},${p[2]}`
}

/** ボイラーになるタンク（ST-RUN-BOILER-TANK）。組は同じブロックだけでできる */
const TANK_IDS = new Set(['create:fluid_tank', 'create:creative_fluid_tank'])

/** タンクの種類。同じ種類どうしだけが組になる。軸の違う横置きのタンク（AD-TANK）は、別の種類とする。タンクでなければ null */
function tankId(bp: Blueprint, pos: Vec3): string | null {
  const id = bp.get(pos)?.id.toString()
  if (id === undefined || !TANK_IDS.has(id)) return null
  const lying = addonView(bp)?.tankAt(pos)
  return lying ? `${id}|${lying.axis}` : id
}

/** 組の角から、長さの向きに l、断面に a・b 進んだ位置。縦のタンクは長さの向きが y */
function inTank(origin: Vec3, lying: CreateAddonTank | null, l: number, a: number, b: number): Vec3 {
  return addVec3(origin, !lying ? [a, l, b] : lying.axis === 'x' ? [l, a, b] : [a, b, l])
}

/** 熱：'passive' は弱い熱。数は強い熱の量。なしは 0 */
type Heat = number | 'passive'

/** 燃料について仮定したこと（ST-RUN-BOILER-HEAT）。empty は燃料のないバーナー、keep は今の燃料が続くとみなしたもの */
type FuelNote = 'empty' | 'keep' | 'cake' | 'liquid' | null

/**
 * ボイラーの真下のブロックの熱（ST-RUN-BOILER-HEAT）。ブレイズバーナーは、燃料について仮定したことを返す。
 * ほかはタグ create:passive_boiler_heaters で決める（BoilerHeaters。火の消えたもの（BlockHelper.isNotUnheated）は除く）
 */
function heatOf(state: BlockState | null, be: RawNbt | null, tags: CreateTags, liquid: FedHeat | null): { heat: Heat; fuel: FuelNote } {
  if (!state) return { heat: 0, fuel: null }
  // 液体を燃やすバーナーは、燃やす液体の熱になる（AD-CA-BURNING）
  if (liquid !== null) return { heat: liquid === 'seething' ? 2 : 1, fuel: 'liquid' }
  const id = state.id.toString()
  if (id === 'create:blaze_burner' || isFueledBurner(state, be)) {
    // クリエイティブのケーキを入れたバーナーは、燃料が切れない
    const creative = nbtBoolean(be, 'isCreative') === true
    switch (state.properties.blaze) {
      case 'seething':
        return { heat: 2, fuel: creative ? null : 'cake' }
      case 'kindled':
      case 'fading':
        return { heat: 1, fuel: creative ? null : 'keep' }
      case 'smouldering':
        return { heat: 1, fuel: 'empty' }
      default:
        return { heat: 0, fuel: null }
    }
  }
  if (!tags.block('create:passive_boiler_heaters', id)) return { heat: 0, fuel: null }
  const unlit = (state.properties.lit === 'false' && tags.block('minecraft:campfires', id)) || state.properties.blaze === 'none'
  return { heat: unlit ? 0 : 'passive', fuel: null }
}

const FUEL_NOTES: Readonly<Record<Exclude<FuelNote, null>, string>> = {
  empty: '燃料のないブレイズバーナーは、燃料を入れたとみなした',
  keep: 'ブレイズバーナーの燃料は、入れ続けるとみなした（切れると熱が弱くなる）',
  liquid: '液体のバーナーの液体は、入り続けるとみなした（切れると熱が弱くなる）',
  cake: 'ブレイズバーナーのブレイズケーキは、入れ続けるとみなした（切れると熱が 1 に下がる）',
}

/** 水を入れる口になる Create の管（ST-RUN-BOILER-WATER）。toTank はその管からタンクへの向き */
function isCreateInlet(state: BlockState, toTank: Direction): boolean {
  const path = state.id.path
  const axis = state.properties.axis
  const facing = state.properties.facing
  switch (path) {
    case 'fluid_pipe':
    case 'encased_fluid_pipe':
      return state.properties[toTank] === 'true'
    case 'glass_fluid_pipe':
      return axis === directionAxis(toTank)
    case 'fluid_valve': {
      // 管の軸は facing の軸を除いた2つのうち、axis_along_first=false なら1つ目、true なら2つ目（FluidValveBlock.getPipeAxis）
      if (!facing || !isDirection(facing)) return false
      const others = AXES.filter((a) => a !== directionAxis(facing))
      return others[state.properties.axis_along_first === 'true' ? 1 : 0] === directionAxis(toTank)
    }
    case 'mechanical_pump':
      return facing !== undefined && isDirection(facing) && directionAxis(facing) === directionAxis(toTank)
    case 'smart_fluid_pipe':
      // 管の軸の2つの面（TP-SMART-FLUID-PIPE）
      return smartPipeAxis(state) === directionAxis(toTank)
    default:
      return false
  }
}

/**
 * ボイラーの組に入る水（ST-RUN-BOILER-WATER）。
 * creative はクリエイティブのタンク、pumped はポンプを通って水に届く管、assumed は管の先をたどれない（設計図の外・スマート管・ほかの Mod のブロック）、
 * no-pump は水に届くがポンプを通らない、no-water は管が水に届かない、null は口がない
 */
type BoilerWaterKind = 'creative' | 'pumped' | 'assumed' | 'filtered' | 'no-pump' | 'no-water' | null

interface BoilerWater {
  readonly kind: BoilerWaterKind
  /** pumped のとき、水の出どころの口（ポンプが吸う管の口。TP-PUMP-FLOW） */
  readonly sources: readonly PipeFace[]
  /** 管の先をたどれない口もある（そこから入る水は分からない） */
  readonly assumed: boolean
  /** 水を通すか決まらず、通すとしたスマートな液体の管のフィルター（TP-SMART-FLUID-PIPE） */
  readonly unknownFilters: readonly { readonly pos: Vec3; readonly text: string }[]
}

function boilerWater(bp: Blueprint, group: TankGroup, range: number, cauldrons: CauldronRule | undefined): BoilerWater {
  if (group.creative) return { kind: 'creative', sources: [], assumed: false, unknownFilters: [] }
  const members = new Set(group.members.map(key))
  const sources = new Map<string, PipeFace>()
  let assumed = false
  let noPump = false
  let filtered = false
  let inlet = false
  const unknownFilters = new Map<string, { readonly pos: Vec3; readonly text: string }>()
  for (const tank of group.members) {
    for (const d of DIRECTIONS) {
      const p = addVec3(tank, directionVector(d))
      if (members.has(key(p))) continue
      const state = bp.get(p)
      if (!state || isAir(state)) continue
      const ns = state.id.namespace
      if (ns !== 'create') {
        if (ns !== 'minecraft') assumed = true
        continue
      }
      if (!isCreateInlet(state, oppositeDirection(d))) continue
      inlet = true
      // 管をたどる（スパウトと同じたどり方。TP-SPOUT-PUMP）。ポンプは回っているとみなす（送る量は回転数で別に決める）
      const traced = spoutFluid(bp, tank, undefined, [d], { ...DEFAULT_FLUID_RANGES, pumpRange: range }, undefined, { cauldrons })
      for (const s of traced.sources[WATER] ?? []) sources.set(faceKey(s), s)
      for (const u of traced.unknownFilters) unknownFilters.set(key(u.pos), u)
      if (traced.offEdge) assumed = true
      // 水はあるが、ポンプがないか、ポンプが逆に押す
      // スマートな液体の管のフィルターが水を通さない（TP-SMART-FLUID-PIPE）
      if (traced.blocked.includes(WATER)) {
        if (traced.reasons.includes('filtered')) filtered = true
        else noPump = true
      }
    }
  }
  const found = [...sources.values()]
  const kind: BoilerWaterKind =
    found.length > 0 ? 'pumped' : assumed ? 'assumed' : noPump ? 'no-pump' : filtered ? 'filtered' : inlet ? 'no-water' : null
  return { kind, sources: found, assumed, unknownFilters: [...unknownFilters.values()] }
}

/**
 * 動かしたときのボイラーの水を、ポンプが送る量で決める（ST-RUN-BOILER-WATER-FLOW。#315）。
 * 回転の計算の結果（ポンプの回転数）が要るので、計算し直すたびに speed を入れ替える（createStressPlugin）
 */
export class BoilerWaterFlow {
  /** ポンプの回転数（前の計算の結果）。まだなければ null（水は足りるとみなす） */
  speed: PumpSpeed | null = null
  /** ボイラーの組（主の位置）ごとの、水による段階の上限。送る量で決めた組だけ */
  readonly levels = new Map<string, number>()
  /** この計算で仮定に載せる文（計算し直すと変わるので、最後の計算の分だけを載せる） */
  notes: { readonly message: string; readonly pos: Vec3 }[] = []
  /** 液体を燃やすバーナーの熱（AD-CA-BURNING）を、ポンプの回転数から決める。アドオンの見方を渡さない計算では null */
  liquidHeats: ((speed: PumpSpeed) => ReadonlyMap<string, FedHeat>) | null = null

  constructor(
    /** ポンプが圧力を届ける距離（`mechanicalPumpRange`） */
    readonly range: number,
    /** notes を仮定に載せず、呼んだ側で最後の計算の分だけを載せる */
    readonly deferNotes = false,
    /** 設定の pipesPlaceFluidSourceBlocks（開いた口が水源を置くか。TP-PUMP-OPEN-SINK） */
    readonly placeSources = true,
    /** 大釜の決まり（TP-VERSION）。なければ設計図の版で決める */
    readonly cauldrons?: CauldronRule,
  ) {}
}

const WATER = 'minecraft:water'

const PUMPED_NOTE = 'ポンプの回転数が分からないので、ボイラーの水は足りているとみなした'
const ASSUMED_NOTE = 'ボイラーの管の先をたどれない（設計図の外・ほかの Mod のブロック）ので、水が足りるだけ入るとみなした'

/** 量の文（小数は1桁まで） */
function formatAmount(v: number): string {
  return String(Math.round(v * 10) / 10)
}

const WATER_ISSUES: Readonly<Record<'filtered' | 'no-pump' | 'no-water' | 'none', string>> = {
  filtered: 'ボイラーへの水の管にあるスマートな液体の管のフィルターが、水を通しません。フィルターを外すか、水のバケツにしてください',
  'no-pump': 'ボイラーへ水を送るポンプがありません。水の管にポンプを付け、ボイラーの向きに回してください',
  'no-water': 'ボイラーに水が届きません。ボイラーにつないだ管の先を、水源か水の入ったタンクにつないでください',
  none: 'ボイラーに水を入れる管がありません。タンクに管かポンプをつなぎ、水を入れ続けてください',
}

const CREATIVE_TANK_ENGINE = 'Create 6 では、クリエイティブの流体タンクに付けた蒸気エンジンは回りません。流体タンクに付けてください'

/**
 * 保存された powered_shaft を回す蒸気エンジンがあるか（ST-SOURCE-STEAM-ENGINE-VALID。PoweredShaftBlock.stillValid）。
 * 見る位置が設計図の外にあり、中に見つからなければ 'unknown'
 */
export function poweredShaftEngine(bp: Blueprint, pos: Vec3, axis: string | undefined): 'valid' | 'invalid' | 'unknown' {
  let outside = false
  for (const d of DIRECTIONS) {
    if (directionAxis(d) === axis) continue
    const v = directionVector(d)
    const enginePos: Vec3 = [pos[0] + 2 * v[0], pos[1] + 2 * v[1], pos[2] + 2 * v[2]]
    if (!bp.locate(enginePos)) {
      outside = true
      continue
    }
    const state = bp.get(enginePos)
    if (state?.id.toString() !== 'create:steam_engine') continue
    // エンジンの軸の位置がこの軸か（向きは軸と垂直な d の反対なので、軸の向きの条件も満たす）
    if (engineAttachedDirection(state) === oppositeDirection(d)) return 'valid'
  }
  return outside ? 'unknown' : 'invalid'
}

/** タンクの組1つ分。min は一番小さい角 */
interface TankGroup {
  readonly min: Vec3
  readonly width: number
  readonly height: number
  /** 組の中にあるタンクの位置 */
  readonly members: readonly Vec3[]
  /** クリエイティブの流体タンクの組。水は管がなくても足りる */
  readonly creative: boolean
  /** 横置きのタンクの規則（AD-TANK）。縦のタンクなら null */
  readonly lying: CreateAddonTank | null
}

/** 設計図のタンクを組に分ける（ST-RUN-BOILER-TANK） */
function tankGroups(bp: Blueprint, log: AssumptionLog): TankGroup[] {
  const tanks: Vec3[] = []
  for (const region of bp.regions) {
    region.forEachBlock((x, y, z) => {
      const pos = addVec3([x, y, z], region.offset)
      if (tankId(bp, pos)) tanks.push(pos)
    })
  }
  const assigned = new Set<string>()
  const groups: TankGroup[] = []
  // 主（Size と Height を持つタンク）から組を作る
  for (const pos of tanks) {
    const be = bp.blockEntityAt(pos)
    const width = nbtNumber(be, 'Size')
    const height = nbtNumber(be, 'Height')
    if (width === null || height === null || width < 1 || height < 1 || assigned.has(key(pos))) continue
    const id = tankId(bp, pos)
    const lying = addonView(bp)?.tankAt(pos) ?? null
    const members: Vec3[] = []
    let outside = false
    for (let l = 0; l < height; l++) {
      for (let a = 0; a < width; a++) {
        for (let b = 0; b < width; b++) {
          const p = inTank(pos, lying, l, a, b)
          if (bp.locate(p) === null) outside = true
          if (tankId(bp, p) !== id || assigned.has(key(p))) continue
          assigned.add(key(p))
          members.push(p)
        }
      }
    }
    if (outside) log.add('タンクの組の一部が設計図の外にあるので、中にある分だけをボイラーの大きさに数えた', pos)
    groups.push({ min: pos, width, height, members, creative: isCreative(bp, pos), lying })
  }
  // 主の生データがないタンクは、ゲームが置いたときに組を作り直す（ConnectivityHandler.formMulti）。
  // 下の段から角を選び、角から上へ続く幅 × 幅の段に入るタンクが一番多い幅で組にする（tryToFormNewMulti）
  const rest = tanks.filter((p) => !assigned.has(key(p))).sort((a, b) => a[1] - b[1] || comparePos(a, b))
  for (const pos of rest) {
    if (assigned.has(key(pos))) continue
    const id = tankId(bp, pos)
    const lying = addonView(bp)?.tankAt(pos) ?? null
    let best: Vec3[] = []
    let bestWidth = 1
    for (let width = 1; width <= FLUID_TANK_MAX_WIDTH; width++) {
      const members = tankLayers(bp, pos, lying, width, id, assigned)
      if (members.length < best.length) continue
      best = members
      bestWidth = width
    }
    for (const p of best) assigned.add(key(p))
    log.add(`タンクの組の生データ（Size・Height）がないので、ゲームが置いたときに作る組（幅 ${bestWidth}）とみなした`, pos)
    groups.push({ min: pos, width: bestWidth, height: best.length / (bestWidth * bestWidth), members: best, creative: isCreative(bp, pos), lying })
  }
  return groups
}

/** 組がクリエイティブのタンクか */
const isCreative = (bp: Blueprint, pos: Vec3): boolean => bp.get(pos)?.id.toString() === 'create:creative_fluid_tank'

/** 角 origin から上（横置きは長さの向き）へ続く、幅 × 幅の段がすべて同じタンク（組に入っていないもの）である間のタンク（tryToFormNewMultiOfWidth） */
function tankLayers(bp: Blueprint, origin: Vec3, lying: CreateAddonTank | null, width: number, id: string | null, assigned: ReadonlySet<string>): Vec3[] {
  const members: Vec3[] = []
  for (let l = 0; l < FLUID_TANK_MAX_HEIGHT; l++) {
    const layer: Vec3[] = []
    for (let a = 0; a < width; a++) {
      for (let b = 0; b < width; b++) {
        const p = inTank(origin, lying, l, a, b)
        if (tankId(bp, p) === id && !assigned.has(key(p))) layer.push(p)
      }
    }
    if (layer.length < width * width) break
    members.push(...layer)
  }
  return members
}

/** 位置の小さい順（x・y・z） */
function comparePos(a: Vec3, b: Vec3): number {
  return a[0] - b[0] || a[1] - b[1] || a[2] - b[2]
}

/**
 * 動かしたときの蒸気エンジン（ST-RUN-BOILER-*・ST-RUN-STEAM-*）。
 * 軸の位置（'x,y,z'）ごとに、その軸を回すエンジン1台の効率と向きを返す
 */
export function runningSteamEngines(
  bp: Blueprint,
  log: AssumptionLog,
  issues: CalcIssue[],
  flow: BoilerWaterFlow = new BoilerWaterFlow(DEFAULT_FLUID_RANGES.pumpRange),
  tags: CreateTags = BUILTIN_CREATE_TAGS,
): Map<string, RunningEngine> {
  const byShaft = new Map<string, { shaft: Vec3; engines: RunningEngine[] }>()
  const liquid = flow.liquidHeats?.(flow.speed ?? (() => null)) ?? new Map<string, FedHeat>()
  flow.levels.clear()
  flow.notes = []
  for (const group of tankGroups(bp, log)) {
    // 熱
    let active = 0
    let passive = false
    const fuel = new Set<Exclude<FuelNote, null>>()
    const { lying } = group
    for (let l = 0; l < (lying ? group.height : group.width); l++) {
      for (let b = 0; b < group.width; b++) {
        // 一番下の段の真下
        const below = addVec3(group.min, lying?.axis === 'z' ? [b, -1, l] : [l, -1, b])
        const h = heatOf(bp.get(below), bp.blockEntityAt(below), tags, liquid.get(key(below)) ?? null)
        if (h.heat === 'passive') passive = true
        else active += h.heat
        if (h.fuel) fuel.add(h.fuel)
      }
    }
    // 横置きのタンクは、熱に倍率をかけて小数を切り捨ててから、弱い熱かを決める（AD-TANK）
    if (lying) active = Math.min(MAX_BOILER_LEVEL, Math.floor(active * lying.heat))
    passive = passive && active === 0

    // 付いたエンジン
    const engines: { pos: Vec3; state: BlockState; dir: Direction }[] = []
    const seen = new Set<string>()
    for (const tank of group.members) {
      for (const d of DIRECTIONS) {
        const p = addVec3(tank, directionVector(d))
        const state = bp.get(p)
        if (state?.id.toString() !== 'create:steam_engine' || engineAttachedDirection(state) !== d || seen.has(key(p))) continue
        seen.add(key(p))
        engines.push({ pos: p, state, dir: d })
      }
    }
    if (engines.length === 0) continue
    for (const f of fuel) log.add(FUEL_NOTES[f], group.min)

    // 水（ST-RUN-BOILER-WATER）
    const water = boilerWater(bp, group, flow.range, flow.cauldrons)
    const supplied = water.kind === 'creative' || water.kind === 'pumped' || water.kind === 'assumed'
    let forWater = supplied ? MAX_BOILER_LEVEL : 0
    if (!supplied) issues.push({ pos: group.min, message: WATER_ISSUES[water.kind ?? 'none'] })
    else if (water.kind === 'pumped' && !water.assumed) {
      // ポンプが送る量で、水による段階の上限を決める（ST-RUN-BOILER-WATER-FLOW）。回転数がまだなければ足りるとみなす
      const members = new Set(group.members.map(key))
      const speed = flow.speed
      const pressure = speed && new PipePressure(bp, speed, flow.range, { tags, placeSources: flow.placeSources, cauldrons: flow.cauldrons })
      // 水を通さないスマートな液体の管の先の行き先は数えない（TP-SMART-FLUID-PIPE）
      const passes = (pipe: Vec3): boolean => testFluidFilter(smartPipeFilter(bp.blockEntityAt(pipe)), WATER, undefined, null).pass
      const supply = pressure && pressure.supplyFrom(water.sources, (p) => members.has(key(p)), passes, WATER)
      for (const u of water.unknownFilters) flow.notes.push({ message: `${u.text}ので、水を通すとした`, pos: u.pos })
      if (supply) forWater = Math.min(MAX_BOILER_LEVEL, Math.floor(Math.ceil(supply.perTick) / BOILER_WATER_PER_LEVEL))
      flow.levels.set(key(group.min), forWater)
      if (pressure) for (const n of pressure.notes()) flow.notes.push({ message: n.text, pos: n.pos })
      if (supply) {
        flow.notes.push({ message: 'ボイラーの水の出どころは尽きないとした', pos: group.min })
        if (supply.shared) {
          flow.notes.push({ message: '水の管の行き先が2つ以上あり、使う量が決まらない行き先（物の届くスパウト・ベイスン・ホースプーリー・ほかの Mod のブロックなど）は受け取り続けるとして、送る量を分けた', pos: group.min })
        }
        if (forWater === 0) {
          issues.push({
            pos: group.min,
            message: `ボイラーに入る水が足りません（${formatAmount(supply.perTick)} mB/tick。段階1つに ${BOILER_WATER_PER_LEVEL} mB/tick 要ります）。ポンプを速く回すか、ポンプを増やしてください`,
          })
        }
      } else flow.notes.push({ message: PUMPED_NOTE, pos: group.min })
    } else if (water.assumed) flow.notes.push({ message: ASSUMED_NOTE, pos: group.min })

    // 段階と効率
    const size = group.members.length
    const forSize = Math.min(MAX_BOILER_LEVEL, Math.floor(size / 4))
    const level = Math.min(active, forWater, forSize, lying?.maxLevel ?? MAX_BOILER_LEVEL)
    const n = engines.length
    let efficiency: number
    if (passive && forSize > 0 && forWater > 0) efficiency = PASSIVE_ENGINE_EFFICIENCY / n
    else if (active === 0) efficiency = 0
    else efficiency = n <= level ? 1 : level / n
    efficiency = Math.max(0, Math.min(1, efficiency * (lying?.stress ?? 1)))

    // Create 6 のエンジンは、付いた先が流体タンクのときだけ動く。クリエイティブの流体タンクでは回らない（SteamEngineBlockEntity.isValid）
    if (group.creative && createVersionOf(bp) === '6.0') {
      for (const { pos } of engines) issues.push({ pos, message: CREATIVE_TANK_ENGINE })
      continue
    }

    // エンジンが回す軸と向き
    for (const engine of engines) {
      const shaftPos = addVec3(engine.pos, [
        directionVector(engine.dir)[0] * 2,
        directionVector(engine.dir)[1] * 2,
        directionVector(engine.dir)[2] * 2,
      ])
      const shaft = bp.get(shaftPos)
      const shaftId = shaft?.id.toString()
      if (!shaft || (shaftId !== 'create:powered_shaft' && shaftId !== 'create:shaft')) continue
      const axis = shaft.properties.axis
      // 軸がエンジンの向きと同じ軸なら回さない（SteamEngineBlock.isShaftValid）
      if (axis === directionAxis(engine.dir)) {
        issues.push({ pos: shaftPos, message: '蒸気エンジンの軸の向きが違います。軸を、エンジンの向きと直角に置いてください' })
        continue
      }
      let facing: Direction = engine.dir
      if (directionAxis(facing) === 'y') {
        const f = engine.state.properties.facing
        /* v8 ignore else -- ゲームは床・天井の蒸気エンジンにも必ず横の facing を残す */
        if (f && isDirection(f)) facing = f
      }
      const a = efficiency === 0 || axis === 'y' ? 1 : isPositive(facing) ? 1 : -1
      const b = axis === 'z' ? -1 : 1
      const c = nbtNumber(bp.blockEntityAt(engine.pos), 'ScrollValue') === 1 ? -1 : 1
      const entry = byShaft.get(key(shaftPos)) ?? { shaft: shaftPos, engines: [] }
      entry.engines.push({ efficiency, direction: a * b * c, enginePos: engine.pos })
      byShaft.set(key(shaftPos), entry)
    }
  }

  if (!flow.deferNotes) for (const n of flow.notes) log.add(n.message, n.pos)

  // 1本の軸に1台（ST-RUN-STEAM-ONE-PER-SHAFT）
  const result = new Map<string, RunningEngine>()
  for (const [k, { shaft, engines }] of byShaft) {
    if (engines.length === 1) {
      result.set(k, engines[0]!)
      continue
    }
    const rel = nbtPos(bp.blockEntityAt(shaft), 'EnginePos')
    const saved = rel ? engines.find((e) => key([shaft[0] - rel[0], shaft[1] - rel[1], shaft[2] - rel[2]]) === key(e.enginePos)) : undefined
    const chosen = saved ?? [...engines].sort((p, q) => comparePos(p.enginePos, q.enginePos))[0]!
    log.add('1本の軸に蒸気エンジンが2台以上向いているので、1台だけを使った', shaft)
    result.set(k, chosen)
  }
  return result
}

/** 帆（タグ create:windmill_sails のブロック）か。コピーキャットのパネルは、生データの Material のブロックで決める（BearingContraption.getSailBlock） */
function isSail(state: BlockState, be: RawNbt | null, tags: CreateTags): boolean {
  const id = state.id.toString()
  if (id === 'create:copycat_panel') {
    const name = nbtString(nbtCompound(be, 'Material'), 'Name')
    return name !== null && name.indexOf(':') > 0 && tags.block('create:windmill_sails', name)
  }
  return tags.block('create:windmill_sails', id)
}

/** 帆のブロック（SailBlock。羊毛は含まない） */
function isSailBlock(state: BlockState): boolean {
  return state.id.namespace === 'create' && (state.id.path === 'sail_frame' || state.id.path.endsWith('_sail'))
}

function isSticky(state: BlockState): 'slime' | 'honey' | null {
  const id = state.id.toString()
  if (id === 'minecraft:slime_block') return 'slime'
  if (id === 'minecraft:honey_block') return 'honey'
  return null
}

function isAir(state: BlockState | null): boolean {
  if (!state) return true
  const id = state.id.toString()
  return id === 'minecraft:air' || id === 'minecraft:cave_air' || id === 'minecraft:void_air'
}

/** 接着剤の箱（設計図の座標。min は含み、max は含まない） */
export interface GlueBox {
  readonly min: Vec3
  readonly max: Vec3
}

function doubles(tag: NbtTag | undefined): number[] | null {
  if (tag?.type !== 'list') return null
  const out: number[] = []
  for (const v of tag.value) {
    if (v.type !== 'double' && v.type !== 'float') return null
    out.push(v.value)
  }
  /* v8 ignore next -- ゲームは接着剤の pos・From・To を3つの数で残す */
  return out.length === 3 ? out : null
}

/** 設計図の接着剤（create:super_glue のエンティティ）の箱 */
export function glueBoxes(bp: Blueprint): GlueBox[] {
  const boxes: GlueBox[] = []
  for (const region of bp.regions) {
    for (const entity of region.entities) {
      const data = entity.value.get('nbt')
      if (data?.type !== 'compound') continue
      const id = data.value.get('id')
      if (id?.type !== 'string' || id.value !== 'create:super_glue') continue
      const at = doubles(entity.value.get('pos'))
      const from = doubles(data.value.get('From'))
      const to = doubles(data.value.get('To'))
      if (!at || !from || !to) continue
      const o = region.offset
      boxes.push({
        min: [o[0] + at[0] + Math.min(from[0], to[0]), o[1] + at[1] + Math.min(from[1], to[1]), o[2] + at[2] + Math.min(from[2], to[2])],
        max: [o[0] + at[0] + Math.max(from[0], to[0]), o[1] + at[1] + Math.max(from[1], to[1]), o[2] + at[2] + Math.max(from[2], to[2])],
      })
    }
  }
  return boxes
}

function boxContains(box: GlueBox, p: Vec3): boolean {
  return [0, 1, 2].every((i) => box.min[i]! <= p[i]! + 0.5 && p[i]! + 0.5 < box.max[i]!)
}

/** 動かせないブロック（ST-RUN-WINDMILL-ASSEMBLE。BlockMovementChecksImpl.isMovementAllowedFallback） */
const IMMOVABLE = new Set([
  // 壊せない（getDestroySpeed が −1）
  'minecraft:bedrock',
  'minecraft:barrier',
  'minecraft:command_block',
  'minecraft:chain_command_block',
  'minecraft:repeating_command_block',
  'minecraft:structure_block',
  'minecraft:jigsaw',
  'minecraft:end_portal_frame',
  'minecraft:end_portal',
  'minecraft:end_gateway',
  'minecraft:light',
  'minecraft:reinforced_deepslate',
  // ピストンで押せない（PushReaction.BLOCK。1.18 の Material の HEAVY_METAL・PORTAL）
  'minecraft:anvil',
  'minecraft:chipped_anvil',
  'minecraft:damaged_anvil',
  'minecraft:lodestone',
  'minecraft:nether_portal',
  // 線路と駅（ITrackBlock・StationBlock）
  'create:track',
  'create:track_station',
])

/** 設定で動かせなくなるブロック（ContraptionMovementSetting.registerDefaults） */
const SETTING_BLOCKS: Readonly<Record<ContraptionMovementKey, readonly string[]>> = {
  movableObsidian: ['minecraft:obsidian', 'minecraft:crying_obsidian', 'minecraft:respawn_anchor'],
  movableSpawners: ['minecraft:spawner'],
  amethystMovement: ['minecraft:budding_amethyst'],
}

/** 設定が UNMOVABLE のブロック（ST-RUN-WINDMILL-ASSEMBLE）。setting は設定の名前から値（MOVABLE・NO_PICKUP・UNMOVABLE） */
export function unmovableBySetting(setting: (key: ContraptionMovementKey) => string): ReadonlySet<string> {
  const result = new Set<string>()
  for (const key of Object.keys(SETTING_BLOCKS) as ContraptionMovementKey[]) {
    if (setting(key) === 'UNMOVABLE') for (const id of SETTING_BLOCKS[key]) result.add(id)
  }
  return result
}

/** 設定の初期値のときに動かせないブロック */
const DEFAULT_UNMOVABLE = unmovableBySetting((key) => DEFAULT_CONTRAPTION_MOVEMENT[key])

function isImmovable(state: BlockState, unmovable: ReadonlySet<string>, tags: CreateTags): boolean {
  const id = state.id.toString()
  // Steam 'n' Rails の線路（ITrackBlock）
  if (state.id.namespace === 'railways' && state.id.path.startsWith('track_')) return true
  if (IMMOVABLE.has(id) || unmovable.has(id)) return true
  // タグで動かせないブロック（ST-RUN-TAGS）
  return tags.block('c:relocation_not_supported', id) || tags.block('create:non_movable', id)
}

/** 面がスライムを支えないか（BlockMovementChecksImpl.isNotSupportiveFallback の一部）。帆の表と裏、じゅうたんの上 */
function isNotSupportive(state: BlockState, face: Direction): boolean {
  const facing = state.properties.facing
  if (isSailBlock(state)) return facing !== undefined && isDirection(facing) && directionAxis(facing) === directionAxis(face)
  return state.id.path.endsWith('_carpet') && face === 'up'
}

/** 隣のブロックが一緒に動くか（Contraption.moveBlock の一部）。d は from から to への向き */
function moves(
  from: BlockState,
  fromPos: Vec3,
  to: BlockState,
  toPos: Vec3,
  d: Direction,
  glue: readonly GlueBox[],
  unmovable: ReadonlySet<string>,
  tags: CreateTags,
): boolean {
  if (isImmovable(to, unmovable, tags)) return false
  // 帆は、自分の facing の軸と違う向きの隣とつながる（BlockMovementChecks.isBlockAttachedTowards）
  const facing = to.properties.facing
  if (isSailBlock(to) && facing && isDirection(facing) && directionAxis(facing) !== directionAxis(d)) return true
  const a = isSticky(from)
  const b = isSticky(to)
  const stick = (a || b) && !(a && b && a !== b)
  if (stick && !isNotSupportive(from, d) && !isNotSupportive(to, oppositeDirection(d))) return true
  return glue.some((box) => boxContains(box, fromPos) && boxContains(box, toPos))
}

/** 風車の仕掛けをたどった結果 */
export interface WindmillStructure {
  readonly sails: number
  /** 一緒に動くブロックの数 */
  readonly blocks: number
  /** 正面のブロックが動かせない */
  readonly blocked: boolean
  /** 一緒に動くブロックに、ほかの Mod（minecraft・create 以外）のブロックがある */
  readonly otherMods: boolean
}

/**
 * 風車の仕掛け（ST-RUN-WINDMILL-SAILS・ST-RUN-WINDMILL-ASSEMBLE）。軸受の facing の先から、一緒に動くブロックをたどる。
 * unmovable は設定で動かせないブロック（unmovableBySetting）、tags は帆と動かせないブロックのタグ（ST-RUN-TAGS）
 */
export function windmillStructure(
  bp: Blueprint,
  bearing: Vec3,
  facing: Direction,
  glue: readonly GlueBox[],
  unmovable: ReadonlySet<string> = DEFAULT_UNMOVABLE,
  tags: CreateTags = BUILTIN_CREATE_TAGS,
): WindmillStructure {
  const start = addVec3(bearing, directionVector(facing))
  const first = bp.get(start)
  if (isAir(first)) return { sails: 0, blocks: 0, blocked: false, otherMods: false }
  if (isImmovable(first!, unmovable, tags)) return { sails: 0, blocks: 0, blocked: true, otherMods: false }
  const visited = new Set<string>([key(bearing), key(start)])
  const queue: Vec3[] = [start]
  let sails = 0
  let otherMods = false
  for (let i = 0; i < queue.length; i++) {
    const pos = queue[i]!
    const state = bp.get(pos)!
    if (isSail(state, bp.blockEntityAt(pos), tags)) sails++
    if (state.id.namespace !== 'minecraft' && state.id.namespace !== 'create') otherMods = true
    for (const d of DIRECTIONS) {
      const next = addVec3(pos, directionVector(d))
      if (visited.has(key(next))) continue
      const nextState = bp.get(next)
      if (isAir(nextState) || !moves(state, pos, nextState!, next, d, glue, unmovable, tags)) continue
      visited.add(key(next))
      queue.push(next)
    }
  }
  return { sails, blocks: queue.length, blocked: false, otherMods }
}

/** 風車の帆の数（ST-RUN-WINDMILL-SAILS） */
export function countSails(bp: Blueprint, bearing: Vec3, facing: Direction, glue: readonly GlueBox[]): number {
  return windmillStructure(bp, bearing, facing, glue).sails
}

/** 風車の設定（create-server.toml の [kinetics]・[kinetics.contraptions]） */
export interface WindmillSettings {
  readonly minimumSails: number
  readonly sailsPerRPM: number
  readonly maxBlocksMoved: number
  /** 設定で動かせないブロック（unmovableBySetting）。省略なら設定の初期値 */
  readonly unmovable?: ReadonlySet<string>
  /** 帆と動かせないブロックのタグ（ST-RUN-TAGS）。省略なら内蔵の表 */
  readonly tags?: CreateTags
}

/**
 * 動かしたときの風車の回転数（ST-RUN-WINDMILL-*）。
 * 生データで回っているなら null（保存された状態の値を使う）
 */
export function runningWindmillSpeed(
  bp: Blueprint,
  pos: Vec3,
  state: BlockState,
  be: RawNbt | null,
  settings: WindmillSettings,
  glue: readonly GlueBox[],
  log: AssumptionLog,
  issues: CalcIssue[],
): number | null {
  if (nbtBoolean(be, 'Running') === true && nbtNumber(be, 'LastGenerated') !== null) return null
  const facing = state.properties.facing
  /* v8 ignore if -- ゲームは風車の軸受に必ず facing を残す */
  if (!facing || !isDirection(facing)) return 0
  const structure = windmillStructure(bp, pos, facing, glue, settings.unmovable, settings.tags)
  if (structure.otherMods) log.add('風車につながるほかの Mod のブロックは、動かせないブロックのタグになければ動かせるとみなした', pos)
  if (structure.blocked) {
    issues.push({ pos: [pos[0], pos[1], pos[2]], message: '風車の軸受の正面に、動かせないブロックがあります。風車を組み立てられません。' })
    return 0
  }
  if (structure.blocks > settings.maxBlocksMoved) {
    issues.push({
      pos: [pos[0], pos[1], pos[2]],
      message: `風車につながるブロックが多すぎます（${structure.blocks} 個。${settings.maxBlocksMoved} 個まで）。風車を組み立てられません。`,
    })
    return 0
  }
  const sails = structure.sails
  log.add(`風車は組み立てて回しているとみなした（帆 ${sails} 枚）`, pos)
  if (sails < settings.minimumSails) {
    issues.push({
      pos: [pos[0], pos[1], pos[2]],
      message: `帆が足りません（${sails} 枚。${settings.minimumSails} 枚以上が必要）。風車を組み立てられません。`,
    })
    return 0
  }
  const sign = nbtNumber(be, 'ScrollValue') === 1 ? -1 : 1
  return Math.max(1, Math.min(16, Math.floor(sails / settings.sailsPerRPM))) * sign
}
