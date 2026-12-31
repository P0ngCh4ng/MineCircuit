// 液体を入れて持ち運ぶ缶（docs/create-throughput.md の TP-FLUID-CAN。#462）。
// Hephaestus と More Fluid Cans の缶は、空か、決まった量の液体が入っているかのどちらか。入っている液体は物の NBT の `fluid` に書く。

import type { NbtCompound } from '../../domain/nbt'
import { nbtCompound, nbtString } from '../nbtValues'

/** 缶 → 入る液体の量（droplet。Fabric だけの Mod なので droplet で持つ） */
export const FLUID_CANS: Readonly<Record<string, number>> = {
  'tconstruct:copper_can': 9000,
  'morefluidcans:copper_can': 9000,
  'morefluidcans:emerald_can': 8100,
  'morefluidcans:brick_can': 20250,
}

/** 缶に入る量（droplet）。缶でなければ null */
export function canCapacity(item: string): number | null {
  return Object.hasOwn(FLUID_CANS, item) ? FLUID_CANS[item]! : null
}

/** 缶のアイテムスタックに入っている液体。空なら null */
export function savedCanFluid(stack: NbtCompound | undefined): string | null {
  const fluid = stack ? nbtString(nbtCompound(stack, 'tag'), 'fluid') : null
  return fluid === null || fluid === 'minecraft:empty' ? null : fluid
}
