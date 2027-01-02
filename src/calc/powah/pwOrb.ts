// エナジャイジングオーブとロッド（docs/powah.md「オーブとロッド」）。

import type { Blueprint } from '../../domain/blueprint'
import { addVec3, type Vec3 } from '../../domain/vec3'
import type { CraftingIngredient, ProcessingRecipe, RecipeBook } from '../../io/modpack/recipes'
import { nbtPos } from '../nbtValues'
import { gameRecipeOrder } from '../recipeOrder'
import { readItems } from './pwItems'
import { ORB, pwBlock } from './pwBlocks'

export type OrbProblem = 'empty' | 'noRecipe' | 'noBook'

export interface PwOrb {
  readonly pos: Vec3
  readonly rods: readonly Vec3[]
  readonly recipe: ProcessingRecipe | null
  /** レシピの電気。設定の倍率を掛けたもの */
  readonly energy: number
  readonly problem: OrbProblem | null
  /** 材料に合うレシピが 2 つ以上あり、ゲームの選ぶものが分からない */
  readonly uncertain?: true
}

const accepts = (book: RecipeBook, i: CraftingIngredient, id: string): boolean => i.items.includes(id) || i.tags.some((t) => book.itemTags[t]?.includes(id))

/** 枠の順に、合う材料を前から 1 つずつ消す。余りも足りない物もなければ合う（PW-ORB-MATCH） */
function matches(book: RecipeBook, recipe: ProcessingRecipe, items: readonly string[]): boolean {
  const left = [...recipe.ingredients!]
  for (const id of items) {
    const i = left.findIndex((x) => accepts(book, x, id))
    if (i < 0) return false
    left.splice(i, 1)
  }
  return left.length === 0
}

function findRecipe(bp: Blueprint, pos: Vec3, book: RecipeBook | null, made: string | undefined): Pick<PwOrb, 'recipe' | 'problem' | 'uncertain'> {
  const items = [...readItems(bp.blockEntityAt(pos))].filter(([slot]) => slot > 0).sort(([a], [b]) => a - b).map(([, s]) => s.id)
  if (made === undefined && items.length === 0) return { recipe: null, problem: 'empty' }
  if (!book) return { recipe: null, problem: 'noBook' }
  const all = book.recipes.filter((r) => r.type === 'powah:energizing')
  const order = gameRecipeOrder(book, all.filter((r) => (made === undefined ? matches(book, r, items) : r.results[0]!.item === made)))
  const recipe = order.recipes[0]
  return recipe ? { recipe, problem: null, ...(order.known ? {} : { uncertain: true as const }) } : { recipe: null, problem: 'noRecipe' }
}

const key = (p: Vec3): string => p.join()
const minus = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]]

/**
 * ロッドがつながるオーブ（PW-ROD-LINK）。生データの `OrbPos` はワールドの座標で、設計図の中の位置とのずれは分からない。
 * 全部のロッドに合うずれが 1 つだけなら、それを使う。決まらなければ、置いたときに選ばれるオーブ（z、y、x の小さい順の 1 つ目）とする
 */
function linkRods(bp: Blueprint, orbs: readonly Vec3[], rods: readonly Vec3[], range: number): { readonly links: ReadonlyMap<string, Vec3>; readonly guessed: readonly Vec3[] } {
  const order = [...orbs].sort((a, b) => a[2] - b[2] || a[1] - b[1] || a[0] - b[0])
  const near = (rod: Vec3): Vec3[] => order.filter((o) => minus(o, rod).every((v) => Math.abs(v) <= range))
  const shifts = rods.map((rod) => {
    const saved = nbtPos(bp.blockEntityAt(rod), 'OrbPos')
    return new Set(saved && saved.some((v) => v !== 0) ? near(rod).map((o) => key(minus(saved, o))) : [])
  })
  const common = [...(shifts[0] ?? [])].filter((s) => shifts.every((x) => x.has(s)))
  const links = new Map<string, Vec3>()
  const guessed: Vec3[] = []
  for (const rod of rods) {
    const list = near(rod)
    const saved = nbtPos(bp.blockEntityAt(rod), 'OrbPos')
    const orb = common.length === 1 ? list.find((o) => key(addVec3(o, common[0]!.split(',').map(Number) as unknown as Vec3)) === key(saved!)) : list[0]
    if (common.length !== 1 && list.length > 1) guessed.push(rod)
    if (orb) links.set(key(rod), orb)
  }
  return { links, guessed }
}

export interface OrbEvaluation {
  readonly orbs: readonly PwOrb[]
  /** ロッドの位置 → オーブ */
  readonly byRod: ReadonlyMap<string, PwOrb>
  /** つながるオーブを、置いたときの規則で決めたロッド */
  readonly guessed: readonly Vec3[]
}

/** made は、仮の入出力で選んだ「作る物」。オーブの位置 → アイテム */
export function evaluateOrbs(bp: Blueprint, book: RecipeBook | null, range: number, ratio: number, made: ReadonlyMap<string, string>): OrbEvaluation {
  const orbs: Vec3[] = []
  const rods: Vec3[] = []
  bp.forEachBlock((pos, state) => {
    if (state.id.toString() === ORB) orbs.push(pos)
    else if (pwBlock(state)?.kind === 'energizing_rod') rods.push(pos)
  })
  const { links, guessed } = linkRods(bp, orbs, rods, range)
  const list = orbs.map((pos): PwOrb => {
    const found = findRecipe(bp, pos, book, made.get(key(pos)))
    // PW-ORB-ENERGY
    const energy = found.recipe ? Math.max(1, Math.trunc(found.recipe.energy! * ratio)) : 0
    return { pos, rods: rods.filter((r) => links.get(key(r)) === pos), energy, ...found }
  })
  const at = new Map(list.map((o) => [key(o.pos), o]))
  return { orbs: list, byRod: new Map([...links].map(([rod, orb]) => [rod, at.get(key(orb))!])), guessed }
}
