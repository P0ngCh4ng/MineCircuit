// Vinery の、かまど・鍋・樽・圧搾機が動くかと、今ある物でできる数（docs/vinery.md。#472）。

import type { ProcessingRecipe, RecipeBook } from '../../io/modpack/recipes'
import { furnaceTicks } from '../furnaceFuel'
import type { RecipeOrder } from '../recipeOrder'
import { APPLE_MASH, barrelRecipes, leftoverOf, ovenRecipes, potRecipes, useAll, useOnce, WINE_BOTTLE, type VnSlots } from './vnBlocks'

/** 枠の番号（VN-PORTS） */
export const OVEN = { size: 5, fuel: 3, output: 4, ticks: 240 } as const
export const POT = { size: 8, bottle: 6, output: 7, ticks: 600 } as const
export const BARREL = { size: 6, bottle: 0, output: 1, ticks: 50 } as const
export const PRESS = { size: 2, output: 1, ticks: 72 } as const
const STACK = 64

/** Vinery が足す燃料（VN-OVEN-FUEL） */
const OWN_FUELS = ['cherry_fence', 'cherry_fence_gate', 'stackable_log', 'fermentation_barrel'].map((n) => `vinery:${n}`)
export const fuelTicks = (id: string): number | null => (OWN_FUELS.includes(id) ? 300 : furnaceTicks(id))

/** かまどが燃料で焼ける tick（VN-OVEN-FUEL）。燃える時間の分からない燃料は 0 とする */
export function ovenHeat(slots: VnSlots, burning: number): number {
  const fuel = slots.get(OVEN.fuel)
  // 燃料の枠が空の間は焼けない
  if (!fuel) return 0
  const each = fuelTicks(fuel.id) ?? 0
  // 最後の 1 個は、燃やした時に枠が空になるので焼けない。バケツが残る溶岩は別
  return Math.max(0, burning - 1) + each * (leftoverOf(fuel.id) ? 1 : fuel.count - 1)
}

/** 1 回分のできた物を、出口の枠に足せるか（VN-FULL）。足すと 64 を超えることもある */
const roomFor = (slots: VnSlots, output: number, item: string): boolean => {
  const held = slots.get(output)
  return !held || (held.id === item && held.count < STACK)
}

export type Machine = 'oven' | 'pot' | 'barrel'

const SPEC = { oven: OVEN, pot: POT, barrel: BARREL } as const

export const recipesFor = (machine: Machine, book: RecipeBook, slots: VnSlots): RecipeOrder => (machine === 'oven' ? ovenRecipes : machine === 'pot' ? potRecipes : barrelRecipes)(book, slots)

/** 入れる瓶や器（VN-POT-VESSEL・VN-BARREL-VESSEL） */
export const vesselOf = (machine: 'pot' | 'barrel', recipe: ProcessingRecipe): string => (machine === 'barrel' ? WINE_BOTTLE : recipe.servedIn!)

/** 材料のほかで、止まっている理由。なければ null */
export function blockedBy(machine: Machine, recipe: ProcessingRecipe, slots: VnSlots): 'vessel' | 'output' | null {
  if (machine !== 'oven' && slots.get(SPEC[machine].bottle)?.id !== vesselOf(machine, recipe)) return 'vessel'
  const { output } = SPEC[machine]
  return (machine === 'barrel' ? slots.has(output) : !roomFor(slots, output, recipe.results[0]!.item)) ? 'output' : null
}

/** 1 回作ったあとの枠 */
export function afterOnce(machine: Machine, book: RecipeBook, recipe: ProcessingRecipe, before: VnSlots): VnSlots {
  const made = recipe.results[0]!
  const ingredients = recipe.ingredients!
  const slots = new Map(machine === 'barrel' ? useAll(book, ingredients, before) : useOnce(book, ingredients, before, machine === 'oven' ? 3 : 6, machine === 'oven'))
  const { output } = SPEC[machine]
  slots.set(output, { id: made.item, count: (slots.get(output)?.count ?? 0) + made.count })
  if (machine !== 'oven') {
    const n = SPEC[machine].bottle
    const bottle = slots.get(n)!
    if (bottle.count > 1) slots.set(n, { ...bottle, count: bottle.count - 1 })
    else slots.delete(n)
  }
  return slots
}

/** 今ある物で作れる回数と、止まったあとの枠。limit は、燃料や時間で決まる上限。take なら、できた物を毎回取り出す */
export function runOut(machine: Machine, book: RecipeBook, start: VnSlots, limit: number, take: boolean): { readonly times: number; readonly slots: VnSlots } {
  let slots = start
  let times = 0
  while (times < limit) {
    const recipe = recipesFor(machine, book, slots).recipes[0]
    if (!recipe || blockedBy(machine, recipe, slots) !== null) break
    const next = new Map(afterOnce(machine, book, recipe, slots))
    if (take) next.delete(SPEC[machine].output)
    slots = next
    times++
  }
  return { times, slots }
}

/** 圧搾機（VN-PRESS）。リンゴだけを、潰したリンゴにする */
export function pressState(slots: VnSlots): { readonly runs: boolean; readonly apples: number; readonly full: boolean } {
  const input = slots.get(0)
  const apples = input?.id === 'minecraft:apple' ? input.count : 0
  const full = !roomFor(slots, PRESS.output, APPLE_MASH)
  return { runs: apples > 0 && !full, apples, full }
}
