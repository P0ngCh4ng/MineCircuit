// 溶かす・混ぜる・燃料を使う動きを、4 tick の周期ごとに進める計算（docs/hephaestus.md「溶かす」「合金」「燃料」）。
// 物の追加と取り出しはないとみなし、何も起きなくなるまで進める。

import type { Fluid, Stack } from './hpBlocks'
import type { HpRecipe, HpRecipes, Picked } from './hpRecipes'
import type { HpValues } from './hpValues'

/** これより長くは進めない（周期の数） */
export const MAX_CYCLES = 20_000
const TICKS_PER_CYCLE = 4
/** 固体の燃料の温度 */
const SOLID_TEMPERATURE = 800
/** 溶けたが、液体の入る所がない印 */
const NO_SPACE = -1

/** 溶けた液体を入れる所。single なら、1 種類だけ入る */
export class Tank {
  readonly fluids: { id: string; amount: number }[]

  constructor(
    fluids: readonly Fluid[],
    readonly capacity: number,
    private readonly single: boolean,
  ) {
    this.fluids = fluids.map((f) => ({ ...f }))
  }

  room(id: string): number {
    if (this.single && this.fluids.some((f) => f.id !== id)) return 0
    return Math.max(0, this.capacity - this.fluids.reduce((n, f) => n + f.amount, 0))
  }

  /** 入るだけ入れる */
  fill(id: string, amount: number): void {
    const put = Math.min(amount, this.room(id))
    if (put <= 0) return
    const same = this.fluids.find((f) => f.id === id)
    if (same) same.amount += put
    else this.fluids.push({ id, amount: put })
  }

  /** 材料を使う。空になった液体は、並びから消える */
  take(use: ReadonlyMap<number, number>): void {
    for (const [i, n] of use) this.fluids[i]!.amount -= n
    this.fluids.splice(0, this.fluids.length, ...this.fluids.filter((f) => f.amount > 0))
  }
}

/** 燃料の置き場所 1 つ。uses 回まで使える */
export interface FuelSource {
  uses: number
  readonly duration: number
  readonly temperature: number
}

/** 液体の燃料。燃料にならなければ null */
export function liquidFuel(recipes: HpRecipes, fluid: Fluid | null): FuelSource | null {
  const f = fluid && recipes.fuel(fluid.id)
  return f && { uses: Math.floor(fluid.amount / f.amount), duration: f.duration, temperature: f.temperature }
}

/** 固体の燃料が燃える長さ（tick。Minecraft のかまど）。物かタグで調べる。どれにもなければ null */
const BURN_ITEMS: Readonly<Record<string, number>> = { coal: 1600, charcoal: 1600, coal_block: 16_000, blaze_rod: 2400, dried_kelp_block: 4001, lava_bucket: 20_000, stick: 100 }
const BURN_TAGS: Readonly<Record<string, number>> = { 'minecraft:logs_that_burn': 300, 'minecraft:planks': 300 }

export function solidFuel(recipes: HpRecipes, stack: Stack): FuelSource | null {
  const tag = Object.keys(BURN_TAGS).find((t) => recipes.book.itemTags[t]?.includes(stack.id))
  const time = stack.id.startsWith('minecraft:') ? (BURN_ITEMS[stack.id.slice('minecraft:'.length)] ?? (tag && BURN_TAGS[tag])) : undefined
  return time ? { uses: stack.count, duration: Math.trunc(time / 4), temperature: SOLID_TEMPERATURE } : null
}

/** 燃料の取り方（HP-FUEL）。最後に見た置き場所を先に見て、なければ順に探す */
export class Fuel {
  /** 今の燃料の残りと温度 */
  left: number
  temperature: number
  /** 使った回数 */
  used = 0
  private last = -1

  constructor(
    private readonly sources: readonly (FuelSource | null)[],
    left: number,
    temperature: number,
  ) {
    this.left = left
    this.temperature = temperature
  }

  /** 次に取れる燃料の温度。なければ 0 */
  peek(): number {
    const order = [this.last, ...this.sources.keys()].filter((i, n) => i >= 0 && (n === 0 || i !== this.last))
    for (const i of order) {
      this.last = i
      const s = this.sources[i]
      if (s && s.uses > 0) return s.temperature
    }
    return 0
  }

  take(): void {
    this.temperature = this.peek()
    if (this.temperature === 0) return
    const s = this.sources[this.last]!
    s.uses--
    this.used++
    this.left += s.duration
  }

  burn(rate: number): void {
    this.left = Math.max(0, this.left - rate)
  }
}

/** 溶かす枠 1 つ。time・required・temp は生データの値 */
export interface Slot {
  readonly stack: Stack
  readonly picked: Picked | null
  time: number
  required: number
  readonly temp: number
}

export type FurnacePlace = 'melter' | 'smeltery' | 'foundry'

export interface Furnace {
  readonly place: FurnacePlace
  readonly slots: readonly Slot[]
  readonly tank: Tank
  readonly fuel: Fuel
  /** 1 周期に減る燃料。溶解機では、2 回に分けて減る 1 回分 */
  readonly fuelRate: number
}

export interface MeltResult {
  /** 最後に物が溶けるか混ざるまでの tick */
  readonly ticks: number
  /** 溶けた物の数 */
  readonly melted: number
  /** 混ぜたレシピと回数 */
  readonly alloyed: ReadonlyMap<HpRecipe, number>
  /** 残った枠 */
  readonly left: readonly Slot[]
  /** 上限まで進めても終わらなかった */
  readonly cut: boolean
}

/** 溶かしてできる液体（HP-MELT-OUTPUT・HP-ORE-RATE・HP-BYPRODUCT）。1 つ目が主 */
export function meltOutputs(values: HpValues, place: FurnacePlace, recipe: HpRecipe): Fluid[] {
  const outputs = place === 'foundry' ? recipe.molten.outputs : recipe.molten.outputs.slice(0, 1)
  return outputs.map((o, i) => ({ id: o.fluid, amount: o.rate ? values.boost(i === 0 ? place : 'foundry_byproduct', o.rate, o.amount) : o.amount }))
}

/** 混ぜるレシピを並びの順に試すか、逆の順に試すか。ゲームでは毎回でたらめ */
export type AlloyOrder = 'forward' | 'backward'

/** 何も起きなくなるか、cycles 回の周期が終わるまで進める（HP-MELT・HP-FUEL-RATE・HP-ALLOY） */
export function runFurnace(recipes: HpRecipes, values: HpValues, f: Furnace, order: AlloyOrder = 'forward', cycles = MAX_CYCLES): MeltResult {
  const { tank, fuel } = f
  let slots = [...f.slots]
  const alloys = f.place === 'smeltery' ? [...recipes.of('alloy')] : []
  if (order === 'backward') alloys.reverse()
  const alloyed = new Map<HpRecipe, number>()
  let ticks = 0

  const canHeat = (s: Slot, temperature: number): boolean => s.required > 0 && s.time !== NO_SPACE && temperature >= s.temp
  /** 混ぜられるなら、使う量 */
  const alloyUse = (r: HpRecipe, temperature: number): Map<number, number> | null => {
    const use = temperature >= r.molten.temperature ? recipes.alloyUse(r, tank.fluids, true) : null
    const drained = use ? [...use.values()].reduce((a, b) => a + b, 0) : 0
    return use && r.molten.outputs[0]!.amount - drained <= tank.room('') ? use : null
  }
  /** 溶けた物を液体にする。主の液体が全部入らなければ、入るまで待つ */
  const finish = (s: Slot): boolean => {
    if (!s.picked) {
      s.required = 0
      return false
    }
    const [main, ...more] = meltOutputs(values, f.place, s.picked.recipe)
    if (tank.room(main!.id) < main!.amount) {
      s.time = NO_SPACE
      return false
    }
    for (const o of [main!, ...more]) tank.fill(o.id, o.amount)
    slots = slots.filter((x) => x !== s)
    return true
  }
  /** 溶かす 1 回分。何かが変われば true */
  const heat = (now: number): boolean => {
    let changed = false
    for (const s of [...slots]) {
      if (s.time === NO_SPACE || (fuel.left > 0 && canHeat(s, fuel.temperature) && s.time >= s.required)) {
        if (!finish(s)) continue
        ticks = now
        changed = true
      } else if (fuel.left <= 0) {
        if (s.time <= 0 || s.required <= 0) continue
        s.time -= 5
        changed = true
      } else if (canHeat(s, fuel.temperature)) {
        s.time += Math.trunc(fuel.temperature / 100)
        changed = true
      }
    }
    return changed
  }

  let cycle = 0
  for (; cycle < cycles; cycle++) {
    let changed = false
    if (fuel.left <= 0) {
      const next = fuel.peek()
      if (next > 0 && (slots.some((s) => canHeat(s, next)) || alloys.some((r) => alloyUse(r, next)))) {
        fuel.take()
        changed = true
      }
    }
    const burning = fuel.left > 0
    const now = cycle * TICKS_PER_CYCLE + 1
    if (heat(now)) changed = true
    if (f.place === 'melter') {
      fuel.burn(f.fuelRate)
      if (heat(now + 2)) changed = true
    }
    if (fuel.left > 0) {
      const present = alloys.filter((r) => recipes.alloyUse(r, tank.fluids, false))
      for (const r of present) {
        const use = alloyUse(r, fuel.temperature)
        if (!use) continue
        tank.take(use)
        tank.fill(r.molten.outputs[0]!.fluid, r.molten.outputs[0]!.amount)
        alloyed.set(r, (alloyed.get(r) ?? 0) + 1)
        ticks = now + 1
        changed = true
      }
    }
    fuel.burn(f.fuelRate)
    // 燃料が切れていて、何も変わらなければ、このあとも変わらない
    if (!changed && !burning) break
  }
  return { ticks, melted: f.slots.length - slots.length, alloyed, left: slots, cut: cycle >= cycles }
}

export interface AlloyerResult {
  readonly recipe: HpRecipe
  readonly uncertain: boolean
  /** 1 回にできる量 */
  readonly fluid: Fluid
  /** 材料・燃料・出口の空きで決まる、できる回数 */
  readonly times: number
  /** 燃料がないので、始まらない */
  readonly noFuel: boolean
}

/** 合金機（HP-ALLOYER）。4 tick に 1 回、1 つのレシピだけを使う */
export function runAlloyer(recipes: HpRecipes, inputs: readonly (Fluid | null)[], tank: Tank, fuel: Fuel): AlloyerResult | null {
  const temperature = fuel.left > 0 ? fuel.temperature : fuel.peek()
  // 燃料がなければ、温度は見ない（何ができるはずかを出すため）
  const heatOk = (r: HpRecipe): boolean => temperature === 0 || temperature >= r.molten.temperature
  const picked = recipes.pick(recipes.of('alloy').filter((r) => heatOk(r) && recipes.alloyUse(r, inputs, true) && tank.room(r.molten.outputs[0]!.fluid) >= r.molten.outputs[0]!.amount))
  if (!picked) return null
  const [out] = picked.recipe.molten.outputs
  const use = recipes.alloyUse(picked.recipe, inputs, true)!
  const byInput = [...use].map(([i, n]) => Math.floor(inputs[i]!.amount / n))
  const byRoom = Math.floor(tank.room(out!.fluid) / out!.amount)
  return { ...picked, fluid: { id: out!.fluid, amount: out!.amount }, times: Math.min(...byInput, byRoom), noFuel: temperature === 0 }
}
