// ベルト・デポの2段上の機械との間の1段に置けるブロック（docs/create-throughput.md `TP-NO-COLLISION`。#283）。
// ゲームは当たり判定（getCollisionShape）が空か、ファンネルなら、間にあっても処理する（BeltProcessingBehaviour.isBlocked）。
// 当たり判定は Minecraft のコードの中にあるので、1.18.2 の当たり判定のないブロックを名前で持つ。

import type { BlockState } from '../../domain/blockState'

/** ファンネル（AbstractFunnelBlock.isFunnel） */
const FUNNELS = new Set(['create:andesite_funnel', 'create:brass_funnel', 'create:andesite_belt_funnel', 'create:brass_belt_funnel'])

/** 当たり判定のない Minecraft のブロック（`minecraft:` を外した名前） */
const NO_COLLISION = new Set([
  // 空気・液体・火
  'air',
  'cave_air',
  'void_air',
  'structure_void',
  'light',
  'water',
  'lava',
  'bubble_column',
  'fire',
  'soul_fire',
  // レッドストーン
  'redstone_wire',
  'lever',
  'tripwire',
  'tripwire_hook',
  'redstone_torch',
  'redstone_wall_torch',
  // レール・松明
  'rail',
  'powered_rail',
  'detector_rail',
  'activator_rail',
  'torch',
  'wall_torch',
  'soul_torch',
  'soul_wall_torch',
  // 草花・作物
  'grass',
  'tall_grass',
  'fern',
  'large_fern',
  'dead_bush',
  'dandelion',
  'poppy',
  'blue_orchid',
  'allium',
  'azure_bluet',
  'red_tulip',
  'orange_tulip',
  'white_tulip',
  'pink_tulip',
  'oxeye_daisy',
  'cornflower',
  'lily_of_the_valley',
  'wither_rose',
  'sunflower',
  'lilac',
  'rose_bush',
  'peony',
  'wheat',
  'carrots',
  'potatoes',
  'beetroots',
  'nether_wart',
  'sugar_cane',
  'sweet_berry_bush',
  'brown_mushroom',
  'red_mushroom',
  'crimson_fungus',
  'warped_fungus',
  'crimson_roots',
  'warped_roots',
  'nether_sprouts',
  'hanging_roots',
  'spore_blossom',
  'vine',
  'glow_lichen',
  'cave_vines',
  'cave_vines_plant',
  'weeping_vines',
  'weeping_vines_plant',
  'twisting_vines',
  'twisting_vines_plant',
  'seagrass',
  'tall_seagrass',
  'kelp',
  'kelp_plant',
  'cobweb',
  // ポータル
  'nether_portal',
  'end_portal',
  'end_gateway',
])

/** 名前の終わりで決まる、当たり判定のない Minecraft のブロック（ボタン・感圧板・看板・旗・苗木・サンゴ） */
const NO_COLLISION_SUFFIXES = ['_button', '_pressure_plate', '_sign', '_banner', '_sapling', '_coral', '_coral_fan', '_coral_wall_fan']

/**
 * 2段上の機械を止めないブロックか（TP-NO-COLLISION）。空きマス（null）も止めない。
 * 表にないブロック（ほかの Mod のブロックを含む）は、当たり判定があるとみなす
 */
export function letsMachineThrough(state: BlockState | null): boolean {
  if (!state) return true
  const id = state.id.toString()
  if (FUNNELS.has(id)) return true
  if (state.id.namespace !== 'minecraft') return false
  // 雪は1枚のときだけ当たり判定がない
  if (id === 'minecraft:snow') return (state.properties.layers ?? '1') === '1'
  const path = state.id.path
  return NO_COLLISION.has(path) || NO_COLLISION_SUFFIXES.some((s) => path.endsWith(s))
}
