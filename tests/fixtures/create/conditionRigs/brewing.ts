// 試験台：ミキサーの醸造と、液体だけができるレシピ（#376）。画面なしのサーバーで比べる。
// 規則は docs/create-throughput.md の `TP-BREWING-MIX`・`TP-BASIN-FLUID-RESULT`・`TP-BASIN-HEAT`。

import type { Vec3 } from '../../../../src/domain/vec3'
import type { BlueprintFixture } from '../../blueprintFixture'
import { itemInput, motor, rig, type TestRig, W } from '../rigHelpers'
import { waterSource } from './jamsFluids'
import { type Burner, burner, mixer } from './processing'

const COLUMNS: readonly { readonly z: number; readonly label: string; readonly blaze: Burner; readonly water: boolean; readonly item: string }[] = [
  { z: 1, label: '水・熱する・ネザーウォート', blaze: 'kindled', water: true, item: 'minecraft:nether_wart' },
  { z: 8, label: '水・熱する・レッドストーンの粉', blaze: 'kindled', water: true, item: 'minecraft:redstone' },
  { z: 15, label: '水・熱が足りない・ネザーウォート', blaze: 'smouldering', water: true, item: 'minecraft:nether_wart' },
  { z: 22, label: '水なし・熱する・ネザーウォート', blaze: 'kindled', water: false, item: 'minecraft:nether_wart' },
  { z: 29, label: '強く熱する・丸石', blaze: 'seething', water: false, item: 'minecraft:cobblestone' },
  { z: 36, label: '熱する・板チョコ', blaze: 'kindled', water: false, item: 'create:bar_of_chocolate' },
]

/** ブレイズバーナー (1,0,z) の上のベイスンとミキサー。水のある列は、南のポンプ (1,1,z+1) が水を送る */
function build(): BlueprintFixture {
  const fx = rig().size([4, 5, 38])
  for (const { z, blaze, water } of COLUMNS) {
    mixer(burner(fx, [1, 0, z], blaze), z)
    if (!water) continue
    waterSource(fx, [1, 1, z + 3])
      .place([0, 1, z + 3], 'minecraft:glass', {})
      .place([1, 1, z + 2], 'create:fluid_pipe', { north: 'true', south: 'true', east: 'false', west: 'false', up: 'false', down: 'false', ...W })
      .place([1, 1, z + 1], 'create:mechanical_pump', { facing: 'north', ...W })
      .place([2, 1, z + 1], 'create:cogwheel', { axis: 'z', ...W })
      .place([2, 1, z], 'create:creative_motor', { facing: 'south' }, motor(64))
  }
  return fx
}

export const BREWING_RIGS: readonly TestRig[] = [
  {
    id: 'recipe-11-brewing',
    issue: 376,
    title: 'ミキサー：熱した水から薬の液体を醸造する。強く熱した丸石は溶岩になる',
    rules: ['TP-BREWING-MIX', 'TP-BASIN-FLUID-RESULT', 'TP-BASIN-HEAT', 'TP-BASIN-SUPPLIED'],
    build,
    ports: COLUMNS.map(({ z, item }) => ({ ...itemInput([1, 1, z], item, 0.1), id: `basin-${z}` })),
    steps: [`ベイスンに物を入れる（${COLUMNS.map((c, i) => `${i + 1}列目は ${c.item}`).join('、')}）`, '1列目は奇妙なポーション、2列目はありふれたポーション、5列目は溶岩、6列目はチョコレートの液体ができ、ほかは変わらないかを見る'],
    watch: COLUMNS.map(({ z, label }) => ({ pos: [1, 1, z] as Vec3, label })),
    check: () => [],
  },
]
