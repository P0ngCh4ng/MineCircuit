// レーザードリルと、2 種類の基部（docs/industrial-foregoing.md「レーザードリル」。IF-LASER）。

import type { BlockState } from '../../domain/blockState'
import type { RawNbt } from '../../domain/nbt'
import type { Vec3 } from '../../domain/vec3'
import type { CraftingIngredient, DrillRecipe, ProcessingRecipe, RecipeBook } from '../../io/modpack/recipes'
import { nbtNumber } from '../nbtValues'
import { gameRecipeOrder } from '../recipeOrder'
import { IF_BASES, ifBlock } from './ifBlocks'
import { shortened, type IfDevice } from './ifDevices'
import type { PlanContext } from './ifPlans'
import { cellsOf, workArea } from './ifRange'
import { facingOf, readAddons, readSlots, readTank } from './ifStores'

/** 掘る物 1 つ分。share は、1 回に出る確率 */
export interface Found {
  readonly what: string
  readonly share: number
}

export interface IfBase {
  readonly pos: Vec3
  readonly id: keyof typeof IF_BASES
  /** 1 回に要る、ドリルの仕事の数 */
  readonly works: number
  readonly drills: readonly Vec3[]
  /** 1 回に出る物。レシピがなければ null */
  readonly finds: readonly Found[] | null
  /** 1 回に出る液体の量 */
  readonly amount?: number
  /** 液体を出すのに要る生き物 */
  readonly entity?: string
  readonly problem?: 'noDrill' | 'noLens' | 'noRecipe' | 'noBook' | 'noDepth' | 'full'
}

const isBase = (id: string | null): id is keyof typeof IF_BASES => id !== null && id in IF_BASES
const matches = (book: RecipeBook, want: Pick<CraftingIngredient, 'items' | 'tags'>, id: string): boolean => want.items.includes(id) || want.tags.some((t) => book.itemTags[t]?.includes(id))

/** ドリルの位置 → 進める基部の位置 */
export function drillTargets({ bp }: PlanContext, drills: readonly (readonly [Vec3, BlockState])[]): ReadonlyMap<string, Vec3> {
  return new Map(drills.flatMap(([pos, state]) => {
    const target = cellsOf(workArea('laser', pos, facingOf(state), null)).find((p) => isBase(ifBlock(bp.get(p))))
    return target ? [[pos.join(), target] as const] : []
  }))
}

/** 高さとバイオームに合う、最初の範囲。バイオームを決めて書いてあるものは、合わないとみなす */
const depthAt = (drill: DrillRecipe, y: number): number | null => drill.depths.find((d) => d.min <= y && y <= d.max && d.only.length === 0)?.weight ?? null

export function readBase(ctx: PlanContext, book: RecipeBook | null, pos: Vec3, id: string, targets: ReadonlyMap<string, Vec3>, drillsAt: readonly Vec3[]): IfBase | null {
  if (!isBase(id)) return null
  const data = ctx.bp.blockEntityAt(pos)
  const spec = IF_BASES[id]
  const works = Math.max(1, shortened(ctx.values.get(spec, 'maxProgress'), readAddons(data).efficiency))
  const drills = drillsAt.filter((d) => targets.get(d.join())?.join() === pos.join())
  const base = { pos, id, works, drills, finds: null }
  if (drills.length === 0) return { ...base, problem: 'noDrill' }
  if (!book) return { ...base, problem: 'noBook' }
  const y = nbtNumber(data, 'miningDepth')
  if (y === null || y === UNSET) return { ...base, problem: 'noDepth' }
  const lenses = [...readSlots(data, id === 'ore_laser_base' ? 'lens' : 'catalyst').values()].map((s) => s.id)
  if (id === 'fluid_laser_base' && lenses.length === 0) return { ...base, problem: 'noLens' }
  const list = book.recipes.filter((r) => r.type === (id === 'ore_laser_base' ? 'industrialforegoing:laser_drill_ore' : 'industrialforegoing:laser_drill_fluid'))
  const here = list.flatMap((recipe) => {
    const weight = depthAt(recipe.drill!, y)
    return weight === null ? [] : [{ recipe, weight }]
  })
  if (here.length < list.length) ctx.log.add('レーザーの基部は、地上のよくあるバイオームにあるとみなした。決まったバイオームだけで出る物は、入れていない', pos)
  return { ...base, ...(id === 'ore_laser_base' ? ores(ctx, book, data, lenses, here) : fluids(ctx, book, data, lenses[0]!, here.map((h) => h.recipe))) }
}
/** 掘る高さが決まっていない印。置いたあとに、そのブロックの高さになる */
const UNSET = -100

type Yield = Pick<IfBase, 'finds' | 'problem' | 'amount' | 'entity'>

/** 出る確率は、重みで決まる。合うレンズ 1 枚ごとに、重みが増える（IF-LASER-WEIGHT） */
function ores(ctx: PlanContext, book: RecipeBook, data: RawNbt | null, lenses: readonly string[], here: readonly { recipe: ProcessingRecipe; weight: number }[]): Yield {
  const more = ctx.values.get(IF_BASES.ore_laser_base, 'catalystModifier')
  const rows = here.flatMap(({ recipe, weight }) => {
    const own = recipe.results[0]?.item
    const members = own ? [own] : (book.itemTags[recipe.drill!.outputTag!] ?? [])
    // 中身のないタグの鉱石は出ない。中身が 2 つ以上なら、どれが出るかは決められない
    return members.length === 0 ? [] : [{ recipe, weight, what: members.length === 1 ? members[0]! : `#${recipe.drill!.outputTag}` }]
  }).map(({ recipe, weight, what }) => ({ what, weight: weight + more * lenses.filter((l) => matches(book, recipe, l)).length }))
  const total = rows.reduce((n, r) => n + r.weight, 0)
  if (total === 0) return { finds: null, problem: 'noRecipe' }
  const finds = rows.map(({ what, weight }) => ({ what, share: weight / total })).sort((a, b) => b.share - a.share)
  return { finds, ...(readSlots(data, 'output').size === ORE_SLOTS && [...readSlots(data, 'output').values()].every((s) => s.count >= 64) ? { problem: 'full' as const } : {}) }
}
const ORE_SLOTS = 15
const FLUID_ROOM = 32_000

/** 液体は、レンズに合う最初のレシピ */
function fluids({ log }: PlanContext, book: RecipeBook, data: RawNbt | null, lens: string, here: readonly ProcessingRecipe[]): Yield {
  const recipe = gameRecipeOrder(book, here.filter((r) => matches(book, r, lens))).recipes[0]
  if (!recipe) return { finds: null, problem: 'noRecipe' }
  const entity = recipe.drill!.entity
  if (entity) log.add(`液体の基部のまわりに、${entity} がいるとみなした`)
  const what = recipe.fluidResults![0]!
  const tank = readTank(data, 'output')
  return { finds: [{ what, share: 1 }], amount: recipe.fluidResultAmount!, ...(entity ? { entity } : {}), ...(tank && (tank.id !== what || tank.amount >= FLUID_ROOM) ? { problem: 'full' as const } : {}) }
}

/** ドリルの 1 tick の仕事の数の合計（電気が足りるとき） */
export const worksPerTick = (drills: readonly IfDevice[]): number => drills.reduce((n, d) => n + (d.use > 0 ? d.operations! / d.cycle! : 0), 0)
