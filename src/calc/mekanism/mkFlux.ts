// 気体・液体・スラリー・顔料を使う機械（docs/mekanism.md「気体と液体の機械」）。

import type { RawNbt } from '../../domain/nbt'
import type { FluxAmount, ProcessingRecipe, RecipeBook, Substance } from '../../io/modpack/recipes'
import { nbtCompound, nbtNumber, nbtString } from '../nbtValues'
import { gameRecipeOrder } from '../recipeOrder'
import { accepts, chemicalOf, countOf, fits, ingredientOf, nbtEntries, TAGGED, upgraded, type Problem, type Rates, type Stack, type Upgrades } from './mkMachines'
import type { FluxMachine, Tank } from './mkFluxMachines'
import { unknownFood } from './mkFoods'
import type { MkValues } from './mkValues'

export interface Content {
  readonly kind: Substance
  readonly id: string
  readonly amount: number
}

/** 生データの並びと、名前の項目（MK-NBT） */
const TANKS: Readonly<Record<Substance, readonly [list: string, name: string, amount: string]>> = {
  fluid: ['FluidTanks', 'FluidName', 'Amount'],
  gas: ['GasTanks', 'gasName', 'amount'],
  infusion: ['InfusionTanks', 'infuseTypeName', 'amount'],
  pigment: ['PigmentTanks', 'pigmentName', 'amount'],
  slurry: ['SlurryTanks', 'slurryName', 'amount'],
}

/** 入れ物の中身。空なら null */
export function contentOf(data: RawNbt | null, tank: Tank): Content | null {
  for (const [kind, index] of Object.entries(tank.at) as [Substance, number][]) {
    const found = contentIn(data, kind, index)
    if (found) return found
  }
  return null
}

/** 番号の付いた入れ物の中身 */
export const contentIn = (data: RawNbt | null, kind: Substance, index: number): Content | null =>
  contentAt(nbtCompound(nbtEntries(data, TANKS[kind][0]).find((e) => nbtNumber(e, 'Tank') === index) ?? null, 'stored'), kind)

/** 気体・液体 1 つ分の生データ */
export function contentAt(stored: RawNbt | null, kind: Substance): Content | null {
  const [, name, count] = TANKS[kind]
  const id = nbtString(stored, name)
  const amount = nbtNumber(stored, count) ?? 0
  return id !== null && amount > 0 ? { kind, id, amount } : null
}

/** レシピの気体・液体に合うか。量は見ない。液体のタグの中身が分からなければ、同じ名前の液体だけが入るとみなす */
export function matches(book: RecipeBook | null, want: Omit<FluxAmount, 'amount'>, c: Omit<Content, 'amount'>): boolean {
  if (want.kind !== c.kind) return false
  if (want.id === c.id) return true
  if (!want.tag) return false
  if (want.kind !== 'fluid') return TAGGED[want.id]?.includes(c.id) ?? false
  const known = book?.fluidTags?.[want.id]
  return known ? known.includes(c.id) : want.id.replace(/^.*:/, '') === c.id.replace(/^.*:/, '')
}

const roomFor = (made: FluxAmount, tank: Tank, c: Content | null): boolean =>
  (c === null || (c.kind === made.kind && c.id === made.id)) && (c?.amount ?? 0) + made.amount <= tank.capacity

/** 動いているレシピと、動かない理由 */
export interface FluxFound {
  readonly recipe: ProcessingRecipe | null
  readonly inputs: readonly FluxAmount[]
  readonly outputs: readonly FluxAmount[]
  readonly problems: readonly Problem[]
  /** 中に何も入っていない */
  readonly empty: boolean
  /** 足りない気体・液体が、足りるだけ来るとみなした */
  readonly supplied: boolean
  readonly uncertain: boolean
  /** 気体を液体にする向き */
  readonly back: boolean
}

/** 捨てる設定の番号 */
const [IDLE, DUMPING_EXCESS] = [0, 1]

/** 機械の中の物・気体・液体で動くレシピ（MK-FLUX-PICK・MK-FLUX-ROOM） */
export function findFlux(m: FluxMachine, data: RawNbt | null, stacks: ReadonlyMap<number, Stack>, book: RecipeBook | null, assumeSupply: boolean, values: MkValues): FluxFound {
  // 生データの mode が 0 なら、気体を液体にする
  const back = m.twoWay === true && nbtNumber(data, 'mode') !== 1
  const none = { recipe: null, inputs: [], outputs: [], problems: [], empty: false, supplied: false, uncertain: false, back }
  const [tanksIn, tanksOut] = back ? [m.outputs, m.inputs] : [m.inputs, m.outputs]
  const { input, output, extra: extraSlot } = m.slots ?? {}
  const at = (slot: number | undefined): Stack | undefined => (slot === undefined ? undefined : stacks.get(slot))
  const [item, extra, needsItem] = [at(input), at(extraSlot), input !== undefined]
  const inside = tanksIn.map((t): Content | null => {
    if (!extra || !book) return contentOf(data, t)
    const c = chemicalOf('mekanism:gas_conversion', contentOf(data, t), extra, book)
    return c && { kind: 'gas', ...c }
  })
  if (needsItem ? !item : inside.every((c) => c === null)) return { ...none, empty: true }
  if (!book) return { ...none, problems: ['noBook'] }
  const sidesOf = (r: ProcessingRecipe): { inputs: readonly FluxAmount[]; outputs: readonly FluxAmount[] } | null => {
    const f = back ? r.flux!.back : r.flux!
    if (!f) return null
    const fits = (inputs: readonly FluxAmount[]): boolean => inside.every((c, i) => c === null || (inputs[i] !== undefined && matches(book, inputs[i], c)))
    if (fits(f.inputs)) return f
    const turned = [...f.inputs].reverse()
    return m.either && fits(turned) ? { ...f, inputs: turned } : null
  }
  const byKind = book.recipes.filter((r) => r.type === m.recipe && (!needsItem || accepts(book, ingredientOf(r, 0), countOf(r, 0), item, r.measured?.except)) && sidesOf(r) !== null)
  const enough = byKind.filter((r) => sidesOf(r)!.inputs.every((want, i) => (inside[i] ? inside[i].amount >= want.amount : assumeSupply)))
  const order = gameRecipeOrder(book, enough)
  const recipe = order.recipes[0]
  if (!recipe && item && unknownFood(m.recipe, item.id)) return { ...none, problems: ['unknownFood'] }
  if (!recipe) return { ...none, problems: [byKind.length > 0 ? 'noChemical' : 'noRecipe'] }
  const { inputs, outputs } = sidesOf(recipe)!
  const dumps = tanksOut.map((_, i) => (m.dumps && nbtNumber(data, m.dumps[i]!)) ?? IDLE)
  const held = tanksOut.map((t) => contentOf(data, t))
  const roomy = outputs.every((made, i) => dumps[i] !== IDLE || roomFor(made, tanksOut[i]!, held[i]!))
  // 両方とも、あふれた分だけ捨てる設定なら、両方が残す量に届くと止まる
  const kept = dumps.length > 0 && dumps.every((d, i) => d === DUMPING_EXCESS && (held[i]?.amount ?? 0) >= Math.floor(tanksOut[i]!.capacity * values.get('general.auto_eject.dumpExcessKeepRatio')))
  if (!roomy || kept || !fits(recipe.results[0], at(output))) return { ...none, problems: ['full'] }
  return { recipe, inputs, outputs, problems: [], empty: false, supplied: inputs.some((_, i) => !inside[i]), uncertain: !order.known, back }
}

/** 速さ。1 回の時間と、同時にする回数 */
export interface FluxRates extends Rates {
  readonly times: number
  /** 電気が満ちているときの、1 tick に進む tick の数（MK-FLUX-CHARGE） */
  readonly most?: number
}

/** 光で動く機械の、正午の晴れの速さ。1 tick の回数（MK-FLUX-SUN） */
export type SunRate = number

/** 1 回の時間・1 tick の回数・電気（MK-FLUX-SPEED・MK-FLUX-POWER） */
export function fluxRates(values: MkValues, m: FluxMachine, up: Upgrades, recipe: ProcessingRecipe | null, sun: SunRate): FluxRates {
  if (!m.power) {
    const whole = Math.trunc(sun)
    return { ticks: whole > 0 ? 1 : Math.ceil(1 / sun), times: Math.max(whole, 1), power: 0, capacity: 0, gas: 1 }
  }
  const { usage, storage } = m.power
  const flux = recipe?.flux
  const base = usage === 'separator' ? values.get('general.energy_conversion.HydrogenEnergyDensity') * 2 * (flux?.factor ?? 1) : values.get(usage) + (flux?.power ?? 0)
  const long = typeof m.speed === 'number' ? m.speed : m.speed === 'many' ? 1 : (flux?.duration ?? 1)
  const rates = upgraded(values, up, base, values.get(storage), long)
  if (m.speed === 'charge') return { ...rates, times: 1, most: Math.max(Math.trunc(Math.sqrt(rates.capacity / rates.power)), 1) }
  if (m.speed !== 'many') return { ...rates, times: 1 }
  // 電気分解装置の 1 回の電気は、アップグレードで変わらない
  const power = usage === 'separator' ? base : rates.power
  // 割る前に、ためた電気の小数を切り捨てる
  return { ...rates, ticks: 1, power, times: Math.min(2 ** (up.speed * 8), Math.trunc(Math.trunc(rates.capacity) / power)) }
}

/** 1 秒に使う・できる量 */
export const perSecond = (amount: number, rates: FluxRates): number => (amount * rates.times * 20) / rates.ticks
/** 1 秒に使う量。溶解室の気体は 1 tick ごとに使う。平均（MK-GAS-USE） */
export const usedPerSecond = (m: FluxMachine, amount: number, rates: FluxRates): number => (m.perTick ? amount * rates.gas * 20 : perSecond(amount, rates))

/** 入れ物ごとの、1 tick に使う量と作る量 */
export interface TankWork {
  readonly kind: Substance
  readonly index: number
  readonly id: string
  /** id がタグの名前。入れ物が空のときだけ */
  readonly tag?: true
  readonly perTick: number
}
export function fluxTanks(m: FluxMachine, found: FluxFound, rates: FluxRates, data: RawNbt | null): { readonly uses: readonly TankWork[]; readonly makes: readonly TankWork[] } {
  const [into, out] = found.back ? [m.outputs, m.inputs] : [m.inputs, m.outputs]
  const list = (amounts: readonly FluxAmount[], tanks: readonly Tank[], rate: (a: FluxAmount) => number): TankWork[] =>
    amounts.map((a, i) => {
      const index = tanks[i]!.at[a.kind]!
      // タグの材料は、中に入っているもの。空なら、タグに合うものを何でも受ける
      const id = contentIn(data, a.kind, index)?.id
      return { kind: a.kind, index, id: id ?? a.id, ...(a.tag && !id ? { tag: true } : {}), perTick: rate(a) / 20 }
    })
  return { uses: list(found.inputs, into, (a) => usedPerSecond(m, a.amount, rates)), makes: list(found.outputs, out, (a) => perSecond(a.amount, rates)) }
}
