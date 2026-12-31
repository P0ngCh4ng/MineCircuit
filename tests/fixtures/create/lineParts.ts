// 生産ラインの設計図（factoryRigs.ts・rateRigs.ts）で使う部品。
// 入口のチェストには run.mjs が物を入れる。安山岩のファンネルは 8 tick に1個取り出すので、入口の数はそこで決まる。

import { planBeltConnection } from '../../../src/calc/create/createBeltConnector'
import type { VirtualPort } from '../../../src/calc/virtualPort'
import { nbt, type RawNbt } from '../../../src/domain/nbt'
import type { Vec3 } from '../../../src/domain/vec3'
import type { BlueprintFixture } from '../blueprintFixture'
import { handInventory, itemInput, motor, W } from './rigHelpers'

export interface FactoryRig {
  readonly id: string
  readonly title: string
  /** group は、離れていてもつながる送信機の組を分ける名前。同じワールドに2つ置くときに変える */
  readonly build: (group?: string) => BlueprintFixture
  /** 物の入口。rate は、入口のファンネルが1秒に取り出す数 */
  readonly ports: readonly VirtualPort[]
  /** できるかどうかが確率で決まる物 */
  readonly chance?: readonly string[]
  /** 1回にまとまって届く個数（物ごと）。なければ 1 個ずつ */
  readonly batch?: Readonly<Record<string, number>>
}

/** 安山岩のファンネルが1秒に取り出す数（9 tick に1個。TP-FUNNEL-RATE） */
const FUNNEL_RATE = 20 / 9

export type Side = 'north' | 'south' | 'east' | 'west'

export const items = (id: string): RawNbt => nbt.compound({ id: nbt.string(id), Items: nbt.list('compound') })

export const chest = (fx: BlueprintFixture, pos: Vec3): BlueprintFixture =>
  fx.place(pos, 'minecraft:chest', { facing: 'north', type: 'single', ...W }, items('minecraft:chest'))

export const chute = (fx: BlueprintFixture, pos: Vec3): BlueprintFixture => fx.place(pos, 'create:chute', { facing: 'down', shape: 'normal', ...W })

export const shaft = (fx: BlueprintFixture, pos: Vec3, axis: string): BlueprintFixture => fx.place(pos, 'create:shaft', { axis, ...W })

export const creativeMotor = (fx: BlueprintFixture, pos: Vec3, facing: string, rpm: number): BlueprintFixture =>
  fx.place(pos, 'create:creative_motor', { facing }, motor(rpm))

/** from から to までベルトを敷く。両端の軸は、進む向きと垂直な水平の向き */
export function belt(fx: BlueprintFixture, from: Vec3, to: Vec3): BlueprintFixture {
  const axis = from[0] === to[0] ? 'x' : 'z'
  shaft(shaft(fx, from, axis), to, axis)
  const plan = planBeltConnection(fx.toBlueprint(), from, to)
  if (plan === null || typeof plan === 'string') throw new Error(`ベルトを掛けられません：${plan}`)
  for (const s of plan.segments) fx.place(s.pos, s.after.state!, s.after.blockEntity ?? undefined)
  return fx
}

/** ベルトの真上 pos に、横のチェスト（side と反対の側）から取り出して載せるファンネル */
export function feed(fx: BlueprintFixture, pos: Vec3, side: Side): BlueprintFixture {
  const back: Record<Side, Vec3> = { south: [0, 0, -1], north: [0, 0, 1], east: [-1, 0, 0], west: [1, 0, 0] }
  const b = back[side]
  return chest(fx, [pos[0] + b[0], pos[1], pos[2] + b[2]]).place(pos, 'create:andesite_belt_funnel', { facing: side, shape: 'pushing', powered: 'false', ...W })
}

/** feed と同じ置き方で、amount 個までまとめて載せる真鍮のファンネル */
export function feedStacks(fx: BlueprintFixture, pos: Vec3, side: Side, amount = 64): BlueprintFixture {
  const data = nbt.compound({ id: nbt.string('create:funnel'), FilterAmount: nbt.int(amount), UpTo: nbt.byte(1), TransferCooldown: nbt.int(0) })
  return feed(fx, pos, side).place(pos, 'create:brass_belt_funnel', { facing: side, shape: 'pushing', powered: 'false', ...W }, data)
}

/** ベルトの真上 pos で、フィルターに合う物を横のチェスト（side と反対の側）へ取り込むファンネル */
export function sort(fx: BlueprintFixture, pos: Vec3, side: Side, filter: string): BlueprintFixture {
  const back: Record<Side, Vec3> = { south: [0, 0, -1], north: [0, 0, 1], east: [-1, 0, 0], west: [1, 0, 0] }
  const b = back[side]
  const data = nbt.compound({ id: nbt.string('create:funnel'), Filter: nbt.compound({ id: nbt.string(filter), Count: nbt.byte(1) }), FilterAmount: nbt.int(64), UpTo: nbt.byte(1), TransferCooldown: nbt.int(0) })
  return chest(fx, [pos[0] + b[0], pos[1], pos[2] + b[2]]).place(pos, 'create:brass_belt_funnel', { facing: side, shape: 'pulling', powered: 'false', ...W }, data)
}

/** まとめて取り出すときの1秒の数 */
export const STACKS = FUNNEL_RATE * 64

export const input = (pos: Vec3, item: string, rate = FUNNEL_RATE): VirtualPort => ({ ...itemInput(pos, item, rate), id: `input-${pos.join('-')}` })

/** 上下・左右の一方の軸の歯車 */
export const cog = (fx: BlueprintFixture, pos: Vec3, axis: string, large = false): BlueprintFixture =>
  fx.place(pos, large ? 'create:large_cogwheel' : 'create:cogwheel', { axis, ...W })

/** 上向きのソー。物を東へ送る。filter の物になるレシピだけを使う */
export const saw = (fx: BlueprintFixture, pos: Vec3, filter: string): BlueprintFixture =>
  fx.place(
    pos,
    'create:mechanical_saw',
    { facing: 'up', axis_along_first: 'false', flipped: 'false' },
    nbt.compound({ id: nbt.string('create:saw'), Filter: nbt.compound({ id: nbt.string(filter), Count: nbt.byte(1) }), FilterAmount: nbt.int(64) }),
  )

/** 下向きのデプロイヤー。手に item を持つ */
export const deployer = (fx: BlueprintFixture, pos: Vec3, item: string): BlueprintFixture =>
  fx.place(
    pos,
    'create:deployer',
    { facing: 'down', axis_along_first: 'false' },
    nbt.compound({
      id: nbt.string('create:deployer'),
      Mode: nbt.string('USE'),
      Powered: nbt.byte(0),
      HeldItem: nbt.compound({ id: nbt.string(item), Count: nbt.byte(1) }),
      Inventory: handInventory(item),
    }),
  )

/** from（デポ）から targets（チェストの上のファンネル）へ順番に運ぶ機械アーム */
export function arm(fx: BlueprintFixture, at: Vec3, from: Vec3, targets: readonly Vec3[]): BlueprintFixture {
  const point = (p: Vec3, mode: string, type: string) =>
    nbt.compound({ Type: nbt.string(type), Pos: nbt.compound({ X: nbt.int(p[0] - at[0]), Y: nbt.int(p[1] - at[1]), Z: nbt.int(p[2] - at[2]) }), Mode: nbt.string(mode) })
  for (const [x, y, z] of targets) {
    chest(fx, [x, y - 1, z]).place([x, y, z], 'create:andesite_funnel', { facing: 'up', extracting: 'false', powered: 'false', ...W })
  }
  return fx.place(
    at,
    'create:mechanical_arm',
    { ceiling: 'false' },
    nbt.compound({
      id: nbt.string('create:mechanical_arm'),
      InteractionPoints: nbt.list('compound', [point(from, 'TAKE', 'create:depot'), ...targets.map((p) => point(p, 'DEPOSIT', 'create:funnel'))]),
      ScrollValue: nbt.int(0),
      Powered: nbt.byte(0),
    }),
  )
}
