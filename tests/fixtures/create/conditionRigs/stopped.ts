// 試験台：回転で動くブロックが止まっているとき、物が止まるか、素通りするか（#376）。画面なしのサーバーで比べる。
// ベイスンの上のミキサーは、遅すぎて混ぜない列（`start-8-mixer-speed`）で見る。
// 規則は docs/create-throughput.md の `TP-PATH-STOPPED`・`TP-MOTION-STOPPED`。

import type { Vec3 } from '../../../../src/domain/vec3'
import type { BlueprintFixture } from '../../blueprintFixture'
import { itemInput, motor, rig, type TestRig, W } from '../rigHelpers'
import { arm } from './arms'
import { deployer } from './assembly'
import { barrel, hopper } from './containers'
import { eastBelt } from './jamsFluids'

interface Machine {
  readonly label: string
  readonly item: string
  /** 物を入れる位置（z は列の z からの差） */
  readonly from: Vec3
  /** 列 z に、回っている機械を置く */
  readonly place: (fx: BlueprintFixture, z: number) => void
  /** 機械を回すモーターの位置。止める列では外す */
  readonly motors: readonly Vec3[]
}

/** 東へ進むベルト (1..4,1,z) と、端のデポ */
const belt = (fx: BlueprintFixture, z: number): BlueprintFixture => eastBelt(fx, 1, z, 1, 4).place([5, 1, z], 'create:depot', W)

const MACHINES: readonly Machine[] = [
  { label: 'ベルト', item: 'minecraft:cobblestone', from: [2, 1, 0], place: belt, motors: [[1, 1, 1]] },
  {
    label: 'ベルトの上のプレス',
    item: 'minecraft:iron_ingot',
    from: [2, 1, 0],
    place: (fx, z) => void belt(fx, z).place([3, 3, z], 'create:mechanical_press', { facing: 'south' }).place([3, 3, z - 1], 'create:creative_motor', { facing: 'south' }, motor(128)),
    motors: [[3, 3, -1]],
  },
  {
    label: 'ベルトの上のデプロイヤー',
    item: 'minecraft:stripped_oak_log',
    from: [2, 1, 0],
    place: (fx, z) => void deployer(belt(fx, z), [3, 3, z], 'create:andesite_alloy'),
    motors: [[3, 3, -1]],
  },
  {
    label: 'ソー',
    item: 'minecraft:oak_log',
    from: [2, 1, 0],
    place: (fx, z) =>
      void fx
        .place([2, 1, z - 1], 'create:creative_motor', { facing: 'south' }, motor(64))
        .place([2, 1, z], 'create:mechanical_saw', { facing: 'up', axis_along_first: 'false', flipped: 'false' })
        .place([3, 1, z], 'create:depot', W),
    motors: [[2, 1, -1]],
  },
  {
    label: '石臼',
    item: 'minecraft:wheat',
    from: [1, 3, 0],
    place: (fx, z) =>
      void hopper(barrel(fx.place([1, 1, z], 'create:chute', { facing: 'down', shape: 'normal', ...W }), [1, 0, z]), [1, 3, z])
        .place([1, 2, z], 'create:millstone', {})
        .place([2, 2, z], 'create:cogwheel', { axis: 'y', ...W })
        .place([2, 1, z], 'create:creative_motor', { facing: 'up' }, motor(128)),
    motors: [[2, 1, 0]],
  },
  {
    label: '機械アーム',
    item: 'minecraft:cobblestone',
    from: [1, 1, 0],
    place: (fx, z) => {
      arm(fx, z, 0, [
        [[1, 1, z], 'TAKE', 'create:depot'],
        [[2, 1, z + 2], 'DEPOSIT', 'create:depot'],
      ])
      fx.place([2, 1, z + 2], 'create:depot', W)
    },
    motors: [[3, 0, 0]],
  },
]

const SPACING = 5
/** 機械ごとに2列。1列目は回し、2列目はモーターを外す */
const COLUMNS = MACHINES.flatMap((m, i) => [true, false].map((turning, n) => ({ ...m, turning, z: 1 + (i * 2 + n) * SPACING })))
const shift = ([x, y, dz]: Vec3, z: number): Vec3 => [x, y, z + dz]

function build(): BlueprintFixture {
  const fx = rig().size([7, 5, 1 + COLUMNS.length * SPACING])
  for (const { place, motors, turning, z } of COLUMNS) {
    place(fx, z)
    if (!turning) for (const m of motors) fx.remove(shift(m, z))
  }
  return fx
}

export const STOPPED_RIGS: readonly TestRig[] = [
  {
    id: 'path-1-stopped',
    issue: 376,
    title: '止まった機械：ベルト・ソー・石臼・機械アームは物を進めない。ベルトの上のプレスとデプロイヤーは素通りさせる',
    rules: ['TP-PATH-STOPPED', 'TP-MOTION-STOPPED'],
    build,
    ports: COLUMNS.map(({ item, from, z }) => ({ ...itemInput(shift(from, z), item, 0.1), id: `input-${z}` })),
    steps: ['それぞれの機械に物を入れる', '回っている列と、モーターのない列で、先のデポか樽に届く物を比べる'],
    watch: COLUMNS.map(({ label, from, turning, z }) => ({ pos: shift(from, z), label: `${label}（${turning ? '回っている' : '止まっている'}）` })),
    check: () => [],
  },
]
