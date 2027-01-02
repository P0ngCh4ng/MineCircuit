// スマートな液体の管（docs/create-throughput.md「TP-SMART-FLUID-PIPE」。#322）。
// つながる面は管の軸の2つ。圧力はふつうの管と同じに通り、液体は生データのフィルター（`Filter`）に合うものだけを通す
// （`SmartPipeBehaviour.canPullFluidFrom`・`FilterItemStack.test` の液体の版）。

import type { BlockState } from '../../domain/blockState'
import { isDirection } from '../../domain/direction'
import type { NbtCompound, RawNbt } from '../../domain/nbt'
import type { RecipeBook } from '../../io/modpack/recipes'
import { nbtBoolean, nbtCompound, nbtNumber, nbtString } from '../nbtValues'
import { recipeAccepts } from './createThroughput'
import { recipesOfKind } from './createRecipeTypes'
import { canCapacity, savedCanFluid } from './fluidCans'
import { bucketFluids, POTION_FLUID, stillFluid } from './fluidIds'
import { parsePotionFluidVariant, potionFluidVariant, type BottleType } from './itemVariant'
import { directionAxis, type Axis } from './kineticBlocks'

export const SMART_FLUID_PIPE = 'create:smart_fluid_pipe'

/** スマートな液体の管の軸（`getPipeAxis`）。`face=wall` なら y、ほかは `facing` の軸。向きがなければ null */
export function smartPipeAxis(state: BlockState): Axis | null {
  if (state.properties.face === 'wall') return 'y'
  const facing = state.properties.facing
  return facing !== undefined && isDirection(facing) ? directionAxis(facing) : null
}

/** フィルターで液体を通すか。unknown は決まらなかった理由（通すとして仮定に載せる） */
export interface FluidFilterTest {
  readonly pass: boolean
  readonly unknown: string | null
}

const PASS: FluidFilterTest = { pass: true, unknown: null }
const BLOCK: FluidFilterTest = { pass: false, unknown: null }
const LIST_FILTER = 'create:filter'
/** 液体を何も通さない Create のフィルター（属性フィルターとパッケージのフィルターは液体に false。一覧のないリストフィルターは液体を抜けない物） */
const NO_FLUID_FILTERS = new Set(['create:attribute_filter', 'create:package_filter'])
const POTION_BOTTLES: Readonly<Record<string, BottleType>> = {
  'minecraft:potion': 'regular',
  'minecraft:splash_potion': 'splash',
  'minecraft:lingering_potion': 'lingering',
}
/** Thirst Was Taken（`thirst`）があるときの、ポンプが水源から吸った水。清潔さ（生データの `Purity`）が付く（TP-WATER-PURITY。#494） */
export const WORLD_WATER = 'thirst:purity'
/** 中のフィルターを読む深さの上限 */
const MAX_DEPTH = 4

/** スマートな液体の管の生データのフィルター（物1つ）。なければ null */
export function smartPipeFilter(be: RawNbt | null): NbtCompound | null {
  return nbtCompound(be, 'Filter')
}

/**
 * フィルター（物1つ。なければ null）が液体 fluid（区別は variant）を通すか（TP-SMART-FLUID-PIPE）。
 * book は物から抜く液体を決める `create:emptying` のレシピ（なければ、ポーション・バケツ以外は決まらない）。
 * listNbt は、1.18.2 のリストフィルターの `RespectNBT` を見るか（createVersion.ts の listFilterNbt）
 */
export function testFluidFilter(filter: NbtCompound | null, fluid: string, variant: string | undefined, book: RecipeBook | null, listNbt = false): FluidFilterTest {
  return test(filter, stillFluid(fluid), variant, book, true, 0, listNbt)
}

function test(stack: NbtCompound | null, fluid: string, variant: string | undefined, book: RecipeBook | null, matchNbt: boolean, depth: number, listNbt: boolean): FluidFilterTest {
  const id = nbtString(stack, 'id')
  const count = nbtNumber(stack, 'Count') ?? nbtNumber(stack, 'count') ?? 1
  if (!stack || !id || id === 'minecraft:air' || count <= 0) return PASS
  if (id === LIST_FILTER) {
    const list = listFilter(stack, listNbt)
    if (!list || depth >= MAX_DEPTH) return BLOCK
    let unknown: string | null = null
    for (const inner of list.items) {
      const t = test(inner, fluid, variant, book, list.respectNbt, depth + 1, listNbt)
      unknown ??= t.unknown
      if (t.pass && t.unknown === null) return { pass: !list.blacklist, unknown: null }
    }
    return { pass: unknown !== null || list.blacklist, unknown }
  }
  if (NO_FLUID_FILTERS.has(id)) return BLOCK
  const emptied = emptiedFluid(id, stack, book)
  if (emptied === 'none') return BLOCK
  if (emptied === 'unknown') return { pass: true, unknown: `スマートな液体の管のフィルター ${id} から抜く液体が決まらない（Modpack のレシピがない・レシピに液体が書いていない）` }
  if (!emptied.fluids.some((f) => stillFluid(f) === fluid)) return BLOCK
  if (matchNbt && variant === WORLD_WATER) {
    // 清潔さのある水と、ない水は別の液体
    if (!nbtCompound(stack, 'tag')?.value.has('Purity')) return BLOCK
    return { pass: true, unknown: 'スマートな液体の管のフィルターの水と、吸った水の清潔さ（Thirst Was Taken の Purity）を比べられない' }
  }
  if (!matchNbt || fluid !== POTION_FLUID) return emptied.assumed ? { pass: true, unknown: `スマートな液体の管のフィルター ${id} の液体を ${emptied.fluids[0]} とした` } : PASS
  // 薬の液体は、区別（薬と瓶の種類）も比べる
  const mine = parsePotionFluidVariant(variant)
  const theirs = parsePotionFluidVariant(emptied.variant)
  if (!mine || !theirs) return { pass: true, unknown: 'スマートな液体の管のフィルターと、管の薬の液体の中身（薬と瓶の種類）を比べられない' }
  return mine.potion === theirs.potion && mine.bottle === theirs.bottle ? PASS : BLOCK
}

/**
 * リストフィルターの中の物と、通さない一覧か、区別を比べるか。一覧の生データ（0.5.1 は `tag`、6.0 は `components`）がなければ null
 * （フィルターそのものなので、液体を抜けず何も通さない）。0.5.1-f までは区別を比べない（`shouldRespectNBT` が false になる）
 */
function listFilter(stack: NbtCompound, listNbt: boolean): { items: NbtCompound[]; blacklist: boolean; respectNbt: boolean } | null {
  const items: NbtCompound[] = []
  const tag = nbtCompound(stack, 'tag')
  if (tag) {
    const list = nbtCompound(tag, 'Items')?.value.get('Items')
    if (list?.type === 'list') for (const e of list.value) if (e.type === 'compound') items.push(e)
    return { items, blacklist: nbtBoolean(tag, 'Blacklist') ?? false, respectNbt: listNbt && (nbtBoolean(tag, 'RespectNBT') ?? false) }
  }
  const components = nbtCompound(stack, 'components')
  if (!components) return null
  const list = components.value.get('create:filter_items')
  // 一覧がなければ、通さない一覧の印も読まない（hasFilterItems）。何も通さない
  if (list?.type !== 'list') return { items, blacklist: false, respectNbt: false }
  for (const e of list.value) {
    const item = e.type === 'compound' ? nbtCompound(e, 'item') : null
    if (item) items.push(item)
  }
  return {
    items,
    blacklist: nbtBoolean(components, 'create:filter_items_blacklist') ?? false,
    respectNbt: nbtBoolean(components, 'create:filter_items_respect_nbt') ?? false,
  }
}

/** 薬の物の生データの薬（1.18 は `tag` の `Potion`、1.21 は `components` の `minecraft:potion_contents`）。なければ null */
function stackPotion(stack: NbtCompound): string | null {
  const contents = nbtCompound(stack, 'components')?.value.get('minecraft:potion_contents')
  if (contents?.type === 'string') return contents.value
  if (contents?.type === 'compound') return nbtString(contents, 'potion')
  return nbtString(nbtCompound(stack, 'tag'), 'Potion')
}

type Emptied = { readonly fluids: readonly string[]; readonly variant?: string; readonly assumed: boolean } | 'none' | 'unknown'

/**
 * 物から抜く液体（`GenericItemEmptying.emptyItem` の順。TP-ITEM-DRAIN）：ポーションは薬の液体（水の飲む瓶は水）、
 * `create:emptying` のレシピの1つ目のできる液体、缶は入っている液体（TP-FLUID-CAN）、液体のバケツはその液体。抜けなければ 'none'、決まらなければ 'unknown'
 */
function emptiedFluid(id: string, stack: NbtCompound, book: RecipeBook | null): Emptied {
  const bottle = Object.hasOwn(POTION_BOTTLES, id) ? POTION_BOTTLES[id]! : null
  if (bottle) {
    const potion = stackPotion(stack)
    // 水の飲む瓶は水（PotionFluidHandler.getFluidFromPotionItem）
    if (potion === 'minecraft:water' && bottle === 'regular') return { fluids: ['minecraft:water'], assumed: false }
    return { fluids: [POTION_FLUID], ...(potion ? { variant: potionFluidVariant(potion, bottle) } : {}), assumed: false }
  }
  if (book) {
    const match = recipesOfKind(book, 'emptying')
      .filter((r) => recipeAccepts(r, id, book))
      .sort((a, b) => a.id.localeCompare(b.id))[0]
    if (match) {
      const fluid = match.fluidResults?.[0]
      return fluid ? { fluids: [fluid], assumed: false } : 'unknown'
    }
  }
  if (canCapacity(id) !== null) {
    const fluid = savedCanFluid(stack)
    return fluid === null ? 'none' : { fluids: [stillFluid(fluid)], assumed: false }
  }
  const bucket = bucketFluids(id)
  if (bucket) return bucket
  return book ? 'none' : 'unknown'
}
