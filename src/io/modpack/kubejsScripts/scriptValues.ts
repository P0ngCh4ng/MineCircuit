// スクリプトの中の物の書き方（`"3x minecraft:stone"`、`Item.of(…).withChance(…)` など）を、レシピのデータに直す。
// docs/create-throughput.md「KubeJS のスクリプトのレシピ」。

import { fluidContainers, isFluidContainer, resultNbt, wholeAmount, type CraftingIngredient, type FluidIngredient, type RecipeResult } from '../recipes/recipeFormat'
import { isSvalInternalName } from './svalNames'

/** KubeJS 2101 の `.withChance(…)` のエラー（`ItemStackKJS.withChance` の文を短くしたもの） */
export const KUBEJS_2101_NO_CHANCE = '.withChance() は Minecraft 1.21 の KubeJS では使えません（CreateItem.of(物, 確率) を使う）'

/**
 * 作り物の `Item.of` などが返す値。スクリプトからは `.withChance(c)` などで変える。
 * 知らない項目（`.ignoreNBT()`・`.or(…)` など）は、自分を返す関数にする（そこでファイルが止まらないように）
 */
export class ScriptItem {
  constructor(
    /** アイテムの ID か、`#` 付きのタグ */
    readonly id: string,
    readonly count: number = 1,
    /** 確率。組み立て工程のできる物は重み（1 を超える。#308）なので、ここでは 1 で抑えない（toResults が抑える） */
    readonly chance: number = 1,
    /**
     * `.withChance(…)` を受け付けない（KubeJS 2101 の物。`ItemStackKJS.withChance` はエラーを投げる。TP-KJS-ITEMS。#338）。
     * スクリプトに返す物（`Item.of`・`Ingredient.of`）だけに付ける
     */
    readonly noChance: boolean = false,
  ) {
    return new Proxy(this, {
      get: (target, key, receiver) => {
        if (typeof key === 'symbol' || key in target || key === 'then' || isSvalInternalName(key)) return Reflect.get(target, key, receiver) as unknown
        return () => receiver
      },
    })
  }

  /** `Item.of(id, NBT)` の NBT。`.weakNBT()`・`.strongNBT()` のあとだけ、材料の条件になる */
  nbtValue: unknown = undefined
  /** NBT の条件の種類 */
  nbtType: 'forge:nbt' | 'forge:partial_nbt' | null = null

  withChance(...args: unknown[]): ScriptItem {
    if (this.noChance) throw new Error(KUBEJS_2101_NO_CHANCE)
    const chance = rhinoDouble(args, '.withChance')
    return new ScriptItem(this.id, this.count, Number.isFinite(chance) ? Math.max(chance, 0) : 1)
  }

  withCount(...args: unknown[]): ScriptItem {
    const made = new ScriptItem(this.id, positiveInt(rhinoInt(args, '.withCount')) ?? 1, this.chance, this.noChance)
    made.nbtValue = this.nbtValue
    return made
  }

  /** 1.18 の KubeJS の別名 */
  withNBT(tag?: unknown): ScriptItem {
    const made = new ScriptItem(this.id, this.count, this.chance, this.noChance)
    made.nbtValue = tag
    return made
  }

  withName(): ScriptItem {
    return this
  }

  /** KubeJS 6 の `.weakNBT()`・`.strongNBT()`。その物だけを受け付ける材料になり、物の一覧を読める（#494） */
  weakNBT(): ScriptItem {
    return this.asIngredient('forge:partial_nbt')
  }

  strongNBT(): ScriptItem {
    return this.asIngredient('forge:nbt')
  }

  private asIngredient(type: 'forge:nbt' | 'forge:partial_nbt'): ScriptItem {
    const made = new ScriptItem(this.id, this.count, this.chance, this.noChance)
    made.nbtValue = this.nbtValue
    if (made.nbtValue !== undefined) made.nbtType = type
    const ids = () => [this.id]
    const stacks = () => [this]
    return Object.defineProperties(made, { getItemIds: { value: ids }, itemIds: { get: ids }, getStacks: { value: stacks }, stacks: { get: stacks } })
  }

  getId(): string {
    return this.id
  }

  getCount(): number {
    return this.count
  }

  getChance(): number {
    return this.chance
  }

  /** `Ingredient.of(…).test(item)`。ID か、同じタグかだけを見る */
  test(other: unknown): boolean {
    return toScriptItems(other).some((o) => o.id === this.id)
  }

  toJson(): unknown {
    return toPlainJson(this)
  }

  toString(): string {
    return this.count === 1 ? this.id : `${this.count}x ${this.id}`
  }
}

/** 液体（`Fluid.of(id, 量)`）。量は書いたまま（Fabric は droplet）。書かなければ null（TP-KJS-FLUIDS。#322） */
export class ScriptFluid {
  constructor(
    readonly id: string,
    readonly amount: number | null = null,
  ) {}

  withChance(): ScriptFluid {
    return this
  }

  /** `.toJson()`（1802 の `FluidStackJS.toJson`） */
  toJson(): unknown {
    return toPlainJson(this)
  }

  /** `.withAmount(量)`（1.18・1.20 の FluidStackJS） */
  withAmount(amount: unknown): ScriptFluid {
    return new ScriptFluid(this.id, fluidAmountOf(amount))
  }
}

/** 液体の量。正の有限の数でなければ null */
export function fluidAmountOf(v: unknown): number | null {
  return wholeAmount(v)
}

/**
 * Rhino が数の引数（`double`・`float`）に変える値（TP-KJS-ITEMS。#346。`NativeJavaObject.coerceTypeImpl`・`getConversionWeight`、
 * 2101 は `Context.internalJsToJava`）。引数の1つ目を、数ならそのまま、文字やオブジェクトは数に直す（読めなければ NaN）。
 * 書かない・真偽・`null`・`undefined` は、合う関数がなくエラー
 */
export function rhinoDouble(args: readonly unknown[], call: string): number {
  const v = args[0]
  if (args.length === 0 || v === undefined || v === null || typeof v === 'boolean') {
    throw new Error(`${call}(…) に数でない値（${args.length === 0 ? '引数なし' : String(v)}）を渡しました。KubeJS では合う関数がなくエラーになります`)
  }
  if (typeof v === 'number') return v
  try {
    return Number(v)
  } catch {
    return Number.NaN
  }
}

/** Rhino が `int` の引数に変える値（#346。`toInteger`）。0 の方へ切り捨て。NaN・無限大・int に入らない数はエラー */
export function rhinoInt(args: readonly unknown[], call: string): number {
  const d = rhinoDouble(args, call)
  const n = Math.trunc(d)
  if (!Number.isFinite(n) || n < -2147483648 || n > 2147483647) throw new Error(`${call}(…) の数 ${String(args[0])} を整数にできません（KubeJS ではエラーになります）`)
  return n
}

function positiveInt(v: unknown): number | null {
  return typeof v === 'number' && Number.isFinite(v) && v >= 1 ? Math.floor(v) : null
}

/** namespace のない ID に `minecraft:` を付ける（タグの `#` は残す） */
export function withNamespace(id: string): string {
  const tag = id.startsWith('#')
  const name = (tag ? id.slice(1) : id).trim()
  const full = name.includes(':') ? name : `minecraft:${name}`
  return tag ? `#${full}` : full
}

/** `"3x minecraft:stone"` → ScriptItem。読めなければ null */
export function parseItemString(text: string): ScriptItem | null {
  const t = text.trim()
  if (t === '' || t === 'minecraft:air' || t === 'air') return null
  const m = /^(\d+)\s*x\s+(.+)$/i.exec(t)
  if (m) return new ScriptItem(withNamespace(m[2]), Math.max(1, Number.parseInt(m[1], 10)))
  return new ScriptItem(withNamespace(t))
}

/** `Item.of(id, count?, nbt?)`・`Item.of(id, nbt)`。読めなければ空気 */
export function itemOf(id: unknown, count?: unknown, nbt?: unknown): ScriptItem {
  const base = id instanceof ScriptItem ? id : typeof id === 'string' ? parseItemString(id) : (toScriptItems(id)[0] ?? null)
  if (!base) return new ScriptItem('minecraft:air')
  const made = typeof count === 'number' ? base.withCount(count) : base
  const tag = typeof count === 'number' ? nbt : count
  if (typeof tag !== 'string' && !isObject(tag)) return made
  const tagged = new ScriptItem(made.id, made.count, made.chance)
  tagged.nbtValue = tag
  return tagged
}

/** スクリプトに返す物を、`.withChance(…)` を受け付けない物にする（KubeJS 2101。配列はそれぞれ）。物でなければそのまま */
export function withoutChance<T>(value: T): T {
  if (value instanceof ScriptItem) return new ScriptItem(value.id, value.count, value.chance, true) as T
  if (Array.isArray(value)) return value.map((v: unknown) => withoutChance(v)) as T
  return value
}

function isObject(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v)
}

/**
 * スクリプトの値を物の一覧に直す。配列は平らにする。液体と読めないものは除く。
 * `{ item, count, chance }`（個数は `amount` とも書ける）・`{ tag }`・`{ id }`・文字列・ScriptItem を受け付ける
 */
export function toScriptItems(value: unknown): ScriptItem[] {
  if (Array.isArray(value)) return value.flatMap(toScriptItems)
  if (value instanceof ScriptItem) return [value]
  if (value instanceof ScriptFluid) return []
  if (typeof value === 'string') {
    const item = parseItemString(value)
    return item ? [item] : []
  }
  if (isFluidContainer(value)) return fluidContainers(value.fluid).map((id) => new ScriptItem(id))
  // `item` のない `amount` は液体（1.21 の `{ id, amount }`・`{ tag, amount }`）
  if (!isObject(value) || 'fluid' in value || 'fluidTag' in value || ('amount' in value && typeof value.item !== 'string')) return []
  const count = positiveInt(value.count) ?? positiveInt(value.amount) ?? 1
  const chance = typeof value.chance === 'number' && Number.isFinite(value.chance) ? Math.max(value.chance, 0) : 1
  if (typeof value.item === 'string') return [new ScriptItem(withNamespace(value.item), count, chance)]
  if (typeof value.tag === 'string') return [new ScriptItem(`#${withNamespace(value.tag)}`, count, chance)]
  if (typeof value.id === 'string') return [new ScriptItem(withNamespace(value.id), count, chance)]
  // NeoForge のいずれかの材料（`{ type: 'neoforge:compound', ingredients }`）
  if (Array.isArray(value.ingredients)) return toScriptItems(value.ingredients)
  return []
}

/** 材料に直す。アイテムの ID とタグ（`#` なし）に分ける */
export function toIngredients(value: unknown): { items: string[]; tags: string[] } {
  const items = new Set<string>()
  const tags = new Set<string>()
  for (const s of toScriptItems(value)) {
    if (s.id.startsWith('#')) tags.add(s.id.slice(1))
    else items.add(s.id)
  }
  return { items: [...items], tags: [...tags] }
}

/**
 * 液体の材料（`Fluid.of(…)`・`{ fluid, amount }`・`{ fluidTag, amount }`）を集める（スパウトのレシピ。#235）
 */
export function toFluidIngredients(value: unknown): { fluids: string[]; fluidTags: string[] } {
  const fluids = new Set<string>()
  const fluidTags = new Set<string>()
  const visit = (v: unknown, depth: number): void => {
    if (depth > 8) return
    if (v instanceof ScriptFluid) fluids.add(withNamespace(v.id))
    else if (Array.isArray(v)) for (const x of v) visit(x, depth + 1)
    else if (isObject(v)) {
      if (typeof v.fluid === 'string') fluids.add(withNamespace(v.fluid))
      if (typeof v.fluidTag === 'string') fluidTags.add(withNamespace(v.fluidTag))
    }
  }
  visit(value, 0)
  return { fluids: [...fluids], fluidTags: [...fluidTags] }
}

/** 1つの材料に並べる個数の上限（`"99x …"` のような書き間違いで並びが大きくなりすぎないように） */
export const MAX_INGREDIENT_COPIES = 64

/** `{ ingredients: […] }` の形の、どれか1つの材料か（NeoForge の `neoforge:compound`、`/正規表現/` を替えたもの） */
export function isAnyOf(v: unknown): v is Record<string, unknown> & { ingredients: unknown[] } {
  return isObject(v) && !(v instanceof ScriptItem) && !('item' in v || 'tag' in v || 'id' in v) && Array.isArray(v.ingredients)
}

/**
 * 材料の並びに直す（TP-RECIPE-INGREDIENT-LIST。#283）。配列の1つが1つの材料で、その中の配列はどれか1つ。
 * 個数のある1つの物（`"2x minecraft:iron_nugget"`）は、その数だけ並べる（splitCounts が false なら1つ。KubeJS 6 のミキサー・圧縮でない種類。#340）。
 * 液体と読めないものは除く
 */
export function toIngredientList(value: unknown, splitCounts = true): CraftingIngredient[] {
  const list = Array.isArray(value) ? value : [value]
  const out: CraftingIngredient[] = []
  for (const v of list) {
    const items = toScriptItems(v)
    // 「どれか」の材料は、合う物がなくても1つの材料（何を入れても合わない）
    const anyOf = isAnyOf(v)
    if (items.length === 0 && !anyOf) continue
    const { items: ids, tags } = toIngredients(items)
    const count = anyOf ? (positiveInt(v.count) ?? 1) : items.length === 1 ? items[0]!.count : 1
    const copies = splitCounts ? Math.min(count, MAX_INGREDIENT_COPIES) : 1
    for (let i = 0; i < copies; i++) out.push({ items: ids, tags })
  }
  return out
}

/** 液体の1つの値（`Fluid.of(…)`・`{ fluid }`・`{ fluidTag }`）の ID とタグ。液体でなければ null */
function fluidOf(v: unknown): FluidIngredient | null {
  if (v instanceof ScriptFluid) return { fluids: [withNamespace(v.id)], fluidTags: [] }
  if (!isObject(v) || isFluidContainer(v)) return null
  const fluids = typeof v.fluid === 'string' ? [withNamespace(v.fluid)] : []
  const fluidTags = typeof v.fluidTag === 'string' ? [withNamespace(v.fluidTag)] : []
  if (fluids.length + fluidTags.length === 0) return null
  // 薬の液体の種類など（`{ fluid: 'create:potion', nbt: { Potion: … } }`。#376）
  const nbt = resultNbt({ nbt: toPlainJson(v.nbt), components: toPlainJson(v.components) }, true)
  return { fluids, fluidTags, ...(nbt ? { nbt } : {}) }
}

/** 液体の材料の並びに直す（1つが1つの材料） */
export function toFluidIngredientList(value: unknown): FluidIngredient[] {
  const list = Array.isArray(value) ? value : [value]
  return list.flatMap((v) => fluidOf(v) ?? [])
}

/** 値の中（配列・オブジェクトの中も）に `Fluid.of(…)` の値があるか */
export function containsScriptFluid(value: unknown, depth = 0): boolean {
  if (value instanceof ScriptFluid) return true
  if (depth > 32 || value instanceof ScriptItem) return false
  if (Array.isArray(value)) return value.some((v) => containsScriptFluid(v, depth + 1))
  return isObject(value) && Object.values(value).some((v) => containsScriptFluid(v, depth + 1))
}

/** 量を書かない液体の、1 バケツ（KubeJS 2101 と、Forge の KubeJS 6） */
const BUCKET_2101 = 1000

/**
 * kubejs-create 2101 の処理のレシピの値（材料・できる物）を読む前の形にする（TP-KJS-FLUID-FIRST。#376）。値の型は
 * `either<液体, 物>` で、KubeJS は液体を先に試す。文字の `#タグ`・`@Mod`・`/正規表現/` と、スクリプトの正規表現は、いつも液体になる。
 * ID は、登録にある液体なら液体（量は `"250x …"` の数。書かなければ 1 バケツ）。`Ingredient.of(…)`・`{ tag }`・配列の中の配列は物のまま
 */
export function fluidsFirst(value: unknown, isFluid: (id: string) => boolean): unknown {
  if (Array.isArray(value)) return value.map((v: unknown) => fluidFirst(v, isFluid))
  return fluidFirst(value, isFluid)
}

function fluidFirst(v: unknown, isFluid: (id: string) => boolean): unknown {
  if (v instanceof RegExp) return { fluidTag: String(v), amount: BUCKET_2101 }
  if (typeof v !== 'string') return v
  const m = /^(?:(\d+)\s*x\s+)?(.+)$/i.exec(v.trim())
  if (!m) return v
  const amount = m[1] ? Number.parseInt(m[1], 10) : BUCKET_2101
  if (/^[#@/]/.test(m[2])) return { fluidTag: m[2].replace(/^#/, ''), amount }
  const id = withNamespace(m[2])
  return isFluid(id) ? new ScriptFluid(id, amount) : v
}

/** KubeJS 6 が液体として読めず、空の液体にした値。Create はこのレシピを読まない（createRecipes.ts の readable） */
const EMPTY_FLUID = 'minecraft:empty'
const COUNTED = /^(?:(\d+)\s*x\s+)?(.+)$/i

/** KubeJS 6 の値を読むのに使う登録（RecipeScriptContext の一部） */
export interface KubeJs6Lookup {
  isFluid?(id: string): boolean
  isItem?(id: string): boolean
  firstOfTag?(tag: string): string | null
}

/** アイテムでなく、液体だけの ID か */
const onlyFluid = (id: string, at: KubeJs6Lookup): boolean => (at.isFluid?.(id) ?? false) && !(at.isItem?.(id) ?? false)

/** KubeJS 6 が、物としても液体としても読めないオブジェクトか（`{ id, amount }` など） */
const unreadableObject = (v: unknown): v is Record<string, unknown> =>
  isObject(v) && !(v instanceof ScriptItem) && !(v instanceof ScriptFluid) && !(v instanceof RegExp) && !['item', 'tag', 'type', 'value', 'ingredient', 'ingredients', 'fluid', 'fluidTag'].some((k) => k in v)

/**
 * kubejs-create 1902・2001 の処理のレシピの材料を、読む前の形にする（TP-KJS-FLUID-FIRST。#494。Forge 1.20.1 のゲームと比べた）。
 * 物を先に試し、物でない文字は空の液体になる（`'minecraft:water'` は水にならない）。`{ tag, amount }` はアイテムのタグ、
 * `{ id }` は何にも合わない材料になる
 */
export function kubejs6Inputs(value: unknown, at: KubeJs6Lookup): unknown[] {
  return (Array.isArray(value) ? value : [value]).map((v: unknown) => {
    if (typeof v === 'string') {
      const id = COUNTED.exec(v.trim())?.[2] ?? ''
      return id !== '' && !/^[#@/]/.test(id) && onlyFluid(withNamespace(id), at) ? new ScriptFluid(EMPTY_FLUID) : v
    }
    if (unreadableObject(v)) return { ingredients: [] }
    return isObject(v) && typeof v.tag === 'string' && !('item' in v) && !(v instanceof ScriptItem) ? { tag: v.tag, count: v.count } : v
  })
}

/**
 * kubejs-create 1902・2001 の処理のレシピのできる物を、読む前の形にする（TP-KJS-ITEMS・TP-KJS-FLUID-FIRST。#340・#494）。
 * - 物を先に試し、物でない文字は液体（1 バケツ）。個数を書いた液体の文字は読めない
 * - タグは、そのタグの最初の物
 * - スクリプトのオブジェクト `{ item, chance }` の確率は読まない（`OutputItem.of` が確率を読むのは Gson の JsonObject だけ）
 * - `{ id }`・`{ output }` など、物でも液体でもないオブジェクトは空の液体（レシピは読まれない）
 */
export function kubejs6Outputs(value: unknown, at: KubeJs6Lookup): unknown[] {
  const first = (tag: string, count: number, chance: number): ScriptItem | null => {
    const id = at.firstOfTag?.(withNamespace(tag)) ?? null
    return id === null ? null : new ScriptItem(id, count, chance)
  }
  return (Array.isArray(value) ? value : [value]).map((v: unknown) => {
    if (typeof v === 'string') {
      const m = COUNTED.exec(v.trim())
      if (!m) return v
      if (m[2].startsWith('#')) return first(m[2].slice(1), m[1] ? Number(m[1]) : 1, 1) ?? v
      const id = withNamespace(m[2])
      if (!onlyFluid(id, at)) return v
      return m[1] ? new ScriptFluid(EMPTY_FLUID) : new ScriptFluid(id, BUCKET_2101)
    }
    if (v instanceof ScriptItem) return v.id.startsWith('#') ? (first(v.id.slice(1), v.count, v.chance) ?? v) : v
    if (unreadableObject(v)) return new ScriptFluid(EMPTY_FLUID)
    return isObject(v) && !(v instanceof ScriptFluid) && 'chance' in v ? { ...v, chance: undefined } : v
  })
}

/** 空の液体を持つか（KubeJS 6。Create が読まない） */
export function hasEmptyFluid(ids: readonly string[]): boolean {
  return ids.includes(EMPTY_FLUID)
}

/**
 * kubejs-create 2101 が読めず、レシピを作らない値か（TP-KJS-FLUID-FIRST。#376）。液体のオブジェクト（`{ fluid, amount }`・`{ id, amount }`・
 * `{ tag, amount }`）は、液体としても物としても読めない。液体は `Fluid.of(…)` か文字で書く
 */
export function unreadable2101(value: unknown): boolean {
  return (Array.isArray(value) ? value : [value]).some(
    (v: unknown) => isObject(v) && !(v instanceof ScriptFluid) && !(v instanceof ScriptItem) && !(v instanceof RegExp) && ('fluid' in v || 'fluidTag' in v || 'amount' in v),
  )
}

/** 液体の材料の1つ目の量（スパウト・ベイスンのレシピの使う量）。書いていなければ null */
export function toFluidIngredientAmount(value: unknown): number | null {
  for (const v of Array.isArray(value) ? value : [value]) {
    if (v instanceof ScriptFluid) return v.amount
    if (fluidOf(v)) return isObject(v) ? fluidAmountOf(v.amount) : null
  }
  return null
}

/** できる液体の1つの値（`Fluid.of(…)`・`{ fluid, amount }`・1.21 の `{ id, amount }`）の ID と量。液体でなければ null（TP-KJS-FLUIDS） */
function fluidResultOf(v: unknown): { readonly id: string; readonly amount: number | null } | null {
  if (v instanceof ScriptFluid) return { id: withNamespace(v.id), amount: v.amount }
  if (!isObject(v)) return null
  const id = typeof v.fluid === 'string' ? v.fluid : typeof v.id === 'string' && 'amount' in v ? v.id : null
  return id === null ? null : { id: withNamespace(id), amount: fluidAmountOf(v.amount) }
}

/** できる物のうち液体の ID（`Fluid.of('create:honey', 250)`・`{ fluid }`・`{ id, amount }`） */
export function toFluidResults(value: unknown): string[] {
  const list = Array.isArray(value) ? value : [value]
  return list.flatMap((v) => fluidResultOf(v)?.id ?? [])
}

/** できる液体の1つ目の量（`create:emptying` の抜く量。TP-ITEM-DRAIN-AMOUNT）。書いていなければ null */
export function toFluidResultAmount(value: unknown): number | null {
  const list = Array.isArray(value) ? value : [value]
  for (const v of list) {
    const r = fluidResultOf(v)
    if (r) return r.amount
  }
  return null
}

/** できる物に直す。タグは除く。確率は 1 で抑える */
export function toResults(value: unknown): RecipeResult[] {
  return toWeightedResults(value).map((r) => ({ ...r, chance: Math.min(r.chance, 1) }))
}

/** できる物に直す。確率を抑えない（組み立て工程のできる物の重み。#308） */
export function toWeightedResults(value: unknown): RecipeResult[] {
  return toScriptItems(value)
    .filter((s) => !s.id.startsWith('#'))
    .map((s) => ({ item: s.id, count: s.count, chance: s.chance }))
}

/** 1つの物の ID（`#` 付きのタグも）。読めなければ null */
export function toSingleId(value: unknown): string | null {
  return toScriptItems(value)[0]?.id ?? null
}

/** スクリプトの値を JSON にできる素のデータにする（`event.custom` の中の ScriptItem など） */
export function toPlainJson(value: unknown, depth = 0): unknown {
  if (depth > 32) return null
  if (value instanceof ScriptItem && value.nbtType) return { type: value.nbtType, item: value.id, count: value.count, nbt: toPlainJson(value.nbtValue, depth + 1) }
  if (value instanceof ScriptItem) return value.id.startsWith('#') ? { tag: value.id.slice(1) } : { item: value.id, count: value.count, chance: value.chance }
  // 量を書かない液体は amount を付けない（量が分からない。TP-KJS-FLUIDS）
  if (value instanceof ScriptFluid) return value.amount === null ? { fluid: value.id } : { fluid: value.id, amount: value.amount }
  if (Array.isArray(value)) return value.map((v) => toPlainJson(v, depth + 1))
  if (isObject(value)) {
    const out: Record<string, unknown> = {}
    for (const [k, v] of Object.entries(value)) out[k] = toPlainJson(v, depth + 1)
    return out
  }
  if (typeof value === 'function' || typeof value === 'symbol') return null
  return value
}
