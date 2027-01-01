// 蛇口・水路・鋳造台と鉢（docs/hephaestus.md「蛇口」「水路」「鋳造台と鉢」）。

import { directionVector, HORIZONTAL_DIRECTIONS, isDirection, oppositeDirection, type Direction } from '../../domain/direction'
import { addVec3, type Vec3 } from '../../domain/vec3'
import { nbtBoolean, nbtCompound } from '../nbtValues'
import { compounds, readFluid, readStack, type Fluid, type HpNode, type HpWorld, type Stack } from './hpBlocks'
import type { HpRecipe, HpRecipes } from './hpRecipes'

/** 蛇口が 1 回に吸う量と、1 tick に流す量（droplet） */
const PACKET = 9000
export const FLOW = 810

/** 蛇口が吸う位置と、流す先の位置（HP-FAUCET） */
export function faucetEnds(world: HpWorld, pos: Vec3): { readonly from: Vec3; readonly to: Vec3 } {
  const facing = world.bp.get(pos)?.properties.facing ?? 'north'
  const dir: Direction = isDirection(facing) ? facing : 'north'
  return { from: addVec3(pos, directionVector(oppositeDirection(dir))), to: addVec3(pos, directionVector('down')) }
}

/** 量を流し終えるまでの tick（HP-FAUCET-FLOW）。1 回分を流し終えてから、次の分を吸う */
export function pourTicks(amount: number): number {
  const rest = amount % PACKET
  return Math.floor(amount / PACKET) * Math.ceil(PACKET / FLOW) + Math.ceil(rest / FLOW)
}

export interface FlowTargets {
  /** 始めに届く先 */
  readonly first: readonly Vec3[]
  /** first がいっぱいになってから届く先 */
  readonly later: readonly Vec3[]
}

/** 位置 to に流した液体が、水路を通って届く先（HP-CHANNEL）。水路は下を先に使い、下に流せないときだけ横へ流す。通った水路を through に足す */
export function flowTargets(world: HpWorld, to: Vec3, through: Vec3[] = []): FlowTargets {
  const seen = new Set<string>()
  const visit = (pos: Vec3): FlowTargets => {
    if (seen.has(pos.join())) return { first: [], later: [] }
    seen.add(pos.join())
    if (!world.node(pos).name.endsWith('_channel')) return { first: world.isAir(pos) ? [] : [pos], later: [] }
    through.push(pos)
    const props = world.bp.get(pos)!.properties
    const next = (dir: Direction): FlowTargets => visit(addVec3(pos, directionVector(dir)))
    const down = props.down === 'true' ? next('down') : { first: [], later: [] }
    const sides = HORIZONTAL_DIRECTIONS.filter((d) => props[d] === 'out').map(next)
    const [first, later] = [sides.flatMap((s) => s.first), [...down.later, ...sides.flatMap((s) => s.later)]]
    return down.first.length > 0 ? { first: down.first, later: [...first, ...later] } : { first, later }
  }
  return visit(to)
}

export type CastProblem = 'full' | 'needsCast' | 'noRecipe'

export interface CastResult {
  readonly recipe: HpRecipe
  readonly uncertain: boolean
  /** 要る液体の量。入っている分は引いてある */
  readonly amount: number
  /** 型に使う物 */
  readonly cast: Stack | null
  readonly result: string | null
  /** できた物が型の枠に入る */
  readonly swapped: boolean
}

/** 鋳造台・鉢に液体を流したときの結果（HP-CAST） */
export function castInto(recipes: HpRecipes, node: HpNode, fluid: string): CastResult | { readonly problem: CastProblem } {
  const items = compounds(node.data?.value.get('Items')).flatMap((t) => readStack(t) ?? [])
  const [input, output] = [0, 1].map((slot) => items.find((s) => s.slot === slot) ?? null)
  if (input && output) return { problem: 'full' }
  // できた物だけが残っていれば、それを型に使う
  const cast = input ?? output ?? null
  if (!cast && node.name.startsWith('scorched_')) return { problem: 'needsCast' }
  const found = recipes.casting(node.name.endsWith('_basin') ? 'basin' : 'table', cast, fluid)
  if (!found) return { problem: 'noRecipe' }
  const inside: Fluid | null = readFluid(nbtCompound(nbtCompound(node.data, 'tank'), 'fluid'))
  const have = inside?.id === fluid ? inside.amount : 0
  const { switchSlots = false } = found.recipe.molten
  return { ...found, amount: Math.max(0, found.amount - have), cast, result: recipes.result(found.recipe), swapped: switchSlots !== (nbtBoolean(node.data, 'redstone') ?? false) }
}
