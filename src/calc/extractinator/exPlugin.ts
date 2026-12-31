// Extractinator の計算プラグイン（docs/extractinator.md。#451）。
// 出すのは、砕いている物、1 分に砕く数とできる物、できた物の出方。

import type { Blueprint } from '../../domain/blueprint'
import type { RawNbt } from '../../domain/nbt'
import { addVec3, type Vec3 } from '../../domain/vec3'
import { SCRIPT_RECIPE_ID_PREFIX, type LootDrop, type LootRecipe, type ProcessingRecipe, type RecipeBook } from '../../io/modpack/recipes'
import { AssumptionLog } from '../assumptionLog'
import type { CalcContext, CalcIssue, CalcModpack, CalcPlugin, CalcProbe, CalcResult, CalcSummaryItem } from '../calcPlugin'
import { nbtNumber, nbtString } from '../nbtValues'
import { resolved } from '../provenance'
import { gameRecipeOrder } from '../recipeOrder'

export const EX_PLUGIN_ID = 'extractinator'
const BLOCK = 'extractinator:extractinator'
/** 何 tick に 1 回動くか（EX-TICK） */
export const CYCLE = 8
const TICKS_PER_MINUTE = 1200
/** 1 台のプローブに名前を並べる数 */
const NAMED = 8

export function extractinatorPlugin(): CalcPlugin {
  return { id: EX_PLUGIN_ID, label: 'Extractinator', portKinds: [], supports: (bp) => bp.namespaces.has('extractinator') && machines(bp).length > 0, run: runExtractinator }
}

interface Machine {
  readonly pos: Vec3
  readonly data: RawNbt | null
}

function machines(bp: Blueprint): Machine[] {
  const list: Machine[] = []
  for (const region of bp.regions) {
    region.forEachBlock((x, y, z, state, data) => {
      const pos = addVec3([x, y, z], region.offset)
      // 重なる位置は、先のリージョンだけを使う
      if (state.id.toString() === BLOCK && bp.locate(pos)?.region === region) list.push({ pos, data })
    })
  }
  return list
}

type ExRecipe = ProcessingRecipe & { readonly loot: LootRecipe }

const uses = (book: RecipeBook, r: LootRecipe, id: string): boolean => r.input.items.includes(id) || r.input.tags.some((t) => book.itemTags[t]?.includes(id))

/** 1 つの抽選でできる物。タグには、入っていない Mod の物も書いてあるので、除く（EX-DROP） */
export function dropItems(book: RecipeBook, pack: Pick<CalcModpack, 'hasNamespace'>, d: LootDrop): string[] {
  return [...d.items, ...d.tags.flatMap((t) => book.itemTags[t] ?? [])].filter((id) => id.startsWith('minecraft:') || pack.hasNamespace(id.split(':')[0]!))
}

/** 1 回砕いたときに、平均でできる数（EX-DROP）。物の ID → 個数。多い順 */
export function meanDrops(book: RecipeBook, pack: Pick<CalcModpack, 'hasNamespace'>, recipe: LootRecipe): Map<string, number> {
  const mean = new Map<string, number>()
  for (const d of recipe.drops) {
    const items = dropItems(book, pack, d)
    for (const id of items) mean.set(id, (mean.get(id) ?? 0) + (Math.min(d.chance, 1) * (d.min + d.max)) / 2 / items.length)
  }
  return new Map([...mean].sort((a, b) => b[1] - a[1]))
}

const number = (v: number): string => v.toLocaleString('ja-JP', { maximumFractionDigits: 2 })

/** 材料の枠（枠 0）の物（EX-INPUT） */
function inputItem(data: RawNbt | null): string | null {
  const items = data?.value.get('Items')
  if (items?.type !== 'list') return null
  for (const t of items.value) {
    if (t.type === 'compound' && (nbtNumber(t, 'Slot') ?? 0) === 0) return nbtString(t, 'id')
  }
  return null
}

export async function runExtractinator(bp: Blueprint, ctx: CalcContext): Promise<CalcResult> {
  const book = (await ctx.pack?.recipeBook?.()) ?? null
  const log = new AssumptionLog()
  const issues: CalcIssue[] = []
  const probes: CalcProbe[] = []
  const value = (label: string, text: string): CalcSummaryItem => ({ label, value: resolved(text, 'modpack') })
  if (!book) log.add('Modpack のレシピがないので、Extractinator でできる物は計算していない')
  else log.add('Extractinator の材料は続けて届き、できた物は取り出されるとみなした')
  const recipes = (book?.recipes ?? []).filter((r): r is ExRecipe => r.loot !== undefined)
  const total = new Map<string, number>()
  let running = 0

  for (const m of book ? machines(bp) : []) {
    const pick = (id: string): ExRecipe | null => {
      const order = gameRecipeOrder(book, recipes.filter((r) => uses(book!, r.loot, id)))
      const found = (order.recipes[0] as ExRecipe | undefined) ?? null
      if (found && !order.known) log.add(`${id} を砕くレシピが 2 つ以上あり、ゲームがどれを使うか分からない。${name(found)} とみなした`, m.pos)
      return found
    }
    const above = bp.get(addVec3(m.pos, [0, 1, 0]))?.id.toString() ?? 'minecraft:air'
    const open = above === 'minecraft:air'
    const breaks = !open && pick(above) !== null
    if (breaks) issues.push({ pos: m.pos, severity: 'warning', message: `Extractinator が、上のブロック（${above}）を材料として壊します。残すなら、材料にならないブロックに替えてください。` })
    const input = inputItem(m.data)
    const id = input ?? (breaks ? above : null)
    const recipe = id === null ? null : pick(id)
    if (input !== null && !recipe) issues.push({ pos: m.pos, severity: 'warning', message: `Extractinator の材料の枠に、材料にならない物（${input}）が入っています。砕いても何もできません。` })
    // 上のブロックは、壊れたあとは空く
    const out = value('できた物の出方', open || breaks ? '上へ飛び出す（0.4 秒に 1 種類）' : '中にたまる。ホッパーなどで取り出す')
    if (!recipe) {
      probes.push({ pos: m.pos, values: [value('砕く物', '入っていない'), out] })
      continue
    }
    running += 1
    const perMinute = [...meanDrops(book!, ctx.pack!, recipe.loot)].map(([item, n]): [string, number] => [item, (n * TICKS_PER_MINUTE) / CYCLE])
    for (const [item, n] of perMinute) total.set(item, (total.get(item) ?? 0) + n)
    probes.push({ pos: m.pos, values: [value('砕く物', id!), value('砕く速さ', `1 分に ${number(TICKS_PER_MINUTE / CYCLE)} 個`), value('できる物（1 分の平均）', listText(perMinute)), out] })
  }
  return {
    summary: running > 0 ? [value(`Extractinator ${running} 台でできる物（1 分の平均）`, listText([...total].sort((a, b) => b[1] - a[1])))] : [],
    issues,
    assumptions: log.list(),
    probes,
  }
}

const name = (r: ProcessingRecipe): string => (r.id.startsWith(SCRIPT_RECIPE_ID_PREFIX) ? 'KubeJS のスクリプトのレシピ' : r.id)

function listText(list: readonly (readonly [string, number])[]): string {
  if (list.length === 0) return 'なし'
  const rest = list.slice(NAMED)
  const named = list.slice(0, NAMED).map(([id, n]) => `${id} ${number(n)} 個`)
  return [...named, ...(rest.length > 0 ? [`ほか ${rest.length} 種類 ${number(rest.reduce((s, [, n]) => s + n, 0))} 個`] : [])].join('、')
}
