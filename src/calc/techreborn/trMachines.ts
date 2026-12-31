// 機械の中の物からレシピを選び、時間と 1 tick に使う電気を決める（docs/techreborn.md「機械」）。

import type { NbtTag, RawNbt } from '../../domain/nbt'
import { parseSnbtCompound } from '../../io/nbt/snbt'
import type { CraftingIngredient, PoweredIngredient, ProcessingRecipe, RecipeBook, RecipeResult } from '../../io/modpack/recipes'
import { nbtCompound, nbtNumber, nbtString } from '../nbtValues'
import { gameRecipeOrder } from '../recipeOrder'
import { TIERS, type MachineSpec, type MachineUse } from './trBlocks'
import type { TrValues } from './trValues'

/** 枠1つに入っている物 */
export interface Stack {
  readonly id: string
  readonly count: number
  readonly tag: RawNbt | null
}

/** 入れ物（`Items`・`Upgrades`）の中身。枠の番号 → 物 */
export function readStacks(data: RawNbt | null, key: string): ReadonlyMap<number, Stack> {
  const items = nbtCompound(data, key)?.value.get('Items')
  const stacks = new Map<number, Stack>()
  if (items?.type !== 'list') return stacks
  for (const item of items.value) {
    if (item.type !== 'compound') continue
    const slot = nbtNumber(item, 'Slot')
    const id = nbtString(item, 'id')
    if (slot !== null && id !== null) stacks.set(slot, { id, count: nbtNumber(item, 'Count') ?? 1, tag: nbtCompound(item, 'tag') })
  }
  return stacks
}

export interface Upgrades {
  /** 時間が縮む割合。0.99 まで */
  readonly speed: number
  /** 1 tick に使う電気の倍率 */
  readonly power: number
  readonly overclockers: number
  /** 変圧器のアップグレードの数。1 つで段が 1 つ上がる */
  readonly transformers: number
  readonly storage: number
  readonly superconductors: number
}

export function readUpgrades(data: RawNbt | null, values: TrValues): Upgrades {
  const ids = [...readStacks(data, 'Upgrades').values()].map((s) => s.id)
  const count = (name: string): number => ids.filter((id) => id === `techreborn:${name}_upgrade`).length
  const overclockers = count('overclocker')
  return {
    speed: Math.min(overclockers * values.get('items.upgrades.overclocker_speed'), 0.99),
    power: (1 + values.get('items.upgrades.overclocker_power')) ** overclockers,
    overclockers,
    transformers: count('transformer'),
    storage: count('energy_storage'),
    superconductors: count('superconductor') * values.get('items.upgrades.super_conductor'),
  }
}

/** 数の型の違いをなくして、NBT を比べる文字にする（レシピの NBT は JSON で書かれ、型がない） */
function plain(tag: NbtTag): string {
  switch (tag.type) {
    case 'compound':
      return `{${[...tag.value].map(([k, v]) => `${JSON.stringify(k)}:${plain(v)}`).sort().join()}}`
    case 'list':
      return `[${tag.value.map(plain).join()}]`
    case 'string':
      return JSON.stringify(tag.value)
    default:
      return typeof tag.value === 'object' ? `[${[...tag.value].join()}]` : String(tag.value)
  }
}

/** 入れ物の中の液体（TechReborn のセルと、バケツ）。なければ null */
function containedFluid(s: Stack): string | null {
  if (s.id === 'techreborn:cell') return nbtString(s.tag, 'fluid')
  return s.id.endsWith('_bucket') ? s.id.slice(0, -'_bucket'.length) : null
}

function inTags(book: RecipeBook, tags: readonly string[], id: string): boolean {
  return tags.some((t) => book.itemTags[t]?.includes(id))
}

/** 材料 want に、枠の物が合うか（TR-RECIPE-PICK） */
function accepts(book: RecipeBook, want: PoweredIngredient, s: Stack): boolean {
  if (s.count < want.count) return false
  if (want.fluid) return (want.fluid.holders?.includes(s.id) ?? true) && containedFluid(s) === want.fluid.id
  if (!want.items.includes(s.id) && !inTags(book, want.tags, s.id)) return false
  if (want.nbt === undefined) return true
  if (want.nbt === 'empty') return s.tag === null
  const wanted = parseSnbtCompound(want.nbt.snbt)!
  return s.tag !== null && plain(s.tag) === plain(wanted)
}

/** 出口の枠に、できる物が入るか（TR-RECIPE-OUTPUT）。重ねられる数は 64 とみなす */
function fits(result: RecipeResult, s: Stack | undefined): boolean {
  if (!s) return true
  const tag = result.nbt ? plain(parseSnbtCompound(result.nbt.snbt)!) : ''
  return s.id === result.item && (s.tag ? plain(s.tag) : '') === tag && s.count + result.count <= 64
}

function matchesCell(book: RecipeBook, want: CraftingIngredient | null, s: Stack | undefined): boolean {
  if (!want || !s) return !want && !s
  return want.items.includes(s.id) || inTags(book, want.tags, s.id)
}

/** 3×3 に並べた物が、形のあるレシピに合うか（TR-ROLLING）。置く場所はずれていてよく、左右を入れ替えてもよい */
function matchesGrid(book: RecipeBook, rows: readonly (readonly (CraftingIngredient | null)[])[], stacks: ReadonlyMap<number, Stack>): boolean {
  const width = Math.max(...rows.map((r) => r.length))
  for (let dy = 0; dy <= 3 - rows.length; dy++) {
    for (let dx = 0; dx <= 3 - width; dx++) {
      for (const mirrored of [false, true]) {
        const cell = (slot: number): CraftingIngredient | null => {
          const x = (slot % 3) - dx
          return rows[Math.floor(slot / 3) - dy]?.[mirrored ? width - 1 - x : x] ?? null
        }
        if ([0, 1, 2, 3, 4, 5, 6, 7, 8].every((slot) => matchesCell(book, cell(slot), stacks.get(slot)))) return true
      }
    }
  }
  return false
}

/** 9 マスの物が、形のないレシピに合うか。材料 1 つが 1 マスを使う */
function matchesShapeless(book: RecipeBook, wants: readonly CraftingIngredient[], stacks: readonly Stack[]): boolean {
  if (wants.length !== stacks.length) return false
  const [first, ...rest] = wants
  return !first || stacks.some((s, i) => matchesCell(book, first, s) && matchesShapeless(book, rest, stacks.filter((_, k) => k !== i)))
}

/** 機械の周りの状態。レシピが動けるかを決める */
export interface Surroundings {
  /** 形ができているか。形の要らない機械は true */
  readonly shaped: boolean
  /** 高炉の熱 */
  readonly heat: number
  /** 液体複製機の輪の中心のブロック（作る液体） */
  readonly pool: string
}

/** 動かしているレシピ */
export interface Job {
  readonly recipe: ProcessingRecipe
  /** 電気を使う tick の数 */
  readonly ticks: number
  /** その間の、1 tick の電気（E） */
  readonly power: number
  /** 合うレシピが2つ以上あり、ゲームがどれを使うか分からない */
  readonly uncertain?: true
}

/** 選んだ結果。なければ理由 */
export type JobResult = { readonly job: Job } | { readonly problem: 'empty' | 'noRecipe' | 'heat' | 'shape' | 'noBook'; readonly heat?: number }

/** レシピが探す枠。crafting・smelting は本体のレシピ */
const RECIPE_TYPES: Readonly<Record<'smelting' | 'rolling' | 'crafting', readonly string[]>> = {
  smelting: ['minecraft:smelting'],
  rolling: ['techreborn:rolling_machine'],
  crafting: ['minecraft:crafting_shaped', 'minecraft:crafting_shapeless'],
}

function tankOf(data: RawNbt | null, name: string): { fluid: string; amount: number } | null {
  const tank = nbtCompound(data, name)
  const fluid = nbtString(tank, 'Fluid')
  const amount = nbtNumber(tank, 'Amount') ?? 0
  return fluid !== null && amount > 0 ? { fluid, amount } : null
}

function tankAllows(recipe: ProcessingRecipe, use: Extract<MachineUse, { kind: 'recipe' }>, data: RawNbt | null, around: Surroundings): boolean {
  const need = recipe.powered!.tank
  if (!need || !use.tank) return true
  const tank = tankOf(data, use.tank)
  // 液体複製機は、後ろの液体と同じものを、タンク（16 バケツ）の空きに作る。ほかは、タンクの液体を使う（TR-RECIPE-TANK）
  if (use.makesFluid) return around.pool === need.fluid && (!tank || (tank.fluid === need.fluid && tank.amount + need.amount <= REPLICATOR_TANK))
  return need.amount <= 0 || (tank?.fluid === need.fluid && tank.amount >= need.amount)
}
const REPLICATOR_TANK = 16 * 81_000

/** 機械の中の物で動くレシピ（TR-RECIPE-PICK・TR-ROLLING・TR-FURNACE・TR-RECYCLER・TR-SCRAPBOX・TR-AUTOCRAFT） */
export function findJob(
  machine: { readonly use: Exclude<MachineUse, { kind: 'always' | 'upTo' | 'input' }>; readonly capacity: number; readonly upgrades: Upgrades; readonly data: RawNbt | null; readonly stacks: ReadonlyMap<number, Stack> },
  around: Surroundings,
  book: RecipeBook | null,
): JobResult {
  const { use, upgrades, data, stacks } = machine
  const slots = use.kind === 'recipe' ? use.inputs : use.kind === 'smelting' ? [0] : [0, 1, 2, 3, 4, 5, 6, 7, 8]
  if (!slots.some((s) => stacks.has(s))) return { problem: 'empty' }
  if (!around.shaped) return { problem: 'shape' }
  if (!book) return { problem: 'noBook' }
  const types = use.kind === 'recipe' ? [use.type] : RECIPE_TYPES[use.kind]
  const power = (base: number): number => Math.trunc(base * upgrades.power)
  const ticks = (time: number, speed: number): number => Math.max(Math.trunc(time * (1 - speed)), 1)
  const hot: number[] = []
  const candidates = book.recipes.filter((r) => {
    if (!types.includes(r.type)) return false
    if (use.kind === 'smelting') return (r.items.includes(stacks.get(0)!.id) || inTags(book, r.tags, stacks.get(0)!.id)) && r.results.every((x) => fits(x, stacks.get(1)))
    if (use.kind === 'rolling') return matchesGrid(book, r.grid!.rows!, stacks) && r.results.every((x) => fits(x, stacks.get(9)))
    if (use.kind === 'crafting') {
      const { rows, ingredients } = r.grid!
      // できる物の枠は、合計が 64 になる前に止まる（TR-AUTOCRAFT）
      const room = r.results.every((x) => fits({ ...x, count: x.count + 1 }, stacks.get(9)))
      return room && (rows ? matchesGrid(book, rows, stacks) : matchesShapeless(book, ingredients, slots.flatMap((s) => stacks.get(s) ?? [])))
    }
    const inputs = use.inputs.flatMap((s) => stacks.get(s) ?? [])
    if (!r.powered!.inputs.every((want) => inputs.some((s) => accepts(book, want, s)))) return false
    if (!tankAllows(r, use, data, around)) return false
    if (!r.results.every((result, i) => fits(result, stacks.get(use.outputs[i]!)))) return false
    if ((r.powered!.heat ?? 0) <= around.heat) return true
    hot.push(r.powered!.heat!)
    return false
  })
  const order = gameRecipeOrder(book, candidates)
  const recipe = order.recipes[0]
  if (!recipe) return hot.length > 0 ? { problem: 'heat', heat: Math.min(...hot) } : { problem: 'noRecipe' }
  const sure = order.known ? {} : ({ uncertain: true } as const)
  if (use.kind === 'smelting') return { job: { ...sure, recipe, ticks: ticks(recipe.duration, upgrades.speed), power: power(1) } }
  if (use.kind === 'rolling') return { job: { ...sure, recipe, ticks: ticks(recipe.duration, upgrades.speed), power: power(recipe.powered!.power) } }
  // 自動作業台は、どのレシピでも 120 tick・10 E/t
  if (use.kind === 'crafting') return { job: { ...sure, recipe, ticks: 120, power: 10 } }
  // 速さは 0.975 まで。1 tick に使う量は、ためられる量まで（TR-RECIPE-TIME）
  return { job: { ...sure, recipe, ticks: ticks(recipe.duration, Math.min(upgrades.speed, 0.975)), power: Math.min(power(recipe.powered!.power), machine.capacity) } }
}

/** 1 回の処理にかかる tick。できあがる tick は電気を使わない（TR-RECIPE-TIME） */
export const cycleTicks = (job: Job): number => job.ticks + 1

/** 上限が base の機械の段を、count だけ上げたときの上限（TR-TIER） */
export function raiseTier(base: number, count: number): number {
  return TIERS[Math.min(TIERS.findIndex((t) => t >= base) + count, TIERS.length - 1)]!
}

/** 機械がためられる量と、受け取れる上限（TR-UPGRADE・TR-TIER） */
export function machineLimits(spec: Pick<MachineSpec, 'input' | 'capacity' | 'fixed'>, upgrades: Upgrades, values: TrValues): { input: number; capacity: number } {
  const read = (v: MachineSpec['input']): number => (typeof v === 'number' ? v : values.get(v))
  const base = { input: read(spec.input), capacity: read(spec.capacity) }
  if (spec.fixed) return base
  return {
    input: upgrades.transformers > 0 ? raiseTier(base.input, upgrades.transformers) : base.input * 2 ** upgrades.overclockers,
    capacity: base.capacity * (1 + upgrades.overclockers) + upgrades.storage * values.get('items.upgrades.energy_storage'),
  }
}
