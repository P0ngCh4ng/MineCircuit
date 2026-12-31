// ボイラー・蒸気タービン・組立機の、1 tick の量と時間（docs/astral-generators.md）。

import type { RawNbt } from '../../domain/nbt'
import type { ProcessingRecipe, RecipeBook } from '../../io/modpack/recipes'
import { nbtCompound, nbtNumber, nbtString } from '../nbtValues'
import { gameRecipeOrder } from '../recipeOrder'
import type { AgValues } from './agValues'

/** ボイラーの熱の上限。1 tick に 1 ずつ上がる */
export const MAX_HEAT = 600
/** 蒸気タービンの回転数の上限。超えている間は、蒸気を取り込まない */
const MAX_ROTOR = 3600

/** 1 tick の量（droplet） */
export interface BoilerRate {
  readonly water: number
  readonly steam: number
}

/** その熱のときに、1 tick に使う水（droplet）。沸く熱より低ければ 0（AG-BOILER） */
export function waterAtHeat(values: AgValues, heat: number): number {
  return heat < values.get('waterBoilingPoint') ? 0 : Math.max(0, Math.trunc(values.get('idealWaterConsumption') * (heat / MAX_HEAT)))
}

/** 熱が上がりきったあとの量（AG-BOILER）。水の入口と蒸気の出口の大きさで頭打ちになる */
export function boilerRate(values: AgValues, waterSize: number, steamSize: number): BoilerRate {
  const water = Math.min(waterAtHeat(values, MAX_HEAT), waterSize)
  return { water, steam: Math.min(water * values.get('steamExpansionRatio'), steamSize) }
}

export interface TurbineRate {
  /** 1 tick に使う蒸気（droplet）の平均 */
  readonly steam: number
  /** 1 tick に作る電気（E）の平均 */
  readonly energy: number
}

export interface TurbineStep extends TurbineRate {
  readonly rotor: number
}

/** 1 tick 分（AG-TURBINE）。steam は入口にある蒸気、room は電気の出口の空き */
export function turbineStep(values: AgValues, before: number, steam: number, room: number): TurbineStep {
  const rotor = before > 0 ? before - Math.max(1, Math.trunc(before * values.get('dragCoefficient'))) : before
  const energy = rotor > 0 ? Math.min(Math.trunc(rotor * values.get('energyMultiplier')), room) : 0
  const used = rotor <= MAX_ROTOR && energy < room ? Math.min(steam, Math.trunc(values.get('maxSteamIntake'))) : 0
  return { rotor: rotor + Math.trunc(used * values.get('acceleratorFactor')), steam: used, energy }
}

/**
 * 落ち着いたあとの量の平均（AG-TURBINE）。蒸気は 1 tick に steam まで届き、作った電気はすぐ運び出されるとみなす。
 * 回転数は整数で、同じ値に戻ったら、そこからは同じことを繰り返す
 */
export function turbineRate(values: AgValues, steam: number, energySize: number): TurbineRate {
  const seen = new Map<number, number>()
  const history: TurbineRate[] = []
  let rotor = 0
  while (!seen.has(rotor)) {
    seen.set(rotor, history.length)
    const step = turbineStep(values, rotor, steam, energySize)
    rotor = step.rotor
    history.push(step)
  }
  const loop = history.slice(seen.get(rotor))
  const mean = (key: keyof TurbineRate): number => loop.reduce((s, x) => s + x[key], 0) / loop.length
  return { steam: mean('steam'), energy: mean('energy') }
}

export type AssemblerResult = { readonly recipe: ProcessingRecipe; readonly uncertain: boolean } | { readonly problem: 'noBook' | 'empty' | 'noRecipe' }

const INPUT_SLOTS = 9

/** 組立機が使うレシピ（AG-ASSEMBLER-PICK）。電気は、足りるだけ届くとみなす */
export function assemblerRecipe(data: RawNbt | null, book: RecipeBook | null): AssemblerResult {
  if (!book) return { problem: 'noBook' }
  const items = data?.value.get('Items')
  const stacks = (items?.type === 'list' ? items.value : []).flatMap((s) => {
    if (s.type !== 'compound') return []
    return [{ slot: nbtNumber(s, 'Slot') ?? 0, id: nbtString(s, 'id') ?? '', count: nbtNumber(s, 'Count') ?? 0 }]
  })
  const inputs = stacks.filter((s) => s.slot < INPUT_SLOTS)
  if (inputs.length === 0) return { problem: 'empty' }
  const tank = nbtCompound(data, 'fluidContainer')
  const fluid = nbtString(nbtCompound(tank, 'variant'), 'fluid')
  const amount = nbtNumber(tank, 'amount') ?? 0
  const output = stacks.find((s) => s.slot === INPUT_SLOTS)
  const candidates = book.recipes.filter((r) => {
    if (r.type !== 'astralgenerators:assembler') return false
    const { inputs: wants, tank: need } = r.powered!
    if (need!.fluid !== fluid || need!.amount > amount) return false
    return wants.every((w) => inputs.filter((s) => w.items.includes(s.id) || w.tags.some((t) => book.itemTags[t]?.includes(s.id))).reduce((n, s) => n + s.count, 0) >= w.count)
  })
  const order = gameRecipeOrder(book, candidates)
  const recipe = order.recipes[0]
  // できる物が出口に入らなければ、始めない。重ねられる数は 64 とみなす
  if (!recipe || (output && recipe.results.some((r) => r.item !== output.id || r.count + output.count > 64))) return { problem: 'noRecipe' }
  return { recipe, uncertain: !order.known }
}
