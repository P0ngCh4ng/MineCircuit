// Cooking for Blockheads の計算プラグイン（docs/cooking-for-blockheads.md。#470）。
// 出すのは、オーブンが焼ける物・速さ・燃料と止まる理由、入れ物の枠、牛乳、台所のつながり。

import type { Blueprint } from '../../domain/blueprint'
import type { RecipeBook } from '../../io/modpack/recipes'
import { AssumptionLog } from '../assumptionLog'
import type { CalcContext, CalcIssue, CalcPlugin, CalcProbe, CalcResult, CalcSummaryItem } from '../calcPlugin'
import { nbtBoolean, nbtCompound, nbtNumber } from '../nbtValues'
import { resolved } from '../provenance'
import { gameRecipeOrder, orderChoiceText } from '../recipeOrder'
import { CB_CONFIG, CB_NAMESPACE, findCbBlocks, kitchenParts, loadCbConfig, readCbItems, storageSlots, type CbBlock, type CbConfig, type CbItem } from './cbBlocks'
import { bakes, COOK_SLOTS, cookTicks, hasRoom, ovenTicks, readOven, smeltingFor } from './cbOven'

export const CB_PLUGIN_ID = 'cookingforblockheads'
const TICKS_PER_MINUTE = 1200
/** 牛乳の入れ物に入る量（CB-MILK） */
const MILK_CAPACITY = 32_000
/** トースターの時間と枠（CB-TOASTER） */
const TOAST_TICKS = 1200
const TOAST_SLOTS = 2

export function cookingForBlockheadsPlugin(): CalcPlugin {
  return { id: CB_PLUGIN_ID, label: 'Cooking for Blockheads', portKinds: [], supports: (bp) => bp.namespaces.has(CB_NAMESPACE), run: runCookingForBlockheads }
}

const number = (v: number): string => v.toLocaleString('ja-JP', { maximumFractionDigits: 1 })

function contents(items: readonly CbItem[]): string {
  const total = new Map<string, number>()
  for (const i of items) total.set(i.id, (total.get(i.id) ?? 0) + i.count)
  return total.size === 0 ? 'なし' : [...total].map(([id, n]) => `${id} ${number(n)} 個`).join('、')
}

interface Env {
  readonly bp: Blueprint
  readonly config: CbConfig
  readonly book: RecipeBook | null
  readonly log: AssumptionLog
  warn(b: CbBlock, message: string): void
}

const value = (label: string, text: string, source: 'blueprint' | 'builtin' | 'modpack' = 'blueprint'): CalcSummaryItem => ({ label, value: resolved(text, source) })

/** item を焼いてできる物（CB-OVEN-RECIPE）。焼けなければ null、レシピがなければ undefined */
function baked(env: Env, b: CbBlock, item: string): string | null | undefined {
  if (!env.book) {
    env.log.add('Modpack のレシピがないので、オーブンでできる物は計算していない')
    return undefined
  }
  const fits = smeltingFor(env.book, item)
  if (fits.length === 0) return null
  const order = gameRecipeOrder(env.book, fits)
  if (order.recipes.length > 1) env.log.add(`オーブンの材料 ${item} に合うレシピが ${order.recipes.length} つあるので、${orderChoiceText(order)}`, b.pos)
  const recipe = order.recipes[0]!
  const answer = bakes(recipe)
  if (answer === 'no') return null
  const made = recipe.results[0]!.item
  if (answer === 'unsure') env.log.add(`${made} が食べ物かは分からないので、オーブンで焼けるとみなした。食べ物でなければ焼けない`, b.pos)
  return made
}

function oven(env: Env, b: CbBlock): CalcSummaryItem[] {
  const o = readOven(b.data)
  const source = env.config.fromPack ? 'modpack' : 'builtin'
  const ticks = cookTicks(env.config)
  const raw = o.cooking.filter((i) => !i.done)
  const waiting = [...raw, ...o.inputs]
  const made = new Map([...new Set(waiting.map((i) => i.id))].map((id) => [id, baked(env, b, id)]))
  const unbakeable = [...made].filter(([, to]) => to === null).map(([id]) => id)
  if (unbakeable.length > 0) env.warn(b, `オーブンでは ${unbakeable.join('、')} を焼けません。焼けるのは、かまどで食べ物になる物だけです。取り出してください。`)
  const good = waiting.filter((i) => made.get(i.id) !== null)
  const fuelTicks = o.fuel ? ovenTicks(o.fuel.id, env.config, env.book?.itemTags['balm:cooking_oil']) : 0
  const burn = o.burnTime + (fuelTicks ?? 0) * (o.fuel?.count ?? 0)
  if (fuelTicks === null) env.log.add(`${o.fuel!.id} の燃える時間が分からないので、オーブンの燃料の残りには入れていない`, b.pos)
  const powered = o.energy !== null && o.energy > 0
  const heated = burn > 0 || o.fuel !== null || powered
  if (good.length > 0 && !heated) env.warn(b, o.energy !== null ? 'オーブンに電気がありません。電気をためるか、燃料を横から入れてください。' : 'オーブンに燃料がありません。かまどの燃料を、横から入れてください。')
  const blocked = [...new Set([...o.cooking.filter((i) => i.done).map((i) => i.id), ...[...made.values()].filter((v): v is string => typeof v === 'string')])].filter((id) => !hasRoom(o, id))
  if (blocked.length > 0) env.warn(b, `オーブンの、できた物の 3 枠に ${blocked.join('、')} を入れる空きがありません。下から取り出してください。`)
  return [
    value('材料（3 枠。上から入る）', contents(o.inputs)),
    value('焼いている物', contents(raw)),
    value('できた物（3 枠。下から取り出す）', contents(o.outputs)),
    ...[...made].flatMap(([id, to]) => (typeof to === 'string' ? [value(`${id} からできる物`, to, 'modpack')] : [])),
    value('速さ', `1 分に最大 ${number((COOK_SLOTS * TICKS_PER_MINUTE) / (ticks + 1))} 個（${COOK_SLOTS} 個を同時に、1 個 ${number(ticks / 20)} 秒）`, source),
    value('燃料（1 枠。横から入る）', o.fuel ? contents([o.fuel]) : 'なし'),
    value('燃料で焼ける数', `あと最大 ${number(Math.floor((burn * COOK_SLOTS) / ticks))} 個`, source),
    ...(o.energy === null ? [] : [value('電気', `${number(o.energy)} E。焼いている間、1 tick に 1 E 使う`)]),
  ]
}

function toaster(b: CbBlock): CalcSummaryItem[] {
  const active = nbtBoolean(b.data, 'Active') === true
  const left = nbtNumber(b.data, 'ToastTicks') ?? 0
  return [
    value('中身（2 枠）', contents(readCbItems(b.data, TOAST_SLOTS))),
    value('焼く時間', `${TOAST_TICKS / 20} 秒。手で入れて、手で動かす。できた物は上に飛び出す`, 'builtin'),
    ...(active ? [value('残り', `${number(Math.max(0, left) / 20)} 秒`)] : []),
  ]
}

function milk(env: Env, b: CbBlock): CalcSummaryItem[] {
  const amount = nbtNumber(nbtCompound(b.data, 'FluidTank'), 'Amount') ?? 0
  const values = [value('牛乳', `${number(amount)} / ${number(MILK_CAPACITY)} mB。管はつながらない`)]
  if (b.name === 'milk_jar') return values
  const compressed = nbtBoolean(b.data, 'CompressedCow') === true
  const rate = Math.trunc(env.config.milkPerTick * (compressed ? env.config.compressedMilk : 1))
  return [...values, value('増える量', `1 秒に ${number(rate * 20)} mB${compressed ? '（圧縮した牛）' : ''}`, env.config.fromPack ? 'modpack' : 'builtin')]
}

function sink(env: Env, b: CbBlock): CalcSummaryItem[] {
  const water = nbtNumber(nbtCompound(b.data, 'FluidTank'), 'Amount') ?? 0
  return [value('水', env.config.sinkNeedsWater ? `${number(water)} / 16,000 mB。管はつながらない` : '減らない。管はつながらない', env.config.fromPack ? 'modpack' : 'builtin')]
}

function table(env: Env, b: CbBlock): CalcSummaryItem[] {
  const parts = kitchenParts(env.bp, b.pos)
  const count = (...names: string[]): number => parts.filter((p) => names.includes(p.name)).length
  const stores = parts.filter((p) => storageSlots(p.name, env.config) !== null)
  if (stores.length === 0) env.warn(b, '調理台に、物の入る台所のブロックがつながっていません。カウンターや冷蔵庫を、隣どうしになるように置いてください。')
  const items = stores.flatMap((s) => readCbItems(env.bp.blockEntityAt(s.pos), storageSlots(s.name, env.config)!))
  return [value('つながるオーブン', `${count('oven')} 台`), value('つながる入れ物', `${stores.length} 個`), value('つながる流し・牛乳', `流し ${count('sink')} 個、牛乳 ${count('milk_jar', 'cow_jar')} 個`), value('使える物', contents(items))]
}

export async function runCookingForBlockheads(bp: Blueprint, ctx: CalcContext): Promise<CalcResult> {
  const config = await loadCbConfig(ctx.pack)
  const book = (await ctx.pack?.recipeBook?.()) ?? null
  const log = new AssumptionLog()
  const issues: CalcIssue[] = []
  const probes: CalcProbe[] = []
  const env: Env = { bp, config, book, log, warn: (b, message) => issues.push({ pos: b.pos, severity: 'warning', message }) }
  const found = findCbBlocks(bp)
  if (!config.fromPack && found.length > 0) log.add(`${CB_CONFIG} がないので、Cooking for Blockheads の内蔵の初期値を使った`)
  const storage = (b: CbBlock, slots: number): CalcSummaryItem[] => {
    const items = readCbItems(b.data, slots)
    return [value('枠', `${slots} 枠（空き ${slots - items.length} 枠）`, config.fromPack ? 'modpack' : 'builtin'), value('中身', contents(items))]
  }
  const kinds: Readonly<Record<string, (b: CbBlock) => CalcSummaryItem[]>> = { oven: (b) => oven(env, b), toaster, cow_jar: (b) => milk(env, b), milk_jar: (b) => milk(env, b), sink: (b) => sink(env, b), cooking_table: (b) => table(env, b) }
  for (const b of found) {
    const slots = storageSlots(b.name, config)
    const values = slots === null ? kinds[b.name]?.(b) : storage(b, slots)
    if (values) probes.push({ pos: b.pos, values })
  }
  const ovens = found.filter((b) => b.name === 'oven').length
  return { summary: ovens > 0 ? [value('オーブン', `${ovens} 台`)] : [], issues, probes, assumptions: log.list() }
}
