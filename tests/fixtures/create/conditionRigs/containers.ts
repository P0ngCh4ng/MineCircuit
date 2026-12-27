// 試験台：入れ物のつながり、コンポスター、2段上の機械、組み立て工程（#376）。画面なしのサーバーで比べる。
// 規則は docs/create-throughput.md の `TP-BLOCK-DOUBLE-CHEST`・`TP-BLOCK-VAULT`・`TP-VAULT-FORM`・`TP-BLOCK-COMPOSTER`・`TP-NO-COLLISION`・`TP-SEQ-STEP`・`TP-CRAFTER-GRID`。

import type { VirtualPort } from '../../../../src/calc/virtualPort'
import { nbt, type RawNbt } from '../../../../src/domain/nbt'
import type { Vec3 } from '../../../../src/domain/vec3'
import type { BlueprintFixture } from '../../blueprintFixture'
import { expectRpm, itemInput, motor, rig, type TestRig, W } from '../rigHelpers'
import { eastBelt, fluidSource } from './jamsFluids'

const input = (id: string, pos: Vec3, item: string): VirtualPort => ({ ...itemInput(pos, item, 0.1), id })
const store = (id: string): RawNbt => nbt.compound({ id: nbt.string(id), Items: nbt.list('compound') })

export function hopper(fx: BlueprintFixture, pos: Vec3, facing = 'down'): BlueprintFixture {
  return fx.place(pos, 'minecraft:hopper', { facing, enabled: 'true' }, store('minecraft:hopper'))
}

export function barrel(fx: BlueprintFixture, pos: Vec3): BlueprintFixture {
  return fx.place(pos, 'minecraft:barrel', { facing: 'up', open: 'false' }, store('minecraft:barrel'))
}

/** 西のブロック (1,2,z) に上のホッパーから入れ、東のブロック (2,2,z) の下のホッパーから (2,0,z) の樽へ出す */
function pair(fx: BlueprintFixture, z: number, place: (fx: BlueprintFixture) => void): void {
  hopper(fx, [1, 3, z])
  place(fx)
  barrel(hopper(fx, [2, 1, z]), [2, 0, z])
}

/** 北 (z=1) はラージチェスト、南 (z=4) は1つずつのチェスト */
function doubleChestRig(): BlueprintFixture {
  const fx = rig().size([4, 4, 6])
  const chests = (z: number, west: string, east: string) =>
    pair(fx, z, () => {
      fx.place([1, 2, z], 'minecraft:chest', { facing: 'north', type: west, ...W }, store('minecraft:chest'))
      fx.place([2, 2, z], 'minecraft:chest', { facing: 'north', type: east, ...W }, store('minecraft:chest'))
    })
  chests(1, 'left', 'right')
  chests(4, 'single', 'single')
  return fx
}

/** 北 (z=1) は長さの向き（東西）に並ぶ金庫、南 (z=4) は幅の向きに並ぶ金庫（幅 2 には 2×2 が要るので、組にならない） */
function vaultRig(): BlueprintFixture {
  const fx = rig().size([4, 4, 6])
  for (const [z, axis] of [[1, 'x'], [4, 'z']] as const) {
    pair(fx, z, () => {
      for (const x of [1, 2]) fx.place([x, 2, z], 'create:item_vault', { axis, large: 'false' })
    })
  }
  return fx
}

/** 北 (z=1) は上から、南 (z=4) は西の横から、コンポスター (1,2,z) に入れる。どちらも下のホッパーから樽へ */
function composterRig(): BlueprintFixture {
  const fx = rig().size([3, 4, 6])
  for (const z of [1, 4]) barrel(hopper(fx.place([1, 2, z], 'minecraft:composter', { level: '0' }), [1, 1, z]), [1, 0, z])
  return hopper(hopper(fx, [1, 3, 1]), [0, 2, 4], 'east')
}

const PRESSES: readonly { readonly z: number; readonly label: string; readonly between: 'none' | 'vine' | 'trapdoor'; readonly rpm: number }[] = [
  { z: 1, label: '間に何もない', between: 'none', rpm: 128 },
  { z: 4, label: '間に当たり判定のないツタ', between: 'vine', rpm: 128 },
  { z: 7, label: '間に開いたトラップドア', between: 'trapdoor', rpm: 128 },
  { z: 10, label: 'プレスが止まっている', between: 'none', rpm: 0 },
]

/** デポ (1,1,z) の2段上のプレス。間の1段を変える。東を向いたモーターで回す */
function pressGapRig(): BlueprintFixture {
  const fx = rig().size([3, 5, 12])
  for (const { z, between, rpm } of PRESSES) {
    fx.place([1, 1, z], 'create:depot', W).place([1, 3, z], 'create:mechanical_press', { facing: 'east' })
    if (rpm !== 0) fx.place([0, 3, z], 'create:creative_motor', { facing: 'east' }, motor(rpm))
    if (between === 'vine') fx.place([0, 2, z], 'minecraft:stone', {}).place([1, 2, z], 'minecraft:vine', { west: 'true', east: 'false', north: 'false', south: 'false', up: 'false' })
    if (between === 'trapdoor') fx.place([1, 2, z], 'minecraft:oak_trapdoor', { facing: 'north', half: 'bottom', open: 'true', powered: 'false', ...W })
  }
  return fx
}

/** 東へ進むベルト (z=1)。溶岩を入れるスパウト (x=2) と、プレス2台 (x=4・6) を順に通り、端のデポに出る */
function sturdySheetRig(): BlueprintFixture {
  const fx = eastBelt(rig().size([9, 6, 6]), 1, 1, 1, 7)
    .place([8, 1, 1], 'create:depot', W)
    .place([2, 3, 1], 'create:spout', {})
    .place([2, 3, 2], 'create:mechanical_pump', { facing: 'north', ...W })
    .place([2, 4, 2], 'create:cogwheel', { axis: 'z', ...W })
    .place([2, 4, 1], 'create:creative_motor', { facing: 'south' }, motor(64))
  for (const x of [4, 6]) fx.place([x, 3, 1], 'create:mechanical_press', { facing: 'south' }).place([x, 3, 0], 'create:creative_motor', { facing: 'south' }, motor(128))
  return fluidSource(fx, [2, 3, 4], 'minecraft:lava')
    .place([1, 3, 4], 'minecraft:glass', {})
    .place([2, 3, 3], 'create:fluid_pipe', { north: 'true', south: 'true', east: 'false', west: 'false', up: 'false', down: 'false', ...W })
}

/** 北を向いた 2×2 のクラフター。入力を全部つなぎ、西下 (1,1,1) がまとめ役。南のホッパーは東下 (2,1,1) だけに入れる */
function connectedCrafterRig(): BlueprintFixture {
  const at = (x: number, y: number, z: number) => nbt.compound({ X: nbt.int(x), Y: nbt.int(y), Z: nbt.int(z) })
  const connected = (controller: boolean, ...data: RawNbt[]) =>
    nbt.compound({ id: nbt.string('create:mechanical_crafter'), ConnectedInput: nbt.compound({ Controller: nbt.byte(controller ? 1 : 0), Data: nbt.list('compound', data) }) })
  const fx = rig()
    .size([4, 5, 4])
    .place([1, 1, 1], 'create:mechanical_crafter', { facing: 'north', pointing: 'down', ...W }, connected(true, at(0, 0, 0), at(1, 0, 0), at(0, 1, 0), at(1, 1, 0)))
    .place([2, 1, 1], 'create:mechanical_crafter', { facing: 'north', pointing: 'right', ...W }, connected(false, at(-1, 0, 0)))
    .place([1, 2, 1], 'create:mechanical_crafter', { facing: 'north', pointing: 'down', ...W }, connected(false, at(0, -1, 0)))
    .place([2, 2, 1], 'create:mechanical_crafter', { facing: 'north', pointing: 'right', ...W }, connected(false, at(-1, -1, 0)))
    .place([1, 3, 1], 'create:cogwheel', { axis: 'z', ...W })
    .place([1, 3, 0], 'create:creative_motor', { facing: 'south' }, motor(128))
    .place([1, 0, 1], 'minecraft:chest', { facing: 'north', type: 'single', ...W }, store('minecraft:chest'))
  return hopper(fx, [2, 1, 2], 'north')
}

export const CONTAINER_RIGS: readonly TestRig[] = [
  {
    id: 'container-1-double-chest',
    issue: 376,
    title: 'ラージチェスト：片方に入れた物を、もう片方の下のホッパーが取り出す',
    rules: ['TP-BLOCK-DOUBLE-CHEST'],
    build: doubleChestRig,
    ports: [1, 4].map((z) => input(`dirt-${z}`, [1, 3, z], 'minecraft:dirt')),
    steps: ['上のホッパー2つに土を入れる', '北（ラージチェスト）の樽だけに土が入るかを見る'],
    watch: [
      { pos: [2, 0, 1], label: '北の樽' },
      { pos: [1, 2, 4], label: '南の西側' },
    ],
    check: () => [],
  },
  {
    id: 'container-2-vault',
    issue: 376,
    title: '金庫：長さの向きに並ぶ2個は1つの入れ物、幅の向きに並ぶ2個は別の入れ物',
    rules: ['TP-BLOCK-VAULT', 'TP-VAULT-FORM'],
    build: vaultRig,
    ports: [1, 4].map((z) => input(`dirt-${z}`, [1, 3, z], 'minecraft:dirt')),
    steps: ['上のホッパー2つに土を入れる', '北の樽だけに土が入るかを見る'],
    watch: [
      { pos: [2, 0, 1], label: '北の樽' },
      { pos: [1, 2, 4], label: '南の西側' },
    ],
    check: () => [],
  },
  {
    id: 'container-3-composter',
    issue: 376,
    title: 'コンポスター：上からだけ入り、下から骨粉が出る',
    rules: ['TP-BLOCK-COMPOSTER', 'TP-COMPOSTER-OUTPUT'],
    build: composterRig,
    ports: [input('pie-top', [1, 3, 1], 'minecraft:pumpkin_pie'), input('pie-side', [0, 2, 4], 'minecraft:pumpkin_pie')],
    dropCount: 16,
    steps: ['2つのホッパーにパンプキンパイを 16 個ずつ入れる', '北（上から入れる）の樽だけに骨粉が入るかを見る'],
    watch: [
      { pos: [1, 2, 1], label: '北のコンポスター' },
      { pos: [0, 2, 4], label: '南のホッパー' },
    ],
    check: () => [],
  },
  {
    id: 'container-4-press-gap',
    issue: 376,
    title: 'デポの2段上のプレス：間に当たり判定のあるブロックがあるか、止まっていれば、処理しない',
    rules: ['TP-NO-COLLISION', 'TP-PATH-STOPPED'],
    build: pressGapRig,
    ports: PRESSES.map(({ z }) => input(`iron-${z}`, [1, 1, z], 'minecraft:iron_ingot')),
    steps: ['4つのデポに鉄のインゴットを置く', '1列目と2列目だけ、鉄板になるかを見る'],
    watch: PRESSES.map(({ z, label }) => ({ pos: [1, 1, z] as Vec3, label })),
    check: (r) => PRESSES.flatMap(({ z, rpm }) => expectRpm(r, [1, 3, z], rpm)),
  },
  {
    id: 'container-5-sturdy-sheet',
    issue: 376,
    title: '組み立て工程：黒曜石の粉が、溶岩を入れるスパウトとプレス2台を通って、丈夫な板になる',
    rules: ['TP-SEQ-STEP', 'TP-SEQ-RESULT', 'TP-SPOUT', 'TP-BLOCK-BELT-MACHINE'],
    build: sturdySheetRig,
    ports: [input('obsidian', [1, 1, 1], 'create:powdered_obsidian')],
    steps: ['ベルトの西の端に黒曜石の粉を置く', '東の端のデポに丈夫な板が届くかを見る'],
    watch: [{ pos: [2, 3, 1], label: 'スパウト' }],
    check: (r) => [4, 6].flatMap((x) => expectRpm(r, [x, 3, 1], 128)),
  },
  {
    id: 'container-6-crafter-connected',
    issue: 376,
    title: 'メカニカルクラフター：入力をつないだ4台に、1台から板材を4枚入れると、作業台ができる',
    rules: ['TP-CRAFTER-GRID', 'TP-CRAFTER-RECIPE'],
    build: connectedCrafterRig,
    ports: [input('planks', [2, 1, 2], 'minecraft:oak_planks')],
    dropCount: 4,
    steps: ['ホッパーにオークの板材を4枚入れる', '下のチェストに作業台が入るかを見る'],
    watch: [{ pos: [1, 1, 1], label: '西下のクラフター' }],
    check: (r) => expectRpm(r, [1, 1, 1], 128),
  },
]
