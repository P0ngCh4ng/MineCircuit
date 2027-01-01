// 機械アームの点が使えるか（TP-ARM-POINT、#285）。docs/create-throughput.md「ブロックごとの規則」。
// ゲームは点を読むとき、生データの Type の種類が、その位置のブロックで点を作れるかを調べ（canCreatePoint）、
// 作れなければ点を捨てる（ArmInteractionPoint.deserialize、AllArmInteractionPointTypes）。

import type { BlockState } from '../../domain/blockState'
import type { Blueprint } from '../../domain/blueprint'
import { addVec3, type Vec3 } from '../../domain/vec3'
import { createRulesOf, type CreateRules } from './createVersion'

const TUNNELS = new Set(['create:andesite_tunnel', 'create:brass_tunnel'])
const FUNNELS = new Set(['create:andesite_funnel', 'create:brass_funnel', 'create:andesite_belt_funnel', 'create:brass_belt_funnel'])

/** 点の種類の名前空間（Create が登録する） */
const TYPE_PREFIX = 'create:'

type PointCheck = (state: BlockState, bp: Blueprint, pos: Vec3, rules: CreateRules) => boolean

const is =
  (...ids: string[]): PointCheck =>
  (state) =>
    ids.includes(state.id.toString())

/**
 * 上にトンネルがないベルト（BeltType）。0.5.1-h からと 6.0 は縦・横向きのベルトを点にしない（BeltBlock.canTransportObjects）。
 * 0.5.1-g までは向きを見ないので、縦・横向きのベルトも点になる（Fabric 0.5.1-f で確かめた）
 */
const beltPoint: PointCheck = (state, bp, pos, rules) => {
  if (state.id.toString() !== 'create:belt') return false
  const slope = state.properties.slope
  if (rules.flatArmBelts && (slope === 'vertical' || slope === 'sideways')) return false
  const above = bp.get(addVec3(pos, [0, 1, 0]))
  return !above || !TUNNELS.has(above.id.toString())
}

/** 取り出す形でないファンネル（FunnelType） */
const funnelPoint: PointCheck = (state) =>
  FUNNELS.has(state.id.toString()) && state.properties.extracting !== 'true' && state.properties.shape !== 'pushing'

/** 点の種類（Type から `create:` を外した名前）ごとの、点を作れるブロック。ソーの「回っている」は見ない */
const POINT_TYPES: ReadonlyMap<string, PointCheck> = new Map<string, PointCheck>([
  ['basin', is('create:basin')],
  ['belt', beltPoint],
  ['blaze_burner', is('create:blaze_burner')],
  ['chute', is('create:chute', 'create:smart_chute')],
  ['crafter', is('create:mechanical_crafter')],
  ['crushing_wheels', is('create:crushing_wheel_controller')],
  ['deployer', is('create:deployer')],
  ['depot', is('create:depot', 'create:weighted_ejector', 'create:track_station')],
  ['funnel', funnelPoint],
  ['millstone', is('create:millstone')],
  ['packager', is('create:packager', 'create:repackager')],
  ['saw', (state) => state.id.toString() === 'create:mechanical_saw' && state.properties.facing === 'up'],
  ['campfire', is('minecraft:campfire', 'minecraft:soul_campfire')],
  ['composter', is('minecraft:composter')],
  ['jukebox', is('minecraft:jukebox')],
  ['respawn_anchor', is('minecraft:respawn_anchor')],
])

/**
 * 機械アームの点（種類 type、位置 pos）が使えないときの理由。使えるなら null。
 * type が null は、生データに Type がない点
 */
export function armPointProblem(bp: Blueprint, type: string | null, pos: Vec3, rules: CreateRules = createRulesOf(bp)): string | null {
  if (type === null) return '機械アームの点に種類（Type）がないので、ゲームはこの点を使わない。この点を使わないとした'
  const check = type.startsWith(TYPE_PREFIX) ? POINT_TYPES.get(type.slice(TYPE_PREFIX.length)) : undefined
  if (!check) return `機械アームの点の種類 ${type} を知らないので、この点を使わないとした`
  if (bp.locate(pos) === null) return '機械アームの点が設計図の外にあるので、この点を使わないとした'
  const state = bp.get(pos)
  if (!state || !check(state, bp, pos, rules)) {
    return `機械アームの点の種類 ${type} に、この位置のブロックが合わないので、ゲームはこの点を使わない。この点を使わないとした`
  }
  return null
}
