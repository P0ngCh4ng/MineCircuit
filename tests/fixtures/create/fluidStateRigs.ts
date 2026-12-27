// 液体を通すブロックの状態ごとの試験台（docs/create-verification.md「状態ごとにゲームと比べる」）。
// クリエイティブの液体タンクの水を、ポンプと、確かめるブロックを通してスパウトへ送り、バケツに水が入るかを比べる。
import { pipeFaces } from '../../../src/calc/create/pipePressure'
import { BlockState } from '../../../src/domain/blockState'
import { DIRECTIONS, directionAxis, directionVector, oppositeDirection, type Direction } from '../../../src/domain/direction'
import { nbt, type RawNbt } from '../../../src/domain/nbt'
import { ResourceLocation } from '../../../src/domain/resourceLocation'
import type { Vec3 } from '../../../src/domain/vec3'
import { depot, extractor, hopper, items, RPM, type Cell, type Layout } from './itemLayouts'
import { W } from './rigHelpers'

/** この試験台で状態を確かめるブロック */
export const FLUID_BLOCKS: ReadonlySet<string> = new Set([
  'create:fluid_pipe',
  'create:encased_fluid_pipe',
  'create:glass_fluid_pipe',
  'create:smart_fluid_pipe',
  'create:mechanical_pump',
  'create:fluid_valve',
])

const block = (id: string, props: Record<string, string> = {}): BlockState => new BlockState(ResourceLocation.parse(id), props)
const go = (p: Vec3, d: Direction, n = 1): Vec3 => {
  const v = directionVector(d)
  return [p[0] + v[0] * n, p[1] + v[1] * n, p[2] + v[2] * n]
}
const pipe = (...open: Direction[]): BlockState =>
  block('create:fluid_pipe', { ...Object.fromEntries(DIRECTIONS.map((d) => [d, String(open.includes(d))])), waterlogged: 'false' })

const CENTER: Vec3 = [4, 3, 4]

export interface FluidLayout {
  readonly name: string
  readonly layout: Layout
}

/**
 * entry の面から水を入れ、exit の面の先のスパウトへ送る置き方。ほかの口には空の液体タンクを置く。
 * filter は、できた水入りバケツだけを取り出すフィルターの生データ
 */
function throughRig(s: BlockState, c: Vec3, entry: Direction, exit: Direction, faces: readonly Direction[], filter: RawNbt): Layout {
  const isPump = s.id.path === 'mechanical_pump'
  const pump = go(c, entry)
  const cells: Cell[] = [{ pos: c, state: s }]
  const sources: { pos: Vec3; rpm: number }[] = []
  if (isPump) cells.push({ pos: pump, state: block('create:creative_fluid_tank', { bottom: 'true', shape: 'window', top: 'true' }), nbt: WATER_TANK })
  else {
    cells.push({ pos: pump, state: block('create:mechanical_pump', { facing: oppositeDirection(entry), ...W }) })
    cells.push({ pos: go(c, entry, 2), state: block('create:creative_fluid_tank', { bottom: 'true', shape: 'window', top: 'true' }), nbt: WATER_TANK })
  }
  sources.push({ pos: isPump ? c : pump, rpm: RPM })
  // 閉じた面へ送る試験台では、先の管が確かめるブロックにつながらない。水が届かないことを比べる
  for (const d of faces) if (d !== entry && d !== exit) cells.push({ pos: go(c, d), state: block('create:fluid_tank', { bottom: 'true', shape: 'window', top: 'true' }) })
  // スパウトは下の面から受け取らない。先の管を横へ曲げてからつなぐ
  const sides = (['east', 'west', 'south', 'north'] as const).filter((d) => directionAxis(d) !== directionAxis(exit) && d !== entry)
  const side = sides.find((d) => directionAxis(d) !== directionAxis(entry)) ?? sides[0]!
  // 上へ送るとき、横の口の液体タンクがデポの真上に来る。先の管を2つ伸ばして、タンクより上で受け取る
  const rise = exit === 'up' && faces.includes(side) ? 3 : 1
  const bend = go(c, exit, rise)
  for (let i = 1; i < rise; i++) cells.push({ pos: go(c, exit, i), state: pipe(oppositeDirection(exit), exit) })
  const spout = go(bend, side)
  const base = go(spout, 'down', 2)
  const out = go(base, side)
  cells.push({ pos: bend, state: pipe(oppositeDirection(exit), side) }, { pos: spout, state: block('create:spout') }, depot(base))
  cells.push({ ...extractor(out, side), state: block('create:brass_funnel', { extracting: 'true', facing: side, powered: 'false', ...W }), nbt: filter }, hopper(go(out, 'down')))
  return { cells, items: items('minecraft:bucket', base).items, sources: [...sources, ...valveSource(s, c)] }
}

const WATER_TANK: RawNbt = nbt.compound({})

/** バルブは、軸が正に回れば開き、負なら閉じる。確かめる状態になる向きに回す */
function valveSource(s: BlockState, c: Vec3): { pos: Vec3; rpm: number }[] {
  return s.id.path === 'fluid_valve' ? [{ pos: c, rpm: s.properties.enabled === 'true' ? RPM : -RPM }] : []
}

/** 液体を通すブロックの置き方。作れなければ理由 */
export function fluidLayouts(s: BlockState, water: RawNbt, filter: RawNbt): FluidLayout[] | string {
  const id = s.id.toString()
  if (id === 'create:mechanical_pump') {
    const facing = s.properties.facing as Direction
    return [{ name: 'ポンプで送る', layout: withWater(throughRig(s, CENTER, oppositeDirection(facing), facing, [], filter), water) }]
  }
  const faces = pipeFaces(s) ?? []
  const [entry] = faces
  if (id === 'create:fluid_pipe' && faces.length < 2) return 'ゲームは、つながりが2つより少ない管を、まっすぐな形に直す'
  // つながりが1つか0の囲った管は、閉じた面の先に水が届かないことを比べる
  if (!entry || faces.length < 2) {
    const from = entry ?? 'west'
    return [{ name: `${from} から入れて、閉じた ${oppositeDirection(from)} へ`, layout: withWater(throughRig(s, CENTER, from, oppositeDirection(from), faces, filter), water) }]
  }
  const exits = faces.slice(1)
  return exits.map((exit) => ({ name: `${entry} から ${exit} へ`, layout: withWater(throughRig(s, CENTER, entry, exit, faces, filter), water) }))
}

function withWater(l: Layout, water: RawNbt): Layout {
  return { ...l, cells: l.cells.map((c) => (c.nbt === WATER_TANK ? { ...c, nbt: water } : c)) }
}
