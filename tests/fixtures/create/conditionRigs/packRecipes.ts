// 試験台：レシピの読み方と、ゲームがレシピを探す順（#376）。レシピは試験台だけのもの（rigRecipes.ts）をデータパックで足す。
// 規則は docs/create-throughput.md の `TP-RECIPE-ORDER`・`TP-RECIPE-INGREDIENTS`・`TP-RECIPE-INGREDIENT-LIST`・`TP-RECIPE-MANUAL-ONLY`。

import type { VirtualPort } from '../../../../src/calc/virtualPort'
import type { Vec3 } from '../../../../src/domain/vec3'
import type { BlueprintFixture } from '../../blueprintFixture'
import { expectRpm, itemInput, motor, rig, type TestRig, W } from '../rigHelpers'
import { FOLDER_ITEMS, ORDER_ITEMS, RIG_PACK } from '../rigRecipes'

const input = (id: string, pos: Vec3, item: string): VirtualPort => ({ ...itemInput(pos, item, 0.1), id })
const PACK_STEP = `レシピのデータパック（書き出したフォルダの saves/check/datapacks/${RIG_PACK}）を、ワールドの datapacks に入れる`

/** プレスで打つ物。先の6つはレシピが5つずつ、次の3つは「どれか」の材料（スポンジかケーキ）と、当てはまらない物、最後の3つはフォルダの名前で結果が変わる物 */
const PRESSED: readonly { readonly z: number; readonly item: string }[] = [...ORDER_ITEMS, 'minecraft:sponge', 'minecraft:cake', 'minecraft:saddle', ...FOLDER_ITEMS].map((item, i) => ({ z: 1 + 2 * i, item }))

function pressRig(): BlueprintFixture {
  const fx = rig().size([3, 5, 2 * PRESSED.length + 1])
  for (const { z } of PRESSED) {
    fx.place([1, 1, z], 'create:depot', W)
      .place([1, 3, z], 'create:mechanical_press', { facing: 'east' })
      .place([0, 3, z], 'create:creative_motor', { facing: 'east' }, motor(128))
  }
  return fx
}

const MIXED: readonly { readonly z: number; readonly items: readonly string[] }[] = [
  { z: 1, items: ['minecraft:bell', 'minecraft:lectern'] },
  { z: 5, items: ['minecraft:loom', 'minecraft:composter'] },
  { z: 9, items: ['minecraft:grindstone', 'minecraft:smoker'] },
  { z: 13, items: ['minecraft:cauldron', 'minecraft:anvil'] },
]

function mixerRig(): BlueprintFixture {
  const fx = rig().size([4, 5, 15])
  for (const { z } of MIXED) {
    fx.place([1, 1, z], 'create:basin', { facing: 'down' })
      .place([2, 2, z], 'create:creative_motor', { facing: 'up' }, motor(128))
      .place([2, 3, z], 'create:cogwheel', { axis: 'y', ...W })
      .place([1, 3, z], 'create:mechanical_mixer', {})
  }
  return fx
}

export const PACK_RECIPE_RIGS: readonly TestRig[] = [
  {
    id: 'recipe-13-press-order',
    issue: 376,
    title: 'プレス：材料に合うレシピが5つある物は、ゲームが探す順で最初のレシピになる',
    rules: ['TP-RECIPE-ORDER', 'TP-RECIPE-INGREDIENTS', 'TP-RECIPE-TAGS', 'TP-RECIPE-FOLDER'],
    build: pressRig,
    ports: PRESSED.map(({ z, item }) => input(`press-${z}`, [1, 1, z], item)),
    steps: [
      PACK_STEP,
      `北から順に、12個のデポに ${PRESSED.map((p) => p.item).join('・')} を置く`,
      '先の6つがどの色の染料になるか、スポンジとケーキが粘土玉になるか、鞍が変わらないかを見る',
      '望遠鏡は、1.18.2 では赤、1.21.1 では緑の染料になるかを見る。羽根になるのは、1.18.2 では時計だけ、1.21.1 ではコンパスだけかを見る',
    ],
    watch: PRESSED.map(({ z }, i) => ({ pos: [1, 1, z] as Vec3, label: `${i + 1}列目のデポ` })),
    check: (r) => PRESSED.flatMap(({ z }) => expectRpm(r, [1, 3, z], 128)),
  },
  {
    id: 'recipe-14-manual-only',
    issue: 376,
    title: 'ミキサー：手で作るだけの作業台のレシピは使わない。同じ材料が2つ要るレシピも読む',
    rules: ['TP-RECIPE-MANUAL-ONLY', 'TP-RECIPE-INGREDIENT-LIST'],
    build: mixerRig,
    ports: MIXED.flatMap(({ z, items }) => items.map((item) => input(`${item}-${z}`, [1, 1, z], item))),
    dropCount: 4,
    steps: [
      PACK_STEP,
      `北から順に、4つのベイスンに ${MIXED.map((m) => m.items.join(' と ')).join('、')} を入れる`,
      '1列目はレンガ、3列目は棒、4列目は火打石になり、2列目（ID が _manual_only で終わる作業台のレシピ）は変わらないかを見る',
    ],
    watch: MIXED.map(({ z }, i) => ({ pos: [1, 1, z] as Vec3, label: `${i + 1}列目のベイスン` })),
    check: (r) => MIXED.flatMap(({ z }) => expectRpm(r, [1, 3, z], -128)),
  },
]
