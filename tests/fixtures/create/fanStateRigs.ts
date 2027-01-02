// 扇風機の風で物を加工する試験台（docs/create-verification.md「状態ごとにゲームと比べる」。TP-FAN・TP-FAN-CATALYST・TP-FAN-RECIPE・TP-FAN-ON-BELT）。
// 扇風機・触媒・デポを並べ、できた物だけを通すファンネルでホッパーへ出す。加工されれば、できた物がホッパーに入る。
import type { BlockState } from '../../../src/domain/blockState'
import type { BlockTransform } from '../../../src/domain/blockTransform'
import type { Direction } from '../../../src/domain/direction'
import { nbt, type RawNbt } from '../../../src/domain/nbt'
import type { Vec3 } from '../../../src/domain/vec3'
import { BELT, cells, depot, hopper, items, join, RPM, state, transformLayout, W, type Cell, type Layout } from './itemLayouts'

/** 風の種類ごとの、入れる物とできる物。どれも、できる物が1通りに決まる */
const PRODUCTS = {
  splashing: ['minecraft:white_concrete_powder', 'minecraft:white_concrete'],
  haunting: ['minecraft:lantern', 'minecraft:soul_lantern'],
  smoking: ['minecraft:potato', 'minecraft:baked_potato'],
  blasting: ['minecraft:cobblestone', 'minecraft:stone'],
} as const
type Kind = keyof typeof PRODUCTS

interface Catalyst {
  readonly name: string
  readonly state: BlockState
  readonly nbt?: RawNbt
  /** 確かめる物の種類。加工されないはずの触媒では、間違えやすい種類 */
  readonly kind: Kind
  /** 真下のブロック（火が消えないためのもの） */
  readonly floor?: string
}

const fire = { age: '0', east: 'false', north: 'false', south: 'false', up: 'false', west: 'false' }
const campfire = (id: string, lit: boolean): BlockState => state(id, { facing: 'north', lit: String(lit), signal_fire: 'false', ...W })
const burner = (blaze: string): BlockState => state('create:blaze_burner', { blaze, facing: 'north', ...W })
/** 燃料が減らないバーナー */
const CREATIVE = nbt.compound({ isCreative: nbt.byte(1), fuelLevel: nbt.int(1), burnTimeRemaining: nbt.int(0) })
const SPECIAL = nbt.compound({ isCreative: nbt.byte(1), fuelLevel: nbt.int(2), burnTimeRemaining: nbt.int(0) })
const NO_FUEL = nbt.compound({ fuelLevel: nbt.int(0), burnTimeRemaining: nbt.int(0) })

const WATER: Catalyst = { name: 'water', state: state('minecraft:water', { level: '0' }), kind: 'splashing' }
const LAVA: Catalyst = { name: 'lava', state: state('minecraft:lava', { level: '0' }), kind: 'blasting' }
const KINDLED: Catalyst = { name: 'kindled', state: burner('kindled'), nbt: CREATIVE, kind: 'blasting' }

const CATALYSTS: readonly Catalyst[] = [
  WATER,
  LAVA,
  KINDLED,
  { name: 'waterlogged-fence', state: state('minecraft:oak_fence', { east: 'false', north: 'true', south: 'true', west: 'true', waterlogged: 'true' }), kind: 'splashing' },
  { name: 'fire', state: state('minecraft:fire', fire), kind: 'smoking', floor: 'minecraft:netherrack' },
  { name: 'soul-fire', state: state('minecraft:soul_fire'), kind: 'haunting', floor: 'minecraft:soul_sand' },
  { name: 'campfire', state: campfire('minecraft:campfire', true), kind: 'smoking' },
  { name: 'campfire-unlit', state: campfire('minecraft:campfire', false), kind: 'smoking' },
  { name: 'soul-campfire', state: campfire('minecraft:soul_campfire', true), kind: 'haunting' },
  { name: 'soul-campfire-unlit', state: campfire('minecraft:soul_campfire', false), kind: 'haunting' },
  { name: 'lit-burner', state: state('create:lit_blaze_burner', { flame_type: 'regular' }), kind: 'smoking' },
  { name: 'lit-burner-soul', state: state('create:lit_blaze_burner', { flame_type: 'soul' }), kind: 'haunting' },
  { name: 'smouldering', state: burner('smouldering'), nbt: NO_FUEL, kind: 'smoking' },
  { name: 'fading', state: burner('fading'), nbt: CREATIVE, kind: 'blasting' },
  { name: 'seething', state: burner('seething'), nbt: SPECIAL, kind: 'blasting' },
  { name: 'burner-smouldering-stone', state: burner('smouldering'), nbt: NO_FUEL, kind: 'blasting' },
]

const GLASS = state('minecraft:glass')
const fan = (pos: Vec3, facing: Direction): Cell => ({ pos, state: state('create:encased_fan', { facing }) })

/** 触媒。水と溶岩が流れ出さないよう、風の向き（x）のほかの面をガラスで囲む */
function catalystCells(c: Catalyst, pos: Vec3, vertical = false): Cell[] {
  const [x, y, z] = pos
  const around: Vec3[] = vertical ? [[x - 1, y, z], [x + 1, y, z], [x, y, z - 1], [x, y, z + 1]] : [[x, y - 1, z], [x, y + 1, z], [x, y, z - 1], [x, y, z + 1]]
  return [
    { pos, state: c.state, ...(c.nbt ? { nbt: c.nbt } : {}) },
    ...around.map((p) => ({ pos: p, state: c.floor && p[1] < y ? state(c.floor) : GLASS })),
  ]
}

export interface FanLayout {
  readonly name: string
  readonly states: readonly string[]
  readonly layout: Layout
  /** 物を置く点（ブロックの中の 0〜1）。上が空いているベルトは null（上から落とす） */
  readonly touch: Vec3 | null
}

const D: Vec3 = [4, 3, 4]

/** デポ D の物を、できた物だけ、z の向きのファンネルでホッパーへ */
function output(kind: Kind, filterOf: (item: string) => RawNbt, pos = D): Layout {
  const [x, y, z] = pos
  const [input, made] = PRODUCTS[kind]
  const funnel: Cell = { pos: [x, y, z + 1], state: state('create:brass_funnel', { extracting: 'true', facing: 'south', powered: 'false', ...W }), nbt: filterOf(made) }
  return join(cells(depot(pos), funnel, hopper([x, y - 1, z + 1])), items(input, pos))
}

const drive = (pos: Vec3, rpm: number): Layout => ({ cells: [], items: [], sources: [{ pos, rpm }] })
const turn = (quarterTurns: 1 | 2 | 3): BlockTransform => ({ translate: [0, 0, 0], quarterTurns, mirror: 'none', pivot: [4, 0, 4] })

/** 扇風機の試験台。filterOf はできた物だけを通すフィルターの生データを作る */
export function fanLayouts(filterOf: (item: string) => RawNbt): FanLayout[] {
  const out: FanLayout[] = []
  const add = (name: string, c: Catalyst, ...ls: Layout[]): void => {
    const layout = join(...ls)
    const f = layout.cells.find((x) => x.state.id.path === 'encased_fan')!
    // 火の age は、ゲームが時間とともに変える
    out.push({ name, states: [f.state.key, ...(c.name === 'fire' ? [] : [c.state.key])], layout, touch: name.startsWith('belt-') ? null : [0.5, 0.95, 0.5] })
  }
  /** 風の1段下のデポ。from は扇風機の x、at は触媒の x */
  const above = (c: Catalyst, from: number, at: number, rpm: number, more: readonly Cell[] = [], pos = D): Layout[] => [
    output(c.kind, filterOf, pos),
    cells(fan([from, 4, 4], 'east'), ...catalystCells(c, [at, 4, 4]).filter((x) => x.pos.join() !== pos.join()), ...more),
    drive([from, 4, 4], rpm),
  ]
  for (const c of CATALYSTS) add(`push-${c.name}`, c, output(c.kind, filterOf), cells(fan([2, 3, 4], 'east'), ...catalystCells(c, [3, 3, 4])), drive([2, 3, 4], RPM))
  // 引く風：触媒より扇風機に近い側だけが、その種類になる
  add('pull-behind', KINDLED, ...above(KINDLED, 3, 5, -RPM))
  add('push-behind', KINDLED, ...above(KINDLED, 3, 5, RPM))
  add('push-between', KINDLED, ...above(KINDLED, 2, 3, RPM))
  add('pull-between', KINDLED, ...above(KINDLED, 2, 3, -RPM))
  // 横の4つの向き
  for (const q of [1, 2, 3] as const) {
    const l = transformLayout(join(output(WATER.kind, filterOf), cells(fan([2, 3, 4], 'east'), ...catalystCells(WATER, [3, 3, 4]))), turn(q))
    const f = l.cells.find((x) => x.state.id.path === 'encased_fan')!
    const facing = f.state.properties.facing!
    add(`push-${facing}`, WATER, l, drive(f.pos, facing === 'south' ? RPM : -RPM))
  }
  // 上下
  add('push-up', WATER, output(WATER.kind, filterOf), cells(fan([4, 1, 4], 'up'), ...catalystCells(WATER, [4, 2, 4], true).filter((x) => x.pos.join() !== '4,2,5')), drive([4, 1, 4], RPM))
  add('push-down', KINDLED, output(KINDLED.kind, filterOf), cells(fan([4, 6, 4], 'down'), ...catalystCells(KINDLED, [4, 5, 4], true)), drive([4, 6, 4], -RPM))
  // 風の届く距離：16 RPM なら 4 マス余りで、5 マス目まで届き、6 マス目には届かない
  add('range-5', KINDLED, ...above(KINDLED, 0, 1, 16, [], [5, 3, 4]))
  add('range-6', KINDLED, ...above(KINDLED, 0, 1, 16, [], [6, 3, 4]))
  // 間のブロック
  add('through-bars', KINDLED, ...above(KINDLED, 1, 2, RPM, [{ pos: [3, 4, 4], state: state('minecraft:iron_bars', { east: 'false', north: 'false', south: 'false', west: 'false', ...W }) }]))
  add('stopped-by-glass', KINDLED, ...above(KINDLED, 1, 2, RPM, [{ pos: [3, 4, 4], state: GLASS }]))
  // 食べ物は焼けてなくなる
  add('burnt-food', { ...KINDLED, kind: 'smoking' }, ...above({ ...KINDLED, kind: 'smoking' }, 2, 3, RPM))
  // ベルト（x = 2〜6、東へ）の x = 4〜6 の上を、東の扇風機の風が流れる。遅ければ加工され、速ければそのまま通り過ぎる。
  // 1.21.1 のホッパーは真上をふさぐと拾わないので、扇風機がホッパーをふさぐ置き方（covered）は TP-HOPPER-COVERED を確かめる。
  // 落とした物が風で動かないよう、物は風を止めるガラスの手前に落とす。
  // ベルトの端で放り出した物は扇風機に重なり、ゲームがでたらめな向きへ押し出す。地面へ落ちないよう、ベルトの端から先をガラスで囲む
  for (const [name, rpm, end] of [['belt-8', 8, depot], ['belt-64', RPM, depot], ['belt-covered-hopper', RPM, hopper]] as const) {
    add(
      name,
      KINDLED,
      cells(...BELT, end([7, 1, 4]), fan([7, 2, 4], 'west'), { pos: [6, 2, 4], state: KINDLED.state, nbt: CREATIVE }, { pos: [3, 2, 4], state: GLASS }),
      cells(...(end === hopper ? [[8, 1, 4] as Vec3, ...[6, 7].flatMap((x) => [1, 2].flatMap((y): Vec3[] => [[x, y, 3], [x, y, 5]]))].map((pos) => ({ pos, state: GLASS })) : [])),
      items(PRODUCTS.blasting[0], [2, 1, 4]),
      drive([2, 1, 4], -rpm),
      drive([7, 2, 4], -RPM),
    )
  }
  return out
}
