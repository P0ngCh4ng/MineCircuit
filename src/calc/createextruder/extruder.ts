// Create Mechanical Extruder の押し出し機の規則（docs/create-mechanical-extruder.md。#494）。

import type { Blueprint } from '../../domain/blueprint'
import type { BlockState } from '../../domain/blockState'
import { directionAxis, DIRECTIONS, oppositeDirection, type Direction } from '../../domain/direction'
import type { RawNbt } from '../../domain/nbt'
import { directionVector } from '../../domain/direction'
import { addVec3, type Vec3 } from '../../domain/vec3'
import type { ProcessingRecipe, RecipeBook } from '../../io/modpack/recipes'
import type { CalcModpack } from '../calcPlugin'
import { nbtCompound, nbtNumber, nbtString } from '../nbtValues'
import { resolved, type Resolved } from '../provenance'
import { gameRecipeOrder } from '../recipeOrder'
import { parseTomlSubset } from '../tomlSubset'

export const EXTRUDER_NAMESPACE = 'create_mechanical_extruder'
export const EXTRUDER = `${EXTRUDER_NAMESPACE}:mechanical_extruder`
export const EXTRUDER_CONFIG = `config/${EXTRUDER_NAMESPACE}-common.toml`

/** 設定の内蔵の初期値（CX-CONFIG）。応力は SU/RPM、動きの長さは進みの量 */
const DEFAULT_IMPACT = 4
const DEFAULT_CYCLE = 200
/** 1 tick の進み。回転数が 0 のときの 1 から、512 のときの 60 まで（CX-CYCLE） */
const FASTEST_STEP = 60
const FASTEST_RPM = 512
/** できた物の枠に入る数 */
export const FULL_STACK = 64

export interface ExtruderConfig {
  readonly impact: Resolved<number>
  readonly cycle: number
}

export async function loadExtruderConfig(pack: CalcModpack | null): Promise<ExtruderConfig> {
  const text = (await pack?.config(EXTRUDER_CONFIG)) ?? null
  const values = parseTomlSubset(text ?? '')
  const impact = values.get('mechanical_extruder.stressImpact')
  const cycle = values.get('mechanical_extruder.cycle')
  return {
    impact: typeof impact === 'number' ? resolved(impact, 'modpack') : resolved(DEFAULT_IMPACT, 'builtin'),
    cycle: typeof cycle === 'number' ? cycle : DEFAULT_CYCLE,
  }
}

/** 正面の向き。保存されていなければ北 */
export const facingOf = (state: BlockState): Direction => DIRECTIONS.find((d) => d === state.properties.facing) ?? 'north'

/** 1 回押し出すのにかかる tick（CX-CYCLE）。回っていなければ null */
export function cycleTicks(rpm: number, cycle: number): number | null {
  if (rpm === 0) return null
  const step = Math.trunc(1 + (FASTEST_STEP - 1) * Math.min(Math.abs(rpm) / FASTEST_RPM, 1))
  const half = Math.trunc(cycle / 2)
  // 始める 1 tick、半分までの進み、半分から終わりを越えるまでの進み、終わる 1 tick
  return 1 + Math.ceil(half / step) + Math.trunc((cycle - half) / step) + 1 + 1
}

/** 隣のブロックを、レシピの材料と比べる文字にする（CX-MATCH）。物は namespace を除いた名前、液体は液体の ID */
function neighborKey(state: BlockState | null, fluids: ReadonlySet<string>): string {
  const id = state?.id.toString() ?? 'minecraft:air'
  // 液体のブロックの名前は、液体と同じか、`_fluid`・`_block` が付く
  const fluid = [id, id.replace(/_(fluid|block|fluid_block)$/, '')].find((f) => fluids.has(f))
  return fluid ? `液体 ${fluid}` : `物 ${id.slice(id.indexOf(':') + 1)}`
}

export interface Sides {
  readonly left: BlockState | null
  readonly right: BlockState | null
  readonly below: BlockState | null
}

/** 左右と真下のブロック（CX-SIDES） */
export function sidesOf(bp: Blueprint, pos: Vec3, facing: Direction): Sides {
  const sideways = directionAxis(facing) === 'z' ? (['west', 'east'] as const) : (['north', 'south'] as const)
  const at = (d: Direction): BlockState | null => bp.get(addVec3(pos, directionVector(d)))
  return { left: at(sideways[0]), right: at(sideways[1]), below: at('down') }
}

/** 設定したフィルターの物。なければ null（CX-FILTER） */
export function filterOf(data: RawNbt | null): string | null {
  const id = nbtString(nbtCompound(data, 'Filter'), 'id')
  return id === null || id === 'minecraft:air' ? null : id
}

/** できた物の枠の中身 */
export function outputOf(data: RawNbt | null): { readonly id: string; readonly count: number } | null {
  const items = nbtCompound(data, 'OutputInventory')?.value.get('Items')
  const stack = items?.type === 'list' && items.value[0]?.type === 'compound' ? items.value[0] : null
  const id = nbtString(stack, 'id')
  return id === null ? null : { id, count: nbtNumber(stack, 'Count') ?? 0 }
}

export interface ExtruderRecipe {
  readonly recipe: ProcessingRecipe
  /** ゲームが選ぶレシピか。false は、合うレシピが 2 つ以上あって順が分からない */
  readonly known: boolean
}

/** 中身を見て決まる、Create のフィルター。この計算では読まない */
const FILTER_ITEMS: ReadonlySet<string> = new Set(['create:filter', 'create:attribute_filter', 'create:package_filter'])
export const isFilterItem = (id: string): boolean => FILTER_ITEMS.has(id)

/** 使うレシピ。下のブロックを決めているレシピが先（CX-PICK） */
export function findRecipe(book: RecipeBook, sides: Sides, filter: string | null): ExtruderRecipe | null {
  const recipes = book.recipes.filter((r) => r.type === `${EXTRUDER_NAMESPACE}:extruding`)
  const firstFluid = (i: NonNullable<ProcessingRecipe['fluidIngredients']>[number]): string | undefined => i.fluids[0] ?? book.fluidTags?.[i.fluidTags[0]!]?.[0]
  const fluids = new Set(recipes.flatMap((r) => r.fluidIngredients!.flatMap((i) => firstFluid(i) ?? [])))
  const have = [neighborKey(sides.left, fluids), neighborKey(sides.right, fluids)].sort().join()
  const wanted = (r: ProcessingRecipe): string =>
    [
      ...r.ingredients!.map((i) => i.items[0] ?? book.itemTags[i.tags[0]!]?.[0] ?? '').map((id) => `物 ${id.slice(id.indexOf(':') + 1)}`),
      ...r.fluidIngredients!.map((i) => `液体 ${firstFluid(i)}`),
    ].sort().join()
  const below = sides.below?.id.toString() ?? 'minecraft:air'
  const fits = recipes.filter(
    (r) => wanted(r) === have && (r.extruding!.catalyst === null || r.extruding!.catalyst === below) && (filter === null || isFilterItem(filter) || r.results[0]!.item === filter),
  )
  const order = gameRecipeOrder(book, fits)
  const first = [...order.recipes].sort((a, b) => Number(b.extruding!.catalyst !== null) - Number(a.extruding!.catalyst !== null))
  if (first.length === 0) return null
  const rivals = first.filter((r) => (r.extruding!.catalyst !== null) === (first[0]!.extruding!.catalyst !== null))
  return { recipe: first[0]!, known: order.known || rivals.length === 1 }
}

/** 回転軸と、シャフトの口（正面の反対。CX-SHAFT） */
export const shaftOf = (state: BlockState): { readonly axis: 'x' | 'z'; readonly face: Direction } => {
  const facing = facingOf(state)
  return { axis: directionAxis(facing) === 'x' ? 'x' : 'z', face: oppositeDirection(facing) }
}
