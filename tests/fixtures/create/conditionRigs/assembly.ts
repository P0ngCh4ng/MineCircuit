// 試験台：組み立て工程の段の順、デプロイヤーのフィルター、クラフターだけのレシピ、金庫の組（#376）。画面なしのサーバーで比べる。
// 規則は docs/create-throughput.md の `TP-SEQ-STEP`・`TP-SEQ-RESULT`・`TP-DEPLOYER-HELD`・`TP-CRAFTER-RECIPE`・`TP-VAULT-FORM`。

import type { VirtualPort } from '../../../../src/calc/virtualPort'
import { nbt, type NbtTag, type RawNbt } from '../../../../src/domain/nbt'
import type { Vec3 } from '../../../../src/domain/vec3'
import type { BlueprintFixture } from '../../blueprintFixture'
import { expectRpm, handInventory, itemInput, motor, rig, type TestRig, W } from '../rigHelpers'
import { SEQUENCE } from '../rigRecipes'
import { barrel, hopper } from './containers'
import { eastBelt } from './jamsFluids'

/** 位置の生データを int 配列で書く版（1.20.5 から） */
const POS_AS_INT_ARRAY = 3837

const input = (id: string, pos: Vec3, item: string): VirtualPort => ({ ...itemInput(pos, item, 0.1), id })
const stack = (item: string): RawNbt => nbt.compound({ id: nbt.string(item), Count: nbt.byte(1) })

/** 下を向いたデプロイヤー。手に held を1個持ち、フィルターは filter */
export function deployer(fx: BlueprintFixture, pos: Vec3, held: string, filter: string | null = null): BlueprintFixture {
  const data = nbt.compound({
    id: nbt.string('create:deployer'),
    Mode: nbt.string('USE'),
    Powered: nbt.byte(0),
    HeldItem: stack(held),
    Inventory: handInventory(held),
    ...(filter === null ? {} : { Filter: stack(filter), FilterAmount: nbt.int(64) }),
  })
  return fx.place(pos, 'create:deployer', { facing: 'down', axis_along_first: 'false' }, data).place([pos[0], pos[1], pos[2] - 1], 'create:creative_motor', { facing: 'south' }, motor(64))
}

/** 東へ進むベルト2本。線路の段は、鉄塊2回、プレス。北 (z=1) はその順、南 (z=5) はプレスが先 */
function trackRig(): BlueprintFixture {
  const fx = rig().size([9, 5, 8])
  const press = (x: number, z: number) => fx.place([x, 3, z], 'create:mechanical_press', { facing: 'south' }).place([x, 3, z - 1], 'create:creative_motor', { facing: 'south' }, motor(128))
  for (const [z, deployers, pressAt] of [[1, [2, 4], 6], [5, [4, 6], 2]] as const) {
    eastBelt(fx, 1, z, 1, 7).place([8, 1, z], 'create:depot', W)
    for (const x of deployers) deployer(fx, [x, 3, z], 'minecraft:iron_nugget')
    press(pressAt, z)
  }
  return fx
}

/** 繰り返しを書いていない組み立て工程（rigRecipes.ts）。プレスを並べたベルト2本 */
const NO_LOOPS = [
  { z: 1, presses: 4 },
  { z: 5, presses: 5 },
] as const

function noLoopsRig(): BlueprintFixture {
  const fx = rig().size([9, 5, 8])
  for (const { z, presses } of NO_LOOPS) {
    eastBelt(fx, 1, z, 1, 7).place([8, 1, z], 'create:depot', W)
    for (let x = 2; x < 2 + presses; x++) fx.place([x, 3, z], 'create:mechanical_press', { facing: 'south' }).place([x, 3, z - 1], 'create:creative_motor', { facing: 'south' }, motor(128))
  }
  return fx
}

const MECHANISM_STEPS = ['create:cogwheel', 'create:large_cogwheel', 'minecraft:iron_nugget'] as const
/** 精密機構（3段を5回くり返す）。デプロイヤーを1列に並べる。南は4回分しかない */
const MECHANISMS = [
  { z: 1, loops: 5, label: '5回分のデプロイヤー' },
  { z: 5, loops: 4, label: '4回分のデプロイヤー' },
] as const

function mechanismRig(): BlueprintFixture {
  const fx = rig().size([20, 5, 8])
  for (const { z, loops } of MECHANISMS) {
    eastBelt(fx, 1, z, 1, 17).place([18, 1, z], 'create:depot', W)
    for (let i = 0; i < loops * MECHANISM_STEPS.length; i++) deployer(fx, [2 + i, 3, z], MECHANISM_STEPS[i % MECHANISM_STEPS.length]!)
  }
  return fx
}

/** デポの上のデプロイヤー2台。フィルターが、北は手の物、南は別の物 */
function deployerFilterRig(): BlueprintFixture {
  const fx = rig().size([3, 5, 6])
  for (const [z, filter] of [[1, 'create:andesite_alloy'], [4, 'minecraft:stone']] as const) deployer(fx.place([1, 1, z], 'create:depot', W), [1, 3, z], 'create:andesite_alloy', filter)
  return fx
}

const CANNON_TOP = ['create:andesite_alloy', 'create:precision_mechanism', 'create:fluid_pipe', 'create:fluid_pipe', 'create:fluid_pipe'] as const
const CANNON_BOTTOM = ['minecraft:copper_ingot', 'minecraft:copper_ingot'] as const

/** ポテトキャノンの形に並ぶクラフター。北 (z=1) は東から、南 (z=6) は左右を入れ替えて西から並べる */
const CANNONS = [
  { z: 1, x: (i: number) => 5 - i, pointing: 'right' },
  { z: 6, x: (i: number) => 1 + i, pointing: 'left' },
] as const

/**
 * 材料を入れるホッパー。下の段がある2列は、上の段へ上から、下の段へ後ろから入れる。
 * 後ろに上下に並べると下のホッパーが上のホッパーの中身を吸い、クラフターの下に置くとクラフターの中身を吸う
 */
const cannonHoppers = CANNONS.flatMap(({ z, x }) => [
  ...CANNON_TOP.map((item, i) => (i < CANNON_BOTTOM.length ? { item, pos: [x(i), 4, z] as Vec3, facing: 'down' } : { item, pos: [x(i), 3, z + 1] as Vec3, facing: 'north' })),
  ...CANNON_BOTTOM.map((item, i) => ({ item, pos: [x(i), 2, z + 1] as Vec3, facing: 'north' })),
])

function cannonRig(): BlueprintFixture {
  const fx = rig().size([7, 6, 9])
  for (const { z, x, pointing } of CANNONS) {
    CANNON_TOP.forEach((_, i) => fx.place([x(i), 3, z], 'create:mechanical_crafter', { facing: 'north', pointing: i === 4 ? 'down' : pointing, ...W }))
    CANNON_BOTTOM.forEach((_, i) => fx.place([x(i), 2, z], 'create:mechanical_crafter', { facing: 'north', pointing: 'up', ...W }))
    barrel(fx, [x(4), 2, z])
    fx.place([3, 4, z], 'create:cogwheel', { axis: 'z', ...W }).place([3, 4, z - 1], 'create:creative_motor', { facing: 'south' }, motor(128))
  }
  for (const { pos, facing } of cannonHoppers) hopper(fx, pos, facing)
  return fx
}

/** 横に並べたクラフター2台（板材2枚で感圧板）の、下から取り出すもの。east は渡す側、west は最後の1台 */
const CRAFTER_TAKERS: readonly { readonly z: number; readonly label: string; readonly under: 'east' | 'west'; readonly taker: 'hopper' | 'chute'; readonly both: boolean }[] = [
  { z: 1, label: '渡す側の下にホッパー。東だけに材料', under: 'east', taker: 'hopper', both: false },
  { z: 5, label: '渡す側の下にシュート。東だけに材料', under: 'east', taker: 'chute', both: false },
  { z: 9, label: '渡す側の下にホッパー。両方に材料', under: 'east', taker: 'hopper', both: true },
  { z: 13, label: '最後の1台の下にホッパー。両方に材料', under: 'west', taker: 'hopper', both: true },
]

function crafterTakerRig(): BlueprintFixture {
  const fx = rig().size([4, 5, 16])
  for (const { z, under, taker, both } of CRAFTER_TAKERS) {
    fx.place([1, 2, z], 'create:mechanical_crafter', { facing: 'north', pointing: 'down', ...W })
      .place([2, 2, z], 'create:mechanical_crafter', { facing: 'north', pointing: 'right', ...W })
      .place([1, 3, z], 'create:cogwheel', { axis: 'z', ...W })
      .place([1, 3, z - 1], 'create:creative_motor', { facing: 'south' }, motor(128))
    for (const x of both ? [1, 2] : [2]) hopper(fx, [x, 2, z + 1], 'north')
    const x = under === 'east' ? 2 : 1
    if (taker === 'hopper') hopper(fx, [x, 1, z])
    else fx.place([x, 1, z], 'create:chute', { facing: 'down', shape: 'normal', ...W })
    barrel(fx, [x, 0, z])
    if (under === 'east') barrel(fx, [1, 1, z])
  }
  return fx
}

/** 横に並べたクラフター2台（板材2枚で感圧板、1枚でボタン）の、信号が入ったままのもの。signal は渡す側の東に置く */
const SIGNAL_CRAFTERS: readonly { readonly z: number; readonly label: string; readonly both: boolean; readonly signal: boolean }[] = [
  { z: 1, label: '信号が入ったまま。両方に材料', both: true, signal: true },
  { z: 5, label: '信号が入ったまま。東だけに材料', both: false, signal: true },
  { z: 9, label: '信号なし。東だけに材料', both: false, signal: false },
]

function crafterSignalRig(): BlueprintFixture {
  const fx = rig().size([5, 5, 12])
  for (const { z, both, signal } of SIGNAL_CRAFTERS) {
    fx.place([1, 2, z], 'create:mechanical_crafter', { facing: 'north', pointing: 'down', ...W })
      .place([2, 2, z], 'create:mechanical_crafter', { facing: 'north', pointing: 'right', ...W })
      .place([1, 3, z], 'create:cogwheel', { axis: 'z', ...W })
      .place([1, 3, z - 1], 'create:creative_motor', { facing: 'south' }, motor(128))
    if (signal) fx.place([3, 2, z], 'minecraft:redstone_block', {})
    for (const x of both ? [1, 2] : [2]) hopper(fx, [x, 2, z + 1], 'north')
    barrel(fx, [1, 1, z])
  }
  return fx
}

/** 金庫の並び。cells は金庫の位置、from の上から入れ、to の下から出す */
const VAULTS: readonly { readonly z: number; readonly label: string; readonly cells: readonly Vec3[]; readonly from: Vec3; readonly to: Vec3 }[] = [
  { z: 1, label: '2×2×2', cells: box(1, 3, 1, 2, 2, 2), from: [1, 4, 1], to: [2, 3, 2] },
  // 幅 1 の組の長さは 3 まで。4個目は別の組
  { z: 5, label: '4個の列の3個目', cells: box(1, 3, 5, 4, 1, 1), from: [1, 3, 5], to: [3, 3, 5] },
  { z: 8, label: '4個の列の4個目', cells: box(1, 3, 8, 4, 1, 1), from: [1, 3, 8], to: [4, 3, 8] },
  { z: 11, label: '3×3 の断面で長さ 2', cells: box(1, 3, 11, 2, 3, 3), from: [1, 5, 11], to: [2, 3, 13] },
]

function box(x: number, y: number, z: number, dx: number, dy: number, dz: number): Vec3[] {
  const cells: Vec3[] = []
  for (let i = 0; i < dx; i++) for (let j = 0; j < dy; j++) for (let k = 0; k < dz; k++) cells.push([x + i, y + j, z + k])
  return cells
}

function vaultFormRig(): BlueprintFixture {
  const fx = rig().size([6, 7, 15])
  for (const { cells, from, to } of VAULTS) {
    for (const c of cells) fx.place(c, 'create:item_vault', { axis: 'x', large: 'false' })
    hopper(fx, [from[0], from[1] + 1, from[2]])
    barrel(hopper(fx, [to[0], to[1] - 1, to[2]]), [to[0], to[1] - 2, to[2]])
  }
  return fx
}

/**
 * 4個の列の金庫と、生データに保存された組（first は1つ目の組の長さ）。ゲームが組み直すと 3個 + 1個になる。
 * from は入れる金庫、to は出す金庫（0始まり）
 */
const SAVED_VAULTS: readonly { readonly z: number; readonly label: string; readonly first: number; readonly from: number; readonly to: number }[] = [
  { z: 1, label: '保存は 1個 + 3個。1個目から2個目へ', first: 1, from: 0, to: 1 },
  { z: 4, label: '保存は 1個 + 3個。2個目から4個目へ', first: 1, from: 1, to: 3 },
  { z: 7, label: '保存は 3個 + 1個。1個目から3個目へ', first: 3, from: 0, to: 2 },
  { z: 10, label: '保存は 3個 + 1個。3個目から4個目へ', first: 3, from: 2, to: 3 },
]

function vaultSavedRig(dataVersion = 0): BlueprintFixture {
  // 保存した所の座標。置く所とは違う
  const world = (x: number, z: number): NbtTag =>
    dataVersion >= POS_AS_INT_ARRAY ? nbt.intArray([1000 + x, 80, 1000 + z]) : nbt.compound({ X: nbt.int(1000 + x), Y: nbt.int(80), Z: nbt.int(1000 + z) })
  const fx = rig().size([6, 7, 12])
  for (const { z, first, from, to } of SAVED_VAULTS) {
    for (let i = 0; i < 4; i++) {
      const head = i < first ? 0 : first
      const group: Record<string, NbtTag> = i === head ? { Size: nbt.int(1), Length: nbt.int(head === 0 ? first : 4 - first) } : { Controller: world(1 + head, z) }
      fx.place([1 + i, 3, z], 'create:item_vault', { axis: 'x', large: 'false' }, nbt.compound({ id: nbt.string('create:item_vault'), LastKnownPos: world(1 + i, z), ...group }))
    }
    hopper(fx, [1 + from, 4, z])
    barrel(hopper(fx, [1 + to, 2, z]), [1 + to, 1, z])
  }
  return fx
}

export const ASSEMBLY_RIGS: readonly TestRig[] = [
  {
    id: 'recipe-7-track',
    issue: 376,
    title: '組み立て工程：線路は、鉄塊を2回当ててからプレスする。順が違えば、途中の物のまま',
    rules: ['TP-SEQ-STEP', 'TP-SEQ-RESULT', 'TP-DEPLOYER-RECIPE'],
    build: trackRig,
    ports: [1, 5].map((z) => input(`slab-${z}`, [1, 1, z], 'minecraft:stone_slab')),
    steps: ['2本のベルトの西の端に石のハーフブロックを置く', '北の端のデポに線路、南の端のデポに未完成の線路が届くかを見る'],
    watch: [1, 5].map((z) => ({ pos: [2, 3, z] as Vec3, label: z === 1 ? '北の1台目（デプロイヤー）' : '南の1台目（プレス）' })),
    check: () => [],
  },
  {
    id: 'recipe-12-precision-mechanism',
    issue: 376,
    title: '組み立て工程のくり返し：3段を5回通ると精密機構などになり、4回では途中の物のまま',
    rules: ['TP-SEQ-RESULT', 'TP-SEQ-READ', 'TP-SEQ-STEP'],
    build: mechanismRig,
    // デプロイヤーの手の物は1個ずつなので、1個だけ流す
    dropCount: 1,
    ports: MECHANISMS.map(({ z }) => input(`sheet-${z}`, [1, 1, z], 'create:golden_sheet')),
    steps: ['2本のベルトの西の端に、金の板を1個ずつ置く', '北のデポには途中の物でない物（精密機構か、外れの物の1つ）、南のデポには作りかけの精密機構が届くかを見る'],
    watch: MECHANISMS.map(({ z, label }) => ({ pos: [18, 1, z] as Vec3, label })),
    check: () => [],
  },
  {
    id: 'recipe-8-deployer-filter',
    issue: 376,
    title: 'デプロイヤー：フィルターに合わない手の物は手から出され、処理しない',
    rules: ['TP-DEPLOYER-HELD'],
    build: deployerFilterRig,
    ports: [1, 4].map((z) => input(`log-${z}`, [1, 1, z], 'minecraft:stripped_oak_log')),
    steps: ['2つのデポに皮をはいだオークの原木を置く', '北だけ、安山岩のケーシングになるかを見る'],
    watch: [1, 4].map((z) => ({ pos: [1, 1, z] as Vec3, label: z === 1 ? '北のデポ' : '南のデポ' })),
    check: () => [],
  },
  {
    id: 'recipe-9-crafter-mechanical',
    issue: 376,
    title: 'メカニカルクラフター：クラフターだけのレシピ。左右を入れ替えても作る',
    rules: ['TP-CRAFTER-RECIPE', 'TP-CRAFTER-GRID', 'TP-RECIPE-CRAFTING'],
    build: cannonRig,
    ports: cannonHoppers.map(({ item, pos }) => input(`slot-${pos.join('-')}`, pos, item)),
    steps: ['ホッパーごとに、ポテトキャノンの材料を1個ずつ入れる', '2つの樽にポテトキャノンが入るかを見る'],
    watch: CANNONS.map(({ z, x }) => ({ pos: [x(4), 3, z] as Vec3, label: z === 1 ? '北の最後のクラフター' : '南の最後のクラフター' })),
    check: () => [],
  },
  {
    id: 'recipe-10-crafter-taker',
    issue: 376,
    title: 'メカニカルクラフター：真下のホッパーとシュートは、組み立てる前の材料を取り出す',
    rules: ['TP-CRAFTER-TAKE'],
    build: crafterTakerRig,
    ports: CRAFTER_TAKERS.flatMap(({ z, both }) => (both ? [1, 2] : [2]).map((x) => input(`plank-${x}-${z}`, [x, 2, z + 1], 'minecraft:oak_planks'))),
    steps: ['ホッパーごとにオークの板材を入れる', 'どの列も、取り出すものの下の樽に、板材が入るかを見る'],
    watch: CRAFTER_TAKERS.map(({ z, label }) => ({ pos: [2, 2, z] as Vec3, label })),
    check: () => [],
  },
  {
    id: 'recipe-15-crafter-signal',
    issue: 376,
    title: 'メカニカルクラフター：入ったままの信号では、材料の足りない組は組み立てを始めない',
    rules: ['TP-CRAFTER-SIGNAL'],
    build: crafterSignalRig,
    ports: SIGNAL_CRAFTERS.flatMap(({ z, both }) => (both ? [1, 2] : [2]).map((x) => input(`plank-${x}-${z}`, [x, 2, z + 1], 'minecraft:oak_planks'))),
    steps: ['ホッパーごとにオークの板材を入れる', '1列目の樽だけに感圧板が入り、ほかの樽は空のまま（ボタンが入らない）かを見る'],
    watch: SIGNAL_CRAFTERS.map(({ z, label }) => ({ pos: [2, 2, z] as Vec3, label })),
    check: (r) => SIGNAL_CRAFTERS.flatMap(({ z }) => expectRpm(r, [1, 2, z], -128)),
  },
  {
    id: 'container-7-vault-form',
    issue: 376,
    title: '金庫：2×2×2 と 3×3×2 は1つの組。幅 1 の列は3個までが1つの組',
    rules: ['TP-VAULT-FORM', 'TP-BLOCK-VAULT'],
    build: vaultFormRig,
    ports: VAULTS.map(({ z, from }) => input(`dirt-${z}`, [from[0], from[1] + 1, from[2]], 'minecraft:dirt')),
    steps: ['4つの上のホッパーに土を入れる', '3番目の並びのほかは、下の樽に土が入るかを見る'],
    watch: VAULTS.map(({ from, label }) => ({ pos: from, label })),
    check: () => [],
  },
  {
    id: 'container-9-vault-saved',
    issue: 376,
    title: '金庫：保存された組が、組み直した組と違うとき',
    rules: ['TP-VAULT-SAVED'],
    build: vaultSavedRig,
    ports: SAVED_VAULTS.map(({ z, from }) => input(`dirt-${z}`, [1 + from, 4, z], 'minecraft:dirt')),
    steps: ['4つの上のホッパーに土を入れる', '1列目と3列目の下の樽だけに土が入るかを見る'],
    watch: SAVED_VAULTS.map(({ z, from, label }) => ({ pos: [1 + from, 3, z] as Vec3, label })),
    check: () => [],
  },
  {
    id: 'recipe-16-no-loops',
    issue: 376,
    title: '組み立て工程：繰り返しを書いていなければ、0.5.1 は 5 回、6.0 は 1 回',
    rules: ['TP-SEQ-READ'],
    build: noLoopsRig,
    dropCount: 1,
    ports: NO_LOOPS.map(({ z }) => input(`shell-${z}`, [1, 1, z], SEQUENCE.input)),
    steps: ['2本のベルトの西の端に、オウムガイの殻を1個ずつ置く', '0.5.1 では、北のデポに海洋の心（途中の物）、南のデポにエメラルドが届くかを見る', '6.0 では、どちらのデポにもエメラルドが届くかを見る'],
    watch: NO_LOOPS.map(({ z, presses }) => ({ pos: [2, 3, z] as Vec3, label: `プレス ${presses} 台の1台目` })),
    check: (r) => NO_LOOPS.flatMap(({ z }) => expectRpm(r, [2, 3, z], 128)),
  },
]
