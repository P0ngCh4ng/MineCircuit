// 物を受け取れるブロックの表（docs/create-throughput.md「受け取るブロック（#280）」）。
// ベルトの端・イジェクター・トンネル・アイテムドレインが渡せる先（DirectBeltInput）、落ちた物を拾うブロック、
// 入れ物のブロックを、ブロックの ID と状態から決める。

import type { BlockState } from '../../domain/blockState'
import type { Blueprint } from '../../domain/blueprint'
import { isDirection, oppositeDirection, type Direction } from '../../domain/direction'
import { addVec3, type Vec3 } from '../../domain/vec3'
import { addonView } from './addonView'
import { axisDirections, directionAxis } from './kineticBlocks'

/** ベルトから直接入れられるか。null はそのブロックに DirectBeltInput がない（TP-RECEIVE-BELT） */
export type BeltInput = 'accept' | 'refuse' | null

/** DirectBeltInput を持ち、どの面からでも受け取るブロック */
const ALWAYS_BELT_INPUT = new Set([
  'create:depot',
  'create:weighted_ejector',
  'create:millstone',
  'create:basin',
  'create:mechanical_saw',
  'create:item_drain',
])
const CHUTES = new Set(['create:chute', 'create:smart_chute'])
const FUNNELS = new Set(['create:andesite_funnel', 'create:brass_funnel'])
const BELT_FUNNELS = new Set(['create:andesite_belt_funnel', 'create:brass_belt_funnel'])

/**
 * pos のブロックに、move の向きに進んできた物をベルトから直接入れられるか（TP-RECEIVE-BELT）。
 * rpmAt はベルトの回転数（止まっている・回るブロックでないなら 0 か null）
 */
export function directBeltInput(bp: Blueprint, pos: Vec3, move: Direction, rpmAt: (p: Vec3) => number | null): BeltInput {
  const state = bp.get(pos)
  if (!state) return null
  const id = state.id.toString()
  if (ALWAYS_BELT_INPUT.has(id) || addonView(bp)?.itemMachineAt(pos)?.place === 'self') return 'accept'
  if (id === 'create:belt') return beltAccepts(state, pos, move, rpmAt) ? 'accept' : 'refuse'
  if (CHUTES.has(id)) return chuteOpen(bp, pos, state) ? 'accept' : 'refuse'
  if (id === 'create:crushing_wheel_controller') {
    const facing = state.properties.facing
    return facing === undefined || facing === 'down' || facing === move ? 'accept' : 'refuse'
  }
  if (FUNNELS.has(id)) return state.properties.extracting !== 'true' && state.properties.facing === 'up' ? 'accept' : 'refuse'
  if (BELT_FUNNELS.has(id)) return 'refuse'
  return null
}

/** ベルトの端の先 pos のブロックが、move の向きに進んできた物を受け取るか（矢印を出すか。TP-RECEIVE-BELT） */
export function beltEndTakes(bp: Blueprint, pos: Vec3, move: Direction, rpmAt: (p: Vec3) => number | null): boolean {
  const state = bp.get(pos)
  if (!state) return false
  return directBeltInput(bp, pos, move, rpmAt) === 'accept' || state.id.toString() === 'minecraft:hopper'
}

/** ベルトが move の向きに進んできた物を受け取るか。止まっている・縦横のベルト・正面からぶつかる向きは受け取らない */
function beltAccepts(state: BlockState, pos: Vec3, move: Direction, rpmAt: (p: Vec3) => number | null): boolean {
  const slope = state.properties.slope
  if (slope === 'sideways' || slope === 'vertical') return false
  const facing = state.properties.facing
  const rpm = rpmAt(pos) ?? 0
  /* v8 ignore next -- ゲームはベルトを水平の向きでしか残さない */
  if (!facing || !isDirection(facing) || directionAxis(facing) === 'y') return false
  if (rpm === 0) return false
  const axis = directionAxis(facing)
  const [positive, negative] = axisDirections(axis)
  const beltMove = rpm < 0 !== (axis === 'x') ? negative : positive
  return beltMove !== oppositeDirection(move)
}

/** シュートの口が開いているか。斜めのシュート（交わる形でないもの）と、真上に下向きのシュートがあるものは閉じている */
function chuteOpen(bp: Blueprint, pos: Vec3, state: BlockState): boolean {
  if (state.id.toString() === 'create:chute') {
    const facing = state.properties.facing
    if (facing !== undefined && facing !== 'down' && state.properties.shape !== 'intersection') return false
  }
  const above = bp.get(addVec3(pos, [0, 1, 0]))
  if (!above || !CHUTES.has(above.id.toString())) return true
  // スマートシュートは常に下向き
  return above.id.toString() === 'create:chute' && above.properties.facing !== undefined && above.properties.facing !== 'down'
}

/** 上から落ちてきた物（アイテムの実体）を拾うブロック（TP-RECEIVE-DROP） */
const DROP_RECEIVERS = new Set([
  'create:belt',
  'create:depot',
  'create:weighted_ejector',
  'create:chute',
  'create:smart_chute',
  'create:millstone',
  'create:crushing_wheel_controller',
  'create:mechanical_saw',
  'create:basin',
  'create:item_drain',
  'create:andesite_funnel',
  'create:brass_funnel',
  'minecraft:hopper',
])

/** state のブロックが、上から落ちてきた物を拾うか（TP-RECEIVE-DROP）。縦・横向きのベルトは拾わない（BeltBlock.entityInside） */
export function picksUpDropped(state: BlockState): boolean {
  const id = state.id.toString()
  if (id === 'create:belt') {
    const slope = state.properties.slope
    return slope !== 'vertical' && slope !== 'sideways'
  }
  return DROP_RECEIVERS.has(id)
}

/** ブロックエンティティがなくても入れ物とみなす、Minecraft と Create のブロック（TP-BLOCK-INVENTORY） */
const KNOWN_INVENTORIES = new Set([
  'minecraft:chest',
  'minecraft:trapped_chest',
  'minecraft:barrel',
  'minecraft:dispenser',
  'minecraft:dropper',
  'minecraft:furnace',
  'minecraft:blast_furnace',
  'minecraft:smoker',
  'minecraft:brewing_stand',
  'minecraft:crafter',
  'create:item_vault',
  'create:stock_ticker',
])

/** 入れ物か（TP-BLOCK-INVENTORY）。表にあるブロックと、ブロックエンティティのあるブロック */
export function isInventory(state: BlockState, hasBlockEntity: boolean): boolean {
  const id = state.id.toString()
  return hasBlockEntity || KNOWN_INVENTORIES.has(id) || /^(minecraft:(\w+_)?shulker_box|create:\w+_toolbox)$/.test(id)
}

/** 物の入れ物を持たないブロック（ブロックエンティティがあっても）。充填は機械アームなどが別の口で入れる */
const NO_STORAGE = new Set(['minecraft:respawn_anchor'])

/**
 * Create のブロックのうち、入れ物の口を持つもの（0.5.1 の `getItemStorage`、6.0 の `registerCapabilities`）。色の付くもの（ツールボックス・ポストボックス）は名前で見る。
 * ほかの Create のブロック（ケース・ブレイズバーナーなど）は、後ろから物を入れられない
 */
const CREATE_STORAGE = new Set([
  'andesite_tunnel',
  'basin',
  'belt',
  'brass_tunnel',
  'chute',
  'creative_crate',
  'crushing_wheel_controller',
  'deployer',
  'depot',
  'item_drain',
  'item_vault',
  'mechanical_crafter',
  'mechanical_saw',
  'millstone',
  'package_frogport',
  'packager',
  'portable_storage_interface',
  'repackager',
  'schematicannon',
  'smart_chute',
  'stock_ticker',
  'track_station',
  'weighted_ejector',
])
const COLORED_STORAGE = /_(toolbox|postbox)$/

/**
 * ファンネル・ベルトのファンネルが後ろのブロックに物を入れられるか（入れ物の口を持つか。TP-BLOCK-INVENTORY）。
 * Create は表（CREATE_STORAGE）にあるもの、ほかはホッパー・コンポスター（TP-BLOCK-COMPOSTER）と、入れ物
 */
export function hasItemStorage(state: BlockState, hasBlockEntity: boolean): boolean {
  const id = state.id.toString()
  if (NO_STORAGE.has(id)) return false
  if (state.id.namespace === 'create') return CREATE_STORAGE.has(state.id.path) || COLORED_STORAGE.test(state.id.path)
  if (id === 'minecraft:hopper' || id === 'minecraft:composter') return true
  return isInventory(state, hasBlockEntity)
}