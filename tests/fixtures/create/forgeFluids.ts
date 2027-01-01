// 試験台の液体の生データを、1.20.1 までの Forge の形に直す（#494）。
// 試験台は Fabric の形（`Variant`・`Amount` は droplet）で書き、NeoForge だけ違う分を `Fluid` に書き添えている。
// Forge は `FluidName`・`Tag`・`Amount`（mB）で、`Amount` の名前が Fabric と重なる。両方は書けないので、書き出すときに直す。

import { nbt, type NbtTag, type RawNbt } from '../../../src/domain/nbt'
import { nbtCompound, nbtString } from '../../../src/calc/nbtValues'

const DROPLETS_PER_MB = 81n

export function forgeFluids(raw: RawNbt): RawNbt {
  return convert(raw) as RawNbt
}

function convert(tag: NbtTag): NbtTag {
  if (tag.type === 'list') return { ...tag, value: tag.value.map(convert) } as NbtTag
  if (tag.type !== 'compound') return tag
  const variant = nbtCompound(tag, 'Variant')
  const amount = tag.value.get('Amount')
  if (!variant || amount?.type !== 'long') return nbt.compound([...tag.value].map(([k, v]) => [k, convert(v)]))
  const data = nbtCompound(variant, 'tag')
  return nbt.compound({
    FluidName: nbt.string(nbtString(nbtCompound(tag, 'Fluid'), 'id') ?? nbtString(variant, 'fluid') ?? 'minecraft:empty'),
    ...(data ? { Tag: data } : {}),
    Amount: nbt.int(Number(amount.value / DROPLETS_PER_MB)),
  })
}
