// 機械1台ずつの、処理できる数を測る設計図（docs/create-verification.md「続けて動かしたときの数」）。
// 入口からは処理できるより多くの物を流し、出口のチェストに1分あたり何個届くかを、画面なしのサーバーで数える。

import type { Vec3 } from '../../../src/domain/vec3'
import { nbt } from '../../../src/domain/nbt'
import type { BlueprintFixture } from '../blueprintFixture'
import { creativeTank } from './conditionRigs/boilerFlow'
import { burner } from './conditionRigs/processing'
import { arm, belt, chest, chute, cog, creativeMotor, deployer, feed, feedStacks, input, saw, sort, STACKS, type FactoryRig } from './lineParts'
import { rig, W } from './rigHelpers'
import { FILLS } from './rigRecipes'

type Place = (fx: BlueprintFixture, pos: Vec3) => BlueprintFixture

/** ベルト (y=1) の x=5 の2段上に機械を置く。stacks は、真鍮のファンネルで一度に載せる数の上限（0 なら安山岩のファンネルで1個ずつ） */
function overBelt(machine: Place, rpm: number, beltRpm: number, stacks = 0): BlueprintFixture {
  const fx = rig().size([10, 7, 5])
  belt(fx, [1, 1, 2], [7, 1, 2])
  if (stacks > 0) feedStacks(fx, [2, 2, 2], 'south', stacks)
  else feed(fx, [2, 2, 2], 'south')
  creativeMotor(fx, [1, 1, 3], 'north', beltRpm)
  creativeMotor(machine(fx, [5, 3, 2]), [5, 3, 3], 'north', rpm)
  return chest(chute(fx, [8, 1, 2]), [8, 0, 2])
}

const press: Place = (fx, pos) => fx.place(pos, 'create:mechanical_press', { facing: 'north' })

/** 安山岩合金を上のチェストから補うデプロイヤー。樹皮を剥いだ原木 → 安山岩ケーシング */
const caser: Place = (fx, [x, y, z]) => chest(chute(deployer(fx, [x, y, z], 'create:andesite_alloy'), [x, y + 1, z]), [x, y + 2, z])

/** ベルトから 64 個ずつベイスンに入れ、2段上のプレスで圧縮し、下のベルトへ出す。鉄塊 9 個 → 鉄インゴット */
function compactor(rpm: number): BlueprintFixture {
  const fx = rig().size([11, 6, 5])
  feedStacks(belt(fx, [1, 2, 2], [3, 2, 2]), [2, 3, 2], 'south')
  creativeMotor(fx, [1, 2, 3], 'north', 128)
  creativeMotor(press(fx.place([4, 2, 2], 'create:basin', { facing: 'east' }), [4, 4, 2]), [4, 4, 3], 'north', rpm)
  belt(fx, [5, 1, 2], [7, 1, 2])
  creativeMotor(fx, [7, 1, 3], 'north', 128)
  return chest(chute(fx, [8, 1, 2]), [8, 0, 2])
}

/** 粉砕ホイール1組。chests なら上のチェストからシュートで、でなければベルトから1個ずつ入れる。できた物は下のシュートでチェストへ */
function crushers(rpm: number, single: boolean): BlueprintFixture {
  const fx = rig().size([9, 9, 6])
  fx.place([4, 3, 2], 'create:crushing_wheel', { axis: 'z' })
    .place([5, 3, 2], 'create:crushing_wheel_controller', { facing: 'down', valid: 'true' })
    .place([6, 3, 2], 'create:crushing_wheel', { axis: 'z' })
  creativeMotor(fx, [4, 3, 3], 'north', rpm)
  creativeMotor(fx, [6, 3, 3], 'north', -rpm)
  chest(chute(chute(fx, [5, 2, 2]), [5, 1, 2]), [5, 0, 2])
  if (!single) return chest(chute(fx, [5, 4, 2]), [5, 5, 2])
  feed(belt(chute(chute(fx, [5, 6, 2]), [5, 5, 2]), [1, 6, 2], [4, 6, 2]), [2, 7, 2], 'south')
  return chute(creativeMotor(fx, [1, 6, 3], 'north', 128), [5, 4, 2])
}

function millstone(rpm: number): BlueprintFixture {
  const fx = rig().size([5, 7, 5])
  chest(chute(fx.place([2, 2, 2], 'create:millstone', {}), [2, 3, 2]), [2, 4, 2])
  creativeMotor(cog(fx, [3, 2, 2], 'y'), [3, 1, 2], 'up', rpm)
  return chest(chute(fx, [2, 1, 2]), [2, 0, 2])
}

function sawLine(rpm: number): BlueprintFixture {
  const fx = rig().size([10, 5, 5])
  feed(belt(fx, [1, 1, 2], [3, 1, 2]), [2, 2, 2], 'south')
  creativeMotor(fx, [1, 1, 3], 'north', 128)
  creativeMotor(saw(fx, [4, 1, 2], 'minecraft:stripped_oak_log'), [4, 1, 3], 'north', -rpm)
  belt(fx, [5, 1, 2], [7, 1, 2])
  creativeMotor(fx, [5, 1, 3], 'north', 128)
  return chest(chute(fx, [8, 1, 2]), [8, 0, 2])
}

/** ベルト → デポ → アーム → チェスト1つ */
function armLine(rpm: number, stacks: boolean): BlueprintFixture {
  const fx = rig().size([11, 5, 6])
  const load = stacks ? feedStacks : feed
  load(belt(fx, [1, 1, 2], [4, 1, 2]), [2, 2, 2], 'south')
  creativeMotor(fx, [1, 1, 3], 'north', 128)
  arm(fx.place([5, 1, 2], 'create:depot', W), [7, 1, 2], [5, 1, 2], [[9, 1, 2]])
  return creativeMotor(cog(fx, [7, 1, 3], 'y'), [7, 0, 3], 'up', rpm)
}

/** 速いベルトから、遅いベルトへまっすぐ渡す */
function beltToBelt(rpm: number): BlueprintFixture {
  const fx = rig().size([10, 7, 5])
  feed(belt(fx, [1, 1, 2], [3, 1, 2]), [2, 2, 2], 'south')
  creativeMotor(fx, [1, 1, 3], 'north', 128)
  creativeMotor(belt(fx, [4, 1, 2], [7, 1, 2]), [4, 1, 3], 'north', rpm)
  return chest(chute(fx, [8, 1, 2]), [8, 0, 2])
}

/** チェストからシュートで、ベルトに落とす */
function chuteToBelt(rpm: number): BlueprintFixture {
  const fx = rig().size([10, 7, 5])
  creativeMotor(belt(fx, [1, 1, 2], [7, 1, 2]), [1, 1, 3], 'north', rpm)
  chest(chute(fx, [2, 2, 2]), [2, 3, 2])
  return chest(chute(fx, [8, 1, 2]), [8, 0, 2])
}

/** 粉砕ホイールへ鉱石を1個ずつ入れ、できた物をベルトで受ける。同じ物が2つできるレシピで、1つの山にまとまるかを見る */
function oreToBelt(rpm: number): BlueprintFixture {
  const fx = rig().size([12, 9, 6])
  fx.place([4, 3, 2], 'create:crushing_wheel', { axis: 'z' })
    .place([5, 3, 2], 'create:crushing_wheel_controller', { facing: 'down', valid: 'true' })
    .place([6, 3, 2], 'create:crushing_wheel', { axis: 'z' })
  creativeMotor(fx, [4, 3, 3], 'north', 256)
  creativeMotor(fx, [6, 3, 3], 'north', -256)
  feed(belt(chute(chute(fx, [5, 5, 2]), [5, 4, 2]), [1, 5, 2], [4, 5, 2]), [2, 6, 2], 'south')
  creativeMotor(fx, [1, 5, 3], 'north', 128)
  creativeMotor(belt(chute(fx, [5, 2, 2]), [5, 1, 2], [9, 1, 2]), [9, 1, 3], 'north', rpm)
  return chest(chute(fx, [10, 1, 2]), [10, 0, 2])
}

/** 銅と亜鉛から真鍮。ベイスンの東西から 64 個ずつ入れる */
function mixer(rpm: number): BlueprintFixture {
  const fx = rig().size([12, 7, 8])
  feedStacks(belt(fx, [1, 2, 3], [4, 2, 3]), [2, 3, 3], 'south')
  creativeMotor(fx, [1, 2, 4], 'north', 128)
  feedStacks(belt(fx, [9, 2, 3], [6, 2, 3]), [8, 3, 3], 'south')
  creativeMotor(fx, [9, 2, 4], 'north', -128)
  burner(fx, [5, 1, 3], 'kindled').place([5, 2, 3], 'create:basin', { facing: 'south' }).place([5, 4, 3], 'create:mechanical_mixer', {})
  creativeMotor(cog(fx, [5, 4, 2], 'y'), [5, 5, 2], 'down', rpm)
  belt(fx, [5, 1, 4], [9, 1, 4])
  creativeMotor(fx, [9, 1, 5], 'north', 256)
  return chest(chute(fx, [10, 1, 4]), [10, 0, 4])
}

/** ファンネル2つで載せた速いベルトから、つながったシュート2つに落とす（TP-CHUTE-PASS） */
function chuteChain(): BlueprintFixture {
  const fx = chest(chute(chute(rig().size([7, 5, 5]), [5, 2, 2]), [5, 1, 2]), [5, 0, 2])
  creativeMotor(belt(fx, [1, 2, 2], [4, 2, 2]), [1, 2, 3], 'north', 256)
  return feed(feed(fx, [2, 3, 2], 'south'), [3, 3, 2], 'south')
}

/**
 * 必ず 2 種類できる石臼（rigRecipes.ts の mill_two）の先で、slow の物だけを遅いベルトに運ばせる（TP-JAM-BYPRODUCT）。もう一方は途中でチェストへ取り込む。
 * apart なら、2 つの物を石臼から別々のファンネルで取り出す
 */
function jammedMill(slow: string, other: string, apart: boolean): BlueprintFixture {
  const fx = rig().size([17, 6, 5])
  const take = (pos: Vec3, facing: string, item: string) => {
    const data = nbt.compound({ id: nbt.string('create:funnel'), Filter: nbt.compound({ id: nbt.string(item), Count: nbt.byte(1) }), FilterAmount: nbt.int(1), UpTo: nbt.byte(1), TransferCooldown: nbt.int(0) })
    return fx.place(pos, 'create:brass_belt_funnel', { facing, shape: 'retracted', powered: 'false', ...W }, data)
  }
  chest(chute(fx.place([6, 2, 2], 'create:millstone', {}), [6, 3, 2]), [6, 4, 2])
  creativeMotor(fx, [6, 1, 2], 'up', 128)
  creativeMotor(belt(fx, [7, 1, 2], [11, 1, 2]), [11, 1, 3], 'north', 128)
  creativeMotor(belt(fx, [12, 1, 2], [15, 1, 2]), [15, 1, 3], 'north', 16)
  chest(chute(fx, [16, 1, 2]), [16, 0, 2])
  if (!apart) return sort(fx.place([7, 2, 2], 'create:andesite_belt_funnel', { facing: 'east', shape: 'retracted', powered: 'false', ...W }), [9, 2, 2], 'south', other)
  take([7, 2, 2], 'east', slow)
  take([5, 2, 2], 'west', other)
  creativeMotor(belt(fx, [2, 1, 2], [5, 1, 2]), [2, 1, 3], 'north', -128)
  return chest(chute(fx, [1, 1, 2]), [1, 0, 2])
}
const jammed = (id: string, title: string, slow: string, other: string, apart: boolean): FactoryRig => ({
  id: `rate-jam-${id}`,
  title,
  build: () => jammedMill(slow, other, apart),
  ports: [input([6, 4, 2], 'minecraft:conduit')],
})

const FIRST: Vec3 = [2, 2, 1]
const belts = (id: string, title: string, build: () => BlueprintFixture, item: string, rate?: number): FactoryRig => ({ id, title, build, ports: [input(FIRST, item, rate)] })
const crush = (rpm: number, single: boolean): FactoryRig => ({
  id: `rate-crusher-${rpm}-${single ? 'single' : 'stack'}`,
  title: `粉砕ホイール ${rpm} RPM、${single ? '1個ずつ' : 'まとめて'}`,
  build: () => crushers(rpm, single),
  ports: [single ? input([2, 7, 1], 'minecraft:raw_iron') : input([5, 5, 2], 'minecraft:raw_iron', STACKS)],
  chance: ['create:experience_nugget'],
  ...(single ? {} : { batch: { 'create:crushed_raw_iron': 64, 'create:experience_nugget': 64 } }),
})
const deploy = (rpm: number, beltRpm: number): FactoryRig => ({
  id: `rate-deployer-${rpm}-belt-${beltRpm}`,
  title: `ベルトの上のデプロイヤー ${rpm} RPM、ベルト ${beltRpm} RPM`,
  build: () => overBelt(caser, rpm, beltRpm),
  ports: [input(FIRST, 'minecraft:stripped_oak_log'), input([5, 5, 2], 'create:andesite_alloy')],
})
const pressing = (rpm: number, beltRpm: number, stacks: boolean): FactoryRig =>
  belts(`rate-press-${rpm}-belt-${beltRpm}${stacks ? '-stack' : ''}`, `ベルトの上のプレス ${rpm} RPM、ベルト ${beltRpm} RPM${stacks ? '、まとめて' : ''}`, () => overBelt(press, rpm, beltRpm, stacks ? 64 : 0), 'minecraft:iron_ingot', stacks ? STACKS : undefined)

export const RATE_RIGS: readonly FactoryRig[] = [
  pressing(32, 128, false),
  pressing(128, 16, false),
  pressing(256, 64, false),
  pressing(128, 64, true),
  deploy(32, 128),
  deploy(128, 16),
  deploy(256, 64),
  ...[64, 128, 256].map((rpm) => ({
    id: `rate-mixer-${rpm}`,
    title: `ミキサー ${rpm} RPM`,
    build: () => mixer(rpm),
    ports: [input([2, 3, 2], 'minecraft:copper_ingot'), input([8, 3, 2], 'create:zinc_ingot')],
  })),
  { id: 'rate-compact-64', title: 'ベイスンの上のプレス 64 RPM', build: () => compactor(64), ports: [input([2, 3, 1], 'minecraft:iron_nugget', STACKS)] },
  { id: 'rate-compact-256', title: 'ベイスンの上のプレス 256 RPM', build: () => compactor(256), ports: [input([2, 3, 1], 'minecraft:iron_nugget', STACKS)] },
  crush(64, true),
  crush(64, false),
  crush(256, false),
  crush(128, true),
  ...[32, 128].map((rpm) => ({
    id: `rate-millstone-${rpm}`,
    title: `石臼 ${rpm} RPM`,
    build: () => millstone(rpm),
    ports: [input([2, 4, 2], 'minecraft:wheat')],
    chance: ['minecraft:wheat_seeds', 'create:wheat_flour'],
  })),
  belts('rate-saw-32', 'ソー 32 RPM', () => sawLine(32), 'minecraft:oak_log'),
  belts('rate-saw-128', 'ソー 128 RPM', () => sawLine(128), 'minecraft:oak_log'),
  belts('rate-arm-32-single', '機械アーム 32 RPM、1個ずつ', () => armLine(32, false), 'minecraft:cobblestone'),
  belts('rate-arm-128-single', '機械アーム 128 RPM、1個ずつ', () => armLine(128, false), 'minecraft:cobblestone'),
  belts('rate-arm-64-stack', '機械アーム 64 RPM、まとめて', () => armLine(64, true), 'minecraft:cobblestone', STACKS),
  belts('rate-funnel-1', '安山岩のファンネルからベルトへ', () => overBelt((fx) => fx, 16, 256), 'minecraft:cobblestone', STACKS),
  belts('rate-funnel-4', '真鍮のファンネル（4 個まで）からベルトへ', () => overBelt((fx) => fx, 16, 256, 4), 'minecraft:cobblestone', STACKS),
  belts('rate-belt-16', 'ベルト 16 RPM', () => overBelt((fx) => fx, 16, 16), 'minecraft:cobblestone'),
  ...[32, 48].map((rpm) => belts(`rate-belt-${rpm}`, `ベルト ${rpm} RPM`, () => overBelt((fx) => fx, 16, rpm), 'minecraft:cobblestone')),
  ...[28, 32, 64].map((rpm) => belts(`rate-belt-to-belt-${rpm}`, `ベルト 128 RPM から ${rpm} RPM へ渡す`, () => beltToBelt(rpm), 'minecraft:cobblestone')),
  ...[32, 48].map((rpm) => ({ id: `rate-chute-belt-${rpm}`, title: `シュートからベルト ${rpm} RPM へ`, build: () => chuteToBelt(rpm), ports: [input([2, 3, 2], 'minecraft:cobblestone', STACKS)], batch: { 'minecraft:cobblestone': 64 } })),
  { id: 'rate-crusher-ore-belt-16', title: '粉砕ホイールで鉱石を砕き、16 RPM のベルトで受ける', build: () => oreToBelt(16), ports: [input([2, 6, 1], 'minecraft:iron_ore')], chance: ['create:crushed_raw_iron', 'create:experience_nugget', 'minecraft:cobblestone'] },
  { id: 'rate-chute-chain', title: 'シュート2つに、1個ずつ続けて入れる', build: chuteChain, ports: [input([2, 3, 1], 'minecraft:cobblestone'), input([3, 3, 1], 'minecraft:cobblestone')] },
]

/** ベルトの上のスパウト。クリエイティブのタンクの水を、ポンプ1台で真上から入れる */
const fill = (mb: number, pumpRpm: number, beltRpm: number): FactoryRig => ({
  id: `rate-spout-${mb}-pump-${pumpRpm}-belt-${beltRpm}`,
  title: `スパウト 1回 ${mb} mB、ポンプ ${pumpRpm} RPM、ベルト ${beltRpm} RPM`,
  build: () => {
    const fx = rig().size([10, 8, 5])
    feed(belt(fx, [1, 1, 2], [7, 1, 2]), [2, 2, 2], 'south')
    creativeMotor(fx, [1, 1, 3], 'north', beltRpm)
    fx.place([5, 3, 2], 'create:spout').place([5, 4, 2], 'create:mechanical_pump', { facing: 'down', ...W })
    creativeMotor(cog(fx, [6, 4, 2], 'y'), [6, 3, 2], 'up', pumpRpm)
    return chest(chute(creativeTank(fx, [5, 5, 2]), [8, 1, 2]), [8, 0, 2])
  },
  ports: [input(FIRST, FILLS[mb]![0])],
})

/** スパウトの速さの試験台（TP-SPOUT-RATE）。試験台のためのレシピが要る */
export const SPOUT_RIGS: readonly FactoryRig[] = [fill(1000, 32, 128), fill(1000, 64, 32), fill(1000, 256, 32), fill(1000, 256, 128), fill(800, 64, 64), fill(250, 64, 32), fill(250, 256, 128)]

/** 上流が詰まる設計図（TP-JAM-BYPRODUCT）。試験台のためのレシピが要るので、1つの設計図で全部を試すもの（plant.ts）には入れない */
export const JAM_RIGS: readonly FactoryRig[] = [
  jammed('main', '石臼の1つ目の物が、遅いベルトで詰まる', 'minecraft:red_dye', 'minecraft:green_dye', false),
  jammed('second', '石臼の2つ目の物が、遅いベルトで詰まる', 'minecraft:green_dye', 'minecraft:red_dye', false),
  jammed('apart', '石臼の2つの物を別々に取り出し、片方が遅いベルトで詰まる', 'minecraft:red_dye', 'minecraft:green_dye', true),
]
