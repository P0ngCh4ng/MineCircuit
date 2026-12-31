// 圧縮装置（desizer）の形とレシピ（docs/astral-additions.md「圧縮装置」。#464）

import type { Blueprint } from '../../domain/blueprint'
import { directionVector, HORIZONTAL_DIRECTIONS, type Direction } from '../../domain/direction'
import { addVec3, type Vec3 } from '../../domain/vec3'
import type { ProcessingRecipe, RecipeBook } from '../../io/modpack/recipes'
import { gameRecipeOrder, type RecipeOrder } from '../recipeOrder'

const CASING = 'astraladditions:desizer_base'
const AIR = new Set(['minecraft:air', 'minecraft:cave_air', 'minecraft:void_air'])
/** 空のマスの代わりにレシピと比べる物（AA-DESIZER-CELL） */
const EMPTY_CELL = 'minecraft:bedrock'

/** pos から、right 方向・上・正面へ進んだ位置 */
function offset(pos: Vec3, facing: Direction, right: number, up: number, front: number): Vec3 {
  const f = directionVector(facing)
  const r = directionVector(HORIZONTAL_DIRECTIONS[(HORIZONTAL_DIRECTIONS.indexOf(facing) + 1) % 4]!)
  return addVec3(pos, [f[0] * front + r[0] * right, up, f[2] * front + r[2] * right])
}

/** 制御装置の周りの 8 つの枠のうち、枠がないか、`type` が場所に合わないもの（AA-DESIZER-FRAME） */
export function wrongCasings(bp: Blueprint, pos: Vec3, facing: Direction): Vec3[] {
  const wrong: Vec3[] = []
  for (const [up, row] of [[1, 'top'], [0, 'middle'], [-1, 'bottom']] as const) {
    for (const [right, column] of [[-1, 'right'], [0, 'middle'], [1, 'left']] as const) {
      if (up === 0 && right === 0) continue
      const at = offset(pos, facing, right, up, 0)
      const state = bp.get(at)
      if (state?.id.toString() !== CASING || state.properties.type !== `${row}${column}`) wrong.push(at)
    }
  }
  return wrong
}

/** 正面の 3×3×3 のマスを、レシピの材料の順に並べたもの（AA-DESIZER-CELL）。上の段から、奥から手前、左から右 */
export function desizerCells(pos: Vec3, facing: Direction): Vec3[] {
  const cells: Vec3[] = []
  for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) for (let k = 0; k < 3; k++) cells.push(offset(pos, facing, k - 1, 1 - i, 3 - j))
  return cells
}

/** マスに置いてあるブロックの物。空なら null */
export function cellItem(bp: Blueprint, pos: Vec3): string | null {
  const id = bp.get(pos)?.id.toString() ?? null
  return id === null || AIR.has(id) ? null : id
}

/** 27 マスのブロックに合うレシピ（AA-DESIZER-MATCH）。ゲームが探す順 */
export function desizerRecipes(book: RecipeBook, items: readonly (string | null)[]): RecipeOrder {
  const accepts = (r: ProcessingRecipe): boolean =>
    items.every((item, i) => {
      const cell = r.ingredients![i]
      const id = item ?? EMPTY_CELL
      return cell !== undefined && (cell.items.includes(id) || cell.tags.some((t) => book.itemTags[t]?.includes(id)))
    })
  return gameRecipeOrder(book, book.recipes.filter((r) => r.type === 'astraladditions:desizer' && accepts(r)))
}
