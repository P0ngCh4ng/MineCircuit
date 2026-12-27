// 物を運ぶブロックの状態ごとの試験台（docs/create-verification.md「状態ごとにゲームと比べる」）。
// 置き方（itemLayouts.ts）の仮の動力源を、ゲームに置けるモーターに替える。
import { axisDirections, isPositive, kineticShape } from '../../../src/calc/create/kineticBlocks'
import { BlockState } from '../../../src/domain/blockState'
import { DIRECTIONS, directionAxis, directionVector, isDirection, oppositeDirection, type Direction } from '../../../src/domain/direction'
import { ResourceLocation } from '../../../src/domain/resourceLocation'
import { addVec3, type Vec3 } from '../../../src/domain/vec3'
import type { VirtualPort } from '../../../src/calc/virtualPort'
import { blueprintFixture, type BlueprintFixture } from '../blueprintFixture'
import { cells, chest, depot, hopper, items, join, LAYOUTS, RPM, SIZE, type Layout } from './itemLayouts'
import { itemInput, motor, W } from './rigHelpers'
import { beltLayouts } from './stateRigs'

export interface ItemStateRig {
  readonly id: string
  readonly states: readonly string[]
  readonly title: string
  readonly build: () => BlueprintFixture
  /** 物を入れる位置（.nbt には入らない） */
  readonly ports: readonly VirtualPort[]
}

/** そのままではゲームに置けない置き方 → 理由 */
const SKIP_LAYOUTS: readonly (readonly [RegExp, string])[] = [
  [/^扇風機/, '6つの向きを一度に確かめる置き方で、モーターを付ける場所がなく、水も流れ出す。向きごとの置き方が要る'],
  [/^ベルトの端のアイテムドレイン/, '設計図の外のポンプで液体を抜く前提の置き方。ポンプとタンクが要る'],
]

/** モーターを外側に足せるよう、置き方のまわりを1マス空ける */
const MARGIN: Vec3 = [1, 1, 1]
const at = (p: Vec3): Vec3 => addVec3(p, MARGIN)
const key = (p: Vec3): string => p.join(',')
const next = (p: Vec3, d: Direction): Vec3 => addVec3(p, directionVector(d))

const CHUTE = new BlockState(ResourceLocation.parse('create:chute'), { facing: 'down', shape: 'normal', ...W })

/** 真ん中のファンネル・シュート・イジェクターの置き方 */
function centerLayout(s: BlockState): Layout | null {
  const c: Vec3 = [4, 3, 4]
  const path = s.id.path
  const facing = s.properties.facing
  if ((path === 'andesite_funnel' || path === 'brass_funnel') && facing && isDirection(facing)) {
    const back = next(c, oppositeDirection(facing))
    const below = next(c, 'down')
    const box = key(back) === key(below) ? [] : [hopper(below)]
    // 取り出すファンネルは後ろの入れ物に、受け取るファンネルは前に物を入れる
    const input = s.properties.extracting === 'true' ? back : c
    return join(cells({ pos: c, state: s }, chest(back), ...box), items('minecraft:cobblestone', input))
  }
  const around = DIRECTIONS.filter((d) => d !== 'up').map((d) => depot(next(c, d)))
  if (path === 'chute' && facing && facing !== 'down' && isDirection(facing)) {
    // 斜めのシュートは、1段下の隣のシュートへ流す。どちら側でも比べられるよう、両側に置く
    const down = next(c, 'down')
    const sides = [facing, oppositeDirection(facing)].map((d) => next(down, d))
    const lower = sides.map((pos) => ({ pos, state: CHUTE }))
    return join(cells({ pos: c, state: s }, ...lower, ...sides.map((pos) => depot(next(pos, 'down')))), items('minecraft:cobblestone', c))
  }
  if (path === 'chute' || path === 'smart_chute') return join(cells({ pos: c, state: s }, ...around), items('minecraft:cobblestone', c))
  if (path === 'weighted_ejector') {
    return join(cells({ pos: c, state: s }, depot(next(c, 'north')), depot(next(c, 'south')), depot(next(c, 'east')), depot(next(c, 'west'))), items('minecraft:cobblestone', c), {
      cells: [],
      items: [],
      sources: [{ pos: c, rpm: RPM }],
    })
  }
  return null
}

/** 置き方を設計図にする。モーターを付ける場所がなければ null */
function toFixture(l: Layout, tested: string, dataVersion: number): BlueprintFixture | null {
  const size: Vec3 = [SIZE[0] + 2, SIZE[1] + 2, SIZE[2] + 2]
  const fx = blueprintFixture({ size, dataVersion })
  const used = new Map<string, BlockState>()
  const free = (p: Vec3): boolean => !used.has(key(p)) && p.every((v, i) => v >= 0 && v < size[i]!)
  const put = (p: Vec3, id: string, props: Record<string, string>, be?: ReturnType<typeof motor>): void => {
    if (be) fx.place(p, id, props, be)
    else fx.place(p, id, props)
    used.set(key(p), fx.palette[0]!)
  }
  for (const c of l.cells) {
    if (c.nbt) fx.place(at(c.pos), c.state, c.nbt)
    else fx.place(at(c.pos), c.state)
    used.set(key(at(c.pos)), c.state)
  }
  /** 面 d の隣に、中心が rpm で回るモーターを置く */
  const drive = (p: Vec3, d: Direction, rpm: number): void => {
    const facing = oppositeDirection(d)
    put(next(p, d), 'create:creative_motor', { facing }, motor(isPositive(facing) ? rpm : -rpm))
  }
  for (const s of l.sources) {
    const p = at(s.pos)
    const block = used.get(key(p))!
    const shape = kineticShape(block.id.path, block)!
    // 空いた面がなければ、まわりに並べたデポの1つをモーターに替える（ソー・イジェクター）
    const isDepot = (q: Vec3): boolean => used.get(key(q))?.id.toString() === 'create:depot'
    const face = shape.shaftFaces.find((d) => free(next(p, d))) ?? shape.shaftFaces.find((d) => isDepot(next(p, d)))
    if (face) {
      drive(p, face, s.rpm)
      continue
    }
    if (shape.cog === 'none') return null
    const ends = axisDirections(shape.axis)
    const side = DIRECTIONS.filter((d) => directionAxis(d) !== shape.axis).find((d) => free(next(p, d)) && ends.some((e) => free(next(next(p, d), e))))
    if (!side) return null
    const cog = next(p, side)
    put(cog, 'create:cogwheel', { axis: shape.axis, ...W })
    drive(cog, ends.find((e) => free(next(cog, e)))!, -s.rpm)
  }
  // powered=true は、信号がないとゲームが false に戻す
  for (const c of l.cells) {
    if (c.state.key !== tested || c.state.properties.powered !== 'true') continue
    const side = (['up', ...DIRECTIONS] as const).find((d) => free(next(at(c.pos), d)))
    if (!side) return null
    put(next(at(c.pos), side), 'minecraft:redstone_block', {})
  }
  return fx
}

const slug = (s: string): string => s.replace(/^create:/, '').replace(/[^a-z0-9_]+/g, '-').replace(/-+$/, '')

/** 状態1つの試験台。作れなければ理由 */
export function itemStateRigs(state: BlockState, dataVersion: number): { readonly rigs: ItemStateRig[]; readonly reason: string } {
  const id = state.id.toString()
  const sources: { name: string; layouts: Layout[] }[] = []
  const center = centerLayout(state)
  if (center) sources.push({ name: '真ん中に置く', layouts: [center] })
  let reason = '置き方がない'
  for (const def of LAYOUTS) {
    if (!def.ids.includes(id)) continue
    const skip = SKIP_LAYOUTS.find(([p]) => p.test(def.name))
    if (skip) reason = skip[1]
    else sources.push({ name: def.name, layouts: def.build(state) })
  }
  const rigs = sources.flatMap(({ name, layouts }, d) =>
    layouts.flatMap((l, i): ItemStateRig[] => {
      if (!toFixture(l, state.key, dataVersion)) {
        reason = 'モーターか信号を付ける場所がない'
        return []
      }
      return [
        {
          id: `item-${slug(state.key)}--${d}-${i}`,
          states: [...new Set([state.key, ...l.cells.filter((c) => c.state.id.path === 'depot').map((c) => c.state.key)])],
          title: `${state.key}：${name}（${i + 1}）`,
          build: () => toFixture(l, state.key, dataVersion)!,
          ports: l.items.map((p, n) => ({ ...itemInput(at(p.pos), p.item, 1), id: `input-${n}` })),
        },
      ]
    }),
  )
  return { rigs, reason: rigs.length ? '' : reason }
}

/** ベルトに物を載せる試験台。回転の試験台（stateRigs.ts）と同じ掛け方で、両端の先にデポを置き、両方の向きに回す */
export function beltItemRigs(dataVersion: number): ItemStateRig[] {
  return [RPM, -RPM].flatMap((rpm) =>
    beltLayouts(dataVersion, rpm, true).map((b) => ({
      id: `item-belt--${b.name}-${rpm > 0 ? 'p' : 'm'}`,
      states: b.states,
      title: `ベルトに物を載せる：${b.title}、モーター ${rpm} RPM`,
      build: b.build,
      ports: [{ ...itemInput(b.middle, 'minecraft:cobblestone', 1), id: 'input-0' }],
    })),
  )
}
