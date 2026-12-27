// 試験台：機械アームの渡す先の選び方と、燃料・グロウストーンを入れる動き（#376）。画面なしのサーバーで比べる。
// 規則は docs/create-throughput.md の `TP-BLOCK-ARM`・`TP-ARM-SELECT`・`TP-BLOCK-BLAZE-BURNER`・`TP-BLOCK-RESPAWN-ANCHOR`。

import { nbt } from '../../../../src/domain/nbt'
import type { Vec3 } from '../../../../src/domain/vec3'
import type { BlueprintFixture } from '../../blueprintFixture'
import { expectRpm, itemInput, motor, rig, type TestRig, W } from '../rigHelpers'
import { barrel, hopper } from './containers'
import { burner, mixer } from './processing'

type PointMode = 'TAKE' | 'DEPOSIT'
type Point = readonly [at: Vec3, mode: PointMode, type: string]

/** 機械アーム (2,1,z)。東の小歯車を、上を向いたモーターが回す。select は選び方（0 順番、1 必ず順番、2 最初を優先） */
export function arm(fx: BlueprintFixture, z: number, select: number, points: readonly Point[]): void {
  const at: Vec3 = [2, 1, z]
  const list = points.map(([p, mode, type]) =>
    nbt.compound({
      Type: nbt.string(type),
      Pos: nbt.compound({ X: nbt.int(p[0] - at[0]), Y: nbt.int(p[1] - at[1]), Z: nbt.int(p[2] - at[2]) }),
      Mode: nbt.string(mode),
    }),
  )
  fx.place([3, 0, z], 'create:creative_motor', { facing: 'up' }, motor(128))
    .place([3, 1, z], 'create:cogwheel', { axis: 'y', ...W })
    .place(at, 'create:mechanical_arm', { ceiling: 'false' }, nbt.compound({ id: nbt.string('create:mechanical_arm'), InteractionPoints: nbt.list('compound', list), ScrollValue: nbt.int(select), Powered: nbt.byte(0) }))
    .place(takeAt(z), 'create:depot', W)
}

const takeAt = (z: number): Vec3 => [1, 1, z]
const northOf = (z: number): Vec3 => [2, 1, z - 1]
const southOf = (z: number): Vec3 => [2, 1, z + 1]

/** 上を向いて、真下のチェストに入れるファンネル pos */
function funnelChest(fx: BlueprintFixture, [x, y, z]: Vec3): void {
  fx.place([x, y - 1, z], 'minecraft:chest', { facing: 'east', type: 'single', ...W }).place([x, y, z], 'create:andesite_funnel', { facing: 'up', extracting: 'false', powered: 'false', ...W })
}

const FUNNEL = 'create:funnel'
const ANCHOR = 'create:respawn_anchor'

interface Column {
  readonly z: number
  readonly label: string
  readonly item: string
  readonly select: number
  /** 北の点。リスポーンアンカーでなければ、チェストの上のファンネル */
  readonly north?: 'anchor'
}

const COLUMNS: readonly Column[] = [
  { z: 2, label: '最初を優先', item: 'minecraft:cobblestone', select: 2 },
  { z: 8, label: '順番', item: 'minecraft:cobblestone', select: 0 },
  { z: 14, label: '必ず順番', item: 'minecraft:cobblestone', select: 1 },
  { z: 20, label: 'リスポーンアンカーにグロウストーン', item: 'minecraft:glowstone', select: 2, north: 'anchor' },
  { z: 26, label: 'リスポーンアンカーに丸石', item: 'minecraft:cobblestone', select: 2, north: 'anchor' },
  { z: 32, label: '順番で、アンカーは丸石を受け取らない', item: 'minecraft:cobblestone', select: 0, north: 'anchor' },
  { z: 38, label: '必ず順番で、アンカーは丸石を受け取らない', item: 'minecraft:cobblestone', select: 1, north: 'anchor' },
]

/** 列ごとに、西のデポから取り、北の点・南の点の順に置く */
function selectRig(): BlueprintFixture {
  const fx = rig().size([5, 3, 41])
  for (const { z, select, north } of COLUMNS) {
    if (north) fx.place(northOf(z), 'minecraft:respawn_anchor', { charges: '0' })
    else funnelChest(fx, northOf(z))
    funnelChest(fx, southOf(z))
    arm(fx, z, select, [
      [takeAt(z), 'TAKE', 'create:depot'],
      [northOf(z), 'DEPOSIT', north ? ANCHOR : FUNNEL],
      [southOf(z), 'DEPOSIT', FUNNEL],
    ])
  }
  return fx
}

const FUELS: readonly { readonly z: number; readonly fuel: string; readonly item: string }[] = [
  { z: 1, fuel: 'minecraft:coal', item: 'create:bar_of_chocolate' },
  { z: 9, fuel: 'create:blaze_cake', item: 'minecraft:cobblestone' },
]

/** くすぶるバーナー (1,0,z) とベイスンとミキサー。3つ南の機械アームが、デポの燃料をバーナーに入れる */
function fuelRig(): BlueprintFixture {
  const fx = rig().size([5, 5, 14])
  for (const { z } of FUELS) {
    mixer(burner(fx, [1, 0, z], 'smouldering'), z)
    arm(fx, z + 3, 0, [
      [takeAt(z + 3), 'TAKE', 'create:depot'],
      [[1, 0, z], 'DEPOSIT', 'create:blaze_burner'],
    ])
  }
  return fx
}

/** 石臼で2つの物（1つ目が赤、2つ目が緑の染料。rigRecipes.ts）ができる物を挽き、アームが、フィルターの付いたファンネルへ置く */
const FIRSTS: readonly { readonly z: number; readonly label: string; readonly filters: readonly string[] }[] = [
  { z: 2, label: '置く先は1つ目の物だけ', filters: ['minecraft:red_dye'] },
  { z: 8, label: '置く先は2つ目の物だけ', filters: ['minecraft:green_dye'] },
  { z: 14, label: '置く先は1つ目の物と2つ目の物', filters: ['minecraft:green_dye', 'minecraft:red_dye'] },
]

function firstItemRig(): BlueprintFixture {
  const fx = rig().size([5, 4, 17])
  for (const { z, filters } of FIRSTS) {
    const sides = [northOf(z), southOf(z)].slice(0, filters.length)
    arm(fx, z, 0, [[takeAt(z), 'TAKE', 'create:millstone'], ...sides.map((p): Point => [p, 'DEPOSIT', FUNNEL])])
    sides.forEach((p, i) => {
      barrel(fx, [p[0], p[1] - 1, p[2]])
      const filter = nbt.compound({ id: nbt.string(filters[i]!), Count: nbt.byte(1) })
      fx.place(p, 'create:brass_funnel', { facing: 'up', extracting: 'false', powered: 'false', ...W }, nbt.compound({ id: nbt.string('create:funnel'), Filter: filter, FilterAmount: nbt.int(64) }))
    })
    fx.place(takeAt(z), 'create:millstone', {}).place([1, 0, z], 'create:creative_motor', { facing: 'up' }, motor(128))
    hopper(fx, [1, 2, z])
  }
  return fx
}

export const ARM_RIGS: readonly TestRig[] = [
  {
    id: 'arm-1-select',
    issue: 376,
    title: '機械アーム：渡す先の選び方と、リスポーンアンカーに入れる物',
    rules: ['TP-BLOCK-ARM', 'TP-ARM-SELECT', 'TP-BLOCK-RESPAWN-ANCHOR'],
    build: selectRig,
    // リスポーンアンカーは4個でいっぱいになるので、1個ずつ落とす
    dropCount: 1,
    ports: COLUMNS.map(({ z, item }) => ({ ...itemInput(takeAt(z), item, 0.1), id: `depot-${z}` })),
    steps: ['デポに物を1個ずつ置く（4列目はグロウストーン、ほかは丸石）', '1列目は北のチェストだけ、2・3列目は両方のチェスト、5・6列目は南のチェストに入り、4列目はリスポーンアンカーに入るかを見る', '7列目は、アームが丸石を持ったまま動かず、チェストが空のままかを見る'],
    watch: COLUMNS.map(({ z, label }) => ({ pos: takeAt(z), label })),
    check: () => [],
  },
  {
    id: 'arm-2-burner-fuel',
    issue: 376,
    title: '機械アーム：燃料をブレイズバーナーに入れると、上のベイスンが熱くなる',
    rules: ['TP-BLOCK-BLAZE-BURNER', 'TP-BURNER-FED'],
    build: fuelRig,
    ports: FUELS.flatMap(({ z, fuel, item }) => [
      { ...itemInput(takeAt(z + 3), fuel, 0.1), id: `fuel-${z}` },
      { ...itemInput([1, 1, z], item, 0.1), id: `basin-${z}` },
    ]),
    steps: ['デポに、1列目は石炭、2列目はブレイズケーキを置く', 'ベイスンに、1列目は板チョコ、2列目は丸石を入れる', '1列目はチョコレートの液体、2列目は溶岩ができるかを見る'],
    watch: FUELS.map(({ z, fuel }) => ({ pos: [1, 1, z] as Vec3, label: `燃料は ${fuel}` })),
    check: () => [],
  },
  {
    id: 'arm-3-first-item',
    issue: 376,
    title: '機械アーム：Fabric では、入れ物の最初の物を置けないと、次の物も取らない',
    rules: ['TP-ARM-FIRST-ITEM'],
    build: firstItemRig,
    ports: FIRSTS.map(({ z }) => ({ ...itemInput([1, 2, z], 'minecraft:conduit', 0.1), id: `mill-${z}` })),
    steps: ['石臼の上のホッパーにコンジットを入れる', '1列目の樽に赤の染料、3列目の樽に緑と赤の染料が入るかを見る', '2列目の樽は、Fabric では空のまま、NeoForge では緑の染料が入るかを見る'],
    watch: FIRSTS.map(({ z, label }) => ({ pos: takeAt(z), label })),
    check: (r) => FIRSTS.flatMap(({ z }) => expectRpm(r, takeAt(z), 128)),
  },
]
