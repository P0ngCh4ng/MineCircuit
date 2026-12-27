// 液体の ID の決まり（docs/create-throughput.md「スパウト」の液体の名前、TP-SPOUT-BUCKET、TP-SMART-FLUID-PIPE）。
// 流れる液体を水源の ID にする所と、液体とバケツの対応を、スパウト・ドレインとスマートな液体の管で使う。

import type { CreateVersion } from './createVersion'

/** 薬の液体の ID */
export const POTION_FLUID = 'create:potion'

/**
 * 水源の液体の名前に `still_` が付く namespace（Fabric の Create が入れる milk-lib の `milk:still_milk`・`milk:flowing_milk`。#284）
 */
const STILL_PREFIXED_NAMESPACES = new Set(['milk'])

/**
 * 流れる液体を水源の ID にする（`minecraft:flowing_water` → `minecraft:water`）。
 * milk-lib の牛乳は `milk:flowing_milk` → `milk:still_milk`（#284）
 */
export function stillFluid(id: string): string {
  const colon = id.indexOf(':')
  const ns = id.slice(0, colon)
  const name = id.slice(colon + 1)
  if (!name.startsWith('flowing_')) return id
  return `${ns}:${STILL_PREFIXED_NAMESPACES.has(ns) ? 'still_' : ''}${name.slice('flowing_'.length)}`
}

/**
 * 液体（水源の ID）→ その液体のバケツ（`Fluid.getBucket`。TP-SPOUT-BUCKET。#284）。
 * 牛乳は Fabric の milk-lib の `milk:still_milk`、Forge の `minecraft:milk` のどちらも `minecraft:milk_bucket`
 */
export const FLUID_BUCKETS: Readonly<Record<string, string>> = {
  'minecraft:water': 'minecraft:water_bucket',
  'minecraft:lava': 'minecraft:lava_bucket',
  'minecraft:milk': 'minecraft:milk_bucket',
  'milk:still_milk': 'minecraft:milk_bucket',
  'create:honey': 'create:honey_bucket',
  'create:chocolate': 'create:chocolate_bucket',
}

/** 牛乳の液体（TP-SMART-PIPE-DRAIN）。Create 6 は NeoForge の牛乳、0.5.1 は Fabric の milk-lib の牛乳 */
export const MILK_FLUID: Readonly<Record<CreateVersion, string>> = { '6.0': 'minecraft:milk', '0.5.1': 'milk:still_milk' }

/** 生き物を入れた水のバケツ */
const MOB_BUCKETS = new Set(
  ['cod', 'salmon', 'pufferfish', 'tropical_fish', 'axolotl', 'tadpole'].map((n) => `minecraft:${n}_bucket`),
)

/**
 * 液体のバケツから抜く液体（水源の ID。TP-SMART-FLUID-PIPE。`TP-SPOUT-BUCKET` の逆）。牛乳のバケツは2つ（Forge と Fabric の牛乳）。
 * 表にない `<名前>_bucket` は `<名前>` の液体とみなす（assumed）。液体のバケツでなければ null
 */
export function bucketFluids(item: string): { readonly fluids: readonly string[]; readonly assumed: boolean } | null {
  if (!item.endsWith('_bucket') || item === 'minecraft:bucket' || item === 'minecraft:powder_snow_bucket') return null
  const known = Object.entries(FLUID_BUCKETS)
    .filter(([, bucket]) => bucket === item)
    .map(([fluid]) => fluid)
  if (known.length > 0) return { fluids: known, assumed: false }
  // 魚・ウーパールーパー・オタマジャクシのバケツは水（MobBucketItem）
  if (MOB_BUCKETS.has(item)) return { fluids: ['minecraft:water'], assumed: false }
  return { fluids: [item.slice(0, -'_bucket'.length)], assumed: true }
}
