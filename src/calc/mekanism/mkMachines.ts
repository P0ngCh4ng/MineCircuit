// 機械の中の物からレシピを選び、時間・電気・気体の量を決める（docs/mekanism.md「機械」）。

import type { NbtCompound, RawNbt } from '../../domain/nbt'
import type { CraftingIngredient, ProcessingRecipe, RecipeBook, RecipeResult } from '../../io/modpack/recipes'
import { nbtNumber, nbtString } from '../nbtValues'
import { gameRecipeOrder } from '../recipeOrder'
import { PROCESSES, UPGRADE_IDS, type ProcessMachine, type UpgradeName } from './mkBlocks'
import type { MkValues } from './mkValues'

/** 枠1つに入っている物 */
export interface Stack {
  readonly id: string
  readonly count: number
  /** NBT のある物か。できた物と重ならない */
  readonly tagged: boolean
}

/** 生データの並び（`Items`・`GasTanks` など）の中の compound */
export function nbtEntries(data: RawNbt | null, key: string): readonly NbtCompound[] {
  const list = data?.value.get(key)
  return list?.type === 'list' ? list.value.filter((v) => v.type === 'compound') : []
}

/** 枠の番号 → 物（MK-NBT） */
export function readStacks(data: RawNbt | null): ReadonlyMap<number, Stack> {
  const stacks = new Map<number, Stack>()
  for (const entry of nbtEntries(data, 'Items')) {
    const item = entry.value.get('Item')
    const slot = nbtNumber(entry, 'Slot')
    if (slot === null || item?.type !== 'compound') continue
    const id = nbtString(item, 'id')
    // 64 個より多い枠は、数が別に書いてある
    const count = nbtNumber(entry, 'SizeOverride') ?? nbtNumber(item, 'Count') ?? 0
    if (id !== null && count > 0) stacks.set(slot, { id, count, tagged: item.value.has('tag') })
  }
  return stacks
}

/** 気体か注入物の入れ物の中身。空なら null */
export function readTank(data: RawNbt | null, kind: 'gas' | 'infusion'): { readonly id: string; readonly amount: number } | null {
  const [list, name] = kind === 'gas' ? ['GasTanks', 'gasName'] : ['InfusionTanks', 'infuseTypeName']
  const stored = nbtEntries(data, list)[0]?.value.get('stored')
  if (stored?.type !== 'compound') return null
  const id = nbtString(stored, name)
  const amount = nbtNumber(stored, 'amount') ?? 0
  return id !== null && amount > 0 ? { id, amount } : null
}

/** 入れたアップグレードの割合（8 個で 1）。使えないものは 0（MK-UPGRADE） */
export type Upgrades = Readonly<Record<UpgradeName, number>>
const MAX_UPGRADES = 8

export function readUpgrades(data: RawNbt | null, supported: readonly UpgradeName[]): Upgrades {
  const component = data?.value.get('componentUpgrade')
  const list = component?.type === 'compound' ? nbtEntries(component, 'upgrades') : []
  const part = (name: UpgradeName): number => {
    if (!supported.includes(name)) return 0
    const entry = list.find((e) => nbtNumber(e, 'type') === UPGRADE_IDS[name])
    return Math.min(Math.max((entry && nbtNumber(entry, 'amount')) ?? 0, 0), MAX_UPGRADES) / MAX_UPGRADES
  }
  return { speed: part('speed'), energy: part('energy'), gas: part('gas') }
}

const UNIT = 10_000
/** 電気の量に倍率を掛ける。倍率は小数 4 桁に丸め、答えは 4 桁で切り捨てる（MK-AMOUNT） */
export function times(amount: number, factor: number): number {
  const rounded = Math.round(factor * UNIT)
  // 切り捨ての前に、浮動小数の誤差の分だけ足す
  return Math.floor(amount * rounded + 1e-6) / UNIT
}

export interface Rates {
  readonly ticks: number
  readonly power: number
  readonly capacity: number
  /** 1 tick に使う気体の平均。レシピの量に掛ける */
  readonly gas: number
}

const BASE_TICKS = 200

/** アップグレードを入れたときの、時間・1 tick の電気・ためる量（MK-UPGRADE） */
export function upgraded(values: MkValues, up: Upgrades, usage: number, storage: number, base = BASE_TICKS): Rates {
  const most = values.get('general.maxUpgradeMultiplier')
  const ticks = Math.trunc(base * most ** -up.speed)
  return {
    ticks,
    power: times(usage, most ** (2 * up.speed - up.energy)),
    capacity: times(storage, most ** up.energy),
    gas: most ** (2 * up.speed - up.gas),
  }
}

/** 機械と工場の、アップグレードのないときの電気（MK-FACTORY） */
export function baseEnergy(values: MkValues, m: ProcessMachine): { readonly usage: number; readonly storage: number } {
  const spec = PROCESSES[m.process]
  const [usage, storage] = [values.get(spec.usage), values.get(spec.storage)]
  return { usage, storage: m.lanes === null ? storage : Math.max(storage / 2, usage) * m.lanes }
}

export interface Lane {
  readonly input: number
  readonly output: number
  readonly secondary?: number
}

/** 処理ごとの枠の番号と、全部の処理で使う枠の番号（MK-SLOTS） */
export function slotsOf(m: ProcessMachine): { readonly lanes: readonly Lane[]; readonly extra?: number } {
  const { slots } = PROCESSES[m.process]
  const { extra, ...one } = slots
  if (m.lanes === null) return { lanes: [one], ...(extra === undefined ? {} : { extra }) }
  const width = one.secondary === undefined ? 2 : 3
  const lanes = Array.from({ length: m.lanes }, (_, i): Lane => ({ input: i * width, output: i * width + 1, ...(width === 3 ? { secondary: i * width + 2 } : {}) }))
  return { lanes, ...(extra === undefined ? {} : { extra: m.lanes * width }) }
}

/** 1 つの処理で動いているレシピ */
export interface Job {
  readonly recipe: ProcessingRecipe
  readonly lane: Lane
  /** 合うレシピが2つ以上あり、ゲームがどれを使うか分からない */
  readonly uncertain?: true
}

export type Problem = 'noRecipe' | 'noChemical' | 'full' | 'noBook' | 'capacity' | 'noSun' | 'unknownFood'

export interface Jobs {
  readonly jobs: readonly Job[]
  /** 動かない処理の理由。材料のない処理は入らない */
  readonly problems: readonly Problem[]
  /** 材料のある処理が1つもない */
  readonly empty: boolean
  /** 気体か注入物がないので、足りるだけ来るとみなした */
  readonly supplied: boolean
}

const inTags = (book: RecipeBook, tags: readonly string[], id: string): boolean => tags.some((t) => book.itemTags[t]?.includes(id))

const among = (book: RecipeBook, want: CraftingIngredient, id: string): boolean => want.items.includes(id) || inTags(book, want.tags, id)
/** except は、材料から除く物（MK-RECIPE-READ） */
export const accepts = (book: RecipeBook, want: CraftingIngredient, count: number, s: Stack | undefined, except?: CraftingIngredient): boolean =>
  s !== undefined && s.count >= count && among(book, want, s.id) && !(except && among(book, except, s.id))

const MAX_STACK = 64
/** できる物が、出口の枠に入るか。重ねられる数は 64 とみなす（MK-OUTPUT） */
export function fits(result: RecipeResult | undefined, s: Stack | undefined): boolean {
  if (!result || !s) return true
  return s.id === result.item && !s.tagged && result.nbt === undefined && s.count + result.count <= MAX_STACK
}

/** 気体のタグに入る気体。ほかのタグは、同じ名前のもの 1 つだけが入る（MK-CHEMICAL） */
export const TAGGED: Readonly<Record<string, readonly string[]>> = {
  'mekanism:water_vapor': ['mekanism:water_vapor', 'mekanism:steam'],
  ...Object.fromEntries(['deuterium', 'tritium', 'fusion_fuel'].map((n) => [`mekanism:${n}`, [`mekanismgenerators:${n}`]])),
}

/** レシピの気体か注入物が、id を受け付けるか */
export function takesChemical(recipe: ProcessingRecipe, id: string): boolean {
  const want = recipe.measured!.chemical!
  return want.id === id || (want.tag === true && (TAGGED[want.id]?.includes(id) ?? false))
}

interface ChemicalAmount {
  readonly id: string
  readonly amount: number
}

/** 入れ物の中か、枠の物から変わる気体・注入物 */
export function chemicalOf(conversion: string, tank: ChemicalAmount | null, extra: Stack | undefined, book: RecipeBook): ChemicalAmount | null {
  const from = extra && book.recipes.find((r) => r.type === conversion && accepts(book, r.ingredients![0]!, r.measured!.counts[0]!, extra))
  if (!from) return tank
  const made = from.measured!.chemical!
  const more = Math.floor(extra.count / from.measured!.counts[0]!) * made.amount
  if (tank && tank.id !== made.id) return tank
  return { id: made.id, amount: (tank?.amount ?? 0) + more }
}

export const countOf = (r: ProcessingRecipe, i: number): number => r.measured?.counts[i] ?? 1
/** 本体の精錬のレシピは、材料を items・tags に持つ */
export const ingredientOf = (r: ProcessingRecipe, i: number): CraftingIngredient => r.ingredients?.[i] ?? r

/** 機械の中の物で動くレシピ（MK-RECIPE-PICK・MK-OUTPUT・MK-CHEMICAL） */
export function findJobs(m: ProcessMachine, data: RawNbt | null, stacks: ReadonlyMap<number, Stack>, book: RecipeBook | null, assumeSupply: boolean): Jobs {
  const spec = PROCESSES[m.process]
  const { lanes, extra } = slotsOf(m)
  const used = lanes.filter((l) => stacks.has(l.input))
  if (used.length === 0) return { jobs: [], problems: [], empty: true, supplied: false }
  if (!book) return { jobs: [], problems: ['noBook'], empty: false, supplied: false }
  const extraStack = extra === undefined ? undefined : stacks.get(extra)
  const chemical = spec.tank ? chemicalOf(spec.conversion!, readTank(data, spec.tank), extraStack, book) : null
  const supplied = spec.tank !== undefined && chemical === null && assumeSupply
  const recipes = book.recipes.filter((r) => r.type === spec.recipe)
  const jobs: Job[] = []
  const problems: Problem[] = []
  for (const lane of used) {
    const input = stacks.get(lane.input)
    const byItem = recipes.filter((r) => accepts(book, ingredientOf(r, 0), countOf(r, 0), input) && (m.process !== 'combining' || accepts(book, ingredientOf(r, 1), countOf(r, 1), extraStack)))
    const matched = !spec.tank || supplied ? byItem : byItem.filter((r) => chemical !== null && takesChemical(r, chemical.id) && chemical.amount >= r.measured!.chemical!.amount)
    const order = gameRecipeOrder(book, matched)
    const recipe = order.recipes[0]
    if (!recipe) problems.push(byItem.length > 0 ? 'noChemical' : 'noRecipe')
    else if (!fits(recipe.results[0], stacks.get(lane.output)) || (lane.secondary !== undefined && !fits(recipe.measured!.secondary, stacks.get(lane.secondary)))) problems.push('full')
    else jobs.push({ recipe, lane, ...(order.known ? {} : { uncertain: true as const }) })
  }
  return { jobs, problems, empty: false, supplied }
}

/** 1 回に使う気体・注入物の量。浄化と注入は平均（MK-GAS-USE） */
export function chemicalPerRun(m: ProcessMachine, recipe: ProcessingRecipe, rates: Rates): number | null {
  const amount = recipe.measured?.chemical?.amount
  if (amount === undefined) return null
  if (m.process === 'infusing') return amount
  if (m.process === 'compressing') return amount * BASE_TICKS
  return amount * rates.gas * rates.ticks
}
