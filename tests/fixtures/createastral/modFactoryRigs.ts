// Create Astral の Mod を組み合わせた、実際に使う規模の設計図（docs/verification.md「完了の基準」の条件 4）。
// shown はアプリの計算が出す値。checks はゲームの生データと比べる値で、数は shown の値から決まる。
import { nbt, type NbtTag } from '../../../src/domain/nbt'
import { addVec3, type Vec3 } from '../../../src/domain/vec3'
import { AS_DEFAULTS } from '../../../src/calc/adastra/asValues'
import { airUse, machine, pipe, type AsGet } from '../adastra/asRigs'
import { AgBuild, port } from '../astralgenerators/agBuild'
import { blueprintFixture, type BlueprintFixture } from '../blueprintFixture'
import { computerBlock, lootr, maker, parcel, reinforcedChest, trashCan } from '../containers/ctRigs'
import { oven, store } from '../cookingforblockheads/cbRigs'
import { connector, controller, drawer, shadow } from '../extendeddrawers/edRigs'
import { extractinator } from '../extractinator/exRigs'
import { plain, pot, type Slots } from '../farmersdelight/fdRigs'
import { fluidsOf, HpBuild, slotsOf, tankOf } from '../hephaestus/hpBuild'
import { machine as vinery, TIMED } from '../vinery/vnRigs'
import { aware, centrifuge, chest, chute, dsu, levitation } from '../yttr/ytRigs'

/** 置いてから、生データを写す tick。0 と 1 の間で流れが落ち着くのを待ち、1 と 2 の間の 60 秒を数える */
export const SNAPSHOTS = [200, 1200, 2400] as const

export type ModCheck =
  | { readonly at: number; readonly pos: Vec3; readonly path: string; readonly value: number | string | null }
  | { readonly from: number; readonly to: number; readonly pos: Vec3; readonly path: string; readonly change: number; readonly within?: number }
  /** 入れ物の中の、1 種類の物の合計。from と to があれば、その間に増えた数。list は、物の並びの項目（ふつうは Items） */
  | ({ readonly total: readonly Vec3[]; readonly item: string; readonly min: number; readonly max: number; readonly list?: string } & ({ readonly at: number } | { readonly from: number; readonly to: number }))
  /** その位置のブロック */
  | { readonly at: number; readonly pos: Vec3; readonly block: string }

export type Shown = readonly [pos: Vec3, label: string, text: string]

/** 遊ぶ Modpack で変わるもの */
export interface FactorySetup {
  /** Lithium があると、鍋の下のホッパーは料理を取り出さない（FD-POT-SIDES）。できた料理は鍋にたまる */
  readonly lithium: boolean
  /** Ad Astra の設定 */
  readonly as: AsGet
  /** その種類のレシピがあるか。ない機械は動かない */
  readonly makes: (type: string) => boolean
}

export interface ModFactory {
  readonly id: string
  readonly title: string
  readonly build: BlueprintFixture
  /** アプリの計算が出す値。[位置, 項目, 値] */
  readonly shown: readonly Shown[]
  readonly checks: readonly ModCheck[]
}

const STONE = 'minecraft:stone'
const at = (k: number, pos: Vec3, path: string, value: number | string | null): ModCheck => ({ at: k, pos, path, value })
/** 写し 1 から 2 までの 60 秒に増える数。perMinute はアプリの「1 分に」の値。差は 5% までか、1 回分まで */
const slack = (perMinute: number, once: number): number => Math.max(once, perMinute * 0.05)
const grows = (pos: Vec3, path: string, perMinute: number, once = 1): ModCheck => ({ from: 1, to: 2, pos, path, change: perMinute, within: slack(Math.abs(perMinute), once) })
const makes = (pos: Vec3, item: string, perMinute: number, once = 1, list?: string): ModCheck => ({ from: 1, to: 2, total: [pos], item, min: perMinute - slack(perMinute, once), max: perMinute + slack(perMinute, once), ...(list ? { list } : {}) })
const holds = (pos: Vec3, item: string, count: number, list?: string, k = 2): ModCheck => ({ at: k, total: [pos], item, min: count, max: count, ...(list ? { list } : {}) })
const HANDLER = 'ItemHandler.Items'
const hopper = (fx: BlueprintFixture, pos: Vec3, facing = 'down', items: Slots = {}): BlueprintFixture => fx.place(pos, 'minecraft:hopper', { facing, enabled: 'true' }, plain('minecraft:hopper', items))
const five = (id: string): Slots => Object.fromEntries([0, 1, 2, 3, 4].map((i) => [i, [id, 64] as const]))

/** 溶鉱炉 1 つから、鋳造台 3 つと鉢 3 つに流し、できた物をドロワーに集める */
function foundry(): ModFactory {
  const build = new HpBuild()
  const { fx } = build
  const corner: Vec3 = [0, 2, 0]
  const drain = ['seared_drain'] as const
  const swap = { '0,1,1': ['seared_fuel_tank', tankOf(['minecraft:lava', 324_000], 324_000)], '4,2,1': drain, '4,2,2': drain, '4,2,3': drain, '1,2,4': drain, '2,2,4': drain, '3,2,4': drain } as const
  const controllerAt = build.furnace(corner, 'smeltery', {
    inner: [3, 3, 3],
    swap,
    data: { ...fluidsOf([['tconstruct:molten_iron', 2_600_000]], 9000 * 12 * 27), ...slotsOf(Array.from({ length: 9 }, () => ({ id: 'minecraft:iron_bars', required: 600, temp: 800 })), 27) },
  })
  // 炉が組み上がってから赤石が届くように、遅らせる
  const delayed = (from: Vec3, step: Vec3, facing: string): void => {
    for (let i = 1; i <= 4; i++) {
      const p = addVec3(from, [step[0] * i, 0, step[2] * i])
      fx.place(addVec3(p, [0, -1, 0]), STONE).place(p, 'minecraft:repeater', { facing, delay: '4', locked: 'false', powered: 'false' })
    }
    fx.place(addVec3(from, [step[0] * 5, 0, step[2] * 5]), 'minecraft:redstone_block')
  }
  for (const z of [1, 2, 3]) {
    build.faucet([5, 4, z], 'east').cast([5, 3, z], 'seared_table', { 0: 'tconstruct:ingot_cast' })
    delayed([5, 4, z], [1, 0, 0], 'east')
    drawer(hopper(fx, [5, 2, z]), [5, 1, z], 'single', [], 'east')
  }
  for (const x of [1, 2, 3]) {
    build.faucet([x, 4, 5], 'south')
    if (x === 2) build.tank([x, 3, 5], null)
    else build.cast([x, 3, 5], 'seared_basin')
    delayed([x, 4, 5], [0, 0, 1], 'south')
  }
  hopper(hopper(hopper(fx, [1, 2, 5], 'east'), [3, 2, 5], 'west'), [2, 2, 5])
  controller(fx, [2, 1, 5])
  connector(fx, [1, 1, 5])
  drawer(fx, [0, 1, 5], 'quad', [], 'west')
  drawer(fx, [1, 1, 6], 'double', [{ item: 'minecraft:iron_block', amount: 1, locked: true }], 'south')
  shadow(fx, [2, 1, 6], 'minecraft:iron_ingot', undefined, 'south')
  return {
    id: 'foundry',
    title: '鋳造所：溶鉱炉・鋳造台 3 つ・鉢 2 つ・ドロワー',
    build: fx,
    shown: [
      [controllerAt, '溶かしたあとの液体', 'tconstruct:molten_iron 32,432.1 mB'],
      ...[1, 2, 3].flatMap((z): Shown[] => [[[5, 3, z], 'できる物', 'minecraft:iron_ingot'], [[5, 3, z], '流す時間', '0.6 秒'], [[5, 3, z], '冷える時間', '3 秒']]),
      ...[1, 3].flatMap((x): Shown[] => [[[x, 3, 5], 'できる物', 'minecraft:iron_block'], [[x, 3, 5], '流す時間', '5.4 秒'], [[x, 3, 5], '冷える時間', '9 秒']]),
      [[2, 4, 5], '流す先', 'tconstruct:seared_fuel_tank（2, 3, 5）'],
    ],
    checks: [
      ...[1, 2, 3].flatMap((z) => [at(2, [5, 1, z], 'items[0].item.item', 'minecraft:iron_ingot'), grows([5, 1, z], 'items[0].amount', 60 / (0.6 + 3))]),
      at(2, [1, 1, 6], 'items[0].item.item', 'minecraft:iron_block'),
      // 鉢 2 つ分。できる時がそろうので、1 回分の差は 2 個
      grows([1, 1, 6], 'items[0].amount', (2 * 60) / (5.4 + 9), 2),
      at(2, [0, 1, 5], 'items[0].amount', 0),
      at(2, [2, 3, 5], 'tank.Amount', 324_000),
      at(2, controllerAt, 'tank.fluids[0].Variant.fluid', 'tconstruct:molten_iron'),
      at(2, controllerAt, 'inventory.items[0].slot', null),
    ],
  }
}

const FD = 'farmersdelight:'
const BOWL = 'minecraft:bowl'
const COAL = 'minecraft:coal'

/** 調理鍋 4 つとオーブン 3 つに材料を送り、料理を入れ物に集める */
function kitchen({ lithium }: FactorySetup): ModFactory {
  const fx = blueprintFixture()
  const meals: readonly (readonly [Slots, string])[] = [
    [{ 0: [`${FD}rice`, 40] }, 'counter'],
    [{ 0: [`${FD}rice`, 40] }, 'cabinet'],
    [{ 0: [`${FD}tomato`, 30], 1: [`${FD}tomato`, 30] }, 'fridge'],
    [{ 0: ['minecraft:beef', 10], 1: ['minecraft:carrot', 10], 2: ['minecraft:potato', 10] }, 'fd'],
  ]
  meals.forEach(([items, box], i) => {
    const x = 1 + 3 * i
    if (i % 2 === 0) fx.place([x, 0, 1], 'minecraft:magma_block')
    else fx.place([x, 0, 1], `${FD}stove`, { facing: 'north', lit: 'true' }, plain(`${FD}stove`, {}))
    pot(hopper(fx, [x, 1, 1], 'north'), [x, 2, 1], { ...Object.fromEntries(Object.entries(items).map(([slot, [id]]) => [slot, [id, 4] as const])), 7: [BOWL, 8] })
    hopper(hopper(fx, [x, 3, 1], 'down', items), [x - 1, 2, 1], 'east', { 0: [BOWL, 40] })
    if (box === 'fd') fx.place([x, 1, 0], `${FD}oak_cabinet`, { facing: 'north', open: 'false' }, plain(`${FD}cabinet`, {}))
    else store(fx, [x, 1, 0], box, 27)
  })
  const roast = ['minecraft:beef', 'minecraft:potato', 'minecraft:cod']
  roast.forEach((food, i) => {
    const x = 1 + 3 * i
    oven(hopper(fx, [x, 3, 5], 'down', five(food)), [x, 2, 5], { slots: { 0: [food, 64], ...(i === 2 ? {} : { 3: [COAL, 4] }) } as Record<number, readonly [string, number]>, ...(i === 2 ? { energy: 10_000 } : {}) })
    if (i < 2) hopper(fx, [x - 1, 2, 5], 'east', { 0: [COAL, 64] })
    hopper(fx, [x, 1, 5])
    store(fx, [x, 0, 5], ['fridge', 'counter', 'fruit_basket'][i]!, 27)
  })
  /** 料理がたまる所と、その物の並び。Lithium があれば鍋の中 */
  const served = (x: number, list: string): readonly [Vec3, string] => (lithium ? [[x, 2, 1], 'Inventory.Items'] : [[x, 1, 0], list])
  const meal = (i: number, item: string, perMinute: number): { readonly shown: readonly Shown[]; readonly checks: readonly ModCheck[] } => {
    const x = 1 + 3 * i
    const [box, list] = served(x, i === 3 ? 'Items' : HANDLER)
    return { shown: [[[x, 2, 1], '作る物', `${FD}${item}（材料は 4 回分）`], [[x, 2, 1], '速さ', `1 分に ${perMinute} 個（1 回 ${60 / perMinute} 秒）`]], checks: [makes(box, `${FD}${item}`, perMinute, 1, list)] }
  }
  const pots = [meal(0, 'cooked_rice', 12), meal(1, 'cooked_rice', 12), meal(3, 'beef_stew', 6)]
  const [sauce, sauceList] = served(7, HANDLER)
  const roasted = ['minecraft:cooked_beef', 'minecraft:baked_potato', 'minecraft:cooked_cod']
  return {
    id: 'kitchen',
    title: '台所：調理鍋 4 つとオーブン 3 つ',
    build: fx,
    shown: [
      ...pots.flatMap((p) => p.shown),
      [[7, 2, 1], '作る物', `${FD}tomato_sauce（材料は 4 回分）`],
      ...roasted.flatMap((item, i): Shown[] => [[[1 + 3 * i, 2, 5], `${roast[i]!} からできる物`, item], [[1 + 3 * i, 2, 5], '速さ', '1 分に最大 53.7 個（9 個を同時に、1 個 10 秒）']]),
    ],
    checks: [
      ...pots.flatMap((p) => p.checks),
      // ホッパーの 60 個は 1 つめの枠だけに入る。2 つめの枠の 4 個で止まる
      holds(sauce, `${FD}tomato_sauce`, 4, sauceList),
      ...roasted.map((item, i) => makes([1 + 3 * i, 0, 5], item, 53.7, 9, HANDLER)),
    ],
  }
}

/** 石炭の発電機 3 台の電気で圧縮機 3 台を動かす。燃料と空気は別の区画で作る */
function base({ as: get, makes: can }: FactorySetup): ModFactory {
  const fx = blueprintFixture()
  const line: readonly number[] = [1, 3, 5, 7, 9, 11]
  for (let x = 1; x <= 11; x++) pipe(fx, [x, 2, 2], 'steel_cable', { ...(x > 1 ? { west: 'true' } : {}), ...(x < 11 ? { east: 'true' } : {}), ...(line.includes(x) ? { north: 'true' } : {}) })
  for (const x of [1, 3, 5]) machine(hopper(fx, [x, 3, 1], 'down', { 0: [COAL, 8] }), [x, 2, 1], 'coal_generator', { energy: 9000, items: { 0: [COAL, 2] } })
  for (const x of [7, 9, 11]) {
    machine(hopper(hopper(fx, [x, 3, 1], 'down', five('minecraft:iron_ingot')), [x, 1, 1]), [x, 2, 1], 'compressor', { energy: 9000, items: { 0: ['minecraft:iron_ingot', 32] } })
  }
  parcel(fx, [7, 0, 1], null)
  parcel(fx, [9, 0, 1], ['ad_astra:iron_plate', 1], 100)
  drawer(fx, [11, 0, 1], 'single', [])
  // 燃料。石油を精製し、氷から冷却燃料を作る
  // 2 本めの電線。充電機にためた電気を、燃料と水の機械に送る
  for (let x = 1; x <= 8; x++) pipe(fx, [x, 2, 6], 'steel_cable', { ...(x > 1 ? { west: 'true' } : {}), east: 'true', ...([1, 4, 7].includes(x) ? { north: 'true' } : {}), ...(x === 7 ? { up: 'true' } : {}) })
  pipe(fx, [7, 3, 6], 'steel_cable', { down: 'true', north: 'true' })
  machine(fx, [9, 2, 6], 'energizer', { energy: 1_000_000 })
  machine(fx, [1, 2, 5], 'fuel_refinery', { energy: 9000, input: ['ad_astra:oil', 243_000] })
  machine(hopper(fx, [4, 3, 5], 'down', five('minecraft:packed_ice')), [4, 2, 5], 'cryo_freezer', { energy: 30_000, items: { 0: ['minecraft:packed_ice', 32] } })
  // 水をくみ、酸素にする
  for (const p of [[6, 0, 5], [7, 0, 5], [8, 0, 5], [5, 1, 5], [9, 1, 5], [6, 1, 4], [7, 1, 4], [8, 1, 4], [6, 1, 6], [7, 1, 6], [8, 1, 6]] as const) fx.place(p, STONE)
  for (const x of [6, 7, 8]) fx.place([x, 1, 5], 'minecraft:water', { level: '0' })
  machine(machine(fx, [7, 2, 5], 'water_pump', { energy: 9000 }), [7, 3, 5], 'oxygen_loader', { energy: 9000 })
  // 空気の部屋
  for (let x = 0; x <= 8; x++) for (let y = 0; y <= 5; y++) for (let z = 8; z <= 15; z++) if (x === 0 || y === 0 || z === 8 || x === 8 || y === 5 || z === 15) fx.place([x, y, z], x === 4 && y === 2 ? 'minecraft:glass' : STONE)
  machine(fx, [1, 1, 9], 'oxygen_distributor', { energy: 20_000, input: ['minecraft:water', 243_000], output: ['ad_astra:oxygen', 81_000] })
  const plates = [[7, 'PackageContents.realCount'], [9, 'PackageContents.realCount'], [11, 'items[0].amount']] as const
  const air = airUse(get, 167)
  const [presses, refines] = [can('ad_astra:compressing'), can('ad_astra:fuel_conversion')]
  const [REFINERY, FREEZER, LOADER, AIR]: Vec3[] = [[1, 2, 5], [4, 2, 5], [7, 3, 5], [1, 1, 9]]
  return {
    id: 'base',
    title: '月の基地：発電機 3 台・圧縮機 3 台・燃料・水・空気',
    build: fx,
    shown: [
      ...[1, 3, 5].map((x): Shown => [[x, 2, 1], '発電', `${get('coalGenerator.energyPerTick')} E/t`]),
      ...(presses ? plates : []).flatMap(([x]): Shown[] => [[[x, 2, 1], '作る物', 'ad_astra:iron_plate 1 個（minecraft:iron_ingot 1 個から）'], [[x, 2, 1], '速さ', '1 分に 5.94 回（1 回 10.1 秒）'], [[x, 2, 1], '使う電気', '10 E/t（足りる）']]),
      ...(refines ? [[REFINERY!, '速さ', '1 秒に ad_astra:oil 200 mB から ad_astra:fuel 200 mB'] as const] : []),
      [FREEZER!, '速さ', '1 分に 44.44 個（1 個から ad_astra:cryo_fuel 2 mB）'],
      [[7, 2, 5], '速さ', '1 秒に 200 mB まで'],
      [AIR!, '酸素の入る広さ', '167 マス'],
      [AIR!, '酸素を使う量', `1 秒に ${Number(((air.oxygen * 20) / 81).toFixed(2))} mB`],
    ],
    checks: [
      // レシピのない機械は、材料を減らさず、何も作らない
      ...plates.map(([x, path]) => (presses ? grows([x, 0, 1], path, 5.94) : at(2, [x, 2, 1], 'Items[{Slot:1b}].Count', null))),
      // 圧縮機の電気は、減った分だけ電線から届く
      ...[7, 9, 11].map((x) => grows([x, 2, 1], 'energy', 0, 10)),
      ...(refines ? [at(2, REFINERY!, 'outputFluid.fluid', 'ad_astra:fuel')] : []),
      at(2, REFINERY!, 'outputAmount', refines ? 243_000 : 0),
      at(2, REFINERY!, 'inputAmount', refines ? 0 : 243_000),
      grows(FREEZER!, 'inputAmount', 44.44 * 162, 162),
      at(2, LOADER!, 'outputFluid.fluid', 'ad_astra:oxygen'),
      grows(LOADER!, 'outputAmount', 60 * 9.88 * 81),
      // 水は 20 秒までに全部、酸素になる。そのあとは、部屋で使う分だけ減る
      at(1, AIR!, 'inputAmount', 0),
      grows(AIR!, 'outputAmount', -1200 * air.oxygen),
    ],
  }
}

/** 砕く機械 5 台、遠心分離機、自動で作るホッパー、溶岩の生成器。できた物は、いろいろな入れ物に入る */
function sorting(): ModFactory {
  const fx = blueprintFixture()
  const boxes = ['trash', 'parcel', 'turtle', 'lootr', 'dsu'] as const
  boxes.forEach((box, i) => {
    const x = 1 + 3 * i
    const up = box === 'dsu' ? 1 : 0
    extractinator(fx.place([x, 3 + up, 1], 'minecraft:glass'), [x, 2 + up, 1], { 0: ['minecraft:bone_block', 64] })
    hopper(fx, [x, 1 + up, 1])
    const to: Vec3 = [x, 0, 1]
    if (box === 'trash') trashCan(fx, to, 'item')
    else if (box === 'parcel') parcel(fx, to, null)
    else if (box === 'turtle') computerBlock(fx, to, 'turtle_normal')
    else if (box === 'lootr') lootr(fx, to, 'lootr_barrel')
    else dsu(fx, to, {})
  })
  // 遠心分離機。できた物は、シュートを通ってチェストへ
  centrifuge(hopper(hopper(fx, [1, 4, 5], 'down', { 0: ['minecraft:flint', 64], 1: ['minecraft:flint', 64] }), [0, 3, 5], 'east', { 0: [COAL, 8] }), [1, 3, 5], { 0: ['minecraft:flint', 30], 5: [COAL, 2] })
  chest(chute(hopper(fx, [1, 2, 5]), [1, 1, 5], 'pass'), [1, 0, 5])
  // 自動で作るホッパー
  aware(hopper(fx, [5, 3, 5], 'down', five('minecraft:feather')), [5, 2, 5], 'rigs:planks', { 0: ['minecraft:feather', 32] }, 'north')
  chest(fx, [5, 2, 4])
  // 上へ送る
  chest(chute(chute(levitation(fx, [8, 0, 5], 'chute', { 0: ['minecraft:dirt', 64], 1: ['minecraft:dirt', 64], 2: ['minecraft:dirt', 64] }), [8, 1, 5], 'levitate'), [8, 2, 5], 'levitate_insert'), [8, 3, 5])
  // 印刷機と、包む機械
  computerBlock(hopper(fx, [11, 1, 5], 'down', { 0: ['minecraft:paper', 64] }), [11, 0, 5], 'printer', { 1: ['minecraft:paper', 10] })
  maker(hopper(fx, [13, 1, 5], 'down', { 0: ['minecraft:oak_log', 32], 1: ['minecraft:red_dye', 32] }), [13, 0, 5])
  // 溶岩が固まる所
  const walls: Vec3 = [6, 4, 3]
  const cells: Readonly<Record<string, string | null>> = { '1,2,1': 'minecraft:water', '2,2,1': null, '2,1,1': null, '3,2,1': null, '4,2,1': 'minecraft:lava' }
  for (let x = 0; x < walls[0]; x++) for (let y = 0; y < walls[1]; y++) for (let z = 0; z < walls[2]; z++) {
    const block = `${x},${y},${z}` in cells ? cells[`${x},${y},${z}`] : 'minecraft:glass'
    if (block) fx.place([x, y, z + 8], block, block === 'minecraft:glass' ? {} : { level: '0' })
  }
  const DIAMOND = 'minecraft:diamond'
  const crushers = boxes.map((box, i): Vec3 => [1 + 3 * i, box === 'dsu' ? 3 : 2, 1])
  return {
    id: 'sorting',
    title: '仕分け：砕く機械 5 台・遠心分離機・自動で作るホッパー・溶岩の生成器',
    build: fx,
    shown: [
      ...crushers.flatMap((p): Shown[] => [[p, '砕く物', 'minecraft:bone_block'], [p, '砕く速さ', '1 分に 150 個']]),
      [[1, 0, 1], '消す物', '全部'],
      [[10, 0, 1], '中身', '保存されない（入れた物は、ワールドを読み直すと消える）'],
      [[1, 3, 5], '作る物', 'minecraft:diamond 1 個、minecraft:emerald 2 個（minecraft:flint 3 個から）'],
      [[1, 3, 5], '速さ', '1 分に 24 回（1 回 2.5 秒）'],
      [[1, 1, 5], '先', 'minecraft:chest に入る'],
      [[5, 2, 5], '作る物', 'minecraft:stick 4 個'],
      [[5, 2, 5], '速さ', '1 分に 33.33 個まで'],
      [[8, 0, 5], '先', 'minecraft:chest に入る'],
      [[3, 2, 9], 'できるブロック（y=0 以上）', 'minecraft:cobblestone'],
    ],
    checks: [
      // 64 個を 1 分に 150 個の速さで砕くと、26 秒で終わる。ダイヤは 1 個から 3 個
      ...crushers.map((p) => at(1, p, 'Items[{Slot:0b}]', null)),
      ...crushers.map((p) => holds(p, DIAMOND, 0)),
      at(2, [4, 0, 1], 'PackageContents.realCount', 192),
      at(2, [4, 0, 1], 'PackageContents.stack.id', DIAMOND),
      holds([7, 0, 1], DIAMOND, 192),
      // lootr の樽に入れた物は保存されない。dsu にはホッパーから入らず、ホッパーに残る
      at(2, [10, 0, 1], 'Items', null),
      holds([10, 1, 1], DIAMOND, 0),
      holds([13, 2, 1], DIAMOND, 192),
      makes([1, 0, 5], DIAMOND, 24),
      makes([1, 0, 5], 'minecraft:emerald', 48, 2),
      makes([5, 2, 4], 'minecraft:stick', 33.33, 4),
      holds([8, 3, 5], 'minecraft:dirt', 192),
      holds([11, 0, 5], 'minecraft:paper', 74),
      holds([13, 0, 5], 'minecraft:oak_log', 32),
      holds([13, 0, 5], 'minecraft:red_dye', 32),
      { at: 2, pos: [3, 2, 9], block: 'minecraft:cobblestone' },
    ],
  }
}

/** ボイラーと蒸気タービンの電気で組立機を動かし、かまどと鍋で作る。ホッパー 2 種で箱から箱へ運ぶ */
function astral(): ModFactory {
  const ag = new AgBuild()
  const { fx } = ag
  const open = { autoImport: nbt.int(0), autoExport: nbt.int(0) }
  const fluid = (id: string, mb: number): NbtTag => nbt.compound({ amount: nbt.long(BigInt(mb * 81)), variant: nbt.compound({ fluid: nbt.string(id) }) })
  const [BOILER, TURBINE]: Vec3[] = [[1, 1, 1], [4, 1, 1]]
  // ボイラーの蒸気の出口と、タービンの蒸気の入口を隣どうしにする
  const ports: readonly (readonly [Vec3, string, Record<string, NbtTag>])[] = [
    [[0, 1, 2], port('itemInput', 'basic'), { Items: nbt.list('compound', [nbt.compound({ Slot: nbt.byte(0), id: nbt.string(COAL), Count: nbt.byte(64) })]) }],
    [[1, 1, 3], port('fluidInput', 'industrial'), { fluidContainer: fluid('minecraft:water', 128_000) }],
    [[2, 1, 2], port('fluidOutput', 'industrial'), {}],
    [[3, 1, 2], port('fluidInput', 'industrial'), { fluidContainer: fluid('astralgenerators:steam', 128_000) }],
    [[5, 1, 3], port('fluidOutput', 'industrial'), {}],
    [[5, 2, 1], port('energyOutput', 'industrial'), {}],
  ]
  ag.structure(BOILER!, 'boiler', { swap: {}, data: { heat: nbt.int(600), burnTime: nbt.int(1600), maxBurnTime: nbt.int(1600) } })
  ag.structure(TURBINE!, 'turbine', { swap: {}, data: { rotorSpeed: nbt.int(3000) } })
  for (const [pos, name, data] of ports) ag.block(pos, name, {}, { ...open, ...data })
  // 電気の出口の隣に、電気を受けるブロックを 2 つ置くと、ゲームで例外になる（AG-PORT-EXPORT）
  const assemblers: Vec3[] = [[5, 3, 1]]
  for (const p of assemblers) ag.assembler(p, { 0: ['minecraft:end_portal_frame', 64], 1: ['minecraft:end_portal_frame', 64] }, ['minecraft:lava', 81_000])

  // かまどと鍋。下にホッパーを置くと、焼く前の材料も抜かれる（VN-PORTS）ので、できた物は中にためる
  const ovens: Vec3[] = [[1, 2, 7], [4, 2, 7]]
  for (const p of ovens) vinery(fx, p, 'oven', { 0: ['minecraft:bone_block', 64], 3: ['minecraft:charcoal', 16] }, TIMED)
  const pots: Vec3[] = [[7, 2, 7], [10, 2, 7]]
  for (const [x, y, z] of pots) {
    vinery(fx, [x, y, z], 'pot', { 0: ['minecraft:bone_block', 16], 6: [BOWL, 16] })
    fx.place([x, y - 1, z], 'vinery:stove', { facing: 'north', lit: 'true' })
  }

  // 2 種類のホッパーで、箱から箱へ運ぶ
  const lines = [['andesite_hopper', 1], ['desh_hopper', 16]] as const
  lines.forEach(([kind, rate], i) => {
    const z = 10 + 2 * i
    const id = `astraladditions:${kind}`
    reinforcedChest(fx, [0, 1, z], 'netherite', {}, Object.fromEntries(Array.from({ length: 50 }, (_, k) => [k, [STONE, 64] as const])))
    fx.place([0, 0, z], id, { facing: 'east', enabled: 'true' }, nbt.compound({ id: nbt.string(id), Items: nbt.list('compound', []), TransferCooldown: nbt.int(-1), MaxCooldown: nbt.int(16), AcceptsItemEntities: nbt.byte(1), ItemRate: nbt.int(rate) }))
    reinforcedChest(fx, [1, 0, z], 'netherite', {})
  })
  return {
    id: 'astral',
    title: 'Astral の工場：ボイラー・蒸気タービン・組立機・かまど・鍋・ホッパー',
    build: fx,
    shown: [
      [BOILER!, '燃料 1 個の時間', '石炭の仲間 80 秒、丸太 40 秒、板材 20 秒'],
      ...assemblers.flatMap((p): Shown[] => [[p, 'レシピ', 'rigs:frame'], [p, '1 回の時間', '5 秒']]),
      ...ovens.flatMap((p): Shown[] => [[p, '作る物', 'minecraft:coal'], [p, '速さ', '1 分に 5 個（1 回 12 秒）']]),
      ...pots.flatMap((p): Shown[] => [[p, '作る物', 'minecraft:coal'], [p, '速さ', '1 分に 2 個（1 回 30 秒）']]),
    ],
    checks: [
      // 始めに燃えている 1 個分のあと、80 秒に 1 個使う
      at(2, ports[0]![0], 'Items[0].Count', 63),
      at(2, ports[4]![0], 'fluidContainer.variant.fluid', 'minecraft:water'),
      ...assemblers.flatMap((p) => [makes(p, 'minecraft:barrier', 60 / 5), at(2, p, 'saved_recipe_id', 'rigs:frame')]),
      ...ovens.map((p) => makes(p, COAL, 5)),
      ...pots.map((p) => makes(p, COAL, 2)),
      // 上の箱から吸うのは、どちらも 16 tick に 1 個（AA-HOPPER）
      makes([1, 0, 10], STONE, 75),
      makes([1, 0, 12], STONE, 75),
    ],
  }
}

/** Astral Generators の組立機のレシピ。1 回は 99 + 1 tick。ほかのレシピと重ならない物を使う */
export const ASTRAL_RECIPE = {
  id: 'rigs:frame',
  json: { type: 'astralgenerators:assembler', duration: 99, energy: 50, fluid_input: { fluid: 'minecraft:lava', amount: 100 }, item_inputs: [{ item: 'minecraft:end_portal_frame', amount: 3 }], item_output: { item: 'minecraft:barrier', amount: 1 } },
} as const

/** クラウドで取り寄せた jar だけで動くもの */
export const modFactories = (setup: Partial<FactorySetup> = {}): ModFactory[] => {
  const full: FactorySetup = { lithium: false, as: (key) => AS_DEFAULTS[key], makes: () => true, ...setup }
  return [foundry(), kitchen(full), base(full), sorting()]
}
/** 実物の Create Astral が要るもの（公開の置き場所に jar がない Mod を使う） */
export const astralFactory = astral
