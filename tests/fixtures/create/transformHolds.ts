// 回転・反転の比べ（tests/verification/transformExport.test.ts）で、確かめる状態がゲームに残るように添える、まわりのブロック。
// 置いただけでは、ゲームがまわりを見て別の状態に直すブロックで使う。向きの決まりだけを見るので、機械は動かさない。
import { PILLAR_SIDES } from '../../../src/calc/create/createTransform'
import { axisDirections, clockwise } from '../../../src/calc/create/kineticBlocks'
import { BlockState } from '../../../src/domain/blockState'
import { DIRECTIONS, directionAxis, directionVector, HORIZONTAL_DIRECTIONS, isDirection, oppositeDirection, type Direction } from '../../../src/domain/direction'
import { nbt, type RawNbt } from '../../../src/domain/nbt'
import { ResourceLocation } from '../../../src/domain/resourceLocation'
import { addVec3, type Vec3 } from '../../../src/domain/vec3'
import { heldBy } from './inertStateRigs'
import { W } from './rigHelpers'
import { statePartners } from './stateRigs'

/** 確かめるブロックからの相対の位置に置くもの */
export interface Held {
  readonly offset: Vec3
  readonly state: BlockState
  readonly nbt?: RawNbt
}

const block = (id: string, props: Readonly<Record<string, string>> = {}): BlockState => new BlockState(ResourceLocation.parse(id), props)
const same = (s: BlockState, props: Readonly<Record<string, string>>): BlockState => new BlockState(s.id, { ...s.properties, ...props })
const at = (state: BlockState, ...path: Direction[]): Held => ({ offset: path.reduce<Vec3>((p, d) => addVec3(p, directionVector(d)), [0, 0, 0]), state })
const yes = (s: BlockState, p: string): boolean => s.properties[p] === 'true'

const CASING = block('create:andesite_casing')
const SIGNAL = block('minecraft:redstone_block')
const DEPOT = block('create:depot')
/** 水平なベルト。トンネルは、ケースの付いたベルトの上でだけ残る */
const belt = (facing: Direction): BlockState => block('create:belt', { casing: 'true', facing, part: 'middle', slope: 'horizontal', ...W })

/** ベルトのファンネル。横を向くとき（pushing・pulling）はベルトの向きに垂直、ベルトに沿うとき（extended・retracted）は平行 */
function beltFunnelHolds(s: BlockState, facing: Direction): Held[][] {
  const across = s.properties.shape === 'pushing' || s.properties.shape === 'pulling'
  const power = yes(s, 'powered') ? [at(SIGNAL, 'up')] : []
  const onBelt = [at(belt(across ? clockwise(facing) : facing), 'down'), ...power]
  return across ? [onBelt, [at(DEPOT, 'down'), ...power]] : [onBelt]
}

/** ベルトのトンネル。形は、下のベルトの横にあるベルトと、前後のトンネルで決まる（BeltTunnelBlock.getTunnelState） */
function tunnelHolds(s: BlockState): Held[][] {
  const [ahead, behind] = axisDirections(s.properties.axis as 'x' | 'z')
  const { shape } = s.properties
  const right = clockwise(ahead)
  const sides = shape === 'cross' ? [right, oppositeDirection(right)] : shape === 't_left' ? [right] : shape === 't_right' ? [oppositeDirection(right)] : []
  // 前後のどちらにもトンネルがあるときだけ、窓が付く。閉じた窓も同じ
  const along = shape === 'window' || shape === 'closed' ? [ahead, behind] : []
  return [[at(belt(ahead), 'down'), ...sides.map((d) => at(belt(d), 'down', d)), ...along.flatMap((d) => [at(belt(ahead), 'down', d), at(same(s, { shape: 'straight' }), d)])]]
}

/** シュート。斜めのシュートは、向きの反対側の1段下のシュートへ流れる。交わる形は、上から流れ込む斜めのシュートで決まる（ChuteBlock.updateChuteState） */
function chuteHolds(s: BlockState, facing: Direction): Held[][] {
  const chute = (to: Direction): BlockState => same(s, { facing: to, shape: 'normal', ...W })
  const lower = facing === 'down' ? [] : [at(chute('down'), 'down', oppositeDirection(facing))]
  if ((facing === 'down') !== (s.properties.shape === 'intersection')) return lower.length > 0 ? [lower] : []
  const from: Direction = facing === 'down' ? 'north' : facing
  return [[...lower, at(chute(from), 'up', from)]]
}

/** 液体の管は、つながる面に、口の合う管があると残る */
const pipeHolds = (s: BlockState): Held[][] => [
  DIRECTIONS.filter((d) => yes(s, d)).map((d) => at(block('create:glass_fluid_pipe', { axis: directionAxis(d), alt: 'false', ...W }), d)),
]

/** 桁。上下は、上と下の桁で残る。横は、同じ向きの桁とつながる */
function girderHolds(s: BlockState): Held[][] {
  const girder = (props: Readonly<Record<string, string>>): BlockState => block('create:metal_girder', { axis: 'y', bottom: 'true', top: 'true', x: 'false', z: 'false', ...W, ...props })
  const ends = (['up', 'down'] as const).filter((d) => yes(s, d === 'up' ? 'top' : 'bottom')).map((d) => at(girder({}), d))
  const arms = (['x', 'z'] as const).filter((a) => yes(s, a)).flatMap((a) => axisDirections(a).map((d) => at(girder({ axis: a, [a]: 'true', bottom: 'false', top: 'false' }), d)))
  return [[...ends, ...arms]]
}

/**
 * コントローラーレールの power は、まわりの信号の強さ。横に置いたアナログレバーで決める。
 * レールの下に石を置き、坂なら、上る先にも石とレールを置く
 */
function poweredRailHolds(s: BlockState): Held[][] {
  const { shape, power } = s.properties
  if (!power || power === '0') return []
  const up = /^ascending_(\w+)$/.exec(shape!)?.[1] as Direction | undefined
  const alongX = shape === 'east_west' || up === 'east' || up === 'west'
  const side: Direction = alongX ? 'north' : 'east'
  const lever: Held = { ...at(block('create:analog_lever', { face: 'floor', facing: 'north' }), side), nbt: nbt.compound({ State: nbt.int(Number(power)) }) }
  const upper = up ? [at(CASING, up), at(same(s, { shape: alongX ? 'east_west' : 'north_south' }), up, 'up')] : []
  return [[at(CASING, 'down'), at(CASING, 'down', side), lever, ...upper]]
}

/** 柱のつながりは、その向きの隣に、軸の同じ柱があると残る。名前の指す向きは、計算と同じ表で読む */
function pillarHolds(s: BlockState): Held[][] {
  const sides = PILLAR_SIDES[s.properties.axis!]!
  const alone = same(s, { north: 'false', south: 'false', east: 'false', west: 'false' })
  const nameOf = (d: Direction): string => Object.keys(sides).find((n) => sides[n] === d)!
  return [Object.keys(sides).filter((n) => yes(s, n)).map((n) => at(same(alone, { [nameOf(oppositeDirection(sides[n]!))]: 'true' }), sides[n]!))]
}

/** 相手のブロックと、信号を添える。信号は、相手のいない面に置く */
function poweredHolds(s: BlockState): Held[][] {
  if (!yes(s, 'powered')) return []
  const mates = statePartners(s)
  const free = DIRECTIONS.filter((d) => !mates.has(d))
  return [free.slice(0, 1), free].map((faces) => [...[...mates].map(([d, m]) => at(m, d)), ...faces.map((d) => at(SIGNAL, d))])
}

function ownHolds(s: BlockState): Held[][] {
  const { path } = s.id
  const f = s.properties.facing
  const facing = f && isDirection(f) ? f : null
  if (/_belt_funnel$/.test(path) && facing) return beltFunnelHolds(s, facing)
  if (/_tunnel$/.test(path)) return tunnelHolds(s)
  if (path === 'chute' && facing) return chuteHolds(s, facing)
  if (path === 'fluid_pipe') return pipeHolds(s)
  if (path === 'controller_rail') return poweredRailHolds(s)
  if (/_pillar$/.test(path) && s.properties.north !== undefined) return pillarHolds(s)
  if (/^metal_girder/.test(path)) return girderHolds(s)
  if (path === 'adjustable_chain_gearshift' || path === 'gantry_shaft') return poweredHolds(s)
  // もう1つの大きな水車は、軸の負の側に付く
  if (path === 'large_water_wheel' && yes(s, 'extension')) return [[at(same(s, { extension: 'false' }), axisDirections(s.properties.axis as 'x' | 'y' | 'z')[1])]]
  if (path === 'cart_assembler' && yes(s, 'powered')) return [[at(CASING, 'down'), ...HORIZONTAL_DIRECTIONS.map((d) => at(SIGNAL, d))]]
  return []
}

/** 状態が残るように添えるブロックの、組み合わせの候補。どれかで残れば比べられる。添えるものがなければ空 */
export function transformHolds(s: BlockState, dataVersion: number): readonly (readonly Held[])[] {
  const own = s.id.namespace === 'create' ? ownHolds(s) : []
  return [heldBy(s, dataVersion), ...own].filter((h) => h.length > 0)
}
