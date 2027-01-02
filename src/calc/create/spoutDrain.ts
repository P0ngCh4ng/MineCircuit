// スパウトとアイテムドレイン（docs/create-throughput.md「スパウト」「アイテムドレイン」。#235）。
// スパウトの液体を決め（TP-SPOUT-FLUID。ポンプ TP-SPOUT-PUMP、バルブ TP-SPOUT-VALVE、ホースプーリー TP-SPOUT-HOSE-PULLEY）、液体を入れた物・抜いた物を決める。

import type { BlockState } from '../../domain/blockState'
import type { Blueprint } from '../../domain/blueprint'
import { DIRECTIONS, directionVector, isDirection, oppositeDirection, type Direction } from '../../domain/direction'
import type { NbtCompound, RawNbt } from '../../domain/nbt'
import { addVec3, type Vec3 } from '../../domain/vec3'
import type { FluidIngredient, ProcessingRecipe, RecipeBook } from '../../io/modpack/recipes'
import { parseSnbtCompound } from '../../io/nbt/snbt'
import { recipeTypeId, recipesOfKind, type CreateRecipeKind } from './createRecipeTypes'
import { nbtCompound, nbtNumber, nbtPos, nbtString } from '../nbtValues'
import { resolved } from '../provenance'
import { gameRecipeOrder, orderChoiceText, unknownOrder, type RecipeOrder } from '../recipeOrder'
import { recipeAccepts, type RecipeChoice } from './createThroughput'
import { DEFAULT_FLUIDS } from './createDefaults'
import { clockwise, directionAxis } from './kineticBlocks'
import { createRulesOf, createVersionOf, type CauldronRule } from './createVersion'
import { addonView, type PlacedFluidMachine } from './addonView'
import { PipePressure, pipeFaces, pumpFront, tankGroup, type MachineDemand, type PipeFace, type PipeNote, type PipePressureOptions, type PipedSupply } from './pipePressure'
import { SMART_FLUID_PIPE, smartPipeFilter, testFluidFilter, WORLD_WATER } from './smartFluidPipe'
import type { CreateTags } from './createBlockTags'
import type { FedHeat } from './blazeBurner'
import { BOTTLE_ITEMS, BOTTLE_TYPES, canVariant, parsePotionFluidVariant, potionFluidVariant, potionItemVariant } from './itemVariant'
import { canCapacity } from './fluidCans'
import { FLUID_BUCKETS, POTION_FLUID, stillFluid } from './fluidIds'

export { POTION_FLUID, stillFluid }

/** スパウトが液体を入れる時間、ドレインが液体を抜く時間（tick。`FILLING_TIME`） */
export const FILLING_TICKS = 20
const EMPTY_FLUIDS = new Set(['minecraft:empty', ''])
const AIR_IDS = new Set(['minecraft:air', 'minecraft:cave_air', 'minecraft:void_air'])

/** 生データのタンクの液体と量 */
interface TankContent {
  readonly fluid: string
  /**
   * 量（1.18 は `Amount`、1.21 は `amount`）。なければ null。
   * 単位は保存したままの数：Forge は mB、Fabric は droplet（1 mB = 81）。レシピの量も同じ単位で書かれているので、そのまま比べる
   */
  readonly amount: number | null
  /** 薬の液体（`create:potion`）なら、薬の区別（itemVariant.ts。TP-BREWING-FLUID。#308）。分からなければ持たない */
  readonly variant?: string
}


/**
 * 生データの薬の液体の区別（TP-BREWING-FLUID。#308）。0.5.1 は液体の NBT（Forge は `Tag`、Fabric は `Variant` の `tag`）の
 * `Potion`・`Bottle`（`REGULAR` など。なければ `REGULAR`）、6.0 は `components` の `minecraft:potion_contents`（文字列か `potion`）と
 * `create:potion_fluid_bottle_type`（なければ `regular`）。薬が書いていなければ undefined
 */
export function savedPotionVariant(c: NbtCompound | null): string | undefined {
  const tag = nbtCompound(c, 'Tag') ?? nbtCompound(c, 'tag') ?? nbtCompound(nbtCompound(c, 'Variant'), 'tag')
  const components = nbtCompound(c, 'components')
  const contents = components?.value.get('minecraft:potion_contents')
  const potion = nbtString(tag, 'Potion') ?? (contents?.type === 'string' ? contents.value : contents?.type === 'compound' ? nbtString(contents, 'potion') : null)
  if (!potion || potion === 'minecraft:empty') return undefined
  const raw = (nbtString(tag, 'Bottle') ?? nbtString(components, 'create:potion_fluid_bottle_type') ?? 'regular').toLowerCase()
  const bottle = BOTTLE_TYPES.find((b) => b === raw) ?? 'regular'
  return potionFluidVariant(potion, bottle)
}

/** 生データの液体の、区別を付けた形（薬の液体だけが区別を持つ） */
function withVariant(fluid: string, c: NbtCompound): { variant?: string } {
  const variant = fluid === POTION_FLUID ? savedPotionVariant(c) : undefined
  return variant === undefined ? {} : { variant }
}

/**
 * 液体の入れ物（`TankContent`・ホースプーリーの `Tank` など）の液体の ID。
 * Forge は `FluidName`（1.21 は `id`）、Fabric は `Variant` の `fluid`。なければ null
 */
export function savedFluidName(c: NbtCompound | null): string | null {
  return nbtString(c, 'FluidName') ?? nbtString(c, 'id') ?? nbtString(nbtCompound(c, 'Variant'), 'fluid')
}

/**
 * タンク1つの生データ（`TankContent`・`Tank`）の、液体の部分。6.0（NeoForge 1.21）は `Fluid` の中に書く
 * （`FluidTank.writeToNBT`。空なら `Fluid` がない）。0.5.1 はそのまま書く
 */
function tankFluidData(tank: NbtCompound | null): NbtCompound | null {
  return nbtCompound(tank, 'Fluid') ?? tank
}

/** 生データのタンクの液体（`Tanks`・`InputTanks`・`OutputTanks` の `TankContent`、または `TankContent`）。空なら null */
export function tankFluid(be: RawNbt | null): string | null {
  return tankContent(be)?.fluid ?? null
}

/** 生データのタンクの `TankContent`（`TankContent`、または `Tanks`・`InputTanks`・`OutputTanks` の中のもの）。空のタンクも含む */
function tankContents(be: RawNbt | null): NbtCompound[] {
  if (!be) return []
  const found: NbtCompound[] = []
  const direct = tankFluidData(nbtCompound(be, 'TankContent'))
  if (direct) found.push(direct)
  for (const key of ['Tanks', 'InputTanks', 'OutputTanks']) {
    const list = be.value.get(key)
    if (list?.type !== 'list') continue
    for (const t of list.value) {
      const c = t.type === 'compound' ? tankFluidData(nbtCompound(t, 'TankContent')) : null
      if (c) found.push(c)
    }
  }
  return found
}

/** 生データのタンクの液体と量（#282）。空なら null */
function tankContent(be: RawNbt | null): TankContent | null {
  for (const c of tankContents(be)) {
    const name = savedFluidName(c)
    if (name === null || EMPTY_FLUIDS.has(name)) continue
    const fluid = stillFluid(name)
    return { fluid, amount: nbtNumber(c, 'Amount') ?? nbtNumber(c, 'amount'), ...withVariant(fluid, c) }
  }
  return null
}

/** 管の口の先の、液体タンクなど Create の入れ物の液体の区別（TP-BREWING-FLUID）。なければ undefined */
function fluidVariantAt(bp: Blueprint, pos: Vec3): string | undefined {
  if (bp.get(pos)?.id.namespace !== 'create') return undefined
  const be = bp.blockEntityAt(pos)
  const own = tankContent(be)
  if (own) return own.variant
  const controller = nbtPos(be, 'Controller')
  return controller ? tankContent(bp.blockEntityAt(controller))?.variant : undefined
}

/** 液体の量の単位（TP-PUMP-FLOW の 5）。Forge・6.0 は mB、Fabric は droplet（1 mB = 81） */
export type FluidUnit = 'mB' | 'droplet'

/** 1 mB の droplet の数（Fabric） */
export const DROPLETS_PER_MB = 81

/**
 * 液体の量の単位（TP-PUMP-FLOW の 5）。生データのタンクが Fabric の形（`Variant`）なら droplet、
 * Forge の形（`FluidName`・`id`）なら mB。タンクの生データがなければ版で決める（0.5.1 は droplet、6.0 は mB）
 */
export function fluidUnitOf(bp: Blueprint, be: RawNbt | null): FluidUnit {
  for (const c of tankContents(be)) {
    if (nbtCompound(c, 'Variant')) return 'droplet'
    if (nbtString(c, 'FluidName') !== null || nbtString(c, 'id') !== null) return 'mB'
  }
  return createVersionOf(bp) === '0.5.1' ? 'droplet' : 'mB'
}

/** 単位 unit で 1 mB の量 */
function perMb(unit: FluidUnit): number {
  return unit === 'droplet' ? DROPLETS_PER_MB : 1
}

/** 単位 unit の量 amount を mB にする */
export function toMb(amount: number, unit: FluidUnit): number {
  return amount / perMb(unit)
}

/** 1秒・1分の tick の数（createThroughput.ts の TICKS_PER_SECOND と同じ。互いに読み込むので、ここでも決める） */
const TICKS_PER_SECOND = 20
const TICKS_PER_MINUTE = 60 * TICKS_PER_SECOND

/** ドレインが1分に液体を抜く数の上限（1200 tick ÷ FILLING_TICKS。TP-ITEM-DRAIN-RATE）。スパウトは spoutCycleTicks */
export const FLUID_PROCESS_PER_MINUTE = TICKS_PER_MINUTE / FILLING_TICKS

/** 管で送られる液体の量で決まる、1分に処理できる数（TP-PUMP-FLOW） */
export interface PipedRate {
  /** 1分に処理できる数（送る量 ÷ 1回の量） */
  readonly perMinute: number
  /** ポンプが送る量（mB/秒） */
  readonly mbPerSecond: number
}

/** 1 tick に perTick mB 届く液体で、1回に need（単位は unit）ずつ使うとき、1分に処理できる数（TP-PUMP-FLOW） */
export function pipedRate(perTick: number, need: number, unit: FluidUnit): PipedRate {
  return { perMinute: (perTick * perMb(unit) * TICKS_PER_MINUTE) / need, mbPerSecond: perTick * TICKS_PER_SECOND }
}

/** スパウトが、液体を使うまでの tick（SpoutBlockEntity.whenItemHeld は、残りが 5 tick のときに入れる） */
export const SPOUT_FILL_AT = 15
/** 液体を入れ終えてから、次の物に取りかかれるまでの tick */
export const SPOUT_AFTER_FILL = 6
/** スパウトのタンク（mB） */
const SPOUT_TANK = 1000

/**
 * スパウトが続けて入れるときの、1回の tick（TP-SPOUT-RATE）。beltGap は、ベルトの上で次の物が着くまでの tick（デポなら 0）。
 * 入れた物を離してから、次の物は beltGap + 1 tick で始まる
 */
export function spoutCycleTicks(beltGap: number): number {
  return SPOUT_FILL_AT + Math.max(SPOUT_AFTER_FILL, beltGap + 1)
}

/**
 * スパウトのタンクが次の1回分まで溜まるのを待つときの、1回の tick（TP-SPOUT-RATE）。need は1回に入れる量、perTick は管で届く量（どちらも mB）。
 * 入れ始めてから液体を使うまでの間は、タンクの空きの分しか溜まらない
 */
export function spoutRefillTicks(need: number, perTick: number): number {
  const room = SPOUT_TANK - need
  return room >= SPOUT_FILL_AT * perTick ? need / perTick : SPOUT_FILL_AT + Math.ceil((need - room) / perTick)
}

/** 量の文（`250 mB`、`20250 droplet`） */
export function fluidAmountText(amount: number, unit: FluidUnit): string {
  return `${amount} ${unit === 'droplet' ? 'droplet' : 'mB'}`
}

/** 回るブロック（バルブ・ポンプ）の回転数（回転の計算の結果）。分からなければ null */
export type KineticSpeed = (pos: Vec3) => number | null

/** 液体の管をたどる距離（設定ファイルの値。なければ初期値 DEFAULT_FLUIDS。#284） */
export interface FluidRanges {
  /** ポンプが圧力を届ける距離（`mechanicalPumpRange`。TP-SPOUT-PUMP） */
  readonly pumpRange: number
  /** ホースプーリーが液体を吸う深さ（`hosePulleyRange`。TP-SPOUT-HOSE-PULLEY） */
  readonly hosePulleyRange: number
}

/** 設定ファイルがないときの距離 */
export const DEFAULT_FLUID_RANGES: FluidRanges = {
  pumpRange: DEFAULT_FLUIDS.mechanicalPumpRange,
  hosePulleyRange: DEFAULT_FLUIDS.hosePulleyRange,
}

/**
 * 液体のバルブが開いているか（TP-SPOUT-VALVE）。回転数が正なら開き、負なら閉じる（符号は回転の軸が基準で、facing では逆にならない）。
 * 0 のとき（針が止まる）と回転数が分からないときは、保存された状態：生データの針（`Pointer` の `Value`）が 1 なら開き、0 なら閉じ、
 * それ以外は `enabled`
 */
function valveOpen(state: BlockState, be: RawNbt | null, pos: Vec3, speed: KineticSpeed | undefined): boolean {
  const rpm = speed ? speed(pos) : null
  if (rpm !== null && rpm !== 0) return rpm > 0
  const pointer = nbtNumber(nbtCompound(be, 'Pointer'), 'Value')
  if (pointer === 1 || pointer === 0) return pointer === 1
  return state.properties.enabled === 'true'
}

/** 液体を通す管（ポンプを除く）がつながる面。閉じたバルブはどの面も通さない。管でなければ null */
function pipeOpenFaces(bp: Blueprint, state: BlockState, pos: Vec3, speed: KineticSpeed | undefined): Direction[] | null {
  if (state.id.toString() === 'create:fluid_valve' && !valveOpen(state, bp.blockEntityAt(pos), pos, speed)) return []
  return pipeFaces(state)
}

/** 満杯の蜂の巣の `honey_level` と、満杯の水の大釜の `level` */
const FULL_HONEY = '5'
const FULL_CAULDRON = '3'

/** 管の口の先のブロックにある液体（TP-SPOUT-FLUID の出どころ）。entered はそのブロックに入る向き。なければ null */
function fluidAt(bp: Blueprint, pos: Vec3, entered: Direction, hosePulleyRange: number, speed: KineticSpeed | undefined, cauldrons: CauldronRule): string | null {
  const s = bp.get(pos)
  if (!s) return null
  const id = s.id.toString()
  if (id === 'create:hose_pulley') return hosePulleyFluid(bp, pos, s, entered, hosePulleyRange, speed?.(pos) ?? null)
  const own = worldFluid(s)
  if (own) return own
  // アドオンの液体のブロックの水源（AD-CONTACT）
  const addon = addonView(bp)?.contactAt(pos)?.fluidBlock
  if (addon !== undefined) return s.properties.level === '0' ? addon : null
  // 満杯の蜂の巣はハチミツを出す。水の入った大釜は、0.5.1-g からと 6.0 では満杯のときだけ吸える（VanillaFluidTargets.drainBlock）
  if (s.properties.honey_level === FULL_HONEY) return 'create:honey'
  if (id === 'minecraft:water_cauldron') return cauldrons === 'any' || s.properties.level === FULL_CAULDRON ? 'minecraft:water' : null
  if (id === 'minecraft:lava_cauldron') return 'minecraft:lava'
  if (id === 'minecraft:cauldron') return dripstoneFluid(bp, pos)
  if (s.id.namespace === 'create') {
    const be = bp.blockEntityAt(pos)
    const tank = tankFluid(be)
    if (tank) return tank
    // 液体タンクは、まとめ役（Controller）のブロックが中身を持つ
    const controller = nbtPos(be, 'Controller')
    if (controller) return tankFluid(bp.blockEntityAt(controller))
  }
  return null
}

/** 空の大釜の上の、下向きの鍾乳石の根もとの1つ上のブロックの、さらに上の液体の水源 */
function dripstoneFluid(bp: Blueprint, cauldron: Vec3): string | null {
  let y = cauldron[1] + 1
  let found = false
  for (let i = 0; i < 16; i++) {
    const s = bp.get([cauldron[0], y, cauldron[2]])
    if (s?.id.toString() !== 'minecraft:pointed_dripstone' || s.properties.vertical_direction !== 'down') break
    found = true
    y++
  }
  if (!found) return null
  // y は根もとの1つ上（支えるブロック）。その上が液体の水源
  const source = bp.get([cauldron[0], y + 1, cauldron[2]])
  const id = source?.id.toString()
  return source && (id === 'minecraft:water' || id === 'minecraft:lava') ? worldFluid(source) : null
}

/** 世界に置かれた液体の水源（`level=0` の水・溶岩、`waterlogged=true` のブロックは水）。なければ null */
function worldFluid(s: BlockState): string | null {
  const id = s.id.toString()
  if (id === 'minecraft:water' || id === 'minecraft:lava') {
    /* v8 ignore next -- ゲームは水・溶岩に必ず level を残す */
    const level = s.properties.level ?? '0'
    if (level === '0') return id
  }
  if (s.properties.waterlogged === 'true') return 'minecraft:water'
  return null
}

/**
 * ホースプーリーの液体（TP-SPOUT-HOSE-PULLEY）。管は `facing` の反時計回りの面だけにつながる。
 * 生データの `Tank` の液体、空なら真下の空気でない最初のブロック（range ブロックまで）の液体の水源。
 * ホースは回転が正のときに下り、負のときに上がる。止まっていれば、保存した長さ（`Offset`）の先だけを見る。rpm が null（分からない）なら下りるとする
 */
function hosePulleyFluid(bp: Blueprint, pos: Vec3, s: BlockState, entered: Direction, range: number, rpm: number | null): string | null {
  const facing = s.properties.facing
  if (!facing || !isDirection(facing) || clockwise(facing) !== entered) return null
  const name = savedFluidName(tankFluidData(nbtCompound(bp.blockEntityAt(pos), 'Tank')))
  if (name !== null && !EMPTY_FLUIDS.has(name)) return stillFluid(name)
  if (rpm !== null && rpm < 0) return null
  if (rpm === 0) {
    const length = Math.ceil(nbtNumber(nbtCompound(bp.blockEntityAt(pos), 'Offset'), 'Value') ?? 0)
    const end = length > 0 ? bp.get([pos[0], pos[1] - length, pos[2]]) : null
    return end ? worldFluid(end) : null
  }
  for (let depth = 1; depth <= range; depth++) {
    const below = bp.get([pos[0], pos[1] - depth, pos[2]])
    if (below && !AIR_IDS.has(below.id.toString())) return worldFluid(below)
  }
  return null
}

/** アドオンの入れ物の中の、ほかの所の流れで決まる液体。perTick は入る量（mB/tick。分からなければ Infinity） */
interface LinkedFluid {
  /** 入れ物の組の名前。同じ組から2つの口で吸っても、入る量は1回だけ数える */
  readonly key: string
  readonly fluid: string
  readonly perTick: number
  readonly variant?: string
}

/** 入れ物の組 parts に、回っているポンプが管で送る液体。2種類以上なら名前順で最初のもの（入れ物は1種類しか持てない） */
function pipedInto(
  bp: Blueprint,
  parts: readonly Vec3[],
  name: string,
  speed: KineticSpeed | undefined,
  ranges: FluidRanges,
  extra: PipeExtras,
): LinkedFluid | null {
  // 調べている途中の組にまた来たら、輪になっている
  if (extra.tracing?.has(name)) return null
  const inside = new Set(parts.map(key))
  const inner: PipeExtras = { ...extra, tracing: new Set([...(extra.tracing ?? []), name]) }
  const flows = parts.map((p) => spoutFluid(bp, p, speed, DIRECTIONS, ranges, (q) => inside.has(key(q)), inner))
  const fluid = flows.flatMap((f) => f.candidates).sort()[0]
  if (fluid === undefined) return null
  let perTick = 0
  let variant: string | undefined
  for (const f of flows) {
    if (!f.candidates.includes(fluid)) continue
    perTick += f.supply[fluid]?.perTick ?? Infinity
    variant ??= f.variants[fluid]?.[0]
  }
  return { key: name, fluid, perTick, ...(variant !== undefined ? { variant } : {}) }
}

/**
 * 管の口の先 pos の、中身がほかの所の流れで決まる液体（#364）。
 * - 中身を共有する入れ物（Ender Transmission の液体の送信機）：同じ組のどれかに、ポンプが送る液体（AD-ET-FLUID）
 * - 液体の機械（Estrogen の遠心分離機）の真上の液体タンク：動いている機械が作る液体（AD-ES-FLUID）
 */
function linkedFluid(bp: Blueprint, pos: Vec3, speed: KineticSpeed | undefined, ranges: FluidRanges, extra: PipeExtras): LinkedFluid | null {
  const view = addonView(bp)
  if (!view) return null
  const shared = view.sharedParts(pos, 'fluid')
  if (shared) return pipedInto(bp, shared, `shared|${key(shared[0]!)}`, speed, ranges, extra)
  if (bp.get(pos)?.id.toString() !== 'create:fluid_tank') return null
  const group = new Set(tankGroup(bp, pos).map(key))
  for (const m of view.fluidMachines) {
    if (!m.machine.fillsAbove || !group.has(key(addVec3(m.pos, [0, 1, 0])))) continue
    const made = fluidMachineFlow(bp, m, speed, ranges, extra)
    if (made.fluid !== null && made.madePerTick > 0) return { key: `machine|${key(m.pos)}`, fluid: made.fluid, perTick: made.madePerTick }
  }
  return null
}

/** 液体の機械の動き */
export interface FluidMachineFlow {
  /** 動かない理由。動いていれば null */
  readonly stopped: string | null
  readonly recipe: ProcessingRecipe | null
  /** 使う液体。分からなければ null */
  readonly input: string | null
  /** できる液体。なければ null */
  readonly fluid: string | null
  /** 1 tick に使う量・できる量（mB） */
  readonly usedPerTick: number
  readonly madePerTick: number
  /** 仮定に載せる文（合うレシピが2つ以上あったとき）。なければ null */
  readonly assumption: string | null
}

const IDLE = { assumption: null, recipe: null, input: null, fluid: null, usedPerTick: 0, madePerTick: 0 } as const

/**
 * アドオンの液体の機械が、使う液体・できる液体と量（AD-ES-FLUID・AD-CA-BURNING）。使う液体は、真下のタンクか自分のタンクの、
 * 生データの液体か、ポンプが管で送る液体。入る量が使う量より少なければ、入る量に合わせる
 */
export function fluidMachineFlow(
  bp: Blueprint,
  { pos, machine }: PlacedFluidMachine,
  speed: KineticSpeed | undefined,
  ranges: FluidRanges,
  extra: PipeExtras,
): FluidMachineFlow {
  const stop = (stopped: string): FluidMachineFlow => ({ ...IDLE, stopped })
  const reason = machine.stopped(speed?.(pos) ?? 0)
  if (reason !== null) return stop(reason)
  const at = machine.from === 'below' ? addVec3(pos, [0, -1, 0]) : pos
  const id = bp.get(at)?.id.toString()
  const isTank = id === 'create:fluid_tank'
  if (machine.from === 'below' && !isTank && id !== 'create:creative_fluid_tank') return stop('真下に液体タンクがないので動かない')
  if (machine.fillsAbove && bp.get(addVec3(pos, [0, 1, 0]))?.id.toString() !== 'create:fluid_tank') return stop('真上に液体タンクがないので動かない')
  const parts = isTank ? tankGroup(bp, at) : [at]
  const saved = parts.map((p) => tankFluid(bp.blockEntityAt(p))).find((f) => f !== null) ?? null
  const piped = pipedInto(bp, parts, `input|${key(pos)}`, speed, ranges, extra)
  const input = saved ?? piped?.fluid ?? null
  if (input === null) return stop(`${machine.from === 'below' ? '真下のタンク' : 'タンク'}に液体が入らないので動かない`)
  const book = extra.book ?? null
  if (!book) return { ...IDLE, input, stopped: 'Modpack を読んでいないので、レシピが分からない' }
  const order = gameRecipeOrder(book, book.recipes.filter((r) => r.type === machine.recipeType && fluidAccepts(r, input, book)))
  const recipe = order.recipes[0]
  const amounts = recipe && machine.perTick(recipe)
  if (!recipe || !amounts) return { ...IDLE, input, stopped: `${input} を使うレシピがないので動かない` }
  const rejected = machine.rejects?.(recipe) ?? null
  if (rejected !== null) return { ...IDLE, input, stopped: rejected }
  const unit = fluidUnitOf(bp, bp.blockEntityAt(at))
  const used = toMb(amounts.used, unit)
  // 生データに液体が入っていて管で送られないなら、入れ続けるとする
  const rate = piped && piped.fluid === input ? Math.min(1, piped.perTick / used) : 1
  const count = order.recipes.length
  const assumption = count > 1 ? `${machine.name}の液体 ${input} に合うレシピが ${count} つあるので、${orderChoiceText(order)}` : null
  return { stopped: null, assumption, recipe, input, fluid: recipe.fluidResults?.[0] ?? null, usedPerTick: used * rate, madePerTick: toMb(amounts.made, unit) * rate }
}

/** 液体を燃やすアドオンのバーナーの位置 → 熱の強さ（AD-CA-BURNING）。燃やす液体が入らないものは入れない */
export function liquidBurnerHeats(bp: Blueprint, speed: KineticSpeed, ranges: FluidRanges, extra: PipeExtras): Map<string, FedHeat> {
  const heats = new Map<string, FedHeat>()
  for (const m of addonView(bp)?.fluidMachines ?? []) {
    if (!m.machine.heat) continue
    const { recipe } = fluidMachineFlow(bp, m, speed, ranges, extra)
    if (recipe) heats.set(key(m.pos), m.machine.heat(recipe))
  }
  return heats
}

/** 管をたどる途中の、液体の届き方。'spout' はまだポンプを通っていない、'pumped' は回っているポンプで送られる、'dead' は送られない */
type Reach = 'spout' | 'pumped' | 'dead'

/** 管の先で見つけた液体が送られない理由 */
export type BlockedReason = 'no-pump' | 'stopped' | 'reversed' | 'too-far' | 'filtered'

/** スパウトの液体 */
export interface SpoutFluid {
  /** 液体の ID（`minecraft:lava`）。分からなければ null */
  readonly fluid: string | null
  /**
   * 'tank' は生データのタンク、'pipe' は管からたどった、'empty' は生データのタンクが空で管から送られない（TP-JAM-SPOUT）、
   * 'unknown' は生データがなく管から送られないので分からない
   */
  readonly from: 'tank' | 'pipe' | 'empty' | 'unknown'
  /** 生データのタンクの液体の量。tank でないか、量がなければ null（TP-JAM-SPOUT） */
  readonly amount: number | null
  /** 回っているポンプが管で送る液体（名前順）。あれば、タンクに補給される（TP-SPOUT-REFILL） */
  readonly candidates: readonly string[]
  /** 管の先にあるが、ポンプで送られない液体（名前順。candidates にあるものを除く） */
  readonly blocked: readonly string[]
  /** 送られない理由（ポンプがない・止まっている・向きが逆・遠すぎる。この順） */
  readonly reasons: readonly BlockedReason[]
  /** 管が設計図の外へ続く */
  readonly offEdge: boolean
  /** 回転数が分からず、回っているとしたポンプ */
  readonly assumedPumps: readonly Vec3[]
  /** たどったときのポンプの届く距離（送られない理由の文に使う） */
  readonly pumpRange: number
  /** candidates の液体ごとに、出どころの口（ポンプが吸う管の口。TP-PUMP-FLOW）。見つけた順 */
  readonly sources: Readonly<Record<string, readonly PipeFace[]>>
  /**
   * candidates の液体ごとに、行き先に 1 tick に届く量（出どころの口ごとの量の合計。TP-PUMP-PRESSURE・TP-PUMP-FLOW）。
   * 回転数の分からないポンプがあるときは null
   */
  readonly supply: Readonly<Record<string, PipedSupply | null>>
  /** candidates の液体ごとに、出どころの入れ物の生データにある区別（薬の液体。名前順。TP-BREWING-FLUID。#308） */
  readonly variants: Readonly<Record<string, readonly string[]>>
  /** 液体が決まらず、通すとしたスマートな液体の管のフィルター（位置と、仮定の文。TP-SMART-FLUID-PIPE） */
  readonly unknownFilters: readonly { readonly pos: Vec3; readonly text: string }[]
  /** 管をたどって仮定に載せる文（開いた口の形・暑い次元・液体の形。TP-PUMP-OPEN-END・TP-PUMP-OPEN-SINK。#332） */
  readonly pipeNotes: readonly PipeNote[]
  /** 生データのタンクの液体の区別（from が 'tank' の薬の液体だけ。#308） */
  readonly variant?: string
}

/**
 * 液体の管の計算に使うもの：スマートな液体の管のフィルターに使うレシピ（TP-SMART-FLUID-PIPE）、開いた口に使うタグ（TP-PUMP-OPEN-END）、
 * 設定の `pipesPlaceFluidSourceBlocks`（TP-PUMP-OPEN-SINK）、行き先の機械が使う量（TP-PUMP-DEMAND）
 */
export interface PipeExtras {
  readonly book?: RecipeBook | null
  readonly tags?: CreateTags
  readonly placeSources?: boolean
  /** 大釜の決まり。なければ設計図の版で決める */
  readonly cauldrons?: CauldronRule | undefined
  /** リストフィルターの「NBT も比べる」（1.18.2 の `RespectNBT`）を見るか。なければ見ない */
  readonly listFilterNbt?: boolean | undefined
  readonly demand?: MachineDemand
  /** いま中身を調べているアドオンの入れ物・機械（輪になったつながりをたどり続けないため。#364） */
  readonly tracing?: ReadonlySet<string>
}

/** 世界の水（水源か、水浸しのブロック） */
const isWaterSource = (state: BlockState): boolean => state.id.toString() === 'minecraft:water' || state.properties.waterlogged === 'true'

/** PipePressure の決め方（なければ初期値） */
function pressureOptions(extra: PipeExtras): PipePressureOptions {
  return {
    ...(extra.tags ? { tags: extra.tags } : {}),
    ...(extra.placeSources !== undefined ? { placeSources: extra.placeSources } : {}),
    cauldrons: extra.cauldrons,
    ...(extra.demand ? { demand: extra.demand } : {}),
  }
}

const REASON_ORDER: readonly BlockedReason[] = ['no-pump', 'stopped', 'reversed', 'too-far', 'filtered']

/** 送られない理由の文。pumpRange はポンプの届く距離 */
export function blockedReasonText(reason: BlockedReason, pumpRange: number): string {
  switch (reason) {
    case 'no-pump':
      return 'ポンプがない'
    case 'stopped':
      return 'ポンプが止まっている'
    case 'reversed':
      return 'ポンプがスパウトと逆の向きに押す'
    case 'too-far':
      return `ポンプから ${pumpRange} ブロックより遠い`
    case 'filtered':
      return 'スマートな液体の管のフィルターが通さない'
  }
}

/** たどった結果の、送られない理由の文（・でつなぐ） */
export function blockedReasonsText(sf: SpoutFluid): string {
  return sf.reasons.map((r) => blockedReasonText(r, sf.pumpRange)).join('・')
}

/** スパウトが管とつながる面（上と横） */
const SPOUT_FACES: readonly Direction[] = DIRECTIONS.filter((d) => d !== 'down')

/**
 * スパウトの液体を決める（TP-SPOUT-FLUID）。生データのタンクの液体、なければ上と横につながった管をたどり、
 * 回っているポンプがスパウトへ送る液体（TP-SPOUT-PUMP）。speed はバルブとポンプの回転数（TP-SPOUT-VALVE）。
 * faces は管とつながる面（ベイスンは全部の面。TP-BASIN-FLUID）。ranges はポンプとホースプーリーの届く距離（設定ファイルの値）。
 * isDestination は送る量（supply）を数える行き先（初期値は pos。ボイラーはタンクの組）。
 * extra はスマートな液体の管のフィルターに使うレシピ・開いた口に使うタグと設定・行き先の機械が使う量（PipeExtras）
 */
export function spoutFluid(
  bp: Blueprint,
  pos: Vec3,
  speed?: KineticSpeed,
  faces: readonly Direction[] = SPOUT_FACES,
  ranges: FluidRanges = DEFAULT_FLUID_RANGES,
  isDestination: (p: Vec3) => boolean = (p) => key(p) === key(pos),
  extra: PipeExtras = {},
): SpoutFluid {
  const book = extra.book ?? null
  const range = ranges.pumpRange
  const found = new Set<string>()
  const dead = new Set<string>()
  const reasons = new Set<BlockedReason>()
  const assumedPumps: Vec3[] = []
  // 液体ごとの、出どころの口（ポンプが吸う管の口）
  const sources = new Map<string, Map<string, PipeFace>>()
  // 液体ごとの、出どころの区別（薬の液体）
  const variants = new Map<string, Set<string>>()
  // アドオンの入れ物・機械（中身がほかの所の流れで決まるもの）から来る液体ごとの、入る量の合計（AD-ET-FLUID・AD-ES-FLUID）
  const linkedRates = new Map<string, number>()
  const linkedFluids = new Map<string, string>()
  /** それだけから来る液体か（ふつうの入れ物からも来るなら、入る量で抑えない） */
  const ownFluids = new Set<string>()
  let offEdge = false
  // 決まらないスマートな液体の管のフィルター（位置ごとに1つ）
  const unknownFilters = new Map<string, { readonly pos: Vec3; readonly text: string }>()
  /** スマートな液体の管 pipe が、液体 f（区別 v）を通すか */
  let worldWater = false
  const filterTest = (pipe: Vec3, f: string, v: string | undefined) => testFluidFilter(smartPipeFilter(bp.blockEntityAt(pipe)), f, v, book, extra.listFilterNbt)
  // 位置と届き方（と、通ったスマートな液体の管）ごとに、ポンプ（かスパウト）からの一番近い距離。近くなったときだけたどり直すので、設計図の大きさで終わる
  const best = new Map<string, number>([[`${key(pos)}|spout|`, 0]])
  const queue: {
    readonly pos: Vec3
    readonly faces: readonly Direction[]
    readonly reach: Reach
    readonly dist: number
    readonly came: Direction
    readonly smart: readonly Vec3[]
  }[] = []
  const push = (at: Vec3, came: Direction, faces: readonly Direction[], reach: Reach, dist: number, smart: readonly Vec3[]): void => {
    const k = `${key(at)}|${reach}|${smart.map(key).join(';')}`
    const before = best.get(k)
    if (before !== undefined && before <= dist) return
    best.set(k, dist)
    queue.push({ pos: at, faces, reach, dist, came, smart })
  }
  const visit = (from: Vec3, dir: Direction, reach: Reach, dist: number, smart: readonly Vec3[]): void => {
    const next = addVec3(from, directionVector(dir))
    if (key(next) === key(pos)) return
    if (bp.locate(next) === null) {
      // スパウトのそばが設計図の端なのは気にしない。管・ポンプの口が外へ向くときだけ
      if (key(from) !== key(pos)) offEdge = true
      return
    }
    const d = dist + 1
    const s = bp.get(next)
    if (s?.id.toString() === 'create:mechanical_pump') {
      // ポンプは facing の軸の2つの面でつながり、たどる向き（dir）のまま抜ける。スパウトの側（dir の反対）へ押し、回っていれば送る
      const front = pumpFront(s, bp.blockEntityAt(next))
      if (!front || directionAxis(front) !== directionAxis(dir)) return
      if (reach === 'dead') return push(next, dir, [dir], 'dead', 0, smart)
      if (front === dir) {
        reasons.add('reversed')
        return push(next, dir, [dir], 'dead', 0, smart)
      }
      const own = speed ? speed(next) : null
      if (own === 0) {
        reasons.add('stopped')
        return push(next, dir, [dir], 'dead', 0, smart)
      }
      if (own === null) assumedPumps.push(next)
      return push(next, dir, [dir], 'pumped', 0, smart)
    }
    const faces = s ? pipeOpenFaces(bp, s, next, speed) : null
    if (faces) {
      if (!faces.includes(oppositeDirection(dir))) return
      // 通ったスマートな液体の管（液体はフィルターに合うものだけ通る。TP-SMART-FLUID-PIPE）
      const via = s!.id.toString() === SMART_FLUID_PIPE ? [...smart, next] : smart
      // 管はポンプ（かスパウト）から range − 1 ブロック目まで（初期値なら 15）。口（出どころ・ポンプ）は range ブロック目まで届く
      if (reach === 'dead') return push(next, dir, faces, reach, d, via)
      if (d < range) return push(next, dir, faces, reach, d, via)
      reasons.add('too-far')
      return push(next, dir, faces, 'dead', d, via)
    }
    const own = fluidAt(bp, next, dir, ranges.hosePulleyRange, speed, extra.cauldrons ?? createRulesOf(bp).cauldrons)
    const linked = own === null ? linkedFluid(bp, next, speed, ranges, extra) : null
    const f = own ?? linked?.fluid ?? null
    if (!f) return
    const v = linked ? linked.variant : fluidVariantAt(bp, next)
    if (reach === 'pumped') {
      // 間のスマートな液体の管のフィルターに合わない液体は届かない
      // 水源から吸った水だけに清潔さが付く（TP-WATER-PURITY）
      const pure = own === 'minecraft:water' && book?.tagOwners?.includes('thirst') === true && isWaterSource(bp.get(next)!)
      if (pure) worldWater = true
      const tests = smart.map((pipe) => ({ pipe, t: filterTest(pipe, f, pure ? WORLD_WATER : v) }))
      if (tests.some((x) => !x.t.pass)) {
        dead.add(f)
        reasons.add('filtered')
        return
      }
      for (const x of tests) if (x.t.unknown !== null) unknownFilters.set(key(x.pipe), { pos: x.pipe, text: x.t.unknown })
      found.add(f)
      if (linked) linkedRates.set(linked.key, linked.perTick)
      if (linked) linkedFluids.set(linked.key, f)
      else ownFluids.add(f)
      // 出どころの口（ポンプが吸う管の口）。口ごとに別々に取り出す（TP-PUMP-FLOW）
      const list = sources.get(f) ?? new Map<string, PipeFace>()
      list.set(`${key(from)}|${dir}`, { pos: from, dir })
      sources.set(f, list)
      if (v !== undefined) variants.set(f, (variants.get(f) ?? new Set<string>()).add(v))
    } else {
      dead.add(f)
      if (reach === 'spout') reasons.add('no-pump')
    }
  }
  for (const d of faces) visit(pos, d, 'spout', 0, [])
  for (let node = queue.shift(); node; node = queue.shift()) {
    // 来た面へは戻らない
    for (const d of node.faces) if (d !== oppositeDirection(node.came)) visit(node.pos, d, node.reach, node.dist, node.smart)
  }
  const candidates = [...found].sort()
  const pressure = new PipePressure(bp, speed ?? (() => null), range, pressureOptions(extra))
  const faceList = (f: string): PipeFace[] => [...sources.get(f)!.values()]
  // 行き先を数えるときも、液体を通さないスマートな液体の管の先は数えない（TP-SMART-FLUID-PIPE の計算の 2）
  const supplyOf = (f: string): PipedSupply | null => {
    const v = [...(variants.get(f) ?? [])][0]
    const supply = pressure.supplyFrom(faceList(f), isDestination, (pipe) => filterTest(pipe, f, worldWater && f === 'minecraft:water' ? WORLD_WATER : v).pass, f)
    // 出どころの入れ物に入る量より多くは送れない
    const inflow = [...linkedRates].filter(([k]) => linkedFluids.get(k) === f).reduce((sum, [, rate]) => sum + rate, 0)
    return supply && !ownFluids.has(f) && inflow < supply.perTick ? { ...supply, perTick: inflow, pipePerTick: supply.perTick } : supply
  }
  const rest = {
    candidates,
    blocked: [...dead].filter((f) => !found.has(f)).sort(),
    reasons: REASON_ORDER.filter((r) => reasons.has(r)),
    offEdge,
    assumedPumps,
    pumpRange: range,
    sources: Object.fromEntries(candidates.map((f) => [f, faceList(f)])),
    supply: Object.fromEntries(candidates.map((f) => [f, supplyOf(f)])),
    variants: Object.fromEntries([...variants].map(([f, set]) => [f, [...set].sort()])),
    unknownFilters: [...unknownFilters.values()],
  }
  const be = bp.blockEntityAt(pos)
  const withNotes = { ...rest, pipeNotes: pressure.notes() }
  const own = tankContent(be)
  if (own) return { fluid: own.fluid, from: 'tank', amount: own.amount, ...withNotes, ...(own.variant !== undefined ? { variant: own.variant } : {}) }
  if (candidates.length > 0) return { fluid: candidates[0]!, from: 'pipe', amount: null, ...withNotes }
  return { fluid: null, from: be ? 'empty' : 'unknown', amount: null, ...withNotes }
}

/** アイテムドレインから液体を抜く管とポンプ（TP-JAM-DRAIN・TP-ITEM-DRAIN-RATE） */
export interface DrainOutlet {
  /** 上以外の面の隣が、ドレインの側につながる管（液体の管・開いたバルブ）か、軸がドレインを向くポンプ */
  readonly connected: boolean
  /** ドレインの側から吸う（ドレインから離れる向きに押す）回っているポンプが、届く距離にある */
  readonly pumped: boolean
  /**
   * 1 tick に運び出す量（ドレインの隣の口ごとに、吸う圧力で取り出す量の合計。TP-PUMP-PRESSURE・TP-PUMP-FLOW）。
   * 吸うポンプがない・回転数の分からないポンプがあるときは null
   */
  readonly supply: PipedSupply | null
  /** 回転数が分からず、回っているとしたポンプ */
  readonly assumedPumps: readonly Vec3[]
  /** 管が設計図の外へ続く */
  readonly offEdge: boolean
  /** 抜いた液体が分からず、抜く管にスマートな液体の管がある（抜いた液体を通すとする。TP-SMART-PIPE-DRAIN の 4） */
  readonly smartPipes: boolean
  /** 抜いた液体を通さないスマートな液体の管があり、その先をたどらなかった（TP-SMART-PIPE-DRAIN の 1） */
  readonly filtered: boolean
  /** 抜いた液体を通すか決まらず、通すとしたスマートな液体の管のフィルター（位置と、仮定の文。TP-SMART-FLUID-PIPE） */
  readonly unknownFilters: readonly { readonly pos: Vec3; readonly text: string }[]
  /** 管をたどって仮定に載せる文（TP-PUMP-OPEN-END・TP-PUMP-OPEN-SINK） */
  readonly pipeNotes: readonly PipeNote[]
}

/** アイテムドレインが抜いた液体と、その区別（薬の液体。TP-SMART-PIPE-DRAIN） */
export interface DrainedFluid {
  readonly fluid: string
  readonly variant?: string
}

/**
 * アイテムドレインから液体を抜く管とポンプ（TP-JAM-DRAIN・TP-ITEM-DRAIN-RATE）。上以外の面から管をたどり、
 * ドレインから離れる向きに押す回っているポンプを探す。ポンプから range ブロック以内（間の管は range − 1 ブロックまで）。
 * drained は抜いた液体（分からなければ null。スマートな液体の管のフィルターで照らす。TP-SMART-PIPE-DRAIN）
 */
export function drainOutlet(
  bp: Blueprint,
  pos: Vec3,
  speed?: KineticSpeed,
  ranges: FluidRanges = DEFAULT_FLUID_RANGES,
  extra: PipeExtras = {},
  drained: DrainedFluid | null = null,
): DrainOutlet {
  const range = ranges.pumpRange
  const book = extra.book ?? null
  let connected = false
  let offEdge = false
  let pumped = false
  let smartPipes = false
  let filtered = false
  const unknownFilters = new Map<string, { readonly pos: Vec3; readonly text: string }>()
  /** スマートな液体の管 pipe が、抜いた液体を通すか（TP-SMART-PIPE-DRAIN） */
  const passes = (pipe: Vec3): boolean => drained === null || testFluidFilter(smartPipeFilter(bp.blockEntityAt(pipe)), drained.fluid, drained.variant, book, extra.listFilterNbt).pass
  const assumedPumps: Vec3[] = []
  // ドレインの隣の口（ドレインから液体を取り出す口）
  const outlets: PipeFace[] = []
  const seen = new Map<string, number>([[key(pos), 0]])
  const queue: { readonly pos: Vec3; readonly faces: readonly Direction[]; readonly dist: number; readonly came: Direction }[] = []
  const visit = (from: Vec3, dir: Direction, dist: number): void => {
    const next = addVec3(from, directionVector(dir))
    const first = key(from) === key(pos)
    if (bp.locate(next) === null) {
      // ドレインのそばが設計図の端なのは気にしない。管の口が外へ向くときだけ
      if (!first) offEdge = true
      return
    }
    const s = bp.get(next)
    if (!s) return
    if (s.id.toString() === 'create:mechanical_pump') {
      const front = pumpFront(s, bp.blockEntityAt(next))
      if (!front || directionAxis(front) !== directionAxis(dir)) return
      if (first) {
        connected = true
        outlets.push({ pos: next, dir: oppositeDirection(dir) })
      }
      // ドレインの側へ押すポンプ・止まったポンプは吸わない。ポンプの先はたどらない
      const own = speed ? speed(next) : null
      if (front !== dir || own === 0) return
      pumped = true
      if (own === null) assumedPumps.push(next)
      return
    }
    const faces = pipeOpenFaces(bp, s, next, speed)
    if (!faces || !faces.includes(oppositeDirection(dir))) return
    if (first) {
      connected = true
      outlets.push({ pos: next, dir: oppositeDirection(dir) })
    }
    if (s.id.toString() === SMART_FLUID_PIPE) {
      // 抜いた液体が分からなければ、通すとする。分かれば、フィルターに合わない液体はこの管より先へ流れない
      if (drained === null) smartPipes = true
      else {
        const t = testFluidFilter(smartPipeFilter(bp.blockEntityAt(next)), drained.fluid, drained.variant, book, extra.listFilterNbt)
        if (!t.pass) {
          filtered = true
          return
        }
        if (t.unknown !== null) unknownFilters.set(key(next), { pos: next, text: t.unknown })
      }
    }
    // 管はポンプから range − 1 ブロック目まで。ドレインからの距離でも同じ
    const d = dist + 1
    if (d >= range) return
    const before = seen.get(key(next))
    if (before !== undefined && before <= d) return
    seen.set(key(next), d)
    queue.push({ pos: next, faces, dist: d, came: dir })
  }
  for (const d of DIRECTIONS) if (d !== 'up') visit(pos, d, 0)
  for (let node = queue.shift(); node; node = queue.shift()) {
    // 来た面へは戻らない
    for (const d of node.faces) if (d !== oppositeDirection(node.came)) visit(node.pos, d, node.dist)
  }
  // 口ごとに、吸う圧力で取り出す。行き先が受け取る分まで（TP-ITEM-DRAIN-RATE・TP-PUMP-SHARE）
  const pressure = new PipePressure(bp, speed ?? (() => null), range, pressureOptions(extra))
  const supply = pumped ? pressure.outflow(outlets, drained?.fluid ?? null, passes) : null
  return { connected, pumped, supply, assumedPumps, offEdge, smartPipes, filtered, unknownFilters: [...unknownFilters.values()], pipeNotes: pressure.notes() }
}

/**
 * アイテムドレインのタンクから液体を抜く管があるか（TP-JAM-DRAIN）。上以外の面の隣が、ドレインの側につながる管
 * （液体の管・開いたバルブ）か、軸がドレインを向くポンプなら抜ける
 */
export function drainHasOutlet(bp: Blueprint, pos: Vec3, speed?: KineticSpeed): boolean {
  return drainOutlet(bp, pos, speed).connected
}

/** 瓶1本の液体（Forge は 250 mB、Fabric は `FluidConstants.BOTTLE` = 1/3 バケツ） */
const FORGE_BOTTLE_MB = 250
const FABRIC_BOTTLE_DROPLETS = 27000

/**
 * アイテムドレインが1個から抜く液体の量（単位は unit。TP-ITEM-DRAIN-AMOUNT。`GenericItemEmptying.emptyItem`）。
 * ポーションは瓶1本（Forge 250 mB、Fabric 27000 droplet）。`create:emptying` のレシピは、できる液体（1つ目）の `amount`
 * （レシピの単位のまま。Fabric の Create は droplet で書く）。液体の入れ物（バケツ）は 1 バケツまで抜く。缶は缶に入る量（TP-FLUID-CAN）。
 * レシピに量が書いていなければ null
 */
export function drainedAmount(proc: FluidProcess, unit: FluidUnit): number | null {
  if (proc.drained === 'bucket') return bucketAmount(unit)
  if (proc.drained === 'bottle') return unit === 'droplet' ? FABRIC_BOTTLE_DROPLETS : FORGE_BOTTLE_MB
  if (proc.drained !== null) return unit === 'droplet' ? proc.drained.droplets : toMb(proc.drained.droplets, 'droplet')
  return proc.recipe.fluidResultAmount ?? null
}

/** アイテムドレインのタンクに入る量（mB。ItemDrainBlockEntity） */
const DRAIN_TANK_MB = 1500

/** 抜いた液体が運び出されないドレインが、タンクが満杯になるまでに処理する数の文（TP-JAM-DRAIN）。抜く量が分からなければ空 */
export function drainedBeforeFull(proc: FluidProcess, unit: FluidUnit): string {
  const amount = drainedAmount(proc, unit)
  return amount ? `（タンクが空なら、先に ${Math.floor(DRAIN_TANK_MB / toMb(amount, unit))} 個を処理する）` : ''
}

/** 生データの `InputTanks` の液体（ベイスンの入れる側のタンク。TP-BASIN-FLUID）。名前順 */
/** ベイスンの生データの入るタンク（`InputTanks`）の液体と、その区別（TP-BREWING-FLUID。#308） */
export function inputTankFluidVariants(be: RawNbt | null): { readonly fluid: string; readonly variant?: string }[] {
  const list = be?.value.get('InputTanks')
  if (list?.type !== 'list') return []
  const found: { fluid: string; variant?: string }[] = []
  for (const t of list.value) {
    const c = t.type === 'compound' ? tankFluidData(nbtCompound(t, 'TankContent')) : null
    const name = savedFluidName(c)
    if (!c || name === null || EMPTY_FLUIDS.has(name)) continue
    const fluid = stillFluid(name)
    found.push({ fluid, ...withVariant(fluid, c) })
  }
  return found
}

export function inputTankFluids(be: RawNbt | null): string[] {
  const list = be?.value.get('InputTanks')
  if (list?.type !== 'list') return []
  const found = new Set<string>()
  for (const t of list.value) {
    if (t.type !== 'compound') continue
    const name = savedFluidName(tankFluidData(nbtCompound(t, 'TankContent')))
    if (name !== null && !EMPTY_FLUIDS.has(name)) found.add(stillFluid(name))
  }
  return [...found].sort()
}

function key(p: Vec3): string {
  return `${p[0]},${p[1]},${p[2]}`
}

/** 液体がレシピの液体の材料に合うか（TP-SPOUT の液体のタグ）。book は液体のタグ（`fluidTags`）を読むのに使う */
export function fluidAccepts(recipe: ProcessingRecipe | FluidIngredient, fluid: string, book: RecipeBook | null = null): boolean {
  const f = stillFluid(fluid)
  if ((recipe.fluids ?? []).some((x) => stillFluid(x) === f)) return true
  return (recipe.fluidTags ?? []).some((tag) => fluidInTag(tag, f, book))
}

/**
 * 液体（水源の ID）がタグに入るか（TP-SPOUT の液体のタグ。#284）。
 * `minecraft:water`・`minecraft:lava` は水・溶岩を必ず含む（本体の jar がなくても）。
 * Modpack の液体のタグにあれば、その中身（流れるものも水源にして比べる）。
 * なければ、タグの名前の最後（`c:honey` の `honey`）が液体の名前（`still_` を除く）と同じなら合うとする
 */
function fluidInTag(tag: string, f: string, book: RecipeBook | null): boolean {
  const vanilla = tag === 'minecraft:water' || tag === 'minecraft:lava'
  if (vanilla && tag === f) return true
  const members = book?.fluidTags && Object.hasOwn(book.fluidTags, tag) ? book.fluidTags[tag] : null
  if (members) return members.some((m) => stillFluid(m) === f)
  if (vanilla) return false
  const path = f.slice(f.indexOf(':') + 1).replace(/^still_/, '')
  const name = tag.slice(tag.indexOf(':') + 1)
  return name.slice(name.lastIndexOf('/') + 1) === path
}

/** 缶に入れる・缶から抜く液体（TP-FLUID-CAN） */
export interface CanFill {
  readonly fluid: string
  readonly droplets: number
}

/** 液体を入れる・抜く処理1回分 */
export interface FluidProcess {
  readonly type: CreateRecipeKind
  readonly choice: RecipeChoice
  /** できる物（レシピのもの、または Create の決まりで作ったもの） */
  readonly recipe: ProcessingRecipe
  /** 仮定に載せる文（なければ null） */
  readonly assumption: string | null
  /**
   * Create の決まりで抜く・入れる量：バケツは 'bucket'、瓶は 'bottle'、缶は入る量と液体（TP-FLUID-CAN）。レシピの量を使うときは null
   * （TP-ITEM-DRAIN-RATE・TP-SPOUT-RATE）
   */
  readonly drained: 'bucket' | 'bottle' | CanFill | null
  /** できる物の区別（瓶に薬の液体を入れたときの薬。TP-BREWING-FLUID。#308。液体を入れた缶。TP-FLUID-CAN） */
  readonly resultVariant?: string
}

/**
 * 合うレシピのうち、ゲームがレシピを探す順（TP-RECIPE-ORDER）で最初のもの。スパウトは、できる物の翻訳キー（`getDescriptionId`）の順に
 * 並べ直してから探す（`getRecipesFor`）ので、できる物が違うレシピどうしの順は分からない（ブロックか物かで翻訳キーが変わる）
 */
function recipeOrderOf(type: 'filling' | 'emptying', matches: ProcessingRecipe[], book: RecipeBook | null): RecipeOrder {
  const results = new Set(matches.map((r) => r.results[0]?.item))
  if (type === 'filling' && results.size > 1 && book?.order) {
    return unknownOrder(matches, 'スパウトは、できる物の翻訳キーの順に並べ直して探すが、翻訳キーはブロックか物かで変わるので分からない')
  }
  return gameRecipeOrder(book, matches)
}

function fromRecipes(
  type: 'filling' | 'emptying',
  matches: ProcessingRecipe[],
  item: string,
  machine: string,
  book: RecipeBook | null,
): FluidProcess | null {
  const order = recipeOrderOf(type, matches, book)
  const match = order.recipes[0]
  if (!match) return null
  return {
    type,
    recipe: match,
    choice: {
      duration: resolved(FILLING_TICKS, 'modpack', match.id),
      text: `${match.id}（${item}、${FILLING_TICKS} tick）`,
      assumption: null,
      recipe: match,
      item,
      varies: order.varies,
    },
    assumption:
      matches.length > 1 ? `${machine}の材料 ${item} に合うレシピが ${matches.length} つあるので、${orderChoiceText(order)}` : null,
    drained: null,
  }
}

/** Create の決まり（GenericItemFilling・GenericItemEmptying）で作る処理。drained は抜く・入れる量（TP-ITEM-DRAIN-RATE・TP-SPOUT-RATE） */
function generic(
  type: 'filling' | 'emptying',
  item: string,
  result: string,
  rule: string,
  assumption: string | null,
  drained: FluidProcess['drained'],
): FluidProcess {
  const recipe: ProcessingRecipe = {
    id: `Create の決まり（${rule}）`,
    type: recipeTypeId(type),
    items: [item],
    tags: [],
    duration: FILLING_TICKS,
    results: [{ item: result, count: 1, chance: 1 }],
  }
  return {
    type,
    recipe,
    choice: {
      duration: resolved(FILLING_TICKS, 'builtin', rule),
      text: `${recipe.id}（${item}、${FILLING_TICKS} tick）`,
      assumption: null,
      recipe,
      item,
    },
    assumption,
    drained,
  }
}

/**
 * スパウトで液体を入れられる物か（TP-JAM-SPOUT。`FillingBySpout.canItemBeFilled`）：`create:filling` のレシピの材料、
 * バケツ、ガラス瓶、缶（液体が入っていても。TP-FLUID-CAN）。Modpack のレシピがなく、そのどれでもなければ、分からないので null
 */
export function canBeFilled(item: string, book: RecipeBook | null): boolean | null {
  if (item === 'minecraft:bucket' || item === 'minecraft:glass_bottle' || canCapacity(item) !== null) return true
  if (!book) return null
  return recipesOfKind(book, 'filling').some((r) => recipeAccepts(r, item, book))
}

/** 1 バケツの液体の量（単位は unit。1000 mB、Fabric は 81000 droplet） */
export function bucketAmount(unit: FluidUnit): number {
  return 1000 * perMb(unit)
}

/**
 * スパウトが1回に入れる液体の量（単位は unit。TP-SPOUT-RATE・TP-JAM-SPOUT）。レシピの液体の材料の amount。
 * Create の決まりで入れるなら、バケツは 1 バケツ、瓶は瓶1本（`GenericItemFilling.getRequiredAmountForItem`）。分からなければ null
 */
export function requiredFluidAmount(proc: FluidProcess, unit: FluidUnit = 'mB'): number | null {
  if (proc.drained !== null) return drainedAmount(proc, unit)
  return proc.recipe.fluidAmount ?? null
}

/**
 * ガラス瓶に Create の決まりで入れる液体と、できる物（`GenericItemFilling.canFillGlassBottleInternally`・`fillItem`。#284）。
 * 水は水入り瓶、Create のお茶は建築家のお茶
 */
const BOTTLE_FILLS: Readonly<Record<string, { readonly result: string; readonly rule: string }>> = {
  'minecraft:water': { result: 'minecraft:potion', rule: '瓶に水を入れる' },
  'create:tea': { result: 'create:builders_tea', rule: '瓶にお茶を入れる' },
}

/**
 * 薬の液体の種類を書いたレシピ（Create のグロウストーンダスト・火薬・レッドストーンのレシピ）に、液体の種類が合うか（TP-SPOUT。#376）。
 * 液体の種類が分からないときと、レシピに薬の種類を書いていないときは、合うとする
 */
function potionAccepts(recipe: ProcessingRecipe, variant: string | undefined): boolean {
  const nbt = recipe.fluidIngredients?.[0]?.nbt
  if (!nbt || variant === undefined) return true
  const data = parseSnbtCompound(nbt.snbt)
  const wanted = data ? savedPotionVariant({ type: 'compound', value: new Map([[nbt.key, data]]) }) : undefined
  return wanted === undefined || wanted === variant
}

/**
 * スパウトで液体を入れた物（TP-SPOUT）。入れられなければ null。
 * variant は液体の区別（薬の液体。TP-BREWING-FLUID）。ガラス瓶に薬の液体を入れると、瓶の種類の薬になる（`PotionFluidHandler.fillBottle`）
 * held は、缶にもう入っている液体。入っていれば入れられない（TP-FLUID-CAN）
 */
export function fillItem(item: string, fluid: string, book: RecipeBook | null, variant?: string, held: string | null = null): FluidProcess | null {
  const f = stillFluid(fluid)
  const recipes = recipesOfKind(book, 'filling').filter((r) => recipeAccepts(r, item, book) && fluidAccepts(r, f, book) && potionAccepts(r, variant))
  const fromRecipe = fromRecipes('filling', recipes, item, 'スパウト', book)
  if (fromRecipe) return fromRecipe
  if (item === 'minecraft:bucket') {
    const known = Object.hasOwn(FLUID_BUCKETS, f) ? FLUID_BUCKETS[f] : null
    if (known) return generic('filling', item, known, 'バケツに液体を入れる', null, 'bucket')
    return generic('filling', item, `${f}_bucket`, 'バケツに液体を入れる', `${f} のバケツを ${f}_bucket とした`, 'bucket')
  }
  const droplets = canCapacity(item)
  if (droplets !== null) {
    if (held !== null) return null
    const made = generic('filling', item, item, '缶に液体を入れる', null, { fluid: f, droplets })
    // 薬の液体は、薬の種類も缶の NBT に書かれる。追わないので、缶の NBT は分からないものとする
    const results = f === POTION_FLUID ? made.recipe.results : [{ ...made.recipe.results[0]!, nbt: { key: 'tag' as const, snbt: `{fluid:"${f}"}` } }]
    return { ...made, recipe: { ...made.recipe, results }, resultVariant: canVariant(f) }
  }
  const bottle = item === 'minecraft:glass_bottle' && Object.hasOwn(BOTTLE_FILLS, f) ? BOTTLE_FILLS[f] : null
  if (bottle) return generic('filling', item, bottle.result, bottle.rule, null, 'bottle')
  if (item === 'minecraft:glass_bottle' && f === POTION_FLUID) {
    const potion = parsePotionFluidVariant(variant)
    if (!potion) {
      return generic('filling', item, BOTTLE_ITEMS.regular, '瓶に薬を入れる', '薬の液体の中身（薬と瓶の種類）が分からないので、飲む瓶のポーションになるとした', 'bottle')
    }
    return { ...generic('filling', item, BOTTLE_ITEMS[potion.bottle], '瓶に薬を入れる', null, 'bottle'), resultVariant: potionItemVariant(potion.potion) }
  }
  return null
}

const POTIONS = new Set(['minecraft:potion', 'minecraft:splash_potion', 'minecraft:lingering_potion'])

/** アイテムドレインで液体を抜いた物（TP-ITEM-DRAIN）。抜けなければ null。held は、缶に入っている液体（TP-FLUID-CAN） */
export function emptyItem(item: string, book: RecipeBook | null, held: string | null = null): FluidProcess | null {
  if (POTIONS.has(item)) return generic('emptying', item, 'minecraft:glass_bottle', 'ポーションを抜く', null, 'bottle')
  const recipes = recipesOfKind(book, 'emptying').filter((r) => recipeAccepts(r, item, book))
  const fromRecipe = fromRecipes('emptying', recipes, item, 'アイテムドレイン', book)
  if (fromRecipe) return fromRecipe
  const droplets = canCapacity(item)
  if (droplets !== null && held !== null) return generic('emptying', item, item, '缶の液体を抜く', null, { fluid: stillFluid(held), droplets })
  if (item.endsWith('_bucket') && item !== 'minecraft:bucket' && item !== 'minecraft:powder_snow_bucket') {
    return generic('emptying', item, 'minecraft:bucket', 'バケツの液体を抜く', null, 'bucket')
  }
  return null
}
