// Farmer's Delight のブロックと中身、熱、レシピの選び方（docs/farmers-delight.md。#460）。

import type { Blueprint } from '../../domain/blueprint'
import type { BlockState } from '../../domain/blockState'
import { directionVector, DIRECTIONS } from '../../domain/direction'
import type { NbtCompound, RawNbt } from '../../domain/nbt'
import { addVec3, type Vec3 } from '../../domain/vec3'
import { gameRecipeOrder, unknownOrder, type RecipeOrder } from '../recipeOrder'
import type { CraftingIngredient, RecipeBook } from '../../io/modpack/recipes'
import { nbtContains } from '../../io/nbt/nbtContains'
import { nbtEquals } from '../../io/nbt/nbtEquals'
import { parseSnbtCompound } from '../../io/nbt/snbt'
import { parseJson5, type Json5Value } from '../json5Subset'
import { parseTomlSubset } from '../tomlSubset'
import { nbtCompound, nbtNumber, nbtString } from '../nbtValues'

const FD = 'farmersdelight:'
export const COOKING_POT = `${FD}cooking_pot`
export const STOVE = `${FD}stove`
export const SKILLET = `${FD}skillet`
export const CUTTING_BOARD = `${FD}cutting_board`
/** かご。1.20.1 には、木と竹の 2 つがある（FD-VERSION） */
export const isBasket = (id: string): boolean => [`${FD}basket`, `${FD}wooden_basket`, `${FD}bamboo_basket`].includes(id)
export const isCabinet = (id: string): boolean => id.startsWith(FD) && id.endsWith('_cabinet')

/** Farmer's Delight の版（FD-VERSION）。'1.2' は Fabric 1.18.2 の 1.2.5、'1.3' は Forge 1.20.1 の 1.3.2 で確かめた規則。設計図の DataVersion から決める */
export type FdVersion = '1.2' | '1.3'
const DATA_VERSION_1_20 = 3463
export const fdVersionOf = (bp: Blueprint): FdVersion => (bp.dataVersion < DATA_VERSION_1_20 ? '1.2' : '1.3')

/** 調理鍋の枠（FD-POT-SLOTS） */
export const INPUTS = 6
export const MEAL_SLOT = 6
export const CONTAINER_SLOT = 7
export const OUTPUT_SLOT = 8
/** かごと戸棚の枠（FD-STORAGE-SLOTS） */
export const STORAGE_SLOTS = 27

export interface FdBlock {
  readonly pos: Vec3
  readonly id: string
  readonly state: BlockState
  readonly data: RawNbt | null
}

export function findFdBlocks(bp: Blueprint): FdBlock[] {
  const found: FdBlock[] = []
  for (const region of bp.regions) {
    region.forEachBlock((x, y, z, state, data) => {
      const id = state.id.toString()
      if (![COOKING_POT, STOVE, SKILLET, CUTTING_BOARD].includes(id) && !isBasket(id) && !isCabinet(id)) return
      const pos = addVec3([x, y, z], region.offset)
      // 重なる位置は、先のリージョンだけを使う
      if (bp.locate(pos)?.region === region) found.push({ pos, id, state, data })
    })
  }
  return found
}

export interface FdItem {
  readonly slot: number
  readonly id: string
  readonly count: number
  /** 物の NBT。なければ null */
  readonly tag: NbtCompound | null
}

/** 生データの Items。inner は、その中の Inventory に入っているとき */
export function readItems(data: RawNbt | null, size: number, inner = false): FdItem[] {
  const list = (inner ? nbtCompound(data, 'Inventory') : data)?.value.get('Items')
  if (list?.type !== 'list') return []
  return list.value.flatMap((t) => {
    const stack = t.type === 'compound' ? t : null
    const [id, slot, count] = [nbtString(stack, 'id'), nbtNumber(stack, 'Slot'), nbtNumber(stack, 'Count')]
    return id !== null && id !== 'minecraft:air' && slot !== null && slot >= 0 && slot < size && count !== null && count > 0 ? [{ id, slot, count, tag: nbtCompound(stack, 'tag') }] : []
  })
}

/** 熱源と、熱を通すブロック（FD-HEAT・FD-CONDUCT）。Modpack のタグが読めないときに使う */
const TAGS = {
  heat_sources: ['minecraft:magma_block', 'minecraft:lava_cauldron', STOVE, 'minecraft:lava', 'minecraft:campfire', 'minecraft:soul_campfire', 'minecraft:fire', 'minecraft:soul_fire'],
  heat_conductors: ['minecraft:hopper', 'create:chute'],
} as const

const inTag = (book: RecipeBook | null, tag: keyof typeof TAGS, id: string): boolean =>
  ((book?.tagOwners?.includes('farmersdelight') ? book.blockTags?.[FD + tag] : undefined) ?? (TAGS[tag] as readonly string[])).includes(id)

export interface Heat {
  readonly on: boolean
  readonly text: string
}

/** 調理鍋とフライパンの下の熱（FD-HEAT・FD-CONDUCT） */
export function heatBelow(bp: Blueprint, book: RecipeBook | null, pos: Vec3): Heat {
  const at = (down: number): BlockState | null => bp.get(addVec3(pos, [0, -down, 0]))
  const source = (state: BlockState | null): Heat | null => {
    const id = state?.id.toString() ?? 'minecraft:air'
    if (!inTag(book, 'heat_sources', id)) return null
    return state!.properties.lit === 'false' ? { on: false, text: `${id} の火が消えている` } : { on: true, text: `${id} で熱している` }
  }
  const below = at(1)
  const direct = source(below)
  if (direct) return direct
  const through = below && inTag(book, 'heat_conductors', below.id.toString()) ? source(at(2)) : null
  return through ?? { on: false, text: '下に熱源がない' }
}

/** 材料と比べる物 */
export type FdThing = Pick<FdItem, 'id' | 'tag'>

const accepts = (book: RecipeBook, i: CraftingIngredient, { id, tag }: FdThing): boolean => {
  if (!i.items.includes(id) && !i.tags.some((t) => book.itemTags[t]?.includes(id))) return false
  if (!i.nbt) return true
  const want = parseSnbtCompound(i.nbt.snbt)!
  return tag !== null && (i.nbt.partial ? nbtContains : nbtEquals)(want, tag)
}

/** 物と材料を、余りなく 1 対 1 に組にできるか（FD-POT-RECIPE） */
export function pairs(book: RecipeBook, ingredients: readonly CraftingIngredient[], things: readonly FdThing[]): boolean {
  if (ingredients.length !== things.length) return false
  const [first, ...rest] = ingredients
  return !first || things.some((t, i) => accepts(book, first, t) && pairs(book, rest, things.filter((_, k) => k !== i)))
}

/** 調理鍋の材料に合うレシピ。ゲームが探す順（FD-POT-PICK） */
export const potRecipes = (book: RecipeBook, things: readonly FdThing[]): RecipeOrder => gameRecipeOrder(book, book.recipes.filter((r) => r.type === `${FD}cooking` && pairs(book, r.ingredients!, things)))
/** まな板の物と道具に合うレシピ。ゲームは、できる物の翻訳キーの順に並べ直す。翻訳キーはブロックか物かで変わるので、できる物が違うと順は分からない（FD-BOARD-CUT） */
export function boardRecipes(book: RecipeBook, item: FdThing, tool: string): RecipeOrder {
  const found = book.recipes.filter((r) => r.type === `${FD}cutting` && accepts(book, r.ingredients![0]!, item) && accepts(book, r.tool!, { id: tool, tag: null }))
  return new Set(found.map((r) => r.results[0]?.item)).size > 1 ? unknownOrder(found, null) : gameRecipeOrder(book, found)
}

/** 設定（docs/farmers-delight.md「設定」） */
export interface FdConfig {
  /** ディスペンサーの道具で、まな板の物を切れるか */
  readonly boardTools: boolean
  /** 16 個まで重なる、Minecraft のスープ */
  readonly soups: readonly string[]
}

const SOUPS = ['minecraft:mushroom_stew', 'minecraft:beetroot_soup', 'minecraft:rabbit_stew']
export const FD_CONFIGS: Readonly<Record<FdVersion, string>> = { '1.2': 'config/farmersdelight.json', '1.3': 'config/farmersdelight-common.toml' }

export function readFdConfig(text: string | null, version: FdVersion): FdConfig {
  if (version === '1.3') {
    const values = parseTomlSubset(text ?? '')
    const list = /^\s*soupItemList\s*=\s*\[([^\]]*)\]/m.exec(text ?? '')?.[1]
    return {
      boardTools: values.get('overrides.enableCuttingBoardDispenserBehavior') !== false,
      soups: values.get('overrides.stack_size.enableStackableSoupItems') === false ? [] : SOUPS.filter((id) => list === undefined || list.includes(`"${id}"`)),
    }
  }
  const v = parseJson5(text ?? '') as Readonly<Record<string, Json5Value>> | null
  // 書いていない項目は、初期値の true
  const field = (key: string): boolean => v?.[key] !== false
  return { boardTools: field('dispenserToolsCuttingBoard'), soups: field('enableStackableSoupSize') ? SOUPS : [] }
}

/** よそった料理が、出口の枠に重なる数（FD-POT-FULL）。料理のほとんどは 16 個 */
export const servedStack = (id: string, config: FdConfig): number => (id === `${FD}stuffed_pumpkin_block` || (SOUPS.includes(id) && !config.soups.includes(id)) ? 1 : 16)

/** ディスペンサーから出して、まな板で使える道具（FD-BOARD-DISPENSER）。1.2 は、Mod が登録しているものだけ。1.3 は、どの物でもよい */
export const isBoardTool = (id: string, version: FdVersion): boolean =>
  version === '1.3' ||
  /^minecraft:((wooden|stone|iron|diamond|golden|netherite)_(pickaxe|axe|shovel)|shears)$/.test(id) || /^farmersdelight:(flint|iron|diamond|golden|netherite)_knife$/.test(id)

/** まな板を向いているディスペンサーと、その中の道具（FD-BOARD-DISPENSER） */
export function dispensersFacing(bp: Blueprint, pos: Vec3): { readonly pos: Vec3; readonly items: readonly FdItem[] }[] {
  return DIRECTIONS.flatMap((d) => {
    const v = directionVector(d)
    const from: Vec3 = [pos[0] - v[0], pos[1] - v[1], pos[2] - v[2]]
    const state = bp.get(from)
    return state?.id.toString() === 'minecraft:dispenser' && state.properties.facing === d ? [{ pos: from, items: readItems(bp.blockEntityAt(from), 9) }] : []
  })
}
