// ベルト・デポの2段上の機械との間の1段に置けるブロック（docs/create-throughput.md `TP-NO-COLLISION`。#283）。
// ゲームは当たり判定（getCollisionShape）が空か、ファンネルなら、間にあっても処理する（BeltProcessingBehaviour.isBlocked）。
// 当たり判定は Minecraft のコードの中にあるので、1.18.2 の当たり判定のないブロックを名前で持つ。
// 1.18.2 と 1.21.1 のすべての状態を、ゲームのクラスと照らした（scripts/gameCheck/Collision.java）。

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
  'short_grass',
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
  'torchflower',
  'torchflower_crop',
  'pitcher_plant',
  'pink_petals',
  'pumpkin_stem',
  'melon_stem',
  'attached_pumpkin_stem',
  'attached_melon_stem',
  'mangrove_propagule',
  'big_dripleaf_stem',
  'small_dripleaf',
  'sculk_vein',
  'frogspawn',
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
  // 上に立つ生き物などにだけ当たり判定がある
  'powder_snow',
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
  const { path } = state.id
  const p = state.properties
  if (path.endsWith('_fence_gate')) return p.open === 'true'
  if (id === 'minecraft:big_dripleaf') return p.tilt === 'full'
  if (id === 'minecraft:pitcher_crop') return p.half === 'upper' && p.age !== '0'
  if (path.endsWith('_wall')) return p.up === 'false' && [p.north, p.east, p.south, p.west].every((side) => side === 'none')
  // 植木鉢と、壁につるした看板は、名前の終わりが同じでも当たり判定がある
  if (path.startsWith('potted_') || path.endsWith('_wall_hanging_sign')) return false
  return NO_COLLISION.has(path) || NO_COLLISION_SUFFIXES.some((s) => path.endsWith(s))
}

/** 1ブロック全部の形の、Minecraft のブロック（名前か、名前の終わり） */
const FULL_CUBES =
  /^(?:glass|tinted_glass|stone|cobblestone|smooth_stone|deepslate|andesite|diorite|granite|dirt|grass_block|sand|red_sand|gravel|bricks|terracotta|obsidian|netherrack|glowstone|sea_lantern|(?:iron|gold|diamond|emerald|lapis|coal|copper|netherite|quartz|redstone)_block|.*_(?:stained_glass|planks|log|wood|wool|concrete|concrete_powder|terracotta|bricks))$/
/** 1ブロック全部の形の、Create のブロック */
const FULL_CREATE_CUBES = new Set(['encased_fan', 'andesite_casing', 'brass_casing', 'copper_casing'])
/** 1ブロック全部の形ではない、Create のブロック */
const PARTIAL_CREATE = new Set(['chute', 'smart_chute', 'depot', 'belt', 'shaft', 'cogwheel', 'large_cogwheel', 'basin', 'fluid_pipe', 'glass_fluid_pipe', 'weighted_ejector', 'mechanical_arm'])

/** 当たり判定が1ブロック全部か（TP-HOPPER-COVERED）。表にないブロックは null */
export function isFullCube(state: BlockState | null): boolean | null {
  if (letsMachineThrough(state)) return false
  const { namespace, path } = state!.id
  if (namespace === 'minecraft') return FULL_CUBES.test(path) ? true : null
  if (namespace !== 'create') return null
  return FULL_CREATE_CUBES.has(path) ? true : PARTIAL_CREATE.has(path) ? false : null
}
