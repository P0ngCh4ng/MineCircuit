// 範囲を回す・反転するときの、Copycats+ のブロックの状態（docs/create-addons.md「Copycats+」の AD-CC-TRANSFORM）。
// 回転・反転したゲームの結果から決めた（docs/create-verification.md「回転・反転をゲームと比べる」）。

import { BlockState } from '../../domain/blockState'
import { flipsHandedness, transformDirection, type BlockTransform } from '../../domain/blockTransform'
import { directionAxis, directionVector, isDirection, type Direction } from '../../domain/direction'
import { transformVanillaState } from '../../edit/stateTransform'

type Props = Record<string, string>

/** facing が指す角。north は北西、east は北東、south は南東、west は南西 */
const CORNER_OF: Readonly<Record<string, readonly [Direction, Direction]>> = {
  north: ['north', 'west'],
  east: ['north', 'east'],
  south: ['south', 'east'],
  west: ['south', 'west'],
}

/** facing が角を指すブロック */
const CORNER_BLOCKS: ReadonlySet<string> = new Set([
  'copycat_corner_slice',
  'copycat_vertical_slice',
  'copycat_vertical_slope',
  'copycat_vertical_step',
])

/** 南北と東西の向きの組を、変換した先の「南北・東西」の順の組にする */
function movedCorner(t: BlockTransform, corner: readonly [Direction, Direction]): [Direction, Direction] {
  const [a, b] = corner.map((d) => transformDirection(t, d)) as [Direction, Direction]
  return directionAxis(a) === 'z' ? [a, b] : [b, a]
}

function swap(p: Props, a: string, b: string): void {
  const v = p[a]!
  p[a] = p[b]!
  p[b] = v
}

/** 軸の正の側が、変換した先で負の側になるなら true */
function reverses(t: BlockTransform, positive: Direction): boolean {
  return directionVector(transformDirection(t, positive)).some((v) => v < 0)
}

/** 角ごとの値（`<前><南北><仕切り><東西>`）を、角の行き先へ移す */
function moveCorners(t: BlockTransform, from: Props, to: Props, name: (z: Direction, x: Direction) => string): void {
  for (const z of ['north', 'south'] as const) {
    for (const x of ['west', 'east'] as const) to[name(...movedCorner(t, [z, x]))] = from[name(z, x)]!
  }
}

/** ハーフパネルの offset。横向きのパネルでは、facing と同じ軸の値が上下を表す（south と east が同じ側） */
function movedOffset(t: BlockTransform, facing: Direction, offset: Direction): Direction {
  const axis = directionAxis(facing)
  if (axis !== directionAxis(offset)) return transformDirection(t, offset)
  const positive = offset === 'south' || offset === 'east'
  return directionAxis(transformDirection(t, facing)) === 'x' ? (positive ? 'east' : 'west') : positive ? 'south' : 'north'
}

/** 範囲を回す・反転するとき（AD-CC-TRANSFORM）。先に反転し、次に回す */
export function transformCopycatState(state: BlockState, t: BlockTransform): BlockState {
  const next = transformVanillaState(state, t)
  const from = state.properties
  const to: Props = { ...next.properties }
  const id = state.id.path
  const mirrored = flipsHandedness(t)
  const facing = from.facing
  if (CORNER_BLOCKS.has(id) && facing !== undefined && CORNER_OF[facing]) {
    const [z, x] = movedCorner(t, CORNER_OF[facing])
    to.facing = Object.keys(CORNER_OF).find((k) => CORNER_OF[k]![0] === z && CORNER_OF[k]![1] === x)!
  } else if (id === 'copycat_byte') {
    for (const half of ['top', 'bottom']) moveCorners(t, from, to, (z, x) => `${half}_${z}${x}`)
  } else if (id === 'copycat_byte_panel') {
    // 下向きは top が北、上向きは top が南。left は西。横向きは反転でだけ left と right が入れ替わる
    if (facing === 'up' || facing === 'down') {
      const top = facing === 'down' ? 'north' : 'south'
      moveCorners(t, from, to, (z, x) => `${z === top ? 'top' : 'bottom'}_${x === 'west' ? 'left' : 'right'}`)
    } else if (mirrored) {
      swap(to, 'top_left', 'top_right')
      swap(to, 'bottom_left', 'bottom_right')
    }
  } else if (id === 'copycat_half_layer' || id === 'copycat_slab') {
    if (from.axis !== 'y' && reverses(t, from.axis === 'x' ? 'east' : 'south')) {
      if (id === 'copycat_half_layer') swap(to, 'negative_layers', 'positive_layers')
      else if (from.type !== 'double') to.type = from.type === 'top' ? 'bottom' : 'top'
    }
  } else if (id === 'copycat_vertical_half_layer') {
    if (mirrored) swap(to, 'negative_layers', 'positive_layers')
  } else if (id === 'copycat_vertical_stairs') {
    if (mirrored) {
      to.side = from.side === 'left' ? 'right' : 'left'
      // 角の形の top・bottom は side から見た名前なので、side と一緒に入れ替わる
      const [corner, end] = (from.vertical_stair_shape ?? '').split('_')
      if (end !== undefined) to.vertical_stair_shape = `${corner}_${end === 'top' ? 'bottom' : 'top'}`
    }
  } else if (id === 'copycat_half_panel' && facing !== undefined && isDirection(facing) && from.offset !== undefined && isDirection(from.offset)) {
    to.offset = movedOffset(t, facing, from.offset)
  } else return next
  return new BlockState(next.id, to)
}
