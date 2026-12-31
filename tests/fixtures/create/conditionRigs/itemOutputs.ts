// 試験台：機械が出す物と、入れ物・トンネルの受け渡し（#376）。画面なしのサーバーで比べる。
// 規則は docs/create-throughput.md の `TP-RECEIVE-THROW`・`TP-HOPPER`・`TP-CHUTE-PULL`・`TP-BLOCK-MILLSTONE`・`TP-BLOCK-BASIN`・`TP-BLOCK-ARM-BELT`・`TP-*-TUNNEL*`。

import { nbt, type NbtTag, type RawNbt } from '../../../../src/domain/nbt'
import type { Vec3 } from '../../../../src/domain/vec3'
import type { BlueprintFixture } from '../../blueprintFixture'
import { itemInput, motor, rig, type TestRig, W } from '../rigHelpers'
import { arm } from './arms'
import { barrel, hopper } from './containers'
import { beltLine } from './itemReceive'
import { mixer } from './processing'

const input = (id: string, pos: Vec3, item: string) => ({ ...itemInput(pos, item, 0.1), id })
const chest = (fx: BlueprintFixture, pos: Vec3) => fx.place(pos, 'minecraft:chest', { facing: 'north', type: 'single', ...W })

const TARGETS = ['depot', 'hopper', 'chest', 'locked'] as const

/** 真下のレッドストーンブロックで止めた、東を向いたホッパー */
function lockedHopper(fx: BlueprintFixture, pos: Vec3): BlueprintFixture {
  return hopper(fx, pos, 'east').place(pos, 'minecraft:hopper', { facing: 'east', enabled: 'false' }).place([pos[0], pos[1] - 1, pos[2]], 'minecraft:redstone_block', {})
}

function target(fx: BlueprintFixture, pos: Vec3, kind: (typeof TARGETS)[number]): void {
  if (kind === 'depot') fx.place(pos, 'create:depot', W)
  else if (kind === 'chest') chest(fx, pos)
  else if (kind === 'locked') lockedHopper(fx, pos)
  else barrel(hopper(fx, pos), [pos[0], pos[1] - 1, pos[2]])
}

const SAW_Z = [1, 5, 9, 13] as const
const CRUSH_Z = [17, 22, 27] as const

/** 北の4列は東へ出すソー (2,2,z)、南の3列は粉砕ホイールの中心 (2,2,z)。出す先は、デポ・ホッパー・チェスト・信号の入ったホッパーの順 */
function throwRig(): BlueprintFixture {
  const fx = rig().size([5, 4, 29])
  SAW_Z.forEach((z, i) => {
    fx.place([2, 2, z - 1], 'create:creative_motor', { facing: 'south' }, motor(64)).place([2, 2, z], 'create:mechanical_saw', { facing: 'up', axis_along_first: 'false', flipped: 'false' })
    target(fx, [3, 2, z], TARGETS[i]!)
  })
  CRUSH_Z.forEach((z, i) => {
    fx.place([1, 2, z - 1], 'create:creative_motor', { facing: 'south' }, motor(-128))
      .place([3, 2, z - 1], 'create:creative_motor', { facing: 'south' }, motor(128))
      .place([1, 2, z], 'create:crushing_wheel', { axis: 'z' })
      .place([2, 2, z], 'create:crushing_wheel_controller', { facing: 'down', valid: 'true' })
      .place([3, 2, z], 'create:crushing_wheel', { axis: 'z' })
    target(fx, [2, 1, z], TARGETS[i]!)
  })
  return fx
}

const STORES: readonly { readonly z: number; readonly label: string; readonly kind: 'hopper' | 'locked' | 'chute' | 'smart' }[] = [
  { z: 1, label: 'ホッパー', kind: 'hopper' },
  { z: 4, label: '信号の入ったホッパー', kind: 'locked' },
  { z: 7, label: 'シュート', kind: 'chute' },
  { z: 10, label: 'スマートシュート', kind: 'smart' },
]

/** チェスト (1,2,z) の下のブロックが物を取り出し、横か下の樽へ送る */
function storeRig(): BlueprintFixture {
  const fx = rig().size([3, 4, 12])
  for (const { z, kind } of STORES) {
    hopper(chest(fx, [1, 2, z]), [1, 3, z])
    if (kind === 'hopper') barrel(hopper(fx, [1, 1, z], 'east'), [2, 1, z])
    else if (kind === 'locked') barrel(lockedHopper(fx, [1, 1, z]), [2, 1, z])
    else if (kind === 'chute') barrel(fx.place([1, 1, z], 'create:chute', { facing: 'down', shape: 'normal', ...W }), [1, 0, z])
    else barrel(fx.place([1, 1, z], 'create:smart_chute', { powered: 'false', ...W }), [1, 0, z])
  }
  return fx
}

interface BasinColumn {
  readonly z: number
  readonly label: string
  /** 保存した出口の向き */
  readonly facing: string
  /** 東・南の下に置くブロック */
  readonly east?: 'depot' | 'chest'
  readonly south?: 'depot'
  /** 東の隣をふさぐブロック */
  readonly block?: string
  readonly mixer?: false
  readonly data?: RawNbt
}

const basinData = (preferred: string | null, disabled: readonly string[]): RawNbt =>
  nbt.compound({
    id: nbt.string('create:basin'),
    ...(preferred === null ? {} : { PreferredSpoutput: nbt.string(preferred) }),
    DisabledSpoutput: nbt.list('string', disabled.map((d) => nbt.string(d))),
  })

const BASINS: readonly BasinColumn[] = [
  { z: 1, label: '東の下にデポ', facing: 'east', east: 'depot' },
  { z: 5, label: '東の下にチェスト', facing: 'east', east: 'chest' },
  { z: 9, label: '出口なしで保存、東と南の下にデポ', facing: 'down', east: 'depot', south: 'depot' },
  { z: 13, label: '南を選んだ', facing: 'south', east: 'depot', south: 'depot', data: basinData('SOUTH', []) },
  { z: 17, label: '東を閉じた', facing: 'down', east: 'depot', data: basinData(null, ['EAST']) },
  { z: 21, label: '東の隣が石', facing: 'down', east: 'depot', block: 'minecraft:stone' },
  { z: 25, label: 'ミキサーなし', facing: 'east', east: 'depot', mixer: false },
]

/** ベイスン (1,1,z)。できた物を、隣のマスの下へ出す */
function basinRig(): BlueprintFixture {
  const fx = rig().size([4, 5, 28])
  for (const { z, facing, east, south, block, mixer: mixes = true, data } of BASINS) {
    if (mixes) {
      // ミキサーを回す小歯車の下は、ベイスンの出口なので空ける。上のモーターが回す
      mixer(fx, z).remove([2, 2, z]).place([2, 4, z], 'create:creative_motor', { facing: 'down' }, motor(-128))
    }
    fx.place([1, 1, z], 'create:basin', { facing }, data)
    if (east === 'depot') fx.place([2, 0, z], 'create:depot', W)
    else chest(fx, [2, 0, z])
    if (south) fx.place([1, 0, z + 1], 'create:depot', W)
    if (block) fx.place([2, 1, z], block, {})
  }
  return fx
}

/** 石臼2台。上のホッパーからと、西のホッパーから入れ、下のシュートから樽へ */
function millRig(): BlueprintFixture {
  const fx = rig().size([4, 4, 6])
  for (const z of [1, 4]) {
    barrel(fx.place([1, 1, z], 'create:chute', { facing: 'down', shape: 'normal', ...W }), [1, 0, z])
      .place([1, 2, z], 'create:millstone', {})
      .place([2, 2, z], 'create:cogwheel', { axis: 'y', ...W })
      .place([2, 1, z], 'create:creative_motor', { facing: 'up' }, motor(128))
  }
  return hopper(hopper(fx, [1, 3, 1]), [0, 2, 4], 'east')
}

const COBBLE = 'minecraft:cobblestone'
/** 南の横に口を開けた真鍮のトンネルの生データ。ゲームは Sides にある面のフィルターだけを読む（2 北・3 南・4 西・5 東） */
const tunnelData = (extra: Record<string, NbtTag>): RawNbt =>
  nbt.compound({
    id: nbt.string('create:brass_tunnel'),
    Sides: nbt.list('int', [3, 4, 5].map((d) => nbt.int(d))),
    Flaps: nbt.list('int', [nbt.int(3)]),
    ...extra,
  })

export const filterAt = (side: number, item: string): RawNbt =>
  tunnelData({ Filters: nbt.list('compound', [nbt.compound({ Side: nbt.int(side), Filter: nbt.compound({ id: nbt.string(item), Count: nbt.byte(1) }) })]) })

const ARM_BELTS: readonly { readonly z: number; readonly label: string; readonly stuck: boolean }[] = [
  { z: 2, label: '通る物を取る', stuck: false },
  { z: 10, label: 'トンネルの手前で止まった物を取る', stuck: true },
]

/**
 * 西から東へのベルト (1..5,1,z)。機械アーム (2,1,z+2) が2つ目の区間から取り、デポ (2,1,z+4) に置く。残りはベルトの先のデポへ。
 * stuck なら、次の区間のトンネルの入る口に、合わないフィルターを付ける
 */
function armBeltRig(): BlueprintFixture {
  const fx = rig().size([8, 3, 16])
  for (const { z, stuck } of ARM_BELTS) {
    beltLine(fx, z, 5, 64, stuck ? [3] : [])
    if (stuck) fx.place([3, 2, z], 'create:brass_tunnel', { axis: 'x', shape: 'straight' }, filterAt(4, 'minecraft:dirt'))
    arm(fx, z + 2, 0, [
      [[2, 1, z], 'TAKE', 'create:belt'],
      [[2, 1, z + 4], 'DEPOSIT', 'create:depot'],
    ])
    fx.remove([1, 1, z + 2]).place([2, 1, z + 4], 'create:depot', W).place([6, 1, z], 'create:depot', W)
  }
  return fx
}

const TUNNELS: readonly { readonly z: number; readonly label: string; readonly id: string; readonly data?: RawNbt }[] = [
  { z: 1, label: '真鍮、フィルターなし', id: 'create:brass_tunnel' },
  { z: 5, label: '真鍮、南の口のフィルターが土', id: 'create:brass_tunnel', data: filterAt(3, 'minecraft:dirt') },
  { z: 9, label: '真鍮、入る口のフィルターが土', id: 'create:brass_tunnel', data: filterAt(4, 'minecraft:dirt') },
  { z: 13, label: '安山岩', id: 'create:andesite_tunnel' },
]

/** 5区間のベルトの真ん中にトンネル。南の横と、ベルトの先に、デポか、下の樽へ入れるファンネル（デポはいっぱいになると受け取らない） */
function tunnelRig(columns: readonly { readonly z: number; readonly id: string; readonly data?: RawNbt }[], barrels = false): BlueprintFixture {
  const fx = rig().size([8, 4, columns.length * 4])
  for (const { z, id, data } of columns) {
    beltLine(fx, z, 5, 64, [3])
    fx.place([3, 2, z], id, { axis: 'x', shape: 't_left' }, data)
    for (const at of [[3, 1, z + 1], [6, 1, z]] as const) {
      if (barrels) barrel(fx, [at[0], 0, at[2]]).place(at, 'create:andesite_funnel', { facing: 'up', extracting: 'false', powered: 'false', ...W })
      else fx.place(at, 'create:depot', W)
    }
  }
  return fx
}

/** 真鍮のトンネルの分け方（ScrollValue）。5 のランダムは、物が少ないと片方だけに行くことがあるので比べない */
const SPLITS = ([[0, '分ける'], [1, '必ず分ける'], [2, '順番'], [3, '必ず順番'], [4, '近い方'], [6, 'そろえる']] as const).map(([mode, label], i) => ({
  z: 1 + i * 4,
  label,
  id: 'create:brass_tunnel',
  data: tunnelData({ ScrollValue: nbt.int(mode) }),
}))

/**
 * 横に並んでつながった真鍮のトンネル2つの組。北のベルトだけに物を流す。
 * 「分ける」だけを比べる：設計図を置くと、ゲームはつなぎ直した組の分け方を 0（分ける）に戻すことがある
 */
function tunnelGroupRig(): BlueprintFixture {
  const fx = rig().size([8, 4, 4])
  // 南のベルトを掛けると、北のベルトのモーターの場所が南のベルトの端になり、南のモーターが両方を回す
  for (const z of [1, 2]) beltLine(fx, z, 5, 64, [3])
  for (const z of [1, 2]) {
    fx.place([3, 2, z], 'create:brass_tunnel', { axis: 'x', shape: 'straight' })
    barrel(fx, [6, 0, z]).place([6, 1, z], 'create:andesite_funnel', { facing: 'up', extracting: 'false', powered: 'false', ...W })
  }
  return fx
}

export const ITEM_OUTPUT_RIGS: readonly TestRig[] = [
  {
    id: 'out-1-throw',
    issue: 376,
    title: 'ソーと粉砕ホイールが、できた物をデポ・ホッパー・チェストへ出す',
    rules: ['TP-RECEIVE-THROW', 'TP-BLOCK-SAW', 'TP-BLOCK-CRUSHING'],
    build: throwRig,
    dropCount: 1,
    ports: [...SAW_Z.map((z) => input(`saw-${z}`, [2, 2, z], 'minecraft:oak_log')), ...CRUSH_Z.map((z) => input(`crush-${z}`, [2, 2, z], 'minecraft:white_wool'))],
    steps: ['ソーにオークの原木、粉砕ホイールの間に白い羊毛を1個ずつ入れる', 'デポとホッパーには入り、チェストと信号の入ったホッパーには入らず上に落ちるかを見る'],
    watch: [...SAW_Z, ...CRUSH_Z].map((z, i) => ({ pos: [2, 2, z] as Vec3, label: `${i + 1}列目（${TARGETS[i % SAW_Z.length]}）` })),
    check: () => [],
  },
  {
    id: 'out-2-stores',
    issue: 376,
    title: 'ホッパー・シュート・スマートシュートが、上のチェストから取り出して樽へ送る',
    rules: ['TP-HOPPER', 'TP-CHUTE-PULL'],
    build: storeRig,
    ports: STORES.map(({ z }) => input(`chest-${z}`, [1, 3, z], COBBLE)),
    steps: ['4つのチェストの上のホッパーに丸石を入れる', '信号の入ったホッパーの列だけ、丸石がチェストに残るかを見る'],
    watch: STORES.map(({ z, label }) => ({ pos: [1, 2, z] as Vec3, label })),
    check: () => [],
  },
  {
    id: 'out-3-millstone',
    issue: 376,
    title: '石臼に上と横から入れて、下のシュートから出す',
    rules: ['TP-BLOCK-MILLSTONE'],
    build: millRig,
    ports: [input('mill-top', [1, 3, 1], 'minecraft:wheat'), input('mill-side', [0, 2, 4], 'minecraft:wheat')],
    steps: ['2つのホッパーに小麦を入れる', '石臼の下の樽に小麦粉が入るかを見る'],
    watch: [1, 4].map((z) => ({ pos: [1, 2, z] as Vec3, label: '石臼' })),
    check: () => [],
  },
  {
    id: 'out-6-basin-spout',
    issue: 376,
    title: 'ベイスンの出口の向き：周りのブロックと、手で選んだ・閉じた向きで決まる',
    rules: ['TP-BLOCK-BASIN', 'TP-BASIN-SPOUT'],
    build: basinRig,
    ports: BASINS.flatMap(({ z }) => ['minecraft:flint', 'minecraft:iron_ingot'].map((item) => input(`basin-${z}-${item}`, [1, 1, z], item))),
    steps: ['ベイスンに火打石と鉄のインゴットを入れる', '打ち金が、1・3列目は東、4列目は南のデポに入り、ほかの列はベイスンに残るかを見る'],
    watch: BASINS.map(({ z, label }) => ({ pos: [1, 1, z] as Vec3, label })),
    check: () => [],
  },
  {
    id: 'out-4-arm-belt',
    issue: 376,
    title: '機械アームが、ベルトの区間を通る物を取る',
    rules: ['TP-BLOCK-ARM-BELT'],
    build: armBeltRig,
    ports: ARM_BELTS.map(({ z }) => input(`belt-${z}`, [1, 1, z], COBBLE)),
    steps: ['2本のベルトの西の端に丸石を置く', '1列目はアームが取った丸石がデポに、取らなかった丸石がベルトの先のデポに入るかを見る', '2列目はトンネルの手前で止まった丸石を、アームが全部取るかを見る'],
    watch: ARM_BELTS.map(({ z, label }) => ({ pos: [2, 1, z + 2] as Vec3, label })),
    check: () => [],
  },
  {
    id: 'out-5-tunnels',
    issue: 376,
    title: 'トンネル：口のフィルターと、分け方',
    rules: ['TP-BRASS-TUNNEL-FILTER', 'TP-ANDESITE-TUNNEL'],
    build: () => tunnelRig(TUNNELS),
    ports: TUNNELS.map(({ z }) => input(`belt-${z}`, [1, 1, z], COBBLE)),
    steps: ['4本のベルトの西の端に丸石を置く', '1列目だけ南のデポにも入り、3列目はトンネルの手前で止まり、ほかはベルトの先のデポへ進むかを見る'],
    watch: TUNNELS.map(({ z, label }) => ({ pos: [3, 1, z] as Vec3, label })),
    check: () => [],
  },
  {
    id: 'out-7-tunnel-split',
    issue: 376,
    title: '真鍮のトンネルの分け方',
    rules: ['TP-BRASS-TUNNEL', 'TP-BRASS-TUNNEL-EXIT'],
    build: () => tunnelRig(SPLITS, true),
    dropCount: 4,
    ports: SPLITS.map(({ z }) => input(`belt-${z}`, [1, 1, z], COBBLE)),
    steps: ['6本のベルトの西の端に丸石を4個ずつ置く', '「近い方」と「そろえる」は南の樽だけ、ほかは南の樽とベルトの先の樽の両方に入るかを見る'],
    watch: SPLITS.map(({ z, label }) => ({ pos: [3, 1, z] as Vec3, label })),
    check: () => [],
  },
  {
    id: 'out-8-tunnel-group',
    issue: 376,
    title: '真鍮のトンネル：横に並んだトンネルの組で、隣のベルトにも分ける',
    rules: ['TP-BRASS-TUNNEL'],
    build: tunnelGroupRig,
    ports: [input('belt', [1, 1, 1], COBBLE)],
    steps: ['北のベルトの西の端に丸石を置く', '2本のベルトの先の樽の両方に入るかを見る'],
    watch: [{ pos: [3, 1, 1], label: '北のトンネルの下のベルト' }],
    check: () => [],
  },
]
