// 試験台：アイテムドレインが抜いた液体の行き先と、スパウトのタンクの中身（#376）。画面なしのサーバーで比べる。
// ドレインのタンク（1500 mB）には、初めから 1000 mB を入れておく。運び出されなければ、1個目のバケツから止まる。
// 規則は docs/create-throughput.md の `TP-ITEM-DRAIN`・`TP-JAM-DRAIN`・`TP-SMART-PIPE-DRAIN`・`TP-SPOUT-REFILL`。

import { nbt, type RawNbt } from '../../../../src/domain/nbt'
import type { Vec3 } from '../../../../src/domain/vec3'
import type { BlueprintFixture } from '../../blueprintFixture'
import { itemInput, motor, rig, type TestRig, W } from '../rigHelpers'
import { creativeTank } from './boilerFlow'
import { eastBelt } from './jamsFluids'

const WATER = 'minecraft:water'
const HONEY = 'create:honey'

/** ドレイン・スパウトの1つのタンク。Fabric と NeoForge の両方の形で書く */
function savedTank(id: string, fluid: string): RawNbt {
  const content = nbt.compound({
    Variant: nbt.compound({ fluid: nbt.string(fluid) }),
    Amount: nbt.long(81000n),
    Fluid: nbt.compound({ id: nbt.string(fluid), amount: nbt.int(1000) }),
  })
  const level = nbt.compound({ Speed: nbt.float(0), Target: nbt.float(0), Value: nbt.float(0) })
  return nbt.compound({ id: nbt.string(id), Tanks: nbt.list('compound', [nbt.compound({ TankContent: content, Level: level })]) })
}

/** ドレインの下 (4,2,z) の管。smart はスマートな液体の管のフィルター */
interface Outlet {
  readonly pump: 'down' | 'up'
  readonly smart?: string
}

interface Column {
  readonly label: string
  readonly item: string
  readonly fluid?: string
  readonly outlet?: Outlet
}

const WATER_BUCKET = 'minecraft:water_bucket'
const COLUMNS: readonly Column[] = [
  { label: '液体の入っていない物', item: 'minecraft:stick' },
  { label: '運び出す管がない', item: WATER_BUCKET },
  { label: 'ポンプが運び出す', item: WATER_BUCKET, outlet: { pump: 'down' } },
  { label: 'ポンプが逆向き', item: WATER_BUCKET, outlet: { pump: 'up' } },
  { label: 'ハチミツ入りの瓶', item: 'minecraft:honey_bottle', fluid: HONEY, outlet: { pump: 'down' } },
  { label: 'スマートな液体の管が通す', item: WATER_BUCKET, outlet: { pump: 'down', smart: WATER_BUCKET } },
  { label: 'スマートな液体の管が通さない', item: WATER_BUCKET, outlet: { pump: 'down', smart: 'minecraft:lava_bucket' } },
]

const zOf = (i: number): number => 1 + i * 4

/** 東へ進むベルト [1..3,3,z] → ドレイン (4,3,z) → デポ (5,3,z)。ドレインの下に、管・ポンプ・クリエイティブの流体タンク */
function drains(): BlueprintFixture {
  const fx = rig().size([7, 5, 4 * COLUMNS.length])
  COLUMNS.forEach(({ fluid = WATER, outlet }, i) => {
    const z = zOf(i)
    eastBelt(fx, 3, z, 1, 3).place([4, 3, z], 'create:item_drain', {}, savedTank('create:item_drain', fluid)).place([5, 3, z], 'create:depot', W)
    if (!outlet) return
    creativeTank(fx, [4, 0, z], fluid)
      .place([4, 1, z], 'create:mechanical_pump', { facing: outlet.pump, ...W })
      .place([5, 1, z], 'create:cogwheel', { axis: 'y', ...W })
      .place([5, 0, z], 'create:creative_motor', { facing: 'up' }, motor(64))
    if (outlet.smart === undefined) {
      fx.place([4, 2, z], 'create:fluid_pipe', { north: 'false', south: 'false', east: 'false', west: 'false', up: 'true', down: 'true', ...W })
    } else {
      const filter = nbt.compound({ id: nbt.string(outlet.smart), Count: nbt.byte(1) })
      fx.place([4, 2, z], 'create:smart_fluid_pipe', { face: 'wall', facing: 'east', ...W }, nbt.compound({ id: nbt.string('create:smart_fluid_pipe'), Filter: filter, FilterAmount: nbt.int(64) }))
    }
  })
  return fx
}

const SPOUTS: readonly { readonly label: string; readonly fluid: string; readonly item: string }[] = [
  { label: '水が残っている', fluid: WATER, item: 'minecraft:bucket' },
  { label: 'タンクが空', fluid: 'minecraft:empty', item: 'minecraft:bucket' },
]

/** デポ (1,0,z) と、2段上の、管のないスパウト */
function spouts(): BlueprintFixture {
  const fx = rig().size([3, 3, 4 * SPOUTS.length])
  SPOUTS.forEach(({ fluid }, i) => fx.place([1, 0, zOf(i)], 'create:depot', W).place([1, 2, zOf(i)], 'create:spout', {}, savedTank('create:spout', fluid)))
  return fx
}

export const ITEM_DRAIN_RIGS: readonly TestRig[] = [
  {
    id: 'fluid-9-item-drain',
    issue: 376,
    title: 'アイテムドレイン：抜いた液体が運び出されなければ、タンクが満杯になって止まる',
    rules: ['TP-ITEM-DRAIN', 'TP-JAM-DRAIN', 'TP-SMART-PIPE-DRAIN'],
    build: drains,
    ports: COLUMNS.map(({ item }, i) => ({ ...itemInput([2, 3, zOf(i)], item, 0.1), id: `belt-${i}` })),
    steps: [`ベルトに物を置く（${COLUMNS.map((c, i) => `${i + 1}列目は ${c.item}`).join('、')}）`, '1・3・5・6列目だけ、東のデポに物（棒・バケツ・ガラス瓶・バケツ）が届くかを見る'],
    watch: COLUMNS.map(({ label }, i) => ({ pos: [4, 3, zOf(i)] as Vec3, label })),
    check: () => [],
  },
  {
    id: 'fluid-10-saved-tank',
    issue: 376,
    title: 'スパウト：管がなくても、タンクに残っている液体は入れる。空なら入れない',
    rules: ['TP-SPOUT-REFILL', 'TP-SPOUT-FLUID'],
    build: spouts,
    ports: SPOUTS.map(({ item }, i) => ({ ...itemInput([1, 0, zOf(i)], item, 0.1), id: `depot-${i}` })),
    steps: ['デポにバケツを置く', '1列目は水入りバケツになり、2列目は変わらないかを見る。1列目にもう1つバケツを置くと、入らないかを見る'],
    watch: SPOUTS.map(({ label }, i) => ({ pos: [1, 0, zOf(i)] as Vec3, label })),
    check: () => [],
  },
]
