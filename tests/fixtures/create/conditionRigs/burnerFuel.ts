// 試験台：デプロイヤーが手の燃料をブレイズバーナーに入れ、上のベイスンを熱する（#376）。画面なしのサーバーで比べる。
// 規則は docs/create-throughput.md の `TP-BURNER-FED`・`TP-BLOCK-DEPLOYER-HAND`・`TP-BURNER-HEAT`。

import { nbt } from '../../../../src/domain/nbt'
import type { Vec3 } from '../../../../src/domain/vec3'
import type { BlueprintFixture } from '../../blueprintFixture'
import { handInventory, itemInput, motor, rig, type TestRig } from '../rigHelpers'
import { burner, mixer } from './processing'

const COLUMNS: readonly { readonly z: number; readonly label: string; readonly hand: string; readonly item: string }[] = [
  { z: 1, label: '手に石炭・板チョコ', hand: 'minecraft:coal', item: 'create:bar_of_chocolate' },
  { z: 6, label: '手にブレイズケーキ・丸石', hand: 'create:blaze_cake', item: 'minecraft:cobblestone' },
]

/** くすぶるバーナー (1,0,z) と、その上のベイスンとミキサー。2つ東に、西を向いたデプロイヤー (3,0,z) */
function build(): BlueprintFixture {
  const fx = rig().size([5, 5, 9])
  for (const { z, hand } of COLUMNS) {
    mixer(burner(fx, [1, 0, z], 'smouldering'), z)
      .place(
        [3, 0, z],
        'create:deployer',
        { facing: 'west', axis_along_first: 'false' },
        nbt.compound({ id: nbt.string('create:deployer'), Mode: nbt.string('USE'), State: nbt.string('WAITING'), Timer: nbt.int(0), Inventory: handInventory(hand), HeldItem: nbt.compound({ id: nbt.string(hand), Count: nbt.byte(1) }) }),
      )
      .place([3, 0, z + 1], 'create:creative_motor', { facing: 'north' }, motor(64))
  }
  return fx
}

export const BURNER_FUEL_RIGS: readonly TestRig[] = [
  {
    id: 'start-7-burner-fuel',
    issue: 376,
    title: 'デプロイヤー：手の燃料をブレイズバーナーに入れると、上のベイスンが熱くなる',
    rules: ['TP-BURNER-FED', 'TP-BLOCK-DEPLOYER-HAND', 'TP-BURNER-HEAT'],
    build,
    ports: COLUMNS.map(({ z, item }) => ({ ...itemInput([1, 1, z], item, 0.1), id: `basin-${z}` })),
    steps: ['ベイスンに、1列目は板チョコ、2列目は丸石を入れる', '1列目はチョコレートの液体、2列目は溶岩ができるかを見る'],
    watch: COLUMNS.map(({ z, label }) => ({ pos: [1, 1, z] as Vec3, label })),
    check: () => [],
  },
]
