// 溶岩が固まる所の試験台（docs/cobblegen.md「ゲームと比べる」）。期待値は、アプリの計算から作る。
import { outcomes, type HardenRules, type Outcome } from '../../../src/calc/cobblegen/cgConfig'
import { findHardenSpots } from '../../../src/calc/cobblegen/cgSpots'
import type { Vec3 } from '../../../src/domain/vec3'
import { blueprintFixture, type BlueprintFixture } from '../blueprintFixture'

export interface CgRig {
  readonly id: string
  readonly rules: readonly string[]
  readonly build: BlueprintFixture
  readonly dimension: string
  /** 設計図の一番下を置く、ワールドの高さ */
  readonly y: number
  /** 割合を測るために、壊して待つことをくり返す試験台の数。なければ 1 個だけ置いて、壊さない */
  readonly copies?: number
}

export const LAVA = 'minecraft:lava[level=0]'
export const WATER = 'minecraft:water[level=0]'
const WALL = 'minecraft:glass'
const OVERWORLD = 'minecraft:overworld'
/** 高さで答えが変わらない所 */
const HIGH = 100

/** 大きさ size の箱を壁で埋め、cells の所だけ替える。null は空気 */
function box(size: Vec3, cells: readonly (readonly [Vec3, string | null])[]): BlueprintFixture {
  const inside = new Map(cells.map(([p, s]) => [p.join(), s]))
  let fx = blueprintFixture({ size })
  for (let y = 0; y < size[1]; y++) for (let z = 0; z < size[2]; z++) for (let x = 0; x < size[0]; x++) {
    const s = inside.has([x, y, z].join()) ? inside.get([x, y, z].join())! : WALL
    if (s) fx = fx.place([x, y, z], s)
  }
  return fx
}

export const SPOT: Vec3 = [3, 2, 1]
/** 水が穴に落ち、その手前で溶岩が固まる形。below は固まる所の下、now は固まる所に今あるブロック */
export const waterGenerator = (below = WALL, now: string | null = null): BlueprintFixture =>
  box([6, 4, 3], [[[1, 2, 1], WATER], [[2, 2, 1], null], [[2, 1, 1], null], [SPOT, now], [[3, 1, 1], below], [[4, 2, 1], LAVA]])
/** 溶岩が beside の横（top なら下）で固まる形 */
export const blockGenerator = (beside: string, below: string, now: string | null = null, top = false): BlueprintFixture =>
  box([6, 4, 3], [[top ? [3, 3, 1] : [2, 2, 1], beside], [SPOT, now], [[3, 1, 1], below], [[4, 2, 1], LAVA]])
/** 溶岩が上から水に入る形 */
export const topGenerator = (below = WALL): BlueprintFixture => box([3, 5, 3], [[[1, 4, 1], LAVA], [[1, 3, 1], null], [[1, 2, 1], WATER], [[1, 1, 1], below]])

const BLUE_ICE = 'minecraft:blue_ice'
const SOUL_SOIL = 'minecraft:soul_soil'
const BEDROCK = 'minecraft:bedrock'

/** 乱数。いつも同じ並びになる */
function random(seed: number): () => number {
  let s = seed
  return () => (s = (s * 48271) % 2147483647) / 2147483647
}

/** でたらめに並べた形 */
function scattered(seed: number): BlueprintFixture {
  const next = random(seed * 7919 + 1)
  const cells: [Vec3, string | null][] = []
  for (let y = 1; y <= 4; y++) for (let z = 1; z <= 5; z++) for (let x = 1; x <= 5; x++) {
    const r = next()
    cells.push([[x, y, z], r < 0.05 ? LAVA : r < 0.1 ? WATER : r < 0.14 ? BLUE_ICE : r < 0.2 ? SOUL_SOIL : r < 0.24 ? BEDROCK : r < 0.55 ? WALL : null])
  }
  return box([7, 6, 7], cells)
}

export function cobbleGenRigs(random = 300): CgRig[] {
  const rig = (id: string, rules: readonly string[], build: BlueprintFixture, more: Partial<CgRig> = {}): CgRig => ({ id, rules, build, dimension: OVERWORLD, y: HIGH, ...more })
  const dims = [OVERWORLD, 'minecraft:the_nether', 'minecraft:the_end']
  return [
    rig('water-side', ['CG-MEET', 'CG-VANILLA'], waterGenerator()),
    rig('water-source', ['CG-SOURCE'], box([4, 3, 3], [[[1, 1, 1], LAVA], [[2, 1, 1], WATER]])),
    rig('water-over-source', ['CG-SOURCE'], box([3, 4, 3], [[[1, 1, 1], LAVA], [[1, 2, 1], WATER]])),
    rig('top', ['CG-MEET', 'CG-VANILLA'], topGenerator()),
    rig('ice-side', ['CG-MEET', 'CG-VANILLA'], blockGenerator(BLUE_ICE, SOUL_SOIL)),
    rig('ice-top', ['CG-MEET', 'CG-VANILLA'], blockGenerator(BLUE_ICE, SOUL_SOIL, null, true)),
    rig('ice-only', ['CG-MEET'], blockGenerator(BLUE_ICE, WALL)),
    rig('packed-ice', ['CG-ADVANCED'], blockGenerator('minecraft:packed_ice', WALL)),
    rig('packed-ice-soul', ['CG-ADVANCED'], blockGenerator('minecraft:packed_ice', SOUL_SOIL)),
    // 高さ。固まる所が 0 と、その上下
    ...[-2, -1, 0, 1, 2].flatMap((h) => [rig(`height-${h}`, ['CG-HEIGHT'], waterGenerator(), { y: h - SPOT[1] }), rig(`height-soul-${h}`, ['CG-HEIGHT'], blockGenerator(BLUE_ICE, SOUL_SOIL), { y: h - SPOT[1] })]),
    // 下のブロックとディメンション
    ...dims.flatMap((dimension, i) => [
      rig(`bedrock-water-${i}`, ['CG-BELOW', 'CG-DIMENSION'], waterGenerator(BEDROCK), { dimension }),
      rig(`bedrock-ice-${i}`, ['CG-BELOW', 'CG-DIMENSION'], blockGenerator(BLUE_ICE, BEDROCK), { dimension }),
      rig(`bedrock-top-${i}`, ['CG-BELOW', 'CG-DIMENSION'], topGenerator(BEDROCK), { dimension }),
      rig(`soul-water-${i}`, ['CG-BELOW', 'CG-DIMENSION'], waterGenerator(SOUL_SOIL), { dimension }),
    ]),
    // 割合。固まる所のブロックを何度も壊す
    rig('chance-water', ['CG-WEIGHT', 'CG-AGAIN'], waterGenerator(BEDROCK, 'minecraft:cobblestone'), { copies: 100 }),
    rig('chance-plain', ['CG-WEIGHT', 'CG-AGAIN'], waterGenerator(WALL, 'minecraft:cobblestone'), { copies: 40 }),
    ...Array.from({ length: random }, (_, i) => rig(`random-${i}`, ['CG-MEET', 'CG-ORDER'], scattered(i + 1))),
    ...Array.from({ length: random / 5 }, (_, i) => rig(`random-nether-${i}`, ['CG-MEET', 'CG-ORDER'], scattered(i + 1001), { dimension: 'minecraft:the_nether' })),
  ]
}

export interface CgCell {
  readonly pos: Vec3
  readonly results: readonly Outcome[]
}
export interface CgExpected {
  /** 置いて落ち着いたあとの、全部のマス */
  readonly cells: readonly CgCell[]
  /** 壊すと、また固まるマス */
  readonly again: readonly CgCell[]
}

export function expectedOf(rig: CgRig, rules: HardenRules): CgExpected {
  const bp = rig.build.toBlueprint()
  const { spots, field } = findHardenSpots(bp, rules, rig.dimension)
  const resultsAt = (s: (typeof spots)[number]): readonly Outcome[] => (outcomes(rules, s.around, rig.y + s.pos[1], rig.dimension)!)
  const first = new Map(spots.filter((s) => s.now === null).map((s) => [s.pos.join(), resultsAt(s)]))
  const cells: CgCell[] = []
  const [sx, sy, sz] = bp.size
  for (let y = 0; y < sy; y++) for (let z = 0; z < sz; z++) for (let x = 0; x < sx; x++) {
    const pos: Vec3 = [x, y, z]
    const hard = first.get(pos.join())
    const id = bp.get(pos)?.id.toString() ?? 'minecraft:air'
    if (hard) cells.push({ pos, results: hard })
    else if (id !== 'minecraft:air' && id !== 'minecraft:water' && id !== 'minecraft:lava') cells.push({ pos, results: [{ id, chance: 1 }] })
    else cells.push({ pos, results: [{ id: field.at(pos) ? `minecraft:${field.at(pos)!.kind}` : 'minecraft:air', chance: 1 }] })
  }
  return { cells, again: spots.filter((s) => s.now !== null).map((s) => ({ pos: s.pos, results: resultsAt(s) })) }
}
