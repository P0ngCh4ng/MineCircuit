// Farmer's Delight の計算プラグイン（docs/farmers-delight.md。#460）。
// 出すのは、調理鍋・コンロ・フライパン・まな板が動くかと速さ、かごと戸棚の中身。

import type { Blueprint } from '../../domain/blueprint'
import { addVec3 } from '../../domain/vec3'
import { SCRIPT_RECIPE_ID_PREFIX, servingOf, type ProcessingRecipe } from '../../io/modpack/recipes'
import { AssumptionLog } from '../assumptionLog'
import type { CalcContext, CalcIssue, CalcPlugin, CalcProbe, CalcResult, CalcSummaryItem } from '../calcPlugin'
import { nbtCompound, nbtNumber } from '../nbtValues'
import { resolved } from '../provenance'
import type { RecipeOrder } from '../recipeOrder'
import {
  boardRecipes,
  CONTAINER_SLOT,
  COOKING_POT,
  CUTTING_BOARD,
  dispensersFacing,
  FD_CONFIGS,
  fdVersionOf,
  findFdBlocks,
  heatBelow,
  INPUTS,
  isBasket,
  isBoardTool,
  MEAL_SLOT,
  OUTPUT_SLOT,
  potRecipes,
  readFdConfig,
  readItems,
  servedStack,
  SKILLET,
  STORAGE_SLOTS,
  STOVE,
  type FdBlock,
  type FdItem,
} from './fdBlocks'

export const FD_PLUGIN_ID = 'farmersdelight'
const TICKS_PER_MINUTE = 1200
/** できた物の枠にたまる数の上限（FD-POT-FULL） */
const MEAL_LIMIT = 64

export function farmersDelightPlugin(): CalcPlugin {
  return { id: FD_PLUGIN_ID, label: "Farmer's Delight", portKinds: [], supports: (bp) => bp.namespaces.has('farmersdelight') && findFdBlocks(bp).length > 0, run: runFarmersDelight }
}

const number = (v: number): string => v.toLocaleString('ja-JP', { maximumFractionDigits: 2 })

/** 物ごとの数。多い順 */
function listText(items: readonly { readonly id: string; readonly count: number }[]): string {
  const total = new Map<string, number>()
  for (const i of items) total.set(i.id, (total.get(i.id) ?? 0) + i.count)
  return total.size === 0 ? 'なし' : [...total].sort((a, b) => b[1] - a[1]).map(([id, n]) => `${id} ${number(n)} 個`).join('、')
}

const recipeName = (r: ProcessingRecipe): string => (r.id.startsWith(SCRIPT_RECIPE_ID_PREFIX) ? 'KubeJS のスクリプトのレシピ' : r.id)

export async function runFarmersDelight(bp: Blueprint, ctx: CalcContext): Promise<CalcResult> {
  const book = (await ctx.pack?.recipeBook?.()) ?? null
  const version = fdVersionOf(bp)
  const config = readFdConfig((await ctx.pack?.config(FD_CONFIGS[version])) ?? null, version)
  const log = new AssumptionLog()
  const issues: CalcIssue[] = []
  const value = (label: string, text: string, source: 'blueprint' | 'builtin' | 'modpack' = 'blueprint'): CalcSummaryItem => ({ label, value: resolved(text, source) })
  const warn = (b: FdBlock, message: string): void => void issues.push({ pos: b.pos, severity: 'warning', message })
  /** ゲームが最初に見つけるレシピ */
  const pick = (b: FdBlock, order: RecipeOrder): ProcessingRecipe | null => {
    const found = order.recipes[0] ?? null
    if (found && !order.known) log.add(`同じ材料のレシピが 2 つ以上あり、ゲームがどれを使うか分からない。${recipeName(found)} とみなした`, b.pos)
    return found
  }
  let cooking = 0

  const pot = (b: FdBlock): CalcSummaryItem[] => {
    const items = readItems(b.data, OUTPUT_SLOT + 1, true)
    const at = (slot: number): FdItem | undefined => items.find((i) => i.slot === slot)
    const inputs = items.filter((i) => i.slot < INPUTS)
    const heat = heatBelow(bp, book, b.pos)
    const recipe = book && inputs.length > 0 ? pick(b, potRecipes(book, inputs.map((i) => i.id))) : null
    const values = [value('熱', heat.text, 'builtin'), value('材料', listText(inputs)), value('できた物', listText(items.filter((i) => i.slot === MEAL_SLOT || i.slot === OUTPUT_SLOT)))]
    if (!recipe) {
      if (book && inputs.length > 0) warn(b, `調理鍋の材料（${inputs.map((i) => i.id).join('、')}）に合うレシピがありません。材料の種類と、入っている枠の数を、レシピと同じにしてください。`)
      if (!book) log.add('Modpack のレシピがないので、調理鍋とまな板でできる物は計算していない')
      return values
    }
    const result = recipe.results[0]!
    const meal = at(MEAL_SLOT)
    const other = meal !== undefined && meal.id !== result.item
    const serving = servingOf(recipe)
    const containers = at(CONTAINER_SLOT)
    const output = at(OUTPUT_SLOT)
    // よそえるなら、料理の枠は空く
    const served = (!serving || containers?.id === serving) && (!output || (output.id === result.item && output.count < servedStack(result.item, config)))
    const full = meal !== undefined && meal.count + result.count > MEAL_LIMIT && !served
    if (other) warn(b, `調理鍋に、別の料理（${meal.id}）が残っています。取り出すまで、${result.item} は作れません。`)
    else if (!heat.on) warn(b, `調理鍋に材料が入っていますが、${heat.text}ので作れません。`)
    else if (full) warn(b, `調理鍋に料理が ${meal.count} 個たまっています。よそう入れ物を入れるか、料理を取り出すまで、次を作れません。`)
    const runs = heat.on && !other && !full
    const below = bp.get(addVec3(b.pos, [0, -1, 0]))?.id.toString()
    if (runs && below === 'minecraft:hopper' && ctx.pack?.modIds?.().includes('lithium')) {
      warn(b, `Lithium が入っているので、下のホッパーは、あとからできた料理を取り出さないことがあります。取り出したいときは、config/lithium.properties に mixin.block.hopper=false と mixin.world.block_entity_ticking.sleeping.hopper=false を書いてください。`)
    }
    if (runs) cooking++
    const times = Math.min(...inputs.map((i) => i.count))
    return [
      ...values,
      value('作る物', `${result.item}${result.count > 1 ? ` ${result.count} 個ずつ` : ''}（材料は ${times} 回分）`, 'modpack'),
      value('速さ', runs ? `1 分に ${number((TICKS_PER_MINUTE / Math.max(1, recipe.duration)) * result.count)} 個（1 回 ${number(recipe.duration / 20)} 秒）` : '止まっている', 'modpack'),
      value('よそう入れ物', serving ? `${serving}（枠に ${containers?.id === serving ? containers.count : 0} 個）。ないと、できた物は取り出し口に出ず、${MEAL_LIMIT} 個で止まる` : 'いらない', 'modpack'),
    ]
  }

  const stove = (b: FdBlock): CalcSummaryItem[] => {
    // 1.3 は Inventory の中に保存する。前の版の形も読む
    const items = readItems(b.data, INPUTS, nbtCompound(b.data, 'Inventory') !== null)
    const above = bp.get(addVec3(b.pos, [0, 1, 0]))?.id.toString() ?? 'minecraft:air'
    const blocked = !['minecraft:air', 'minecraft:water', 'minecraft:lava'].includes(above)
    const lit = b.state.properties.lit !== 'false'
    if (items.length > 0 && blocked) {
      warn(b, `コンロの上に ${above} があるので、焼いている物（${listText(items)}）は飛び出します。上を空けてください。`)
      log.add('コンロの上のブロックは、どれも焼く所をふさぐとみなした')
    }
    return [value('火', lit ? 'ついている' : '消えている'), value('焼いている物', listText(items)), value('焼けるか', !lit ? '火が消えている' : blocked ? '上がふさがっている' : `焼ける（空き ${INPUTS - items.length} 個分）`, 'builtin')]
  }

  const skillet = (b: FdBlock): CalcSummaryItem[] => {
    const items = readItems(b.data, 1, true)
    const heat = heatBelow(bp, book, b.pos)
    const total = nbtNumber(b.data, 'CookTimeTotal') ?? 0
    const wet = b.state.properties.waterlogged === 'true'
    if (items.length > 0 && wet) warn(b, `フライパンが水に浸かっているので、中の物（${listText(items)}）は飛び出します。水を抜いてください。`)
    else if (items.length > 0 && !heat.on) warn(b, `フライパンに物が入っていますが、${heat.text}ので焼けません。`)
    return [value('熱', heat.text, 'builtin'), value('焼いている物', listText(items)), ...(items.length > 0 && heat.on && !wet && total > 0 ? [value('速さ', `1 分に ${number(TICKS_PER_MINUTE / total)} 個（1 個 ${number(total / 20)} 秒）`)] : [])]
  }

  const board = (b: FdBlock): CalcSummaryItem[] => {
    const item = readItems(b.data, 1, true)[0]
    const tools = dispensersFacing(bp, b.pos).flatMap((d) => d.items)
    const values = [value('置いてある物', item ? `${item.id}${item.count > 1 ? ` ${item.count} 個` : ''}` : 'なし'), value('ディスペンサーの道具', listText(tools))]
    if (!item || !book) return values
    const cuts = [...new Set(tools.map((t) => t.id))].map((tool) => ({ tool, recipe: config.boardTools && isBoardTool(tool, version) ? pick(b, boardRecipes(book, item.id, tool)) : null }))
    return [
      ...values,
      ...cuts.map(({ tool, recipe }) =>
        value(`${tool} で切ると`, recipe ? recipe.results.map((r) => `${r.item} ${r.count} 個${r.chance < 1 ? `（1 個ずつ ${number(r.chance * 100)}%）` : ''}`).join('、') : '切れない', 'modpack'),
      ),
    ]
  }

  const storage = (b: FdBlock): CalcSummaryItem[] => {
    const items = readItems(b.data, STORAGE_SLOTS)
    const basket = isBasket(b.id) ? [value('落ちた物を拾う所', b.state.properties.enabled === 'false' ? '赤石の信号で止まっている' : `${b.state.properties.facing} の側と、かごの中`)] : []
    return [value('枠', `${STORAGE_SLOTS} 枠（空き ${STORAGE_SLOTS - items.length} 枠）`, 'builtin'), value('中身', listText(items)), ...basket]
  }

  const kinds: Readonly<Record<string, (b: FdBlock) => CalcSummaryItem[]>> = { [COOKING_POT]: pot, [STOVE]: stove, [SKILLET]: skillet, [CUTTING_BOARD]: board }
  const probes = findFdBlocks(bp).map((b): CalcProbe => ({ pos: b.pos, values: (kinds[b.id] ?? storage)(b) }))
  return { summary: cooking > 0 ? [value('調理中の鍋', `${cooking} 個`)] : [], issues, assumptions: log.list(), probes }
}
