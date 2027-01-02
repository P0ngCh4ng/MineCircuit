// 機械の中の物で動くレシピと、段を上げたあとの値（docs/gregtech.md「機械」。GT-RECIPE-PICK・GT-OVERCLOCK・GT-CHANCE・GT-FUELS）。

import type { ProcessingRecipe, RecipeBook, TieredInput, TieredFluid, TieredOutput, TieredRecipe } from '../../io/modpack/recipes'
import { tierOf, voltageOf, tankSize, type MachineSpec } from './gtBlocks'
import { fluidInTag, itemInTag, stackSize, type Fluid, type Stack } from './gtItems'
import type { Work } from './gtSim'

/** 機械で使う形にしたレシピ */
export interface GtRecipe {
  readonly id: string
  readonly duration: number
  /** 1 tick の電圧と電流 */
  readonly voltage: number
  readonly amps: number
  readonly outputs: readonly TieredOutput[]
  readonly fluidsOut: readonly TieredFluid[]
  readonly conditions: readonly string[]
}

export type Picked =
  | { readonly found: GtRecipe; readonly others: number }
  | { readonly problem: 'noRecipe' | 'full' }

/** 電気炉は、本体の精錬のレシピを 4 EU/t で使う（GT-SMELTING） */
function tieredOf(r: ProcessingRecipe): TieredRecipe {
  return r.tiered ?? { use: 4, inputs: [{ items: r.items, tags: r.tags, count: 1 }], fluidsIn: [], outputs: r.results.map(({ item, count }) => ({ item, count })), fluidsOut: [] }
}

const outputRecipe = (r: ProcessingRecipe, t: TieredRecipe): GtRecipe => ({
  id: r.id,
  duration: r.duration,
  voltage: t.use ?? 0,
  amps: t.amps ?? 1,
  outputs: t.outputs,
  fluidsOut: t.fluidsOut,
  conditions: t.conditions ?? [],
})

export interface Contents {
  readonly items: readonly Stack[]
  readonly fluids: readonly Fluid[]
  /** 回路の番号。入れていなければ null */
  readonly circuit: number | null
  readonly itemsOut: readonly Stack[]
  readonly fluidsOut: readonly Fluid[]
}

const takesItem = (book: RecipeBook, want: TieredInput, id: string): boolean => want.items.includes(id) || want.tags.some((t) => itemInTag(book, t, id))
export const takesFluid = (book: RecipeBook | null, want: TieredFluid, id: string): boolean => want.fluids.includes(id) || want.tags.some((t) => fluidInTag(book, t, id))

/** 中の物で足りるか。なくならない材料も要る */
function matches(book: RecipeBook, t: TieredRecipe, c: Contents): boolean {
  const items = c.items.map((s) => ({ id: s.id, left: s.count }))
  for (const want of t.inputs) {
    if (want.circuit !== undefined) {
      if (want.circuit !== c.circuit) return false
      continue
    }
    let need = want.count
    for (const s of items) {
      if (need === 0) break
      if (s.left === 0 || !takesItem(book, want, s.id)) continue
      const used = Math.min(need, s.left)
      s.left -= used
      need -= used
    }
    if (need > 0) return false
  }
  return t.fluidsIn.every((want) => c.fluids.some((f) => f.amount >= want.amount && takesFluid(book, want, f.id)))
}

/** できる物が、出口に入るか（GT-OUTPUT）。確率でできる物も、全部が入る空きが要る */
function fits(outputs: readonly TieredOutput[], fluidsOut: readonly TieredFluid[], spec: MachineSpec, tier: number, c: Contents): boolean {
  const slots: { id: string; count: number }[] = c.itemsOut.map((s) => ({ id: s.id, count: s.count }))
  for (const out of outputs) {
    let left = out.count
    for (const s of slots) {
      if (s.id !== out.item) continue
      const added = Math.min(left, stackSize(s.id) - s.count)
      s.count += added
      left -= added
    }
    while (left > 0) {
      if (slots.length >= spec.slots[1]) return false
      const count = Math.min(left, stackSize(out.item))
      slots.push({ id: out.item, count })
      left -= count
    }
  }
  const tanks = c.fluidsOut.map((f) => ({ ...f }))
  for (const out of fluidsOut) {
    const id = out.fluids[0]
    if (id === undefined) continue
    const same = tanks.find((f) => f.id === id)
    if (same ? same.amount + out.amount > tankSize(spec.tank, tier) : tanks.length >= spec.slots[3]) return false
    if (same) same.amount += out.amount
    else tanks.push({ id, amount: out.amount })
  }
  return true
}

/** 粉砕機が出す物の数の上限（GT-MACERATOR） */
export function limitOutputs(name: string, tier: number, outputs: readonly TieredOutput[]): readonly TieredOutput[] {
  if (name !== 'macerator') return outputs
  const limit = tier <= 2 ? 1 : tier === 3 ? 3 : 4
  if (outputs.length <= limit) return outputs
  const sure = outputs.filter((o) => o.chance === undefined)
  return [...sure, ...outputs.filter((o) => o.chance !== undefined)].slice(0, limit)
}

/** 粉の大きさと個数。分解のレシピでは、これが同じなら材料の量も同じ */
const amountOf = ({ item, count }: TieredOutput): string => `${/:(tiny|small)_/.exec(item)?.[1]} ${count}`

/** 出口の上限で出ない物のうち、出る物と量が同じもの。分解のレシピでは、どちらが出るかがゲームの起動ごとに変わりうる（GT-MACERATOR） */
export function tiedOutput(name: string, tier: number, { id, outputs }: Pick<GtRecipe, 'id' | 'outputs'>): string | null {
  if (!id.startsWith('gtceu:macerator/macerate_')) return null
  const kept = limitOutputs(name, tier, outputs)
  return outputs.find((o) => !kept.includes(o) && o.chance === undefined && amountOf(o) === amountOf(kept.at(-1)!))?.item ?? null
}

/** 機械の中の物で動くレシピ。last は、前に動いたレシピの ID（GT-RECIPE-PICK） */
export function pickRecipe(book: RecipeBook, name: string, spec: MachineSpec, tier: number, c: Contents, last: string | null): Picked {
  const candidates = book.recipes.flatMap((r) => {
    if (r.type !== spec.recipe) return []
    const t = tieredOf(r)
    return (t.inputs.length > 0 || t.fluidsIn.length > 0) && matches(book, t, c) ? [outputRecipe(r, t)] : []
  })
  if (candidates.length === 0) return { problem: 'noRecipe' }
  const open = candidates.filter((r) => fits(limitOutputs(name, tier, r.outputs), r.fluidsOut, spec, tier, c))
  if (open.length === 0) return { problem: 'full' }
  return { found: open.find((r) => r.id === last) ?? open[0]!, others: open.length - 1 }
}

/** ボイラーの燃料 1 回の量と、燃える時間 */
export interface BoilerBurn {
  readonly id: string
  readonly amount: number
  readonly ticks: number
}

const BOILER = 'gtceu:steam_boiler'

/** ボイラーの燃料（GT-BOILER-FUEL）。レシピを読んでいなければ null */
export function boilerFuelOf(book: RecipeBook | null, fuel: Stack | Fluid, tier: 0 | 1): BoilerBurn | 'unusable' | null {
  const recipes = (book?.recipes ?? []).filter((r) => r.type === BOILER)
  if (!book || recipes.length === 0) return null
  for (const { tiered, duration } of recipes) {
    const item = 'count' in fuel ? tiered!.inputs.find((i) => takesItem(book, i, fuel.id)) : undefined
    const fluid = 'count' in fuel ? undefined : tiered!.fluidsIn.find((f) => takesFluid(book, f, fuel.id))
    const amount = item?.count ?? fluid?.amount
    if (amount !== undefined) return { id: fuel.id, amount, ticks: Math.max(1, Math.trunc(duration / (tier + 1))) }
  }
  return 'unusable'
}

/** 段の高い機械で速くなったあとの値。機械の段が足りなければ null（GT-OVERCLOCK） */
export function overclock(r: Pick<GtRecipe, 'voltage' | 'amps' | 'duration'>, tier: number, limit: number): Work | null {
  if (tierOf(r.voltage) > tier) return null
  const total = tierOf(r.voltage * r.amps)
  let times = r.voltage === 0 ? 0 : limit - total - (total === 0 ? 1 : 0)
  let { voltage } = r
  let factor = 1
  for (; times > 0; times--) {
    if (voltage * r.amps * 4 > voltageOf(limit) || r.duration * factor * 0.5 < 1) break
    voltage *= 4
    factor *= 0.5
  }
  return { voltage, amps: r.amps, duration: Math.max(1, Math.trunc(r.duration * factor)) }
}

/** 燃料 → 1 回の量（mB）と時間（tick）。どれも 32 EU/t（GT-FUELS） */
const FUELS: Readonly<Record<string, Readonly<Record<string, readonly [amount: number, ticks: number]>>>> = {
  combustion_generator: {
    naphtha: [1, 10], sulfuric_light_fuel: [4, 5], methanol: [4, 8], ethanol: [1, 6], octane: [2, 5], bio_diesel: [1, 8], light_fuel: [1, 10],
    diesel: [1, 15], cetane_boosted_diesel: [2, 45], rocket_fuel: [16, 125], gasoline: [1, 50], high_octane_gasoline: [1, 100], toluene: [1, 10],
    oil_light: [32, 5], oil_medium: [64, 15],
  },
  steam_turbine: { steam: [640, 10] },
  gas_turbine: {
    natural_gas: [8, 5], wood_gas: [8, 6], sulfuric_gas: [32, 25], sulfuric_naphtha: [4, 5], coal_gas: [1, 3], methane: [2, 7], ethylene: [1, 4],
    refinery_gas: [1, 5], ethane: [4, 21], propene: [1, 6], butadiene: [16, 102], propane: [4, 29], butene: [1, 8], phenol: [1, 9], benzene: [1, 11],
    butane: [4, 37], lpg: [1, 10], nitrobenzene: [1, 40],
  },
}
export const FUEL_POWER = 32

export interface Fuel {
  readonly amount: number
  readonly ticks: number
  /** 1 tick に作る電気（並べる前） */
  readonly power: number
  readonly source: 'modpack' | 'builtin'
}

/** 発電機の燃料。Modpack のレシピがあればそれを使う。燃料にならなければ null */
export function fuelOf(book: RecipeBook | null, recipe: string, fluid: string): Fuel | null {
  const listed = book?.recipes.filter((r) => r.type === `gtceu:${recipe}` && r.tiered?.make !== undefined) ?? []
  if (listed.length > 0) {
    for (const r of listed) {
      const want = r.tiered!.fluidsIn[0]
      if (want && takesFluid(book, want, fluid)) return { amount: want.amount, ticks: r.duration, power: r.tiered!.make!, source: 'modpack' }
    }
    return null
  }
  const name = fluid.startsWith('gtceu:') ? fluid.slice(6) : ''
  const table = FUELS[recipe]!
  return Object.hasOwn(table, name) ? { amount: table[name]![0], ticks: table[name]![1], power: FUEL_POWER, source: 'builtin' } : null
}
