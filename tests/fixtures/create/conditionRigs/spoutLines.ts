// 試験台：スパウトまでの液体の通り道と、スパウトで入れる物（#376）。画面なしのサーバーで比べる。
// 規則は docs/create-throughput.md の `TP-SPOUT`・`TP-SPOUT-BUCKET`・`TP-SPOUT-FLUID`・`TP-SPOUT-VALVE`・`TP-SMART-FLUID-PIPE`・`TP-NO-COLLISION`。

import { nbt, type RawNbt } from '../../../../src/domain/nbt'
import type { Vec3 } from '../../../../src/domain/vec3'
import type { BlueprintFixture } from '../../blueprintFixture'
import { itemInput, motor, rig, RIG_DATA_VERSION, type TestRig, W } from '../rigHelpers'
import { creativeTank } from './boilerFlow'
import { filterForm, listFilter, potionBottle, type FilterForm } from './filters'
import { fluidSource, spoutWithPump } from './jamsFluids'

interface Line {
  readonly z: number
  readonly label: string
  /** デポに置く物 */
  readonly item: string
  readonly fluid?: 'minecraft:lava'
  /** 液体の源の代わりに (4,2,z) に置くブロック */
  readonly source?: (fx: BlueprintFixture, pos: Vec3) => void
  /** ポンプと液体の源の間 (3,2,z) に置くブロックと、まわり */
  readonly place: (fx: BlueprintFixture, z: number) => void
}

const pipe = (fx: BlueprintFixture, z: number): void =>
  void fx.place([3, 2, z], 'create:fluid_pipe', { north: 'false', south: 'false', east: 'true', west: 'true', up: 'false', down: 'false', ...W })

/** 東西に液体を通すバルブ。軸は上下で、下のモーターが回す（rpm が null なら置かない） */
function valve(rpm: number | null, open: boolean) {
  const at = open ? 1 : 0
  const data = nbt.compound({ id: nbt.string('create:fluid_valve'), Pointer: nbt.compound({ Speed: nbt.float(0), Target: nbt.float(at), Value: nbt.float(at) }) })
  return (fx: BlueprintFixture, z: number): void => {
    fx.place([3, 2, z], 'create:fluid_valve', { facing: 'north', axis_along_first: 'false', enabled: String(open), ...W }, data)
    if (rpm !== null) fx.place([3, 1, z], 'create:creative_motor', { facing: 'up' }, motor(rpm))
  }
}

/** 東西に液体を通すスマートな液体の管。filter はフィルターの物（null なら空） */
function smartPipe(filter: string | null) {
  return smartPipeWith(nbt.compound({ id: nbt.string(filter ?? 'minecraft:air'), Count: nbt.byte(filter === null ? 0 : 1) }))
}

function smartPipeWith(stack: RawNbt) {
  const data = nbt.compound({ id: nbt.string('create:smart_fluid_pipe'), Filter: stack, FilterAmount: nbt.int(64) })
  return (fx: BlueprintFixture, z: number): void => void fx.place([3, 2, z], 'create:smart_fluid_pipe', { face: 'floor', facing: 'east', ...W }, data)
}

const BUCKET = 'minecraft:bucket'

const VALVES: readonly Line[] = [
  { z: 1, label: '正の向きに回るバルブ', item: BUCKET, place: valve(64, false) },
  { z: 4, label: '負の向きに回るバルブ', item: BUCKET, place: valve(-64, false) },
  { z: 7, label: '開いたまま止まったバルブ', item: BUCKET, place: valve(null, true) },
  { z: 10, label: '閉じたまま止まったバルブ', item: BUCKET, place: valve(null, false) },
]

const SMART_PIPES: readonly Line[] = [
  { z: 1, label: 'フィルターが水入りバケツ', item: BUCKET, place: smartPipe('minecraft:water_bucket') },
  { z: 4, label: 'フィルターが溶岩入りバケツ', item: BUCKET, place: smartPipe('minecraft:lava_bucket') },
  { z: 7, label: 'フィルターが空', item: BUCKET, place: smartPipe(null) },
  { z: 10, label: 'フィルターが液体の入っていない物', item: BUCKET, place: smartPipe('minecraft:stone') },
]

const FILLS: readonly Line[] = [
  { z: 1, label: 'バケツに溶岩', item: BUCKET, fluid: 'minecraft:lava', place: pipe },
  { z: 4, label: 'ガラス瓶に水', item: 'minecraft:glass_bottle', place: pipe },
  { z: 7, label: '液体を入れられない物', item: 'minecraft:stick', place: pipe },
  {
    z: 10,
    label: '間に開いたトラップドア',
    item: BUCKET,
    place: (fx, z) => {
      pipe(fx, z)
      fx.place([1, 1, z], 'minecraft:oak_trapdoor', { facing: 'north', half: 'bottom', open: 'true', powered: 'false', ...W })
    },
  },
]

/** 水の入ったブロックと、水が流れ出ないように囲むガラス */
const wet = (id: string, properties: Record<string, string>) => (fx: BlueprintFixture, pos: Vec3): void => {
  fluidSource(fx, pos, 'minecraft:water').place(pos, id, { ...properties, waterlogged: 'true' })
}
const block = (id: string, properties: Record<string, string>) => (fx: BlueprintFixture, pos: Vec3): void => void fx.place(pos, id, properties)
const PANE = { north: 'true', south: 'true', east: 'true', west: 'false' }

const OPEN_ENDS: readonly Omit<Line, 'z' | 'place'>[] = [
  { label: '下付きのハーフブロックの横', item: BUCKET, source: wet('minecraft:stone_slab', { type: 'bottom' }) },
  { label: '階段の固い面', item: BUCKET, source: wet('minecraft:stone_stairs', { facing: 'west', half: 'bottom', shape: 'straight' }) },
  { label: '階段の固くない面', item: BUCKET, source: wet('minecraft:stone_stairs', { facing: 'east', half: 'bottom', shape: 'straight' }) },
  { label: '開いたトラップドアの固い面', item: BUCKET, source: wet('minecraft:oak_trapdoor', { facing: 'east', half: 'bottom', open: 'true', powered: 'false' }) },
  { label: '板ガラス', item: BUCKET, source: wet('minecraft:glass_pane', PANE) },
  { label: '水の入った大釜（満杯）', item: BUCKET, source: block('minecraft:water_cauldron', { level: '3' }) },
  { label: '水の入った大釜（2 段）', item: BUCKET, source: block('minecraft:water_cauldron', { level: '2' }) },
  { label: '溶岩の入った大釜', item: BUCKET, source: block('minecraft:lava_cauldron', {}) },
  { label: '蜜のたまった蜂の巣', item: 'minecraft:glass_bottle', source: block('minecraft:beehive', { facing: 'south', honey_level: '5' }) },
  { label: '蜜の足りない蜂の巣', item: 'minecraft:glass_bottle', source: block('minecraft:beehive', { facing: 'south', honey_level: '4' }) },
]

const tank = (fluid: string, potion?: string, fabricFluid?: string) => (fx: BlueprintFixture, pos: Vec3): void => void creativeTank(fx, pos, fluid, potion, fabricFluid)

const FLUIDS: readonly Omit<Line, 'z' | 'place'>[] = [
  { label: 'バケツにハチミツ', item: BUCKET, source: tank('create:honey') },
  { label: 'バケツにチョコレート', item: BUCKET, source: tank('create:chocolate') },
  { label: 'バケツに牛乳', item: BUCKET, source: tank('minecraft:milk', undefined, 'milk:still_milk') },
  { label: 'ガラス瓶にハチミツ', item: 'minecraft:glass_bottle', source: tank('create:honey') },
  { label: 'ガラス瓶にお茶', item: 'minecraft:glass_bottle', source: tank('create:tea') },
  { label: 'ガラス瓶に薬', item: 'minecraft:glass_bottle', source: tank('create:potion', 'minecraft:swiftness') },
  { label: 'ガラス瓶に溶岩', item: 'minecraft:glass_bottle', source: tank('minecraft:lava') },
]

/** 薬の種類で、できる物が違うレシピ（create:filling/glowstone・gunpowder・redstone） */
const POTIONS: readonly Omit<Line, 'z' | 'place'>[] = [
  { label: '暗視の薬', item: 'create:cinder_flour', source: tank('create:potion', 'minecraft:night_vision') },
  { label: '負傷の薬', item: 'create:cinder_flour', source: tank('create:potion', 'minecraft:harming') },
  { label: '力の薬', item: 'create:cinder_flour', source: tank('create:potion', 'minecraft:strength') },
  { label: 'レシピのない俊敏の薬', item: 'create:cinder_flour', source: tank('create:potion', 'minecraft:swiftness') },
]

/** 3ブロックおきの列にし、間を液体の管にする */
const inRows = (lines: readonly Omit<Line, 'z' | 'place'>[]): Line[] => lines.map((l, i) => ({ ...l, z: 1 + i * 3, place: pipe }))

/** 俊敏の薬の液体と、薬の瓶を入れたリストフィルター。respect は「NBT も比べる」 */
const POTION_LISTS: readonly { readonly label: string; readonly potion: string; readonly respect: boolean }[] = [
  { label: '薬が同じ', potion: 'minecraft:swiftness', respect: true },
  { label: '薬が違う', potion: 'minecraft:healing', respect: true },
  { label: '薬が違うが、比べない設定', potion: 'minecraft:healing', respect: false },
]
const potionListLines = (form: FilterForm): Line[] =>
  POTION_LISTS.map(({ label, potion, respect }, i) => ({
    z: 1 + i * 3,
    label,
    item: 'minecraft:glass_bottle',
    source: tank('create:potion', 'minecraft:swiftness'),
    place: smartPipeWith(listFilter([potionBottle(potion)], false, respect)(form)),
  }))

/** 列ごとに、西からデポとスパウト (1,_,z)、ポンプ (2,2,z)、間のブロック (3,2,z)、液体の源 (4,2,z) */
function build(lines: readonly Line[]): BlueprintFixture {
  const fx = rig().size([6, 5, Math.max(...lines.map((l) => l.z)) + 2])
  for (const { z, fluid, source, place } of lines) {
    spoutWithPump(fx, z, 'west', true)
    if (source) source(fx, [4, 2, z])
    else fluidSource(fx, [4, 2, z], fluid ?? 'minecraft:water')
    place(fx, z)
  }
  return fx
}

function lineRig(id: string, title: string, rules: readonly string[], lines: readonly Line[], see: string): TestRig {
  return {
    id,
    issue: 376,
    title,
    rules,
    build: () => build(lines),
    ports: lines.map(({ z, item }) => ({ ...itemInput([1, 0, z], item, 0.1), id: `depot-${z}` })),
    steps: [`デポに物を置く（${lines.map((l, i) => `${i + 1}列目は ${l.item}`).join('、')}）`, see],
    watch: lines.map(({ z, label }) => ({ pos: [1, 0, z] as Vec3, label })),
    check: () => [],
  }
}

export const SPOUT_LINE_RIGS: readonly TestRig[] = [
  lineRig('fluid-4-valve', '液体のバルブ：正の向きに回ると開き、負の向きなら閉じる。止まっていれば、そのまま', ['TP-SPOUT-VALVE', 'TP-SPOUT-FLUID'], VALVES, '1列目と3列目だけ、水入りバケツになるかを見る'),
  lineRig('fluid-5-smart-pipe', 'スマートな液体の管：フィルターに合う液体だけを通す', ['TP-SMART-FLUID-PIPE'], SMART_PIPES, '1列目と3列目だけ、水入りバケツになるかを見る'),
  lineRig('fluid-6-spout-items', 'スパウト：バケツとガラス瓶に入れ、入れられない物と、間がふさがった物には入れない', ['TP-SPOUT', 'TP-SPOUT-BUCKET', 'TP-NO-COLLISION'], FILLS, '1列目は溶岩入りバケツ、2列目は水入り瓶になり、ほかは変わらないかを見る'),
  lineRig('fluid-7-open-end', '管の口：水浸しのブロック・大釜・蜂の巣から吸う。口に向いた面が固ければ吸わない', ['TP-PUMP-OPEN-END', 'TP-SPOUT-FLUID'], inRows(OPEN_ENDS), '2列目と4列目は、水入りバケツにならないかを見る'),
  lineRig('fluid-8-spout-fluids', 'スパウト：ハチミツ・チョコレート・お茶・薬を、バケツと瓶に入れる', ['TP-SPOUT-BUCKET', 'TP-SPOUT', 'TP-BREWING-FLUID'], inRows(FLUIDS), '最後の列のほかは、液体の入ったバケツか瓶になるかを見る'),
  lineRig('fluid-12-potion-recipe', 'スパウト：薬の種類で、使うレシピが変わる', ['TP-SPOUT'], inRows(POTIONS), 'グロウストーンダスト・火薬・レッドストーンになり、最後の列は変わらないかを見る'),
  {
    ...lineRig('version-4-smart-pipe-nbt', 'スマートな液体の管：リストフィルターの「NBT も比べる」', ['TP-SMART-FLUID-PIPE', 'TP-VERSION'], potionListLines('old'), '1列目と3列目は薬の瓶になり、2列目は、Create 0.5.1-f では薬の瓶になり、0.5.1-i では変わらないかを見る'),
    issue: 482,
    build: (dataVersion = RIG_DATA_VERSION) => build(potionListLines(filterForm(dataVersion))),
  },
]
