// 試験台：スパウトまでの液体の通り道と、スパウトで入れる物（#376）。画面なしのサーバーで比べる。
// 規則は docs/create-throughput.md の `TP-SPOUT`・`TP-SPOUT-BUCKET`・`TP-SPOUT-FLUID`・`TP-SPOUT-VALVE`・`TP-SMART-FLUID-PIPE`・`TP-NO-COLLISION`。

import { nbt, type RawNbt } from '../../../../src/domain/nbt'
import type { Vec3 } from '../../../../src/domain/vec3'
import type { BlueprintFixture } from '../../blueprintFixture'
import { itemInput, motor, rig, type TestRig, W } from '../rigHelpers'
import { fluidSource, spoutWithPump } from './jamsFluids'

interface Line {
  readonly z: number
  readonly label: string
  /** デポに置く物 */
  readonly item: string
  readonly fluid?: 'minecraft:lava'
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
  const stack: RawNbt = nbt.compound({ id: nbt.string(filter ?? 'minecraft:air'), Count: nbt.byte(filter === null ? 0 : 1) })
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

/** 列ごとに、西からデポとスパウト (1,_,z)、ポンプ (2,2,z)、間のブロック (3,2,z)、液体の源 (4,2,z) */
function build(lines: readonly Line[]): BlueprintFixture {
  const fx = rig().size([6, 5, 12])
  for (const { z, fluid, place } of lines) {
    fluidSource(spoutWithPump(fx, z, 'west', true), [4, 2, z], fluid ?? 'minecraft:water')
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
]
