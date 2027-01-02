// コンポスター（docs/create-throughput.md の TP-COMPOSTER-CHANCE・TP-COMPOSTER-OUTPUT）。
// 堆肥にできる物と確率は Minecraft の ComposterBlock.COMPOSTABLES（1.18.2 と 1.21.1 で照合。出典は README の「注記」）。

import type { ItemChanges } from '../../io/modpack/itemChanges'
import type { CreateVersion } from './createVersion'

const CHANCES: readonly (readonly [number, string])[] = [
  [
    0.3,
    'grass short_grass jungle_leaves oak_leaves spruce_leaves dark_oak_leaves acacia_leaves cherry_leaves birch_leaves azalea_leaves mangrove_leaves oak_sapling spruce_sapling birch_sapling jungle_sapling acacia_sapling cherry_sapling dark_oak_sapling mangrove_propagule beetroot_seeds dried_kelp kelp melon_seeds pumpkin_seeds seagrass sweet_berries glow_berries wheat_seeds moss_carpet pink_petals small_dripleaf hanging_roots mangrove_roots torchflower_seeds pitcher_pod',
  ],
  [0.5, 'dried_kelp_block tall_grass flowering_azalea_leaves cactus sugar_cane vine nether_sprouts weeping_vines twisting_vines melon_slice glow_lichen'],
  [
    0.65,
    'sea_pickle lily_pad pumpkin carved_pumpkin melon apple beetroot carrot cocoa_beans potato wheat brown_mushroom red_mushroom mushroom_stem crimson_fungus warped_fungus nether_wart crimson_roots warped_roots shroomlight dandelion poppy blue_orchid allium azure_bluet red_tulip orange_tulip white_tulip pink_tulip oxeye_daisy cornflower lily_of_the_valley wither_rose fern sunflower lilac rose_bush peony large_fern spore_blossom azalea moss_block big_dripleaf',
  ],
  [0.85, 'hay_block brown_mushroom_block red_mushroom_block nether_wart_block warped_wart_block flowering_azalea bread baked_potato cookie torchflower pitcher_plant'],
  [1, 'cake pumpkin_pie'],
]

/** 堆肥にできる物 → 確率 */
export const COMPOSTABLES: ReadonlyMap<string, number> = new Map(
  CHANCES.flatMap(([chance, names]) => names.split(' ').map((n) => [`minecraft:${n}`, chance] as const)),
)

/** 骨粉 */
export const BONE_MEAL = 'minecraft:bone_meal'

/** 骨粉ができるまでに要る段（level 0 → 7） */
const LEVELS = 7

/** level 7 から 8（いっぱい）になるまでの時間（秒。20 tick） */
const READY_SECONDS = 1

/** item を入れたとき level が上がる確率。堆肥にできない物（表にない物）は null（TP-COMPOSTER-CHANCE）。Mod が変えた物は changes から（TP-COMPOSTER-MODS） */
export function compostChance(item: string, changes?: ItemChanges): number | null {
  const changed = changes?.compost[item]
  return changed !== undefined ? changed : (COMPOSTABLES.get(item) ?? null)
}

/**
 * 骨粉 1 個に要る物の数の期待値（TP-COMPOSTER-OUTPUT）。0.5.1 の Fabric API は level 0 でも確率どおり、
 * 6.0 の Minecraft の入れ物は level 0 なら必ず上がる
 */
export function itemsPerBoneMeal(chance: number, version: CreateVersion): number {
  return version === '0.5.1' ? LEVELS / chance : 1 + (LEVELS - 1) / chance
}

/** 物が rate 個/秒届くときの、骨粉の個/秒（いっぱいになるまでの 20 tick を足す） */
export function boneMealRate(rate: number, chance: number, version: CreateVersion): number {
  return 1 / (itemsPerBoneMeal(chance, version) / rate + READY_SECONDS)
}
