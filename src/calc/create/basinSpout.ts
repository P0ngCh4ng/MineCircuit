// ベイスンの出口の向き（docs/create-throughput.md の TP-BASIN-SPOUT）。
// ゲームは、保存した facing をそのまま使わず、周りのブロックから決め直す（BasinBlockEntity.updateSpoutput）。

import type { BlockState } from '../../domain/blockState'
import type { Blueprint } from '../../domain/blueprint'
import { directionVector, type Direction } from '../../domain/direction'
import { addVec3, type Vec3 } from '../../domain/vec3'
import { nbtString } from '../nbtValues'
import { letsMachineThrough } from './collision'
import { directBeltInput } from './itemReceivers'

/** ゲームが出口を探す順（Iterate.horizontalDirections）。後の向きが勝つ */
const SPOUT_ORDER: readonly Direction[] = ['south', 'west', 'north', 'east']
const FUNNELS = new Set(['create:andesite_funnel', 'create:brass_funnel', 'create:andesite_belt_funnel', 'create:brass_belt_funnel'])

/**
 * ベイスン pos が物を出す水平の向き。出せる向きがなければ null。
 * 手で選んだ向き（PreferredSpoutput）が出せるならそれ、なければ、手で閉じた向き（DisabledSpoutput）を除いて順の最後の向き
 */
export function basinSpout(bp: Blueprint, pos: Vec3, state: BlockState, rpmAt: (p: Vec3) => number | null): Direction | null {
  const open = SPOUT_ORDER.filter((d) => canOutputTo(bp, pos, d, state, rpmAt))
  const be = bp.blockEntityAt(pos)
  const preferred = nbtString(be, 'PreferredSpoutput')?.toLowerCase()
  const chosen = open.find((d) => d === preferred)
  if (chosen) return chosen
  const list = be?.value.get('DisabledSpoutput')
  const disabled = (d: Direction) => list?.type === 'list' && list.value.some((t) => t.type === 'string' && t.value.toLowerCase() === d)
  return open.filter((d) => !disabled(d)).at(-1) ?? null
}

/** dir の隣のマスが空いていて、その下のブロックが dir の向きから物を受け取るか（BasinBlock.canOutputTo） */
function canOutputTo(bp: Blueprint, pos: Vec3, dir: Direction, state: BlockState, rpmAt: (p: Vec3) => number | null): boolean {
  const side = addVec3(pos, directionVector(dir))
  const neighbor = bp.get(side)
  if (neighbor && FUNNELS.has(neighbor.id.toString())) {
    if (neighbor.properties.facing === dir) return false
  } else if (state.properties.facing !== dir && !letsMachineThrough(neighbor)) {
    // 保存した向きなら、当たり判定の分からないブロック（ほかの Mod のブロック）でも空いているとみなす
    return false
  }
  const below = addVec3(side, [0, -1, 0])
  const input = directBeltInput(bp, below, dir, rpmAt)
  // 止まっているベルトにも口を向ける（物はベルトの上で止まる）
  if (bp.get(below)?.id.toString() === 'create:belt' && (rpmAt(below) ?? 0) === 0) return true
  return input === 'accept'
}
