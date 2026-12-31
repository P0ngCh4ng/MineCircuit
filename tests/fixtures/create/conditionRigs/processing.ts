// 試験台：熱・液体・風・回る向き・材料で、処理するかしないかが変わる機械（#376）。画面なしのサーバーで比べるため、熱源と入口を最初から置いてある。
// 処理する列と、条件を1つだけ欠いた列を並べる。処理する列が、物が入ったことの確かめにもなる。
// 規則は docs/create-throughput.md の `TP-BASIN-*`・`TP-BURNER-HEAT`・`TP-FAN-*`・`TP-CRUSHING-*`・`TP-CRAFTER*`。

import type { CalcResult } from '../../../../src/calc/calcPlugin'
import { nbt, type RawNbt } from '../../../../src/domain/nbt'
import type { Vec3 } from '../../../../src/domain/vec3'
import type { BlueprintFixture } from '../../blueprintFixture'
import { expectRpm, itemInput, motor, rig, type TestRig, W } from '../rigHelpers'

export type Burner = 'kindled' | 'smouldering' | 'seething'

const input = (id: string, pos: Vec3, item: string) => ({ ...itemInput(pos, item, 1), id })

/** ブレイズバーナー。kindled と seething は燃料が 10000 tick 分ある */
export function burner(fx: BlueprintFixture, pos: Vec3, blaze: Burner): BlueprintFixture {
  const fuel = blaze !== 'smouldering' ? { fuelLevel: nbt.int(blaze === 'seething' ? 2 : 1), burnTimeRemaining: nbt.int(10000) } : { fuelLevel: nbt.int(0), burnTimeRemaining: nbt.int(0) }
  return fx.place(pos, 'create:blaze_burner', { blaze, facing: 'north' }, nbt.compound({ id: nbt.string('create:blaze_heater'), ...fuel }))
}

/** ベイスン (1,1,z) と2段上のミキサー。東の小歯車を、上を向いたモーターが回す */
export function mixer(fx: BlueprintFixture, z: number, filter?: string, rpm = 128): BlueprintFixture {
  const data: RawNbt | undefined = filter
    ? nbt.compound({ id: nbt.string('create:basin'), Filter: nbt.compound({ id: nbt.string(filter), Count: nbt.byte(1) }) })
    : undefined
  return fx
    .place([2, 2, z], 'create:creative_motor', { facing: 'up' }, motor(rpm))
    .place([2, 3, z], 'create:cogwheel', { axis: 'y', ...W })
    .place([1, 3, z], 'create:mechanical_mixer', {})
    .place([1, 1, z], 'create:basin', { facing: 'down' }, data)
}

const BASIN_COLUMNS: readonly { z: number; blaze: Burner; filter?: string }[] = [
  { z: 1, blaze: 'kindled' },
  { z: 5, blaze: 'smouldering' },
  { z: 9, blaze: 'kindled', filter: 'create:brass_ingot' },
  { z: 13, blaze: 'kindled', filter: 'minecraft:iron_ingot' },
]

function basinRig(): BlueprintFixture {
  const fx = rig().size([4, 5, 15])
  for (const c of BASIN_COLUMNS) mixer(burner(fx, [1, 0, c.z], c.blaze), c.z, c.filter)
  return fx
}

const FAN_COLUMNS: readonly { z: number; blaze: Burner | null; item: string }[] = [
  { z: 1, blaze: 'kindled', item: 'minecraft:raw_iron' },
  { z: 5, blaze: 'smouldering', item: 'minecraft:raw_iron' },
  { z: 9, blaze: 'smouldering', item: 'minecraft:beef' },
  { z: 13, blaze: null, item: 'minecraft:beef' },
]

/** 東へ吹く扇風機 → 熱源 → デポ */
function fanRig(): BlueprintFixture {
  const fx = rig().size([5, 3, 15])
  for (const { z, blaze } of FAN_COLUMNS) {
    fx.place([0, 1, z], 'create:creative_motor', { facing: 'east' }, motor(64))
      .place([1, 1, z], 'create:encased_fan', { facing: 'east' })
      .place([3, 1, z], 'create:depot', W)
    if (blaze) burner(fx, [2, 1, z], blaze)
  }
  return fx
}

/** 粉砕ホイールの組3つ。北 (z=1) は内向き、真ん中 (z=6) は外向き、南 (z=11) は2つとも同じ向きに回る。真下はデポ */
function crushingRig(): BlueprintFixture {
  const fx = rig().size([5, 3, 13])
  for (const [z, west, east] of [
    [1, -128, 128],
    [6, 128, -128],
    [11, 128, 128],
  ] as const) {
    fx.place([1, 1, z - 1], 'create:creative_motor', { facing: 'south' }, motor(west))
      .place([3, 1, z - 1], 'create:creative_motor', { facing: 'south' }, motor(east))
      .place([1, 1, z], 'create:crushing_wheel', { axis: 'z' })
      .place([2, 1, z], 'create:crushing_wheel_controller', { facing: 'down', valid: 'true' })
      .place([3, 1, z], 'create:crushing_wheel', { axis: 'z' })
      .place([2, 0, z], 'create:depot', W)
  }
  return fx
}

/** 縦に2台のクラフターの組2つ（x=1 と x=7）。上のクラフターには南の、下のクラフターには西のホッパーから入る。下のチェストへ出す */
function crafterRig(): BlueprintFixture {
  const fx = rig().size([10, 4, 4])
  const hopper = nbt.compound({ id: nbt.string('minecraft:hopper'), Items: nbt.list('compound') })
  const chest = nbt.compound({ id: nbt.string('minecraft:chest'), Items: nbt.list('compound') })
  for (const x of [1, 7]) {
    fx.place([x, 1, 1], 'create:mechanical_crafter', { facing: 'north', pointing: 'down', ...W })
      .place([x, 2, 1], 'create:mechanical_crafter', { facing: 'north', pointing: 'down', ...W })
      .place([x + 1, 2, 1], 'create:cogwheel', { axis: 'z', ...W })
      .place([x + 1, 2, 2], 'create:creative_motor', { facing: 'north' }, motor(128))
      .place([x, 2, 2], 'minecraft:hopper', { facing: 'north', enabled: 'true' }, hopper)
      .place([x - 1, 1, 1], 'minecraft:hopper', { facing: 'east', enabled: 'true' }, hopper)
      .place([x, 0, 1], 'minecraft:chest', { facing: 'north', type: 'single', ...W }, chest)
  }
  return fx
}

/** pos のプローブに「溜まる物」が出ないことを確かめる（処理しない列） */
function expectNoResult(r: CalcResult, pos: Vec3, item: string): string[] {
  const values = r.probes?.find((p) => p.pos.join() === pos.join())?.values ?? []
  return values.some((v) => String(v.value.value).includes(item)) ? [`${pos.join(',')} に ${item} ができる`] : []
}

export const PROCESSING_RIGS: readonly TestRig[] = [
  {
    id: 'start-4-basin-conditions',
    issue: 376,
    title: 'ベイスン：熱とフィルターの条件を満たす列だけ、真鍮のインゴットを混ぜる',
    rules: ['TP-BASIN-HEAT', 'TP-BURNER-HEAT', 'TP-BASIN-FILTER', 'TP-BASIN-SUPPLIED', 'TP-RECIPE-CONDITIONS', 'TP-RECIPE-HEAT'],
    build: basinRig,
    ports: BASIN_COLUMNS.flatMap(({ z }) => [input(`copper-${z}`, [1, 1, z], 'minecraft:copper_ingot'), input(`zinc-${z}`, [1, 1, z], 'create:zinc_ingot')]),
    steps: [
      '4つのベイスンに、銅のインゴットと亜鉛のインゴットを3個ずつ入れる',
      '1列目（燃えているバーナー）と3列目（フィルターが真鍮のインゴット）だけ、真鍮のインゴットができるかを見る',
      '2列目（燃料のないバーナー）と4列目（フィルターが鉄のインゴット）は、混ぜずに残るかを見る',
    ],
    watch: BASIN_COLUMNS.map(({ z }, i) => ({ pos: [1, 1, z] as Vec3, label: `${i + 1}列目のベイスン` })),
    check: (r) => [
      ...BASIN_COLUMNS.flatMap(({ z }) => expectRpm(r, [1, 3, z], -128)),
      ...expectNoResult(r, [1, 1, 5], 'create:brass_ingot'),
      ...expectNoResult(r, [1, 1, 13], 'create:brass_ingot'),
    ],
  },
  {
    id: 'start-5-fan-heat',
    issue: 376,
    title: '扇風機：燃えているバーナーの風は焼き、燃料のないバーナーの風は燻すだけ',
    rules: ['TP-FAN-CATALYST', 'TP-BURNER-HEAT', 'TP-FAN-RECIPE', 'TP-RECIPE-TYPES', 'TP-TAG-BLOCK'],
    build: fanRig,
    ports: FAN_COLUMNS.map(({ z, item }) => input(`fan-${z}`, [3, 1, z], item)),
    steps: [
      '1列目と2列目のデポに鉄の原石、3列目と4列目のデポに生の牛肉を置く',
      '1列目（燃えているバーナー）は鉄のインゴットに、3列目（燃料のないバーナー）はステーキになるかを見る',
      '2列目（燃料のないバーナー）の鉄の原石と、4列目（熱源なし）の生の牛肉は、変わらないかを見る',
    ],
    watch: FAN_COLUMNS.map(({ z }, i) => ({ pos: [3, 1, z] as Vec3, label: `${i + 1}列目のデポ` })),
    check: (r) => [
      ...FAN_COLUMNS.flatMap(({ z }) => expectRpm(r, [1, 1, z], 64)),
      ...expectNoResult(r, [3, 1, 5], 'minecraft:iron_ingot'),
      ...expectNoResult(r, [3, 1, 13], 'minecraft:cooked_beef'),
    ],
  },
  {
    id: 'start-6-crushing-inward',
    issue: 376,
    title: '粉砕ホイール：内向きに回る組は砕いて下へ出し、外向き・同じ向きに回る組は砕かない',
    rules: ['TP-CRUSHING-PAIR', 'TP-CRUSHING-FACING', 'TP-BLOCK-CRUSHING'],
    build: crushingRig,
    ports: [input('wool-inward', [2, 1, 1], 'minecraft:white_wool'), input('wool-outward', [2, 1, 6], 'minecraft:white_wool'), input('wool-same', [2, 1, 11], 'minecraft:white_wool')],
    steps: ['3つの組の間に、上から白い羊毛を落とす', '北の組（内向き）だけ、下のデポに糸が出るかを見る', '真ん中の組（外向き）は羊毛を上へはじき返し、南の組（同じ向き）は砕かないことを見る'],
    watch: [
      { pos: [2, 1, 1], label: '北の組の中心' },
      { pos: [2, 1, 6], label: '真ん中の組の中心' },
      { pos: [2, 1, 11], label: '南の組の中心' },
    ],
    check: (r) => [...expectRpm(r, [1, 1, 1], -128), ...expectRpm(r, [1, 1, 6], 128), ...['2,0,6', '2,0,11'].flatMap((to) => ((r.itemMoves ?? []).some((m) => m.to.join() === to) ? [`${to} に物が出る`] : []))],
  },
  {
    id: 'start-7-crafter-grid',
    issue: 376,
    title: 'メカニカルクラフター：すべてのクラフターに材料が入った組だけ組み立てる',
    rules: ['TP-CRAFTER', 'TP-CRAFTER-GRID', 'TP-CRAFTER-RECIPE'],
    build: crafterRig,
    ports: [
      input('plank-top', [1, 2, 2], 'minecraft:oak_planks'),
      input('plank-bottom', [0, 1, 1], 'minecraft:oak_planks'),
      input('log-bottom', [6, 1, 1], 'minecraft:oak_log'),
    ],
    steps: [
      '西の組は、2つのホッパーにオークの板材を入れる。棒ができて、下のチェストに入るかを見る',
      '東の組は、下のクラフターのホッパーだけにオークの原木を入れる。上のクラフターが空なので、組み立てないかを見る',
    ],
    watch: [
      { pos: [1, 1, 1], label: '西の組の下のクラフター' },
      { pos: [7, 1, 1], label: '東の組の下のクラフター' },
    ],
    check: (r) => [...expectRpm(r, [1, 2, 1], 128), ...((r.itemMoves ?? []).some((m) => m.to.join() === '7,0,1') ? ['東の組が組み立てる'] : [])],
  },
]
