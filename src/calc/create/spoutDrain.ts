// スパウトとアイテムドレイン（docs/create-throughput.md「スパウト」「アイテムドレイン」。#235）。
// スパウトの液体を決め（TP-SPOUT-FLUID。ポンプ TP-SPOUT-PUMP、バルブ TP-SPOUT-VALVE、ホースプーリー TP-SPOUT-HOSE-PULLEY）、液体を入れた物・抜いた物を決める。

import type { BlockState } from '../../domain/blockState'
import type { Blueprint } from '../../domain/blueprint'
import { DIRECTIONS, directionVector, isDirection, oppositeDirection, type Direction } from '../../domain/direction'
import type { NbtCompound, RawNbt } from '../../domain/nbt'
import { addVec3, type Vec3 } from '../../domain/vec3'
import type { ProcessingRecipe, RecipeBook } from '../../io/modpack/recipes'
import { recipeTypeId, recipesOfKind, type CreateRecipeKind } from './createRecipeTypes'
import { nbtBoolean, nbtCompound, nbtNumber, nbtPos, nbtString } from '../nbtValues'
import { resolved } from '../provenance'
import { recipeAccepts, type RecipeChoice } from './createThroughput'
import { AXES, clockwise, directionAxis } from './kineticBlocks'

/** スパウトが液体を入れる時間、ドレインが液体を抜く時間（tick。`FILLING_TIME`） */
export const FILLING_TICKS = 20
const EMPTY_FLUIDS = new Set(['minecraft:empty', ''])
const AIR_IDS = new Set(['minecraft:air', 'minecraft:cave_air', 'minecraft:void_air'])

/** 流れる液体を水源の ID にする（`minecraft:flowing_water` → `minecraft:water`） */
export function stillFluid(id: string): string {
  return id.replace(/:flowing_/, ':')
}

/** 生データのタンクの液体と量 */
interface TankContent {
  readonly fluid: string
  /**
   * 量（1.18 は `Amount`、1.21 は `amount`）。なければ null。
   * 単位は保存したままの数：Forge は mB、Fabric は droplet（1 mB = 81）。レシピの量も同じ単位で書かれているので、そのまま比べる
   */
  readonly amount: number | null
}

/**
 * 液体の入れ物（`TankContent`・ホースプーリーの `Tank` など）の液体の ID。
 * Forge は `FluidName`（1.21 は `id`）、Fabric は `Variant` の `fluid`。なければ null
 */
export function savedFluidName(c: NbtCompound | null): string | null {
  return nbtString(c, 'FluidName') ?? nbtString(c, 'id') ?? nbtString(nbtCompound(c, 'Variant'), 'fluid')
}

/** 生データのタンクの液体（`Tanks`・`InputTanks`・`OutputTanks` の `TankContent`、または `TankContent`）。空なら null */
export function tankFluid(be: RawNbt | null): string | null {
  return tankContent(be)?.fluid ?? null
}

/** 生データのタンクの液体と量（#282）。空なら null */
function tankContent(be: RawNbt | null): TankContent | null {
  if (!be) return null
  const fromContent = (c: NbtCompound | null): TankContent | null => {
    const name = savedFluidName(c)
    if (name === null || EMPTY_FLUIDS.has(name)) return null
    return { fluid: stillFluid(name), amount: nbtNumber(c, 'Amount') ?? nbtNumber(c, 'amount') }
  }
  const direct = fromContent(nbtCompound(be, 'TankContent'))
  if (direct) return direct
  for (const key of ['Tanks', 'InputTanks', 'OutputTanks']) {
    const list = be.value.get(key)
    if (list?.type !== 'list') continue
    for (const t of list.value) {
      if (t.type !== 'compound') continue
      const f = fromContent(nbtCompound(t, 'TankContent'))
      if (f) return f
    }
  }
  return null
}

/** 回るブロック（バルブ・ポンプ）の回転数（回転の計算の結果）。分からなければ null */
export type KineticSpeed = (pos: Vec3) => number | null

/** ポンプが圧力を届ける距離（`mechanicalPumpRange`。TP-SPOUT-PUMP） */
export const PUMP_RANGE = 16
/** ホースプーリーが液体を吸う深さ（`hosePulleyRange`。TP-SPOUT-HOSE-PULLEY） */
export const HOSE_PULLEY_RANGE = 128

/**
 * 液体のバルブが開いているか（TP-SPOUT-VALVE）。回転数が正なら開く。回転数が分からなければ、保存された `enabled`
 */
function valveOpen(state: BlockState, pos: Vec3, speed: KineticSpeed | undefined): boolean {
  const rpm = speed ? speed(pos) : null
  return rpm === null ? state.properties.enabled === 'true' : rpm > 0
}

/** ポンプが押す向き（TP-SPOUT-PUMP）。生データに `Reversed=true` が残る古いポンプは `facing` の反対。向きがなければ null */
function pumpFront(state: BlockState, be: RawNbt | null): Direction | null {
  const facing = state.properties.facing
  if (!facing || !isDirection(facing)) return null
  return nbtBoolean(be, 'Reversed') === true ? oppositeDirection(facing) : facing
}

/** 管（ポンプを除く）が、その面でつながるか。管でなければ null */
function pipeOpenFaces(state: BlockState, pos: Vec3, speed: KineticSpeed | undefined): Direction[] | null {
  const id = state.id.toString()
  const p = state.properties
  if (id === 'create:fluid_pipe' || id === 'create:encased_fluid_pipe') {
    return DIRECTIONS.filter((d) => p[d] === 'true')
  }
  if (id === 'create:glass_fluid_pipe') {
    const axis = p.axis
    return DIRECTIONS.filter((d) => directionAxis(d) === axis)
  }
  if (id === 'create:fluid_valve') {
    // 管の軸は facing の軸を除いた2つのうち、axis_along_first=false なら1つ目、true なら2つ目（FluidValveBlock.getPipeAxis）
    const facing = p.facing
    if (!facing || !isDirection(facing) || !valveOpen(state, pos, speed)) return []
    const pipeAxis = AXES.filter((a) => a !== directionAxis(facing))[p.axis_along_first === 'true' ? 1 : 0]
    return DIRECTIONS.filter((d) => directionAxis(d) === pipeAxis)
  }
  return null
}

/** 管の口の先のブロックにある液体（TP-SPOUT-FLUID の出どころ）。entered はそのブロックに入る向き。なければ null */
function fluidAt(bp: Blueprint, pos: Vec3, entered: Direction): string | null {
  const s = bp.get(pos)
  if (!s) return null
  const id = s.id.toString()
  if (id === 'create:hose_pulley') return hosePulleyFluid(bp, pos, s, entered)
  const own = worldFluid(s)
  if (own) return own
  if (id === 'minecraft:water_cauldron') return 'minecraft:water'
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
 * 生データの `Tank` の液体、空なら真下の空気でない最初のブロックの液体の水源
 */
function hosePulleyFluid(bp: Blueprint, pos: Vec3, s: BlockState, entered: Direction): string | null {
  const facing = s.properties.facing
  if (!facing || !isDirection(facing) || clockwise(facing) !== entered) return null
  const tank = nbtCompound(bp.blockEntityAt(pos), 'Tank')
  const name = savedFluidName(tank) ?? nbtString(nbtCompound(tank, 'Fluid'), 'id')
  if (name !== null && !EMPTY_FLUIDS.has(name)) return stillFluid(name)
  for (let depth = 1; depth <= HOSE_PULLEY_RANGE; depth++) {
    const below = bp.get([pos[0], pos[1] - depth, pos[2]])
    if (below && !AIR_IDS.has(below.id.toString())) return worldFluid(below)
  }
  return null
}

/** 管をたどる途中の、液体の届き方。'spout' はまだポンプを通っていない、'pumped' は回っているポンプで送られる、'dead' は送られない */
type Reach = 'spout' | 'pumped' | 'dead'

/** 管の先で見つけた液体が送られない理由 */
export type BlockedReason = 'no-pump' | 'stopped' | 'reversed' | 'too-far'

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
}

const REASON_ORDER: readonly BlockedReason[] = ['no-pump', 'stopped', 'reversed', 'too-far']

/** 送られない理由の文 */
export const BLOCKED_REASON_TEXT: Readonly<Record<BlockedReason, string>> = {
  'no-pump': 'ポンプがない',
  stopped: 'ポンプが止まっている',
  reversed: 'ポンプがスパウトと逆の向きに押す',
  'too-far': `ポンプから ${PUMP_RANGE} ブロックより遠い`,
}

/** スパウトが管とつながる面（上と横） */
const SPOUT_FACES: readonly Direction[] = DIRECTIONS.filter((d) => d !== 'down')

/**
 * スパウトの液体を決める（TP-SPOUT-FLUID）。生データのタンクの液体、なければ上と横につながった管をたどり、
 * 回っているポンプがスパウトへ送る液体（TP-SPOUT-PUMP）。speed はバルブとポンプの回転数（TP-SPOUT-VALVE）。
 * faces は管とつながる面（ベイスンは全部の面。TP-BASIN-FLUID）
 */
export function spoutFluid(bp: Blueprint, pos: Vec3, speed?: KineticSpeed, faces: readonly Direction[] = SPOUT_FACES): SpoutFluid {
  const found = new Set<string>()
  const dead = new Set<string>()
  const reasons = new Set<BlockedReason>()
  const assumedPumps: Vec3[] = []
  let offEdge = false
  // 位置と届き方ごとに、ポンプ（かスパウト）からの一番近い距離。近くなったときだけたどり直すので、設計図の大きさで終わる
  const best = new Map<string, number>([[`${key(pos)}|spout`, 0]])
  const queue: { readonly pos: Vec3; readonly faces: readonly Direction[]; readonly reach: Reach; readonly dist: number; readonly came: Direction }[] = []
  const push = (at: Vec3, came: Direction, faces: readonly Direction[], reach: Reach, dist: number): void => {
    const k = `${key(at)}|${reach}`
    const before = best.get(k)
    if (before !== undefined && before <= dist) return
    best.set(k, dist)
    queue.push({ pos: at, faces, reach, dist, came })
  }
  const visit = (from: Vec3, dir: Direction, reach: Reach, dist: number): void => {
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
      if (reach === 'dead') return push(next, dir, [dir], 'dead', 0)
      if (front === dir) {
        reasons.add('reversed')
        return push(next, dir, [dir], 'dead', 0)
      }
      const rpm = speed ? speed(next) : null
      if (rpm === 0) {
        reasons.add('stopped')
        return push(next, dir, [dir], 'dead', 0)
      }
      if (rpm === null) assumedPumps.push(next)
      return push(next, dir, [dir], 'pumped', 0)
    }
    const faces = s ? pipeOpenFaces(s, next, speed) : null
    if (faces) {
      if (!faces.includes(oppositeDirection(dir))) return
      // 管はポンプ（かスパウト）から 15 ブロック目まで。口（出どころ・ポンプ）は 16 ブロック目まで届く
      if (reach === 'dead' || d < PUMP_RANGE) return push(next, dir, faces, reach, d)
      reasons.add('too-far')
      return push(next, dir, faces, 'dead', d)
    }
    const f = fluidAt(bp, next, dir)
    if (!f) return
    if (reach === 'pumped') found.add(f)
    else {
      dead.add(f)
      if (reach === 'spout') reasons.add('no-pump')
    }
  }
  for (const d of faces) visit(pos, d, 'spout', 0)
  for (let node = queue.shift(); node; node = queue.shift()) {
    // 来た面へは戻らない
    for (const d of node.faces) if (d !== oppositeDirection(node.came)) visit(node.pos, d, node.reach, node.dist)
  }
  const candidates = [...found].sort()
  const rest = {
    candidates,
    blocked: [...dead].filter((f) => !found.has(f)).sort(),
    reasons: REASON_ORDER.filter((r) => reasons.has(r)),
    offEdge,
    assumedPumps,
  }
  const be = bp.blockEntityAt(pos)
  const own = tankContent(be)
  if (own) return { fluid: own.fluid, from: 'tank', amount: own.amount, ...rest }
  if (candidates.length > 0) return { fluid: candidates[0]!, from: 'pipe', amount: null, ...rest }
  return { fluid: null, from: be ? 'empty' : 'unknown', amount: null, ...rest }
}

/**
 * アイテムドレインのタンクから液体を抜く管があるか（TP-JAM-DRAIN）。上以外の面の隣が、ドレインの側につながる管
 * （液体の管・開いたバルブ）か、軸がドレインを向くポンプなら抜ける
 */
export function drainHasOutlet(bp: Blueprint, pos: Vec3, speed?: KineticSpeed): boolean {
  return DIRECTIONS.some((d) => {
    if (d === 'up') return false
    const next = addVec3(pos, directionVector(d))
    const s = bp.get(next)
    if (!s) return false
    if (s.id.toString() === 'create:mechanical_pump') {
      const front = pumpFront(s, bp.blockEntityAt(next))
      return front !== null && directionAxis(front) === directionAxis(d)
    }
    const faces = pipeOpenFaces(s, next, speed)
    return faces !== null && faces.includes(oppositeDirection(d))
  })
}

/** 生データの `InputTanks` の液体（ベイスンの入れる側のタンク。TP-BASIN-FLUID）。名前順 */
export function inputTankFluids(be: RawNbt | null): string[] {
  const list = be?.value.get('InputTanks')
  if (list?.type !== 'list') return []
  const found = new Set<string>()
  for (const t of list.value) {
    if (t.type !== 'compound') continue
    const name = savedFluidName(nbtCompound(t, 'TankContent'))
    if (name !== null && !EMPTY_FLUIDS.has(name)) found.add(stillFluid(name))
  }
  return [...found].sort()
}

function key(p: Vec3): string {
  return `${p[0]},${p[1]},${p[2]}`
}

/** 液体がレシピの液体の材料に合うか（TP-SPOUT の液体のタグ） */
export function fluidAccepts(recipe: ProcessingRecipe, fluid: string): boolean {
  const f = stillFluid(fluid)
  if ((recipe.fluids ?? []).some((x) => stillFluid(x) === f)) return true
  const path = f.slice(f.indexOf(':') + 1)
  return (recipe.fluidTags ?? []).some((tag) => {
    if (tag === 'minecraft:water' || tag === 'minecraft:lava') return tag === f
    const name = tag.slice(tag.indexOf(':') + 1)
    return name.slice(name.lastIndexOf('/') + 1) === path
  })
}

/** 液体を入れる・抜く処理1回分 */
export interface FluidProcess {
  readonly type: CreateRecipeKind
  readonly choice: RecipeChoice
  /** できる物（レシピのもの、または Create の決まりで作ったもの） */
  readonly recipe: ProcessingRecipe
  /** 仮定に載せる文（なければ null） */
  readonly assumption: string | null
}

/** レシピの ID の名前順（まとめたレシピの ID は重ならない） */
function byId(a: ProcessingRecipe, b: ProcessingRecipe): number {
  return a.id < b.id ? -1 : 1
}

function fromRecipes(
  type: 'filling' | 'emptying',
  matches: ProcessingRecipe[],
  item: string,
  machine: string,
): FluidProcess | null {
  const match = matches.sort(byId)[0]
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
    },
    assumption:
      matches.length > 1 ? `${machine}の材料 ${item} に合うレシピが ${matches.length} つあるので、ID の名前順で最初の ${match.id} を使った` : null,
  }
}

/** Create の決まり（GenericItemFilling・GenericItemEmptying）で作る処理 */
function generic(type: 'filling' | 'emptying', item: string, result: string, rule: string, assumption: string | null): FluidProcess {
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
  }
}

/**
 * スパウトで液体を入れられる物か（TP-JAM-SPOUT。`FillingBySpout.canItemBeFilled`）：`create:filling` のレシピの材料、
 * バケツ、ガラス瓶。Modpack のレシピがなく、バケツでもガラス瓶でもなければ、分からないので null
 */
export function canBeFilled(item: string, book: RecipeBook | null): boolean | null {
  if (item === 'minecraft:bucket' || item === 'minecraft:glass_bottle') return true
  if (!book) return null
  return recipesOfKind(book, 'filling').some((r) => recipeAccepts(r, item, book))
}

/** スパウトが1回に入れる液体の量（レシピの液体の材料の amount）。分からなければ null（TP-JAM-SPOUT） */
export function requiredFluidAmount(proc: FluidProcess): number | null {
  return proc.recipe.fluidAmount ?? null
}

/** スパウトで液体を入れた物（TP-SPOUT）。入れられなければ null */
export function fillItem(item: string, fluid: string, book: RecipeBook | null): FluidProcess | null {
  const f = stillFluid(fluid)
  const recipes = recipesOfKind(book, 'filling').filter((r) => recipeAccepts(r, item, book) && fluidAccepts(r, f))
  const fromRecipe = fromRecipes('filling', recipes, item, 'スパウト')
  if (fromRecipe) return fromRecipe
  if (item === 'minecraft:bucket') {
    if (f === 'minecraft:water' || f === 'minecraft:lava') return generic('filling', item, `${f}_bucket`, 'バケツに液体を入れる', null)
    return generic('filling', item, `${f}_bucket`, 'バケツに液体を入れる', `${f} のバケツを ${f}_bucket とした`)
  }
  if (item === 'minecraft:glass_bottle' && f === 'minecraft:water') {
    return generic('filling', item, 'minecraft:potion', '瓶に水を入れる', null)
  }
  return null
}

const POTIONS = new Set(['minecraft:potion', 'minecraft:splash_potion', 'minecraft:lingering_potion'])

/** アイテムドレインで液体を抜いた物（TP-ITEM-DRAIN）。抜けなければ null */
export function emptyItem(item: string, book: RecipeBook | null): FluidProcess | null {
  if (POTIONS.has(item)) return generic('emptying', item, 'minecraft:glass_bottle', 'ポーションを抜く', null)
  const recipes = recipesOfKind(book, 'emptying').filter((r) => recipeAccepts(r, item, book))
  const fromRecipe = fromRecipes('emptying', recipes, item, 'アイテムドレイン')
  if (fromRecipe) return fromRecipe
  if (item.endsWith('_bucket') && item !== 'minecraft:bucket' && item !== 'minecraft:powder_snow_bucket') {
    return generic('emptying', item, 'minecraft:bucket', 'バケツの液体を抜く', null)
  }
  return null
}
