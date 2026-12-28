// 実際に使う規模の設計図（docs/verification.md「完了の基準」の条件 4）。何台もの機械をつないだ生産ラインを、画面なしのサーバーで続けて動かして比べる。
// 試験台（testRigs.ts）は規則を1つずつ確かめる。ここは、規則を組み合わせたときに合うかを確かめる。

import type { VirtualPort } from '../../../src/calc/virtualPort'
import type { RecipeBook } from '../../../src/io/modpack/recipes'
import type { BlueprintFixture } from '../blueprintFixture'
import { creativeTank } from './conditionRigs/boilerFlow'
import { burner } from './conditionRigs/processing'
import { arm, belt, chest, chute, cog, creativeMotor, deployer, feed, input, saw, shaft, sort, type FactoryRig } from './lineParts'
import { rig, W } from './rigHelpers'

/**
 * 1：鉄の原石 → 粉砕ホイール → 経験値の粒を分ける → 扇風機で焼く。
 * 上のベルト (y=5) が原石を運び、シュートで粉砕ホイールへ落とす。下のベルト (y=1) の上を、東の扇風機の熱い風が通る。
 * 粉砕ホイールは、1つのモーターで内向きに回す
 */
function oreLine(): BlueprintFixture {
  const fx = rig().size([19, 8, 7])
  feed(belt(fx, [1, 5, 2], [4, 5, 2]), [2, 6, 2], 'south')
  creativeMotor(fx, [1, 5, 3], 'north', 32)
  chute(chute(fx, [5, 5, 2]), [5, 4, 2])
  fx.place([4, 3, 2], 'create:crushing_wheel', { axis: 'z' })
    .place([5, 3, 2], 'create:crushing_wheel_controller', { facing: 'down', valid: 'true' })
    .place([6, 3, 2], 'create:crushing_wheel', { axis: 'z' })
  // 西の輪の軸をチェーンで1つ東へ移し、歯車で逆に回して東の輪へ伝える
  fx.place([4, 3, 3], 'create:encased_chain_drive', { axis: 'z', axis_along_first: 'true', part: 'start' })
    .place([5, 3, 3], 'create:encased_chain_drive', { axis: 'z', axis_along_first: 'true', part: 'end' })
  shaft(cog(cog(fx, [5, 3, 4], 'z'), [6, 3, 4], 'z'), [6, 3, 3], 'z')
  creativeMotor(fx, [4, 3, 4], 'north', 128)
  // 間を空けると、落ちる物が扇風機の風で流される
  belt(chute(fx, [5, 2, 2]), [5, 1, 2], [14, 1, 2])
  creativeMotor(fx, [14, 1, 3], 'north', 16)
  sort(fx, [7, 2, 2], 'south', 'create:experience_nugget')
  burner(fx, [16, 2, 2], 'kindled')
  creativeMotor(fx, [18, 2, 2], 'west', 256)
  fx.place([17, 2, 2], 'create:encased_fan', { facing: 'west' })
  return chest(chute(fx, [15, 1, 2]), [15, 0, 2])
}

/** 2：銅と亜鉛 → 熱したベイスンで混ぜて真鍮 → プレスで真鍮の板 */
function brassLine(): BlueprintFixture {
  const fx = rig().size([16, 7, 8])
  feed(belt(fx, [1, 2, 4], [5, 2, 4]), [2, 3, 4], 'south')
  creativeMotor(fx, [1, 2, 5], 'north', 32)
  feed(belt(fx, [11, 2, 4], [7, 2, 4]), [10, 3, 4], 'south')
  creativeMotor(fx, [11, 2, 5], 'north', -32)
  burner(fx, [6, 1, 4], 'kindled').place([6, 2, 4], 'create:basin', { facing: 'south' }).place([6, 4, 4], 'create:mechanical_mixer', {})
  creativeMotor(cog(fx, [6, 4, 3], 'y'), [6, 5, 3], 'down', 128)
  belt(fx, [6, 1, 5], [13, 1, 5])
  creativeMotor(fx, [13, 1, 6], 'north', 32)
  creativeMotor(fx.place([9, 3, 5], 'create:mechanical_press', { facing: 'north' }), [9, 3, 6], 'north', 128)
  return chest(chute(fx, [14, 1, 5]), [14, 0, 5])
}

/**
 * 3：蒸気エンジン2台で動かすパン工場。小麦 → 石臼 → 種を分ける → 水と混ぜて生地 → 扇風機で燻してパン。
 * エンジンの軸 (6,3,z) が主軸。ベルトの片方の端の軸は主軸の一部で、石臼・次のベルト・ミキサーへは歯車とギアボックスで伝える
 */
function breadLine(): BlueprintFixture {
  const fx = rig().size([32, 9, 13])
  for (const x of [2, 3]) {
    for (const z of [5, 6]) {
      burner(fx, [x, 2, z], 'kindled')
      for (let i = 0; i < 4; i++) {
        const shape = `window_${z === 5 ? 'n' : 's'}${x === 2 ? 'w' : 'e'}`
        fx.place([x, 3 + i, z], 'create:fluid_tank', { bottom: String(i === 0), top: String(i === 3), shape, light_level: '0' })
      }
    }
  }
  creativeTank(fx, [0, 3, 5]).place([1, 3, 5], 'create:mechanical_pump', { facing: 'east', ...W })
  creativeMotor(cog(fx, [1, 3, 6], 'x'), [0, 3, 6], 'east', 128)
  for (const z of [5, 6]) fx.place([4, 3, z], 'create:steam_engine', { face: 'wall', facing: 'east', ...W }).place([6, 3, z], 'create:powered_shaft', { axis: 'z', ...W })
  for (const z of [7, 8, 9]) shaft(fx, [6, 3, z], 'z')
  // 小麦のベルト。大歯車から小歯車へ、先のベルトを2倍の速さで回す。石臼は、ミキサーが追いつく速さにする
  feed(belt(fx, [6, 3, 10], [12, 3, 10]), [8, 4, 10], 'south')
  cog(cog(fx, [12, 3, 11], 'z', true), [13, 2, 11], 'z')
  creativeMotor(fx.place([13, 3, 10], 'create:millstone', {}), [13, 2, 10], 'up', 16)
  // 小麦粉のベルト。種を分けて、ベイスンへ
  belt(cog(fx, [14, 2, 11], 'z'), [14, 2, 10], [18, 2, 10])
  fx.place([14, 3, 10], 'create:andesite_belt_funnel', { facing: 'east', shape: 'retracted', powered: 'false', ...W })
  sort(fx, [16, 3, 10], 'south', 'minecraft:wheat_seeds')
  fx.place([18, 2, 9], 'create:gearbox', { axis: 'x' }).place([19, 2, 10], 'create:basin', { facing: 'east' }).place([19, 4, 10], 'create:mechanical_mixer', {})
  cog(cog(shaft(fx, [18, 3, 9], 'y'), [18, 4, 9], 'y'), [19, 4, 9], 'y')
  // ベイスンの水
  creativeTank(fx, [21, 2, 11]).place([20, 2, 11], 'create:mechanical_pump', { facing: 'west', ...W })
  creativeMotor(cog(fx, [20, 2, 12], 'x'), [21, 2, 12], 'west', 128)
  fx.place([19, 2, 11], 'create:fluid_pipe', { north: 'true', east: 'true', south: 'false', west: 'false', up: 'false', down: 'false', ...W })
  // 生地のベルト
  belt(fx, [20, 1, 10], [27, 1, 10])
  creativeMotor(fx, [27, 1, 11], 'north', 16)
  burner(fx, [29, 2, 10], 'smouldering')
  creativeMotor(fx.place([30, 2, 10], 'create:encased_fan', { facing: 'west' }), [31, 2, 10], 'west', 256)
  return chest(chute(fx, [28, 1, 10]), [28, 0, 10])
}

/** 4：原木 → ソー2台で板材 → 機械アームが、樽3つへ順番に仕分ける */
function woodLine(): BlueprintFixture {
  const fx = rig().size([20, 6, 9])
  feed(belt(fx, [1, 2, 4], [4, 2, 4]), [2, 3, 4], 'south')
  creativeMotor(fx, [1, 2, 5], 'north', 64)
  creativeMotor(saw(fx, [5, 2, 4], 'minecraft:stripped_oak_log'), [5, 2, 5], 'north', -128)
  belt(fx, [6, 2, 4], [8, 2, 4])
  creativeMotor(fx, [6, 2, 5], 'north', 64)
  creativeMotor(saw(fx, [9, 2, 4], 'minecraft:oak_planks'), [9, 2, 5], 'north', -128)
  belt(fx, [10, 2, 4], [13, 2, 4])
  creativeMotor(fx, [10, 2, 5], 'north', 64)
  fx.place([14, 2, 4], 'create:depot', W)
  arm(fx, [16, 2, 4], [14, 2, 4], [[16, 2, 2], [18, 2, 4], [16, 2, 6]])
  return creativeMotor(cog(fx, [17, 2, 4], 'y'), [17, 1, 4], 'up', 128)
}

/** 5：樹皮を剥いだ原木 → デプロイヤー2台が安山岩合金と丈夫な板を付けて、安山岩ケーシング、鉄道ケーシング。付ける物は、上のチェストからシュートで入れる */
function casingLine(): BlueprintFixture {
  const fx = rig().size([15, 8, 7])
  feed(belt(fx, [1, 1, 3], [12, 1, 3]), [2, 2, 3], 'south')
  creativeMotor(fx, [1, 1, 4], 'north', 32)
  for (const [x, item] of [[5, 'create:andesite_alloy'], [9, 'create:sturdy_sheet']] as const) {
    deployer(fx, [x, 3, 3], item)
    chest(chute(fx, [x, 4, 3]), [x, 5, 3])
  }
  creativeMotor(fx, [5, 3, 4], 'north', 128)
  creativeMotor(fx, [9, 3, 4], 'north', 128)
  return chest(chute(fx, [13, 1, 3]), [13, 0, 3])
}

/**
 * 混ぜる材料を、Modpack のレシピにある物に替える。銅と亜鉛から真鍮を作れない Modpack（Create Astral の実物）では、亜鉛の代わりにアメジストの欠片を使う
 */
export function mixablePorts(ports: readonly VirtualPort[], recipes: RecipeBook | null | undefined): readonly VirtualPort[] {
  const mixing = recipes?.recipes.filter((r) => r.type === 'create:mixing' && r.items.length + r.tags.length === 2 && !r.fluidAmount) ?? []
  const brass = mixing.some((r) => r.results.some((o) => o.item === 'create:brass_ingot'))
  if (brass || !mixing.some((r) => r.items.includes('minecraft:amethyst_shard'))) return ports
  return ports.map((p) => (p.items?.item === 'create:zinc_ingot' ? { ...p, items: { item: 'minecraft:amethyst_shard' } } : p))
}

export const FACTORY_RIGS: readonly FactoryRig[] = [
  { id: 'factory-1-ore', title: '鉄の原石を砕き、扇風機で焼く。経験値の粒を分ける', build: oreLine, ports: [input([2, 6, 1], 'minecraft:raw_iron')], chance: ['create:experience_nugget'] },
  { id: 'factory-2-brass', title: '銅ともう1つの材料を熱して混ぜ、プレスに通す', build: brassLine, ports: [input([2, 3, 3], 'minecraft:copper_ingot'), input([10, 3, 3], 'create:zinc_ingot')] },
  { id: 'factory-3-bread', title: '蒸気エンジンで動くパン工場', build: breadLine, ports: [input([8, 4, 9], 'minecraft:wheat')], chance: ['minecraft:wheat_seeds', 'minecraft:bread'] },
  { id: 'factory-4-wood', title: '原木を板材に切り、機械アームで3つのチェストに分ける', build: woodLine, ports: [input([2, 3, 3], 'minecraft:oak_log')], batch: { 'minecraft:oak_planks': 64 } },
  {
    id: 'factory-5-casing',
    title: 'デプロイヤー2台で、原木に安山岩合金と丈夫な板を順に付ける',
    build: casingLine,
    ports: [input([2, 2, 2], 'minecraft:stripped_oak_log'), input([5, 5, 3], 'create:andesite_alloy'), input([9, 5, 3], 'create:sturdy_sheet')],
  },
]
