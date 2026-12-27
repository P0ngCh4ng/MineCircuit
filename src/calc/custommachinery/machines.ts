// 設計図の中の Custom Machinery の機械と、使えるレシピ（docs/custom-machinery.md。#363）。
// 応力の表（machineKinetics.ts）と計算プラグイン（customMachineryPlugin.ts）が同じものを使う。

import type { Blueprint } from '../../domain/blueprint'
import { DIRECTIONS, isDirection, oppositeDirection, type Direction } from '../../domain/direction'
import type { RawNbt } from '../../domain/nbt'
import type { Vec3 } from '../../domain/vec3'
import { parseLenientJson } from '../../io/modpack/jarScanner'
import type { ProcessingRecipe, RecipeBook } from '../../io/modpack/recipes'
import type { CalcModpack } from '../calcPlugin'
import { nbtString } from '../nbtValues'
import { readMachineRecipe, type MachineRecipeSpec, type MachineStress } from './machineRecipe'
import {
  countBlocks,
  parseIngredient,
  structureMismatches,
  type BlockTags,
  type MachineSurroundings,
  type StructureMismatch,
} from './machineStructure'

export const CM_NAMESPACE = 'custommachinery'
/** 機械のブロック。どの機械かは生データの `machineID` で決まる */
export const MACHINE_BLOCK = 'custommachinery:custom_machine_block'

/** 機械を Create の回転につなぐ Mod（Custom Machinery Create）の ID */
export const KINETIC_MOD = 'custommachinerycreate'

/** 回転のつながる機械の設定（Custom Machinery Create の `contraption`） */
export interface MachineContraption {
  /** 止まっているときの消費（SU/RPM） */
  readonly baseImpact: number
  /** 面ごとの、軸がつながるか。機械の向きから見た面 */
  readonly sides: Readonly<Record<RelativeSide, boolean>>
}

export type RelativeSide = 'top' | 'bottom' | 'front' | 'back' | 'left' | 'right'
const RELATIVE_SIDES: readonly RelativeSide[] = ['top', 'bottom', 'front', 'back', 'left', 'right']

/** 機械の定義のうち、計算に使うもの */
export interface MachineDefinition {
  readonly contraption: MachineContraption | null
}

/** 設計図の中の機械1台 */
export interface Machine {
  readonly pos: Vec3
  /** 機械の ID。生データになければ null */
  readonly id: string | null
  readonly facing: Direction
  readonly be: RawNbt | null
  /** 定義。Modpack になければ null */
  readonly definition: MachineDefinition | null
  /** この機械のレシピ。ゲームが試す順 */
  readonly recipes: readonly MachineRecipeSpec[]
}

/** 計算1回分の機械 */
export interface MachineSet {
  readonly machines: readonly Machine[]
  /** 機械の周りの条件を調べる（結果は覚える） */
  check(machine: Machine): MachineCheck
  /** レシピの本（読めなければ null） */
  readonly book: RecipeBook | null
}

/** 条件に合わなかったこと */
export interface RecipeProblem {
  readonly recipe: MachineRecipeSpec
  readonly mismatches: readonly StructureMismatch[]
  /** 満たしていないブロックの数の条件（文）と、その範囲 */
  readonly blocks: readonly { readonly message: string; readonly positions: readonly Vec3[] }[]
}

/** 周りの条件を調べた結果 */
export interface MachineCheck {
  /** 周りの形とブロックの条件に合うレシピ。ゲームが試す順 */
  readonly usable: readonly MachineRecipeSpec[]
  /** 合うレシピがないとき、一番惜しいもの */
  readonly closest: RecipeProblem | null
}

function record(value: unknown): Readonly<Record<string, unknown>> | null {
  return typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : null
}

/** 回転のつながる設定を書いていない機械。どの面もつながる */
const DEFAULT_CONTRAPTION: MachineContraption = {
  baseImpact: 0,
  sides: Object.fromEntries(RELATIVE_SIDES.map((s) => [s, true])) as Record<RelativeSide, boolean>,
}

/**
 * 機械の定義の JSON を読む（CM-DEFINITION・CM-STRESS-SIDES）。読めなければ null。
 * kinetic は、回転のつながる機械を足す Mod（Custom Machinery Create）が入っているか。入っていれば、設定を書いていない機械もつながる
 */
export function readMachineDefinition(text: string, kinetic: boolean): MachineDefinition | null {
  let json: Readonly<Record<string, unknown>> | null
  try {
    json = record(parseLenientJson(text))
  } catch {
    return null
  }
  if (!json) return null
  const components = Array.isArray(json.components) ? json.components.map(record) : []
  const found = components.find((c) => c?.type === 'custommachinery:contraption' || c?.type === 'contraption')
  if (!kinetic || !found) return { contraption: kinetic ? DEFAULT_CONTRAPTION : null }
  const config = record(found.config)
  const mode = (side: string): boolean | null => {
    const value = config?.[side]
    return typeof value === 'string' ? value.toLowerCase() !== 'none' : null
  }
  // 書いていない面は default、default もなければつながる
  const fallback = mode('default') ?? true
  const sides = Object.fromEntries(RELATIVE_SIDES.map((s) => [s, mode(s) ?? fallback])) as Record<RelativeSide, boolean>
  return { contraption: { baseImpact: typeof found.stress_impact === 'number' ? found.stress_impact : 0, sides } }
}

/** 時計回りに隣の水平の向き */
const CLOCKWISE: Readonly<Partial<Record<Direction, Direction>>> = { north: 'east', east: 'south', south: 'west', west: 'north' }

/** 機械の向きから見た面（CM-STRESS-SIDES）。左は、機械の正面の向きから時計回りの面 */
export function relativeSide(facing: Direction, face: Direction): RelativeSide {
  if (face === 'up') return 'top'
  if (face === 'down') return 'bottom'
  if (face === facing) return 'front'
  if (face === oppositeDirection(facing)) return 'back'
  return face === CLOCKWISE[facing] ? 'left' : 'right'
}

/** 軸がつながる面 */
export function shaftFaces(contraption: MachineContraption, facing: Direction): Direction[] {
  return DIRECTIONS.filter((face) => contraption.sides[relativeSide(facing, face)])
}

/** 機械の定義のファイル（CM-DEFINITION）。`kubejs/data/` と、フォルダの `datapacks/`。後のものを使う */
async function loadDefinition(pack: CalcModpack, id: string, dataPacks: readonly string[], kinetic: boolean): Promise<MachineDefinition | null> {
  const colon = id.indexOf(':')
  const file = `data/${id.slice(0, colon)}/machines/${id.slice(colon + 1)}.json`
  let found: MachineDefinition | null = null
  for (const root of ['kubejs/', ...dataPacks.map((d) => `datapacks/${d}`)]) {
    const text = await pack.config(`${root}${file}`)
    if (text !== null) found = readMachineDefinition(text, kinetic) ?? found
  }
  return found
}

async function listDataPacks(pack: CalcModpack): Promise<string[]> {
  try {
    return ((await pack.list?.('datapacks/')) ?? []).filter((n) => n.endsWith('/')).sort()
  } catch {
    // datapacks/ がない Modpack もある
    return []
  }
}

async function loadBook(pack: CalcModpack | null): Promise<RecipeBook | null> {
  try {
    return (await pack?.recipeBook?.()) ?? null
  } catch {
    return null
  }
}

/**
 * `#` 付きのタグを読めない版（1.18.2 の Custom Machinery）でのレシピ（CM-INGREDIENT）。
 * 周りの形に使うとレシピごと読まず（null）、ブロックの条件のフィルターに使うとその項目だけを飛ばす
 */
function withoutHashTags(r: MachineRecipeSpec): MachineRecipeSpec | null {
  if (r.structures.some((s) => Object.values(s.keys).some((k) => k.startsWith('#')))) return null
  return { ...r, blocks: r.blocks.map((b) => ({ ...b, filter: b.filter.filter((f) => !f.startsWith('#')) })) }
}

/** 機械の ID → レシピ。優先度の大きい順（CM-RECIPE-ORDER）。同じなら本の並び */
function recipesByMachine(book: RecipeBook | null): Map<string, MachineRecipeSpec[]> {
  const list = (book?.recipes ?? []).filter((r): r is ProcessingRecipe & { machine: NonNullable<ProcessingRecipe['machine']> } => r.machine !== undefined)
  const out = new Map<string, MachineRecipeSpec[]>()
  for (const r of [...list].sort((a, b) => b.machine.priority - a.machine.priority)) {
    const spec = readMachineRecipe(r)!
    const usable = book?.order?.minecraft === '1.18.2' ? withoutHashTags(spec) : spec
    if (usable) out.set(r.machine.id, [...(out.get(r.machine.id) ?? []), usable])
  }
  return out
}

const KEY = (p: Vec3) => p.join(',')

/** 設計図の機械を集め、定義とレシピを読む */
export async function loadMachines(bp: Blueprint, pack: CalcModpack | null): Promise<MachineSet> {
  const found: { pos: Vec3; id: string | null; facing: Direction; be: RawNbt | null }[] = []
  const ids = new Set<string>()
  for (const region of bp.regions) {
    const [ox, oy, oz] = region.offset
    region.forEachBlock((x, y, z, state) => {
      ids.add(state.id.toString())
      if (state.id.toString() !== MACHINE_BLOCK) return
      const pos: Vec3 = [x + ox, y + oy, z + oz]
      const be = bp.blockEntityAt(pos)
      const facing = state.properties.facing ?? 'north'
      const id = nbtString(be, 'machineID')
      found.push({ pos, id: id?.includes(':') ? id : null, facing: isDirection(facing) ? facing : 'north', be })
    })
  }
  const book = found.length > 0 ? await loadBook(pack) : null
  const recipes = recipesByMachine(book)
  const definitions = new Map<string, MachineDefinition | null>()
  if (pack) {
    const dataPacks = await listDataPacks(pack)
    const kinetic = pack.modIds?.().includes(KINETIC_MOD) ?? false
    for (const { id } of found) {
      if (id !== null && !definitions.has(id)) definitions.set(id, await loadDefinition(pack, id, dataPacks, kinetic))
    }
  }
  const machines = found.map((m) => ({
    ...m,
    definition: (m.id === null ? null : definitions.get(m.id)) ?? null,
    recipes: (m.id === null ? null : recipes.get(m.id)) ?? [],
  }))

  const tags: BlockTags = book?.blockTags ?? {}
  // ブロックの一覧は持たないので、設計図かタグの中にある ID をブロックとみなす（CM-INGREDIENT）
  for (const values of Object.values(tags)) for (const v of values) ids.add(v)
  const parsed = new Map<string, ReturnType<typeof parseIngredient>>()
  const parse = (text: string) => {
    const known = parsed.get(text) ?? parseIngredient(text, tags, (id) => ids.has(id))
    parsed.set(text, known)
    return known
  }
  // 上下にも向くブロックと機械のブロックは、形と一緒に回らない（CM-STRUCTURE）
  const turnsFacing = (id: string) => id !== MACHINE_BLOCK && !(pack?.facesVertically?.(id) ?? false)
  const checks = new Map<string, MachineCheck>()
  return {
    machines,
    book,
    check(machine) {
      const key = KEY(machine.pos)
      const known = checks.get(key) ?? checkMachine(machine, { bp, pos: machine.pos, facing: machine.facing, parse, turnsFacing })
      checks.set(key, known)
      return known
    },
  }
}

const COMPARATOR_TEXT = { '>>': 'より多く', '>=': '以上', '==': 'ちょうど', '<=': '以下', '<<': 'より少なく' } as const

function checkMachine(machine: Machine, around: MachineSurroundings): MachineCheck {
  // 同じ形・同じ条件のレシピが何百もあることがある（回転数ごとのレシピなど）ので、結果を覚える
  const cache = new Map<string, unknown>()
  const once = <T>(value: object, run: () => T): T => {
    const key = JSON.stringify(value)
    if (!cache.has(key)) cache.set(key, run())
    return cache.get(key) as T
  }
  const usable: MachineRecipeSpec[] = []
  let closest: RecipeProblem | null = null
  const score = (p: RecipeProblem) => p.mismatches.length + p.blocks.length
  for (const recipe of machine.recipes) {
    const mismatches = recipe.structures.flatMap((s) => once(s, () => structureMismatches(s, around)) ?? [])
    const blocks = recipe.blocks.flatMap((b) => {
      const r = once(b, () => countBlocks(b, around))
      const what = `${b.filter.join('・')}${b.whitelist ? '' : ' でないブロック'}`
      return r.ok ? [] : [{ message: `「${what}」が ${b.amount} 個${COMPARATOR_TEXT[b.comparator]}要りますが、${r.count} 個です`, positions: r.positions }]
    })
    if (mismatches.length + blocks.length === 0) {
      usable.push(recipe)
      continue
    }
    const problem: RecipeProblem = { recipe, mismatches, blocks }
    if (!closest || score(problem) < score(closest)) closest = problem
  }
  return { usable, closest: usable.length > 0 ? null : closest }
}

/** 動き続けるのに足りる回転数か（CM-STRESS-IN）。始めるとき（speedReached）と違い、要る回転数を切り捨てない */
export function speedKept(requires: MachineStress | null, rpm: number | null): boolean {
  return requires === null || Math.abs(rpm ?? 0) >= requires.speed
}

/** レシピを始められる回転数か（CM-STRESS-IN）。要る回転数は整数に切り捨てる */
export function speedReached(requires: MachineStress | null, rpm: number | null): boolean {
  return requires === null || Math.abs(rpm ?? 0) >= Math.trunc(requires.speed)
}
