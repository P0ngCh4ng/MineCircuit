// 生データの枠・入れ物・アドオン・赤石の設定・面の設定（docs/industrial-foregoing.md「生データ」。IF-NBT）。

import type { BlockState } from '../../domain/blockState'
import { HORIZONTAL_DIRECTIONS, oppositeDirection, type Direction } from '../../domain/direction'
import type { NbtCompound, RawNbt } from '../../domain/nbt'
import { nbtCompound, nbtNumber, nbtString } from '../nbtValues'

export interface IfStack {
  readonly id: string
  readonly count: number
  /** 物の NBT */
  readonly tag: NbtCompound | null
}

/** 枠の番号 → 物。key は、枠の生データの名前 */
export function readSlots(data: RawNbt | null, key: string): ReadonlyMap<number, IfStack> {
  const own = nbtCompound(data, key)
  // 並びを固定できる枠は、もう 1 つ内側にある
  const list = (nbtCompound(own, 'Inventory') ?? own)?.value.get('Items')
  const items = new Map<number, IfStack>()
  for (const entry of list?.type === 'list' ? list.value : []) {
    if (entry.type !== 'compound') continue
    const [slot, id, count] = [nbtNumber(entry, 'Slot'), nbtString(entry, 'id'), nbtNumber(entry, 'Count')]
    if (slot === null || id === null || count === null || count <= 0) continue
    items.set(slot, { id, count, tag: nbtCompound(entry, 'tag') })
  }
  return items
}

export interface IfFluid {
  readonly id: string
  readonly amount: number
  /** 鉱石の液体の、鉱石のタグ（`forge:raw_materials/iron`） */
  readonly ore: string | null
}

export function readTank(data: RawNbt | null, key: string): IfFluid | null {
  const tank = nbtCompound(data, key)
  const id = nbtString(tank, 'FluidName')
  const amount = nbtNumber(tank, 'Amount') ?? 0
  return id !== null && amount > 0 ? { id, amount, ore: nbtString(nbtCompound(tank, 'Tag'), 'Tag') } : null
}

/** 入れたアドオンの値（IF-ADDON）。種類ごとに 1 個 */
export interface Addons {
  readonly speed: number
  readonly efficiency: number
  readonly processing: number
  readonly range: number | null
}

export function readAddons(data: RawNbt | null): Addons {
  const tags = [...readSlots(data, 'augmentInventory').values()].map((s) => nbtCompound(s.tag, 'TitaniumAugment'))
  const value = (key: string): number | null => tags.map((t) => nbtNumber(t, key)).find((v) => v !== null) ?? null
  return { speed: Math.trunc(value('Speed') ?? 1), efficiency: value('Efficiency') ?? 1, processing: Math.trunc(value('Processing') ?? 1), range: value('Range') }
}

/** 赤石の設定（IF-REDSTONE） */
export const redstoneMode = (data: RawNbt | null): string => nbtString(nbtCompound(data, 'redstoneManager'), 'Name') ?? 'ignore'

/** 向き。向きのないブロックは北（IF-SIDES） */
export const facingOf = (state: BlockState): Direction => (state.properties.facing ?? state.properties.subfacing ?? 'north') as Direction

export type Side = 'FRONT' | 'BACK' | 'LEFT' | 'RIGHT' | 'TOP' | 'BOTTOM'
export const SIDES: readonly Side[] = ['FRONT', 'BACK', 'LEFT', 'RIGHT', 'TOP', 'BOTTOM']
/** 上から見て時計回りに、次の向き */
const clockwise = (d: Direction): Direction => HORIZONTAL_DIRECTIONS[(HORIZONTAL_DIRECTIONS.indexOf(d) + 1) % 4]!
const isVertical = (d: Direction): boolean => d === 'up' || d === 'down'

/** d の面に当たる設定（IF-SIDES）。上か下を向くブロックでは、横の 4 面がどれも下の設定になる */
export function sideAt(facing: Direction, d: Direction): Side {
  if (d === 'up') return 'TOP'
  if (d === 'down' || isVertical(facing)) return 'BOTTOM'
  if (facing === d) return 'FRONT'
  if (facing === oppositeDirection(d)) return 'BACK'
  return d === clockwise(facing) ? 'LEFT' : 'RIGHT'
}

/** 自分から出し入れする向き（IF-PUSH）。上か下を向くブロックでは、どの設定も北になる */
export function directionOf(facing: Direction, side: Side): Direction {
  if (isVertical(facing)) return 'north'
  return { TOP: 'up', BOTTOM: 'down', FRONT: facing, BACK: oppositeDirection(facing), LEFT: clockwise(facing), RIGHT: oppositeDirection(clockwise(facing)) }[side] as Direction
}

export type FaceMode = 'NONE' | 'ENABLED' | 'PUSH' | 'PULL'
/** 面の設定。書いていなければ initial。key は、枠か入れ物の生データの名前 */
export function faceModes(data: RawNbt | null, key: string, initial: FaceMode = 'ENABLED'): Readonly<Record<Side, FaceMode>> {
  const own = nbtCompound(data, key)
  const modes = nbtCompound(nbtCompound(own, 'Inventory') ?? own, 'FacingModes')
  return Object.fromEntries(SIDES.map((s) => [s, nbtString(modes, s) ?? initial])) as Record<Side, FaceMode>
}
