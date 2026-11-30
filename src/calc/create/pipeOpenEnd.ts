// 管の口の先が開いた口か（docs/create-throughput.md「TP-PUMP-OPEN-END」。#322。`FluidPropagator.isOpenEnd`）。
// 口の先が管・ポンプ・液体を出し入れするブロックでないときに、蜂の巣と大釜、面の固さ、置き換えられるか・水浸しにできるかで決める。
// 面の固さはゲームの当たり判定（コードの中にある）を、名前とプロパティの表にしたもの。

import type { BlockState } from '../../domain/blockState'
import { DIRECTIONS, isDirection, oppositeDirection, type Direction } from '../../domain/direction'
import type { CreateTags } from './createBlockTags'
import type { CreateVersion } from './createVersion'
import { clockwise } from './kineticBlocks'

/** 置き換えられるブロック（1.18 の `Material.isReplaceable`、1.20 からの `canBeReplaced`。どちらも同じ顔ぶれ）。壊せない `light` は入れない */
const REPLACEABLE = new Set([
  'air',
  'cave_air',
  'void_air',
  'structure_void',
  'water',
  'lava',
  'bubble_column',
  'fire',
  'soul_fire',
  'snow',
  'grass',
  'short_grass',
  'tall_grass',
  'fern',
  'large_fern',
  'dead_bush',
  'vine',
  'glow_lichen',
  'hanging_roots',
  'nether_sprouts',
  'crimson_roots',
  'warped_roots',
  'seagrass',
  'tall_seagrass',
])

/** 液体を出し入れする機能がなくても管がつながる大釜。6.0 は3つ（`canProvideFluidWithoutCapability`）、0.5.1 は `minecraft:cauldrons` のタグ */
const CAULDRONS: Readonly<Record<CreateVersion, ReadonlySet<string>>> = {
  '6.0': new Set(['cauldron', 'water_cauldron', 'lava_cauldron']),
  '0.5.1': new Set(['cauldron', 'water_cauldron', 'lava_cauldron', 'powder_snow_cauldron']),
}

/** 下の面だけが固いブロック（焚き火・スカルクセンサー・スカルクシュリーカー） */
const BOTTOM_SOLID = new Set(['campfire', 'soul_campfire', 'sculk_sensor', 'calibrated_sculk_sensor', 'sculk_shrieker'])
/** 全部の面が固い、水浸しにできるブロック（マングローブの根・バリア。銅の格子は名前で見る） */
const FULL_SOLID = new Set(['mangrove_roots', 'barrier'])
const COPPER_GRATE = /^(waxed_)?(exposed_|weathered_|oxidized_)?copper_grate$/

/** facing のプロパティの向き。なければ null */
function facingOf(state: BlockState): Direction | null {
  const f = state.properties.facing
  return f !== undefined && isDirection(f) ? f : null
}

/**
 * 当たり判定が side の面をすき間なく覆うか（`BlockHelper.hasBlockSolidSide`。葉は固くない）。
 * 表にないブロックは固くないとみなす（このアプリの決めごと。開いた口になりうるのは置き換えられるか水浸しにできるブロックだけ）
 */
export function solidFaces(state: BlockState): readonly Direction[] {
  const path = state.id.path
  const p = state.properties
  if (FULL_SOLID.has(path) || COPPER_GRATE.test(path)) return DIRECTIONS
  if (BOTTOM_SOLID.has(path)) return ['down']
  if (path === 'snow') return Number(p.layers ?? '1') >= 2 ? ['down'] : []
  if (path.endsWith('_slab')) return p.type === 'double' ? DIRECTIONS : p.type === 'top' ? ['up'] : ['down']
  const facing = facingOf(state)
  if (path.endsWith('_stairs')) {
    const faces: Direction[] = [p.half === 'top' ? 'up' : 'down']
    if (!facing) return faces
    const shape = p.shape ?? 'straight'
    if (shape === 'straight' || shape.startsWith('inner_')) faces.push(facing)
    if (shape === 'inner_left') faces.push(oppositeDirection(clockwise(facing)))
    if (shape === 'inner_right') faces.push(clockwise(facing))
    return faces
  }
  if (path.endsWith('_trapdoor')) {
    if (p.open === 'true') return facing ? [oppositeDirection(facing)] : []
    return [p.half === 'top' ? 'up' : 'down']
  }
  if (path.endsWith('ladder')) return facing ? [oppositeDirection(facing)] : []
  return []
}

/**
 * 管の口の先のブロック state が開いた口か（`isOpenEnd` の、管・ポンプ・液体を出し入れするブロックを除いた残り。TP-PUMP-OPEN-END）。
 * side は、そのブロックの、管に向いた面
 */
export function isOpenEndBlock(state: BlockState, side: Direction, version: CreateVersion, tags: CreateTags): boolean {
  const id = state.id.toString()
  const vanilla = state.id.namespace === 'minecraft'
  // 蜂の巣（honey_level）と大釜
  if (state.properties.honey_level !== undefined || (vanilla && CAULDRONS[version].has(state.id.path))) return true
  // 面が固ければ開いた口でない。扇風機を通すブロックは固さを見ない
  if (solidFaces(state).includes(side) && !tags.block('create:fan_transparent', id)) return false
  return (vanilla && REPLACEABLE.has(state.id.path)) || state.properties.waterlogged !== undefined
}
