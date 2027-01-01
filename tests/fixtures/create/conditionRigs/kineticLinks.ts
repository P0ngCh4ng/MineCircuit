// 試験台：回転のつながり（チェーン、速度コントローラー、シーケンスギアシフト、最低の回転数、蒸気エンジン。#376）。画面なしのサーバーで比べる。
// 規則は docs/create-stress.md の `ST-LINK-*`・`ST-FACE-SEQUENCED-GEARSHIFT`・`ST-MIN-SPEED`・`ST-RUN-BOILER-ENGINES`・`ST-RUN-STEAM-FLIP`。

import type { CalcContext } from '../../../../src/calc/calcPlugin'
import { runCreateStress } from '../../../../src/calc/create/createStressPlugin'
import type { Blueprint } from '../../../../src/domain/blueprint'
import { nbt, type RawNbt } from '../../../../src/domain/nbt'
import type { Vec3 } from '../../../../src/domain/vec3'
import type { BlueprintFixture } from '../../blueprintFixture'
import { controller, itemInput, motor, rig, RIG_DATA_VERSION, type TestRig, usesComponents, W } from '../rigHelpers'
import { burner, mixer } from './processing'

/** 列の間。となりの列の歯車やチェーンとつながらない幅 */
const SPACING = 4
const zOf = (i: number): number => 1 + i * SPACING

const CHAIN = 'create:encased_chain_drive'
const GEARSHIFT = 'create:adjustable_chain_gearshift'

/**
 * チェーンの列。西のモーター（16 RPM）が (1,1,z) を回す。どのチェーンも東にシャフトを付ける。
 * cells は (1, y, z + dz) のチェーン。along は axis_along_first（軸が x なら、true で上下、false で南北につながる）。
 * part は、コマンドで置いたときの形の更新で変わらない組み合わせにする（となりが同じ向きのチェーンなら、ゲームはつなげた形に直す）
 */
const CHAINS: readonly { readonly label: string; readonly cells: readonly { readonly y: number; readonly dz: number; readonly part: string; readonly along: boolean }[] }[] = [
  {
    label: '上下に3つ',
    cells: [
      { y: 1, dz: 0, part: 'start', along: true },
      { y: 2, dz: 0, part: 'middle', along: true },
      { y: 3, dz: 0, part: 'end', along: true },
    ],
  },
  {
    label: '南北に3つ',
    cells: [
      { y: 1, dz: 0, part: 'start', along: false },
      { y: 1, dz: 1, part: 'middle', along: false },
      { y: 1, dz: 2, part: 'end', along: false },
    ],
  },
  {
    label: '上下の2つの上に、南北の2つ（つながらない）',
    cells: [
      { y: 1, dz: 0, part: 'start', along: true },
      { y: 2, dz: 0, part: 'end', along: true },
      { y: 3, dz: 0, part: 'start', along: false },
      { y: 3, dz: 1, part: 'end', along: false },
    ],
  },
]
const CHAIN_SPACING = 5
const chainZ = (i: number): number => 1 + i * CHAIN_SPACING

function chainRig(): BlueprintFixture {
  const fx = rig().size([4, 5, 1 + CHAINS.length * CHAIN_SPACING])
  CHAINS.forEach(({ cells }, i) => {
    fx.place([0, 1, chainZ(i)], 'create:creative_motor', { facing: 'east' }, motor(16))
    for (const { y, dz, part, along } of cells) {
      const z = chainZ(i) + dz
      fx.place([1, y, z], CHAIN, { axis: 'x', axis_along_first: String(along), part }).place([2, y, z], 'create:shaft', { axis: 'x', ...W })
    }
  })
  return fx
}

/** 可変チェーンギアシフトに入れる信号の強さ。レバーからレッドストーンの粉 15 − 強さ 本で弱める。0 は信号なし */
const SIGNALS = [14, 9, 1, 0] as const
/** ギアシフトの x。レバーは西の端 */
const SHIFT_X = 16

function signalRig(): BlueprintFixture {
  const fx = rig().size([SHIFT_X + 2, 4, 1 + SIGNALS.length * SPACING])
  SIGNALS.forEach((signal, i) => {
    const z = zOf(i)
    if (signal > 0) {
      const wires = 16 - signal
      const lever = SHIFT_X - 1 - wires
      for (let x = lever; x < SHIFT_X; x++) fx.place([x, 0, z], 'minecraft:stone', {})
      fx.place([lever, 1, z], 'minecraft:lever', { face: 'floor', facing: 'north', powered: 'true' })
      for (let n = 0; n < wires; n++) {
        fx.place([lever + 1 + n, 1, z], 'minecraft:redstone_wire', { power: String(15 - n), east: 'side', west: 'side', north: 'none', south: 'none' })
      }
    }
    fx.place([SHIFT_X, 1, z - 1], 'create:creative_motor', { facing: 'south' }, motor(16))
      .place(
        [SHIFT_X, 1, z],
        GEARSHIFT,
        { axis: 'z', axis_along_first: 'false', part: 'start', powered: String(signal > 0) },
        nbt.compound({ id: nbt.string(GEARSHIFT), Signal: nbt.int(signal), SignalChanged: nbt.byte(0) }),
      )
      .place([SHIFT_X, 2, z], CHAIN, { axis: 'z', axis_along_first: 'false', part: 'end' })
      .place([SHIFT_X, 2, z + 1], 'create:shaft', { axis: 'z', ...W })
  })
  return fx
}

/** 速度コントローラー（軸 x、16 RPM で回る）の真上に置くもの */
const ABOVE: readonly { readonly label: string; readonly id: string; readonly axis: string; readonly set: number; readonly rpm: number }[] = [
  { label: '大歯車', id: 'create:large_cogwheel', axis: 'z', set: 64, rpm: 16 },
  { label: '設定が負', id: 'create:large_cogwheel', axis: 'z', set: -64, rpm: 16 },
  { label: '回す向きが負', id: 'create:large_cogwheel', axis: 'z', set: 64, rpm: -16 },
  { label: '大歯車の軸がコントローラーと同じ', id: 'create:large_cogwheel', axis: 'x', set: 64, rpm: 16 },
  { label: '大歯車の軸が縦', id: 'create:large_cogwheel', axis: 'y', set: 64, rpm: 16 },
  { label: '小歯車', id: 'create:cogwheel', axis: 'z', set: 64, rpm: 16 },
  { label: 'コントローラーが止まっている', id: 'create:large_cogwheel', axis: 'z', set: 64, rpm: 0 },
]

function controllerRig(): BlueprintFixture {
  const fx = rig().size([3, 4, 1 + ABOVE.length * SPACING])
  ABOVE.forEach(({ id, axis, set, rpm }, i) => {
    const z = zOf(i)
    if (rpm !== 0) fx.place([0, 1, z], 'create:creative_motor', { facing: 'east' }, motor(rpm))
    fx.place([1, 1, z], 'create:rotation_speed_controller', { axis: 'x' }, controller(set)).place([1, 2, z], id, { axis, ...W })
  })
  return fx
}

/** モーター → ブロック → シャフト。待機中のシーケンスギアシフトは、回転を先へ伝えない */
const SHIFTS = [
  { label: '待機中のシーケンスギアシフト', id: 'create:sequenced_gearshift', props: { axis: 'x', vertical: 'false', state: '0' } },
  { label: '信号のないギアシフト', id: 'create:gearshift', props: { axis: 'x', powered: 'false' } },
] as const

function sequencedRig(): BlueprintFixture {
  const fx = rig().size([5, 3, 1 + SHIFTS.length * SPACING])
  SHIFTS.forEach(({ id, props }, i) => {
    const z = zOf(i)
    fx.place([0, 1, z], 'create:creative_motor', { facing: 'east' }, motor(16)).place([1, 1, z], id, props).place([2, 1, z], 'create:shaft', { axis: 'x', ...W })
  })
  return fx
}

/** ミキサーの最低の回転数（中速 30 RPM）の前後 */
const MIXER_RPMS = [29, 30] as const

function mixerRig(): BlueprintFixture {
  const fx = rig().size([4, 5, 1 + MIXER_RPMS.length * SPACING])
  MIXER_RPMS.forEach((rpm, i) => mixer(burner(fx, [1, 0, zOf(i)], 'kindled'), zOf(i), undefined, rpm))
  return fx
}

/** 位置は、1.20.5 から int の配列、それより前は X・Y・Z */
const connections = (to: Vec3, dataVersion: number): RawNbt =>
  nbt.compound({
    id: nbt.string('create:chain_conveyor'),
    Connections: usesComponents(dataVersion)
      ? nbt.list('intArray', [nbt.intArray([...to])])
      : nbt.list('compound', [nbt.compound({ X: nbt.int(to[0]), Y: nbt.int(to[1]), Z: nbt.int(to[2]) })]),
  })

/** つながりのあるチェーンコンベア2台と、つながりのないとなりの1台（6.0 だけ） */
const CONVEYORS: readonly { readonly x: number; readonly to: Vec3 | null; readonly label: string }[] = [
  { x: 2, to: [5, 0, 0], label: '回す側' },
  { x: 7, to: [-5, 0, 0], label: '互いの一覧にある' },
  { x: 12, to: null, label: 'どちらの一覧にもない' },
]

/**
 * 片方の一覧だけにあるつながりは、ここで比べない。サーバーでは最初の tick に回転が伝わってから一覧が消えるので、
 * つながりがないまま、次に回転がつなぎ直されるまで回り続ける（docs/create-verification.md「見つかった違い」）
 */
function conveyorRig(dataVersion = RIG_DATA_VERSION): BlueprintFixture {
  const fx = rig().size([15, 4, 5]).place([2, 0, 2], 'create:creative_motor', { facing: 'up' }, motor(16))
  for (const { x, to } of CONVEYORS) fx.place([x, 1, 2], 'create:chain_conveyor', W, to ? connections(to, dataVersion) : undefined).place([x, 2, 2], 'create:shaft', { axis: 'y', ...W })
  return fx
}

/**
 * クリエイティブの流体タンク 1×1×4（段階は 1）の東に付くエンジン。
 * turned は、タンクの西の隣で、南の石に付いて北を向く（タンクに付いていない）エンジンを足す
 */
const ENGINES: readonly { readonly label: string; readonly engines: number; readonly turned?: true; readonly drive?: number }[] = [
  { label: '1台', engines: 1 },
  { label: '2台で分ける', engines: 2 },
  { label: 'タンクの隣だが、ほかのブロックに付いた1台は数えない', engines: 1, turned: true },
  { label: '別の動力源が正の向きに回す', engines: 1, drive: 8 },
  { label: '別の動力源が負の向きに回す', engines: 1, drive: -8 },
]
const TANK = 'create:creative_fluid_tank'
const TANKS = 4
const ENGINE_SPACING = 6
const engineZ = (i: number): number => 2 + i * ENGINE_SPACING

function engineRig(): BlueprintFixture {
  const fx = rig().size([8, 6, 2 + ENGINES.length * ENGINE_SPACING])
  ENGINES.forEach(({ engines, turned, drive }, i) => {
    const z = engineZ(i)
    burner(fx, [3, 0, z], 'kindled')
    for (let y = 1; y <= TANKS; y++) {
      // 生データを付けず、置いたときにゲームが組にする形で比べる
      fx.place([3, y, z], TANK, { bottom: String(y === 1), top: String(y === TANKS), shape: 'window', light_level: '0' })
    }
    for (let n = 0; n < engines; n++) {
      fx.place([4, 1 + 2 * n, z], 'create:steam_engine', { face: 'wall', facing: 'east', ...W }).place([6, 1 + 2 * n, z], 'create:powered_shaft', { axis: 'z', ...W })
    }
    if (turned) fx.place([2, 2, z + 1], 'minecraft:stone', {}).place([2, 2, z], 'create:steam_engine', { face: 'wall', facing: 'north', ...W })
    if (drive) fx.place([6, 1, z + 1], 'create:creative_motor', { facing: 'north' }, motor(drive))
  })
  return fx
}

export const KINETIC_LINK_RIGS: readonly TestRig[] = [
  {
    id: 'link-5-chains',
    issue: 376,
    title: 'チェーンドライブ：part とつながる向きで、つながる相手が決まる',
    rules: ['ST-LINK-CHAIN', 'ST-LINK-NEIGHBORS', 'ST-STEP-EDGES'],
    build: chainRig,
    steps: ['それぞれの段の東のシャフトが回るかを見る'],
    watch: CHAINS.flatMap(({ label, cells }, i) => cells.slice(1).map(({ y, dz }, n) => ({ pos: [2, y, chainZ(i) + dz] as Vec3, label: `${label}：${n + 2}つ目` }))),
    check: () => [],
  },
  {
    id: 'link-6-chain-signal',
    issue: 376,
    title: '可変チェーンギアシフト：信号の強さで比が変わる',
    rules: ['ST-LINK-CHAIN', 'ST-REDSTONE-SAVED'],
    build: signalRig,
    steps: ['上のシャフトの回転数を読む'],
    watch: SIGNALS.map((signal, i) => ({ pos: [SHIFT_X, 2, zOf(i) + 1] as Vec3, label: `強さ ${signal}` })),
    check: () => [],
  },
  {
    id: 'link-7-controller',
    issue: 376,
    title: '速度コントローラー：真上の大歯車が、横向きで軸が違うときだけ設定値で回す',
    rules: ['ST-LINK-CONTROLLER', 'ST-STEP-CONTROLLER'],
    build: controllerRig,
    steps: ['コントローラーの上の歯車の回転数を読む'],
    watch: ABOVE.map(({ label }, i) => ({ pos: [1, 2, zOf(i)] as Vec3, label })),
    check: () => [],
  },
  {
    id: 'link-8-sequenced-gearshift',
    issue: 376,
    title: 'シーケンスギアシフト：待機中は先へ伝えない',
    rules: ['ST-FACE-SEQUENCED-GEARSHIFT'],
    build: sequencedRig,
    steps: ['東のシャフトが回るかを見る'],
    watch: SHIFTS.map(({ label }, i) => ({ pos: [2, 1, zOf(i)] as Vec3, label })),
    check: () => [],
  },
  {
    id: 'link-9-chain-conveyor',
    issue: 376,
    title: 'チェーンコンベア（Create 6 だけ）：一覧にある相手とつながる',
    rules: ['ST-LINK-CHAIN-CONVEYOR', 'ST-NBT-POS'],
    build: conveyorRig,
    onlyCreate6: true,
    steps: ['コンベアの上のシャフトが回るかを見る'],
    watch: CONVEYORS.map(({ label, x }) => ({ pos: [x, 2, 2] as Vec3, label })),
    check: () => [],
  },
  {
    id: 'start-8-mixer-speed',
    issue: 376,
    title: 'ミキサー：30 RPM より遅いと混ぜない',
    rules: ['ST-MIN-SPEED'],
    build: mixerRig,
    ports: MIXER_RPMS.flatMap((rpm, i) =>
      ['minecraft:copper_ingot', 'create:zinc_ingot'].map((item) => ({ ...itemInput([1, 1, zOf(i)], item, 0.1), id: `${item}-${rpm}` })),
    ),
    steps: ['ベイスンに銅インゴットと亜鉛インゴットを入れる', '30 RPM の南の列だけ、真鍮インゴットができるかを見る'],
    watch: MIXER_RPMS.map((rpm, i) => ({ pos: [1, 1, zOf(i)] as Vec3, label: `${rpm} RPM` })),
    check: () => [],
  },
  {
    id: 'power-7-engine-count',
    issue: 376,
    title: '蒸気エンジン：タンクに付いた数で段階を分ける。別の動力源が逆に回すと向きを裏返す',
    rules: ['ST-RUN-BOILER-ENGINES', 'ST-RUN-BOILER-TANK', 'ST-RUN-STEAM-FLIP'],
    build: engineRig,
    calc: (bp: Blueprint, ctx: CalcContext) => runCreateStress(bp, { ...ctx, mode: 'running' }),
    steps: ['東の軸の回転数と容量を読む'],
    watch: ENGINES.map(({ label }, i) => ({ pos: [6, 1, engineZ(i)] as Vec3, label })),
    check: () => [],
  },
]
