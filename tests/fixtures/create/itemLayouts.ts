// 物を運ぶブロックの置き方。ブロックごとに、物が流れる並びを1つ以上持つ。
// 計算どうしの比較（tests/verification/createItemPathLayouts.test.ts）と、ゲームと比べる状態ごとの試験台（itemStateRigs.ts）で使う。
import { planBeltConnection } from '../../../src/calc/create/createBeltConnector'
import { transformCreateBlockEntity, transformCreateState } from '../../../src/calc/create/createTransform'
import { clockwise } from '../../../src/calc/create/kineticBlocks'
import { BlockState } from '../../../src/domain/blockState'
import { transformPos, type BlockTransform } from '../../../src/domain/blockTransform'
import { directionVector, type Direction } from '../../../src/domain/direction'
import { nbt, type RawNbt } from '../../../src/domain/nbt'
import { ResourceLocation } from '../../../src/domain/resourceLocation'
import { addVec3, type Vec3 } from '../../../src/domain/vec3'
import { rpmSign } from '../../verification/itemPathCompare'
import { blueprintFixture } from '../blueprintFixture'

/** 置き方の大きさ。まわす・反転する中心は [4, *, 4] なので、まわしても範囲を出ない */
export const SIZE: Vec3 = [9, 7, 9]

export const RPM = 64

// ---- 置き方 ----

export interface Cell {
  readonly pos: Vec3
  readonly state: BlockState
  readonly nbt?: RawNbt
}

/** 置き方1つ分。仮の動力源は rpm に、まわしたときの符号を掛ける */
export interface Layout {
  readonly cells: readonly Cell[]
  readonly items: readonly { readonly pos: Vec3; readonly item: string }[]
  readonly sources: readonly { readonly pos: Vec3; readonly rpm: number }[]
}

export const state = (id: string, props: Record<string, string> = {}): BlockState => new BlockState(ResourceLocation.parse(id), props)
export const W = { waterlogged: 'false' }
const CHEST = state('minecraft:chest', { facing: 'north', type: 'single', ...W })
const CHEST_NBT = nbt.compound({ Items: nbt.list('compound') })
export const chest = (pos: Vec3): Cell => ({ pos, state: CHEST, nbt: CHEST_NBT })
const DEPOT = state('create:depot')
export const depot = (pos: Vec3): Cell => ({ pos, state: DEPOT })
/** 下向きのホッパー。落ちてきた物を拾う（チェストは拾わない。TP-RECEIVE-DROP） */
const HOPPER = state('minecraft:hopper', { enabled: 'true', facing: 'down' })
export const hopper = (pos: Vec3): Cell => ({ pos, state: HOPPER })
const WATER = state('minecraft:water', { level: '0' })
const SPOUT_WATER = nbt.compound({ Tanks: nbt.list('compound', [nbt.compound({ TankContent: nbt.compound({ FluidName: nbt.string('minecraft:water') }) })]) })
/**
 * 上下がつながる液体の管。アイテムドレインの下の一番下の段に置くと、設計図の外へ続く液体を抜く管になる
 * （外のポンプで運び出されるとみなす。TP-ITEM-DRAIN-RATE）
 */
const DRAIN_OUTLET = state('create:fluid_pipe', { north: 'false', south: 'false', east: 'false', west: 'false', up: 'true', down: 'true', waterlogged: 'false' })
/** 横向きの取り出すファンネル。後ろ（facing の反対）の入れ物から取り出し、真下に落とす */
export const extractor = (pos: Vec3, facing: Direction): Cell => ({
  pos,
  state: state('create:andesite_funnel', { extracting: 'true', facing, powered: 'false', ...W }),
})

/** ベルト（z = 4 の上を x = 2〜6）。両端のプーリーのシャフトの軸は z */
function belt(z = 4): Cell[] {
  const fx = blueprintFixture({ size: SIZE })
    .place([2, 1, z], 'create:shaft', { axis: 'z', ...W })
    .place([6, 1, z], 'create:shaft', { axis: 'z', ...W })
  const plan = planBeltConnection(fx.toBlueprint(), [2, 1, z], [6, 1, z])
  if (plan === null || typeof plan === 'string') throw new Error(`ベルトを掛けられません：${plan}`)
  return plan.segments.map((s) => ({ pos: s.pos, state: s.after.state!, ...(s.after.blockEntity ? { nbt: s.after.blockEntity } : {}) }))
}
export const BELT = belt()
const BELT_2 = belt(5)

/** ケースを付けたベルト（トンネルを載せる。TP-TUNNEL-CASING） */
const cased = (cs: readonly Cell[]): Cell[] =>
  cs.map((c) => ({ ...c, state: new BlockState(c.state.id, { ...c.state.properties, casing: 'true' }) }))

/** ベルトの両端の先のデポ（チェストはベルトから受け取らない。TP-RECEIVE-BELT）と、両端の物の入口・プーリーの動力源。回転数の符号で進む向きが変わる。casing ならケースを付ける */
function beltLine(rpm: number, item: string, z = 4, casing = false): Layout {
  const line = z === 4 ? BELT : BELT_2
  return {
    cells: [...(casing ? cased(line) : line), depot([1, 1, z]), depot([7, 1, z])],
    items: [
      { pos: [2, 1, z], item },
      { pos: [6, 1, z], item },
    ],
    sources: [{ pos: [2, 1, z], rpm }],
  }
}

export const join = (...ls: Layout[]): Layout => ({
  cells: ls.flatMap((l) => l.cells),
  items: ls.flatMap((l) => l.items),
  sources: ls.flatMap((l) => l.sources),
})
export const cells = (...cs: Cell[]): Layout => ({ cells: cs, items: [], sources: [] })
export const items = (item: string, ...ps: Vec3[]): Layout => ({ cells: [], items: ps.map((pos) => ({ pos, item })), sources: [] })
const source = (pos: Vec3, rpm = RPM): Layout => ({ cells: [], items: [], sources: [{ pos, rpm }] })

/** 機械アームの生データ。取る点と置く点は、アームからの相対位置。点の種類はどちらもデポ（TP-ARM-POINT） */
function armNbt(take: Vec3, deposit: Vec3): RawNbt {
  return nbt.compound({
    InteractionPoints: nbt.list('compound', [
      nbt.compound({ Type: nbt.string('create:depot'), Pos: nbt.intArray(take), Mode: nbt.string('TAKE') }),
      nbt.compound({ Type: nbt.string('create:depot'), Pos: nbt.intArray(deposit), Mode: nbt.string('DEPOSIT') }),
    ]),
  })
}

export interface LayoutDef {
  readonly name: string
  /** この置き方で状態をすべて変えて確かめるブロック */
  readonly ids: readonly string[]
  /**
   * 置き方の中に置くだけで確かめるブロック。状態を持たないもの（デポ）と、ゲームと同じに敷いた並びでしか
   * 働かないもの（ベルト。1区間だけではゲームが壊す。ST-LINK-BELT-CHAIN、#285）
   */
  readonly fixed?: readonly string[]
  /** 状態 s のブロックを置いた置き方。回転数（ベルトの向き）と生データの違いごとに1つ */
  readonly build: (s: BlockState) => Layout[]
  /** 物がどこかで止まる（機械で処理する・トンネルで待つ）はずなら true。どこかの状態で止まる時間が出ることを確かめる */
  readonly holds?: boolean
  /**
   * 反転したとき、仮の動力源をブロックの向きから見て同じ向きに回す理由（ふつうは、反転すると回る向きが逆になるとする）。
   * 回る向きで働きが変わり、その向きをブロックの facing から決めるブロックに使う
   */
  readonly mirrorKeepsFacingSpeed?: string
}

const BOTH = [RPM, -RPM]

export const LAYOUTS: readonly LayoutDef[] = [
  {
    name: 'ベルトの上のベルトのファンネル（まわりにチェスト）',
    ids: ['create:andesite_belt_funnel', 'create:brass_belt_funnel'],
    fixed: ['create:belt'],
    build: (s) =>
      BOTH.map((rpm) =>
        join(
          beltLine(rpm, 'minecraft:cobblestone'),
          cells({ pos: [4, 2, 4], state: s }, depot([3, 2, 4]), depot([5, 2, 4]), depot([4, 2, 3]), depot([4, 2, 5])),
          // 後ろのチェストから押し出す物
          items('minecraft:stick', [3, 2, 4], [5, 2, 4], [4, 2, 3], [4, 2, 5]),
        ),
      ),
  },
  {
    name: 'デポの上のベルトのファンネル（まわりにチェスト）',
    ids: ['create:andesite_belt_funnel', 'create:brass_belt_funnel'],
    fixed: ['create:depot'],
    build: (s) => [
      join(
        cells({ pos: [4, 1, 4], state: DEPOT }, { pos: [4, 2, 4], state: s }, chest([3, 2, 4]), chest([5, 2, 4]), chest([4, 2, 3]), chest([4, 2, 5])),
        items('minecraft:cobblestone', [4, 1, 4]),
        items('minecraft:stick', [3, 2, 4], [5, 2, 4], [4, 2, 3], [4, 2, 5]),
      ),
    ],
  },
  {
    name: 'ベルトの上のトンネル（横にチェスト）',
    ids: ['create:andesite_tunnel', 'create:brass_tunnel'],
    holds: true,
    build: (s) =>
      BOTH.flatMap((rpm) =>
        // 真鍮のトンネルは、生データのない（等しく分ける）ものと、近い方へ出すもの（ScrollValue 4）
        [undefined, nbt.compound({ ScrollValue: nbt.int(4) })].map((be) =>
          join(
            beltLine(rpm, 'minecraft:cobblestone', 4, true),
            cells({ pos: [4, 2, 4], state: s, ...(be ? { nbt: be } : {}) }, chest([4, 1, 3]), chest([4, 1, 5])),
          ),
        ),
      ),
  },
  {
    name: '並んだ2本のベルトの上の真鍮のトンネル（組の両端の横にチェスト）',
    ids: ['create:brass_tunnel'],
    holds: true,
    build: (s) =>
      BOTH.map((rpm) =>
        join(
          beltLine(rpm, 'minecraft:cobblestone', 4, true),
          { ...beltLine(rpm, 'minecraft:cobblestone', 5, true), items: [] },
          cells({ pos: [4, 2, 4], state: s }, { pos: [4, 2, 5], state: s }, chest([4, 1, 3]), chest([4, 1, 6])),
        ),
      ),
  },
  {
    name: 'ベルトの上のプレス',
    ids: ['create:mechanical_press'],
    holds: true,
    build: (s) => BOTH.map((rpm) => join(beltLine(rpm, 'minecraft:iron_ingot'), cells({ pos: [4, 3, 4], state: s }), source([4, 3, 4]))),
  },
  {
    name: 'デポの上のプレス（デポから取り出すファンネル）',
    ids: ['create:mechanical_press'],
    fixed: ['create:depot'],
    holds: true,
    build: (s) => [
      join(
        cells({ pos: [4, 1, 4], state: DEPOT }, { pos: [4, 3, 4], state: s }, extractor([5, 1, 4], 'east'), hopper([5, 0, 4])),
        items('minecraft:iron_ingot', [4, 1, 4]),
        source([4, 3, 4]),
      ),
    ],
  },
  {
    name: 'ベイスンの上のプレス・ミキサー（下のまわりにホッパー）',
    ids: ['create:basin', 'create:mechanical_mixer'],
    holds: true,
    build: (s) => {
      const machines: [BlockState, string][] =
        s.id.path === 'mechanical_mixer'
          ? [[s, 'minecraft:andesite']]
          : [
              [state('create:mechanical_press', { facing: 'north' }), 'minecraft:flint'],
              [state('create:mechanical_mixer'), 'minecraft:andesite'],
            ]
      const basins = s.id.path === 'basin' ? [s] : [state('create:basin', { facing: 'down' })]
      return machines.flatMap(([m, item]) =>
        basins.map((b) =>
          join(
            cells(
              { pos: [4, 1, 4], state: b },
              { pos: [4, 3, 4], state: m },
              hopper([3, 0, 4]),
              hopper([5, 0, 4]),
              hopper([4, 0, 3]),
              hopper([4, 0, 5]),
              // 下向きのベイスンから取り出す
              extractor([3, 1, 4], 'west'),
            ),
            items(item, [4, 1, 4]),
            source([4, 3, 4]),
          ),
        ),
      )
    },
  },
  {
    name: 'ベルトの上のデプロイヤー',
    ids: ['create:deployer'],
    holds: true,
    build: (s) => BOTH.map((rpm) => join(beltLine(rpm, 'minecraft:cobblestone'), cells({ pos: [4, 3, 4], state: s }), source([4, 3, 4]))),
  },
  {
    name: 'デプロイヤーの手の物を、2つ先のブレイズバーナーへ（6つの向きに置く）',
    ids: ['create:deployer', 'create:blaze_burner'],
    holds: true,
    build: (s) => {
      const deployer = s.id.path === 'deployer' ? s : state('create:deployer', { axis_along_first: 'false', facing: 'down' })
      const burner = s.id.path === 'blaze_burner' ? s : state('create:blaze_burner')
      const around: Vec3[] = [
        [2, 3, 4],
        [6, 3, 4],
        [4, 1, 4],
        [4, 5, 4],
        [4, 3, 2],
        [4, 3, 6],
      ]
      return [
        join(
          cells({ pos: [4, 3, 4], state: deployer }, ...around.map((pos) => ({ pos, state: burner }))),
          items('minecraft:coal', [4, 3, 4]),
          source([4, 3, 4]),
        ),
      ]
    },
  },
  {
    // 管の液体はポンプがないと届かない（TP-SPOUT-PUMP）ので、タンクに水を入れておく
    name: 'ベルトの上のスパウト（タンクに水）',
    ids: ['create:spout'],
    holds: true,
    build: (s) => BOTH.map((rpm) => join(beltLine(rpm, 'minecraft:bucket'), cells({ pos: [4, 3, 4], state: s, nbt: SPOUT_WATER }))),
  },
  {
    name: 'ベルトの端のアイテムドレイン（先にデポ）',
    ids: ['create:item_drain'],
    holds: true,
    build: (s) =>
      BOTH.map((rpm) => ({
        // 下に液体を抜く管（なければタンクが満杯になって止まる。TP-JAM-DRAIN）
        cells: [
          ...BELT,
          { pos: [1, 1, 4] as Vec3, state: s },
          { pos: [7, 1, 4] as Vec3, state: s },
          { pos: [1, 0, 4] as Vec3, state: DRAIN_OUTLET },
          { pos: [7, 0, 4] as Vec3, state: DRAIN_OUTLET },
          depot([0, 1, 4]),
          depot([8, 1, 4]),
        ],
        items: beltLine(rpm, 'minecraft:potion').items,
        sources: beltLine(rpm, 'minecraft:potion').sources,
      })),
  },
  {
    name: '石臼（取り出すファンネル）',
    ids: ['create:millstone'],
    holds: true,
    build: (s) => [
      join(cells({ pos: [4, 2, 4], state: s }, extractor([5, 2, 4], 'east'), hopper([5, 1, 4])), items('minecraft:wheat', [4, 2, 4]), source([4, 2, 4])),
    ],
  },
  {
    name: '粉砕ホイールの組（下にデポ）',
    ids: ['create:crushing_wheel', 'create:crushing_wheel_controller'],
    holds: true,
    build: (s) => {
      const wheel = s.id.path === 'crushing_wheel' ? s : state('create:crushing_wheel', { axis: 'z' })
      const controller = s.id.path === 'crushing_wheel_controller' ? s : state('create:crushing_wheel_controller', { facing: 'down', valid: 'true' })
      return [
        join(
          cells({ pos: [3, 2, 4], state: wheel }, { pos: [5, 2, 4], state: wheel }, { pos: [4, 2, 4], state: controller }, depot([4, 1, 4])),
          items('minecraft:gravel', [4, 2, 4]),
          // 2つのホイールは内向きに回す（西のホイールが負。TP-CRUSHING-FACING）
          source([3, 2, 4], -RPM),
          source([5, 2, 4], RPM),
        ),
      ]
    },
  },
  {
    name: 'ソー（まわりにデポ）',
    ids: ['create:mechanical_saw'],
    holds: true,
    build: (s) =>
      BOTH.map((rpm) =>
        join(
          cells({ pos: [4, 2, 4], state: s }, depot([3, 2, 4]), depot([5, 2, 4]), depot([4, 2, 3]), depot([4, 2, 5])),
          items('minecraft:oak_log', [4, 2, 4]),
          source([4, 2, 4], rpm),
        ),
      ),
  },
  {
    name: '機械アーム（デポからデポへ、デポからプレスの下のデポへ）',
    ids: ['create:mechanical_arm'],
    fixed: ['create:depot'],
    holds: true,
    build: (s) => [
      join(
        cells({ pos: [4, 1, 4], state: s, nbt: armNbt([-2, 0, 0], [2, 0, 0]) }, { pos: [2, 1, 4], state: DEPOT }, { pos: [6, 1, 4], state: DEPOT }),
        items('minecraft:cobblestone', [2, 1, 4]),
        source([4, 1, 4]),
      ),
      join(
        cells(
          { pos: [4, 1, 4], state: s, nbt: armNbt([0, 0, -2], [0, 0, 2]) },
          { pos: [4, 1, 2], state: DEPOT },
          { pos: [4, 1, 6], state: DEPOT },
          { pos: [4, 3, 6], state: state('create:mechanical_press', { facing: 'east' }) },
          extractor([5, 1, 6], 'east'),
          hopper([5, 0, 6]),
        ),
        items('minecraft:iron_ingot', [4, 1, 2]),
        source([4, 1, 4]),
        source([4, 3, 6]),
      ),
    ],
  },
  {
    name: '扇風機（6つの向きに、水・デポ・取り出すファンネル）',
    ids: ['create:encased_fan'],
    fixed: ['create:depot'],
    holds: true,
    mirrorKeepsFacingSpeed:
      '扇風機の押す・引くは、回転数を facing の向きから見た符号だけで決まる（EncasedFanBlockEntity.getAirFlowDirection。羽根の左右の形はない）。反転して回る向きが逆になると、ゲームでも押す・引くが入れ替わる',
    build: (s) => {
      const fan = s.id.path === 'encased_fan' ? s : state('create:encased_fan', { facing: 'east' })
      const c: Vec3 = [4, 3, 4]
      const parts: Cell[] = [{ pos: c, state: fan }]
      const depots: Vec3[] = []
      for (const d of ['east', 'west', 'north', 'south', 'up', 'down'] as const) {
        const v = directionVector(d)
        const depot = addVec3(c, [v[0] * 2, v[1] * 2, v[2] * 2])
        const side: Direction = d === 'up' || d === 'down' ? 'east' : clockwise(d)
        const funnel = addVec3(depot, directionVector(side))
        parts.push({ pos: addVec3(c, v), state: WATER }, { pos: depot, state: DEPOT }, extractor(funnel, side), hopper(addVec3(funnel, [0, -1, 0])))
        depots.push(depot)
      }
      return BOTH.map((rpm) => join(cells(...parts), items('minecraft:gravel', ...depots), source(c, rpm)))
    },
  },
]

// ---- 変換 ----

const BOX = { min: [0, 0, 0] as Vec3, max: [SIZE[0] - 1, SIZE[1] - 1, SIZE[2] - 1] as Vec3 }

/**
 * 置き方ごとまわす・反転する。ブロックの状態と生データの中の相対位置も変え、動力源の回転数は同じ向きに回るよう符号を合わせる。
 * keepFacingSpeed なら、反転でも回る向きを逆にしない（LayoutDef.mirrorKeepsFacingSpeed）
 */
export function transformLayout(l: Layout, t: BlockTransform, keepFacingSpeed = false): Layout {
  const flip = keepFacingSpeed && t.mirror !== 'none' ? -1 : 1
  const at = new Map(l.cells.map((c) => [c.pos.join(','), c.state]))
  return {
    cells: l.cells.map((c) => {
      const pos = transformPos(t, c.pos)
      const moved = transformCreateState(c.state, t) ?? c.state
      const be = c.nbt ? (transformCreateBlockEntity(c.state, c.nbt, t, c.pos, pos, BOX)?.nbt ?? c.nbt) : undefined
      return { pos, state: moved, ...(be ? { nbt: be } : {}) }
    }),
    items: l.items.map((p) => ({ ...p, pos: transformPos(t, p.pos) })),
    sources: l.sources.map((p) => ({ pos: transformPos(t, p.pos), rpm: p.rpm * rpmSign(at.get(p.pos.join(','))!, t) * flip })),
  }
}
