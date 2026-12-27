// 試験台：扇風機の風の中に落ちて、とどまった物（#376）。画面なしのサーバーで比べる。
// 規則は docs/create-throughput.md の `TP-FAN-DROPPED`。

import { nbt } from '../../../../src/domain/nbt'
import type { Vec3 } from '../../../../src/domain/vec3'
import type { BlueprintFixture } from '../../blueprintFixture'
import { expectRpm, itemInput, motor, rig, type TestRig, W } from '../rigHelpers'
import { barrel, hopper } from './containers'
import { burner } from './processing'

/** windY は風の高さ（1 はファンネルと同じ、2 はその上） */
const DROPS: readonly { readonly z: number; readonly windY: number; readonly filter: string; readonly hot: boolean }[] = [
  { z: 1, windY: 1, filter: 'minecraft:iron_ingot', hot: true },
  { z: 5, windY: 2, filter: 'minecraft:iron_ingot', hot: true },
  { z: 9, windY: 1, filter: 'minecraft:gold_ingot', hot: true },
  { z: 13, windY: 1, filter: 'minecraft:iron_ingot', hot: false },
]

/**
 * 東へ吹く扇風機 → 燃えているバーナー → x=3 のマス。x=3 は、上から ホッパー・シュート・空気・上を向いた入れる真鍮のファンネル・樽。
 * 物は、シュートから落ちてファンネルに断られる。風で流されないように、ファンネルと空気の周りをガラスで囲む
 */
function fanDropRig(): BlueprintFixture {
  const fx = rig().size([6, 6, 15])
  for (const { z, windY, filter, hot } of DROPS) {
    const funnel = nbt.compound({
      id: nbt.string('create:funnel'),
      Filter: nbt.compound({ id: nbt.string(filter), Count: nbt.byte(1) }),
      FilterAmount: nbt.int(64),
      TransferCooldown: nbt.int(0),
    })
    fx.place([0, windY, z], 'create:creative_motor', { facing: 'east' }, motor(64)).place([1, windY, z], 'create:encased_fan', { facing: 'east' })
    if (hot) burner(fx, [2, windY, z], 'kindled')
    for (const y of [1, 2]) for (const at of [[4, y, z], [3, y, z - 1], [3, y, z + 1]] as const) fx.place(at, 'minecraft:glass', {})
    fx.place([3, 1, z], 'create:brass_funnel', { extracting: 'false', facing: 'up', powered: 'false', ...W }, funnel)
    fx.place([3, 3, z], 'create:chute', { facing: 'down', shape: 'normal', ...W })
    hopper(barrel(fx, [3, 0, z]), [3, 4, z])
  }
  return fx
}

export const FAN_DROP_RIGS: readonly TestRig[] = [
  {
    id: 'start-9-fan-dropped',
    issue: 376,
    title: '扇風機：フィルターに断られて風の中にとどまる物は、焼いてからもう一度ファンネルに入る',
    rules: ['TP-FAN-DROPPED'],
    build: fanDropRig,
    ports: DROPS.map(({ z }) => ({ ...itemInput([3, 4, z], 'minecraft:raw_iron', 0.1), id: `drop-${z}` })),
    steps: [
      '4つのホッパーに鉄の原石を入れる',
      '1列目の樽だけに鉄のインゴットが入るかを見る',
      '2列目（風がファンネルの1段上）、3列目（フィルターが金のインゴット）、4列目（熱源なし）の樽は空のままかを見る',
    ],
    watch: DROPS.map(({ z }, i) => ({ pos: [3, 1, z] as Vec3, label: `${i + 1}列目のファンネル` })),
    check: (r) => DROPS.flatMap(({ z, windY }) => expectRpm(r, [1, windY, z], 64)),
  },
]
