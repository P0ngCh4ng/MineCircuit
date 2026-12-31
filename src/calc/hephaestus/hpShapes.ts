// 溶鉱炉と鋳造炉の形の調べ方（docs/hephaestus.md「溶鉱炉と鋳造炉の形」。HP-SHAPE）。

import { directionVector, oppositeDirection, type Direction } from '../../domain/direction'
import { addVec3, type Vec3 } from '../../domain/vec3'
import type { HpWorld } from './hpBlocks'

export type FurnaceKind = 'smeltery' | 'foundry'

/** 内側の高さと幅の上限 */
const MAX_HEIGHT = 64
const MAX_INNER = 14

export interface Structure {
  /** 内側の幅・高さ・奥行き */
  readonly inner: Vec3
  /** 床と壁を含む、一番小さい角と一番大きい角 */
  readonly min: Vec3
  readonly max: Vec3
  /** 壁の中の燃料タンク。ゲームが燃料を探す順 */
  readonly tanks: readonly Vec3[]
}

export interface ShapeProblem {
  /** 合わない位置。大きすぎるときはない */
  readonly pos: Vec3 | null
  readonly message: string
}

const step = (pos: Vec3, dir: Direction, n = 1): Vec3 => addVec3(pos, directionVector(dir).map((v) => v * n) as unknown as Vec3)

/** pos から dir へ、空気が続く限り進んだ先。limit まで */
function toWall(world: HpWorld, pos: Vec3, dir: Direction, limit: number): Vec3 {
  let at = pos
  for (let i = 0; i < limit && world.isAir(at); i++) at = step(at, dir)
  return at
}

/** 制御器の位置から形を調べる。合わなければ、ゲームが最初に見つける誤り */
export function readStructure(world: HpWorld, kind: FurnaceKind, controller: Vec3, facing: Direction): Structure | ShapeProblem {
  // 鋳造炉だけ、枠（床の縁と、壁の角）も要る
  const framed = kind === 'foundry'
  const center = step(toWall(world, step(controller, oppositeDirection(facing)), 'down', MAX_HEIGHT), 'up')
  // 制御器の奥がふさがっている。鋳造炉は、制御器を床の縁に置ける
  if (controller[1] < center[1] && !(framed && world.isAir(center))) return { pos: step(center, 'down'), message: '制御器の奥が空いていません' }

  const reach = (dir: Direction): Vec3 => toWall(world, center, dir, MAX_INNER + 1)
  const [west, east, north, south] = [reach('west')[0], reach('east')[0], reach('north')[2], reach('south')[2]]
  const inner = [east - west - 1, south - north - 1] as const
  if (Math.max(...inner) > MAX_INNER) return { pos: null, message: `内側の幅が ${MAX_INNER} を超えています。壁が足りないか、大きすぎます` }

  const tanks: Vec3[] = []
  const isPart = (pos: Vec3): boolean => {
    if (pos.join() === controller.join()) return true
    if (!world.is(pos, `${kind}/tanks`)) return world.is(pos, `${kind}/wall`)
    tanks.push(pos)
    return true
  }
  const isFloor = (pos: Vec3): boolean => pos.join() === controller.join() || world.is(pos, `${kind}/floor`)
  const [xs, zs] = [range(west + 1, east), range(north + 1, south)]

  const floorY = center[1] - 1
  if (framed) {
    const edge = [...[west, ...xs, east].flatMap((x): Vec3[] => [[x, floorY, north], [x, floorY, south]]), ...zs.flatMap((z): Vec3[] => [[west, floorY, z], [east, floorY, z]])]
    const bad = edge.find((p) => !isPart(p))
    if (bad) return { pos: bad, message: '床の縁に使えないブロックか、空きがあります' }
  }
  const badFloor = zs.flatMap((z) => xs.map((x): Vec3 => [x, floorY, z])).find((p) => !isFloor(p))
  if (badFloor) return { pos: badFloor, message: '床に使えないブロックか、空きがあります' }

  const layer = (y: number): ShapeProblem | null => {
    const corners: Vec3[] = [[west, y, north], [west, y, south], [east, y, north], [east, y, south]]
    const badCorner = framed ? corners.find((p) => !isPart(p)) : undefined
    if (badCorner) return { pos: badCorner, message: '壁の角に使えないブロックか、空きがあります' }
    const filled = xs.flatMap((x) => zs.map((z): Vec3 => [x, y, z])).find((p) => !world.isAir(p))
    if (filled) return { pos: filled, message: '内側に空気でないブロックがあります' }
    const sides = [...xs.flatMap((x): Vec3[] => [[x, y, north], [x, y, south]]), ...zs.flatMap((z): Vec3[] => [[west, y, z], [east, y, z]])]
    const badWall = sides.find((p) => !isPart(p))
    return badWall ? { pos: badWall, message: '壁に使えないブロックか、空きがあります' } : null
  }
  let height = 0
  let problem: ShapeProblem | null = null
  while (height < MAX_HEIGHT && !(problem = layer(center[1] + height))) height++
  // 制御器のある段まで積めていなければ、組み上がらない
  if (problem && height <= Math.max(0, controller[1] - center[1])) return problem
  const top = center[1] + height - 1
  return {
    inner: [inner[0], height, inner[1]],
    min: [west, floorY, north],
    max: [east, top, south],
    // 途中でやめた段のタンクは使わない
    tanks: tanks.filter((t) => t[1] <= top),
  }
}

/** from から to の手前までの数 */
function range(from: number, to: number): number[] {
  return Array.from({ length: Math.max(0, to - from) }, (_, i) => from + i)
}

/** 形の一部か（HP-SHARED・HP-DRAIN）。溶鉱炉の角と床の縁は、一部ではない */
export function isPartOf(s: Structure, kind: FurnaceKind, pos: Vec3): boolean {
  if (pos.some((v, i) => v < s.min[i]! || v > s.max[i]!)) return false
  const edges = [pos[0] === s.min[0] || pos[0] === s.max[0], pos[2] === s.min[2] || pos[2] === s.max[2], pos[1] === s.min[1]].filter(Boolean).length
  return edges > 0 && (kind === 'foundry' || edges < 2)
}
