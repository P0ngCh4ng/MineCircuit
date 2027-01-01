// Cooking for Blockheads のブロックと設定の読み方、台所のつながり（docs/cooking-for-blockheads.md。#470）。

import type { Blueprint } from '../../domain/blueprint'
import { DIRECTIONS, directionVector } from '../../domain/direction'
import type { RawNbt } from '../../domain/nbt'
import { addVec3, type Vec3 } from '../../domain/vec3'
import type { CalcModpack } from '../calcPlugin'
import { nbtCompound, nbtNumber, nbtString } from '../nbtValues'
import { parseTomlSubset } from '../tomlSubset'

export const CB_NAMESPACE = 'cookingforblockheads'
export const CB_CONFIG = 'config/cookingforblockheads.toml'

/** 設定（CB-CONFIG） */
export interface CbConfig {
  readonly cookTime: number
  readonly fuelTime: number
  /** 料理油（タグ balm:cooking_oil）だけを燃料にするか */
  readonly oilOnly: boolean
  readonly largeCounters: boolean
  readonly milkPerTick: number
  readonly compressedMilk: number
  readonly sinkNeedsWater: boolean
  readonly fromPack: boolean
}

export async function loadCbConfig(pack: CalcModpack | null): Promise<CbConfig> {
  const text = (await pack?.config(CB_CONFIG)) ?? null
  const read = parseTomlSubset(text ?? '')
  const number = (key: string, initial: number): number => (typeof read.get(key) === 'number' ? (read.get(key) as number) : initial)
  const flag = (key: string): boolean => read.get(key) === true
  return {
    cookTime: number('ovenCookTimeMultiplier', 1),
    fuelTime: number('ovenFuelTimeMultiplier', 0.33),
    oilOnly: flag('ovenRequiresCookingOil'),
    largeCounters: flag('largeCounters'),
    milkPerTick: number('cowJarMilkPerTick', 1),
    compressedMilk: number('compressedCowJarMilkMultiplier', 9),
    sinkNeedsWater: flag('sinkRequiresWater'),
    fromPack: text !== null,
  }
}

/** 入れ物の枠の数（CB-STORAGE）。カウンターと戸棚は設定で 54 になる */
export function storageSlots(name: string, config: CbConfig): number | null {
  const counter = config.largeCounters ? 54 : 27
  const slots: Readonly<Record<string, number>> = { counter, cabinet: counter, fridge: 27, fruit_basket: 27, spice_rack: 9, tool_rack: 2 }
  return slots[name] ?? null
}

export interface CbItem {
  readonly slot: number
  readonly id: string
  readonly count: number
}

export interface CbBlock {
  readonly pos: Vec3
  /** namespace を除いた名前 */
  readonly name: string
  readonly data: RawNbt | null
}

/** 設計図のブロック。重なる位置は、先のリージョンだけを使う */
export function findCbBlocks(bp: Blueprint): CbBlock[] {
  const found: CbBlock[] = []
  for (const region of bp.regions)
    region.forEachBlock((x, y, z, state, data) => {
      if (state.id.namespace !== CB_NAMESPACE) return
      const pos = addVec3([x, y, z], region.offset)
      if (bp.locate(pos)?.region === region) found.push({ pos, name: state.id.path, data })
    })
  return found
}

/** 生データ ItemHandler の物。枠の数より大きい番号の物は読まない */
export function readCbItems(data: RawNbt | null, size: number): CbItem[] {
  const list = nbtCompound(data, 'ItemHandler')?.value.get('Items')
  if (list?.type !== 'list') return []
  return list.value.flatMap((tag) => {
    const stack = tag.type === 'compound' ? tag : null
    const id = nbtString(stack, 'id')
    const slot = nbtNumber(stack, 'Slot')
    const count = nbtNumber(stack, 'Count')
    return id !== null && slot !== null && count !== null && slot >= 0 && slot < size && count > 0 ? [{ slot, id, count }] : []
  })
}

/** 台所につながるブロック（CB-KITCHEN）。床は、そこから先の真上を 1 つまでしか見ない */
const PARTS = new Set(['counter', 'cabinet', 'fridge', 'fruit_basket', 'spice_rack', 'tool_rack', 'oven', 'sink', 'milk_jar', 'cow_jar', 'cutting_board', 'corner', 'cooking_table'])
const FLOOR = /_kitchen_floor$/

/** 調理台から、隣どうしでつながる台所のブロック（床を除く。調理台自身を含まない） */
export function kitchenParts(bp: Blueprint, table: Vec3): { pos: Vec3; name: string }[] {
  const found: { pos: Vec3; name: string }[] = []
  const seen = new Set([table.join()])
  const queue: { pos: Vec3; up: number }[] = [{ pos: table, up: 2 }]
  for (const { pos, up } of queue)
    for (const d of DIRECTIONS)
      for (let n = 1, at = addVec3(pos, directionVector(d)); n <= (d === 'up' ? up : 1); n++, at = addVec3(at, directionVector(d))) {
        if (seen.has(at.join())) continue
        seen.add(at.join())
        const id = bp.get(at)?.id
        if (id?.namespace !== CB_NAMESPACE) continue
        if (PARTS.has(id.path)) {
          found.push({ pos: at, name: id.path })
          queue.push({ pos: at, up: 2 })
        } else if (FLOOR.test(id.path)) queue.push({ pos: at, up: 1 })
      }
  return found
}
