// 試験台：機械がどのレシピを使うか（#376）。画面なしのサーバーで比べる。
// 規則は docs/create-throughput.md の `TP-BASIN-CRAFTING`・`TP-BASIN-ORDER`・`TP-BASIN-FLUID`・`TP-CRUSHING-MILLING`・`TP-SAW-STONECUTTING`・`TP-DEPLOYER-RECIPE`・`TP-CRAFTER-GRID`。

import type { VirtualPort } from '../../../../src/calc/virtualPort'
import { nbt, type RawNbt } from '../../../../src/domain/nbt'
import type { Vec3 } from '../../../../src/domain/vec3'
import type { BlueprintFixture } from '../../blueprintFixture'
import { expectRpm, handInventory, itemInput, motor, rig, type TestRig, W } from '../rigHelpers'
import { waterSource } from './jamsFluids'

const input = (id: string, pos: Vec3, item: string): VirtualPort => ({ ...itemInput(pos, item, 0.1), id })
const stack = (item: string): RawNbt => nbt.compound({ id: nbt.string(item), Count: nbt.byte(1) })
const store = (id: string): RawNbt => nbt.compound({ id: nbt.string(id), Items: nbt.list('compound') })

/** ベイスン (1,1,z) と、2段上のミキサーかプレス。どちらも (2,2,z) か (0,3,z) のモーター（128 RPM）で回す */
function basin(fx: BlueprintFixture, z: number, machine: 'mixer' | 'press'): BlueprintFixture {
  fx.place([1, 1, z], 'create:basin', { facing: 'down' })
  if (machine === 'press') return fx.place([1, 3, z], 'create:mechanical_press', { facing: 'east' }).place([0, 3, z], 'create:creative_motor', { facing: 'east' }, motor(128))
  return fx
    .place([2, 2, z], 'create:creative_motor', { facing: 'up' }, motor(128))
    .place([2, 3, z], 'create:cogwheel', { axis: 'y', ...W })
    .place([1, 3, z], 'create:mechanical_mixer', {})
}

const BASINS: readonly { readonly z: number; readonly machine: 'mixer' | 'press'; readonly items: readonly string[] }[] = [
  // 作業台の形のないレシピ
  { z: 1, machine: 'mixer', items: ['minecraft:flint', 'minecraft:iron_ingot'] },
  // 作業台の 2×2 のレシピ
  { z: 5, machine: 'press', items: ['minecraft:clay_ball'] },
  // ミキサーは 2×2 のレシピを使わない
  { z: 9, machine: 'mixer', items: ['minecraft:snowball'] },
  // ファイヤーチャージ（材料3つ）とマグマクリーム（材料2つ）の両方がそろう
  { z: 13, machine: 'mixer', items: ['minecraft:blaze_powder', 'minecraft:gunpowder', 'minecraft:coal', 'minecraft:slime_ball'] },
]

function basinRecipeRig(): BlueprintFixture {
  const fx = rig().size([4, 5, 15])
  for (const { z, machine } of BASINS) basin(fx, z, machine)
  return fx
}

/** 小麦粉を入れるミキサー2つ。北 (z=1) は回っているポンプが水を送り、南 (z=8) は水がない */
function basinWaterRig(): BlueprintFixture {
  const fx = rig().size([4, 5, 10])
  basin(basin(fx, 1, 'mixer'), 8, 'mixer')
    .place([1, 1, 2], 'create:mechanical_pump', { facing: 'north', ...W })
    .place([2, 1, 2], 'create:cogwheel', { axis: 'z', ...W })
    .place([2, 1, 1], 'create:creative_motor', { facing: 'south' }, motor(64))
  // 水源のまわりのガラスのうち、管の通る北だけを管に置き換える
  return waterSource(fx, [1, 1, 4])
    .place([0, 1, 4], 'minecraft:glass', {})
    .place([1, 1, 3], 'create:fluid_pipe', { north: 'true', south: 'true', east: 'false', west: 'false', up: 'false', down: 'false', ...W })
}

/** 粉砕のレシピがなく、石臼のレシピがある物を、内向きの粉砕ホイールに入れる */
function crushingMillingRig(): BlueprintFixture {
  return rig()
    .size([5, 3, 3])
    .place([1, 1, 0], 'create:creative_motor', { facing: 'south' }, motor(-128))
    .place([3, 1, 0], 'create:creative_motor', { facing: 'south' }, motor(128))
    .place([1, 1, 1], 'create:crushing_wheel', { axis: 'z' })
    .place([2, 1, 1], 'create:crushing_wheel_controller', { facing: 'down', valid: 'true' })
    .place([3, 1, 1], 'create:crushing_wheel', { axis: 'z' })
    .place([2, 0, 1], 'create:depot', W)
}

/** 上を向いたソー。フィルターは石レンガ。東西にデポ */
function sawStoneRig(): BlueprintFixture {
  const saw = nbt.compound({ id: nbt.string('create:saw'), Filter: stack('minecraft:stone_bricks'), FilterAmount: nbt.int(64), RecipeIndex: nbt.int(0) })
  return rig()
    .size([5, 3, 3])
    .place([2, 1, 0], 'create:creative_motor', { facing: 'south' }, motor(64))
    .place([2, 1, 1], 'create:mechanical_saw', { facing: 'up', axis_along_first: 'false', flipped: 'false' }, saw)
    .place([1, 1, 1], 'create:depot', W)
    .place([3, 1, 1], 'create:depot', W)
}

const DEPLOYERS: readonly { readonly z: number; readonly held: string; readonly item: string; readonly mode?: 'PUNCH' }[] = [
  { z: 1, held: 'create:andesite_alloy', item: 'minecraft:stripped_oak_log' },
  { z: 5, held: 'minecraft:oak_planks', item: 'create:shaft' },
  { z: 9, held: 'minecraft:stone', item: 'create:shaft' },
  // 紙やすりで磨く
  { z: 13, held: 'create:sand_paper', item: 'create:rose_quartz' },
  // 1列目と同じ組で、叩く設定
  { z: 17, held: 'create:andesite_alloy', item: 'minecraft:stripped_oak_log', mode: 'PUNCH' },
]

/** デポの2段上のデプロイヤー。手に物を1個持つ */
function deployerRecipeRig(): BlueprintFixture {
  const fx = rig().size([3, 5, 19])
  for (const { z, held, mode = 'USE' } of DEPLOYERS) {
    const data = nbt.compound({ id: nbt.string('create:deployer'), Mode: nbt.string(mode), Powered: nbt.byte(0), HeldItem: stack(held), Inventory: handInventory(held) })
    fx.place([1, 1, z], 'create:depot', W)
      .place([1, 3, z], 'create:deployer', { facing: 'down', axis_along_first: 'false' }, data)
      .place([1, 3, z - 1], 'create:creative_motor', { facing: 'south' }, motor(64))
  }
  return fx
}

/** 北を向いた横並びのクラフター2台。東 (2,1,1) → 西 (1,1,1) → 下のチェスト。材料は南のホッパーから入る */
function crafterRowRig(): BlueprintFixture {
  return rig()
    .size([4, 4, 4])
    .place([1, 1, 1], 'create:mechanical_crafter', { facing: 'north', pointing: 'down', ...W })
    .place([2, 1, 1], 'create:mechanical_crafter', { facing: 'north', pointing: 'right', ...W })
    .place([1, 2, 1], 'create:cogwheel', { axis: 'z', ...W })
    .place([1, 2, 0], 'create:creative_motor', { facing: 'south' }, motor(128))
    .place([1, 1, 2], 'minecraft:hopper', { facing: 'north', enabled: 'true' }, store('minecraft:hopper'))
    .place([2, 1, 2], 'minecraft:hopper', { facing: 'north', enabled: 'true' }, store('minecraft:hopper'))
    .place([1, 0, 1], 'minecraft:chest', { facing: 'north', type: 'single', ...W }, store('minecraft:chest'))
}

export const RECIPE_RIGS: readonly TestRig[] = [
  {
    id: 'recipe-1-basin-crafting',
    issue: 376,
    title: 'ベイスン：作業台のレシピも使い、材料の多いレシピを先に使う',
    rules: ['TP-BASIN-CRAFTING', 'TP-BASIN-ORDER', 'TP-BASIN-SUPPLIED'],
    build: basinRecipeRig,
    ports: BASINS.flatMap(({ z, items }) => items.map((item) => input(`${item}-${z}`, [1, 1, z], item))),
    dropCount: 4,
    steps: [
      '1列目のミキサーに火打石と鉄のインゴット、2列目のプレスに粘土玉、3列目のミキサーに雪玉を、4個ずつ入れる',
      '1列目は火打石と打ち金、2列目は粘土になり、3列目は変わらないかを見る',
      '4列目のミキサーに、ブレイズパウダー・火薬・石炭・スライムボールを4個ずつ入れる。ファイヤーチャージだけができるかを見る',
    ],
    watch: BASINS.map(({ z }, i) => ({ pos: [1, 1, z] as Vec3, label: `${i + 1}列目のベイスン` })),
    check: (r) => BASINS.flatMap(({ z, machine }) => expectRpm(r, [1, 3, z], machine === 'press' ? 128 : -128)),
  },
  {
    id: 'recipe-2-basin-water',
    issue: 376,
    title: 'ベイスン：水の要るレシピは、ポンプが水を送るときだけ混ぜる',
    rules: ['TP-BASIN-FLUID'],
    build: basinWaterRig,
    // 2種類の物が届くと、届く物だけでそろうレシピだけを見る（TP-BASIN-SUPPLIED）。鞍はどのレシピの材料でもない
    ports: [1, 8].flatMap((z) => ['create:wheat_flour', 'minecraft:saddle'].map((item) => input(`${item}-${z}`, [1, 1, z], item))),
    steps: ['2つのベイスンに小麦粉と、レシピの材料でない鞍を入れる', '北のベイスン（ポンプが水を送る）だけ、生地ができるかを見る'],
    watch: [
      { pos: [1, 1, 1], label: '北のベイスン' },
      { pos: [1, 1, 8], label: '南のベイスン' },
    ],
    check: (r) => [...expectRpm(r, [1, 3, 1], -128), ...expectRpm(r, [1, 1, 2], -64)],
  },
  {
    id: 'recipe-3-crushing-milling',
    issue: 376,
    title: '粉砕ホイール：粉砕のレシピがない物は、石臼のレシピで砕く',
    rules: ['TP-CRUSHING-MILLING'],
    build: crushingMillingRig,
    ports: [input('clay', [2, 1, 1], 'minecraft:clay')],
    steps: ['粉砕ホイールの間に粘土を落とす', '下のデポに粘土玉が出るかを見る'],
    watch: [{ pos: [2, 1, 1], label: '粉砕ホイールの中心' }],
    check: (r) => expectRpm(r, [1, 1, 1], -128),
  },
  {
    id: 'recipe-4-saw-stonecutting',
    issue: 376,
    title: 'ソー：石切台のレシピも使い、フィルターに合う物を作る',
    rules: ['TP-SAW-STONECUTTING', 'TP-SAW-FILTER', 'TP-RECIPE-STONECUTTING'],
    build: sawStoneRig,
    ports: [input('stone', [2, 1, 1], 'minecraft:stone')],
    steps: ['ソーのフィルターが石レンガになっているかを見る', 'ソーの上に石を落とす。石レンガになって、西か東のデポに出るかを見る'],
    watch: [{ pos: [2, 1, 1], label: 'ソー' }],
    check: (r) => expectRpm(r, [2, 1, 1], 64),
  },
  {
    id: 'recipe-5-deployer',
    issue: 376,
    title: 'デプロイヤー：下の物と手の物の両方が合うレシピだけを使う',
    rules: ['TP-DEPLOYER-RECIPE', 'TP-JAM-DEPLOYER'],
    build: deployerRecipeRig,
    ports: DEPLOYERS.map(({ z, item }) => input(`deployer-${z}`, [1, 1, z], item)),
    steps: [
      '1列目のデポに皮をはいだオークの原木を置く（手は安山岩の合金）。安山岩のケーシングになるかを見る',
      '2列目のデポにシャフトを置く（手はオークの板材）。歯車になるかを見る',
      '3列目のデポにシャフトを置く（手は石）。変わらないかを見る',
      '4列目のデポにローズクォーツを置く（手は紙やすり）。磨かれたローズクォーツになるかを見る',
      '5列目のデポに皮をはいだオークの原木を置く（手は安山岩の合金、叩く設定）。変わらないかを見る',
    ],
    watch: DEPLOYERS.map(({ z }, i) => ({ pos: [1, 1, z] as Vec3, label: `${i + 1}列目のデポ` })),
    check: (r) => DEPLOYERS.flatMap(({ z }) => expectRpm(r, [1, 3, z], 64)),
  },
  {
    id: 'recipe-6-crafter-row',
    issue: 376,
    title: 'メカニカルクラフター：横に並べた板材2枚は、棒でなく感圧板になる',
    rules: ['TP-CRAFTER-GRID', 'TP-CRAFTER-RECIPE'],
    build: crafterRowRig,
    ports: [input('plank-west', [1, 1, 2], 'minecraft:oak_planks'), input('plank-east', [2, 1, 2], 'minecraft:oak_planks')],
    steps: ['2つのホッパーにオークの板材を入れる', '下のチェストにオークの感圧板が入るかを見る'],
    watch: [{ pos: [1, 1, 1], label: '西のクラフター' }],
    check: (r) => expectRpm(r, [1, 1, 1], -128),
  },
]
