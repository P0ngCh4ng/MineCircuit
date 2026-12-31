// アドオンを使った、実際に使う規模の設計図（docs/verification.md「完了の基準」の条件 4）。Create Astral（1.18.2）のアドオンだけで作れる。
// 置き方と比べ方は factoryRigs.ts と同じ。レシピは、試験台だけのもの（addonFactoryFiles）を使う。

import type { Direction } from '../../../src/domain/direction'
import { nbt, type RawNbt } from '../../../src/domain/nbt'
import type { Vec3 } from '../../../src/domain/vec3'
import type { BlueprintFixture } from '../blueprintFixture'
import { go, pipe, pump, tank, transmitter } from './addonRuleRigs'
import { creativeTank } from './conditionRigs/boilerFlow'
import { belt, chest, chute, cog, creativeMotor, feed, input, shaft, type FactoryRig } from './lineParts'
import { rig, W } from './rigHelpers'

const LAVA = 'minecraft:lava'
const fluid = (id: string, amount: number) => ({ fluid: id, amount })
const change = (type: string, from: string, to: string, more: Record<string, unknown> = {}) => ({ type: `createaddition:${type}`, input: { item: from }, result: { item: to, count: 1 }, ...more })

/** 設計図だけで使うレシピ。データパックの中のパス → 中身 */
export function addonFactoryFiles(): Record<string, unknown> {
  const recipes: Record<string, unknown> = {
    rolling_granite: change('rolling', 'minecraft:granite', 'minecraft:red_sand'),
    pressing_red_sand: { type: 'create:pressing', ingredients: [{ item: 'minecraft:red_sand' }], results: [{ item: 'minecraft:red_sandstone' }] },
    rolling_diorite: change('rolling', 'minecraft:diorite', 'minecraft:quartz'),
    milling_tuff: { type: 'create:milling', ingredients: [{ item: 'minecraft:tuff' }], results: [{ item: 'minecraft:gray_dye' }], processingTime: 100 },
    charging_bricks: change('charging', 'minecraft:bricks', 'minecraft:glowstone', { energy: 8000 }),
    charging_clay: change('charging', 'minecraft:clay', 'minecraft:terracotta', { energy: 60000 }),
    // 1個で 500 mB。スパウトへ送る量（毎分 19.2 B）より多く溶ける
    melting_andesite: { type: 'createbigcannons:melting', ingredients: [{ item: 'minecraft:andesite' }], results: [fluid(LAVA, 40500)], processingTime: 20, heatRequirement: 'heated' },
    burning_honey: { type: 'createaddition:liquid_burning', input: fluid('create:honey', 81000), burnTime: 48000, superheated: false },
    centrifuging_water: { type: 'estrogen:centrifuging', ingredients: [{ ...fluid('minecraft:water', 810), nbt: {} }], results: [fluid(LAVA, 810)] },
  }
  return Object.fromEntries([
    ['pack.mcmeta', { pack: { pack_format: 9, description: 'MineCircuit check' } }],
    ...Object.entries(recipes).map(([name, json]) => [`data/minecircuit_addon_factory/recipes/${name}.json`, json]),
  ])
}

const CC = (path: string): string => `copycats:copycat_${path}`
const copyShaft = (fx: BlueprintFixture, pos: Vec3, axis: string): BlueprintFixture => fx.place(pos, CC('shaft'), { axis, ...W })
const copyCog = (fx: BlueprintFixture, pos: Vec3, axis: string, large = false): BlueprintFixture => fx.place(pos, CC(large ? 'large_cogwheel' : 'cogwheel'), { axis, ...W })
const copyPipe = (fx: BlueprintFixture, pos: Vec3, ...open: Direction[]): BlueprintFixture => fx.place(pos, CC('fluid_pipe'), pipe(...open))
const copyGlass = (fx: BlueprintFixture, pos: Vec3, axis: string): BlueprintFixture => fx.place(pos, CC('glass_fluid_pipe'), { axis, alt: 'false', ...W })

/**
 * 1：回転の送信機で動かす圧延の列。コピーの歯車で2倍の速さにしてから、離れた4台の送信機へ送る。圧延機 → プレス。
 * 送信機は軸の向きによらず同じ符号の回転数でつながる（AD-REMOTE）ので、どれも同じ軸にする。軸がまじると、90° 回したときに一部だけ逆に回る
 */
function rollingLine(group = ''): BlueprintFixture {
  const fx = rig().size([16, 7, 11])
  const net = [1, `factory-rolling${group}`] as const
  // 動力の部屋
  creativeMotor(fx, [1, 1, 9], 'north', -32)
  copyCog(copyShaft(fx, [1, 1, 8], 'z'), [1, 1, 7], 'z', true)
  transmitter(copyCog(fx, [2, 2, 7], 'z'), [2, 2, 8], 'energy', net, 'south')
  // 花崗岩のベルト → 圧延機
  feed(belt(fx, [1, 2, 3], [5, 2, 3]), [2, 3, 3], 'south')
  transmitter(fx, [1, 2, 4], 'energy', net, 'south')
  // 圧延機は東のベルトへ出す。プレスを通して、チェストへ
  fx.place([6, 2, 3], 'createaddition:rolling_mill', { facing: 'south' })
  belt(fx, [7, 2, 3], [12, 2, 3])
  transmitter(fx, [6, 2, 4], 'energy', net, 'south')
  transmitter(fx, [12, 2, 4], 'energy', net, 'south')
  transmitter(fx.place([9, 4, 3], 'create:mechanical_press', { facing: 'north' }), [9, 4, 4], 'energy', net, 'south')
  return chest(chute(fx, [13, 2, 3]), [13, 1, 3])
}

/** 2：物の送信機の倉庫。2本のベルトの物を1つの組に入れ、離れた所でフィルターで分けて、石臼と圧延機へ */
function warehouseLine(group = ''): BlueprintFixture {
  const fx = rig().size([24, 8, 11])
  const net = [2, `factory-items${group}`] as const
  for (const z of [2, 7]) {
    feed(belt(fx, [1, 3, z], [5, 3, z]), [2, 4, z], 'south')
    creativeMotor(fx, [1, 3, z + 1], 'north', 32)
    transmitter(chute(fx, [6, 3, z]), [6, 2, z], 'item', net)
  }
  // 出口の倉庫。西と東の面に、フィルターの付いたファンネル
  transmitter(fx, [14, 5, 4], 'item', net)
  const filter = (item: string): RawNbt =>
    nbt.compound({ id: nbt.string('create:funnel'), Filter: nbt.compound({ id: nbt.string(item), Count: nbt.byte(1) }), FilterAmount: nbt.int(1), UpTo: nbt.byte(1), TransferCooldown: nbt.int(0) })
  const out = { extracting: 'true', powered: 'false', ...W }
  // 西：石臼
  fx.place([13, 5, 4], 'create:brass_funnel', { ...out, facing: 'west' }, filter('minecraft:tuff')).place([13, 4, 4], 'create:millstone', {})
  creativeMotor(copyCog(fx, [12, 4, 4], 'y'), [12, 3, 4], 'up', 128)
  chest(chute(fx, [13, 3, 4]), [13, 2, 4])
  // 東：圧延機。南へ出してベルトでチェストへ
  fx.place([15, 5, 4], 'create:brass_funnel', { ...out, facing: 'east' }, filter('minecraft:diorite')).place([15, 4, 4], 'createaddition:rolling_mill', { facing: 'east' })
  creativeMotor(copyShaft(fx, [16, 4, 4], 'x'), [17, 4, 4], 'west', -128)
  belt(fx, [15, 4, 5], [19, 4, 5])
  creativeMotor(fx, [19, 4, 6], 'north', 32)
  return chest(chute(fx, [20, 4, 5]), [20, 3, 5])
}

const CA = (path: string): string => `createaddition:${path}`
const wires = (from: Vec3, id: string, ...to: Vec3[]): RawNbt =>
  nbt.compound({
    id: nbt.string(CA(id)),
    nodes: nbt.list('compound', to.map((p, i) => nbt.compound({ id: nbt.int(i), other: nbt.int(0), type: nbt.int(0), x: nbt.int(p[0] - from[0]), y: nbt.int(p[1] - from[1]), z: nbt.int(p[2] - from[2]) }))),
  })

/** 3：発電機の電気を電線で送り、電気モーターでベルトを回す。ベルトの上のテスラコイルが充電する */
function chargingLine(): BlueprintFixture {
  const fx = rig().size([18, 8, 9])
  const electric = (pos: Vec3, facing: Direction, rpm: number) =>
    fx.place(pos, CA('electric_motor'), { facing, powered: 'false' }, nbt.compound({ id: nbt.string(CA('electric_motor')), ScrollValue: nbt.int(rpm) }))
  // 発電
  creativeMotor(fx, [1, 1, 6], 'east', 256).place([2, 1, 6], CA('alternator'), { facing: 'west' })
  const [from, to]: Vec3[] = [[2, 2, 6], [6, 3, 5]]
  fx.place(from!, CA('connector'), { facing: 'down', mode: 'pull', rotation: 'none' }, wires(from!, 'connector', to!))
  // 電気モーターでベルトを回す
  feed(belt(fx, [6, 2, 4], [13, 2, 4]), [7, 3, 4], 'south')
  electric([6, 2, 5], 'north', 16)
  fx.place(to!, CA('connector'), { facing: 'down', mode: 'push', rotation: 'none' }, wires(to!, 'connector', from!))
  // 充電。コイルの上に、電気を出し続けるブロック
  fx.place([10, 4, 4], CA('tesla_coil'), { facing: 'up', powered: 'false' }).place([10, 5, 4], CA('creative_energy'), { facing: 'north' })
  return chest(chute(fx, [14, 2, 4]), [14, 1, 4])
}

/** 東へ進むベルトで空のバケツを運び、スパウトで液体を入れて、チェストへ。スパウトの位置を返す */
function bucketLine(fx: BlueprintFixture, start: Vec3): Vec3 {
  const [x, y, z] = start
  feed(belt(fx, start, [x + 7, y, z]), [x + 1, y + 1, z], 'south')
  creativeMotor(fx, [x, y, z + 1], 'north', 32)
  chest(chute(fx, [x + 8, y, z]), [x + 8, y - 1, z])
  const spout: Vec3 = [x + 4, y + 2, z]
  fx.place(spout, 'create:spout')
  return spout
}

/** 4：ハチミツを燃やす液体のバーナーで、溶かすふたの付いたベイスンを熱する。できた溶岩をタンクにため、コピーの管でスパウトへ送る */
function foundryLine(): BlueprintFixture {
  const fx = rig().size([18, 9, 12])
  const burner: Vec3 = [6, 1, 4]
  fx.place(burner, CA('liquid_blaze_burner'), { blaze: 'smouldering', facing: 'south' }, nbt.compound({ id: nbt.string(CA('liquid_blaze_burner')), fuelLevel: nbt.int(0), burnTimeRemaining: nbt.int(0) }))
  creativeTank(fx, go(burner, 'north', 2), 'create:honey')
  pump(fx, go(burner, 'north'), 'south', 'west')
  const basin = go(burner, 'up')
  fx.place(basin, 'create:basin', { facing: 'down' }).place(go(basin, 'up'), 'createbigcannons:basin_foundry_lid')
  feed(belt(fx, [1, 2, 4], [5, 2, 4]), [2, 3, 4], 'south')
  creativeMotor(fx, [1, 2, 5], 'north', 32)
  // ベイスンの南から吸い、東のスパウトへ
  const spout = bucketLine(fx, [5, 3, 9])
  copyPipe(fx, [6, 2, 5], 'north', 'east')
  pump(fx, [7, 2, 5], 'east', 'down')
  // アプリはレシピでできた液体の先をたどらない（TP-BASIN-FLUID-RESULT）ので、溶岩の入ったタンクを間に置く
  tank(fx, [8, 2, 5], LAVA)
  pump(fx, [8, 3, 5], 'up', 'east', 32)
  copyGlass(fx, [8, 4, 5], 'y')
  copyPipe(fx, [8, 5, 5], 'down', 'south')
  for (let z = 6; z < 8; z++) copyGlass(fx, [8, 5, z], 'z')
  copyPipe(fx, [8, 5, 8], 'north', 'east')
  copyPipe(fx, [9, 5, 8], 'west', 'south')
  if (spout.join() !== '9,5,9') throw new Error(spout.join())
  return fx
}

/** 5：遠心分離機で水を溶岩に変え、液体の送信機で離れたスパウトへ送る。遠心分離機は 256 RPM */
function centrifugeLine(group = ''): BlueprintFixture {
  const fx = rig().size([22, 9, 12])
  const net = [4, `factory-fluid${group}`] as const
  const machine: Vec3 = [4, 4, 4]
  fx.place(machine, 'estrogen:centrifuge')
  // 大歯車から小歯車へ、2倍の速さで回す
  creativeMotor(cog(shaft(fx, [2, 3, 3], 'y'), [2, 2, 3], 'y'), [2, 1, 3], 'up', 128)
  copyCog(fx, [2, 4, 3], 'y', true)
  copyCog(fx, [3, 4, 2], 'y')
  copyCog(fx, [4, 4, 2], 'y')
  copyCog(fx, [4, 4, 3], 'y')
  creativeTank(fx, [4, 3, 6], 'minecraft:water')
  pump(fx, [4, 3, 5], 'north', 'east')
  tank(fx, go(machine, 'down'), null)
  tank(fx, go(machine, 'up'), null)
  pump(fx, [5, 5, 4], 'east', 'south')
  transmitter(fx, [6, 5, 4], 'fluid', net)
  const spout = bucketLine(fx, [11, 2, 8])
  transmitter(fx, go(spout, 'north', 3), 'fluid', net)
  pump(fx, go(spout, 'north', 2), 'south', 'east')
  return copyPipe(fx, go(spout, 'north'), 'north', 'south')
}

/** テスラコイル1台。長く充電する物を流し、1分あたりの数を測る */
function chargingRate(): BlueprintFixture {
  const fx = rig().size([14, 7, 8])
  feed(belt(fx, [1, 2, 3], [8, 2, 3]), [2, 3, 3], 'south')
  creativeMotor(fx, [1, 2, 4], 'north', 32)
  fx.place([5, 4, 3], CA('tesla_coil'), { facing: 'up', powered: 'false' }).place([5, 5, 3], CA('creative_energy'), { facing: 'north' })
  return chest(chute(fx, [9, 2, 3]), [9, 1, 3])
}

/** アドオンの機械1台の速さの試験台 */
export const ADDON_RATE_RIGS: readonly FactoryRig[] = [
  { id: 'rate-addon-charging', title: 'テスラコイル1台（1個 60000 E）', build: chargingRate, ports: [input([2, 3, 2], 'minecraft:clay')] },
]

export const ADDON_FACTORY_RIGS: readonly FactoryRig[] = [
  { id: 'addon-factory-1-rolling', title: '離れた送信機の回転で、花崗岩を圧延し、プレスに通す', build: rollingLine, ports: [input([2, 3, 2], 'minecraft:granite')] },
  { id: 'addon-factory-2-warehouse', title: '物の送信機の倉庫から、石臼と圧延機へ分ける', build: warehouseLine, ports: [input([2, 4, 1], 'minecraft:tuff'), input([2, 4, 6], 'minecraft:diorite')] },
  { id: 'addon-factory-3-charging', title: '発電機と電線で動くベルトの上で、レンガを充電する', build: chargingLine, ports: [input([7, 3, 3], 'minecraft:bricks')] },
  { id: 'addon-factory-4-foundry', title: '液体のバーナーで安山岩を溶かし、バケツに入れる', build: foundryLine, ports: [input([2, 3, 3], 'minecraft:andesite'), input([6, 4, 8], 'minecraft:bucket')] },
  { id: 'addon-factory-5-centrifuge', title: '遠心分離機の液体を、離れたスパウトでバケツに入れる', build: centrifugeLine, ports: [input([12, 3, 7], 'minecraft:bucket')] },
]
