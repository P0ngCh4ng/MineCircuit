// 生データの枠と、物にたまった電気（docs/powah.md「生データ」。PW-NBT）。

import type { RawNbt } from '../../domain/nbt'
import { nbtCompound, nbtNumber, nbtString } from '../nbtValues'

export interface PwStack {
  readonly id: string
  readonly count: number
  /** Powah の物にたまった電気。なければ 0 */
  readonly energy: number
}

/** 枠の番号 → 物 */
export function readItems(data: RawNbt | null): ReadonlyMap<number, PwStack> {
  const list = data?.value.get('Items')
  const items = new Map<number, PwStack>()
  for (const entry of list?.type === 'list' ? list.value : []) {
    if (entry.type !== 'compound') continue
    const [slot, id, count] = [nbtNumber(entry, 'Slot'), nbtString(entry, 'id'), nbtNumber(entry, 'Count')]
    if (slot === null || id === null || count === null || count <= 0) continue
    items.set(slot, { id, count, energy: nbtNumber(nbtCompound(nbtCompound(entry, 'tag'), 'powah_tile_data'), 'energy_stored_main_energy') ?? 0 })
  }
  return items
}

/** 入れ物の液体 */
export function readFluid(data: RawNbt | null): { readonly id: string; readonly amount: number } | null {
  const tank = nbtCompound(data, 'tank')
  const id = nbtString(tank, 'FluidName')
  const amount = nbtNumber(tank, 'Amount') ?? 0
  return id !== null && amount > 0 ? { id, amount } : null
}
