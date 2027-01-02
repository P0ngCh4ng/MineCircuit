// 物の通り道（docs/create-throughput.md「物の通り道（#127）」）。
// 仮の入出力「物の入口」から、どのブロックに、どの物が、1秒に何個届くかをたどる。
// 機械に届いたらレシピでできる物に変えて先へ進み、行き先が2つ以上なら数を等しく分ける。
// 回転数は応力の計算（kineticGraph.ts）の結果を rpmAt で受け取る。

import type { BlockState } from '../../domain/blockState'
import type { Blueprint } from '../../domain/blueprint'
import { DIRECTIONS, directionVector, isDirection, oppositeDirection, type Direction } from '../../domain/direction'
import type { NbtCompound } from '../../domain/nbt'
import { addVec3, equalsVec3, type Vec3 } from '../../domain/vec3'
import type { FluidIngredient, ProcessingRecipe, RecipeBook, RecipeResult } from '../../io/modpack/recipes'
import { recipeKind, type CreateRecipeKind } from './createRecipeTypes'
import { byIngredientCount, DEFAULT_RECIPE_SETTINGS, ingredientAccepts, ingredientsSupplied, ingredientUses, isManualOnly, machineRecipes, shareBasinItems, type BasinShare, type RecipeSettings } from './machineRecipes'
import { basinSpout } from './basinSpout'
import { isFullCube, letsMachineThrough } from './collision'
import { BLAZE_BURNER, fuelHeat, HEAT_LEVEL_NAMES, heatBelow, heatSatisfies, type FedHeat } from './blazeBurner'
import { createTags, type CreateTags } from './createBlockTags'
import { pathNumber } from './createUnverified'
import { AssumptionLog } from '../assumptionLog'
import { RecipeVariesIssues } from '../recipeOrder'
import { basinOrder } from './basinOrder'
import type { CalcIssue, CalcItemMove, CalcSummaryItem } from '../calcPlugin'
import { nbtBoolean, nbtCompound, nbtNumber, nbtPos, nbtString } from '../nbtValues'
import { resolved, type Provenance } from '../provenance'
import type { VirtualPort } from '../virtualPort'
import {
  armMoveTicks,
  armRoundTripTicks,
  beltEntryTicks,
  beltGapTicks,
  beltSpeed,
  CHUTE_AMOUNT,
  CHUTE_GRAVITY_SPEED,
  CHUTE_CHAIN_TICKS,
  CHUTE_HOLD_TICKS,
  CHUTE_PASS_TICKS,
  CHUTE_TO_BELT_TICKS,
  CHUTE_TO_CRUSHER_TICKS,
  chooseRecipe,
  deployerCycleTicks,
  exactFunnelAmount,
  formatRate,
  funnelAmount,
  funnelTicks,
  machineCapacityPerMinute,
  machineCycleTicks,
  MIXER_MOVE_TICKS,
  mixerRefillTicks,
  RECIPE_MACHINE_NAMES,
  perMinuteOf,
  recipeAccepts,
  recipeChoice,
  sawPassPerMinute,
  sawPassTicks,
  STACK_SIZE,
  TICKS_PER_SECOND,
  type RecipeChoice,
  type CrusherWaits,
} from './createThroughput'
import { DEFAULT_LOGISTICS } from './createDefaults'
import { maxStackSize } from './vanillaItems'
import {
  blockedReasonsText,
  bucketAmount,
  canBeFilled,
  drainedAmount,
  drainedBeforeFull,
  drainOutlet,
  emptyItem,
  FILLING_TICKS,
  FLUID_PROCESS_PER_MINUTE,
  spoutCycleTicks,
  spoutRefillTicks,
  fillItem,
  fluidAccepts,
  fluidAmountText,
  fluidUnitOf,
  inputTankFluids,
  inputTankFluidVariants,
  DEFAULT_FLUID_RANGES,
  liquidBurnerHeats,
  pipedRate,
  requiredFluidAmount,
  spoutFluid,
  toMb,
  type DrainedFluid,
  type FluidProcess,
  type FluidRanges,
  type FluidUnit,
  type PipeExtras,
  type SpoutFluid,
} from './spoutDrain'
import type { PipedSupply, PipeNote } from './pipePressure'
import { canCapacity, savedCanFluid } from './fluidCans'
import { bucketFluids, MILK_FLUID, POTION_FLUID, stillFluid } from './fluidIds'
import {
  CRAFTER_ID,
  crafterCovered,
  crafterCraftTicks,
  crafterCycleTicks,
  crafterGroup,
  crafterInputController,
  crafterOutput,
  crafterPassTicks,
  crafterSpeed,
  crafterTarget,
  craftingRemainder,
  gridCoord,
  matchCrafting,
  type CrafterSlot,
} from './mechanicalCrafter'
import { madeShares, type MadeGroup, type MadePass } from './byproduct'
import { crushingSetup } from './crushingWheel'
import { fanKindName, findFanCurrents, type FanCell, type FanCurrents, type FanKind } from './fanCurrent'
import { arcPath, blockCenter, ejectorPath, throwPath, type MotionPath } from './itemMotion'
import { testFilter, type FilterItem } from './itemFilter'
import { resultFilterItem, resultItemNbt, type KnownItemNbt } from './itemNbt'
import type { AttributeFacts } from './attributeFilter'
import { axisDirections, clockwise, directionAxis } from './kineticBlocks'
import { ITEM_INPUT_PORT_KIND, nextBeltSegment, weakerSource } from './kineticGraph'
import { addonRecipes, batchTimes, chooseAddonRecipe } from './addonRecipes'
import { addonView } from './addonView'
import type { CreateAddonFan, CreateAddonItemMachine, CreateAddonPassThrough } from './createAddons'
import { armPointProblem } from './armPoints'
import { beltChains, type BeltChains } from './beltChain'
import { tunnelProblem } from './createPlacement'
import { directBeltInput, hasItemStorage, isInventory, picksUpDropped } from './itemReceivers'
import { createRulesOf, createVersionOf, defaultLoopsOf, millstoneSpills, type CreateRules, type CreateVersion } from './createVersion'
import { BONE_MEAL, boneMealRate, compostChance, itemsPerBoneMeal } from './composter'
import { vaultKind, vaultLayout } from './itemVault'
import { itemLabel, parseCanVariant } from './itemVariant'
import { deployerRecipe, type DeployerPick } from './deployerRecipes'
import { sequencedStep, type SeqStep } from './sequencedAssembly'
import { brewingMixOf, isBrewingFluid, type BrewingFluid } from './potionBrewing'

/** たどる場所の数の上限（1つの物の入口ごと） */
export const MAX_PATH_STEPS = 256
/** 空気の先へ落ちる物を探す深さ */
const FALL_DEPTH = 3
/** これより少ない数は届かないものとする（確率を掛けて小さくなった数など） */
const EPSILON = 1e-9

/** 1秒あたりの物の流れ */
interface Flow {
  readonly item: string
  /** ID のほかの区別（組み立て工程の段など。itemVariant.ts）。区別のない物は持たない（#308） */
  readonly variant?: string
  /** 分かっている NBT（レシピに書いてあるもの。TP-FILTER-ATTRIBUTE。#328）。分からなければ持たない */
  readonly nbt?: KnownItemNbt
  /** 個/秒 */
  readonly rate: number
  /** 物の入口（'virtual'）、レシピ、仮定のうち、一番弱い出どころ */
  readonly source: Provenance
  /** 1つの山の個数の上限（TP-LUMP）。運べる数の上限を決めるのに使う。分からなければ持たない */
  readonly lump?: number
  /** この物をたどると行き着く、2種類以上の物ができた処理（TP-JAM-BYPRODUCT）。なければ持たない */
  readonly made?: MadeBy
}

/** 2種類以上の物ができた処理の、できた物の1つ（TP-JAM-BYPRODUCT） */
interface MadeBy {
  /** 処理した機械の位置とレシピ */
  readonly group: string
  /** できた物 */
  readonly name: string
  /** 流れの1個あたりの、できた物の個数 */
  readonly per: number
  /** 一緒にできた物がたまって減らした割合。1 なら減らしていない */
  readonly scale: number
  /** まだ機械の中にある（どこも通っていない） */
  readonly inside: boolean
}

/** 届く物1つ分 */
export interface ItemArrival {
  readonly item: string
  /** ID のほかの区別（#308） */
  readonly variant?: string
  /** 分かっている NBT（#328） */
  readonly nbt?: KnownItemNbt
  /** 個/秒 */
  readonly rate: number
  /** どこから来たか。null は物の入口 */
  readonly from: Vec3 | null
  readonly source: Provenance
}

/** できる物1つ分 */
export interface ItemOutput {
  readonly item: string
  /** ID のほかの区別（#308） */
  readonly variant?: string
  /** 分かっている NBT（#328） */
  readonly nbt?: KnownItemNbt
  /** 個/秒 */
  readonly rate: number
  readonly source: Provenance
}

/** 機械で使ったレシピ */
export interface AppliedRecipe {
  /** レシピの種類（アドオンの機械は、種類の ID） */
  readonly type: string
  /** 材料（届いた物） */
  readonly input: string
  /** 材料の ID のほかの区別（#308） */
  readonly inputVariant?: string
  /** 組み立て工程の段のレシピなら、組み立て工程のレシピの ID（TP-SEQ-STEP。#308） */
  readonly assembly?: string
  /** 材料が全部届くので選んだベイスンのレシピ（TP-BASIN-SUPPLIED） */
  readonly supplied?: boolean
  readonly choice: RecipeChoice
  readonly outputs: ItemOutput[]
}

/** 位置ごとの記録 */
export interface ItemPathRecord {
  readonly pos: Vec3
  readonly arrivals: ItemArrival[]
  readonly recipes: AppliedRecipe[]
  /** 先がなく溜まる物 */
  readonly sinks: ItemOutput[]
  /** レシピのない物 */
  readonly noRecipe: string[]
  /** Modpack のレシピがなく、レシピが分からなかった（noRecipe の物に、レシピがないとは限らない） */
  recipesUnknown: boolean
  /** 「止まっているので、物はここで止まる」など */
  readonly notes: string[]
  /** 機械が1分に処理できる数。機械でなければ null */
  capacityPerMinute: number | null
  /** 処理する機械が使ったレシピの種類（アドオンの機械は、種類の ID）。機械でなければ null */
  machine: string | null
  /** 処理する機械の名前（律速の機械の名前に使う）。機械でなければ空 */
  machineName: string
  /** 処理できる数の出どころ（レシピの処理時間の出どころ）。機械でなければ null */
  capacitySource: Provenance | null
  /** レシピで処理した数（個/秒）の合計。処理できる数で頭打ちにするのに使う */
  processedRate: number
}

export interface ItemPathEnv {
  readonly bp: Blueprint
  /** Modpack のレシピ。なければ null */
  readonly recipes: RecipeBook | null
  readonly log: AssumptionLog
  /** 回るブロックの回転数（止まっている・過負荷・回転数が足りないなら 0）。回るブロックでなければ null */
  readonly rpmAt: (pos: Vec3) => number | null
  /** 設定の bulkPressing（プレスがスタックごと押すか） */
  readonly bulkPressing: boolean
  /** 設定の bulkCutting（ソーがスタックごと切るか。TP-SAW-BULK）。なければ false */
  readonly bulkCutting?: boolean
  /** 設定のファンネルが取り出す間隔（tick）。なければ初期値 */
  readonly extractionTimer?: number
  /** 設定のポンプ・ホースプーリーの届く距離（TP-SPOUT-PUMP・TP-SPOUT-HOSE-PULLEY。#284）。なければ初期値 */
  readonly fluidRanges?: FluidRanges
  /** 機械が使うレシピの種類の設定（#283。TP-SAW-STONECUTTING・TP-BASIN-CRAFTING）。なければ初期値 */
  readonly recipeSettings?: RecipeSettings
  /** 設定の pipesPlaceFluidSourceBlocks（開いた口が水源を置くか。TP-PUMP-OPEN-SINK）。なければ初期値（置く） */
  readonly pipesPlaceFluidSources?: boolean
  /** 0.5.1 の途中で変わった決まり（TP-VERSION）。なければ設計図の版で決める */
  readonly rules?: CreateRules
  /** 行き先のスパウト・ベイスンが使う量を決めるために、物の通り道を計算する回数の上限（TP-PUMP-DEMAND）。なければ 4 */
  readonly maxFluidPasses?: number
}

/** 行き先のスパウト・ベイスンが使う液体の量を決めるために、物の通り道を計算する回数の上限（TP-PUMP-DEMAND の 3） */
const MAX_FLUID_PASSES = 4

/**
 * 物の通り道で決まった、スパウト・ベイスンが使う液体の量（TP-PUMP-DEMAND の 3）。
 * perTick は「位置|液体」→ 1 tick に使う量（mB）。unknown は使う量の決まらない「位置|液体」
 */
interface FluidDraws {
  readonly perTick: ReadonlyMap<string, number>
  readonly unknown: ReadonlySet<string>
}

/** 2回の計算で使う量が同じか（EPSILON の桁で丸めて比べる） */
function sameDraws(a: FluidDraws, b: FluidDraws): boolean {
  const sign = (d: FluidDraws): string =>
    JSON.stringify([[...d.perTick].map(([k, v]) => `${k}=${Math.round(v / EPSILON)}`).sort(), [...d.unknown].sort()])
  return sign(a) === sign(b)
}

/** 律速の機械。docs/create-throughput.md「律速（#168）」 */
export interface Bottleneck {
  readonly pos: Vec3
  /** 機械の名前（「石臼」など） */
  readonly machine: string
  /** 届く数（個/分） */
  readonly arrivingPerMinute: number
  /** 処理できる数（個/分） */
  readonly capacityPerMinute: number
  /** 届く数 ÷ 処理できる数 */
  readonly utilization: number
}

/** 生産ラインの流れ。物の入口をたどらなかったら null */
export interface LineFlow {
  /** 入る数（個/分）。たどった物の入口の合計 */
  readonly inputPerMinute: number
  /** 出る数（個/分）。溜まる所に届く数の合計 */
  readonly outputPerMinute: number
  /** 処理する機械がなければ null */
  readonly bottleneck: Bottleneck | null
  /** Modpack のレシピがなく、機械でできる物が分からなかった（出る数に入らない） */
  readonly outputsUnknown: boolean
  /** 物が止まる所の数（TP-JAM） */
  readonly jams: number
  readonly source: Provenance
}

export interface ItemPathResult {
  readonly records: readonly ItemPathRecord[]
  /** 物の動き（docs/ui.md「物の流れ」） */
  readonly moves: readonly CalcItemMove[]
  /** 「処理が追いつかない」 */
  readonly issues: readonly CalcIssue[]
  readonly line: LineFlow | null
  /** その位置に届く物の ID（レシピを決めるのに使う。docs/create-throughput.md「どのレシピか」の 1）。区別のある物は除く */
  itemsAt(pos: Vec3): string[]
  /** その位置の機械が使った、組み立て工程の段のレシピ（処理時間のプローブに使う。TP-SEQ-STEP。#308） */
  stepRecipesAt(pos: Vec3): RecipeChoice[]
}

/** 機械アームの取る先・置く先（設計図全体の座標） */
interface ArmInfo {
  readonly pos: Vec3
  readonly take: readonly Vec3[]
  readonly deposit: readonly Vec3[]
  /** 生データの Powered（レッドストーンの信号。TP-BLOCK-ARM-POWERED）。ないなら null */
  readonly powered: boolean | null
  /** 置く先の選び方（ScrollValue。ないなら 0。TP-ARM-SELECT） */
  readonly select: number
}

/** 機械アームの置く先の選び方「必ず順番」の ScrollValue（ArmBlockEntity.SelectionMode.FORCED_ROUND_ROBIN） */
const ARM_FORCED_ROUND_ROBIN = 1

/** 機械アームの置く先の選び方「最初を優先」の ScrollValue（ArmBlockEntity.SelectionMode.PREFER_FIRST） */
const ARM_PREFER_FIRST = 2

/** 渡すときの物の動き（docs/create-throughput.md「物の動き（#233）」） */
interface Carry {
  /** まっすぐ渡すときの秒数。0 は移動しない受け渡し */
  readonly seconds: number
  /** 渡す先が空気で下に落ちるとき、出たときの上下の速さ（ブロック/tick、上が正） */
  readonly dropVy?: number
  /** 決まった道（機械アームの弧、ソーが放り出す物）。あれば seconds より優先 */
  readonly motion?: MotionPath
  /** 物の動きの始めの位置。なければ渡す元（機械アームは、届く物の「どこから」はアーム、動きは取る点から） */
  readonly moveFrom?: Vec3
  /** 扇風機の風で処理してできた物（同じ所でもう一度は処理しない。TP-FAN-DROPPED） */
  readonly fanDone?: boolean
}

/** ベルトの上の物が、風の中を続けて通った時間（TP-FAN-ON-BELT） */
interface FanOnBelt {
  kind: FanKind | null
  ticks: number
  /** 処理し終えた（またはレシピがなく処理しない）種類。同じ種類の風ではもう処理しない */
  done: FanKind | null
}

/** 移動しない受け渡し */
const INSTANT: Carry = { seconds: 0 }

/**
 * 渡し方（docs/create-throughput.md「受け取るブロック（#280）」）。'any' は受け取る側の規則だけで決める。
 * 'belt' はベルトの端・トンネル・アイテムドレインから（TP-RECEIVE-BELT）、'launch' はイジェクターが投げる（TP-RECEIVE-LAUNCH）、
 * 'throw' はソー・粉砕ホイールが出す（TP-RECEIVE-THROW）
 */
type HandOffInput = 'any' | 'belt' | 'launch' | 'throw'

/** 物を出す先1つ分 */
interface Destination {
  /** 渡す先 */
  readonly to: Vec3
  /** 渡す先が受け取る面。null は入れ物に直接入れる（機械アーム・ファンネル） */
  readonly face: Direction | null
  /** 渡す元（ファンネル・機械アーム）。届く物として記録する */
  readonly via: Vec3 | null
  /** 出す元 */
  readonly from: Vec3
  readonly carry: Carry
  /** 出すもの（ファンネル・機械アーム・シュート）が一度に運ぶ数と、その間隔（TP-TRANSPORT-LIMIT） */
  readonly load?: Load
}

/** 一度に amount 個まで、ticks ごとに運ぶ。ticks がなければ、間隔では抑えない */
interface Load {
  readonly name: string
  readonly amount: number
  readonly ticks?: number
}

/** 物の入口からたどる。docs/create-throughput.md「物の通り道」 */
export function traceItemPaths(ports: readonly VirtualPort[], env: ItemPathEnv): ItemPathResult {
  // 行き先のスパウト・ベイスンが使う量は、物の通り道で決まる。前の計算の量で計算し直し、変わらなくなるまで繰り返す（TP-PUMP-DEMAND の 3）
  const limit = env.maxFluidPasses ?? MAX_FLUID_PASSES
  // ベイスンのレシピは、届く物の全部を見て選ぶ。1回目の計算で届いた物を、次の計算で使う（TP-BASIN-SUPPLIED）
  let draws: FluidDraws | null = null
  let basins: BasinArrivals | null = null
  // 機械アーム・デプロイヤーがブレイズバーナーに入れた燃料は、次の計算で熱になる（TP-BURNER-FED）
  let fed: BurnerFuels | null = null
  // 運びきれないブロックでは、来る物を同じ割合で減らす。来る数は、前の計算の値を使う（TP-TRANSPORT-SHARE）
  let loads: TransportLoads = new Map()
  // 一緒にできた物がたまって機械が遅くなる割合も、前の計算の値を使う（TP-JAM-BYPRODUCT）
  let made: MadeGroups = new Map()
  for (let pass = 1; ; pass++) {
    const log = new AssumptionLog()
    const tracer: ItemTracer = new ItemTracer({ ...env, log }, draws, basins, fed, loads, made)
    const result = tracePorts(ports, tracer, log)
    const next: FluidDraws = tracer.fluidDraws()
    const settled = !tracer.askedDemand || (draws !== null && sameDraws(draws, next))
    const basinsSettled = sameBasins(basins, tracer.basinArrivals)
    const fedSettled = [...tracer.burnerFuels].every(([pos, heat]) => tracer.fedAt(pos) === 'seething' || tracer.fedAt(pos) === heat)
    const loadsSettled = (sameLoads(loads, tracer.transportLoads) && sameMade(made, tracer.made)) || pass >= MAX_LOAD_PASSES
    if (((settled && basinsSettled && fedSettled) || pass >= limit) && loadsSettled) {
      if (!settled) {
        env.log.add(
          `行き先のスパウト・ベイスンが使う液体の量が、${pass} 回計算しても決まらないので、最後に計算した量で分けた（決まらなかったものは受け取り続けるとした）`,
        )
      }
      for (const a of log.list()) env.log.add(a.message, a.pos)
      return result
    }
    draws = next
    basins = tracer.basinArrivals
    fed = tracer.burnerFuels
    loads = tracer.transportLoads
    made = tracer.made
  }
}

/** 運ぶブロックの位置 → 来る物の数の、送れる数に対する割合（1 を超えたら運びきれない。TP-TRANSPORT-SHARE） */
type TransportLoads = ReadonlyMap<string, number>

/** 運びきれないブロックで減らす割合を決めるために、物の通り道を計算する回数の上限（TP-TRANSPORT-SHARE） */
const MAX_LOAD_PASSES = 40

/** 運びきれないブロックが同じで、減らす割合も同じか */
function sameLoads(prior: TransportLoads, now: TransportLoads): boolean {
  return [...now].every(([pos, load]) => Math.abs(Math.max(1, load) - Math.max(1, prior.get(pos) ?? 1)) <= EPSILON)
}

/** 2種類以上の物ができた処理（位置とレシピ）→ 記録（TP-JAM-BYPRODUCT） */
type MadeGroups = ReadonlyMap<string, MadeGroup>

/** できた物を減らす割合が、使った記録と新しい記録で同じか。前の計算にないものは 1 */
function sameMade(prior: MadeGroups, now: MadeGroups): boolean {
  return [...now].every(([key, group]) => {
    const before = prior.get(key)
    const used = before && madeShares(before)
    return [...madeShares(group)].every(([name, share]) => Math.abs(share - (used?.get(name) ?? 1)) <= EPSILON)
  })
}

/** ブレイズバーナーの位置 → 入れた燃料の熱（TP-BURNER-FED） */
type BurnerFuels = ReadonlyMap<string, FedHeat>

/** この数の種類の物が届くベイスンは、届く物の全部を見てレシピを選ぶ（TP-BASIN-SUPPLIED） */
const MIXED_ITEMS = 2

/** 機械のあるベイスンの位置 → 届いた物 → 個/秒 */
type BasinArrivals = ReadonlyMap<string, ReadonlyMap<string, number>>

/**
 * 2種類以上の物が届くベイスンに、前の計算と同じ物が同じ数だけ届いたか。1種類だけのベイスンは、前の計算の結果を使わない。
 * 前の計算で届いていない物は、差が NaN になるので、同じでないとみなす
 */
function sameBasins(prior: BasinArrivals | null, now: BasinArrivals): boolean {
  return [...now].every(([pos, items]) => {
    if (items.size < MIXED_ITEMS) return true
    const before = prior?.get(pos)
    return before?.size === items.size && [...items].every(([item, rate]) => Math.abs(before.get(item)! - rate) <= EPSILON)
  })
}

/** 物の入口から順にたどる（traceItemPaths の1回分） */
function tracePorts(ports: readonly VirtualPort[], tracer: ItemTracer, log: AssumptionLog): ItemPathResult {
  for (const port of ports) {
    if (port.kind !== ITEM_INPUT_PORT_KIND) continue
    const item = port.items?.item
    if (!item) {
      log.add('物の入口のアイテムが選ばれていない', port.pos)
      continue
    }
    const rate = port.params.rate ?? 0
    if (!(rate > 0)) continue
    tracer.tracePort(port.pos, { item, rate, source: 'virtual' })
  }
  tracer.finishCrafters()
  return tracer.result()
}

/** 律速を決める。docs/create-throughput.md「律速（#168）」 */
function lineFlow(records: readonly ItemPathRecord[], inputRate: number, jams: number): LineFlow | null {
  if (!(inputRate > 0)) return null
  let bottleneck: Bottleneck | null = null
  const sources: Provenance[] = []
  let output = 0
  let outputsUnknown = false
  for (const r of records) {
    if (r.recipesUnknown) outputsUnknown = true
    for (const a of r.arrivals) sources.push(a.source)
    for (const s of r.sinks) {
      output += s.rate
      sources.push(s.source)
    }
    if (r.capacitySource) sources.push(r.capacitySource)
    if (r.capacityPerMinute === null || r.capacityPerMinute <= 0 || r.machine === null) continue
    const arriving = r.arrivals.reduce((sum, a) => sum + a.rate, 0) * 60
    const utilization = arriving / r.capacityPerMinute
    // 同じなら先にたどった方（物の入口に近い方）
    if (bottleneck && utilization <= bottleneck.utilization * (1 + 1e-9)) continue
    bottleneck = {
      pos: [r.pos[0], r.pos[1], r.pos[2]],
      machine: r.machineName,
      arrivingPerMinute: arriving,
      capacityPerMinute: r.capacityPerMinute,
      utilization,
    }
  }
  return { inputPerMinute: inputRate * 60, outputPerMinute: output * 60, bottleneck, outputsUnknown, jams, source: weakest(sources) }
}

/** 計算結果のまとめの「生産ライン」の行 */
export function lineSummary(line: LineFlow): CalcSummaryItem {
  const input = `入る ${formatRate(line.inputPerMinute)} 個/分`
  const unknown = line.outputsUnknown ? '（Modpack がないので、機械でできる物は数えていない）' : ''
  const jams = line.jams > 0 ? `。物が止まる所が ${line.jams} か所ある（問題を見る）` : ''
  const output = `出る ${formatRate(line.outputPerMinute)} 個/分${unknown}`
  const b = line.bottleneck
  if (!b) return pathNumber({ label: '生産ライン', value: resolved(`${input} → ${output}。処理する機械がない${jams}`, line.source) })
  const percent = `${formatRate(b.utilization * 100)}%`
  const over = b.utilization > 1 + 1e-9
  const middle = `律速 ${b.machine} ${formatRate(b.capacityPerMinute)} 個/分のうち ${formatRate(b.arrivingPerMinute)} 個/分（${percent}${over ? '、追いつかない' : ''}）`
  const more = over || b.utilization <= 0 ? '' : `。入る数は ${formatRate(line.inputPerMinute / b.utilization)} 個/分まで増やせる`
  return pathNumber({
    label: '生産ライン',
    value: resolved(`${input} → ${middle} → ${output}${more}${jams}`, line.source),
    pos: [b.pos[0], b.pos[1], b.pos[2]],
  })
}

/** 1.20.5 の DataVersion。1.18.2 のホッパーはふさがれても拾い、1.21.1 は拾わない。間のどの版で変わったかは調べていない */
const COVERED_HOPPER_DATA_VERSION = 3837

/** 運ぶブロック（ベルト・ファンネル・機械アーム）の記録の、機械の種類 */
const TRANSPORT = 'transport'

/** 運びきれないときに、どうすればよいか */
const TRANSPORT_HINTS: Readonly<Record<string, string>> = {
  ベルト: '入る数を減らすか、ベルトの回転数を上げるか、まとめて載せてください。',
  ファンネル: '入る数を減らすか、ファンネルを増やすか、真鍮のファンネルでまとめて取り出してください。',
  機械アーム: '入る数を減らすか、機械アームの回転数を上げるか、機械アームを増やしてください。',
}

/** デポの枠の数（置いた物の1つと、できた物の8つ） */
const DEPOT_SLOTS = 9

/** デポの2段上で物を処理する機械 */
const DEPOT_MACHINES = new Set(['create:mechanical_press', 'create:deployer', 'create:spout'])

/** 入れ物・機械から先へ出すときの、取り出すもの（取り出すファンネル・機械アームのほか） */
interface EmitOptions {
  /** 真下のシュート */
  readonly chuteBelow?: boolean
  /** 1段上の pulling のベルトのファンネル */
  readonly beltFunnelAbove?: boolean
  /** いくつもの枠を持つ入れ物か（TP-ARM-FIRST-ITEM） */
  readonly multiSlot?: boolean
  /** 入れ物の最初の枠に必ず残る、先にできる物（TP-ARM-FIRST-ITEM） */
  readonly behind?: Flow
  /** 下の面から取り出すものだけ（TP-COMPOSTER-OUTPUT） */
  readonly bottomOnly?: boolean
}

/** 律速の機械のプローブの値 */
export function bottleneckValue(line: LineFlow): CalcSummaryItem | null {
  const b = line.bottleneck
  if (!b) return null
  const over = b.utilization > 1 + 1e-9
  return pathNumber({
    label: '律速',
    value: resolved(
      `生産ラインで一番忙しい機械。使用率 ${formatRate(b.utilization * 100)}%${over ? '（追いつかない）' : ''}`,
      line.source,
    ),
  })
}

class ItemTracer {
  private readonly records = new Map<string, ItemPathRecord>()
  private readonly moves = new Map<string, CalcItemMove>()
  private readonly arms: ArmInfo[]
  private readonly belts: BeltChains
  /** 金庫の位置 → 同じ組の金庫（TP-BLOCK-VAULT）。つながりごとに1度だけ組む */
  private readonly vaultGroups = new Map<string, readonly Vec3[]>()
  private readonly fans: FanCurrents
  /** 規則に使うブロック・液体のタグ（TP-TAG-BLOCK） */
  private readonly tags: CreateTags
  /** フィルターの属性を照らすのに使うもの（アイテムのタグとレシピ。TP-FILTER-ATTRIBUTE） */
  private readonly filterFacts: AttributeFacts
  /** 0.5.1 の途中で変わった決まり（TP-VERSION） */
  private readonly rules: CreateRules
  /** いまたどっている道の上の「位置|物」。同じものにまた届いたら輪になっている */
  private readonly ancestors = new Set<string>()
  private steps = 0
  /** たどった物の入口の数の合計（個/秒） */
  private inputRate = 0
  /** 運ぶブロックの位置 → 送れる数のうち使った割合（TP-TRANSPORT-LIMIT） */
  private readonly transportUsed = new Map<string, number>()
  /** 運ぶブロックの位置 → 来た物の数の、送れる数に対する割合（TP-TRANSPORT-SHARE） */
  readonly transportLoads = new Map<string, number>()
  /** この計算で、2種類以上の物ができた処理（TP-JAM-BYPRODUCT） */
  readonly made = new Map<string, MadeGroup>()
  /** メカニカルクラフターの入力のまとめ役ごとに、届いた物（TP-CRAFTER） */
  private readonly crafterInputs = new Map<string, Flow[]>()
  /** 材料が届いたクラフターの組（最後の1台の位置）。処理したものは true */
  private readonly crafterGroups = new Map<string, { readonly final: Vec3; done: boolean }>()
  /** 物が止まる所（位置|理由 → 問題。TP-JAM） */
  private readonly jams = new Map<string, CalcIssue>()
  /** どのレシピになるかがサーバーの起動ごとに変わりうる機械（TP-RECIPE-VARIES） */
  private readonly varies = new RecipeVariesIssues()
  /** 落ちる物が風で流される所（TP-FALL-WIND） */
  private readonly winds = new Map<string, CalcIssue>()
  /** この計算で決まった、スパウト・ベイスンが使う液体の量（TP-PUMP-DEMAND の 3） */
  private readonly drawPerTick = new Map<string, number>()
  private readonly drawUnknown = new Set<string>()
  /** 位置ごとに、使う量に数えた物の数（個/秒。機械が処理できる数まで） */
  private readonly drawItems = new Map<string, number>()
  /** この計算で、機械のあるベイスンに届いた物（TP-BASIN-SUPPLIED） */
  readonly basinArrivals = new Map<string, Map<string, number>>()
  /** この計算で、ブレイズバーナーに入れた燃料（TP-BURNER-FED） */
  readonly burnerFuels = new Map<string, FedHeat>()
  /** 前の計算で入れた燃料と、デプロイヤーが初めから手に持つ燃料 */
  private readonly fed: Map<string, FedHeat>
  /** 液体を燃やすアドオンのバーナーの熱（AD-CA-BURNING） */
  private readonly liquidHeats: ReadonlyMap<string, FedHeat>
  /** 管の計算で、行き先のスパウト・ベイスンが使う量を聞かれた */
  askedDemand = false

  /**
   * prior は前の計算で決まった使う量（1回目は null で、行き先のスパウト・ベイスンは受け取り続けるとする）。
   * priorBasins は前の計算でベイスンに届いた物（1回目は null で、レシピは届いた物1つだけで選ぶ）。
   * priorFed は前の計算でブレイズバーナーに入れた燃料
   */
  constructor(
    private readonly env: ItemPathEnv,
    private readonly prior: FluidDraws | null = null,
    private readonly priorBasins: BasinArrivals | null = null,
    priorFed: BurnerFuels | null = null,
    private readonly priorLoads: TransportLoads = new Map(),
    private readonly priorMade: MadeGroups = new Map(),
  ) {
    this.rules = env.rules ?? createRulesOf(env.bp)
    this.arms = findArms(env.bp, env.log, this.rules)
    this.belts = beltChains(env.bp, env.log)
    this.tags = createTags(env.recipes)
    this.filterFacts = { item: (tag, id) => this.tags.item(tag, id), recipes: env.recipes, listFilterNbt: this.rules.listFilterNbt, sixTagFilters: this.rules.sixTagFilters }
    this.fed = new Map(priorFed)
    this.liquidHeats = liquidBurnerHeats(env.bp, (p) => env.rpmAt(p), env.fluidRanges ?? DEFAULT_FLUID_RANGES, this.pipeExtras())
    this.findHeldFuels()
    this.fans = findFanCurrents(env.bp, env.rpmAt, this.tags, (p) => this.fedAt(posKey(p)))
    // 扇風機の風の種類を決めたブレイズバーナーの燃料（TP-BURNER-HEAT）
    for (const p of this.fans.fuelAssumedBurners) env.log.add('扇風機の風が通るブレイズバーナーに、燃料を入れ続けるとした', p)
  }

  /** 位置（posKey）のバーナーに入る燃料・液体の熱。なければ null */
  fedAt(key: string): FedHeat | null {
    return this.fed.get(key) ?? this.liquidHeats.get(key) ?? null
  }

  /** 生データの手に物を持ち、ブレイズバーナーに使うデプロイヤーを探す。手の物は燃料とみなす（TP-BURNER-FED） */
  private findHeldFuels(): void {
    const { bp } = this.env
    bp.regions.forEach((region) => {
      region.forEachBlock((x, y, z, state) => {
        if (state.id.toString() !== 'create:deployer') return
        const pos = addVec3([x, y, z], region.offset)
        const be = bp.blockEntityAt(pos)
        const held = deployerHeldItem(be)
        const target = deployerTarget(pos, state)
        if (!held || !target || bp.get(target)?.id.toString() !== BLAZE_BURNER) return
        if (this.rpm(pos) === 0 || !deployerUses(be) || nbtBoolean(be, 'Powered') === true) return
        this.feed(this.fed, target, held.id)
        this.env.log.add(`デプロイヤーの手の ${held.id} は燃料になり、なくならないとした`, pos)
      })
    })
  }

  /** ブレイズバーナー pos に燃料 item を入れる。強い方の熱になる */
  private feed(fuels: Map<string, FedHeat>, pos: Vec3, item: string): void {
    const heat = fuelHeat(item, this.tags)
    if (heat === 'seething' || !fuels.has(posKey(pos))) fuels.set(posKey(pos), heat)
  }

  /** この計算で決まった、スパウト・ベイスンが使う液体の量 */
  fluidDraws(): FluidDraws {
    return { perTick: this.drawPerTick, unknown: this.drawUnknown }
  }

  /** 管の計算に渡す、行き先のスパウト・ベイスンが使う量（mB/tick。決まらなければ null。TP-PUMP-DEMAND） */
  private readonly demandOf = (pos: Vec3, fluid: string | null): number | null => {
    this.askedDemand = true
    const d = this.prior
    if (d === null || fluid === null) return null
    const f = `${posKey(pos)}|${stillFluid(fluid)}`
    if (d.unknown.has(f)) return null
    return d.perTick.get(f) ?? 0
  }

  /**
   * スパウト・ベイスン pos が液体 fluids を使う量を足す（TP-PUMP-DEMAND の 3）。届く物 items 個/秒のうち、処理できる数 cap 個/秒まで、
   * 1個に mbPerItem mB（null は決まらない）
   */
  private recordDraw(pos: Vec3, fluids: readonly string[], items: number, cap: number, mbPerItem: number | null): void {
    const k = posKey(pos)
    if (mbPerItem === null) {
      for (const f of fluids) this.drawUnknown.add(`${k}|${stillFluid(f)}`)
      return
    }
    const used = this.drawItems.get(k) ?? 0
    const add = Math.max(0, Math.min(items, cap - used))
    this.drawItems.set(k, used + add)
    for (const f of fluids) {
      const key = `${k}|${stillFluid(f)}`
      this.drawPerTick.set(key, (this.drawPerTick.get(key) ?? 0) + (add * mbPerItem) / TICKS_PER_SECOND)
    }
  }

  /** 管をたどって分かった、仮定に載せる文（開いた口の形・暑い次元など） */
  private logPipeNotes(notes: readonly PipeNote[]): void {
    for (const n of notes) this.env.log.add(n.text, n.pos)
  }

  /** 物の入口から pos のブロックに入れる。面は問わない（入れ物に直接入れるのと同じ。#195） */
  tracePort(pos: Vec3, flow: Flow): void {
    this.steps = 0
    this.ancestors.clear()
    if (!this.env.bp.get(pos)) {
      this.env.log.add('物の入口の先にブロックがないので、物の通り道をたどらない', pos)
      return
    }
    this.inputRate += flow.rate
    this.deliver(pos, flow, null, null)
  }

  result(): ItemPathResult {
    const records = [...this.records.values()]
    const issues: CalcIssue[] = []
    for (const r of records) {
      if (r.capacityPerMinute === null) continue
      const perMinute = r.arrivals.reduce((sum, a) => sum + a.rate, 0) * 60
      if (perMinute > r.capacityPerMinute * (1 + 1e-9)) {
        issues.push({
          pos: [r.pos[0], r.pos[1], r.pos[2]],
          message:
            r.machine === TRANSPORT
              ? `${r.machineName}で運びきれません。届く数は ${formatRate(perMinute)} 個/分、運べるのは ${formatRate(r.capacityPerMinute)} 個/分です。${TRANSPORT_HINTS[r.machineName]}`
              : `処理が追いつきません。届く数は ${formatRate(perMinute)} 個/分、処理できるのは ${formatRate(r.capacityPerMinute)} 個/分です。入る数を減らすか、回転数を上げてください。`,
        })
      }
    }
    issues.push(...this.jams.values(), ...this.winds.values(), ...this.varies.list())
    const byKey = this.records
    return {
      records,
      moves: [...this.moves.values()],
      issues,
      line: lineFlow(records, this.inputRate, this.jams.size),
      itemsAt(pos: Vec3): string[] {
        const r = byKey.get(posKey(pos))
        // ID のほかの区別のある物（組み立て工程の途中の物など）は、ふつうのレシピを使わないので数えない（#308）
        return r ? [...new Set(r.arrivals.filter((a) => a.variant === undefined).map((a) => a.item))] : []
      },
      stepRecipesAt(pos: Vec3): RecipeChoice[] {
        return byKey.get(posKey(pos))?.recipes.filter((a) => a.assembly !== undefined || a.supplied).map((a) => a.choice) ?? []
      },
    }
  }

  /** pos の回転数。回るブロックでなければ 0（止まっているのと同じ） */
  private rpm(pos: Vec3): number {
    return this.env.rpmAt(pos) ?? 0
  }

  // ---- 受け取る ----

  /** pos のブロックに物が届く。face は受け取る面（null は入れ物に直接入れる） */
  private deliver(pos: Vec3, flow: Flow, from: Vec3 | null, face: Direction | null, carry: Carry = INSTANT): void {
    if (flow.rate <= EPSILON) return
    const state = this.env.bp.get(pos)
    /* v8 ignore next -- 渡す元は、どれも渡す先が空気でないことを確かめてから渡す */
    if (!state) return
    const key = `${posKey(pos)}|${flowKey(flow)}`
    if (this.ancestors.has(key)) {
      this.env.log.add('物の通り道が輪になっているので、同じ物が2回目に届いた所から先はたどらない', pos)
      return
    }
    if (++this.steps > MAX_PATH_STEPS) {
      this.env.log.add(`物の通り道が長いので、${MAX_PATH_STEPS} か所でたどるのをやめた`)
      return
    }
    this.ancestors.add(key)
    try {
      this.receive(pos, state, flow, from, face, carry)
    } finally {
      this.ancestors.delete(key)
    }
  }

  private receive(pos: Vec3, state: BlockState, flow: Flow, from: Vec3 | null, face: Direction | null, carry: Carry): void {
    const id = state.id.toString()
    const machine = addonView(this.env.bp)?.itemMachineAt(pos)
    if (machine?.place === 'self') return this.addonMachine(pos, machine, flow, from, carry)
    switch (id) {
      case 'create:belt':
        return this.belt(pos, state, flow, from, carry)
      case 'create:depot':
        return this.depot(pos, flow, from, carry)
      case 'create:chute':
      case 'create:smart_chute':
        return this.chute(pos, state, flow, from, face, carry)
      case 'create:millstone':
        return this.millstone(pos, flow, from, carry)
      case 'create:crushing_wheel_controller':
        return this.crusher(pos, state, flow, from, face, carry)
      case 'create:mechanical_saw':
        return this.saw(pos, state, flow, from, carry)
      case 'create:basin':
        return this.basin(pos, state, flow, from, carry)
      case 'create:andesite_funnel':
      case 'create:brass_funnel':
        return this.funnel(pos, state, flow, from, face, carry)
      case 'create:weighted_ejector':
        return this.ejector(pos, state, flow, from, carry)
      case 'create:item_drain':
        return this.drain(pos, flow, from, face, carry)
      case 'minecraft:hopper':
        return this.hopper(pos, state, flow, from, carry)
      case 'create:deployer':
        return this.deployerHand(pos, state, flow, from, carry)
      case CRAFTER_ID:
        return this.crafter(pos, flow, from, carry)
      case 'create:blaze_burner':
        return this.blazeBurner(pos, flow, from, carry)
      case 'minecraft:composter':
        return this.composter(pos, flow, from, face, carry)
      case 'minecraft:respawn_anchor':
        return this.respawnAnchor(pos, state, flow, from, carry)
      default:
        if (state.id.namespace === 'create' && !isInventory(state, false)) {
          if (!this.insertable(pos)) {
            this.refuse(pos, `${id} は入れ物でないので、物を受け取らない`)
            return
          }
          // 荷物の流れのブロックなど、この版で扱わないもの（「扱わないもの」）
          this.arrive(pos, flow, from, carry)
          this.stop(pos, `${id} に届いた物の行き先は扱わないので、物はここで止まるとした`, true)
          return
        }
        return this.inventory(pos, state, id, flow, from, carry)
    }
  }

  /** ベルト。進む向きに、つながったベルトの端まで進む */
  private belt(pos: Vec3, state: BlockState, flow: Flow, from: Vec3 | null, carry: Carry): void {
    this.arrive(pos, flow, from, carry)
    if (this.belts.isBroken(pos)) {
      this.stop(pos, 'ベルトがつながっていない（ゲームでは壊れて落ちる）ので、物はここで止まる')
      return
    }
    const slope = beltSlope(state)
    const facing = horizontalFacing(state)
    if (!facing || !BELT_SLOPES.has(slope)) {
      this.stop(pos, '縦・横向きのベルトは扱わないので、物はここで止まるとした', true)
      return
    }
    const rpm = this.rpm(pos)
    if (rpm === 0) {
      this.stop(pos, '止まっているので、物はここで止まる')
      return
    }
    // 進む向きは facing の軸の上で、(回転数 < 0) XOR (軸が X) なら負の向き
    const axis = directionAxis(facing)
    const [positive, negative] = axisDirections(axis)
    const move = rpm < 0 !== (axis === 'x') ? negative : positive
    const loaded = this.beltLoad(pos, flow, this.entryTicks(pos, from, move))
    if (loaded) this.walkBelt(this.beltSegments(pos, state, move), 0, loaded, move, carry.moveFrom ?? from)
  }

  /**
   * ベルトの区間 start から先を進む。ベルトのファンネル・2段上の機械・端の先。
   * entryFrom は区間 start への動きの元（2段上の機械で止まる時間を、その動きに付ける。機械アームが運んだ物は、アームが取った所）
   */
  private walkBelt(
    segments: readonly Vec3[],
    start: number,
    entering: Flow,
    move: Direction,
    entryFrom: Vec3 | null,
    fan: FanOnBelt = { kind: null, ticks: 0, done: null },
  ): void {
    let flow = entering
    for (let i = start; i < segments.length; i++) {
      const seg = segments[i]!
      const prev = i === start ? entryFrom : segments[i - 1]!
      if (i > 0) {
        const loaded = this.beltLoad(seg, flow, null)
        if (!loaded) return
        flow = loaded
      }
      const funnel = this.beltFunnelTaking(seg, move, flow)
      if (funnel === 'jam') return
      if (funnel) {
        this.handOff(funnel.from, funnel.to, flow, null, funnel.via)
        return
      }
      const fanned = this.fanOnBelt(segments, i, flow, fan)
      if (fanned) {
        // 風の中で処理し終えた区間から、できた物が先へ進む。同じ種類の風ではもう処理しない
        for (const out of fanned.outs) {
          const left = this.leaveSegment(segments, i, out, move)
          if (!left) continue
          this.beltStep(segments, i, left)
          this.walkBelt(segments, i + 1, left, move, seg, { kind: null, ticks: 0, done: fanned.kind })
        }
        return
      }
      if (beltSlope(this.env.bp.get(seg)) === 'horizontal') {
        const tpos = addVec3(seg, [0, 1, 0])
        const tunnel = this.tunnelAt(tpos)
        if (tunnel === 'create:brass_tunnel') {
          if (this.tunnelDistributes(tpos)) {
            this.brassTunnel(segments, i, flow, move, prev)
            return
          }
          // 分けないトンネル（TP-BRASS-TUNNEL）：預からずに、そのまま先へ進む
          this.recordArrival(tpos, flow, seg)
        }
        if (tunnel === 'create:andesite_tunnel') this.andesiteTunnel(seg, flow, move)
        const result = this.processAbove(seg, flow, prev)
        if (result === null) return
        if (result !== 'pass') {
          for (const out of result) {
            const left = this.leaveSegment(segments, i, out, move)
            if (!left) continue
            this.beltStep(segments, i, left)
            this.walkBelt(segments, i + 1, left, move, seg)
          }
          return
        }
      }
      const left = this.leaveSegment(segments, i, flow, move)
      if (!left) return
      flow = left
      this.beltStep(segments, i, flow)
    }
    // 端の1つ先（高さは端の区間と同じ）。ベルトの速さのまま進み、空気なら落ちる
    const end = segments[segments.length - 1]!
    const speed = beltSpeed(this.rpm(end))
    this.handOff(
      end,
      addVec3(end, directionVector(move)),
      flow,
      oppositeDirection(move),
      null,
      { seconds: travelSeconds(1, speed), dropVy: 0 },
      'belt',
    )
  }

  /**
   * 運ぶブロック pos（ベルト・ファンネル・機械アーム）が送れる数で、flow を抑える（TP-TRANSPORT-LIMIT）。
   * perSecond は flow の山の大きさで1秒に送れる個数。山の大きさは物ごとに違うので、使った割合で数える。
   * 超えたときと、always のときだけ、処理できる数として記録する（律速と「追いつかない」に使う）
   */
  private transport(pos: Vec3, flow: Flow, name: string, perSecond: number, always: boolean): Flow {
    const key = posKey(pos)
    const used = this.transportUsed.get(key) ?? 0
    this.transportLoads.set(key, (this.transportLoads.get(key) ?? 0) + flow.rate / perSecond)
    const share = flow.rate / Math.max(1, this.priorLoads.get(key) ?? 1)
    const rate = Math.min(share, Math.max(0, 1 - used) * perSecond)
    this.transportUsed.set(key, used + rate / perSecond)
    const over = flow.rate > rate + EPSILON
    const made = this.passed(pos, flow, rate, over ? rate : (1 - used) * perSecond, perSecond, name === ARM_NAME ? `${key}|${flow.item}` : key)
    if (over || always) {
      const rec = this.record(pos)
      rec.machine = TRANSPORT
      rec.machineName = name
      rec.capacityPerMinute = Math.min(rec.capacityPerMinute ?? Infinity, perSecond * 60)
      rec.capacitySource = 'builtin'
    }
    return over ? { ...flow, rate, ...made } : flow
  }

  /**
   * flow が pos を通り、out だけ先へ進む（TP-JAM-BYPRODUCT）。room は pos がこの流れを受け取れる数、capacity は pos が受け取れる数の全部。
   * 減らす前の数（flow.rate / scale）で来たときに残る数を記録し、先へ進む流れの印を返す。taker は、機械から取り出すものの名前
   */
  private passed(pos: Vec3, flow: Flow, out: number, room: number, capacity: number, taker = posKey(pos)): { made?: MadeBy } {
    const m = flow.made
    if (!m) return {}
    const want = flow.rate / m.scale
    const got = Math.min(want, room)
    const { passes, takers } = this.made.get(m.group)!.items.get(m.name)!
    if (m.inside) takers.add(taker)
    const pass = passes.get(posKey(pos)) ?? { want: 0, left: 0, capacity: capacity * m.per }
    pass.want += want * m.per
    pass.left += (want - got) * m.per
    passes.set(posKey(pos), pass)
    return { made: { ...m, scale: got > EPSILON ? out / got : 1, inside: false } }
  }

  /**
   * pos で flow から outs ができた（processed は処理した flow の数、went は材料の印）。2種類以上できたなら、一緒にできた物が
   * 残って減る分だけ減らし、印を付ける（TP-JAM-BYPRODUCT）。1種類なら、材料の印を引き継ぐ。ordered は、書いてある順に機械の枠に入るか
   */
  private madeAt(pos: Vec3, recipe: string, outs: readonly ItemOutput[], processed: number, went: { made?: MadeBy }, ordered: boolean): Flow[] {
    if (outs.length === 1) return outs.map((o) => ({ ...o, ...(went.made ? { made: { ...went.made, per: (went.made.per * processed) / o.rate } } : {}) }))
    const spills = this.env.bp.get(pos)?.id.toString() === 'create:millstone' && millstoneSpills(this.env.bp)
    if (spills && !ordered) return outs.map((o) => ({ ...o }))
    const key = `${posKey(pos)}|${recipe}`
    const prior = this.priorMade.get(key)
    const shares = prior && madeShares(prior)
    const group: MadeGroup = this.made.get(key) ?? { spills, items: new Map() }
    this.made.set(key, group)
    return outs.flatMap((o, i) => {
      const label = itemLabel(o.item, o.variant)
      const name = `${i}|${label}`
      const scale = shares?.get(name) ?? 1
      const none = scale * o.rate <= EPSILON
      // 出てこない物はたどれないので、前の計算で通った場所を使い続ける
      const rec = group.items.get(name) ?? { rate: 0, passes: none ? prior!.items.get(name)!.passes : new Map<string, MadePass>(), takers: none ? prior!.items.get(name)!.takers : new Set<string>() }
      rec.rate += o.rate
      group.items.set(name, rec)
      if (scale < 1 - EPSILON) {
        const percent = formatRate(scale * 100)
        this.note(
          pos,
          spills
            ? `石臼からは、先の枠の物が先に取り出される。先の枠の物がたまるので、${label} は、できる数の ${percent}% しか出てこない。中にあふれた物は消える`
            : `一緒にできる物の先が追いつかず、たまって機械が遅くなる。${label} のできる数は ${percent}% に減る`,
        )
      }
      return none ? [] : [{ ...o, rate: o.rate * scale, made: { group: key, name, per: 1, scale, inside: true } }]
    })
  }

  /** from からベルトの区間 seg へ、次の物を載せられるまでの tick（TP-BELT-ENTRY） */
  private entryTicks(seg: Vec3, from: Vec3 | null, move: Direction): number {
    const behind = from !== null && posKey(addVec3(from, directionVector(move))) === posKey(seg)
    const belt6 = behind && this.env.bp.get(from)?.id.toString() === 'create:belt' && createVersionOf(this.env.bp) !== '0.5.1'
    const ticks = beltEntryTicks(this.rpm(seg), belt6 ? 'belt6' : behind ? 'behind' : 'side')
    return from && this.isChute(from) ? Math.max(CHUTE_PASS_TICKS, ticks + CHUTE_TO_BELT_TICKS) : ticks
  }

  private isChute(pos: Vec3): boolean {
    const id = this.env.bp.get(pos)?.id.toString()
    return id === 'create:chute' || id === 'create:smart_chute'
  }

  /** ベルトの区間 seg に載る数で抑える。entryTicks は載せる区間で、次の物を載せられるまでの tick（TP-BELT-ENTRY）。山の大きさが分からなければ抑えない。1つも載らなければ null */
  private beltLoad(seg: Vec3, flow: Flow, entryTicks: number | null): Flow | null {
    if (flow.lump === undefined) return flow
    const left = this.transport(seg, flow, 'ベルト', entryTicks === null ? beltSpeed(this.rpm(seg)) * flow.lump : (flow.lump * TICKS_PER_SECOND) / entryTicks, entryTicks !== null)
    return left.rate <= EPSILON ? null : left
  }

  /** ベルトの区間 i から次の区間へ進む物の動きを記録する。端なら何もしない */
  private beltStep(segments: readonly Vec3[], i: number, flow: Flow): void {
    const seg = segments[i]!
    const next = segments[i + 1]
    const speed = beltSpeed(this.rpm(seg))
    if (next && speed > 0) this.addMove(seg, next, flow, { seconds: distance(seg, next) / speed })
  }

  /** entry から move の向きに、つながったベルトの区間（entry を含む） */
  private beltSegments(entry: Vec3, state: BlockState, move: Direction): Vec3[] {
    const segments: Vec3[] = [entry]
    let cur = entry
    let curState = state
    for (let n = 0; n < MAX_PATH_STEPS; n++) {
      const next = this.nextBelt(cur, curState, move)
      if (!next || segments.some((s) => equalsVec3(s, next))) break
      segments.push(next)
      cur = next
      curState = this.env.bp.get(next)!
    }
    return segments
  }

  /** ベルトの区間 pos から move の向きの次の区間。端なら null */
  private nextBelt(pos: Vec3, state: BlockState, move: Direction): Vec3 | null {
    const facing = horizontalFacing(state)
    /* v8 ignore next -- 呼ぶ前に、水平の向きのベルトだけを選んでいる */
    if (!facing) return null
    const isBelt =(p: Vec3): BlockState | null => {
      const s = this.env.bp.get(p)
      return s && s.id.toString() === 'create:belt' && s.properties.facing === facing ? s : null
    }
    if (move === facing) {
      if (state.properties.part === 'end') return null
      const next = nextBeltSegment(pos, state)
      return next && isBelt(next) ? next : null
    }
    if (state.properties.part === 'start') return null
    // 前の区間は、次の区間が pos になるベルト
    const back = addVec3(pos, directionVector(oppositeDirection(facing)))
    for (const dy of [0, -1, 1]) {
      const cand = addVec3(back, [0, dy, 0])
      const s = isBelt(cand)
      const next = s ? nextBeltSegment(cand, s) : null
      if (next && equalsVec3(next, pos)) return cand
    }
    return null
  }

  /**
   * ベルトの区間の1段上の、下を通る物を取り込むベルトのファンネル（TP-BLOCK-BELT-FUNNEL）。`shape=pulling`、
   * または押し出さない形で `facing` が進む向きの逆なら取り込み、`facing` の反対側の入れ物に入れる。
   * 進む向きの逆を向いたファンネルが取り込めなければ、物はその前で止まる（'jam'。TP-JAM-BELT-FUNNEL）
   */
  private beltFunnelTaking(seg: Vec3, move: Direction, item: Flow): Destination | 'jam' | null {
    const f = addVec3(seg, [0, 1, 0])
    const s = this.env.bp.get(f)
    if (!s || !BELT_FUNNELS.has(s.id.toString())) return null
    const facing = horizontalFacing(s)
    /* v8 ignore next -- ゲームはベルトのファンネルを水平の向きでしか残さない */
    if (!facing) return null
    const shape = s.properties.shape
    const blocking = facing === oppositeDirection(move) && shape !== 'pushing'
    if (facing === move || (shape !== 'pulling' && !blocking)) return null
    // 取り込めないとき：前を向いたファンネルは物を止め、横を向いたファンネルは通り過ぎさせる
    const cannot = (reason: string): 'jam' | null => {
      if (!blocking) return null
      this.jam(seg, reason)
      return 'jam'
    }
    if (s.properties.powered === 'true') return cannot('ベルトのファンネルにレッドストーンの信号が入っていて取り込まないので、物はファンネルの前で止まる')
    // フィルターに合わない物（TP-FILTER）
    if (!this.blockFilterPasses(f, filterItemOf(item))) return cannot(`${item.item} はベルトのファンネルのフィルターに合わないので、物はファンネルの前で止まる`)
    // 「ちょうど N 個」は、山が N 個に足りなければ取り込まない（TP-EXACT-AMOUNT）
    const amount = exactFunnelAmount(s.id.path, this.env.bp.blockEntityAt(f))
    if (amount !== null && amount > 1) {
      if (item.lump !== undefined && item.lump < amount) {
        const reason = `フィルターの数が「ちょうど ${amount} 個」で、${item.item} は ${item.lump} 個ずつ来るので、ベルトのファンネルは取り込まない`
        this.note(f, reason)
        return cannot(`${reason}。物はファンネルの前で止まる`)
      }
      this.env.log.add(`フィルターの数が「ちょうど ${amount} 個」のベルトのファンネルへ、${item.item} が ${amount} 個以上のまとまりで来るとした。少ないと取り込まない`, f)
    }
    const to = addVec3(f, directionVector(oppositeDirection(facing)))
    if (!this.insertable(to)) return cannot('ベルトのファンネルの後ろに入れ物がないので、物はファンネルの前で止まる')
    // 区間の真ん中を過ぎたときに取り込み、後ろの入れ物に入れる（移動しない受け渡し）
    return { to, face: null, via: f, from: seg, carry: INSTANT }
  }

  /**
   * ベルトの区間 i の上の真鍮のトンネル。横に並んでつながった真鍮のトンネルの組の出口（各トンネルの先のベルトと、
   * 組の端の横の口）へ、brassTunnelTimer（10 tick）待ってから分ける。生データの ScrollValue が 4（近い方）か
   * 6（そろえる）なら、最初の出口（このトンネルの横、なければ先）へ全部、ほかは出口の数で等しく分ける
   */
  private brassTunnel(segments: readonly Vec3[], i: number, flow: Flow, move: Direction, prev: Vec3 | null): void {
    const seg = segments[i]!
    const tpos = addVec3(seg, [0, 1, 0])
    this.recordArrival(tpos, flow, seg)
    this.hold(seg, prev, flow, BRASS_TUNNEL_TICKS)
    const speed = beltSpeed(this.rpm(seg))
    const carry = (to: Vec3): Carry => ({ seconds: travelSeconds(distance(seg, to), speed), dropVy: 0, moveFrom: seg })
    // ほかの出口：組のほかのトンネルの先のベルトと、組の端の横の口。口（Sides）とフィルターで使えない出口は除く
    const others: { from: Vec3; to: Vec3; face: Direction }[] = []
    for (const side of sideDirections(move)) {
      let cur = seg
      for (let k = 0; k < MAX_TUNNEL_GROUP; k++) {
        const next = addVec3(cur, directionVector(side))
        if (this.isTunnelBelt(next, move)) {
          if (this.tunnelOutputOpen(addVec3(next, [0, 1, 0]), move, flow) && this.tunnelExitOpen(next, move, move)) {
            others.push({ from: next, to: addVec3(next, directionVector(move)), face: oppositeDirection(move) })
          }
          cur = next
          continue
        }
        if (this.tunnelExitOpen(cur, side, move) && this.tunnelOutputOpen(addVec3(cur, [0, 1, 0]), side, flow)) {
          others.push({ from: cur, to: next, face: oppositeDirection(side) })
        }
        break
      }
    }
    const forward = this.tunnelOutputOpen(tpos, move, flow) && this.tunnelExitOpen(seg, move, move)
    if (!forward && others.length === 0) {
      this.stop(seg, '真鍮のトンネルに物を出せる口がないので、物はここで止まる')
      return
    }
    const mode = nbtNumber(this.env.bp.blockEntityAt(tpos), 'ScrollValue') ?? 0
    const single = mode === PREFER_NEAREST || mode === SYNCHRONIZE
    if (mode === SYNCHRONIZE && others.some((o) => !equalsVec3(o.from, seg))) {
      this.env.log.add('「そろえる」の真鍮のトンネルは、つながったトンネルの全部に物がそろうまで待つ。計算では、いつもそろうとした', tpos)
    }
    // 1つの出口へ全部出すときは、このトンネルの横（南・西・北・東の順）、先、つながったトンネルの順に選ぶ
    const own = TUNNEL_SIDE_ORDER.flatMap((d) => others.filter((o) => equalsVec3(o.from, seg) && o.face === oppositeDirection(d)))
    const first = single ? (own[0] ?? (forward ? null : others[0]!)) : null
    const goesForward = forward && first === null
    const exits = first ? [first] : single ? [] : others
    const share: Flow = { ...flow, rate: flow.rate / (exits.length + (goesForward ? 1 : 0)) }
    if (goesForward) {
      this.beltStep(segments, i, share)
      this.walkBelt(segments, i + 1, share, move, seg)
    }
    for (const o of exits) this.handOff(o.from, o.to, share, o.face, null, carry(o.to), 'belt')
  }

  /**
   * 真鍮のトンネルの下の区間 beltPos から dir の向きの隣へ出せるか（TP-BRASS-TUNNEL-EXIT）。その向きの pulling のベルトの
   * ファンネルがあれば出さない。隣がベルトから受け取るなら出す。前（move）の隣が空気なら放り出すので出す
   */
  private tunnelExitOpen(beltPos: Vec3, dir: Direction, move: Direction): boolean {
    const offset = addVec3(beltPos, directionVector(dir))
    const above = this.env.bp.get(addVec3(offset, [0, 1, 0]))
    if (above && BELT_FUNNELS.has(above.id.toString()) && above.properties.shape === 'pulling' && horizontalFacing(above) === dir) {
      return false
    }
    const state = this.env.bp.get(offset)
    if (!state) return dir === move
    const entry = directBeltInput(this.env.bp, offset, dir, this.env.rpmAt)
    if (entry === 'accept') return true
    if (entry === null && dir === move) {
      this.env.log.add(`${state.id.toString()} はベルトから物を受け取らないので、面が固いとして、真鍮のトンネルはこの向きに物を出さないとした`, offset)
    }
    return false
  }

  /**
   * 真鍮のトンネルが物を分けるか（TP-BRASS-TUNNEL）。ベルトの軸と違う向きの口（Flaps）があるか、横のトンネルと
   * つながっているときだけ分ける。生データに Flaps がなければ分ける（#253 より前と同じ）
   */
  private tunnelDistributes(tpos: Vec3): boolean {
    const be = this.env.bp.blockEntityAt(tpos)
    const flaps = tunnelDirections(be, 'Flaps')
    if (flaps === null) return true
    if (nbtBoolean(be, 'ConnectedLeft') || nbtBoolean(be, 'ConnectedRight')) return true
    const axis = this.env.bp.get(tpos)?.properties.axis
    return flaps.some((d) => directionAxis(d) !== axis)
  }

  /** 真鍮のトンネルの side の向きの出口が使えるか。口（Sides）にあり、その面のフィルターに合うこと（TP-BRASS-TUNNEL-FILTER） */
  private tunnelOutputOpen(tpos: Vec3, side: Direction, item: Variantable): boolean {
    const be = this.env.bp.blockEntityAt(tpos)
    const sides = tunnelDirections(be, 'Sides')
    if (sides !== null && !sides.includes(side)) return false
    return this.filterPasses(tunnelSideFilter(be, side), filterItemOf(item), tpos)
  }

  /**
   * 区間 next の上の真鍮のトンネルが、move の向きに進んできた物を入れないか（TP-BRASS-TUNNEL-FILTER）。
   * 入る側（move の反対）のフィルターに合わない物は、手前の区間で止まる
   */
  private tunnelRefuses(next: Vec3, move: Direction, item: Variantable): boolean {
    if (beltSlope(this.env.bp.get(next)) !== 'horizontal') return false
    const tpos = addVec3(next, [0, 1, 0])
    if (this.tunnelAt(tpos) !== 'create:brass_tunnel') return false
    return !this.filterPasses(tunnelSideFilter(this.env.bp.blockEntityAt(tpos), oppositeDirection(move)), filterItemOf(item), tpos)
  }

  /**
   * ベルトの区間 i を出て先へ進む物。区間を TAKE の点にする機械アームが取る分（TP-BLOCK-ARM-BELT）と、
   * 次の区間の真鍮のトンネルに入れない物（TP-BRASS-TUNNEL-FILTER）を除く。先へ進む物がなければ null
   */
  private leaveSegment(segments: readonly Vec3[], i: number, flow: Flow, move: Direction): Flow | null {
    const seg = segments[i]!
    const next = segments[i + 1]
    const blocked = next !== undefined && this.tunnelRefuses(next, move, flow)
    const arms = this.armDestinations(seg, flow, false)
    if (blocked) {
      if (arms.length === 0) {
        this.stop(seg, '次の区間の真鍮のトンネルのフィルターに合わないので、物はここで止まる')
        return null
      }
      this.dispatch(seg, arms, { ...flow, rate: flow.rate / arms.length })
      return null
    }
    if (arms.length === 0) return flow
    this.env.log.add('機械アームがベルトの区間から取る数は、先へ進む物と等しく分けるとした', seg)
    const share: Flow = { ...flow, rate: flow.rate / (arms.length + 1) }
    this.dispatch(seg, arms, share)
    return share
  }

  /** p が、上に真鍮のトンネルがある、move と同じ向きに進む水平のベルトか */
  private isTunnelBelt(p: Vec3, move: Direction): boolean {
    const s = this.env.bp.get(p)
    if (!s || s.id.toString() !== 'create:belt' || beltSlope(s) !== 'horizontal') return false
    const facing = horizontalFacing(s)
    if (!facing || directionAxis(facing) !== directionAxis(move)) return false
    return this.tunnelAt(addVec3(p, [0, 1, 0])) === 'create:brass_tunnel'
  }

  /**
   * tpos のブロックの ID。トンネルで、真下のベルトの上で働けないとき（TP-TUNNEL-CASING）は、ないものとして null。
   * 呼ぶ前に、真下が水平のベルトであることを確かめている
   */
  private tunnelAt(tpos: Vec3): string | null {
    const state = this.env.bp.get(tpos)
    if (!state || tunnelProblem(this.env.bp, tpos, state)) return null
    return state.id.toString()
  }

  /**
   * ベルトの区間 seg の上の安山岩のトンネル。2個以上の山から横の口へ1個ずつ分けるが、物の入口の物は1個ずつ流れるとするので、
   * 横へは分けずに素通りする（横に口があれば仮定に載せる）
   */
  private andesiteTunnel(seg: Vec3, flow: Flow, move: Direction): void {
    const tpos = addVec3(seg, [0, 1, 0])
    this.recordArrival(tpos, flow, seg)
    if (sideDirections(move).some((d) => this.env.bp.get(addVec3(seg, directionVector(d))))) {
      this.stop(tpos, '物は1個ずつ流れるとしたので、安山岩のトンネルは横へ分けずに素通りする', true)
    }
  }

  /**
   * 重さ付きイジェクター。載った物を、`facing`（水平）の向きに HorizontalDistance（0 なら 1）、上に VerticalDistance の
   * マスへ放物線で投げる（生データ。なければ横 1 として仮定に載せる）
   */
  private ejector(pos: Vec3, state: BlockState, flow: Flow, from: Vec3 | null, carry: Carry): void {
    this.arrive(pos, flow, from, carry)
    const facing = state.properties.facing
    if (!facing || !isDirection(facing) || directionAxis(facing) === 'y') {
      this.stop(pos, 'イジェクターの向きが分からないので、物はここで止まる', true)
      return
    }
    if (this.rpm(pos) === 0) {
      this.stop(pos, '止まっているので、物を投げない')
      return
    }
    const be = this.env.bp.blockEntityAt(pos)
    // 信号が入っていれば投げず、デポと同じく取り出す物で先へ。なければ溜まる（TP-EJECTOR-POWERED）
    if (this.signalled(pos, nbtBoolean(be, 'Powered'), 'イジェクター')) {
      this.note(pos, 'レッドストーンの信号が入っているので、物を投げない')
      this.emit(pos, flow, { beltFunnelAbove: true })
      return
    }
    const hRaw = nbtNumber(be, 'HorizontalDistance')
    const v = nbtNumber(be, 'VerticalDistance') ?? 0
    if (hRaw === null) this.env.log.add('イジェクターの投げる距離が分からないので、横に 1 ブロック先へ投げるとした', pos)
    const h = hRaw ?? 1
    const dir = directionVector(facing)
    const target = addVec3(addVec3(pos, [0, v, 0]), [dir[0] * Math.max(1, h), 0, dir[2] * Math.max(1, h)])
    const top = blockCenter(pos)
    const motion = ejectorPath([top[0], top[1] + 0.5, top[2]], dir, h, v, blockCenter(target))
    this.handOff(pos, target, flow, 'up', null, { seconds: motion.seconds, dropVy: 0, motion }, 'launch')
  }

  /**
   * アイテムドレイン（TP-ITEM-DRAIN）。入った面から反対の面へ、1 tick に 1/8 ブロックで通り抜け、反対の面の先へ渡す。
   * 液体を抜ける物なら、真ん中で 20 tick 止まり、抜いた物になる。
   * 上や入れ物として入れた物は、ドレインの中に置かれ、取り出すファンネル・機械アームで先へ
   */
  private drain(pos: Vec3, flow: Flow, from: Vec3 | null, face: Direction | null, carry: Carry): void {
    this.arrive(pos, flow, from, carry)
    const proc = emptyItem(flow.item, this.env.recipes, canFluidOf(flow))
    if (!proc && !this.env.recipes) {
      this.env.log.add(`Modpack のレシピがないので、アイテムドレインで ${flow.item} から液体を抜けるか分からず、物は変わらないとした`, pos)
    }
    let limit: PipedLimit | null = null
    if (proc) {
      // 抜いた液体はタンク（1500 mB）に入る。抜く管がなければ、満杯になって物が止まる（TP-JAM-DRAIN）
      const unit = fluidUnitOf(this.env.bp, this.env.bp.blockEntityAt(pos))
      const first = drainedBeforeFull(proc, unit)
      const outlet = drainOutlet(this.env.bp, pos, this.env.rpmAt, this.env.fluidRanges, this.pipeExtras(), drainedFluid(proc, flow.item, createVersionOf(this.env.bp)))
      this.logPipeNotes(outlet.pipeNotes)
      for (const u of outlet.unknownFilters) this.env.log.add(`${u.text}ので、抜いた液体を通すとした`, u.pos)
      if (!outlet.connected) {
        this.jam(pos, 'アイテムドレインのタンク（1500 mB）から液体を抜く管がないので、タンクが満杯になると、物はドレインの真ん中で止まる' + first)
        return
      }
      // 管の液体はポンプでだけ動く。吸うポンプがなければ、タンクが満杯になって止まる（TP-ITEM-DRAIN-RATE）
      if (!outlet.pumped && !outlet.offEdge) {
        const filtered = outlet.filtered ? '（抜いた液体を通さないスマートな液体の管の先は数えない）' : ''
        this.jam(
          pos,
          `アイテムドレインの管に、ドレインから吸う回っているポンプがない（ポンプがない・止まっている・向きが逆・遠すぎる）${filtered}ので、抜いた液体は運び出されず、タンク（1500 mB）が満杯になると、物はドレインの真ん中で止まる${first}`,
        )
        return
      }
      for (const p of outlet.assumedPumps) this.env.log.add('ポンプの回転数が分からないので、回っているとした', p)
      if (!outlet.pumped) {
        this.env.log.add('アイテムドレインの管が設計図の外へ続くので、抜いた液体は外のポンプで運び出されるとした', pos)
      } else {
        // 吸うポンプの先の行き先がどれも受け取らなければ、運び出されない（TP-ITEM-DRAIN-RATE・TP-PUMP-SHARE）
        if (outlet.supply?.perTick === 0) {
          this.jam(
            pos,
            'アイテムドレインから吸うポンプの先の行き先が、どれも液体を受け取らない（液体を抜くポンプのないタンク・開いた口など）ので、抜いた液体は運び出されず、タンク（1500 mB）が満杯になると、物はドレインの真ん中で止まる' + first,
          )
          return
        }
        this.env.log.add('アイテムドレインで抜いた液体は、つながった管から抜けるとした', pos)
        if (outlet.smartPipes) this.env.log.add('アイテムドレインから液体を抜く管のスマートな液体の管は、抜いた液体を通すとした', pos)
        limit = this.pipedLimit(outlet.supply, drainedAmount(proc, unit), unit, {
          endless: null,
          shared: '抜いた液体の行き先（ほかの Mod のブロック・ホースプーリー・設計図の外・使う量が決まらない機械など）は、受け取り続けるとした',
          full: '行き先が受け取る分だけ運び出す',
        })
      }
    }
    const flows = proc ? this.applyFluidProcess(pos, proc, flow, { pos, from }, limit) : [flow]
    for (const out of flows) {
      if (!face || directionAxis(face) === 'y') {
        this.emit(pos, out, {})
        continue
      }
      const exit = oppositeDirection(face)
      this.handOff(pos, addVec3(pos, directionVector(exit)), out, face, null, { seconds: 1 / DRAIN_SPEED, dropVy: 0 }, 'belt')
    }
  }

  // ---- メカニカルクラフター（docs/create-throughput.md「メカニカルクラフター」） ----

  /**
   * メカニカルクラフターに材料が届く。組のすべてのクラフターの材料がそろってから組み立てるので、ここでは覚えておき、
   * 物の入口からたどり終えてから組ごとに処理する（finishCrafters）
   */
  private crafter(pos: Vec3, flow: Flow, from: Vec3 | null, carry: Carry): void {
    const bp = this.env.bp
    if (crafterCovered(bp, pos)) {
      this.refuse(pos, 'スロットカバーが付いているので、物を受け取らない')
      return
    }
    this.arrive(pos, flow, from, carry)
    const group = crafterGroup(bp, pos)!
    const k = posKey(group.final)
    const known = this.crafterGroups.get(k)
    if (known?.done) {
      this.env.log.add('クラフターの組を組み立てたあとに届いた物は、組み立てに入れていない', pos)
      return
    }
    if (!known) this.crafterGroups.set(k, { final: group.final, done: false })
    const controller = posKey(crafterInputController(bp, pos))
    const list = this.crafterInputs.get(controller) ?? []
    const same = list.findIndex((f) => sameItem(f, flow))
    if (same < 0) list.push(flow)
    else list[same] = { ...list[same]!, rate: list[same]!.rate + flow.rate, source: weakerSource(list[same]!.source, flow.source) }
    this.crafterInputs.set(controller, list)
  }

  /** 材料が届いたクラフターの組を処理する。できた物の先で、また別の組に届けば、それも処理する */
  finishCrafters(): void {
    for (;;) {
      const next = [...this.crafterGroups.values()].find((g) => !g.done)
      if (!next) return
      next.done = true
      this.steps = 0
      this.ancestors.clear()
      this.craft(next.final)
    }
  }

  /**
   * 組み立てを待つ材料を、クラフターから取り出すもの（真下のホッパー・シュートなど）へ出す（TP-CRAFTER-TAKE）。
   * Fabric の 0.5.1 だけ。6.0 のクラフターからは取り出せない
   */
  private takeWaiting(members: readonly Vec3[]): void {
    if (createVersionOf(this.env.bp) !== '0.5.1') return
    const pools = new Map<string, Vec3[]>()
    for (const m of members) {
      const pool = posKey(crafterInputController(this.env.bp, m))
      pools.set(pool, [...(pools.get(pool) ?? []), m])
    }
    for (const [pool, positions] of pools) {
      for (const f of this.crafterInputs.get(pool) ?? []) {
        // 入力をつないだクラフターは中身を分け合うので、どれに付いたものからも出る
        const dests = positions.flatMap((p) => this.takeOuts(p, f, { chuteBelow: true }))
        if (dests.length === 0) continue
        this.note(positions[0]!, `${f.item} は、組み立ての前に取り出される`)
        this.dispatch(positions[0]!, dests, { ...f, rate: f.rate / dests.length })
      }
    }
  }

  /** クラフターの組で作る（TP-CRAFTER・TP-CRAFTER-GRID・TP-CRAFTER-RECIPE） */
  private craft(finalPos: Vec3): void {
    const bp = this.env.bp
    const group = crafterGroup(bp, finalPos)!
    const final = group.final
    const rpm = Math.min(...group.members.map((m) => Math.abs(this.rpm(m))))
    const s = crafterSpeed(rpm)
    if (s === 0) {
      this.stop(final, '止まっているので、組み立てない')
      this.takeWaiting(group.members)
      return
    }
    const slots: CrafterSlot[] = []
    const missing: Vec3[] = []
    const slotPools: string[] = []
    for (const m of group.members) {
      if (crafterCovered(bp, m)) continue
      const pool = posKey(crafterInputController(bp, m))
      const flows = this.crafterInputs.get(pool) ?? []
      if (flows.length === 0) missing.push(m)
      slots.push({ pos: m, coord: gridCoord(m, final, group.facing), items: flows.map((f) => f.item) })
      slotPools.push(pool)
    }
    if (missing.length > 0) {
      // 信号が入った瞬間なら空きのまま組み立てるが、信号は保存されないので入らないとする（TP-CRAFTER-SIGNAL）
      this.env.log.add(
        `材料が届かないクラフター（${missing.map(posText).join('、')}）があるので、組み立てない。レッドストーンの信号を入れると空きのまま組み立てるが、信号は設計図に保存されないので、入らないとした`,
        final,
      )
      this.takeWaiting(group.members)
      return
    }
    const book = this.env.recipes
    const rec = this.record(final)
    if (!book) {
      rec.recipesUnknown = true
      this.env.log.add('Modpack のレシピがないので、メカニカルクラフターでできる物が分からず、物の通り道はクラフターで止まる', final)
      return
    }
    if (book.scriptsChangeRecipes) {
      this.env.log.add('KubeJS のスクリプトがレシピを変えているが、スクリプトのレシピは読めないので、物の通り道に入れていない')
    }
    const match = matchCrafting(slots, book)
    if (!match) {
      this.stop(final, '材料の並びに合うレシピがないので、材料は放り出される')
      return
    }
    const recipe = match.recipe
    if (match.count > 1) {
      this.env.log.add(`メカニカルクラフターの材料の並びに合うレシピが ${match.count} つあるので、${match.pick}`, final)
    }
    this.varies.add(match.varies, 'メカニカルクラフターの材料の並び', final)
    if (match.unordered) {
      this.env.log.add('入力をつないだクラフターに2種類以上の物が届くので、並びは分からず、材料の数と種類だけでレシピを決めた', final)
    }
    if (createVersionOf(bp) === '0.5.1' && match.items.some((item, i) => this.takeOuts(slots[i]!.pos, { item, rate: 0, source: 'assumed' }, { chuteBelow: true }).length > 0)) {
      this.env.log.add('クラフターから取り出すもの（真下のホッパーなど）より先に、材料が全部そろうとした。そろうのが遅いと、材料が組み立ての前に取り出され、作れなくなる', final)
    }
    // 材料ごとに、1回に使う数と届く数から、1秒に作る数を決める
    const use = new Map<string, number>()
    match.items.forEach((item, i) => {
      const k = `${slotPools[i]}|${item}`
      use.set(k, (use.get(k) ?? 0) + 1)
    })
    const cycle = crafterCycleTicks(group.longest, s)
    let rate = TICKS_PER_SECOND / cycle
    const sources: Provenance[] = [match.unordered ? 'assumed' : 'modpack']
    for (const [k, n] of use) {
      const [pool, item] = [k.slice(0, k.indexOf('|')), k.slice(k.indexOf('|') + 1)]
      const f = this.crafterInputs.get(pool)!.find((x) => x.item === item)!
      rate = Math.min(rate, f.rate / n)
      sources.push(f.source)
    }
    for (const pool of new Set(slotPools)) {
      for (const f of this.crafterInputs.get(pool)!) {
        const n = use.get(`${pool}|${f.item}`)
        if (n === undefined || f.rate - rate * n <= EPSILON) continue
        this.note(final, `${f.item} のうち ${formatRate(f.rate - rate * n)} 個/秒は使われず、クラフターの前で詰まる`)
      }
    }
    const source = weakest(sources)
    const outs: ItemOutput[] = []
    for (const r of recipe.results) addOutput(outs, { item: r.item, ...nbtOf(r), rate: rate * r.count * r.chance, source })
    for (const item of match.items) {
      const rest = craftingRemainder(item)
      if (rest) addOutput(outs, { item: rest, rate, source })
    }
    const kept = outs.filter((o) => o.rate > EPSILON)
    const input = [...new Set(match.items)].sort().map((item) => `${item} ×${match.items.filter((x) => x === item).length}`).join('、')
    /* v8 ignore start -- 並びのレシピは作業台かメカニカルクラフターの種類で、材料は1つ以上ある（matchCrafting がそれだけを返す） */
    const type = recipeKind(recipe.type) ?? 'mechanical_crafting'
    const first = match.items[0] ?? null
    /* v8 ignore stop */
    rec.recipes.push({
      type,
      input,
      choice: {
        duration: resolved(cycle, 'builtin', `クラフター ${group.longest} 台の道、速さ ${s}`),
        text: `${recipe.id}（${input}、${cycle} tick）`,
        assumption: null,
        recipe,
        item: first,
      },
      outputs: kept.map((o) => ({ ...o })),
    })
    // 材料が矢印に沿って最後の1台まで渡る動き（TP-MOTION-CRAFTER）
    const pass: Carry = { seconds: crafterPassTicks(s) / TICKS_PER_SECOND }
    slots.forEach((slot, i) => {
      const flow: Flow = { item: match.items[i]!, rate, source }
      // 組のどのクラフターも、矢印をたどると最後の1台に着く（輪の組でも、最後の1台は輪の中）
      for (let p = slot.pos; !equalsVec3(p, final); ) {
        const next = crafterTarget(bp, p)!
        this.addMove(p, next, flow, pass)
        p = next
      }
    })
    const out = crafterOutput(bp, final)
    for (const o of kept) {
      this.hold(final, null, o, crafterCraftTicks(s))
      if (out.ejected) {
        this.note(final, '矢印の先にブロックがないので、できた物は前に放り出される')
        this.handOff(final, out.to, o, 'up', null, { seconds: 0, dropVy: 0 })
      } else {
        this.deliver(out.to, o, final, out.face, INSTANT)
      }
    }
  }

  /**
   * スパウト・ドレインの処理を記録し、できる物を返す。holdAt で 20 tick 止まる（物の流れの表示）。
   * limit は管で送る液体で決まる1分の数（TP-SPOUT-RATE・TP-ITEM-DRAIN-RATE）。処理できる数を超えた分は処理されない
   */
  private applyFluidProcess(
    pos: Vec3,
    proc: FluidProcess,
    flow: Flow,
    holdAt: { readonly pos: Vec3; readonly from: Vec3 | null },
    limit: PipedLimit | null,
    step?: SeqStep,
    most = FLUID_PROCESS_PER_MINUTE,
  ): Flow[] {
    if (proc.assumption) this.env.log.add(proc.assumption, pos)
    this.varies.add(proc.choice.varies, flow.item, pos)
    if (this.env.recipes?.scriptsChangeRecipes) {
      this.env.log.add('KubeJS のスクリプトがレシピを変えているが、スクリプトのレシピは読めないので、物の通り道に入れていない')
    }
    this.hold(holdAt.pos, holdAt.from, flow, FILLING_TICKS)
    const rec = this.record(pos)
    // ドレインは1分に 60 個（20 tick に1個）まで。スパウトは most まで。管で送る液体が足りなければ、その数まで（律速の機械に入る。#305）
    rec.machine = proc.type
    rec.machineName = RECIPE_MACHINE_NAMES[proc.type]
    const limited = limit !== null && limit.perMinute < most
    if (limited) this.reportLimit(pos, limit)
    rec.capacityPerMinute = limited ? limit.perMinute : most
    rec.capacitySource = limited ? weakerSource(proc.choice.duration.source, limit.source) : proc.choice.duration.source
    const capacity = rec.capacityPerMinute / 60
    const room = capacity - rec.processedRate
    const processed = Math.max(0, Math.min(flow.rate, room))
    const went = this.passed(pos, flow, processed, room, capacity)
    rec.processedRate += processed
    if (processed <= EPSILON) return []
    const source = weakerSource(flow.source, rec.capacitySource)
    const outs: ItemOutput[] = []
    const variant = step ? stepVariant(step) : proc.resultVariant !== undefined ? { variant: proc.resultVariant } : {}
    for (const r of proc.recipe.results) addOutput(outs, { item: r.item, ...variant, ...nbtOf(r), rate: processed * r.count * r.chance, source })
    const kept = outs.filter((o) => o.rate > EPSILON)
    const existing = rec.recipes.find((a) => a.choice.recipe?.id === proc.recipe.id && sameInput(a, flow))
    if (existing) {
      for (const o of kept) addOutput(existing.outputs, o)
    } else {
      rec.recipes.push({ type: proc.type, ...inputOf(flow), ...assemblyOf(step), choice: proc.choice, outputs: kept.map((o) => ({ ...o })) })
    }
    return this.madeAt(pos, proc.recipe.id, kept, processed, went, true)
  }

  /**
   * 管で送る液体で決まる、1分に処理できる数（TP-PUMP-FLOW）。supply は 1 tick に届く量（分からなければ null。
   * 回っているとしたことは仮定に載せてある）、need は1回に使う量（分からなければ null）。抑えないときは null。
   * endless は液体の出どころ・行き先の仮定の文
   */
  private pipedLimit(supply: PipedSupply | null, need: number | null, unit: FluidUnit, texts: PipedTexts | string): PipedLimit | null {
    if (need === null || supply === null) return null
    const t: PipedTexts = typeof texts === 'string' ? { ...TO_DESTINATION, endless: texts } : texts
    const r = pipedRate(supply.perTick, need, unit)
    const assumptions = t.endless === null ? [] : [t.endless]
    // 満杯になる行き先の分は、ここへ回る（TP-PUMP-SHARE）。受け取り続けるとした行き先と分けたときだけ仮定
    if (supply.shared) assumptions.push(t.shared)
    const why = [
      supply.reduced ? '管の分かれ目で圧力が分かれた' : null,
      supply.split ? 'ほかの行き先と分けた' : null,
      supply.full ? t.full : null,
    ].filter((x) => x !== null)
    return {
      perMinute: r.perMinute,
      source: supply.shared ? 'assumed' : 'builtin',
      note: `ポンプが送る液体は ${formatRate(r.mbPerSecond)} mB/秒${why.length > 0 ? `（${why.join('・')}量）` : ''}。1回に ${fluidAmountText(need, unit)} 使うので、1分に ${formatRate(r.perMinute)} 回まで`,
      assumptions,
    }
  }

  /**
   * 液体の管をたどる（TP-SPOUT-FLUID。faces は管とつながる面。初期値はスパウトの上と横）。
   * スマートな液体の管のフィルターで液体が決まらないときは、通すとして仮定に載せる（TP-SMART-FLUID-PIPE）
   */
  private pipedFluid(pos: Vec3, faces?: readonly Direction[]): SpoutFluid {
    const sf = spoutFluid(this.env.bp, pos, (p) => this.env.rpmAt(p), faces, this.env.fluidRanges, undefined, this.pipeExtras())
    for (const u of sf.unknownFilters) this.env.log.add(`${u.text}ので、液体を通すとした`, u.pos)
    this.logPipeNotes(sf.pipeNotes)
    return sf
  }

  /** 液体の管の計算に渡すもの（TP-SMART-FLUID-PIPE・TP-PUMP-OPEN-END・TP-PUMP-OPEN-SINK・TP-PUMP-DEMAND） */
  private pipeExtras(): PipeExtras {
    return {
      book: this.env.recipes,
      tags: this.tags,
      ...(this.env.pipesPlaceFluidSources !== undefined ? { placeSources: this.env.pipesPlaceFluidSources } : {}),
      cauldrons: this.rules.cauldrons,
      listFilterNbt: this.rules.listFilterNbt,
      demand: this.demandOf,
    }
  }

  /** 管で送る液体の量で抑えたことを、プローブと仮定に書く（TP-PUMP-FLOW） */
  private reportLimit(pos: Vec3, limit: PipedLimit): void {
    this.note(pos, limit.note)
    for (const a of limit.assumptions) this.env.log.add(a, pos)
  }

  /**
   * ホッパー。8 tick ごとに1個、`facing`（下か横）の先の入れ物へ送る。`enabled=false` なら止まる。
   * 先がなければ、ただの入れ物（取り出すファンネル・機械アーム・下のホッパーで先へ）
   */
  private hopper(pos: Vec3, state: BlockState, flow: Flow, from: Vec3 | null, carry: Carry): void {
    this.arrive(pos, flow, from, carry)
    this.hold(pos, carry.moveFrom ?? from, flow, HOPPER_TICKS)
    if (state.properties.enabled === 'false') {
      this.stop(pos, 'レッドストーンの信号で止まっているので、物はここに溜まる')
      this.sink(pos, flow)
      return
    }
    // アドオンのホッパーは、送れる数と、送れる先が違う（AA-HOPPER）
    const addon = addonView(this.env.bp)?.hopperAt(pos)
    const pulled = from !== null && equalsVec3(from, addVec3(pos, [0, 1, 0])) && carry === INSTANT
    const most = addon ? (pulled ? addon.pull : addon.push) : TICKS_PER_SECOND / HOPPER_TICKS
    if (flow.rate > most + EPSILON) {
      this.note(pos, `ホッパーが送れるのは ${formatRate(most)} 個/秒まで。届く数はこれより多い`)
    }
    const facing = state.properties.facing
    /* v8 ignore next -- ゲームはホッパーを下か横の向きでしか残さない */
    const target = facing && isDirection(facing) && facing !== 'up' ? addVec3(pos, directionVector(facing)) : null
    const next = target && this.env.bp.get(target)
    const refused = next ? (addon?.refuses(next) ?? null) : null
    if (target && next && refused === null) {
      this.deliver(target, flow, pos, null, INSTANT)
      return
    }
    if (refused !== null) this.note(pos, refused)
    this.emit(pos, flow, {})
  }

  /**
   * 2段上のプレス・デプロイヤー（ベルト・デポの上）。間の1段に当たり判定のあるブロックがあれば処理しない。
   * 当たり判定のないブロックとファンネルは、間にあっても処理する（TP-NO-COLLISION）。
   * プレスなら、できる物（Modpack がなくレシピが分からなければ null、レシピのない物なら 'pass'）。デプロイヤー・機械なし・止まっているなら 'pass'（物は変わらない。
   * ゲームでも、止まっている機械はベルトの上の物を処理せず通す）
   */
  private processAbove(base: Vec3, flow: Flow, baseFrom: Vec3 | null): Flow[] | null | 'pass' {
    if (!letsMachineThrough(this.env.bp.get(addVec3(base, [0, 1, 0])))) return 'pass'
    const mpos = addVec3(base, [0, 2, 0])
    const m = this.env.bp.get(mpos)
    const id = m?.id.toString()
    if (id === 'create:spout') return this.spout(mpos, base, flow, baseFrom)
    const addon = addonView(this.env.bp)?.itemMachineAt(mpos)
    if (addon?.place === 'above') return this.addonAbove(mpos, addon, base, flow, baseFrom)
    const isPress = id === 'create:mechanical_press'
    const isDeployer = id === 'create:deployer' && m?.properties.facing === 'down'
    if (!isPress && !isDeployer) return 'pass'
    const rpm = this.rpm(mpos)
    if (rpm === 0) {
      this.note(mpos, '止まっているので、下を通る物を処理しない')
      return 'pass'
    }
    // 物はベルトやデポの上を通るので、機械へ動く物としては記録しない
    this.recordArrival(mpos, flow, base)
    if (isDeployer) return this.deployerAbove(mpos, base, flow, baseFrom, rpm)
    // 組み立て工程の段のレシピを先に使う（TP-SEQ-STEP。プレスは段のレシピの材料を調べない）
    const step = sequencedStep(flow.item, flow.variant, 'pressing', this.env.recipes, defaultLoopsOf(this.env.bp))
    const picked = step ? recipeChoice('pressing', step.recipe, flow.item, step.tie, step.varies) : undefined
    const outs = this.process(mpos, 'pressing', flow, 'mechanical_press', rpm, { pos: base, from: baseFrom }, undefined, picked, step ?? undefined, false, this.gapOver(base))
    if (outs === null && this.record(mpos).noRecipe.includes(flow.item) && this.env.recipes) {
      // ゲームのプレスは、レシピのない物を止めない（BeltPressingCallbacks.onItemReceived の PASS。TP-PATH-NO-RECIPE）
      this.note(mpos, `${flow.item} のレシピがないので、物は変わらずに通る`)
      return 'pass'
    }
    return outs
  }

  /**
   * ベルト・デポの2段上のスパウト（TP-SPOUT）。液体を入れられる物だけを 20 tick 止め、液体を入れた物にする。
   * タンクが空か量が足りず、液体を足す管もなければ、物は止まる（TP-JAM-SPOUT）
   */
  private spout(mpos: Vec3, base: Vec3, flow: Flow, baseFrom: Vec3 | null): Flow[] | null | 'pass' {
    this.recordArrival(mpos, flow, base)
    const book = this.env.recipes
    const item = flow.item
    // 組み立て工程の段のレシピを先に使う（TP-SEQ-STEP。FillingBySpout は段のレシピの材料と液体を調べる）
    const stepFor = (fluid: string | null) =>
      sequencedStep(item, flow.variant, 'filling', book, defaultLoopsOf(this.env.bp), (r, first) => ingredientAccepts(first, item, book) && (fluid === null || fluidAccepts(r, fluid, book)))
    const fillable = stepFor(null) ? true : canBeFilled(item, book)
    if (fillable === false) {
      this.note(mpos, `${item} には液体を入れられないので、物は変わらずに通る`)
      return 'pass'
    }
    const sf = this.pipedFluid(mpos)
    for (const p of sf.assumedPumps) {
      this.env.log.add('ポンプの回転数が分からないので、回っているとした', p)
    }
    const noBook = `Modpack のレシピがないので、スパウトで ${item} に液体を入れられるか分からず、物は変わらないとした`
    // 管の先にあるのに送られない液体と、設計図の外へ続く管（TP-SPOUT-PUMP）
    const blocked = spoutBlockedText(sf)
    const offEdge = sf.offEdge ? '管が設計図の外へ続くので、外から送られるかは分からない。' : ''
    if (sf.from === 'empty' && !sf.offEdge) {
      // 生データのタンクが空で、補給もない（TP-JAM-SPOUT）
      if (fillable === null) {
        this.env.log.add(noBook, mpos)
        return 'pass'
      }
      this.jam(mpos, `スパウトのタンクが空で、回っているポンプが管で液体を送らないので、下の物はスパウトの下で止まる${blocked ? `。${blocked.slice(0, -1)}` : ''}`)
      return null
    }
    if (sf.from === 'empty' || sf.from === 'unknown') {
      this.env.log.add(
        `スパウトの液体が分からない（タンクが空で、回っているポンプが管で送る液体が見つからない）ので、物は変わらずに通るとした。${blocked}${offEdge}`,
        mpos,
      )
      return 'pass'
    }
    if (sf.from === 'pipe') {
      const more = sf.candidates.length > 1 ? `（見つかった液体は ${sf.candidates.join('・')}。名前順で最初のものを使った）` : ''
      this.env.log.add(`スパウトのタンクが空なので、回っているポンプが管で送る ${sf.fluid} が入るとした${more}`, mpos)
    }
    const fluid = sf.fluid!
    const step = stepFor(fluid)
    // 薬の液体の区別（TP-BREWING-FLUID）。タンクの中身か、管で送る液体の出どころのもの
    const variants = sf.from === 'tank' ? (sf.variant === undefined ? [] : [sf.variant]) : (sf.variants[fluid] ?? [])
    if (variants.length > 1) {
      this.env.log.add(`管で送る ${fluid} の中身が ${variants.length} 種類あるので、名前順で最初の ${itemLabel(fluid, variants[0])} が入るとした`, mpos)
    }
    const proc: FluidProcess | null = step
      ? { type: 'filling', choice: recipeChoice('filling', step.recipe, item, null, step.varies), recipe: step.recipe, assumption: step.tie, drained: null }
      : fillItem(item, fluid, book, variants[0], canFluidOf(flow))
    if (!proc) {
      if (!book) {
        this.env.log.add(noBook, mpos)
        this.recordDraw(mpos, [fluid], flow.rate, 1, null)
      } else this.note(mpos, `${itemLabel(item, flow.variant)} には ${fluid} を入れられないので、物は変わらずに通る`)
      return 'pass'
    }
    // 行き先として使う量（TP-PUMP-DEMAND の 3）：届く物のうちスパウトが入れられる数まで × 1回に入れる量
    const most = perMinuteOf(spoutCycleTicks(this.gapOver(base)))
    const drawUnit = fluidUnitOf(this.env.bp, this.env.bp.blockEntityAt(mpos))
    const drawNeed = requiredFluidAmount(proc, drawUnit)
    this.recordDraw(mpos, [fluid], flow.rate, most / 60, drawNeed === null ? null : toMb(drawNeed, drawUnit))
    if (sf.from === 'tank' && sf.candidates.length === 0) {
      // 補給されないので、タンクの中身だけで入れる（TP-SPOUT-REFILL・TP-JAM-SPOUT）
      const need = requiredFluidAmount(proc, fluidUnitOf(this.env.bp, this.env.bp.blockEntityAt(mpos)))
      if (need !== null && sf.amount !== null) {
        if (sf.amount < need && !sf.offEdge) {
          if (canCapacity(item) !== null) {
            this.note(mpos, `タンクの液体（${sf.amount}）が缶に入る量（${need}）より少ないので、缶は空のまま、止まらずに通る`)
            return 'pass'
          }
          this.jam(mpos, `スパウトのタンクの液体の量（${sf.amount}）が、1回に入れる量（${need}）より少なく、回っているポンプが管で補給しないので、下の物はスパウトの下で止まる`)
          return null
        }
        this.note(mpos, `タンクの液体で入れられるのは ${Math.floor(sf.amount / need)} 個。管から補給されないので、そのあとは物がここで止まる`)
      }
      this.env.log.add(
        `スパウトのタンクの ${fluid} を使い続けるとした。回っているポンプで管から補給されないので、ゲームではタンクを使い切ると、物はスパウトの下で止まる。${blocked}${offEdge}`,
        mpos,
      )
    }
    if (!step && canCapacity(item) !== null) {
      this.env.log.add('スパウトは、缶が来るまでに缶1個分の液体をためているとした。ゲームでは、足りないときに来た缶は、空のまま通る', mpos)
    }
    // 管で送られる液体の量で、1分に入れられる数を抑える（TP-SPOUT-RATE）
    const supplied = sf.supply[fluid]
    const piped = supplied === undefined ? null : this.pipedLimit(supplied, drawNeed, drawUnit, 'スパウトへ送る液体の出どころは尽きないとした')
    const limit = piped && this.spoutRefill(piped, toMb(drawNeed!, drawUnit), supplied!)
    return this.applyFluidProcess(mpos, proc, flow, { pos: base, from: baseFrom }, limit, step ?? undefined, most)
  }

  /** 管で送る量で決まる数 piped を、タンクが次の1回分まで溜まるのを待つ時間でも抑える（TP-SPOUT-RATE）。need は1回に入れる量（mB） */
  private spoutRefill(piped: PipedLimit, need: number, supply: PipedSupply): PipedLimit {
    const perMinute = perMinuteOf(spoutRefillTicks(need, supply.pipePerTick ?? supply.perTick))
    if (perMinute >= piped.perMinute) return piped
    return { ...piped, perMinute, note: `スパウトのタンクは、液体を入れるまで次の分を溜められないので、1分に ${formatRate(perMinute)} 回まで` }
  }

  /**
   * ベルト・デポの2段上の、回っているデプロイヤー（TP-BLOCK-BELT-MACHINE・TP-JAM-DEPLOYER・TP-DEPLOYER-RECIPE）。
   * 叩く設定・レッドストーンの信号なら処理しない。手が空か、手の物がフィルターに合わなければ、物は止まる。
   * 下の物と手の物に合うレシピがあれば使い、なければ物は変わらずに通る
   */
  private deployerAbove(mpos: Vec3, base: Vec3, flow: Flow, baseFrom: Vec3 | null, rpm: number): Flow[] | null | 'pass' {
    const be = this.env.bp.blockEntityAt(mpos)
    if (nbtString(be, 'Mode') === 'PUNCH') {
      this.note(mpos, 'デプロイヤーが叩く設定なので、下を通る物を処理しない')
      return 'pass'
    }
    if (this.signalled(mpos, nbtBoolean(be, 'Powered'), 'デプロイヤー')) {
      this.note(mpos, 'レッドストーンの信号で止まっているので、下を通る物を処理しない')
      return 'pass'
    }
    const held = deployerHeldItem(be)
    if (held === '') {
      this.jam(mpos, 'デプロイヤーの手が空なので、下の物はデプロイヤーの下で止まる')
      return null
    }
    // フィルターに合わない手の物は、手から出されるので、手が空になる（TP-DEPLOYER-HELD）
    if (held !== null && !this.filterPasses(nbtCompound(be, 'Filter'), { id: held.id, stack: held.stack }, mpos)) {
      this.jam(mpos, `デプロイヤーの手の物 ${held.id} がフィルターに合わないので、手から出されて手が空になり、下の物はデプロイヤーの下で止まる`)
      return null
    }
    const book = this.env.recipes
    if (held === null || !book) {
      this.record(mpos).capacityPerMinute = machineCapacityPerMinute('deployer', rpm, 0, this.env.bulkPressing)
      this.hold(base, baseFrom, flow, deployerCycleTicks(rpm))
      this.env.log.add(
        held === null
          ? 'デプロイヤーの手の物が分からない（生データに HeldItem がない）ので、物は変わらずに通るとした'
          : `Modpack のレシピがないので、デプロイヤーの手の物 ${held.id} で下の物が変わるか分からず、物は変わらずに通るとした`,
        mpos,
      )
      return 'pass'
    }
    // 組み立て工程の段のレシピ（TP-SEQ-STEP。材料の1つ目が下の物、2つ目が手の物に合うもの）
    const seq = (): DeployerPick | null => {
      const s = sequencedStep(flow.item, flow.variant, 'deploying', book, defaultLoopsOf(this.env.bp), (r, first) => {
        const second = r.ingredients?.[1]
        return ingredientAccepts(first, flow.item, book) && second !== undefined && ingredientAccepts(second, held.id, book)
      })
      return s ? { kind: 'deploying', recipe: s.recipe, tie: s.tie, varies: s.varies, step: s } : null
    }
    const pick = deployerRecipe(flow.item, held.id, book, createVersionOf(this.env.bp), seq, this.rules.skipsManualOnly)
    if (!pick) {
      // 合うレシピがなければ、デプロイヤーは動かず、物はそのまま通る（BeltDeployerCallbacks の PASS）
      this.note(mpos, `下の物 ${flow.item} と手の物 ${held.id} に合うレシピがないので、物は変わらずに通る`)
      return 'pass'
    }
    this.deployerUsesHeld(mpos, held, pick.recipe)
    const choice = recipeChoice(pick.kind, pick.recipe, flow.item, pick.tie, pick.varies)
    return this.process(mpos, pick.kind, flow, 'deployer', rpm, { pos: base, from: baseFrom }, undefined, choice, pick.step, false, this.gapOver(base))
  }

  /** base がベルトなら、2段上の機械へ次の物が着くまでの tick（TP-BELT-MACHINE-GAP）。デポなら 0 */
  private gapOver(base: Vec3): number {
    return this.env.bp.get(base)?.id.toString() === 'create:belt' ? beltGapTicks(this.rpm(base)) : 0
  }

  /** レシピを使うたびに、手の物が減るか（TP-DEPLOYER-HELD）。減るなら、補給されるとして仮定に載せる */
  private deployerUsesHeld(mpos: Vec3, held: HeldItem, recipe: ProcessingRecipe): void {
    if (recipe.keepHeldItem === true || held.unbreakable) return
    this.env.log.add(
      `デプロイヤーの手の ${held.id}（${held.count} 個）は、レシピ ${recipe.id} を1回使うごとに1個減る（道具なら耐久値が減る）。` +
        '手に補給されなければ、使い切ると手が空になり、下の物はデプロイヤーの下で止まる。ここでは減らないとして数えた',
      mpos,
    )
  }

  /**
   * デポ。風の中なら扇風機で処理し（TP-FAN-ON-BELT）、2段上のプレス・デプロイヤーで処理し、
   * 1段上の pulling のベルトのファンネル・取り出すファンネル・機械アームで先へ
   */
  private depot(pos: Vec3, flow: Flow, from: Vec3 | null, carry: Carry): void {
    this.arrive(pos, flow, from, carry)
    // 止まる時間は、記録した動き（機械アームが運んだ物は、アームが取った所から）に付ける
    const moveFrom = carry.moveFrom ?? from
    const kind = fanKindOf(this.fans.handlersAt(pos))
    const flows = kind ? (this.fanProcess(pos, kind, flow, { pos, from: moveFrom }) ?? [flow]) : [flow]
    for (const f of flows) {
      // 1段上の pulling のベルトのファンネルが取り込めるなら、2段上の機械より先に取り込む（TP-DEPOT-FUNNEL-FIRST）
      if (this.depotFunnelTakes(pos, f)) {
        this.emit(pos, f, { beltFunnelAbove: true })
        continue
      }
      // 取り出すファンネル・機械アームは、処理の前の物も取り出す（TP-TAKE-FIRST）
      if (DEPOT_MACHINES.has(this.env.bp.get(addVec3(pos, [0, 2, 0]))?.id.toString() ?? '') && this.takenFirst(pos, f, {})) continue
      const result = this.processAbove(pos, f, moveFrom)
      if (result === null) continue
      for (const out of result === 'pass' ? [f] : result) this.emit(pos, out, { beltFunnelAbove: true })
    }
  }

  /** デポの1段上の pulling のベルトのファンネルが、item を取り込めるか（TP-DEPOT-FUNNEL-FIRST） */
  private depotFunnelTakes(pos: Vec3, item: Variantable): boolean {
    const f = addVec3(pos, [0, 1, 0])
    const s = this.env.bp.get(f)
    if (!s || !BELT_FUNNELS.has(s.id.toString()) || s.properties.shape !== 'pulling' || s.properties.powered === 'true') return false
    const facing = horizontalFacing(s)
    /* v8 ignore next -- ゲームはベルトのファンネルを水平の向きでしか残さない */
    if (!facing) return false
    return this.blockFilterPasses(f, filterItemOf(item)) && this.insertable(addVec3(f, directionVector(oppositeDirection(facing))))
  }

  /** シュート。上から受け取り、真下（斜めなら pos.below().relative(facing の反対)）へ */
  private chute(pos: Vec3, state: BlockState, flow: Flow, from: Vec3 | null, face: Direction | null, carry: Carry): void {
    if (face !== null && face !== 'up') {
      this.refuse(pos, 'シュートは上からしか受け取らないので、物はここで止まる')
      return
    }
    if (!this.smartChuteAccepts(pos, state, flow)) return
    this.arrive(pos, flow, from, carry)
    const fan = [1, -1].some((dy) => this.env.bp.get(addVec3(pos, [0, dy, 0]))?.id.toString() === 'create:encased_fan')
    if (fan) this.env.log.add('シュートに扇風機がつながっているが、物は下へ流れるとした', pos)
    const below = addVec3(pos, [0, -1, 0])
    const facing = state.properties.facing
    const target =
      facing && isDirection(facing) && directionAxis(facing) !== 'y'
        ? addVec3(below, directionVector(oppositeDirection(facing)))
        : below
    const passed = fan ? { ...flow, source: 'assumed' as const } : this.chuteLoad(pos, target, flow, from)
    // 重力で 4 マス/秒。下が空気なら、下向き 0.25 ブロック/tick で放り出す
    this.handOff(pos, target, passed, 'up', null, {
      seconds: distance(pos, target) / CHUTE_GRAVITY_SPEED,
      dropVy: CHUTE_DROP_VY,
    })
  }

  /** シュートが受け取れる間隔で抑える（TP-CHUTE-PASS）。山の大きさが分からなければ抑えない */
  private chuteLoad(pos: Vec3, target: Vec3, flow: Flow, from: Vec3 | null): Flow {
    if (flow.lump === undefined) return flow
    const fromChute = from !== null && this.isChute(from)
    // 上の入れ物から自分で取り出すときは、取り出す 1 tick が加わる
    const pulls = from !== null && posKey(addVec3(from, [0, -1, 0])) === posKey(pos) && !/funnel$|controller$/.test(String(this.env.bp.get(from)?.id))
    const ticks = fromChute || this.isChute(target) ? CHUTE_CHAIN_TICKS : pulls ? CHUTE_PASS_TICKS : CHUTE_HOLD_TICKS
    return this.transport(pos, flow, 'シュート', (flow.lump * TICKS_PER_SECOND) / ticks, false)
  }

  /** 石臼。できた物は下のシュート・取り出すファンネル・機械アームで先へ */
  private millstone(pos: Vec3, flow: Flow, from: Vec3 | null, carry: Carry): void {
    this.arrive(pos, flow, from, carry)
    const rpm = this.rpm(pos)
    if (rpm === 0) {
      this.stop(pos, '止まっているので、物はここで止まる')
      return
    }
    const outs = this.process(pos, 'milling', flow, 'millstone', rpm, { pos, from })
    const first = outs && this.firstResult(pos, flow, outs)
    for (const out of outs ?? []) this.emit(pos, out, { chuteBelow: true, multiSlot: true, ...(first && first !== out ? { behind: first } : {}) })
  }

  /** 石臼 pos が flow を挽いてできた outs のうち、必ず最初の枠に入る物。レシピの1つ目が確率でできる物なら、決まらないので undefined（TP-ARM-FIRST-ITEM） */
  private firstResult(pos: Vec3, flow: Flow, outs: readonly Flow[]): Flow | undefined {
    const first = this.record(pos).recipes.find((r) => sameInput(r, flow))?.choice.recipe?.results[0]
    return outs.find((o) => o.item === first?.item && first.chance >= 1)
  }

  /**
   * 粉砕ホイールの中心。向きは2つのホイールの回る向きから決める（TP-CRUSHING-PAIR・TP-CRUSHING-FACING）。
   * 下向きなら上から受け取り、できた物は真下へ
   */
  private crusher(pos: Vec3, state: BlockState, flow: Flow, from: Vec3 | null, face: Direction | null, carry: Carry): void {
    const setup = crushingSetup(this.env.bp, pos, (p) => this.rpm(p))
    if (setup.valid && setup.pairs > 1) this.env.log.add(`粉砕ホイールの組が ${setup.pairs} つあるので、最初の組で向きを決めた`, pos)
    if (setup.valid && setup.facing !== 'down' && setup.facing !== 'up') {
      this.arrive(pos, flow, from, carry)
      this.stop(pos, '横向きの粉砕ホイール（ベルトの上の粉砕）は扱わないので、物はここで止まるとした', true)
      return
    }
    if (face !== null && face !== 'up') {
      this.refuse(pos, '粉砕ホイールは上からしか受け取らないので、物はここで止まる')
      return
    }
    this.arrive(pos, flow, from, carry)
    if (!setup.valid) {
      this.stop(pos, setup.reason)
      return
    }
    const saved = state.properties.facing
    if (saved !== undefined && saved !== setup.facing) {
      this.note(pos, `保存した向き（${saved}）ではなく、ホイールの回る向きから決めた向き（${setup.facing}）を使った`)
    }
    if (setup.facing === 'up') {
      this.stop(pos, '粉砕ホイールが外向きに回っていて、物を上へはじき返すので、物はここで止まる（内向きに回す）')
      return
    }
    // 粉砕のレシピがなければ、石臼のレシピを使う（TP-CRUSHING-MILLING）
    const type: CreateRecipeKind =
      chooseRecipe('crushing', [flow.item], this.env.recipes).recipe === null &&
      chooseRecipe('milling', [flow.item], this.env.recipes).recipe !== null
        ? 'milling'
        : 'crushing'
    const below = addVec3(pos, [0, -1, 0])
    const outs = this.process(pos, type, flow, 'crushing_wheel', setup.rpm, { pos, from }, undefined, undefined, undefined, false, this.crusherWaits(below, from))
    // できた物は下へ放り出す
    const fall = throwPath(blockCenter(pos), blockCenter(below), 0)
    for (const out of outs ?? []) this.handOff(pos, below, out, 'up', null, { seconds: fall.seconds, dropVy: 0, motion: fall }, 'throw')
  }

  /** 粉砕ホイールが、上の from から次の物を受け取る待ちと、下の below が物を受け取る待ち（TP-CRUSHING-OUTLET） */
  private crusherWaits(below: Vec3, from: Vec3 | null): Omit<CrusherWaits, 'kinds'> {
    const entry = from !== null && this.isChute(from) ? CHUTE_TO_CRUSHER_TICKS : 1
    if (this.isChute(below)) {
      return { entry, outlet: CHUTE_HOLD_TICKS, hold: this.isChute(addVec3(below, [0, -1, 0])) ? CHUTE_CHAIN_TICKS : CHUTE_HOLD_TICKS }
    }
    const rpm = this.env.bp.get(below)?.id.toString() === 'create:belt' ? this.rpm(below) : 0
    const ticks = rpm === 0 ? 0 : beltEntryTicks(rpm)
    return { entry, outlet: ticks, hold: ticks }
  }

  /**
   * ソー（facing=up）。できた物は、回転軸が Z（axis_along_first=false）なら回転数 > 0 で +X、
   * 軸が X なら回転数 > 0 で −Z の隣へ。プロパティの名前は Create のコードの `axis_along_first`
   */
  private saw(pos: Vec3, state: BlockState, flow: Flow, from: Vec3 | null, carry: Carry): void {
    this.arrive(pos, flow, from, carry)
    if (state.properties.facing !== 'up') {
      this.stop(pos, '上向きでないソーは扱わないので、物はここで止まるとした', true)
      return
    }
    const rpm = this.rpm(pos)
    if (rpm === 0) {
      this.stop(pos, '止まっているので、物はここで止まる')
      return
    }
    const outs = this.sawProcess(pos, flow, rpm, from)
    const alongX = state.properties.axis_along_first === 'true'
    const dir: Direction = alongX ? (rpm > 0 ? 'north' : 'south') : rpm > 0 ? 'east' : 'west'
    // できた物は、ソーの上から回転の向きへ、上向き 1/8 ブロック/tick で放り出す
    const side = addVec3(pos, directionVector(dir))
    const top = blockCenter(pos)
    const thrown = throwPath([top[0], top[1] + 0.5, top[2]], blockCenter(side), SAW_THROW_VY)
    for (const out of outs ?? []) {
      this.handOff(pos, side, out, oppositeDirection(dir), null, { seconds: thrown.seconds, dropVy: 0, motion: thrown }, 'throw')
    }
  }

  /**
   * ソーのレシピ（TP-SAW-FILTER）。材料に合う create:cutting と石切台のレシピ（TP-SAW-STONECUTTING。`_manual_only` は除く）のうち、
   * 1つ目のできる物がフィルターに合うものを使い、2つ以上なら順に使うので、届く数を等しく分ける。
   * 合うレシピがなければ、切らずに待ってからそのまま放り出す（TP-SAW-PASS）。Modpack のレシピがなければ、分からないので止める（process）
   */
  private sawProcess(pos: Vec3, flow: Flow, rpm: number, from: Vec3 | null): Flow[] | null {
    const book = this.env.recipes
    const holdAt = { pos, from }
    if (!book) return this.process(pos, 'cutting', flow, 'mechanical_saw', rpm, holdAt)
    const item = flow.item
    const filter = nbtCompound(this.env.bp.blockEntityAt(pos), 'Filter')
    // 組み立て工程の段のレシピを先に使う。段のレシピに書いた1つ目のできる物がフィルターに合うときだけ（TP-SEQ-STEP）
    const step = sequencedStep(item, flow.variant, 'cutting', book, defaultLoopsOf(this.env.bp))
    const written = step?.written
    if (step && (!filter || (written !== undefined && this.filterPasses(filter, resultFilterItem(written), pos)))) {
      return this.process(pos, 'cutting', flow, 'mechanical_saw', rpm, holdAt, undefined, recipeChoice('cutting', step.recipe, item, step.tie, step.varies), step)
    }
    const all = machineRecipes(book, 'cutting', this.settings)
      .filter((r) => recipeAccepts(r, item, book))
      // 等しく分けるので、使う順は結果に関わらない。記録の並びをそろえるために ID の名前順にする
      .sort((a, b) => Number(a.id > b.id) - Number(a.id < b.id))
    const usable = filter
      ? all.filter((r) => {
          const first = r.results[0]
          return first !== undefined && this.filterPasses(filter, resultFilterItem(first), pos)
        })
      : all
    if (usable.length === 0) {
      this.note(
        pos,
        all.length === 0
          ? `${item} を切るレシピがないので、切らずにそのまま放り出す`
          : `${item} から、フィルターに合う物を作るレシピがないので、切らずにそのまま放り出す`,
      )
      // 切らずに待つ間（TP-SAW-PASS）。処理できる数もこの時間で出す
      this.hold(pos, from, flow, sawPassTicks(rpm))
      const rec = this.record(pos)
      rec.machine = 'cutting'
      rec.machineName = RECIPE_MACHINE_NAMES.cutting
      rec.capacityPerMinute = sawPassPerMinute(rpm, this.env.bulkCutting === true)
      rec.capacitySource = 'builtin'
      return [flow]
    }
    if (usable.length > 1) this.note(pos, `${item} に合うレシピが ${usable.length} つあるので、ソーは順に使い、届く数を等しく分ける`)
    const share: Flow = { ...flow, rate: flow.rate / usable.length }
    const outs: Flow[] = []
    for (const r of usable) outs.push(...(this.process(pos, 'cutting', share, 'mechanical_saw', rpm, holdAt, undefined, recipeChoice('cutting', r, item)) ?? []))
    return outs
  }

  /** 自分に入った物を処理するアドオンの機械（AD-CA-ROLLING）。できた物は、出す向きのベルトなどへ。受け取らなければ、中に残って取り出される */
  private addonMachine(pos: Vec3, machine: CreateAddonItemMachine, flow: Flow, from: Vec3 | null, carry: Carry): void {
    this.arrive(pos, flow, from, carry)
    const rpm = this.rpm(pos)
    if (machine.kinetic && rpm === 0) {
      this.stop(pos, '止まっているので、物はここで止まる')
      return
    }
    const outs = this.process(pos, machine, flow, machine.name, rpm, { pos, from })
    const dir = machine.ejectTo?.(rpm)
    for (const out of outs ?? []) {
      const target = dir && addVec3(pos, directionVector(dir))
      if (target && directBeltInput(this.env.bp, target, dir, this.env.rpmAt) === 'accept') {
        this.handOff(pos, target, out, oppositeDirection(dir), null, INSTANT, 'belt')
      } else this.emit(pos, out, { chuteBelow: true, multiSlot: true })
    }
  }

  /** ベルト・デポの2段上のアドオンの機械（AD-CA-CHARGING）。レシピのない物は、変わらずに通る */
  private addonAbove(mpos: Vec3, machine: CreateAddonItemMachine, base: Vec3, flow: Flow, baseFrom: Vec3 | null): Flow[] | null | 'pass' {
    this.recordArrival(mpos, flow, base)
    if (machine.stopped !== undefined) {
      this.note(mpos, machine.stopped)
      return 'pass'
    }
    const book = this.env.recipes
    if (book && addonRecipes(book, machine.recipeType, flow.item).length === 0) {
      this.note(mpos, `${flow.item} を使うレシピがないので、物は変わらずに通る`)
      return 'pass'
    }
    return this.process(mpos, machine, flow, machine.name, this.rpm(mpos), { pos: base, from: baseFrom }, undefined, undefined, undefined, false, this.gapOver(base))
  }

  /** ベイスン。2段上がミキサーなら mixing、プレスなら compacting。真上にアドオンのふたがあれば、そのレシピ（AD-BC-MELTING） */
  private basin(pos: Vec3, state: BlockState, flow: Flow, from: Vec3 | null, carry: Carry): void {
    this.arrive(pos, flow, from, carry)
    const lpos = addVec3(pos, [0, 1, 0])
    const lid = addonView(this.env.bp)?.itemMachineAt(lpos)
    if (lid?.place === 'basin') {
      if (this.takenFirst(pos, flow, { chuteBelow: true, multiSlot: true })) return
      for (const out of this.process(pos, lid, flow, lid.name, this.rpm(lpos), { pos, from }, this.basinGate(pos)) ?? []) this.basinOutput(pos, state, out)
      return
    }
    const mpos = addVec3(pos, [0, 2, 0])
    const mid = this.env.bp.get(mpos)?.id.toString()
    const type: CreateRecipeKind | null =
      mid === 'create:mechanical_mixer' ? 'mixing' : mid === 'create:mechanical_press' ? 'compacting' : null
    if (type === null) {
      // 処理する機械がなければ、ただの入れ物。出口から出すのは、できた物だけ
      this.emit(pos, flow, { chuteBelow: true, multiSlot: true })
      return
    }
    if (this.takenFirst(pos, flow, { chuteBelow: true, multiSlot: true })) return
    const rpm = this.rpm(mpos)
    if (rpm === 0) {
      this.stop(pos, '上の機械が止まっているので、物はここで止まる')
      return
    }
    const machine = type === 'mixing' ? 'mechanical_mixer' : 'mechanical_press'
    const arrived = this.basinArrivals.get(posKey(pos)) ?? new Map<string, number>()
    this.basinArrivals.set(posKey(pos), arrived.set(flow.item, (arrived.get(flow.item) ?? 0) + flow.rate))
    const gate = this.basinGate(pos)
    const book = this.env.recipes
    const supplied = this.suppliedRecipes(pos, type, flow, gate)
    if (supplied?.shares) {
      const names = supplied.shares.filter((s) => !s.used.has(flow.item) && recipeAccepts(s.recipe, flow.item, this.env.recipes))
      for (const s of names) {
        this.note(pos, `${flow.item} はレシピ ${s.recipe.id} の材料に使う。できる数は、いちばん足りない材料の ${[...s.used.keys()].join('・')} で決まる`)
      }
      for (const { recipe, used } of supplied.shares) {
        const part = used.get(flow.item)
        if (part === undefined) continue
        // 同じ物が2つ以上の道から届くなら、届く数の割合で分ける
        const rate = (flow.rate * part) / supplied.arriving.get(flow.item)!
        const choice = chooseRecipe(type, [flow.item], this.env.recipes, (r) => r.id === recipe.id, this.settings)
        // 条件に合うレシピを渡すので、null にはならない
        for (const out of this.process(pos, type, { ...flow, rate }, machine, rpm, { pos, from }, gate, choice, undefined, true)!) this.basinOutput(pos, state, out)
      }
      return
    }
    // 届いた物だけで材料がそろうレシピ（TP-BASIN-SUPPLIED）。なければ醸造、それもなければ、ほかの材料があるものとして選ぶ
    const alone = chooseRecipe(type, [flow.item], book, (r) => gate.reject(r) === null && ingredientsSupplied(r, [flow.item], book), this.settings)
    if (alone.recipe) {
      for (const out of this.process(pos, type, flow, machine, rpm, { pos, from }, gate, alone, undefined, true) ?? []) this.basinOutput(pos, state, out)
      return
    }
    const brew = type === 'mixing' ? this.brewing(pos, flow, gate) : null
    if (brew === 'stopped') return
    if (!brew && supplied) {
      this.stop(pos, supplied.reason)
      return
    }
    for (const out of this.process(pos, type, flow, machine, rpm, { pos, from }, gate, brew ?? undefined) ?? []) this.basinOutput(pos, state, out)
  }

  /**
   * 届く物だけで材料が全部そろうレシピへの、届く物の分け方（TP-BASIN-SUPPLIED）。前の計算で2種類以上の物が届いたベイスンだけで調べる。
   * flow の物を使うレシピがどれもベイスンの条件に合わなければ shares は null で、reason がその理由。そろうレシピがなければ null
   */
  private suppliedRecipes(
    pos: Vec3,
    type: CreateRecipeKind,
    flow: Flow,
    gate: RecipeGate,
  ): { readonly shares: readonly BasinShare[]; readonly arriving: ReadonlyMap<string, number> } | { readonly shares: null; readonly reason: string } | null {
    const arriving = this.priorBasins?.get(posKey(pos))
    if (!arriving || arriving.size < MIXED_ITEMS) return null
    const book = this.env.recipes
    const items = [...arriving.keys()]
    const complete = basinOrder(
      book,
      machineRecipes(book, type, this.settings).filter((r) => ingredientsSupplied(r, items, book)),
      items,
    ).recipes
    const own = complete.filter((r) => recipeAccepts(r, flow.item, book))
    if (own.length === 0) return null
    const usable = complete.filter((r) => gate.reject(r) === null)
    const mine = own.filter((r) => usable.includes(r))
    if (mine.length === 0) return { shares: null, reason: gate.reject(own[0]!)! }
    this.varies.add(basinOrder(book, mine, items).varies, flow.item, pos)
    return { shares: shareBasinItems(usable, arriving, book), arriving }
  }

  /**
   * ミキサーの醸造（TP-BREWING-MIX）。届いた物だけでそろうふつうのレシピがなく、ベイスンの液体と物が醸造の組み合わせに合えば、
   * その組み合わせのレシピ。熱などの条件に合わなければ、物を止めて 'stopped'。醸造しなければ null
   */
  private brewing(pos: Vec3, flow: Flow, gate: RecipeGate): RecipeChoice | 'stopped' | null {
    if (!this.settings.allowBrewingInMixer) return null
    const bp = this.env.bp
    const book = this.env.recipes
    // 届いた物だけではそろわないが、条件には合うふつうのレシピ。醸造できなければ、これを使う
    const normal = chooseRecipe('mixing', [flow.item], book, (r) => gate.reject(r) === null, this.settings).recipe
    const version = createVersionOf(bp)
    const fluids = this.basinFluids(pos)
    // 2つ以上の液体で醸造できれば、ミキサーが探す順（PotionMixingRecipes の並び）で最初のもの
    const mix = brewingMixOf(fluids, flow.item, version)
    if (!mix) {
      if (!normal && fluids.some(isBrewingFluid)) {
        this.env.log.add(
          `ベイスンの液体と ${flow.item} は Minecraft の醸造の組み合わせに合わないので、醸造しないとした（ほかの Mod や KubeJS の startup スクリプトが足した組み合わせは読めない）`,
          pos,
        )
      }
      return null
    }
    const to = itemLabel(mix.to.fluid, mix.to.variant)
    const recipe: ProcessingRecipe = {
      id: `Create の決まり（醸造：${itemLabel(mix.from.fluid, mix.from.variant)} と ${mix.ingredient} → ${to}）`,
      type: 'create:mixing',
      items: [mix.ingredient],
      tags: [],
      duration: 0,
      results: [],
      ingredients: [{ items: [mix.ingredient], tags: [] }],
      fluids: [mix.from.fluid],
      fluidTags: [],
      fluidIngredients: [{ fluids: [mix.from.fluid], fluidTags: [] }],
      fluidAmount: bucketAmount(fluidUnitOf(bp, bp.blockEntityAt(pos))),
      fluidResults: [to],
      heat: 'heated',
    }
    const rejected = gate.reject(recipe)
    if (rejected !== null) {
      if (normal) return null
      this.stop(pos, rejected)
      return 'stopped'
    }
    if (!book) this.env.log.add(`Modpack のレシピがないので、ミキサーのふつうのレシピで ${flow.item} を使うものはないとして、醸造した`, pos)
    const choice = recipeChoice('mixing', recipe, flow.item)
    return { ...choice, duration: resolved(choice.duration.value, 'builtin', '醸造（PotionMixingRecipes）') }
  }

  /** ベイスンに届く液体と、その区別（生データのタンクと、回っているポンプが管で送るもの。名前順。TP-BREWING-FLUID） */
  private basinFluids(pos: Vec3): BrewingFluid[] {
    const bp = this.env.bp
    const piped = this.pipedFluid(pos, DIRECTIONS)
    const list: BrewingFluid[] = [...inputTankFluidVariants(bp.blockEntityAt(pos))]
    for (const f of piped.candidates) {
      const variants = piped.variants[f] ?? []
      if (variants.length === 0) list.push({ fluid: f })
      for (const variant of variants) list.push({ fluid: f, variant })
    }
    const keyOf = (f: BrewingFluid): string => `${f.fluid}|${f.variant ?? ''}`
    return [...new Map(list.map((f) => [keyOf(f), f])).values()].sort((a, b) => (keyOf(a) < keyOf(b) ? -1 : 1))
  }

  /**
   * ベイスンのレシピの条件（TP-BASIN-HEAT・TP-BASIN-FLUID・TP-BASIN-FILTER）。
   * 熱は真下のブロック、液体は生データのタンクとつながった管の先、フィルターは生データの Filter で決める
   */
  private basinGate(pos: Vec3): RecipeGate {
    const bp = this.env.bp
    const below = addVec3(pos, [0, -1, 0])
    const heat = heatBelow(bp.get(below), bp.blockEntityAt(below), this.tags, this.fedAt(posKey(below)))
    const be = bp.blockEntityAt(pos)
    // 届く液体：生データのタンクと、回っているポンプが管で送る液体（スパウトと同じたどり方。全部の面から）
    const piped = this.pipedFluid(pos, DIRECTIONS)
    const fluids = [...new Set([...inputTankFluids(be), ...piped.candidates])].sort()
    const filter = nbtCompound(be, 'Filter')
    const needsFluid = (r: ProcessingRecipe): boolean => fluidIngredientsOf(r).length > 0
    // 液体の材料ごとに、合う液体が届くか（TP-BASIN-FLUID）
    const missing = (r: ProcessingRecipe): FluidIngredient[] =>
      fluidIngredientsOf(r).filter((ing) => !fluids.some((f) => fluidAccepts(ing, f, this.env.recipes)))
    return {
      reject: (r) => {
        if (!heatSatisfies(r.heat, heat.level)) {
          const need = r.heat === 'superheated' ? '強く熱する（seething）' : '熱する（fading 以上）'
          return `レシピ ${r.id} は${need}必要があるが、ベイスンの下は${HEAT_LEVEL_NAMES[heat.level]}なので、処理せず、物はここで止まる`
        }
        // 管が設計図の外へ続くなら、外から届くかもしれないので満たすとみなす（accepted で仮定に載せる）
        const lacking = missing(r)
        if (lacking.length > 0 && !piped.offEdge) {
          const names = lacking.map((ing) => [...ing.fluids, ...ing.fluidTags.map((t) => `#${t}`)].join('・')).join('、')
          const blocked = piped.blocked.some((f) => lacking.some((ing) => fluidAccepts(ing, f, this.env.recipes)))
          const why = blocked ? `（管の先にはあるが、${blockedReasonsText(piped)}）` : ''
          return `レシピ ${r.id} の液体の材料（${names}）がベイスンに届かない${why}ので、処理せず、物はここで止まる`
        }
        const result = r.results[0]
        if (result !== undefined && !testFilter(filter, resultFilterItem(result), this.filterFacts).pass) {
          return `レシピ ${r.id} のできる物 ${result.item} がベイスンのフィルターに合わないので、処理せず、物はここで止まる`
        }
        return null
      },
      accepted: (r) => {
        const result = r.results[0]
        if (result !== undefined) this.filterPasses(filter, resultFilterItem(result), pos)
        // 液体だけができるレシピは、フィルターを液体で照らす。照らせないので合うとする（TP-BASIN-FILTER）
        else if (filter && (r.fluidResults?.length ?? 0) > 0) this.env.log.add(`レシピ ${r.id} のできる液体は、ベイスンのフィルターに合うとした`, pos)
        if (r.heat && heat.fuelAssumed) this.env.log.add('ベイスンの下のブレイズバーナーに、燃料を入れ続けるとした', below)
        if (needsFluid(r)) {
          const used = fluids.filter((f) => fluidAccepts(r, f, this.env.recipes))
          this.env.log.add(
            used.length > 0
              ? `レシピ ${r.id} の液体の材料は、ベイスンに入り続けるとした（届く液体：${used.join('・')}）`
              : `ベイスンの管が設計図の外へ続くので、レシピ ${r.id} の液体の材料は、外から入り続けるとした`,
            pos,
          )
        }
      },
      // 液体の材料が管からだけ届くなら、送る量で1分の回数を抑える（TP-BASIN-FLUID-RATE）
      limit: (r) => {
        const first = fluidIngredientsOf(r)[0]
        if (!first) return null
        if (inputTankFluids(be).some((f) => fluidAccepts(first, f, this.env.recipes))) return null
        // 合う液体が2つ以上届くなら、一番多く届くもの
        const known = piped.candidates
          .filter((f) => fluidAccepts(first, f, this.env.recipes))
          .map((f) => piped.supply[f] ?? null)
          .filter((v): v is PipedSupply => v !== null)
        const best = known.sort((a, b) => b.perTick - a.perTick)[0] ?? null
        return this.pipedLimit(best, r.fluidAmount ?? null, fluidUnitOf(bp, be), 'ベイスンへ送る液体の出どころは尽きないとした')
      },
      // 行き先として使う量（TP-PUMP-DEMAND の 3）：1つ目の液体の材料に合う管の液体は、処理する回数 × 量。2つ目からのものは決まらない
      draw: (r, items, cap, uses) => {
        const [first, ...others] = fluidIngredientsOf(r)
        if (!first) return
        const book = this.env.recipes
        const matching = piped.candidates.filter((f) => fluidAccepts(first, f, book))
        const unit = fluidUnitOf(bp, be)
        this.recordDraw(pos, matching, items, cap, r.fluidAmount === undefined ? null : toMb(r.fluidAmount, unit) / uses)
        const rest = piped.candidates.filter((f) => !matching.includes(f) && others.some((ing) => fluidAccepts(ing, f, book)))
        this.recordDraw(pos, rest, items, cap, null)
      },
    }
  }

  /**
   * ベイスンのできた物が出る先。出口の向き（TP-BASIN-SPOUT）があれば pos.relative(向き).below()、
   * なければ取り出すファンネル・機械アーム・下のシュート
   */
  private basinOutput(pos: Vec3, state: BlockState, flow: Flow): void {
    const spout = basinSpout(this.env.bp, pos, state, this.env.rpmAt)
    const saved = horizontalFacing(state)
    if (saved !== spout) {
      const from = saved ? `保存した出口の向き（${saved}）` : '保存した状態（出口なし）'
      this.note(pos, spout ? `${from}ではなく、周りのブロックから決めた向き（${spout}）へ出す` : `${from}の先は、ベイスンから物を受け取らないので、できた物はベイスンに残る`)
    }
    if (!spout) {
      this.emit(pos, flow, { chuteBelow: true, multiSlot: true })
      return
    }
    const target = addVec3(addVec3(pos, directionVector(spout)), [0, -1, 0])
    // 0.5.1-g までは、受け取るベイスン・ソーの、レシピを選ぶフィルターでも照らす（TP-BASIN-SPOUT-FILTER）
    if (!this.rules.ignoresRecipeFilter && RECIPE_FILTERED.has(String(this.env.bp.get(target)?.id)) && !this.blockFilterPasses(target, filterItemOf(flow))) {
      this.note(pos, `${flow.item} は出口の先のフィルターに合わないので出ない。ベイスンは次の処理をしない`)
      this.sink(pos, flow)
      return
    }
    this.deliver(target, flow, pos, null)
  }

  /** ファンネル。入れるファンネルは口の前から受け取り、facing の反対側の入れ物に入れる */
  private funnel(pos: Vec3, state: BlockState, flow: Flow, from: Vec3 | null, face: Direction | null, carry: Carry): void {
    // 断られて落ちた物がとどまり、風の中なら処理してからもう一度渡す（TP-FAN-DROPPED）
    const refuse = (message: string): void => {
      if (!this.fanDropped(pos, flow, from, face, carry)) this.refuse(pos, message)
    }
    const facing = state.properties.facing
    if (!facing || !isDirection(facing)) {
      refuse('ファンネルの向きが分からないので、物はここで止まる')
      return
    }
    if (state.properties.extracting === 'true') {
      refuse('取り出すファンネルは物を受け取らないので、物はここで止まる')
      return
    }
    if (face !== null && face !== facing) {
      refuse('ファンネルは口の前からしか受け取らないので、物はここで止まる')
      return
    }
    if (state.properties.powered === 'true') {
      refuse('ファンネルにレッドストーンの信号が入っていて動かないので、物はここで止まる')
      return
    }
    if (!this.blockFilterPasses(pos, filterItemOf(flow))) {
      refuse(`${flow.item} はファンネルのフィルターに合わないので、ファンネルは受け取らず、物はここで止まる`)
      return
    }
    this.arrive(pos, flow, from, carry)
    const container = addVec3(pos, directionVector(oppositeDirection(facing)))
    if (!this.env.bp.get(container)) {
      this.stop(pos, 'ファンネルの後ろに入れ物がないので、物はここで止まる')
      return
    }
    this.deliver(container, flow, pos, null)
  }

  /**
   * デプロイヤーの手（TP-BLOCK-DEPLOYER-HAND）。手の物を2つ先のブロックに使う。
   * ブレイズバーナーなら燃料として渡し、ほかのブロックに使った結果と叩く設定（PUNCH）は扱わない
   */
  private deployerHand(pos: Vec3, state: BlockState, flow: Flow, from: Vec3 | null, carry: Carry): void {
    this.arrive(pos, flow, from, carry)
    const target = deployerTarget(pos, state)
    /* v8 ignore next -- ゲームは向きのないデプロイヤーを残さない */
    if (!target) {
      this.stop(pos, 'デプロイヤーの向きが分からないので、物はここで止まる')
      return
    }
    const rpm = this.rpm(pos)
    if (rpm === 0) {
      this.stop(pos, '止まっているので、物はここで止まる')
      return
    }
    const be = this.env.bp.blockEntityAt(pos)
    if (!deployerUses(be)) {
      this.stop(pos, 'デプロイヤーが叩く設定なので、手の物の行き先は扱わず、物はここで止まるとした', true)
      return
    }
    // 信号が入っていれば動かず、物は手に残る（TP-PATH-REDSTONE）
    if (this.signalled(pos, nbtBoolean(be, 'Powered'), 'デプロイヤー')) {
      this.stop(pos, 'レッドストーンの信号が入っているので動かず、物は手に残る')
      return
    }
    // 1回の動作で1個使う
    this.record(pos).capacityPerMinute = machineCapacityPerMinute('deployer', rpm, 0, this.env.bulkPressing)
    if (this.env.bp.get(target)?.id.toString() !== BLAZE_BURNER) {
      this.stop(pos, 'デプロイヤーが手の物を使った結果は扱わないので、物はここで止まるとした', true)
      return
    }
    this.hold(pos, carry.moveFrom ?? from, flow, deployerCycleTicks(rpm))
    this.deliver(target, flow, pos, null)
  }

  /** 押し出すベルトのファンネル（TP-BLOCK-BELT-FUNNEL-PUSH）。後ろの入れ物から取り出し、真下のベルト・デポに置くか */
  private beltFunnelPushing(f: Vec3, s: BlockState): boolean {
    if (s.properties.powered === 'true' || !horizontalFacing(s)) return false
    const below = addVec3(f, [0, -1, 0])
    const b = this.env.bp.get(below)
    const shape = s.properties.shape
    if (b?.id.toString() === 'create:depot') return shape === 'pushing'
    /* v8 ignore next -- ゲームはベルトのファンネルを、ベルトかデポの上にしか残さない（ほかはふつうのファンネルになる） */
    if (b?.id.toString() !== 'create:belt') return false
    if (shape === 'pushing') return true
    if (shape === 'pulling') return false
    // 平行の形は、下のベルトの進む向きが facing と同じなら押し出す
    return this.beltMove(below, b) === horizontalFacing(s)
  }

  /** ベルトの区間の進む向き。止まっていれば null（TP-BLOCK-BELT） */
  private beltMove(pos: Vec3, state: BlockState): Direction | null {
    const facing = horizontalFacing(state)
    const rpm = this.rpm(pos)
    if (!facing || rpm === 0) return null
    const axis = directionAxis(facing)
    const [positive, negative] = axisDirections(axis)
    return rpm < 0 !== (axis === 'x') ? negative : positive
  }

  /** pos と1つの入れ物になる位置（pos を含む）。ラージチェスト（TP-BLOCK-DOUBLE-CHEST）とつながった金庫（TP-BLOCK-VAULT）、中身を共有する入れ物（AD-ET-ITEM）、つながったドロワー（ED-PORTS） */
  private inventoryParts(pos: Vec3, item: string): readonly Vec3[] {
    const route = addonView(this.env.bp)?.itemRouteAt(pos, item)
    if (route) return route.outlets
    const shared = addonView(this.env.bp)?.sharedParts(pos, 'item')
    if (shared) return shared
    const partner = this.chestPartner(pos)
    return partner ? [pos, partner] : this.vaultGroup(pos)
  }

  /** pos と1つの入れ物になる位置と、その口になるブロックの位置（AD-PASSTHROUGH） */
  private openParts(pos: Vec3, item: string): readonly Vec3[] {
    const parts = this.inventoryParts(pos, item)
    const addon = addonView(this.env.bp)
    return addon ? [...parts, ...parts.flatMap((p) => addon.openingsTo(p))] : parts
  }

  /**
   * 隣の入れ物への通り抜け（AD-PASSTHROUGH）。つながる隣のうち、フィルターの決まりに合うものへ渡す。
   * 2 つとも合えば、先の方に入り、いっぱいになったら後の方に入る
   */
  private passOn(pos: Vec3, through: CreateAddonPassThrough, flow: Flow, from: Vec3 | null, carry: Carry): void {
    if (this.signalled(pos, through.powered, through.name)) {
      this.refuse(pos, `${through.name}に信号が入っているので、物を受け取らない`)
      return
    }
    const sides = through.openings.map(({ dir, filter }) => {
      const to = addVec3(pos, directionVector(dir))
      const item = nbtCompound(filter, 'Filter')
      const empty = (nbtString(item, 'id') ?? 'minecraft:air') === 'minecraft:air'
      return { to, dir, empty, pass: empty || this.filterPasses(item, filterItemOf(flow), pos), attached: this.insertable(to) && !addonView(this.env.bp)!.passThroughAt(to) }
    })
    if (!sides.some((s) => s.attached)) {
      this.refuse(pos, `${through.name}の先に入れ物がないので、物を受け取らない`)
      return
    }
    // フィルターのある方が合うなら、フィルターのない方には入らない
    const open = sides.filter((s) => s.attached && s.pass && !(s.empty && sides.some((o) => !o.empty && o.pass)))
    if (open.length === 0) {
      this.refuse(pos, `${flow.item} は${through.name}のフィルターに合わないので、物を受け取らない`)
      return
    }
    if (open.length > 1) this.env.log.add(`${through.name}の両側の入れ物に入るので、先に入る側だけに入るとした。いっぱいになると、もう片方に入る`, pos)
    this.arrive(pos, flow, from, carry)
    this.deliver(open[0]!.to, flow, pos, oppositeDirection(open[0]!.dir), INSTANT)
  }

  /**
   * 同じ組の金庫（TP-BLOCK-VAULT）。ゲームは、組になった金庫を1つの入れ物にする。組は生データか、ゲームの組み方で決める
   * （TP-VAULT-SAVED・TP-VAULT-FORM）。金庫でなければ [pos]
   */
  private vaultGroup(pos: Vec3): readonly Vec3[] {
    if (vaultKind(this.env.bp, pos) === null) return [pos]
    let group = this.vaultGroups.get(posKey(pos))
    if (!group) {
      const layout = vaultLayout(this.env.bp, pos)
      for (const [k, g] of layout.groups) this.vaultGroups.set(k, g)
      if (layout.assumption) this.env.log.add(layout.assumption, pos)
      group = layout.groups.get(posKey(pos))!
    }
    return group
  }

  /** ラージチェストのもう片方の半分（TP-BLOCK-DOUBLE-CHEST）。ラージチェストでなければ null */
  private chestPartner(pos: Vec3): Vec3 | null {
    const s = this.env.bp.get(pos)
    if (!s || !(CHESTS.has(s.id.toString()) || addonView(this.env.bp)?.pairsLikeChest(s))) return null
    const type = s.properties.type
    const facing = horizontalFacing(s)
    if (!facing || (type !== 'left' && type !== 'right')) return null
    // left なら facing を時計回り、right なら反時計回りに回した向きの隣
    const side = type === 'left' ? clockwise(facing) : oppositeDirection(clockwise(facing))
    const p = addVec3(pos, directionVector(side))
    const o = this.env.bp.get(p)
    if (!o || o.id.toString() !== s.id.toString() || horizontalFacing(o) !== facing) return null
    /* v8 ignore next -- ラージチェストの半分の指す先の同じ向きのチェストは、ゲームでは必ずもう片方の半分 */
    return o.properties.type === (type === 'left' ? 'right' : 'left') ? p : null
  }

  /**
   * スマートシュートが item を受け取るか（TP-BLOCK-SMART-CHUTE）。信号が入っている（powered=true）か、
   * フィルターに合わなければ受け取らない。スマートシュートでなければ、シュートかどうかを返す
   */
  private smartChuteAccepts(pos: Vec3, state: BlockState, item: Variantable): boolean {
    const id = state.id.toString()
    if (id !== 'create:smart_chute') return id === 'create:chute'
    const powered = state.properties.powered
    if (this.signalled(pos, powered === undefined ? null : powered === 'true', 'スマートシュート')) return false
    if (!this.blockFilterPasses(pos, filterItemOf(item))) {
      this.refuse(pos, `${item.item} はスマートシュートのフィルターに合わないので、スマートシュートは受け取らない`)
      return false
    }
    return true
  }

  /**
   * 保存したレッドストーンの信号が入っているか（TP-PATH-REDSTONE）。信号は計算しない。
   * 入っているなら、信号の源が設計図の外かもしれないので仮定に載せる。保存した状態がない（null）なら、入っていないとして仮定に載せる
   */
  private signalled(pos: Vec3, saved: boolean | null, name: string): boolean {
    if (saved === null) {
      this.env.log.add(`${name}に信号が入っているか分からない（保存した状態がない）ので、入っていないとした`, pos)
      return false
    }
    if (saved) this.env.log.add(`${name}に信号が入っている（保存した状態）ので止まるとした。信号の源が設計図の外なら、置いた所では変わる`, pos)
    return saved
  }

  /** pos のブロックの生データのフィルター（Filter）が item を通すか（TP-FILTER） */
  private blockFilterPasses(pos: Vec3, item: FilterItem): boolean {
    return this.filterPasses(nbtCompound(this.env.bp.blockEntityAt(pos), 'Filter'), item, pos)
  }

  /** フィルターが item を通すか。読めないフィルターは通すとして仮定に載せる */
  private filterPasses(filter: NbtCompound | null, item: FilterItem, pos: Vec3): boolean {
    const t = testFilter(filter, item, this.filterFacts)
    if (t.unknown !== null) this.env.log.add(`${t.unknown}ので、物を通すとした`, pos)
    return t.pass
  }

  /**
   * ほかのブロック（チェストなど）。入れ物（TP-BLOCK-INVENTORY）なら、取り出すファンネル・機械アーム・
   * 真下のシュート（TP-CHUTE-PULL）で先へ。入れ物でなければ受け取らない
   */
  private inventory(pos: Vec3, state: BlockState, id: string, flow: Flow, from: Vec3 | null, carry: Carry): void {
    const addon = addonView(this.env.bp)
    const through = addon?.passThroughAt(pos)
    if (through) return this.passOn(pos, through, flow, from, carry)
    const contact = addon?.contactAt(pos)
    if (contact?.items && contact.unhandled !== undefined && !contact.keepsItems) {
      this.arrive(pos, flow, from, carry)
      this.stop(pos, `${id} に届いた物の行き先は扱わないので、物はここで止まるとした`, true)
      return
    }
    // 中身を共有する入れ物（AD-ET-ITEM）は、アプリで置いて生データがなくても入れ物。アドオンの表の答えがあれば、それで決める（AD-CONTACT）
    if (!addon?.sharedParts(pos, 'item') && !(contact ? contact.items : isInventory(state, this.env.bp.blockEntityAt(pos) !== null))) {
      this.refuse(pos, `${id} は入れ物でないので、物を受け取らない`)
      return
    }
    const route = addon?.itemRouteAt(pos, flow.item)
    if (route?.refused !== undefined) {
      this.refuse(pos, route.refused)
      return
    }
    for (const note of route?.notes ?? []) this.env.log.add(note, pos)
    this.arrive(pos, flow, from, carry)
    if (route?.movesTo) {
      this.deliver(route.movesTo, flow, pos, null, INSTANT)
      return
    }
    this.emit(pos, { ...flow, lump: STACK_SIZE }, { chuteBelow: true })
  }

  /** pos のブロックに、ファンネルが後ろから物を入れられるか（入れ物の口を持つか。TP-BLOCK-INVENTORY） */
  private insertable(pos: Vec3): boolean {
    const state = this.env.bp.get(pos)
    const addon = addonView(this.env.bp)
    if (addon?.sharedParts(pos, 'item') || addon?.itemMachineAt(pos)?.place === 'self') return true
    const contact = addon?.contactAt(pos)
    if (contact) return contact.items
    return state !== null && hasItemStorage(state, this.env.bp.blockEntityAt(pos) !== null)
  }

  /**
   * コンポスター（TP-BLOCK-COMPOSTER）。Fabric API が入れ物にする。上の面から、堆肥にできる物だけを受け取る（TP-COMPOSTER-CHANCE）。
   * 機械アームは上の面から入れる。できた骨粉は下の面から出す（TP-COMPOSTER-OUTPUT）
   */
  private composter(pos: Vec3, flow: Flow, from: Vec3 | null, face: Direction | null, carry: Carry): void {
    const side = face ?? this.insertFace(pos, from)
    if (side !== null && side !== 'up') {
      this.refuse(pos, 'コンポスターは上の面からしか物を受け取らないので、物を受け取らない')
      return
    }
    const chance = compostChance(flow.item, this.env.recipes?.itemChanges)
    if (chance === null) {
      this.refuse(pos, `${flow.item} は堆肥にできないので、コンポスターは受け取らない`)
      if (!flow.item.startsWith('minecraft:')) {
        this.env.log.add(`${flow.item} を堆肥にできるかは分からない（ほかの Mod が足しているかもしれない）ので、受け取らないとした`, pos)
      }
      return
    }
    this.arrive(pos, flow, from, carry)
    this.note(pos, '堆肥にするので、物はここでなくなり、骨粉ができる')
    const version = createVersionOf(this.env.bp)
    // 6.0 の機械アームは Minecraft の入れ物で入れるので、level 0 なら必ず上がる。ほかは Fabric API の入れ物として数える
    const viaArm = from !== null && this.env.bp.get(from)?.id.toString() === 'create:mechanical_arm'
    const rule = version === '6.0' && viaArm ? '6.0' : '0.5.1'
    const perBoneMeal = itemsPerBoneMeal(chance, rule)
    this.env.log.add(
      `${flow.item} は確率 ${chance} で段が上がるので、骨粉 1 個に ${Math.round(perBoneMeal * 100) / 100} 個（期待値）とした。コンポスターに届く物が2種類以上なら、物ごとに別に数えた`,
      pos,
    )
    const out: Flow = { item: BONE_MEAL, rate: boneMealRate(flow.rate, chance, rule), source: weakerSource(flow.source, 'builtin') }
    this.emit(pos, out, { chuteBelow: true, bottomOnly: true })
  }

  /**
   * リスポーンアンカー（TP-BLOCK-RESPAWN-ANCHOR）。入れ物を持たず、機械アームだけがグロウストーンを入れて充填する（物の入口からも入れる）。
   * 充填が 4 なら受け取らない
   */
  private respawnAnchor(pos: Vec3, state: BlockState, flow: Flow, from: Vec3 | null, carry: Carry): void {
    if (from && this.env.bp.get(from)?.id.toString() !== 'create:mechanical_arm') {
      this.refuse(pos, 'リスポーンアンカーは入れ物を持たず、物を入れられるのは機械アームだけなので、物を受け取らない')
      return
    }
    if (flow.item !== GLOWSTONE) {
      this.refuse(pos, `リスポーンアンカーにはグロウストーンしか入らないので、${flow.item} を受け取らない`)
      return
    }
    const charges = Number(state.properties.charges ?? 0)
    if (charges >= RESPAWN_ANCHOR_MAX_CHARGES) {
      this.refuse(pos, `リスポーンアンカーの充填がいっぱい（charges=${charges}）なので、物を受け取らない`)
      return
    }
    this.arrive(pos, flow, from, carry)
    this.note(pos, '充填に使うので、物はここでなくなる')
    this.env.log.add(
      `リスポーンアンカーは、あと ${RESPAWN_ANCHOR_MAX_CHARGES - charges} 個で充填がいっぱいになり、そのあとは受け取らない。計算では受け取り続けるとした`,
      pos,
    )
  }

  /**
   * 入れ物に直接入れるとき（受け取る面が null）の、入る面。隣から入れるならその向き、機械アームなら上、
   * 物の入口（from が null）なら面を問わない（null）
   */
  private insertFace(pos: Vec3, from: Vec3 | null): Direction | null {
    if (!from) return null
    if (this.env.bp.get(from)?.id.toString() === 'create:mechanical_arm') return 'up'
    /* v8 ignore next -- 面なしで入れ物に入れる渡す元（ファンネル・ベルトのファンネル・ホッパー）は、どれも隣にある */
    return DIRECTIONS.find((d) => equalsVec3(addVec3(pos, directionVector(d)), from)) ?? null
  }

  /**
   * ブレイズバーナー（TP-BLOCK-BLAZE-BURNER）。入れ物を持たないので、燃料を入れられるのは機械アームとデプロイヤーだけ
   * （物の入口からも入れる）。物は燃やすので、先へは出さず、溜まりもしない
   */
  private blazeBurner(pos: Vec3, flow: Flow, from: Vec3 | null, carry: Carry): void {
    const src = from ? this.env.bp.get(from)?.id.toString() : null
    if (from && src !== 'create:mechanical_arm' && src !== 'create:deployer') {
      this.refuse(pos, 'ブレイズバーナーは入れ物を持たず、燃料を入れられるのは機械アームとデプロイヤーだけなので、物を受け取らない')
      return
    }
    this.arrive(pos, flow, from, carry)
    this.feed(this.burnerFuels, pos, flow.item)
    this.note(pos, '燃料として燃やすので、物はここでなくなる')
    this.env.log.add(
      `${flow.item} が燃料になるかと燃える時間は調べていないので、届く物は全部燃やすとした（ゲームでは、燃料でない物は受け取らず、燃える時間が 500 tick 以下になるまで次を受け取らない）`,
      pos,
    )
  }

  // ---- 出す ----

  /**
   * 入れ物・機械から先へ出す。取り出すファンネル、TAKE の点がここの機械アーム、
   * chuteBelow なら下のシュート、beltFunnelAbove なら1段上の pulling のベルトのファンネル。
   * 行き先が2つ以上なら数を等しく分け、どれもなければ溜まる
   */
  private emit(pos: Vec3, flow: Flow, opts: EmitOptions): void {
    const dests = this.takeOuts(pos, flow, opts)
    if (dests.length === 0) {
      this.sink(pos, flow)
      return
    }
    this.dispatch(pos, dests, { ...flow, rate: flow.rate / dests.length })
  }

  /**
   * デポとベイスンは、処理の前の物も取り出せる（TP-TAKE-FIRST）。取り出すものが item を通すなら、処理しないまま先へ出して true。
   * 真下のシュート・ファンネル・ホッパーは物が届いた直後に、機械アームは手が空いていれば、上の機械より先に取り出す
   */
  private takenFirst(pos: Vec3, item: Flow, opts: EmitOptions): boolean {
    const dests = this.takeOuts(pos, item, opts)
    if (dests.length === 0) return false
    this.env.log.add(
      `${item.item} は、上の機械が処理する前に取り出されるとした。できた物だけを取り出すには、取り出すファンネルか取り出し先にフィルターを付ける（取り出すより速く物が届くときや、機械アームが動いている間は、残った物が処理される）`,
      pos,
    )
    this.dispatch(pos, dests, { ...item, rate: item.rate / dests.length })
    return true
  }

  /** 入れ物・機械 pos から flow を取り出すものの、行き先 */
  private takeOuts(pos: Vec3, flow: Flow, opts: EmitOptions): Destination[] {
    const dests: Destination[] = []
    const bp = this.env.bp
    if (opts.chuteBelow) {
      // つながった入れ物（ラージチェスト・金庫・中身を共有する送信機）は、どの部分の下のシュートも取り出す
      for (const part of this.openParts(pos, flow.item)) {
        const below = addVec3(part, [0, -1, 0])
        const s = bp.get(below)
        // スマートシュートが受け取らないなら、取り出さずに溜まる（TP-BLOCK-SMART-CHUTE）
        if (s && (s.id.toString() === 'create:chute' || this.smartChuteAccepts(below, s, flow)) && !this.behindOther(below, part, flow.item)) {
          dests.push({ to: below, face: 'up', via: null, from: part, carry: INSTANT, load: { name: 'シュート', amount: addonView(bp)?.chuteAmountAt(below) ?? CHUTE_AMOUNT } })
        }
      }
    }
    if (opts.beltFunnelAbove) {
      const f = addVec3(pos, [0, 1, 0])
      const s = bp.get(f)
      const facing = s ? horizontalFacing(s) : null
      if (
        s &&
        facing &&
        BELT_FUNNELS.has(s.id.toString()) &&
        s.properties.shape === 'pulling' &&
        s.properties.powered !== 'true' &&
        this.blockFilterPasses(f, filterItemOf(flow)) &&
        this.insertable(addVec3(f, directionVector(oppositeDirection(facing))))
      ) {
        dests.push({ to: addVec3(f, directionVector(oppositeDirection(facing))), face: null, via: f, from: f, carry: INSTANT })
      }
    }
    // ラージチェストはもう片方の半分（TP-BLOCK-DOUBLE-CHEST）、金庫はつながった金庫（TP-BLOCK-VAULT）に付いたものからも出す
    for (const p of this.openParts(pos, flow.item)) dests.push(...this.containerOutputs(p, flow, opts.multiSlot === true, opts.bottomOnly === true))
    return opts.behind ? this.withoutBlockedArms(pos, flow, dests, opts.behind) : dests
  }

  /**
   * Fabric の機械アームは、最初の枠の first をどこにも置けないと、後ろの枠の flow も取らない（TP-ARM-FIRST-ITEM）。
   * ほかのもの（下のシュート・ファンネル・別のアーム）が first を取り出すなら、最初の枠は空くので、取るとする
   */
  private withoutBlockedArms(pos: Vec3, flow: Flow, dests: Destination[], first: Flow): Destination[] {
    if (createVersionOf(this.env.bp) !== '0.5.1') return dests
    const byArm = (d: Destination) => d.carry.moveFrom !== undefined
    if (this.takeOuts(pos, first, { chuteBelow: true, multiSlot: true }).some((d) => !byArm(d) || this.armDepositTakes(d.to, first))) return dests
    for (const d of dests) if (byArm(d)) this.note(d.via!, `先にできる ${first.item} をどこにも置けないので、${flow.item} も取らない`)
    return dests.filter((d) => !byArm(d))
  }

  /** アドオンのホッパー hopper が、上の入れ物 pos から吸い込めないか（AA-HOPPER-INVENTORY） */
  private hopperCannotPull(hopper: Vec3, pos: Vec3): boolean {
    const refused = addonView(this.env.bp)?.hopperAt(hopper)?.refuses(this.env.bp.get(pos)!) ?? null
    if (refused !== null) this.note(hopper, refused)
    return refused !== null
  }

  /**
   * 入れ物 pos から取り出すもの：下のホッパー、取り出すファンネル・押し出すベルトのファンネル（フィルターに合う物だけ）、
   * TAKE の点がここの機械アーム。bottomOnly なら下の面から取り出すものだけ（コンポスター。TP-COMPOSTER-OUTPUT）
   */
  private containerOutputs(pos: Vec3, item: Variantable, multiSlot: boolean, bottomOnly = false): Destination[] {
    const dests: Destination[] = []
    const bp = this.env.bp
    // 下のホッパーは、上の入れ物から吸い込む
    const below = addVec3(pos, [0, -1, 0])
    const under = bp.get(below)
    // 信号で止まっているホッパーは吸い込まない（TP-HOPPER）
    if (under?.id.toString() === 'minecraft:hopper' && under.properties.enabled !== 'false' && !this.hopperCannotPull(below, pos)) dests.push({ to: below, face: null, via: null, from: pos, carry: INSTANT })
    // 取り出すファンネル（facing の反対側がここ。powered=false）
    for (const d of bottomOnly ? ALL_OFFSETS.slice(0, 1) : ALL_OFFSETS) {
      const n = addVec3(pos, d)
      const s = bp.get(n)
      // 押し出すベルトのファンネル：取り出して真下のベルト・デポに置く（移動しない受け渡し）
      const beltFacing = s && BELT_FUNNELS.has(s.id.toString()) ? horizontalFacing(s) : null
      if (s && beltFacing && equalsVec3(addVec3(n, directionVector(oppositeDirection(beltFacing))), pos) && this.beltFunnelPushing(n, s)) {
        if (this.blockFilterPasses(n, filterItemOf(item)) && this.exactAmountTaken(n, pos, item) && !this.behindOther(n, pos, item.item)) {
          dests.push({ to: addVec3(n, [0, -1, 0]), face: 'up', via: n, from: n, carry: INSTANT, load: this.funnelLoad(n, s) })
        }
        continue
      }
      if (!s || !FUNNELS.has(s.id.toString()) || s.properties.extracting !== 'true' || s.properties.powered === 'true') continue
      const facing = s.properties.facing
      /* v8 ignore next -- ゲームは向きのないファンネルを残さない */
      if (!facing || !isDirection(facing)) continue
      if (!equalsVec3(addVec3(n, directionVector(oppositeDirection(facing))), pos)) continue
      if (!this.blockFilterPasses(n, filterItemOf(item))) continue
      if (!this.exactAmountTaken(n, pos, item) || this.behindOther(n, pos, item.item)) continue
      if (facing === 'up') {
        // 口の前に置く。前が空気なら放り出す
        dests.push({ to: addVec3(n, directionVector(facing)), face: oppositeDirection(facing), via: n, from: n, carry: { seconds: 0, dropVy: 0 }, load: this.funnelLoad(n, s) })
        continue
      }
      // 下向きと水平の口：物はファンネルの下に落ちる（TP-BLOCK-FUNNEL-EXTRACT）。落ちた物がファンネルとその下に残る間は
      // 次を出さないので、真下が落ちた物を拾わなければ、1個出したところで止まる（TP-RECEIVE-DROP）
      const below = addVec3(n, [0, -1, 0])
      const b = bp.get(below)
      if (b && !this.picksUp(below, b)) {
        this.note(n, `真下の ${b.id.toString()} は落ちた物を拾わないので、取り出すファンネルは1個出したところで止まる`)
        continue
      }
      dests.push({ to: below, face: 'up', via: n, from: n, carry: { seconds: 0, dropVy: 0 }, load: this.funnelLoad(n, s) })
    }
    // 0.5.1 の機械アームはコンポスターの上の面を使うので、骨粉を取り出せない
    if (bottomOnly && createVersionOf(bp) === '0.5.1') {
      if (this.arms.some((a) => a.take.some((t) => equalsVec3(t, pos)))) {
        this.note(pos, '0.5.1 の機械アームはコンポスターの上の面から取るので、骨粉を取り出せない')
      }
      return dests
    }
    dests.push(...this.armDestinations(pos, item, multiSlot))
    return dests
  }

  /** 入れ物 pos の item より先に別の物があり、フィルターのないファンネル・シュート taker では取り出せないか（ED-FIRST） */
  private behindOther(taker: Vec3, pos: Vec3, item: string): boolean {
    const reason = addonView(this.env.bp)?.itemRouteAt(pos, item)?.needsFilter
    const filter = nbtString(nbtCompound(this.env.bp.blockEntityAt(taker), 'Filter'), 'id') ?? 'minecraft:air'
    if (reason === undefined || filter !== 'minecraft:air') return false
    this.note(taker, reason)
    return true
  }

  /** 取り出すファンネル n が一度に運ぶ数と間隔（TP-FUNNEL-RATE） */
  private funnelLoad(n: Vec3, s: BlockState): Load {
    const path = s.id.path.replace('_belt_', '_')
    return { name: 'ファンネル', amount: funnelAmount(path, this.env.bp.blockEntityAt(n)).value, ticks: funnelTicks(this.env.extractionTimer ?? DEFAULT_LOGISTICS.extractionTimer) }
  }

  /**
   * 「ちょうど N 個」の真鍮のファンネル funnel が、デポ pos から item を取り出せるか（TP-EXACT-AMOUNT）。
   * デポは届いたまとまりを1つだけ持ち、次の物を足さない。N 個を持てないなら取り出せない。
   * まとまりの数は計算しないので、持てるなら N 個で届くとして仮定に載せる
   */
  private exactAmountTaken(funnel: Vec3, pos: Vec3, item: Variantable): boolean {
    const bp = this.env.bp
    if (bp.get(pos)?.id.toString() !== 'create:depot') return true
    const amount = exactFunnelAmount(bp.get(funnel)!.id.path, bp.blockEntityAt(funnel))
    if (amount === null || amount === 1) return true
    const max = maxStackSize(item.item)
    if (max !== null && amount > max * DEPOT_SLOTS) {
      this.note(funnel, `フィルターの数が「ちょうど ${amount} 個」で、デポは ${item.item} を ${amount} 個持てないので、取り出さない`)
      return false
    }
    this.env.log.add(`フィルターの数が「ちょうど ${amount} 個」の真鍮のファンネルへ、${item.item} が ${amount} 個以上のまとまりでデポに届くとした。少ないと取り出さない`, funnel)
    return true
  }

  /**
   * 機械アーム：TAKE の点が pos なら、すべての DEPOSIT の点へ（TP-BLOCK-ARM）。
   * multiSlot は pos がいくつもの枠を持つ入れ物か（TP-ARM-FIRST-ITEM）
   */
  private armDestinations(pos: Vec3, item: Variantable, multiSlot: boolean): Destination[] {
    const dests: Destination[] = []
    for (const arm of this.arms) {
      if (!arm.take.some((t) => equalsVec3(t, pos)) || arm.deposit.length === 0) continue
      // Fabric の機械アームは、入れ物の中の最初の種類の物だけを取ろうとする（TP-ARM-FIRST-ITEM）
      if (multiSlot && createVersionOf(this.env.bp) === '0.5.1' && !arm.deposit.some((d) => this.armDepositTakes(d, item))) {
        this.env.log.add(
          `Fabric の機械アームは、入れ物の中の最初の種類の物だけを取ろうとする。${item.item} はどの置く点にも入らないので、入れ物の中で ${item.item} が最初の種類になると、アームはここから何も取らなくなる（Forge は次の枠の物を取る）`,
          pos,
        )
      }
      if (this.signalled(arm.pos, arm.powered, '機械アーム')) {
        this.note(arm.pos, 'レッドストーンの信号が入っているので、物を運ばない')
        continue
      }
      const ticks = armMoveTicks(this.rpm(arm.pos))
      if (ticks === null) {
        this.note(arm.pos, '止まっているので、物を運ばない')
        continue
      }
      // 受け取る点だけを選ぶ。どの点も受け取らないなら、すべての点へ渡そうとして、受け取らない理由を出す（TP-ARM-SELECT）
      const takers = arm.deposit.filter((d) => this.armDepositTakes(d, item))
      const targets = takers.length > 0 ? takers : arm.deposit
      if (arm.select === ARM_FORCED_ROUND_ROBIN && targets.length < arm.deposit.length) {
        this.note(arm.pos, `選び方が「必ず順番」で、${item.item} を受け取らない置く点があるので、その番で ${item.item} を持ったまま動かなくなる`)
        continue
      }
      // 取る点から置く点へ、アームの上を通る弧を描いて、移動1回分で運ぶ
      const over = addVec3(blockCenter(arm.pos), [0, ARM_ARC_HEIGHT, 0])
      // 最初を優先（TP-ARM-SELECT）なら、受け取る点のうち並びの最初へ全部
      for (const dep of arm.select === ARM_PREFER_FIRST ? targets.slice(0, 1) : targets) {
        const motion = arcPath(blockCenter(pos), over, blockCenter(dep), ticks / TICKS_PER_SECOND)
        dests.push({ to: dep, face: null, via: arm.pos, from: arm.pos, carry: { seconds: motion.seconds, motion, moveFrom: pos }, load: { name: ARM_NAME, amount: STACK_SIZE, ticks: armRoundTripTicks(this.rpm(arm.pos))! } })
      }
    }
    return dests
  }

  /**
   * 機械アームの置く点 dep が item を受け取るか（TP-ARM-FIRST-ITEM・TP-ARM-SELECT）。フィルター（ファンネル・ベルトのファンネル・
   * スマートシュート）と、入る物が決まっているリスポーンアンカー・コンポスターだけを見る
   */
  private armDepositTakes(dep: Vec3, item: Variantable): boolean {
    const state = this.env.bp.get(dep)
    /* v8 ignore next -- 置く点は、点の種類に合うブロックのある位置だけ（TP-ARM-POINT） */
    if (!state) return true
    const id = state.id.toString()
    if (id === 'minecraft:respawn_anchor') return item.item === GLOWSTONE && Number(state.properties.charges ?? 0) < RESPAWN_ANCHOR_MAX_CHARGES
    if (id === 'minecraft:composter') return compostChance(item.item, this.env.recipes?.itemChanges) !== null
    if (FUNNELS.has(id) || BELT_FUNNELS.has(id) || id === 'create:smart_chute') {
      return testFilter(nbtCompound(this.env.bp.blockEntityAt(dep), 'Filter'), filterItemOf(item), this.filterFacts).pass
    }
    return true
  }

  /** 出すものが一度に運ぶ数と間隔で、share を抑える（TP-TRANSPORT-LIMIT）。機械アームは、取る所の山が分からなければ抑えない */
  private loaded(d: Destination, share: Flow): Flow | null {
    if (!d.load) return share
    const { name, amount, ticks } = d.load
    // デポなどの山の大きさが分からなくても、一度に運ぶのは amount 個まで
    const lump = Math.min(amount, share.lump ?? amount)
    const flow = { ...share, lump }
    if (ticks === undefined || (d.carry.moveFrom && share.lump === undefined)) return share.lump === undefined && d.carry.moveFrom ? share : flow
    const sent = this.transport(d.via!, flow, name, (lump * TICKS_PER_SECOND) / ticks, true)
    return sent.rate <= EPSILON ? null : sent
  }

  /** pos から出す先それぞれへ、share ずつ渡す */
  private dispatch(pos: Vec3, dests: readonly Destination[], share: Flow): void {
    for (const d of dests) {
      if (d.via) {
        // 機械アームへは物の動きを記録しない（動きは取る点から置く点へ）
        if (d.carry.moveFrom) this.recordArrival(d.via, share, pos)
        else this.arrive(d.via, share, pos)
      }
      const sent = this.loaded(d, share)
      if (sent) this.handOff(d.from, d.to, sent, d.face, null, d.carry)
    }
  }

  /**
   * from から target へ渡す。target が空気なら、その下（3段まで）の最初のブロックに落ちるとして仮定に載せる。
   * via は間のファンネル（届く物として記録する）
   */
  private handOff(
    from: Vec3,
    target: Vec3,
    flow: Flow,
    face: Direction | null,
    via: Vec3 | null,
    carry: Carry = INSTANT,
    input: HandOffInput = 'any',
  ): void {
    const bp = this.env.bp
    if (via) this.arrive(via, flow, from)
    const src = via ?? from
    if (!bp.locate(target)) {
      this.env.log.add('物が設計図の外に出るので、その先はたどらない', src)
      return
    }
    const state = bp.get(target)
    if (state) {
      const entry = input === 'any' ? face : this.directEntry(src, target, state, face, input)
      if (entry !== undefined) this.deliver(target, flow, src, entry, carry)
      return
    }
    for (let dy = 1; dy <= FALL_DEPTH; dy++) {
      const below = addVec3(target, [0, -dy, 0])
      if (!bp.locate(below)) break
      const b = bp.get(below)
      if (b) {
        this.fallThroughWind(src, target, dy)
        this.env.log.add(`出す先（${posText(target)}）が空気なので、物は下の ${posText(below)} に落ちるとした`, src)
        if (!this.picksUp(below, b)) {
          // 落ちた物を拾わないブロックの上には、物が残る（TP-RECEIVE-DROP）
          this.stop(src, `${b.id.toString()}（${posText(below)}）は落ちた物を拾わないので、物はその上に残る`)
          return
        }
        this.deliver(below, { ...flow, source: 'assumed' }, src, 'up', fallCarry(carry.moveFrom ?? src, target, below, carry))
        return
      }
    }
    this.env.log.add(`出す先（${posText(target)}）が空気で、${FALL_DEPTH} 段下までにブロックがないので、その先はたどらない`, src)
  }

  /** target から count 段落ちる間に、横向きの風があれば、物が流されるので問題に出す（TP-FALL-WIND） */
  private fallThroughWind(src: Vec3, target: Vec3, count: number): void {
    for (let dy = 0; dy < count; dy++) {
      const p = addVec3(target, [0, -dy, 0])
      const cell = this.fans.cellsAt(p).find((c) => c.fan[1] === p[1])
      if (!cell) continue
      this.winds.set(posKey(src), {
        pos: [src[0], src[1], src[2]],
        message: `落ちる物が扇風機の風で流されます。${posText(p)} を、扇風機 ${posText(cell.fan)} の風が通っています。風の当たらない所へ移すか、間を空けずにベルトやシュートで受けてください。`,
      })
      return
    }
  }

  /**
   * ベルトの端・トンネル・アイテムドレイン（'belt'）、イジェクター（'launch'）、ソー・粉砕ホイール（'throw'）から、
   * target のブロックに入れるときの受け取る面。DirectBeltInput は中に直接入れるので、受け取る面は問わない（null。
   * アイテムドレインだけは、入った面から通り抜ける）。入らなければ undefined（渡す元 src で止める）
   */
  private directEntry(
    src: Vec3,
    target: Vec3,
    state: BlockState,
    face: Direction | null,
    input: 'belt' | 'launch' | 'throw',
  ): Direction | null | undefined {
    const id = state.id.toString()
    const inside = id === 'create:item_drain' ? face : null
    /* v8 ignore next -- ベルト・イジェクター・ソー・粉砕ホイールから渡すときは、いつも受け取る面を付ける */
    if (face === null) return null
    if (input === 'launch') {
      // イジェクターは DirectBeltInput に面を問わずに入れる。なければ物として落とし、拾うブロックだけが受け取る（TP-RECEIVE-LAUNCH）
      if (directBeltInput(this.env.bp, target, 'down', this.env.rpmAt) !== null) return inside
      if (this.picksUp(target, state)) return face
      this.stop(src, `${id}（${posText(target)}）はイジェクターから受け取らないので、物はその上に落ちて残る`)
      return undefined
    }
    const entry = directBeltInput(this.env.bp, target, oppositeDirection(face), this.env.rpmAt)
    if (entry === 'accept') return inside
    if (entry === null && input === 'throw') {
      // ソー・粉砕ホイールは、DirectBeltInput がなければ物として放り出す。拾うブロックだけが受け取る（TP-RECEIVE-THROW）
      if (this.picksUp(target, state)) return face
      this.stop(src, `${id}（${posText(target)}）は放り出された物を拾わないので、物はその上か手前に落ちる（落ちた物の行き先はたどらない）`, true)
      return undefined
    }
    // ベルトが前に放り出した物を、ホッパーが吸い込む（TP-RECEIVE-BELT。ゲームで確かめた）
    if (id === 'minecraft:hopper') {
      if (this.hopperTakesDrops(target)) return face
      const why = state.properties.enabled === 'false' ? `ホッパー（${posText(target)}）はレッドストーンの信号で止まっている` : `真上のブロックがホッパー（${posText(target)}）をふさいでいる`
      this.stop(src, `${why}ので、ホッパーは放り出された物を拾わない`)
      return undefined
    }
    if (entry === 'refuse') {
      this.stop(src, `${id}（${posText(target)}）はこの向きからは受け取らないので、物はここで止まる`)
      return undefined
    }
    this.stop(src, `${id}（${posText(target)}）はベルトから物を受け取らないので、物はここで止まるか前に放り出される（放り出された物の行き先はたどらない）`, true)
    return undefined
  }

  /** pos のブロックが、上から落ちてきた物を拾うか（TP-RECEIVE-DROP。自分に入った物を処理するアドオンの機械も拾う） */
  private picksUp(pos: Vec3, state: BlockState): boolean {
    if (state.id.toString() === 'minecraft:hopper') return this.hopperTakesDrops(pos)
    return picksUpDropped(state) || addonView(this.env.bp)?.itemMachineAt(pos)?.place === 'self'
  }

  /**
   * ホッパー pos が、上に落ちた物を拾うか（TP-HOPPER-COVERED）。信号で止まっていれば拾わない（TP-HOPPER）。
   * 1.21.1 では、真上が1ブロック全部の形なら拾わない。形の分からないブロックは、ふさがないとして仮定に載せる
   */
  private hopperTakesDrops(pos: Vec3): boolean {
    if (this.env.bp.get(pos)?.properties.enabled === 'false') return false
    if (this.env.bp.dataVersion < COVERED_HOPPER_DATA_VERSION) return true
    const above = this.env.bp.get(addVec3(pos, [0, 1, 0]))
    const full = isFullCube(above)
    if (full === null) this.env.log.add(`真上の ${above!.id.toString()} は、ホッパーをふさがない形とした。1ブロック全部の形なら、ホッパーは落ちた物を拾わない`, pos)
    return full !== true
  }

  // ---- レシピ ----

  /**
   * 機械でレシピを当てて、できる物を返す（数は 個数 × 確率 を掛ける）。レシピがなければ null（そこで止める）。
   * 材料が2つ以上のレシピは、届いた物の1個ごとに1回とし、ほかの材料はあるものとして仮定に載せる
   */
  private process(
    pos: Vec3,
    type: CreateRecipeKind | CreateAddonItemMachine,
    flow: Flow,
    machine: string,
    rpm: number,
    holdAt: { readonly pos: Vec3; readonly from: Vec3 | null },
    gate?: RecipeGate,
    picked?: RecipeChoice,
    step?: SeqStep,
    supplied = false,
    gap: number | Omit<CrusherWaits, 'kinds'> = 0,
  ): Flow[] | null {
    const book = this.env.recipes
    const addon = typeof type === 'string' ? null : type
    const usable = gate ? (r: ProcessingRecipe) => gate.reject(r) === null : () => true
    const choice = picked ?? (typeof type === 'string' ? chooseRecipe(type, [flow.item], book, usable, this.settings) : chooseAddonRecipe(type, flow.item, book, usable))
    const rec = this.record(pos)
    if (book?.scriptsChangeRecipes) {
      this.env.log.add('KubeJS のスクリプトがレシピを変えているが、スクリプトのレシピは読めないので、物の通り道に入れていない')
    }
    const recipe = choice.recipe
    const kind = typeof type === 'string' ? type : type.recipeType
    rec.machine = kind
    rec.machineName = typeof type === 'string' ? RECIPE_MACHINE_NAMES[type] : type.name
    if (!recipe) {
      // 材料に合うレシピはあるのに、どれも条件に合わない（#283）。条件があるのはベイスンだけなので、材料の多い順（TP-BASIN-ORDER）
      const all = typeof type === 'string' ? machineRecipes(book, type, this.settings).filter((r) => recipeAccepts(r, flow.item, book)) : addonRecipes(book, type.recipeType, flow.item)
      const blocked = gate ? all.sort(byIngredientCount)[0] : undefined
      if (gate && blocked) {
        this.stop(pos, gate.reject(blocked)!)
        return null
      }
      if (!rec.noRecipe.includes(flow.item)) rec.noRecipe.push(flow.item)
      if (!book) {
        rec.recipesUnknown = true
        this.env.log.add('Modpack のレシピがないので、機械でできる物が分からず、物の通り道は機械で止まる')
        // 処理できる数は、プローブの「処理時間」と同じく Create の初期値で出す（律速に使う。#168）
        rec.capacityPerMinute = machineCapacityPerMinute(machine, rpm, choice.duration.value, this.env.bulkPressing, this.env.bulkCutting, flow.lump, ...gapArgs(gap, 1))
        rec.capacitySource = choice.duration.source
        /* v8 ignore next -- Modpack がないとき、chooseRecipe は必ず「レシピが分からない」の仮定を返す */
        if (choice.assumption) this.env.log.add(choice.assumption, pos)
      }
      return null
    }
    if (choice.assumption) this.env.log.add(choice.assumption, pos)
    this.varies.add(choice.varies, flow.item, pos)
    for (const n of addon?.notes ?? []) this.env.log.add(n, pos)
    gate?.accepted(recipe)
    // デプロイヤーのレシピの2つ目の材料は手の物で、合うことを確かめてある（TP-DEPLOYER-RECIPE）
    const deployer = machine === 'deployer'
    if (!deployer && !supplied && recipe.items.length + recipe.tags.length > 1) {
      this.env.log.add(`レシピ ${recipe.id} のほかの材料は、あるものとした`, pos)
    }
    // 届いた物が k 個の材料に合うなら、k 個で1回（TP-BASIN-COUNT）。処理できる数（届く物の個数）も k 倍
    const uses = deployer ? 1 : ingredientUses(recipe, flow.item, book)
    if (uses > 1) this.note(pos, `レシピ ${recipe.id} は ${flow.item} を ${uses} 個使うので、届く ${uses} 個ごとに1回処理する`)
    const addonTicks = addon?.cycleTicks(recipe, rpm)
    const plainCycles = addonTicks !== undefined ? perMinuteOf(addonTicks + Number(gap)) : machineCapacityPerMinute(machine, rpm, choice.duration.value, this.env.bulkPressing, this.env.bulkCutting, flow.lump, ...gapArgs(gap, kindsOf(recipe, flow.lump)))
    // 行き先として使う量は、送る量で抑えない数で記録する（TP-PUMP-DEMAND の 3）
    gate?.draw(recipe, flow.rate, (Number(plainCycles) * uses) / 60, uses)
    // ベイスンは、管で送る液体の量でも抑える（TP-BASIN-FLUID-RATE）
    const limit = gate?.limit(recipe) ?? null
    // 液体が1回分しか入らないタンクなら、溜まるのを待ってから次を混ぜる（TP-MIXER-REFILL）。溜まる時間を足すので、送る量ではもう抑えない
    const refill = machine === 'mechanical_mixer' && this.drainsTank(recipe) ? (limit === null ? 0 : perMinuteOf(limit.perMinute)) : null
    const machineCycles = refill === null ? plainCycles : perMinuteOf(mixerRefillTicks(rpm, choice.duration.value, refill)!)
    // machineCycles は null にならない（下の v8 ignore と同じ）。Number(null) は 0 なので、そのときは抑えない
    const limited = limit !== null && (refill === null ? limit.perMinute < Number(machineCycles) : refill > MIXER_MOVE_TICKS)
    if (limited) this.reportLimit(pos, limit)
    const cycles = limited && refill === null ? limit.perMinute : machineCycles
    /* v8 ignore next -- 回っている表の機械なので、処理できる数は null にならない */
    rec.capacityPerMinute = cycles === null ? null : cycles * uses
    rec.capacitySource = limited ? weakerSource(choice.duration.source, limit.source) : choice.duration.source
    const source = weakerSource(flow.source, choice.duration.source)
    // 処理できる数を超えた分は処理されない（機械の前で詰まる）。できる物は処理できた数から計算する
    /* v8 ignore next -- 回っている表の機械なので、処理できる数は null にならない */
    const capacityPerSecond = rec.capacityPerMinute === null ? Infinity : rec.capacityPerMinute / 60
    const room = capacityPerSecond - rec.processedRate
    const processed = Math.max(0, Math.min(flow.rate, room))
    const went = this.passed(pos, flow, processed, room, capacityPerSecond)
    rec.processedRate += processed
    if (processed <= EPSILON) return null
    // 物の流れの表示で、処理する1回分だけ止まる
    this.hold(holdAt.pos, holdAt.from, flow, addonTicks ?? machineCycleTicks(machine, rpm, choice.duration.value))
    // 同じ物が2つの結果に出るレシピ（小麦 → 小麦粉 と 小麦粉（25%））は、まとめて1つの流れにする
    const outs: ItemOutput[] = []
    for (const r of recipe.results) addOutput(outs, { item: r.item, ...stepVariant(step), ...nbtOf(r), rate: (processed / uses) * r.count * r.chance, source })
    outs.splice(0, outs.length, ...outs.filter((o) => o.rate > EPSILON))
    const existing = rec.recipes.find((a) => a.choice.recipe?.id === recipe.id && sameInput(a, flow))
    if (existing) {
      for (const o of outs) addOutput(existing.outputs, o)
    } else {
      rec.recipes.push({ type: kind, ...inputOf(flow), ...assemblyOf(step), ...(supplied ? { supplied } : {}), choice, outputs: outs.map((o) => ({ ...o })) })
    }
    if (outs.length === 0) {
      // 液体だけができるレシピは、液体をベイスンの出口のタンクに入れる（TP-BASIN-FLUID-RESULT）
      const fluids = recipe.fluidResults ?? []
      if (fluids.length > 0) {
        this.note(pos, `レシピ ${recipe.id} は液体（${fluids.join('・')}）を作り、ベイスンの出口のタンクに入れる。液体の行き先はたどらない`)
        return []
      }
      this.stop(pos, `レシピ ${recipe.id} にできる物がないので、物はここで止まる`)
      return null
    }
    const lump = this.lumpAfter(machine, flow)
    const flows = this.madeAt(pos, recipe.id, outs, processed, went, recipe.results[0]!.chance >= 1)
    return lump === undefined ? flows : flows.map((o) => ({ ...o, lump: Math.min(STACK_SIZE, lump * lumpOf(recipe, o.item)) }))
  }

  /** レシピの液体が、ベイスンのタンクに1回分しか入らないか（TP-MIXER-REFILL） */
  private drainsTank(recipe: ProcessingRecipe): boolean {
    return (recipe.fluidAmount ?? 0) * 2 > bucketAmount(fluidUnitOf(this.env.bp, null))
  }

  /** machine が一度に処理する、届いた物の数（TP-LUMP）。できた物は中に溜まってから取り出される機械なら 64。分からなければ undefined */
  private lumpAfter(machine: string, flow: Flow): number | undefined {
    if (machine === 'millstone') return STACK_SIZE
    if (machine === 'crushing_wheel') return flow.lump
    if (machine === 'mechanical_saw' && this.env.bulkCutting) return flow.lump
    if (machine === 'mechanical_press' && this.env.bulkPressing) return flow.lump
    return 1
  }

  /** 機械が使うレシピの種類の設定 */
  private get settings(): RecipeSettings {
    return this.env.recipeSettings ?? DEFAULT_RECIPE_SETTINGS
  }

  // ---- 扇風機（docs/create-throughput.md「扇風機」） ----

  /**
   * ベルトの区間 i が風の中なら、続けて風の中にいた時間を足し、処理にかかる時間に届いたら処理する（TP-FAN-ON-BELT）。
   * 処理したら、種類とできる物。処理しなければ null
   */
  private fanOnBelt(segments: readonly Vec3[], i: number, flow: Flow, fan: FanOnBelt): { kind: FanKind; outs: Flow[] } | null {
    const seg = segments[i]!
    const kind = fanKindOf(this.fans.handlersAt(seg))
    if (!kind || kind === fan.done) {
      fan.kind = null
      fan.ticks = 0
      return null
    }
    if (fan.kind !== kind) {
      fan.kind = kind
      fan.ticks = 0
    }
    const speed = beltSpeed(this.rpm(seg))
    /* v8 ignore next -- 動いているベルトに入った物だけが進み、1本のベルトの区間はどれも同じ回転数 */
    if (speed <= 0) return null
    fan.ticks += TICKS_PER_SECOND / speed
    if (fan.ticks + EPSILON < FAN_PROCESSING_TICKS) {
      const next = segments[i + 1]
      if (!next || fanKindOf(this.fans.handlersAt(next)) !== kind) {
        this.note(
          seg,
          `風の中を通る時間が ${formatRate(fan.ticks)} tick で、${fanKindName(kind)}のにかかる ${FAN_PROCESSING_TICKS} tick に届かないので、物は変わらずに通り過ぎる`,
        )
      }
      return null
    }
    const outs = this.fanProcess(seg, kind, flow, null)
    if (outs === null) {
      fan.done = kind
      return null
    }
    return { kind, outs }
  }

  /**
   * 落ちた物が受け取るファンネルに断られてとどまり、物のある所が風の中なら、処理してからできた物をもう一度渡す
   * （TP-FAN-DROPPED）。処理したら true
   */
  private fanDropped(pos: Vec3, flow: Flow, from: Vec3 | null, face: Direction | null, carry: Carry): boolean {
    if (carry.dropVy === undefined || carry.fanDone) return false
    // 上向きのファンネルの面は高さ 10/16 なので、物（高さ 1/4）は1つ上のマスの風に触れない
    const above = this.env.bp.get(pos)?.properties.facing === 'up' ? [] : this.fans.cellsAt(addVec3(pos, [0, 1, 0]))
    const kind = fanKindOf([...this.fans.cellsAt(pos), ...above])
    if (!kind) return false
    this.arrive(pos, flow, from, carry)
    const outs = this.fanProcess(pos, kind, flow, { pos, from })
    if (outs === null) return false
    for (const out of outs) this.deliver(pos, out, pos, face, { seconds: 0, dropVy: 0, fanDone: true })
    return true
  }

  /**
   * アドオンの風で処理する（AA-FAN・AA-FAN-COUNT）。山にまとめて使うレシピは、山の個数で、使えるかとできる数が決まる。
   * 山の個数が分からなければ、レシピに書いてある個数ずつ来るとする
   */
  private addonFan(pos: Vec3, fan: CreateAddonFan, flow: Flow, holdAt: { readonly pos: Vec3; readonly from: Vec3 | null } | null, book: RecipeBook): Flow[] | null {
    const all = addonRecipes(book, fan.recipeType, flow.item)
    const usable = all.filter((r) => batchTimes(r, flow.lump) > 0)
    if (usable.length === 0) {
      const why = all.length > 0 ? `${flow.item} は ${formatRate(flow.lump!)} 個ずつ来るので、${fan.name}レシピの個数に合わず` : `${flow.item} を${fan.name}レシピがないので`
      this.note(pos, `${why}、物は変わらない`)
      return null
    }
    const choice = chooseAddonRecipe(fan, flow.item, book, (r) => usable.includes(r))
    const recipe = choice.recipe!
    if (flow.lump === undefined && recipe.batch) {
      this.env.log.add(`扇風機で${fan.name} ${flow.item} は、${recipe.batch.count} 個ずつの山で来るとした。ゲームでは、山の個数でできる数が変わる`, pos)
    }
    if (choice.assumption) this.env.log.add(choice.assumption, pos)
    if (holdAt) this.hold(holdAt.pos, holdAt.from, flow, FAN_PROCESSING_TICKS)
    this.varies.add(choice.varies, flow.item, pos)
    return this.fanResults(pos, fan.recipeType, recipe, choice, flow, batchTimes(recipe, flow.lump))
  }

  /**
   * 扇風機の風で処理する（TP-FAN-RECIPE）。できる物を返す（焼けてなくなるなら空）。レシピがなく変わらないなら null。
   * holdAt は物の流れの表示で、処理する間（151 tick）止まる所（ベルトの上は止まらないので null）
   */
  private fanProcess(
    pos: Vec3,
    kind: FanKind,
    flow: Flow,
    holdAt: { readonly pos: Vec3; readonly from: Vec3 | null } | null,
  ): Flow[] | null {
    const book = this.env.recipes
    const name = fanKindName(kind)
    if (!book) {
      this.env.log.add(`Modpack のレシピがないので、扇風機で${name}とできる物が分からず、物は変わらないとした`, pos)
      return null
    }
    if (book.scriptsChangeRecipes) {
      this.env.log.add('KubeJS のスクリプトがレシピを変えているが、スクリプトのレシピは読めないので、物の通り道に入れていない')
    }
    if (typeof kind !== 'string') return this.addonFan(pos, kind, flow, holdAt, book)
    const item = flow.item
    let type: CreateRecipeKind = kind === 'blasting' ? 'smelting' : kind
    let choice = this.fanChoice(type, item, book)
    let burn = false
    if (kind === 'blasting') {
      if (!choice.recipe) {
        const b = this.fanChoice('blasting', item, book)
        if (b.recipe) {
          type = 'blasting'
          choice = b
        }
      }
      if (!choice.recipe) {
        burn = true
        this.env.log.add(`${item} を焼くレシピがないので、燃えない物ではないとして、焼けてなくなるとした`, pos)
      } else {
        // 燻すレシピが同じ物を作るなら（食べ物）、焼けてなくなる
        const smoking = this.fanChoice('smoking', item, book).recipe
        if (smoking && smoking.results[0]?.item === choice.recipe.results[0]?.item) burn = true
      }
    }
    const recipe = choice.recipe
    if (!recipe && !burn) {
      this.note(pos, `${item} を${name}レシピがないので、物は変わらない`)
      return null
    }
    if (holdAt) this.hold(holdAt.pos, holdAt.from, flow, FAN_PROCESSING_TICKS)
    if (burn || !recipe) {
      this.note(pos, `${item} は扇風機の風で焼けてなくなる`)
      return []
    }
    if (choice.assumption) this.env.log.add(choice.assumption, pos)
    this.varies.add(choice.varies, item, pos)
    return this.fanResults(pos, type, recipe, choice, flow, 1)
  }

  /** 扇風機のレシピ。焼く・燻すで見つけたレシピが `_manual_only` なら、その種類のレシピはないものとする。0.5.1 は溶鉱炉のレシピだけ調べない（TP-RECIPE-MANUAL-ONLY） */
  private fanChoice(type: CreateRecipeKind, item: string, book: RecipeBook): RecipeChoice {
    const choice = chooseRecipe(type, [item], book)
    const skips = type === 'blasting' ? this.rules.skipsManualBlasting : this.rules.skipsManualOnly
    if (!choice.recipe || !skips || !COOKING.has(type) || !isManualOnly(choice.recipe)) return choice
    return { ...choice, recipe: null }
  }

  /** 扇風機でできた物を記録して返す。times は、材料 1 個あたりのレシピの回数 */
  private fanResults(pos: Vec3, type: string, recipe: ProcessingRecipe, choice: RecipeChoice, flow: Flow, times: number): Flow[] {
    const item = flow.item
    const rec = this.record(pos)
    const source = weakerSource(flow.source, choice.duration.source)
    const outs: ItemOutput[] = []
    for (const r of recipe.results) addOutput(outs, { item: r.item, ...nbtOf(r), rate: flow.rate * times * r.count * r.chance, source })
    const kept = outs.filter((o) => o.rate > EPSILON)
    const existing = rec.recipes.find((a) => a.choice.recipe?.id === recipe.id && a.input === item)
    if (existing) {
      for (const o of kept) addOutput(existing.outputs, o)
    } else {
      rec.recipes.push({ type, input: item, choice, outputs: kept.map((o) => ({ ...o })) })
    }
    return kept
  }

  // ---- 記録 ----

  private record(pos: Vec3): ItemPathRecord {
    const key = posKey(pos)
    let r = this.records.get(key)
    if (!r) {
      r = { pos: [pos[0], pos[1], pos[2]], arrivals: [], recipes: [], sinks: [], noRecipe: [], recipesUnknown: false, notes: [], capacityPerMinute: null, machine: null, machineName: '', capacitySource: null, processedRate: 0 }
      this.records.set(key, r)
    }
    return r
  }

  /** 届いた物を記録し、どこかから来たなら、そこからの物の動きも記録する */
  private arrive(pos: Vec3, flow: Flow, from: Vec3 | null, carry: Carry = INSTANT): void {
    this.recordArrival(pos, flow, from)
    const start = carry.moveFrom ?? from
    if (start && !equalsVec3(start, pos)) this.addMove(start, pos, flow, carry)
  }

  private addMove(from: Vec3, to: Vec3, flow: Flow, carry: Carry): void {
    const key = moveKey(from, to, flow.item)
    const move = this.moves.get(key)
    if (move) {
      this.moves.set(key, { ...move, rate: move.rate + flow.rate })
      return
    }
    const motion = carry.motion
    this.moves.set(key, {
      from: [from[0], from[1], from[2]],
      to: [to[0], to[1], to[2]],
      item: flow.item,
      rate: flow.rate,
      seconds: motion ? motion.seconds : carry.seconds,
      hold: 0,
      ...(motion ? { path: motion.path } : {}),
    })
  }

  /**
   * from から pos に届いた物が、pos で ticks だけ止まる（物の流れの表示）。物の入口から直接入った物（from が null）は、
   * その場で止まる動きにする
   */
  private hold(pos: Vec3, from: Vec3 | null, flow: Flow, ticks: number | null): void {
    /* v8 ignore next -- 止まる時間は、どれも回っている機械か決まった tick なので、正の数 */
    if (ticks === null || ticks <= 0) return
    const seconds = ticks / TICKS_PER_SECOND
    const start = from ?? pos
    const key = moveKey(start, pos, flow.item)
    const move = this.moves.get(key)
    if (move) {
      if (seconds > move.hold) this.moves.set(key, { ...move, hold: seconds })
      return
    }
    /* v8 ignore else -- 別の所から来た物は、止まる前に arrive でその動きを記録している（機械アームが運んだ物も、アームが取った所からの動き） */
    if (equalsVec3(start, pos)) {
      this.moves.set(key, { from: [pos[0], pos[1], pos[2]], to: [pos[0], pos[1], pos[2]], item: flow.item, rate: flow.rate, seconds: 0, hold: seconds })
    }
  }

  private recordArrival(pos: Vec3, flow: Flow, from: Vec3 | null): void {
    const list = this.record(pos).arrivals
    const i = list.findIndex(
      (a) => sameItem(a, flow) && (a.from === null ? from === null : from !== null && equalsVec3(a.from, from)),
    )
    if (i < 0) {
      list.push({ item: flow.item, ...variantOf(flow), rate: flow.rate, from: from ? [from[0], from[1], from[2]] : null, source: flow.source })
      return
    }
    const a = list[i]!
    list[i] = { ...a, rate: a.rate + flow.rate, source: weakerSource(a.source, flow.source) }
  }

  private sink(pos: Vec3, flow: Flow): void {
    addOutput(this.record(pos).sinks, flow)
  }

  private note(pos: Vec3, message: string): void {
    const notes = this.record(pos).notes
    if (!notes.includes(message)) notes.push(message)
  }

  /** そこで止める。assume なら仮定にも載せる */
  private stop(pos: Vec3, message: string, assume = false): void {
    this.note(pos, message)
    if (assume) this.env.log.add(message, pos)
  }

  /** 物がここで止まり続け、後ろも詰まる（TP-JAM）。プローブに理由を書き、問題に出す */
  private jam(pos: Vec3, reason: string): void {
    this.note(pos, reason)
    const key = `${posKey(pos)}|${reason}`
    if (!this.jams.has(key)) {
      this.jams.set(key, { pos: [pos[0], pos[1], pos[2]], message: `物がここで止まり、ベルトが詰まります。${reason}` })
    }
  }

  /** 受け取らない。届く物は記録しない */
  private refuse(pos: Vec3, message: string): void {
    this.env.log.add(message, pos)
  }
}

/** 機械が処理を始める条件（#283）。条件に合わないレシピは使わない */
interface RecipeGate {
  /** レシピが条件に合わない理由（物はそこで止まる）。合えば null */
  reject(recipe: ProcessingRecipe): string | null
  /** 使うレシピが決まったとき（満たすとみなした条件を仮定に載せる） */
  accepted(recipe: ProcessingRecipe): void
  /** 管で送る液体で決まる、1分に処理できる回数の上限（TP-BASIN-FLUID-RATE）。抑えなければ null */
  limit(recipe: ProcessingRecipe): PipedLimit | null
  /** 届く物 items 個/秒（処理できる数 cap 個/秒まで。uses 個で1回）で、管の液体を使う量を記録する（TP-PUMP-DEMAND の 3） */
  draw(recipe: ProcessingRecipe, items: number, cap: number, uses: number): void
}

/** 管で送る液体で決まる、1分に処理できる数（TP-PUMP-FLOW。#305） */
/** 管で送る液体で抑えたときの文（TP-PUMP-FLOW・TP-PUMP-SHARE）。endless は出どころの仮定、shared は受け取り続けるとした行き先の仮定 */
interface PipedTexts {
  readonly endless: string | null
  readonly shared: string
  readonly full: string
}

/** スパウト・ベイスンへ送る液体の文 */
const TO_DESTINATION: Omit<PipedTexts, 'endless'> = {
  shared: '液体の管の行き先が2つ以上あり、使う量が決まらない行き先（ほかの Mod のブロック・ホースプーリーなど）は受け取り続けるとして、送る量を分けた',
  full: '満杯になる行き先の分が回ってきた',
}

interface PipedLimit {
  readonly perMinute: number
  /** 出どころ。行き先が2つ以上で、送る量をほかの行き先と等しく分けたなら仮定（TP-PUMP-FLOW） */
  readonly source: Provenance
  /** この数で抑えたときに、プローブに書く文 */
  readonly note: string
  /** この数で抑えたときに、仮定に載せる文 */
  readonly assumptions: readonly string[]
}

/** レシピの液体の材料（TP-BASIN-FLUID）。並びを読めないレシピは、液体の ID とタグの全部を1つの材料（どれか1つ）とする */
function fluidIngredientsOf(r: ProcessingRecipe): FluidIngredient[] {
  if (r.fluidIngredients && r.fluidIngredients.length > 0) return r.fluidIngredients
  const fluids = r.fluids ?? []
  const fluidTags = r.fluidTags ?? []
  return fluids.length + fluidTags.length > 0 ? [{ fluids, fluidTags }] : []
}

/** 管の先にあるのに、回っているポンプで送られない液体の文（TP-SPOUT-PUMP）。なければ '' */
function spoutBlockedText(sf: SpoutFluid): string {
  if (sf.blocked.length === 0) return ''
  return `管の先の ${sf.blocked.join('・')} は、回っているポンプでスパウトへ送られていない（${blockedReasonsText(sf)}）。`
}

/** デプロイヤーが手の物を使う設定か（生データの Mode。なければ使う） */
function deployerUses(be: NbtCompound | null): boolean {
  return (nbtString(be, 'Mode') ?? 'USE') === 'USE'
}

/** デプロイヤーが手の物を使う、2つ先の位置。向きが分からなければ null */
function deployerTarget(pos: Vec3, state: BlockState): Vec3 | null {
  const facing = state.properties.facing
  /* v8 ignore next -- ゲームは向きのないデプロイヤーを残さない */
  if (!facing || !isDirection(facing)) return null
  const [dx, dy, dz] = directionVector(facing)
  return addVec3(pos, [dx * 2, dy * 2, dz * 2])
}

/** デプロイヤーの手の物 */
interface HeldItem {
  readonly id: string
  readonly count: number
  /** 壊れない（1.18 は `tag.Unbreakable`、1.21 は `components` の `minecraft:unbreakable`）。減らない（TP-DEPLOYER-HELD） */
  readonly unbreakable: boolean
  /** 保存されたアイテムスタック（属性フィルターが NBT を読む。TP-FILTER-ATTRIBUTE） */
  readonly stack: NbtCompound
}

/**
 * デプロイヤーの手の物（生データの HeldItem。1.18 は `id`・`Count`、1.21 は `id`・`count`）。空なら ''、
 * 生データか HeldItem がなければ null（TP-JAM-DEPLOYER）
 */
function deployerHeldItem(be: NbtCompound | null): HeldItem | '' | null {
  const held = nbtCompound(be, 'HeldItem')
  if (!held) return null
  const id = nbtString(held, 'id')
  const count = nbtNumber(held, 'Count') ?? nbtNumber(held, 'count') ?? 1
  if (!id || id === 'minecraft:air' || count <= 0) return ''
  const unbreakable = nbtBoolean(nbtCompound(held, 'tag'), 'Unbreakable') === true || nbtCompound(held, 'components')?.value.has('minecraft:unbreakable') === true
  return { id, count, unbreakable, stack: held }
}

/** 風のうち、処理する種類のある最初のもの。なければ null */
function fanKindOf(cells: readonly FanCell[]): FanKind | null {
  return cells.find((c) => c.kind !== null)?.kind ?? null
}

/** レシピ1回でできる item の、1つの山の個数。同じ物が2行以上あれば1つの山にまとまるので、できたときの平均にする（TP-LUMP） */
function lumpOf(recipe: ProcessingRecipe, item: string): number {
  const rows = recipe.results.filter((r) => r.item === item)
  const never = rows.reduce((p, r) => p * (1 - Math.min(1, r.chance)), 1)
  return rows.length === 1 ? rows[0]!.count : rows.reduce((n, r) => n + r.count * Math.min(1, r.chance), 0) / (1 - never)
}

/** 粉砕ホイールが lump 個を1回で処理したときに出る、物の種類の数の平均（TP-CRUSHING-OUTLET）。出ない回も1種類と数える */
function kindsOf(recipe: ProcessingRecipe, lump = STACK_SIZE): number {
  const missing = new Map<string, number>()
  for (const r of recipe.results) missing.set(r.item, (missing.get(r.item) ?? 1) * (1 - Math.min(1, r.chance)) ** lump)
  let kinds = 0
  for (const m of missing.values()) kinds += 1 - m
  return Math.max(1, kinds)
}

/** machineCapacityPerMinute に渡す待ち。数ならベルトの上の機械、そうでなければ粉砕ホイール */
function gapArgs(gap: number | Omit<CrusherWaits, 'kinds'>, kinds: number): [number, CrusherWaits?] {
  return typeof gap === 'number' ? [gap] : [0, { ...gap, kinds }]
}

function addOutput(list: ItemOutput[], flow: ItemOutput): void {
  const i = list.findIndex((o) => sameItem(o, flow))
  if (i < 0) {
    list.push({ item: flow.item, ...variantOf(flow), rate: flow.rate, source: flow.source })
    return
  }
  const o = list[i]!
  list[i] = { item: o.item, ...variantOf(o), rate: o.rate + flow.rate, source: weakerSource(o.source, flow.source) }
}

type Variantable = { readonly item: string; readonly variant?: string; readonly nbt?: KnownItemNbt }

/** 同じ物か（ID と、ID のほかの区別と、分かっている NBT。#308・#328） */
function sameItem(a: Variantable, b: Variantable): boolean {
  return a.item === b.item && a.variant === b.variant && a.nbt?.key === b.nbt?.key
}

/** 物の鍵（ID と、区別があればその区別、NBT が分かればその NBT） */
function flowKey(f: Variantable): string {
  const base = f.variant === undefined ? f.item : `${f.item}|${f.variant}`
  return f.nbt === undefined ? base : `${base}|${f.nbt.key}`
}

/**
 * フィルターで照らす物（TP-FILTER・TP-FILTER-ATTRIBUTE。#328）。区別のある物は、属性に関わる NBT を持たない物として照らし、
 * NBT の分かっている物はその NBT で照らす。どちらもなければ NBT が分からない物
 */
function filterItemOf(f: Variantable): FilterItem {
  return { id: f.item, variant: f.variant, ...(f.nbt ? { stack: f.nbt.stack } : {}) }
}

/** 缶に入っている液体（TP-FLUID-CAN）。スパウトで入れたものは区別、レシピでできたものは NBT で分かる。空なら null */
function canFluidOf(f: Variantable): string | null {
  return parseCanVariant(f.variant) ?? savedCanFluid(f.nbt?.stack)
}

/** 区別と NBT を写す（区別のない物は variant を、NBT の分からない物は nbt を持たせない） */
function variantOf(f: { readonly variant?: string; readonly nbt?: KnownItemNbt }): { variant?: string; nbt?: KnownItemNbt } {
  return { ...(f.variant === undefined ? {} : { variant: f.variant }), ...(f.nbt === undefined ? {} : { nbt: f.nbt }) }
}

/** レシピのできる物の NBT（書いてあれば。#328） */
function nbtOf(r: RecipeResult): { nbt?: KnownItemNbt } {
  const known = resultItemNbt(r)
  return known ? { nbt: known } : {}
}

/** 使ったレシピの材料 */
function inputOf(f: Flow): { input: string; inputVariant?: string } {
  return f.variant === undefined ? { input: f.item } : { input: f.item, inputVariant: f.variant }
}

function sameInput(a: AppliedRecipe, f: Flow): boolean {
  return a.input === f.item && a.inputVariant === f.variant
}

/** 組み立て工程の段のできる物の区別（最後の段なら区別なし） */
function stepVariant(step: SeqStep | undefined): { variant?: string } {
  return step?.variant === undefined ? {} : { variant: step.variant }
}

/** 使ったレシピが組み立て工程の段なら、その組み立て工程 */
function assemblyOf(step: SeqStep | undefined): { assembly?: string } {
  return step ? { assembly: step.assembly.id } : {}
}

/** 設計図の中の機械アームと、生データの InteractionPoints（Pos はアームからの相対座標、Mode は TAKE・DEPOSIT） */
function findArms(bp: Blueprint, log: AssumptionLog, rules: CreateRules): ArmInfo[] {
  const arms: ArmInfo[] = []
  bp.regions.forEach((region) => {
    const [ox, oy, oz] = region.offset
    region.forEachBlock((x, y, z, state) => {
      if (state.id.toString() !== 'create:mechanical_arm') return
      const pos: Vec3 = [x + ox, y + oy, z + oz]
      const tag = bp.blockEntityAt(pos)?.value.get('InteractionPoints')
      const take: Vec3[] = []
      const deposit: Vec3[] = []
      if (tag?.type === 'list') {
        for (const point of tag.value) {
          /* v8 ignore next -- ゲームは InteractionPoints を compound のリストで保存する */
          if (point.type !== 'compound') continue
          const rel = nbtPos(point, 'Pos')
          if (!rel) continue
          const at = addVec3(pos, rel)
          // 種類とブロックが合わない点は、ゲームが捨てる（TP-ARM-POINT）
          const problem = armPointProblem(bp, nbtString(point, 'Type'), at, rules)
          if (problem) {
            log.add(problem, at)
            continue
          }
          const mode = nbtString(point, 'Mode')
          if (mode === 'TAKE') take.push(at)
          else if (mode === 'DEPOSIT') deposit.push(at)
        }
      }
      arms.push({
        pos,
        take,
        deposit,
        powered: nbtBoolean(bp.blockEntityAt(pos), 'Powered'),
        select: nbtNumber(bp.blockEntityAt(pos), 'ScrollValue') ?? 0,
      })
    })
  })
  return arms
}

// ---- プローブ ----

/** 位置ごとの記録から、プローブの値（「届く物」「レシピ」「溜まる物」「物の通り道」）を作る */
export function itemPathValues(record: ItemPathRecord): CalcSummaryItem[] {
  const values: CalcSummaryItem[] = []
  if (record.arrivals.length > 0) {
    values.push(pathNumber({
      label: '届く物',
      value: resolved(
        record.arrivals.map((a) => `${itemLabel(a.item, a.variant)} ${formatRate(a.rate)} 個/秒（${a.from ? posText(a.from) : '物の入口'}から）`).join('、'),
        weakest(record.arrivals.map((a) => a.source)),
      ),
    }))
  }
  if (record.recipes.length > 0) {
    values.push(pathNumber({
      label: 'レシピ',
      value: resolved(
        record.recipes
          .map((r) => {
            const outs = r.outputs.map((o) => `${itemLabel(o.item, o.variant)} ${formatRate(o.rate)} 個/秒`).join('、')
            /* v8 ignore next -- 使ったレシピの記録は、どれもレシピを持つ */
            return `${r.choice.recipe?.id ?? ''}（${itemLabel(r.input, r.inputVariant)} → ${outs || 'できる物なし'}）`
          })
          .join('、'),
        weakest(record.recipes.flatMap((r) => [weakerSource('virtual', r.choice.duration.source), ...r.outputs.map((o) => o.source)])),
      ),
    }))
  } else if (record.noRecipe.length > 0) {
    const items = record.noRecipe.join('、')
    const text = record.recipesUnknown
      ? `Modpack を読んでいないので、レシピが分からない（${items}）。上のバーで Modpack を選ぶと、できる物をたどる`
      : `Modpack にこの物のレシピがない（${items}）`
    values.push({ label: 'レシピ', value: resolved(text, 'virtual') })
  }
  if (record.sinks.length > 0) {
    values.push(pathNumber({
      label: '溜まる物',
      value: resolved(
        record.sinks.map((s) => `${itemLabel(s.item, s.variant)} ${formatRate(s.rate)} 個/秒`).join('、'),
        weakest(record.sinks.map((s) => s.source)),
      ),
    }))
  }
  if (record.notes.length > 0) {
    values.push({ label: '物の通り道', value: resolved(record.notes.join('。'), 'virtual') })
  }
  return values
}

function weakest(sources: readonly Provenance[]): Provenance {
  return sources.reduce<Provenance>((a, b) => weakerSource(a, b), 'virtual')
}

// ---- 小さな関数 ----

/** 機械アームは、先の枠の物を置けなければ後ろの枠の物を取る（6.0）。取り出すものとして、物ごとに分けて数える（TP-JAM-BYPRODUCT） */
const ARM_NAME = '機械アーム'
/** レシピを選ぶフィルターを持ち、ベイスンの出口から物を受け取るブロック（`forRecipes`。TP-BASIN-SPOUT-FILTER） */
const RECIPE_FILTERED = new Set(['create:basin', 'create:mechanical_saw'])
/** 扇風機が、かまどの仲間のレシピを使う種類（TP-RECIPE-MANUAL-ONLY） */
const COOKING: ReadonlySet<CreateRecipeKind> = new Set(['smelting', 'blasting', 'smoking'])
const BELT_SLOPES = new Set(['horizontal', 'upward', 'downward'])
const FUNNELS = new Set(['create:andesite_funnel', 'create:brass_funnel'])
const BELT_FUNNELS = new Set(['create:andesite_belt_funnel', 'create:brass_belt_funnel'])

const ALL_OFFSETS: readonly Vec3[] = [
  [0, -1, 0],
  [0, 1, 0],
  [0, 0, -1],
  [0, 0, 1],
  [-1, 0, 0],
  [1, 0, 0],
]

function horizontalFacing(state: BlockState): Direction | null {
  const f = state.properties.facing
  return f && isDirection(f) && directionAxis(f) !== 'y' ? f : null
}

/** ベルトの坂（slope）。ない設計図では水平とする */
function beltSlope(state: BlockState | null): string {
  /* v8 ignore next -- ゲームはベルトの slope を必ず保存する */
  return state?.properties.slope ?? 'horizontal'
}

/** 速さ speed（ブロック/秒）で distance を進む秒数。止まっていれば 0 */
function travelSeconds(distance: number, speed: number): number {
  /* v8 ignore next -- 動いているベルトに入った物だけが進み、1本のベルトの区間はどれも同じ回転数 */
  return speed > 0 ? distance / speed : 0
}

/**
 * アイテムドレインが抜く液体（TP-SMART-PIPE-DRAIN の 2）。ポーションは薬の液体、液体のバケツはその液体（表にあるもの。牛乳は版で決まる）、缶は入っている液体、
 * レシピはできる液体の1つ目。決まらなければ null
 */
function drainedFluid(proc: FluidProcess, item: string, version: CreateVersion): DrainedFluid | null {
  if (proc.drained === 'bottle') return { fluid: POTION_FLUID }
  if (proc.drained === 'bucket') {
    const b = bucketFluids(item)
    if (!b || b.assumed) return null
    return { fluid: b.fluids.length > 1 ? MILK_FLUID[version] : b.fluids[0]! }
  }
  if (proc.drained !== null) return { fluid: proc.drained.fluid }
  const first = proc.recipe.fluidResults?.[0]
  return first === undefined ? null : { fluid: stillFluid(first) }
}

function posKey(p: Vec3): string {
  return `${p[0]},${p[1]},${p[2]}`
}

function moveKey(from: Vec3, to: Vec3, item: string): string {
  return `${posKey(from)}>${posKey(to)}|${item}`
}

function distance(a: Vec3, b: Vec3): number {
  return Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2])
}

/** スパウトが液体を入れる間の tick（FILLING_TIME） */
/** 扇風機で1個を処理する時間。fanProcessingTime（150）× (⌊(1 − 1) / 16⌋ + 1) + 1（TP-FAN-RECIPE） */
const FAN_PROCESSING_TICKS = 151
/** 真鍮のトンネルが分けるまで待つ tick（設定の brassTunnelTimer の初期値） */
const BRASS_TUNNEL_TICKS = 10
/** 真鍮のトンネルの組を探す、横の数の上限 */
const MAX_TUNNEL_GROUP = 8
/** 真鍮のトンネルの分け方「近い方」（ScrollValue） */
const PREFER_NEAREST = 4
/** 真鍮のトンネルの分け方「そろえる」（ScrollValue） */
const SYNCHRONIZE = 6
/** 真鍮のトンネルが横の出口を探す順（Iterate.horizontalDirections） */
const TUNNEL_SIDE_ORDER: readonly Direction[] = ['south', 'west', 'north', 'east']
/** アイテムドレインを通り抜ける速さ（ブロック/秒。1 tick に 1/8） */
const DRAIN_SPEED = TICKS_PER_SECOND / 8
/** ホッパーが1個送る間隔（tick） */
const HOPPER_TICKS = 8

/** 2つ並べるとラージチェストになるブロック */
const CHESTS = new Set(['minecraft:chest', 'minecraft:trapped_chest'])
/** リスポーンアンカーに入る物と、充填の上限（RespawnAnchorBlock の CHARGE の最大。TP-BLOCK-RESPAWN-ANCHOR） */
const GLOWSTONE = 'minecraft:glowstone'
const RESPAWN_ANCHOR_MAX_CHARGES = 4

/** 真鍮のトンネルの生データの向きの一覧（Flaps・Sides。値は Minecraft の 3D の番号）。項目がなければ null */
function tunnelDirections(be: NbtCompound | null, key: string): Direction[] | null {
  const tag = be?.value.get(key)
  if (tag?.type !== 'list') return null
  const dirs: Direction[] = []
  for (const e of tag.value) {
    /* v8 ignore start -- ゲームは Flaps・Sides を 0〜5 の int のリストで保存する */
    if (e.type !== 'int' && e.type !== 'byte' && e.type !== 'short') continue
    const d = DIRECTIONS[e.value]
    if (d) dirs.push(d)
    /* v8 ignore stop */
  }
  return dirs
}

/** 真鍮のトンネルの side の面のフィルター（Filters の Side と Filter）。なければ null */
function tunnelSideFilter(be: NbtCompound | null, side: Direction): NbtCompound | null {
  const tag = be?.value.get('Filters')
  if (tag?.type !== 'list') return null
  const index = DIRECTIONS.indexOf(side)
  for (const e of tag.value) {
    if (e.type === 'compound' && nbtNumber(e, 'Side') === index) return nbtCompound(e, 'Filter')
  }
  return null
}

/** move に直角な、水平の2つの向き */
function sideDirections(move: Direction): Direction[] {
  return directionAxis(move) === 'x' ? ['north', 'south'] : ['west', 'east']
}

/** シュートの下が空気のとき、放り出す下向きの速さ（ブロック/tick） */
const CHUTE_DROP_VY = -0.25
/** ソーが放り出す上向きの速さ（ブロック/tick） */
const SAW_THROW_VY = 0.125
/** 機械アームが運ぶ弧の、アームの中心からの高さ（見た目） */
const ARM_ARC_HEIGHT = 1.5

/** 出す先 target が空気で、下の below に落ちるときの動き。target までは carry のとおり進み、そこから落ちる */
function fallCarry(start: Vec3, target: Vec3, below: Vec3, carry: Carry): Carry {
  const head: MotionPath = carry.motion ?? {
    seconds: carry.seconds,
    path: [
      { t: 0, pos: blockCenter(start) },
      { t: carry.seconds, pos: blockCenter(target) },
    ],
  }
  /* v8 ignore next -- 空気の先へ渡すのは、ベルトの端・シュート・取り出すファンネルなど dropVy を持つ受け渡しだけ（機械アームの置く点・ファンネルの後ろはゲームでは空気にならない） */
  const fall = throwPath(blockCenter(target), blockCenter(below), carry.dropVy ?? 0)
  const path = [...head.path, ...fall.path.slice(1).map((p) => ({ t: p.t + head.seconds, pos: p.pos }))]
  const seconds = head.seconds + fall.seconds
  // 落ちた先のブロックに断られたら、そこにとどまる（TP-FAN-DROPPED）
  return { seconds, dropVy: 0, motion: { seconds, path }, ...(carry.moveFrom ? { moveFrom: carry.moveFrom } : {}) }
}

/** 「(1, 2, 3)」 */
function posText(p: Vec3): string {
  return `(${p[0]}, ${p[1]}, ${p[2]})`
}
