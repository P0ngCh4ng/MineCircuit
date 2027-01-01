// Vinery の計算プラグイン（docs/vinery.md。#472）。
// 出すのは、かまど・鍋・樽・圧搾機が動くかと、速さ、できる数、止まる理由。入れ物と棚の中身。

import type { Blueprint } from '../../domain/blueprint'
import { SCRIPT_RECIPE_ID_PREFIX, type ProcessingRecipe, type RecipeBook } from '../../io/modpack/recipes'
import { AssumptionLog } from '../assumptionLog'
import type { CalcContext, CalcIssue, CalcPlugin, CalcProbe, CalcResult, CalcSummaryItem } from '../calcPlugin'
import { nbtNumber } from '../nbtValues'
import { resolved } from '../provenance'
import { orderChoiceText } from '../recipeOrder'
import { between, findVnBlocks, heatBelow, readVnItems, SHELF_SLOTS, STORAGE_SLOTS, VN_NAMESPACE, type VnBlock, type VnItem, type VnSlots } from './vnBlocks'
import { BARREL, blockedBy, fuelTicks, OVEN, ovenHeat, POT, PRESS, pressState, recipesFor, runOut, vesselOf, type Machine } from './vnMachines'

export const VN_PLUGIN_ID = 'vinery'
const TICKS_PER_MINUTE = 1200

export function vineryPlugin(): CalcPlugin {
  return { id: VN_PLUGIN_ID, label: 'Vinery', portKinds: [], supports: (bp) => bp.namespaces.has(VN_NAMESPACE), run: runVinery }
}

const number = (v: number): string => v.toLocaleString('ja-JP', { maximumFractionDigits: 1 })
const value = (label: string, text: string, source: 'blueprint' | 'builtin' | 'modpack' = 'blueprint'): CalcSummaryItem => ({ label, value: resolved(text, source) })

function contents(items: Iterable<VnItem | undefined>): string {
  const total = new Map<string, number>()
  for (const i of items) if (i) total.set(i.id, (total.get(i.id) ?? 0) + i.count)
  return total.size === 0 ? 'なし' : [...total].map(([id, n]) => `${id} ${number(n)} 個`).join('、')
}

interface Env {
  readonly bp: Blueprint
  readonly book: RecipeBook | null
  readonly log: AssumptionLog
  warn(b: VnBlock, message: string): void
}

const NAMES: Readonly<Record<Machine, string>> = { oven: 'かまど', pot: '鍋', barrel: '発酵の樽' }

/** 材料に合うレシピ。なければ知らせる */
function choose(env: Env, b: VnBlock, machine: Machine, slots: VnSlots, inputs: readonly VnItem[]): ProcessingRecipe | null {
  if (inputs.length === 0) return null
  if (!env.book) {
    env.log.add('Modpack のレシピがないので、Vinery のかまど・鍋・樽でできる物は計算していない')
    return null
  }
  const order = recipesFor(machine, env.book, slots)
  const recipe = order.recipes[0]
  if (!recipe) {
    const same = machine === 'barrel' ? '材料の入っている枠の数も、レシピと同じにしてください。' : 'レシピの材料を、1 枠に 1 種類ずつ入れてください。'
    env.warn(b, `${NAMES[machine]}の材料（${contents(inputs)}）に合うレシピがありません。${same}`)
    return null
  }
  if (order.recipes.length > 1) env.log.add(`${NAMES[machine]}の材料に合うレシピが ${order.recipes.length} つあるので、${orderChoiceText(order)}`, b.pos)
  return recipe
}

/** 作る物・速さ・できる数。limit は、燃料で決まる回数の上限 */
function making(env: Env, machine: Machine, slots: VnSlots, recipe: ProcessingRecipe, runs: boolean, limit: number): CalcSummaryItem[] {
  const { item, count } = recipe.results[0]!
  const { times } = runOut(machine, env.book!, slots, limit, true)
  const speed = `1 分に ${number((TICKS_PER_MINUTE / recipeTicks(machine)) * count)} 個（1 回 ${number(recipeTicks(machine) / 20)} 秒）`
  return [
    value('作る物', `${item}${count > 1 ? ` ${count} 個ずつ` : ''}${recipe.id.startsWith(SCRIPT_RECIPE_ID_PREFIX) ? '（KubeJS のスクリプトのレシピ）' : ''}`, 'modpack'),
    value('速さ', runs ? speed : '止まっている', 'builtin'),
    value('今ある物でできる数', `${number(times * count)} 個（できた物を取り出し続けたとき）`, 'builtin'),
  ]
}
/** 1 回の時間（tick） */
const recipeTicks = (machine: Machine): number => ({ oven: OVEN, pot: POT, barrel: BARREL })[machine].ticks

function oven(env: Env, b: VnBlock): CalcSummaryItem[] {
  const slots = readVnItems(b.data, OVEN.size)
  const inputs = between(slots, 0, 2)
  const fuel = slots.get(OVEN.fuel)
  const burning = nbtNumber(b.data, 'BurnTime') ?? 0
  const values = [value('材料（3 枠）', contents(inputs)), value('燃料（1 枠）', contents([fuel])), value('できた物（1 枠）', contents([slots.get(OVEN.output)]))]
  const recipe = choose(env, b, 'oven', slots, inputs)
  if (!recipe) return values
  const heat = ovenHeat(slots, burning)
  const unknown = fuel !== undefined && fuelTicks(fuel.id) === null
  const cooked = nbtNumber(b.data, 'CookTime') ?? 0
  const blocked = blockedBy('oven', recipe, slots)
  const unset = (nbtNumber(b.data, 'CookTimeTotal') ?? 0) !== OVEN.ticks
  if (!fuel) env.warn(b, 'かまどの燃料の枠が空です。火がついていても、燃料の枠が空の間は焼けません。燃料を 2 個以上入れてください。')
  else if (unknown) env.log.add(`${fuel.id} の燃える時間が分からないので、かまどでできる数には入れていない`, b.pos)
  else if (heat === 0) env.warn(b, `かまどの燃料（${fuel.id}）が 1 個だけです。最後の 1 個は、燃やしても焼けません。2 個以上入れてください。`)
  if (blocked) env.warn(b, `かまどのできた物の枠に ${recipe.results[0]!.item} を入れる空きがありません。取り出してください。`)
  if (unset) env.warn(b, 'このかまどは、焼く時間が生データに入っていません。置いたあと、材料を 1 枠取り出して入れ直すまで、焼き終わりません。')
  return [...values, ...making(env, 'oven', slots, recipe, heat > 0 && !blocked && !unset, Math.floor((cooked + heat) / OVEN.ticks))]
}

function pot(env: Env, b: VnBlock): CalcSummaryItem[] {
  const slots = readVnItems(b.data, POT.size)
  const inputs = between(slots, 0, 5)
  const heat = heatBelow(env.bp, env.book, b.pos)
  const values = [value('熱', heat.text, 'builtin'), value('材料（6 枠）', contents(inputs)), value('入れ物（1 枠）', contents([slots.get(POT.bottle)])), value('できた物（1 枠）', contents([slots.get(POT.output)]))]
  const recipe = choose(env, b, 'pot', slots, inputs)
  if (!recipe) return values
  const blocked = blockedBy('pot', recipe, slots)
  const vessel = vesselOf('pot', recipe)
  if (!heat.on) env.warn(b, `鍋に材料が入っていますが、${heat.text}ので作れません。かまどかコンロを真下に置いて、火をつけてください。`)
  if (blocked === 'vessel') env.warn(b, `鍋の入れ物の枠に ${vessel} がありません。入れてください。`)
  if (blocked === 'output') env.warn(b, `鍋のできた物の枠に ${recipe.results[0]!.item} を入れる空きがありません。取り出してください。`)
  return [...values, value('入れ物', vessel, 'modpack'), ...making(env, 'pot', slots, recipe, heat.on && !blocked, Infinity)]
}

function barrel(env: Env, b: VnBlock): CalcSummaryItem[] {
  const slots = readVnItems(b.data, BARREL.size)
  const inputs = between(slots, 2, 5)
  const values = [value('ワインの瓶（1 枠）', contents([slots.get(BARREL.bottle)])), value('材料（4 枠）', contents(inputs)), value('できた物（1 枠）', contents([slots.get(BARREL.output)]))]
  const recipe = choose(env, b, 'barrel', slots, inputs)
  if (!recipe) return values
  const blocked = blockedBy('barrel', recipe, slots)
  if (blocked === 'vessel') env.warn(b, `発酵の樽に ${vesselOf('barrel', recipe)} がありません。瓶の枠に入れてください。`)
  else if (blocked === 'output') env.warn(b, '発酵の樽に、できた物が残っています。取り出すまで、次を作れません。')
  else env.warn(b, '発酵の樽は、設計図から置いたあとと、ワールドを開き直したあとは動きません。瓶か材料を 1 枠取り出して、入れ直してください。')
  return [...values, ...making(env, 'barrel', slots, recipe, !blocked, Infinity)]
}

function press(env: Env, b: VnBlock): CalcSummaryItem[] {
  const slots = readVnItems(b.data, PRESS.size)
  const { runs, apples, full } = pressState(slots)
  const input = slots.get(0)
  if (input && apples === 0) env.warn(b, `圧搾機では ${input.id} を潰せません。潰せるのは minecraft:apple だけです。`)
  if (apples > 0 && full) env.warn(b, '圧搾機のできた物の枠に、空きがありません。取り出してください。')
  return [
    value('材料（1 枠）', contents([input])),
    value('できた物（1 枠）', contents([slots.get(PRESS.output)])),
    value('速さ', runs ? `1 分に ${number(TICKS_PER_MINUTE / PRESS.ticks)} 個（1 個 ${number(PRESS.ticks / 20)} 秒）` : '止まっている', 'builtin'),
  ]
}

/** ぶどうを踏む鉢（VN-GRAPE）。瓶 1 本に、ぶどう 3 個 */
function grapes(b: VnBlock): CalcSummaryItem[] {
  const { stage, storage, type } = b.state.properties
  const held = Number(storage ?? 0)
  // 瓶に取れるのは、3・6・9 個のときだけ
  const ready = stage === '6' && held > 0 && held % 3 === 0
  return [
    value('ぶどう', held > 0 ? `${type === 'white' ? '白' : '赤'} ${held} / 9 個` : 'なし'),
    value('取り出せる果汁', ready ? `瓶 ${held / 3} 本` : Number(stage) > 3 && held % 3 !== 0 ? '取り出せない。ぶどうが 3・6・9 個のどれでもない' : 'まだない。ぶどうを 6 個か 9 個入れて、上で跳ぶ'),
  ]
}

function storage(b: VnBlock): CalcSummaryItem[] {
  const shelf = SHELF_SLOTS[b.name]
  const size = shelf ?? STORAGE_SLOTS[b.name]!
  const slots = readVnItems(b.data, size)
  return [value('枠', `${size} 枠（空き ${size - slots.size} 枠）${shelf ? '。1 枠に 1 個。手でだけ出し入れする' : ''}`, 'builtin'), value('中身', contents(slots.values()))]
}

export async function runVinery(bp: Blueprint, ctx: CalcContext): Promise<CalcResult> {
  const book = (await ctx.pack?.recipeBook?.()) ?? null
  const log = new AssumptionLog()
  const issues: CalcIssue[] = []
  const probes: CalcProbe[] = []
  const env: Env = { bp, book, log, warn: (b, message) => issues.push({ pos: b.pos, severity: 'warning', message }) }
  const kinds: Readonly<Record<string, (b: VnBlock) => CalcSummaryItem[]>> = {
    wood_fired_oven: (b) => oven(env, b),
    cooking_pot: (b) => pot(env, b),
    fermentation_barrel: (b) => barrel(env, b),
    wine_press: (b) => press(env, b),
    grapevine_pot: grapes,
    ...Object.fromEntries([...Object.keys(SHELF_SLOTS), ...Object.keys(STORAGE_SLOTS)].map((n) => [n, storage])),
  }
  for (const b of findVnBlocks(bp)) {
    const values = kinds[b.name]?.(b)
    if (values) probes.push({ pos: b.pos, values })
  }
  return { summary: [], issues, probes, assumptions: log.list() }
}
