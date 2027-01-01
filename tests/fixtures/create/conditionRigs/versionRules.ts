// 試験台：Create 0.5.1 の途中（f と h の間）で変わった規則（#480・#482）。画面なしのサーバーで、0.5.1-f と 0.5.1-i を比べる。
// 規則は docs/create-throughput.md の `TP-VERSION`。リストフィルターの「NBT も比べる」は filters.ts、大釜は jamsFluids.ts。

import { planBeltConnection } from '../../../../src/calc/create/createBeltConnector'
import { nbt } from '../../../../src/domain/nbt'
import type { Vec3 } from '../../../../src/domain/vec3'
import type { BlueprintFixture } from '../../blueprintFixture'
import { expectRpm, handInventory, itemInput, motor, rig, type TestRig, W } from '../rigHelpers'
import { arm } from './arms'
import { barrel, hopper } from './containers'
import { burner } from './processing'

const input = (id: string, pos: Vec3, item: string) => ({ ...itemInput(pos, item, 0.1), id })
const LANTERNS = ['minecraft:lantern', 'minecraft:soul_lantern'] as const

/** 北の2列はデポの2段上の棒を持ったデプロイヤー、南の2列は燃料のないバーナーの風の中のデポ。どちらも1列目のレシピの ID が `_manual_only` で終わる */
function manualRig(): BlueprintFixture {
  const fx = rig().size([5, 5, 15])
  const held = nbt.compound({
    id: nbt.string('create:deployer'),
    Mode: nbt.string('USE'),
    State: nbt.string('WAITING'),
    Timer: nbt.int(0),
    Powered: nbt.byte(0),
    HeldItem: nbt.compound({ id: nbt.string('minecraft:stick'), Count: nbt.byte(1), count: nbt.int(1) }),
    Inventory: handInventory('minecraft:stick'),
  })
  for (const z of [1, 5]) {
    fx.place([1, 1, z], 'create:depot', W)
      .place([1, 3, z], 'create:deployer', { facing: 'down', axis_along_first: 'false' }, held)
      .place([1, 3, z + 1], 'create:creative_motor', { facing: 'north' }, motor(128))
  }
  for (const z of [9, 13]) {
    fx.place([0, 1, z], 'create:creative_motor', { facing: 'east' }, motor(64))
      .place([1, 1, z], 'create:encased_fan', { facing: 'east' })
      .place([3, 1, z], 'create:depot', W)
    burner(fx, [2, 1, z], 'smouldering')
  }
  return fx
}

/** 機械アーム (2,1,3) が、西のデポから取り、縦のベルト (2,1,1) を先に、南のファンネルを後に置く */
function verticalBeltRig(): BlueprintFixture {
  const fx = rig().size([5, 5, 6])
  const [low, high]: [Vec3, Vec3] = [[2, 0, 1], [2, 3, 1]]
  fx.place([2, 0, 2], 'create:creative_motor', { facing: 'north' }, motor(32))
    .place(low, 'create:shaft', { axis: 'z', ...W })
    .place(high, 'create:shaft', { axis: 'z', ...W })
  const plan = planBeltConnection(fx.toBlueprint(), low, high)
  if (plan === null || typeof plan === 'string') throw new Error(`ベルトを掛けられません：${plan}`)
  for (const s of plan.segments) fx.place(s.pos, s.after.state!, s.after.blockEntity ?? undefined)
  fx.place([2, 0, 4], 'minecraft:chest', { facing: 'east', type: 'single', ...W })
    .place([2, 1, 4], 'create:andesite_funnel', { facing: 'up', extracting: 'false', powered: 'false', ...W })
  arm(fx, 3, 2, [
    [[1, 1, 3], 'TAKE', 'create:depot'],
    [[2, 1, 1], 'DEPOSIT', 'create:belt'],
    [[2, 1, 4], 'DEPOSIT', 'create:funnel'],
  ])
  return fx
}

/** 2段上のミキサーで棒を作るベイスン (1,3,z) が、西の1段下のベイスン (0,2,z) へ出す。西のベイスンの下はホッパーと樽。フィルターは列ごとに違う */
const SPOUTS: readonly { readonly z: number; readonly filter: string }[] = [
  { z: 1, filter: 'minecraft:stick' },
  { z: 5, filter: 'minecraft:stone' },
]

function spoutRig(): BlueprintFixture {
  const fx = rig().size([4, 7, 7])
  for (const { z, filter } of SPOUTS) {
    fx.place([2, 4, z], 'create:creative_motor', { facing: 'up' }, motor(128))
      .place([2, 5, z], 'create:cogwheel', { axis: 'y', ...W })
      .place([1, 5, z], 'create:mechanical_mixer', {})
      .place([1, 3, z], 'create:basin', { facing: 'west' })
      .place([0, 2, z], 'create:basin', { facing: 'down' }, nbt.compound({ id: nbt.string('create:basin'), Filter: nbt.compound({ id: nbt.string(filter), Count: nbt.byte(1), count: nbt.int(1) }) }))
    barrel(hopper(fx, [0, 1, z]), [0, 0, z])
  }
  return fx
}

/** 2段上のミキサーで棒を作るベイスン (2,3,z) が、西の1段下のソー (1,2,z) へ出す。ソーは西のデポへ送る。フィルターは列ごとに違う */
function sawSpoutRig(): BlueprintFixture {
  const fx = rig().size([5, 7, 7])
  for (const { z, filter } of SPOUTS) {
    fx.place([3, 4, z], 'create:creative_motor', { facing: 'up' }, motor(128))
      .place([3, 5, z], 'create:cogwheel', { axis: 'y', ...W })
      .place([2, 5, z], 'create:mechanical_mixer', {})
      .place([2, 3, z], 'create:basin', { facing: 'west' })
      .place([1, 2, z - 1], 'create:creative_motor', { facing: 'south' }, motor(-64))
      .place([1, 2, z], 'create:mechanical_saw', { facing: 'up', axis_along_first: 'false', flipped: 'false' }, nbt.compound({ id: nbt.string('create:saw'), Filter: nbt.compound({ id: nbt.string(filter), Count: nbt.byte(1), count: nbt.int(1) }), FilterAmount: nbt.int(64), RecipeIndex: nbt.int(0) }))
      .place([0, 2, z], 'create:depot', W)
  }
  return fx
}

/** 焼く風の中のデポに置く物。1列目と3列目のレシピの ID が `_manual_only` で終わる */
const SMELTS = ['minecraft:observer', 'minecraft:dropper', 'minecraft:dispenser', 'minecraft:piston'] as const
/** 紙やすりを持つデプロイヤーの下のデポに置く物。1列目のレシピの ID が `_manual_only` で終わる */
const POLISHES = ['minecraft:barrel', 'minecraft:beehive'] as const
const smeltZ = (i: number): number => 1 + i * 4
const polishZ = (i: number): number => 17 + i * 4

function smeltPolishRig(): BlueprintFixture {
  const fx = rig().size([5, 5, 24])
  SMELTS.forEach((_, i) => {
    const z = smeltZ(i)
    fx.place([0, 1, z], 'create:creative_motor', { facing: 'east' }, motor(64))
      .place([1, 1, z], 'create:encased_fan', { facing: 'east' })
      .place([3, 1, z], 'create:depot', W)
    burner(fx, [2, 1, z], 'kindled')
  })
  const paper = nbt.compound({ id: nbt.string('create:sand_paper'), Count: nbt.byte(1), count: nbt.int(1) })
  const held = nbt.compound({ id: nbt.string('create:deployer'), Mode: nbt.string('USE'), Powered: nbt.byte(0), HeldItem: paper, Inventory: handInventory('create:sand_paper') })
  POLISHES.forEach((_, i) => {
    const z = polishZ(i)
    fx.place([1, 1, z], 'create:depot', W)
      .place([1, 3, z], 'create:deployer', { facing: 'down', axis_along_first: 'false' }, held)
      .place([1, 3, z + 1], 'create:creative_motor', { facing: 'north' }, motor(128))
  })
  return fx
}

/** 機械アーム (2,1,4) が、西のデポから取り、北の横向きのベルト (2,1,2) を先に、南のファンネルを後に置く */
function sidewaysBeltRig(): BlueprintFixture {
  const fx = rig().size([5, 4, 7])
  const [west, east]: [Vec3, Vec3] = [[1, 1, 2], [3, 1, 2]]
  fx.place([1, 0, 2], 'create:creative_motor', { facing: 'up' }, motor(32))
    .place(west, 'create:shaft', { axis: 'y', ...W })
    .place(east, 'create:shaft', { axis: 'y', ...W })
  const plan = planBeltConnection(fx.toBlueprint(), west, east)
  if (plan === null || typeof plan === 'string') throw new Error(`ベルトを掛けられません：${plan}`)
  for (const s of plan.segments) fx.place(s.pos, s.after.state!, s.after.blockEntity ?? undefined)
  fx.place([2, 0, 5], 'minecraft:chest', { facing: 'east', type: 'single', ...W })
    .place([2, 1, 5], 'create:andesite_funnel', { facing: 'up', extracting: 'false', powered: 'false', ...W })
  arm(fx, 4, 2, [
    [[1, 1, 4], 'TAKE', 'create:depot'],
    [[2, 1, 2], 'DEPOSIT', 'create:belt'],
    [[2, 1, 5], 'DEPOSIT', 'create:funnel'],
  ])
  return fx
}

export const VERSION_RULE_RIGS: readonly TestRig[] = [
  {
    id: 'version-1-manual-only',
    issue: 480,
    title: 'デプロイヤーと扇風機：ID が `_manual_only` で終わるレシピ',
    rules: ['TP-RECIPE-MANUAL-ONLY', 'TP-DEPLOYER-RECIPE', 'TP-FAN-RECIPE', 'TP-VERSION'],
    build: manualRig,
    ports: [
      ...[1, 5].map((z, i) => input(`deploy-${z}`, [1, 1, z], LANTERNS[i]!)),
      ...[9, 13].map((z, i) => input(`fan-${z}`, [3, 1, z], LANTERNS[i]!)),
    ],
    steps: [
      '北から順に、4つのデポにランタン・魂のランタン・ランタン・魂のランタンを置く',
      '2列目はレンガ、4列目は火打石になるかを見る',
      '1列目と3列目（ランタン）は、Create 0.5.1-f ではレンガと火打石になり、0.5.1-i では変わらないかを見る',
    ],
    watch: [...[1, 5].map((z) => ({ pos: [1, 1, z] as Vec3, label: `デプロイヤーの下のデポ（z=${z}）` })), ...[9, 13].map((z) => ({ pos: [3, 1, z] as Vec3, label: `風の中のデポ（z=${z}）` }))],
    check: (r) => [...[9, 13].flatMap((z) => expectRpm(r, [1, 1, z], 64))],
  },
  {
    id: 'version-2-arm-vertical-belt',
    issue: 480,
    title: '機械アーム：縦のベルトを置く点にする',
    rules: ['TP-ARM-POINT', 'TP-VERSION'],
    build: verticalBeltRig,
    ports: [input('depot', [1, 1, 3], 'minecraft:cobblestone')],
    steps: ['デポに丸石を1個置く', 'Create 0.5.1-f では縦のベルトに置き、0.5.1-i では南のチェストに入るかを見る'],
    watch: [{ pos: [1, 1, 3], label: 'デポ' }],
    check: (r) => expectRpm(r, [3, 1, 3], 128),
  },
  {
    id: 'version-3-basin-to-basin',
    issue: 480,
    title: 'ベイスンの出口：受け取るベイスンのフィルターに合わない物',
    rules: ['TP-BASIN-SPOUT', 'TP-BASIN-SPOUT-FILTER', 'TP-VERSION'],
    build: spoutRig,
    ports: SPOUTS.flatMap(({ z }) => ['minecraft:grindstone', 'minecraft:smoker'].map((item) => input(`${item}-${z}`, [1, 3, z], item))),
    dropCount: 4,
    steps: [
      '2つのミキサーの下のベイスンに、砥石と燻製器を入れる',
      '1列目（フィルターが棒）は、西の樽に棒が届くかを見る',
      '2列目（フィルターが石）は、Create 0.5.1-f では棒が出ず、0.5.1-i では西の樽に届くかを見る',
    ],
    watch: SPOUTS.map(({ z }, i) => ({ pos: [1, 3, z] as Vec3, label: `${i + 1}列目のミキサーの下のベイスン` })),
    check: (r) => SPOUTS.flatMap(({ z }) => expectRpm(r, [1, 5, z], -128)),
  },
  {
    id: 'version-5-basin-to-saw',
    issue: 482,
    title: 'ベイスンの出口：受け取るソーのフィルターに合わない物',
    rules: ['TP-BASIN-SPOUT', 'TP-BASIN-SPOUT-FILTER', 'TP-VERSION'],
    build: sawSpoutRig,
    ports: SPOUTS.flatMap(({ z }) => ['minecraft:grindstone', 'minecraft:smoker'].map((item) => input(`${item}-${z}`, [2, 3, z], item))),
    dropCount: 4,
    steps: [
      '2つのミキサーの下のベイスンに、砥石と燻製器を入れる',
      '1列目（ソーのフィルターが棒）は、西のデポに棒が届くかを見る',
      '2列目（ソーのフィルターが石）は、Create 0.5.1-f では棒が出ず、0.5.1-i では西のデポに届くかを見る',
    ],
    watch: SPOUTS.map(({ z }, i) => ({ pos: [2, 3, z] as Vec3, label: `${i + 1}列目のミキサーの下のベイスン` })),
    check: (r) => SPOUTS.flatMap(({ z }) => [...expectRpm(r, [2, 5, z], -128), ...expectRpm(r, [1, 2, z], -64)]),
  },
  {
    id: 'version-6-smelt-polish-manual-only',
    issue: 482,
    title: '扇風機の焼く風と、紙やすり：ID が `_manual_only` で終わるレシピ',
    rules: ['TP-RECIPE-MANUAL-ONLY', 'TP-DEPLOYER-RECIPE', 'TP-FAN-RECIPE', 'TP-VERSION'],
    build: smeltPolishRig,
    ports: [
      ...SMELTS.map((item, i) => input(`smelt-${i}`, [3, 1, smeltZ(i)], item)),
      ...POLISHES.map((item, i) => input(`polish-${i}`, [1, 1, polishZ(i)], item)),
    ],
    steps: [
      `北の4つのデポに ${SMELTS.join('・')}、南の2つのデポに ${POLISHES.join('・')} を置く`,
      '2・4列目は火打石、6列目はレンガになるかを見る',
      '1・3列目は、Create 0.5.1-f では火打石になり、0.5.1-i では焼けてなくなるかを見る。5列目は、0.5.1-f ではレンガになり、0.5.1-i では変わらないかを見る',
    ],
    watch: [
      ...SMELTS.map((item, i) => ({ pos: [3, 1, smeltZ(i)] as Vec3, label: `風の中のデポ（${item}）` })),
      ...POLISHES.map((item, i) => ({ pos: [1, 1, polishZ(i)] as Vec3, label: `紙やすりのデプロイヤーの下のデポ（${item}）` })),
    ],
    check: (r) => SMELTS.flatMap((_, i) => expectRpm(r, [1, 1, smeltZ(i)], 64)),
  },
  {
    id: 'version-7-arm-sideways-belt',
    issue: 482,
    title: '機械アーム：横向きのベルトを置く点にする',
    rules: ['TP-ARM-POINT', 'TP-VERSION'],
    build: sidewaysBeltRig,
    ports: [input('depot', [1, 1, 4], 'minecraft:cobblestone')],
    steps: ['デポに丸石を1個置く', 'Create 0.5.1-f では横向きのベルトに置き、0.5.1-i では南のチェストに入るかを見る'],
    watch: [{ pos: [1, 1, 4], label: 'デポ' }],
    check: (r) => expectRpm(r, [3, 1, 4], 128),
  },
]
