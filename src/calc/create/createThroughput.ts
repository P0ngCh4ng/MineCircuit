// Create の輸送量と処理時間（docs/create-throughput.md）。
// 前半は回転数などから tick を数える純粋な関数、後半はブロック1つ分のプローブの値を作る関数。
// 回転数は応力の計算（kineticGraph.ts）の結果を使う。

import type { Blueprint } from '../../domain/blueprint'
import type { NbtTag, RawNbt } from '../../domain/nbt'
import type { Vec3 } from '../../domain/vec3'
import type { ProcessingRecipe, RecipeBook } from '../../io/modpack/recipes'
import { type CreateRecipeKind } from './createRecipeTypes'
import { DEFAULT_RECIPE_SETTINGS, ingredientCount, isBasinKind, machineRecipes, type RecipeSettings } from './machineRecipes'
import type { AssumptionLog } from '../assumptionLog'
import type { CalcSummaryItem } from '../calcPlugin'
import { nbtNumber } from '../nbtValues'
import { resolved, type Provenance, type Resolved } from '../provenance'
import { gameRecipeOrder, orderChoiceText, unknownOrder, type RecipeOrder } from '../recipeOrder'
import { basinOrder } from './basinOrder'
import { createNumber } from './createUnverified'
import type { CreateValueResolver } from './createValueResolver'
import { formatNumber, weakerSource } from './kineticGraph'

/** 1秒の tick 数 */
export const TICKS_PER_SECOND = 20
/** 1つの山の最大の個数 */
export const STACK_SIZE = 64
/** シュートを重力で落ちる速さ（マス/秒） */
export const CHUTE_GRAVITY_SPEED = 4
/** プレスの1回の動きの半分。下りきると押し、同じだけ上がって終わる（PressingBehaviour.CYCLE の半分） */
const PRESS_HALF = 120
/** ベルトが1 tick に進むのは |回転数| / 480 ブロック */
const BELT_BLOCK = 480
/** 機械アームが置く先を見直す間隔（tick） */
const ARM_RECHECK_TICKS = 11
/** シュートが上の入れ物から1回に取る数（ChuteBlockEntity.getExtractionAmount） */
export const CHUTE_AMOUNT = 16
/** シュートが、入れた物を下へ出して、次の物を受け取れるまでの tick（1 tick に 0.2 ブロック） */
export const CHUTE_PASS_TICKS = 7
/** 上から渡された物を下へ出すまで、シュートが次の物を受け取れない tick（TP-CHUTE-PASS） */
export const CHUTE_HOLD_TICKS = 6
/** シュートが2つ以上つながっているときの、次の物を受け取るまでの tick。下が空くのを真ん中で待つので長くなる */
export const CHUTE_CHAIN_TICKS = 8
/** シュートの真ん中で待っている物が、下の粉砕ホイールが空いてから入るまでの tick */
export const CHUTE_TO_CRUSHER_TICKS = 2
/** シュートの真ん中で待っている物が、下のベルトが空いてから載るまでの tick */
export const CHUTE_TO_BELT_TICKS = 2
/** ミキサーの、下ろす・上げる動きの tick */
export const MIXER_MOVE_TICKS = 20
/** デプロイヤーの、伸びる・縮む・待つ量 */
const DEPLOYER_EXTEND = 1000
const DEPLOYER_WAIT = 500
/** 機械アームが1回の移動で進む量（chasedPointProgress が 1 で着く） */
const ARM_MOVE = 1024

/** レシピが分からないときの処理時間（Create のコードの初期値。ミキサーは r = 1 になる 100） */
export const DEFAULT_RECIPE_DURATION: Readonly<Record<CreateRecipeKind, number>> = {
  milling: 100,
  crushing: 100,
  cutting: 50,
  mixing: 100,
  // プレスは処理時間を使わない（押す動きの速さだけで決まる）
  pressing: 0,
  compacting: 0,
  // 扇風機は処理時間を使わない（いつも fanProcessingTime。TP-FAN-RECIPE）
  splashing: 0,
  haunting: 0,
  smelting: 0,
  blasting: 0,
  smoking: 0,
  // スパウト・ドレインはいつも 20 tick（TP-SPOUT・TP-ITEM-DRAIN）
  filling: 0,
  emptying: 0,
  // メカニカルクラフターは段階の時間で決まる（TP-CRAFTER）
  mechanical_crafting: 0,
  crafting_shaped: 0,
  crafting_shapeless: 0,
  // デプロイヤーは1回の動作の時間で決まる（TP-DEPLOYER-TIME）
  deploying: 0,
  item_application: 0,
  sandpaper_polishing: 0,
  // 組み立て工程は機械ではない（段のレシピを、それぞれの機械が使う。TP-SEQ-STEP）
  sequenced_assembly: 0,
  // 石切台のレシピはソーが使い、いつもソーの初期値（TP-SAW-STONECUTTING）
  stonecutting: 50,
}

/** 処理時間にレシピの時間を使う機械か（プレス・圧縮は押す動きの速さだけで決まる） */
const USES_RECIPE_DURATION: Readonly<Record<CreateRecipeKind, boolean>> = {
  milling: true,
  crushing: true,
  cutting: true,
  mixing: true,
  pressing: false,
  compacting: false,
  splashing: false,
  haunting: false,
  smelting: false,
  blasting: false,
  smoking: false,
  filling: false,
  emptying: false,
  mechanical_crafting: false,
  crafting_shaped: false,
  crafting_shapeless: false,
  deploying: false,
  item_application: false,
  sandpaper_polishing: false,
  sequenced_assembly: false,
  stonecutting: false,
}

/** 機械の名前（仮定の文と、律速の機械の名前に使う） */
export const RECIPE_MACHINE_NAMES: Readonly<Record<CreateRecipeKind, string>> = {
  milling: '石臼',
  crushing: '粉砕ホイール',
  cutting: 'ソー',
  mixing: 'ミキサー',
  pressing: 'プレス',
  compacting: 'プレス（圧縮）',
  splashing: '扇風機（洗う）',
  haunting: '扇風機（憑依）',
  smelting: '扇風機（焼く）',
  blasting: '扇風機（焼く）',
  smoking: '扇風機（燻す）',
  filling: 'スパウト',
  emptying: 'アイテムドレイン',
  mechanical_crafting: 'メカニカルクラフター',
  crafting_shaped: 'メカニカルクラフター',
  crafting_shapeless: 'メカニカルクラフター',
  deploying: 'デプロイヤー',
  item_application: 'デプロイヤー',
  sandpaper_polishing: 'デプロイヤー',
  sequenced_assembly: '組み立て工程',
  stonecutting: 'ソー',
}

// ---- 計算（純粋な関数）。回転数が 0 なら null（動かない） ----

/** ベルトの速さ（ブロック/秒）。1 tick に |rpm| / 480 ブロック */
export function beltSpeed(rpm: number): number {
  return Math.abs(rpm) / 24
}

/** ベルトの上の物が1ブロック進む tick。前の物との間が1ブロックなので、次の物が着くまでの時間になる */
export function beltGapTicks(rpm: number): number {
  return ceil(BELT_BLOCK / Math.abs(rpm))
}

/**
 * ベルトに載せた物が、次の物を載せられるまでに進む長さ × 480（TP-BELT-ENTRY）。
 * side：横と上から。区間の真ん中より 1/16 ブロック手前から始まる。behind：進む向きの後ろ（ソーなど）から。区間の端から始まる。
 * belt6：Create 6 で、まっすぐ前のベルトから。端より 0.26 ブロック手前から始まる
 */
const BELT_ENTRY = { side: 510, behind: 480, belt6: 604.8 }
export type BeltEntry = keyof typeof BELT_ENTRY

/** ベルトの同じ所に次の物を載せられるまでの tick。前の物が、載せた所から1ブロックを超えて進むまで待つ */
export function beltEntryTicks(rpm: number, entry: BeltEntry = 'side'): number {
  return Math.floor(BELT_ENTRY[entry] / Math.abs(rpm)) + 1
}

/**
 * 機械アームの1往復の tick の平均。移動2回と、取る先・置く先を探す2回で、どれも移動1回分（N tick）かかる。
 * ただし置く先を探すのは、進み具合が半分を過ぎたあとの、11 tick ごとの見直しでも終わる
 */
export function armRoundTripTicks(rpm: number): number | null {
  const n = armMoveTicks(rpm)
  if (n === null) return null
  const half = ceil(n / 2)
  let wait = 0
  for (let t = 0; t < ARM_RECHECK_TICKS; t++) wait += Math.min(n - half, t)
  return 3 * n + half + wait / ARM_RECHECK_TICKS
}

/** 機械アームの移動1回分（N）の tick。物を持って運ぶのはこの1回 */
export function armMoveTicks(rpm: number): number | null {
  const step = Math.min(256, Math.abs(rpm))
  if (step === 0) return null
  return ceil(ARM_MOVE / step)
}

/** ファンネルが取り出す間隔（tick）。設定の間隔 timer を数え終えた次の tick に取り出す */
export function funnelTicks(timer: number): number {
  return Math.max(0, timer) + 1
}

/** ファンネルの輸送量の上限（個/秒） */
export function funnelItemsPerSecond(amount: number, timer: number): number {
  return (amount * TICKS_PER_SECOND) / funnelTicks(timer)
}

/** プレスが1 tick に進む量 */
export function pressTickSpeed(rpm: number): number {
  const s = Math.abs(rpm)
  if (s === 0) return 0
  return Math.floor(1 + (60 - 1) * Math.min(s / 512, 1))
}

/** プレスの1回の tick。下りきった所で一度止まり、240 を超えた次の tick に終わる */
export function pressCycleTicks(rpm: number): number | null {
  const v = pressTickSpeed(rpm)
  return v === 0 ? null : Math.ceil(PRESS_HALF / v) + Math.floor(PRESS_HALF / v) + 2
}

/** ミキサーの混ぜる時間 P（tick）。duration はレシピの処理時間（0 なら r = 1） */
export function mixerMixingTicks(rpm: number, duration: number): number | null {
  const speed = Math.floor(Math.abs(rpm))
  if (speed === 0) return null
  const r = duration > 0 ? duration / 100 : 1
  const p = floorLog2(Math.floor(512 / speed)) * Math.ceil(r * 15) + 1
  return clamp(p, 1, 512)
}

/** 材料が続くときに、ミキサーが1回にかける tick。下ろしたまま、次を混ぜ始める */
export function mixerRepeatTicks(rpm: number, duration: number): number | null {
  const p = mixerMixingTicks(rpm, duration)
  return p === null ? null : p + 1
}

/**
 * 毎回上げ下ろしするミキサーの1回の tick。混ぜ終えたときに次の液体が足りないと、続けて混ぜられない。
 * refill は液体が溜まるまでの tick で、上げる動きの間も溜まる
 */
export function mixerRefillTicks(rpm: number, duration: number, refill: number): number | null {
  const p = mixerMixingTicks(rpm, duration)
  return p === null ? null : MIXER_MOVE_TICKS + p + Math.max(MIXER_MOVE_TICKS, refill)
}

/** ミキサーの1回の tick（下ろす + 混ぜる + 上げる） */
export function mixerCycleTicks(rpm: number, duration: number): number | null {
  const p = mixerMixingTicks(rpm, duration)
  return p === null ? null : MIXER_MOVE_TICKS + p + MIXER_MOVE_TICKS
}

/** 石臼が1個にかける tick。物を見つけて時間を決める 1 tick を含む */
export function millstoneTicks(rpm: number, duration: number): number | null {
  if (Math.abs(rpm) === 0) return null
  const step = clamp(Math.floor(Math.abs(rpm) / 16), 1, 512)
  return Math.max(1, Math.ceil(duration / step)) + 1
}

/** 粉砕ホイールが count 個のスタックを処理して外に出すまでの tick（1 tick ずつ数える） */
export function crushingTicks(rpm: number, duration: number, count: number): number | null {
  const s = (Math.abs(rpm) / 50) * 4
  if (s === 0) return null
  const log = floorLog2(Math.max(1, count))
  // log2(1) = 0 で割ると無限大になり、上限の 20 に切られる（Create と同じ）
  const before = clamp(log === 0 ? Infinity : s / log, 0.25, 20)
  const after = clamp(s, 0.25, 20)
  let remaining = duration
  let ticks = 0
  while (remaining >= 20) {
    remaining -= before
    ticks++
  }
  // 20 を切った tick に結果ができる。残りが 0 以下になったら次の tick から外に出す
  if (ticks === 0) {
    remaining -= before
    ticks++
  }
  do {
    remaining -= after
    ticks++
  } while (remaining > 0)
  return ticks
}

/** 粉砕ホイールに物が入り、出ていくまでの待ち（TP-CRUSHING-OUTLET）。kinds は、1回に出る物の種類の数の平均 */
export interface CrusherWaits {
  /** 前の物が出てから、次の物が入るまでの tick */
  readonly entry: number
  /** 2種類目からの物が、前の物が進むのを待つ tick */
  readonly outlet: number
  /** 下のブロックが、1種類を受け取るのに最低でもかかる tick */
  readonly hold: number
  readonly kinds: number
}
const CRUSHER_FREE: CrusherWaits = { entry: 1, outlet: 0, hold: 0, kinds: 1 }

/** 材料が続くときに、粉砕ホイールが count 個にかける tick */
function crusherRepeatTicks(rpm: number, duration: number, count: number, w: CrusherWaits): number | null {
  const ticks = crushingTicks(rpm, duration, count)
  return ticks === null ? null : Math.max(ticks + w.entry + w.outlet * (w.kinds - 1), w.hold * w.kinds)
}

/** ソーが count 個のスタックを処理し終えるまでの tick */
export function sawTicks(rpm: number, duration: number, count: number): number | null {
  if (Math.abs(rpm) === 0) return null
  const step = clamp(Math.abs(rpm) / 24, 1, 128)
  let remaining = duration * Math.max(1, Math.floor(count / 5))
  let ticks = 0
  do {
    remaining -= step
    ticks++
  } while (remaining >= 5)
  remaining = 20
  do {
    remaining -= step
    ticks++
  } while (remaining > 0)
  return ticks
}

/** ソーが切らずに放り出すときの、残り時間の始め（SawBlockEntity.start。TP-SAW-PASS） */
const SAW_PASS_TIME = 10

/** ソーが切らずに放り出すまでの tick（TP-SAW-PASS）。残り時間はスタックの個数で増えない */
export function sawPassTicks(rpm: number): number | null {
  return sawTicks(rpm, SAW_PASS_TIME, 1)
}

/** ソーが切らずに放り出せる数（個/分）。bulkCutting ならスタックごと（TP-SAW-PASS・TP-SAW-BULK） */
export function sawPassPerMinute(rpm: number, bulkCutting: boolean): number | null {
  const ticks = sawPassTicks(rpm)
  return ticks === null ? null : perMinuteOf(ticks) * (bulkCutting ? STACK_SIZE : 1)
}

/** デプロイヤーがベルトやデポの上の物を1個処理する、伸びる tick。縮むのも同じだけかかる */
export function deployerStrokeTicks(rpm: number): number | null {
  return Math.abs(rpm) === 0 ? null : Math.ceil(DEPLOYER_EXTEND / deployerSpeed(rpm)) + 1
}

/** デプロイヤーが1 tick に進む量 */
function deployerSpeed(rpm: number): number {
  return Math.floor(clamp(Math.abs(rpm) * 2, 8, 512))
}

/** デプロイヤーの1回の動作の tick（伸びる・縮む・待つ） */
export function deployerCycleTicks(rpm: number): number | null {
  if (Math.abs(rpm) === 0) return null
  const v = deployerSpeed(rpm)
  return 2 * Math.ceil(DEPLOYER_EXTEND / v) + Math.ceil(DEPLOYER_WAIT / v)
}

/**
 * 入れ物から取り出すときの、ファンネルの1回の数。安山岩はフィルターが使えないので 1 個。
 * 真鍮はフィルターの数（FilterAmount。0 ならスタックの上限）、なければ 64
 */
export function funnelAmount(path: string, be: RawNbt | null): Resolved<number> {
  if (path !== 'brass_funnel') return resolved(1, 'builtin')
  const amount = nbtNumber(be, 'FilterAmount')
  if (amount !== null && amount > 0) return resolved(Math.min(STACK_SIZE, amount), 'blueprint')
  return resolved(STACK_SIZE, 'builtin')
}

/**
 * 入れ物から取り出す真鍮のファンネルが、そろうまで待つ数（TP-EXACT-AMOUNT）。待たないなら null。
 * 生データの UpTo が 0 か、ないとき、FilterAmount の数ちょうどでだけ取り出す。FilterAmount が 0 なら待たない
 */
export function exactFunnelAmount(path: string, be: RawNbt | null): number | null {
  if (path !== 'brass_funnel' && path !== 'brass_belt_funnel') return null
  const amount = nbtNumber(be, 'FilterAmount')
  return amount !== null && amount > 0 && !nbtNumber(be, 'UpTo') ? amount : null
}

// ---- レシピ ----

/**
 * 生データの中のアイテム（文字列の `id` と個数 `Count` / `count` を持つ compound）の ID を集める。
 * 入れ物の項目名は機械ごとに違うので、全体を探す
 */
export function findItemIds(data: RawNbt | null): string[] {
  const ids: string[] = []
  const visit = (tag: NbtTag): void => {
    if (tag.type === 'compound') {
      const id = tag.value.get('id')
      const count = nbtNumber(tag, 'Count') ?? nbtNumber(tag, 'count')
      if (id?.type === 'string' && count !== null && count > 0 && id.value !== 'minecraft:air' && !ids.includes(id.value)) {
        ids.push(id.value)
      }
      tag.value.forEach(visit)
    } else if (tag.type === 'list') {
      tag.value.forEach(visit)
    }
  }
  if (data) visit(data)
  return ids
}

/** 使うレシピの処理時間 */
export interface RecipeChoice {
  /** 処理時間（tick）。Modpack のレシピなら 'modpack'、初期値なら 'assumed' */
  readonly duration: Resolved<number>
  /** プローブの「レシピ」の文 */
  readonly text: string
  /** 仮定に載せる文（初期値を使ったとき、材料に合うレシピが2つ以上あったとき）。なければ null */
  readonly assumption: string | null
  /** 使うレシピ。決まらなければ null */
  readonly recipe: ProcessingRecipe | null
  /** レシピを決めた材料（アイテムの ID）。決まらなければ null */
  readonly item: string | null
  /** どのレシピになるかがサーバーの起動ごとに変わりうるとき、その候補（TP-RECIPE-VARIES） */
  readonly varies?: readonly ProcessingRecipe[]
}

/** ミキサーのレシピの処理時間 0（書いていない）は 100（r = 1）として扱う */
export function effectiveDuration(type: CreateRecipeKind, duration: number): number {
  return type === 'mixing' && duration <= 0 ? 100 : duration
}

/** アイテムがレシピの材料か。ID と、タグ（book.itemTags で平らにしたもの）の両方で照らす */
export function recipeAccepts(recipe: ProcessingRecipe, item: string, book: RecipeBook | null): boolean {
  if (recipe.items.includes(item)) return true
  return recipe.tags.some((tag) => book?.itemTags[tag]?.includes(item) ?? false)
}

/** 機械がレシピに使う処理時間。ソーの石切台のレシピは、いつもソーの初期値（TP-SAW-STONECUTTING） */
function recipeDuration(type: CreateRecipeKind, recipe: ProcessingRecipe): number {
  return recipe.type === 'minecraft:stonecutting' ? DEFAULT_RECIPE_DURATION.stonecutting : effectiveDuration(type, recipe.duration)
}

/** 決めたレシピ1つの RecipeChoice（処理時間はレシピのもの） */
export function recipeChoice(type: CreateRecipeKind, recipe: ProcessingRecipe, item: string, assumption: string | null = null, varies: readonly ProcessingRecipe[] = []): RecipeChoice {
  const d = recipeDuration(type, recipe)
  return {
    duration: resolved(d, 'modpack', recipe.id),
    text: `${recipe.id}（${item}、処理時間 ${formatNumber(d)} tick）`,
    assumption,
    recipe,
    item,
    ...(varies.length > 0 ? { varies } : {}),
  }
}

/**
 * どのレシピか（docs/create-throughput.md「どのレシピか」）。
 * itemIds は、物の通り道で届く物（1）があればそれを、なければ生データの物（2）を、優先する順に渡す。
 * 材料はアイテムの ID とタグで照らす（3）。合うレシピが2つ以上あれば、ゲームがレシピを探す順（TP-RECIPE-ORDER）で最初のものを使い、
 * 仮定に載せる。順が分からなければ ID の名前順にする（4）。
 * 決まらなければ、その種類のレシピの範囲と初期値（5）。Modpack がなければ初期値だけ（6）。
 * usable を渡すと、それが false のレシピ（機械が処理を始める条件に合わないもの。#283）は使わない。
 * レシピは機械が使う種類（machineRecipes。ソーの石切台、ベイスンの作業台のレシピ。#283）から選び、ベイスンは材料の多い順に並べる（TP-BASIN-ORDER）
 */
export function chooseRecipe(
  type: CreateRecipeKind,
  itemIds: readonly string[],
  book: RecipeBook | null,
  usable?: (recipe: ProcessingRecipe) => boolean,
  settings: RecipeSettings = DEFAULT_RECIPE_SETTINGS,
): RecipeChoice {
  const all = machineRecipes(book, type, settings)
  const recipes = usable ? all.filter(usable) : all
  const name = RECIPE_MACHINE_NAMES[type]
  const basin = isBasinKind(type)
  for (const item of itemIds) {
    const accepted = recipes.filter((r) => recipeAccepts(r, item, book))
    // ベイスンは材料の数の多い順（TP-BASIN-ORDER）。ソーは合うレシピを順に使う（TP-SAW-FILTER）ので、名前順のまま
    const order = basin ? basinOrder(book, accepted, [item]) : type === 'cutting' ? unknownOrder(accepted, null) : gameRecipeOrder(book, accepted)
    const matches = order.recipes
    const match = matches[0]
    if (match) return recipeChoice(type, match, item, tieAssumption(name, item, matches, basin, order), order.varies)
  }
  const fallback = DEFAULT_RECIPE_DURATION[type]
  let range = ''
  if (all.length > 0) {
    const durations = all.map((r) => recipeDuration(type, r))
    const min = Math.min(...durations)
    const max = Math.max(...durations)
    range = min === max ? `${formatNumber(min)} tick` : `${formatNumber(min)}〜${formatNumber(max)} tick`
  }
  if (!USES_RECIPE_DURATION[type]) {
    // プレス・圧縮は処理時間を使わないので、時間の仮定は書かない
    return {
      duration: resolved(fallback, 'assumed'),
      text: '分からない',
      assumption: `${name}のレシピが分からない`,
      recipe: null,
      item: null,
    }
  }
  const rangeText = range ? `。Modpack の${name}のレシピは ${range}` : ''
  return {
    duration: resolved(fallback, 'assumed'),
    text: `分からない。処理時間 ${formatNumber(fallback)} tick とした${rangeText}`,
    assumption: `${name}のレシピが分からないので、処理時間を Create の初期値の ${formatNumber(fallback)} tick とした${rangeText}`,
    recipe: null,
    item: null,
  }
}

/**
 * 合うレシピが2つ以上のときの仮定（TP-RECIPE-TIE）。ベイスンは材料の多いものを使い、同じ数のものが2つ以上のときだけ order の最初にする
 * （TP-BASIN-ORDER）。ほかは order（ゲームがレシピを探す順。TP-RECIPE-ORDER）の最初。1つなら null
 */
function tieAssumption(name: string, item: string, matches: readonly ProcessingRecipe[], basin: boolean, order: RecipeOrder): string | null {
  const match = matches[0]!
  if (matches.length === 1) return null
  if (!basin) return `${name}の材料 ${item} に合うレシピが ${matches.length} つあるので、${orderChoiceText(order)}`
  const count = ingredientCount(match)
  const ties = matches.filter((r) => ingredientCount(r) === count).length
  return ties > 1
    ? `${name}の材料 ${item} に合うレシピが ${matches.length} つあり、材料の数が最も多い（${count} 個）ものが ${ties} つあるので、${orderChoiceText(order)}`
    : `${name}の材料 ${item} に合うレシピが ${matches.length} つあるので、材料の数が最も多い（${count} 個）${match.id} を使った（ほかの材料がそろわなければ、ゲームは次のレシピを使う）`
}

/** ベルトの上のプレスが、続けて来る物を1個処理する tick */
function pressOverBelt(rpm: number, beltGap: number): number | null {
  const press = pressCycleTicks(rpm)
  return press === null ? null : press + Math.max(0, beltGap - 1)
}

/** ベルトの上のデプロイヤーが、続けて来る物を1個処理する tick。伸びきると物を放し、縮む間に次の物が来る */
function deployerOverBelt(rpm: number, beltGap: number): number | null {
  const stroke = deployerStrokeTicks(rpm)
  return stroke === null ? null : stroke + Math.max(stroke, beltGap)
}

/**
 * 機械が1分に処理できる個数（docs/create-throughput.md「機械の処理時間」）。物の通り道で「処理が追いつかない」を調べるのに使う。
 * 粉砕ホイールは、まとめて入れたときの方が速いので、一度に入る数 lump（分からなければ 64 個）で計算する。ソーは bulkCutting のときだけ 64 個まとめて（TP-SAW-BULK）。
 * beltGap は、ベルトの上の機械へ次の物が着くまでの tick（beltGapTicks）。ベルトの上でなければ 0（TP-BELT-MACHINE-GAP）。
 * 機械でない・止まっているなら null
 */
export function machineCapacityPerMinute(
  path: string,
  rpm: number,
  duration: number,
  bulkPressing: boolean,
  bulkCutting = false,
  lump = STACK_SIZE,
  beltGap = 0,
  crusher = CRUSHER_FREE,
): number | null {
  const per = (ticks: number | null, count = 1): number | null => (ticks === null ? null : perMinuteOf(ticks) * count)
  switch (path) {
    case 'mechanical_press':
      // 押し終えて上がりきるまで物を止める。放した tick から、次の物が進み始める
      return per(pressOverBelt(rpm, beltGap), bulkPressing ? STACK_SIZE : 1)
    case 'deployer':
      return per(deployerOverBelt(rpm, beltGap))
    case 'mechanical_mixer':
      return per(mixerRepeatTicks(rpm, duration))
    case 'millstone':
      return per(millstoneTicks(rpm, duration))
    case 'crushing_wheel':
      return per(crusherRepeatTicks(rpm, duration, lump, crusher), lump)
    case 'mechanical_saw':
      // ソーは設定の bulkCutting が false なら1個ずつ（TP-SAW-BULK）
      return bulkCutting ? per(sawTicks(rpm, duration, STACK_SIZE), STACK_SIZE) : per(sawTicks(rpm, duration, 1))
    default:
      return null
  }
}

/**
 * 機械が物1つを処理する1回分の tick（物の流れの表示で、機械の所で止まる時間。docs/create-throughput.md「物の動き」）。
 * 粉砕ホイールとソーは1個のとき。止まっている・知らない機械なら null
 */
export function machineCycleTicks(path: string, rpm: number, duration: number): number | null {
  switch (path) {
    case 'mechanical_press':
      return pressCycleTicks(rpm)
    case 'deployer':
      return deployerCycleTicks(rpm)
    case 'mechanical_mixer':
      return mixerCycleTicks(rpm, duration)
    case 'millstone':
      return millstoneTicks(rpm, duration)
    case 'crushing_wheel':
      return crushingTicks(rpm, duration, 1)
    case 'mechanical_saw':
      return sawTicks(rpm, duration, 1)
    default:
      return null
  }
}

// ---- プローブの値 ----

/** プローブの値を作るのに使うもの */
export interface ThroughputEnv {
  readonly bp: Blueprint
  readonly values: CreateValueResolver
  /** Modpack のレシピ。なければ null */
  readonly recipes: RecipeBook | null
  readonly log: AssumptionLog
  /**
   * 物の通り道（createItemPath.ts）でその位置に届く物。レシピを決めるとき、生データの物より優先する（「どのレシピか」の 1）。
   * 物の入口がなければ省略
   */
  readonly pathItems?: (pos: Vec3) => readonly string[]
  /** 物の通り道でその位置の機械が使った、組み立て工程の段のレシピ（TP-SEQ-STEP。#308）と、材料が全部届くベイスンのレシピ（TP-BASIN-SUPPLIED）。物の入口がなければ省略 */
  readonly pathSteps?: (pos: Vec3) => readonly RecipeChoice[]
}

/** 回るブロックの回転（止まっている・過負荷なら 0） */
export interface KineticInput {
  readonly rpm: number
  readonly source: Provenance
  /** 必要回転数。なければ 0 */
  readonly minSpeed: number
}

/** ブロックの名前（`create:` を外したもの）。Create のブロックでなければ null */
function createPath(id: string): string | null {
  return id.startsWith('create:') ? id.slice('create:'.length) : null
}

/** 回るブロックの輸送量・処理時間。関係しないブロックなら空 */
export function kineticThroughputValues(pos: Vec3, id: string, rotation: KineticInput, env: ThroughputEnv): CalcSummaryItem[] {
  const path = createPath(id)
  if (path === null || !KINETIC_THROUGHPUT_BLOCKS.has(path)) return []
  const rpm = rotation.rpm
  const be = env.bp.blockEntityAt(pos)
  const label = TRANSPORT_BLOCKS.has(path) ? '輸送量' : '処理時間'
  if (rpm === 0) return [{ label, value: resolved('止まっているので動かない', rotation.source) }]
  if (rotation.minSpeed > 0 && Math.abs(rpm) < rotation.minSpeed) {
    return [
      { label, value: resolved(`回転数が足りないので動かない（${formatNumber(rotation.minSpeed)} RPM 以上が必要）`, rotation.source) },
    ]
  }

  switch (path) {
    case 'belt': {
      const speed = beltSpeed(rpm)
      return [
        createNumber({
          label,
          value: resolved(
            `${formatNumber(speed)} ブロック/秒（1個ずつ ${formatRate(speed)} 個/秒、64 個ずつ ${formatRate(speed * STACK_SIZE)} 個/秒）`,
            rotation.source,
          ),
        }, ['TP-BELT-RATE']),
      ]
    }
    case 'mechanical_arm': {
      const ticks = armRoundTripTicks(rpm)!
      const perSecond = TICKS_PER_SECOND / ticks
      return [
        createNumber({
          label,
          value: resolved(
            `1往復 平均 ${seconds(ticks)} 秒（${formatRate(ticks)} tick）。1個ずつ ${formatRate(perSecond)} 個/秒、64 個ずつ ${formatRate(perSecond * STACK_SIZE)} 個/秒`,
            rotation.source,
          ),
        }, ['TP-ARM-RATE']),
      ]
    }
    case 'mechanical_press': {
      const ticks = pressCycleTicks(rpm)!
      const bulk = env.values.bulkPressing()
      const unit = bulk.value ? '1スタック（最大 64 個）' : '1個'
      const perMinute = perMinuteOf(ticks) * (bulk.value ? STACK_SIZE : 1)
      return [
        createNumber({
          label,
          value: resolved(`${ticksText(ticks)}で${unit}。${formatRate(perMinute)} 個/分`, weakerSource(rotation.source, bulk.source)),
        }, ['TP-PRESS-TIME']),
      ]
    }
    case 'deployer': {
      const ticks = deployerCycleTicks(rpm)!
      return [createNumber({ label, value: resolved(`${ticksText(ticks)}で1回。${formatRate(perMinuteOf(ticks))} 回/分`, rotation.source) }, ['TP-DEPLOYER-TIME'])]
    }
    case 'mechanical_mixer': {
      // レシピは2つ下のバサンの中身で決まる
      const basin = env.bp.blockEntityAt([pos[0], pos[1] - 2, pos[2]])
      const basinPos: Vec3 = [pos[0], pos[1] - 2, pos[2]]
      // 届く物で材料が全部そろうなら、物の通り道が選んだレシピ（TP-BASIN-SUPPLIED）
      const recipe = env.pathSteps?.(basinPos)[0] ?? recipeFor('mixing', itemsFor([basinPos], () => [...findItemIds(basin), ...findItemIds(be)], env), pos, env)
      const ticks = mixerCycleTicks(rpm, recipe.duration.value)!
      const repeat = mixerRepeatTicks(rpm, recipe.duration.value)!
      return [
        createNumber({
          label,
          value: resolved(
            `${ticksText(ticks)}で1回。材料が続けば ${ticksText(repeat)}ごとに1回、${formatRate(perMinuteOf(repeat))} 回/分`,
            weakerSource(rotation.source, recipe.duration.source),
          ),
        }, ['TP-MIXER-TIME', ...recipeTimeRules(recipe)]),
        recipeItem(recipe),
      ]
    }
    case 'millstone': {
      const recipe = recipeFor('milling', itemsFor([pos], () => findItemIds(be), env), pos, env)
      const ticks = millstoneTicks(rpm, recipe.duration.value)!
      return [
        createNumber({
          label,
          value: resolved(
            `${ticksText(ticks)}で1個。${formatRate(perMinuteOf(ticks))} 個/分`,
            weakerSource(rotation.source, recipe.duration.source),
          ),
        }, ['TP-MILLSTONE-TIME', ...recipeTimeRules(recipe)]),
        recipeItem(recipe),
      ]
    }
    case 'crushing_wheel': {
      // 中身は2つのホイールの間（隣の crushing_wheel_controller）にある
      const items = [...findItemIds(be)]
      const controllers: Vec3[] = []
      for (const d of NEIGHBORS) {
        const p: Vec3 = [pos[0] + d[0], pos[1] + d[1], pos[2] + d[2]]
        if (env.bp.get(p)?.id.toString() === 'create:crushing_wheel_controller') {
          controllers.push(p)
          items.push(...findItemIds(env.bp.blockEntityAt(p)))
        }
      }
      const recipe = recipeFor('crushing', itemsFor(controllers, () => items, env), pos, env)
      const item = stackItem(label, crushingTicks(rpm, recipe.duration.value, 1)!, crushingTicks(rpm, recipe.duration.value, STACK_SIZE)!, rotation.source, recipe)
      return [createNumber(item, ['TP-CRUSHING-TIME', ...recipeTimeRules(recipe)]), recipeItem(recipe)]
    }
    case 'mechanical_saw': {
      // 届く物が組み立て工程の途中の物だけなら、使った段のレシピの処理時間（TP-SEQ-STEP）
      const step = (env.pathItems?.(pos) ?? []).length === 0 ? env.pathSteps?.(pos)[0] : undefined
      const recipe = step ?? recipeFor('cutting', itemsFor([pos], () => findItemIds(be), env), pos, env)
      const item = stackItem(label, sawTicks(rpm, recipe.duration.value, 1)!, sawTicks(rpm, recipe.duration.value, STACK_SIZE)!, rotation.source, recipe)
      return [createNumber(item, ['TP-SAW-TIME', ...recipeTimeRules(recipe)]), recipeItem(recipe)]
    }
    /* v8 ignore next -- KINETIC_THROUGHPUT_BLOCKS のブロックは、どれも上の case にある */
    default:
      return []
  }
}

/** 回らないブロック（ファンネル・シュート）の輸送量。関係しないブロックなら null */
export function staticThroughputValues(pos: Vec3, id: string, env: ThroughputEnv): CalcSummaryItem[] | null {
  const path = createPath(id)
  if (path === 'andesite_funnel' || path === 'brass_funnel') {
    const amount = funnelAmount(path, env.bp.blockEntityAt(pos))
    const timer = env.values.extractionTimer()
    const perSecond = funnelItemsPerSecond(amount.value, timer.value)
    return [
      createNumber({
        label: '輸送量',
        value: resolved(
          `${formatRate(perSecond)} 個/秒（入れ物から取り出すとき。${formatNumber(funnelTicks(timer.value))} tick ごとに ${formatNumber(amount.value)} 個）`,
          weakerSource(amount.source, timer.source),
        ),
      }, ['TP-FUNNEL-RATE']),
    ]
  }
  if (path === 'chute' || path === 'smart_chute') {
    const fan = [1, -1].some((dy) => env.bp.get([pos[0], pos[1] + dy, pos[2]])?.id.toString() === 'create:encased_fan')
    if (fan) env.log.add('シュートに扇風機がつながっているが、風は計算せず、重力で落ちる速さで出した', pos)
    return [
      createNumber({
        label: '輸送量',
        value: resolved(
          `${formatNumber(CHUTE_GRAVITY_SPEED)} マス/秒（重力で落ちるとき。1個ずつ ${formatRate(CHUTE_GRAVITY_SPEED)} 個/秒、64 個ずつ ${formatRate(CHUTE_GRAVITY_SPEED * STACK_SIZE)} 個/秒）`,
          fan ? 'assumed' : 'builtin',
        ),
      }, ['TP-CHUTE-RATE']),
    ]
  }
  return null
}

/** 輸送量・処理時間を出す回るブロック */
const KINETIC_THROUGHPUT_BLOCKS = new Set([
  'belt',
  'mechanical_arm',
  'mechanical_press',
  'mechanical_mixer',
  'millstone',
  'crushing_wheel',
  'mechanical_saw',
  'deployer',
])
const TRANSPORT_BLOCKS = new Set(['belt', 'mechanical_arm'])

const NEIGHBORS: readonly Vec3[] = [
  [1, 0, 0],
  [-1, 0, 0],
  [0, 1, 0],
  [0, -1, 0],
  [0, 0, 1],
  [0, 0, -1],
]

/** レシピを決める物。物の通り道で positions のどれかに届く物があればそれ、なければ生データの物 */
function itemsFor(positions: readonly Vec3[], fromNbt: () => string[], env: ThroughputEnv): string[] {
  const arrived = new Set<string>()
  for (const p of positions) for (const item of env.pathItems?.(p) ?? []) arrived.add(item)
  return arrived.size > 0 ? [...arrived] : fromNbt()
}

function recipeFor(type: CreateRecipeKind, items: readonly string[], pos: Vec3, env: ThroughputEnv): RecipeChoice {
  const choice = chooseRecipe(type, items, env.recipes, undefined, env.values.recipeSettings())
  if (choice.assumption) env.log.add(choice.assumption, pos)
  if (env.recipes?.scriptsChangeRecipes) {
    env.log.add('KubeJS のスクリプトがレシピを変えているが、スクリプトのレシピは読めないので、処理時間に入れていない')
  }
  return choice
}

/** 処理時間を Modpack のレシピから読んだときに使った規則 */
function recipeTimeRules(recipe: RecipeChoice): readonly string[] {
  return recipe.duration.source === 'modpack' ? ['TP-RECIPE-TIME-FIELD', 'TP-KJS-PROCESSING-TIME', 'TP-KJS-TIME'] : []
}

function recipeItem(recipe: RecipeChoice): CalcSummaryItem {
  return { label: 'レシピ', value: resolved(recipe.text, recipe.duration.source) }
}

/** 1個ずつと 64 個まとめての処理時間（粉砕ホイール・ソー） */
function stackItem(label: string, one: number, stack: number, rpmSource: Provenance, recipe: RecipeChoice): CalcSummaryItem {
  return {
    label,
    value: resolved(
      `1個なら ${ticksText(one)}（${formatRate(perMinuteOf(one))} 個/分）、64 個まとめてなら ${ticksText(stack)}（${formatRate(perMinuteOf(stack) * STACK_SIZE)} 個/分）`,
      weakerSource(rpmSource, recipe.duration.source),
    ),
  }
}

/** 「30 tick（1.5 秒）」 */
function ticksText(ticks: number): string {
  return `${formatNumber(ticks)} tick（${seconds(ticks)} 秒）`
}

function seconds(ticks: number): string {
  return formatNumber(ticks / TICKS_PER_SECOND)
}

/** 1回が ticks のとき、1分の回数 */
export function perMinuteOf(ticks: number): number {
  return (60 * TICKS_PER_SECOND) / ticks
}

/** 個数の速さ。10 以上は整数、それより小さいと小数2桁まで */
export function formatRate(value: number): string {
  return formatNumber(value >= 10 ? Math.round(value) : value)
}

/** ⌊log2(n)⌋（Minecraft の Mth.log2）。n が 0 以下なら 0 */
function floorLog2(n: number): number {
  return n <= 0 ? 0 : Math.floor(Math.log2(n))
}

function clamp(v: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, v))
}

/** 浮動小数の誤差（1024 / 64 が 16.000001 になるなど）で1つ多くならないようにする切り上げ */
function ceil(v: number): number {
  return Math.ceil(v - 1e-9)
}
