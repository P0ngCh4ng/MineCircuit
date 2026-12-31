// ゲームで測るための試験台（docs/create-verification.md「ゲームで測る（D）」）。
// 設計図はここでコードから作り、利用者に渡す .nbt は tests/verification/createTestRigsExport.test.ts が作業用のフォルダに書き出す。
// リポジトリには .nbt を入れない。どれも Create Astral（Create 0.5.1 Fabric、1.18.2）向け。
// ブロック状態は、ゲームが保存するのと同じ項目をすべて書く（Create Astral の説明画面の設計図のパレットで確かめた）。

import { planBeltConnection } from '../../../src/calc/create/createBeltConnector'
import type { CalcResult } from '../../../src/calc/calcPlugin'
import { nbt } from '../../../src/domain/nbt'
import type { Vec3 } from '../../../src/domain/vec3'
import type { BlueprintFixture } from '../blueprintFixture'
import { CONDITION_RIGS } from './conditionRigs'
import { controller, expectIssue, expectRpm, hasIssue, itemInput, motor, overloaded, rig, type TestRig, W } from './rigHelpers'

export { RIG_DATA_VERSION, type RigWatch, type TestRig } from './rigHelpers'

/**
 * 例1（create-stress.md）。水車・大歯車・小歯車・プレス2台。応力計はプレスの南。
 * 水は Create の説明画面（ponder/water_wheel.nbt）と同じ流し方にする：
 * 西の安山岩ケーシングの上の水源から、水車の上を東へ流れ、水車の東の側を落ちる。ガラスは水が南北へ広がらないための壁
 */
function example1(): BlueprintFixture {
  // 水源の西をガラスでふさぐ。設計図の端の外が空いていると、水は近い方の外へこぼれて水車に当たらない（#279）
  return rig()
    .size([5, 4, 7])
    .place([2, 1, 1], 'create:water_wheel', { facing: 'south' })
    .place([2, 1, 2], 'create:large_cogwheel', { axis: 'z', ...W })
    .place([3, 2, 2], 'create:cogwheel', { axis: 'z', ...W })
    .place([3, 2, 3], 'create:mechanical_press', { facing: 'south' })
    .place([3, 2, 4], 'create:mechanical_press', { facing: 'south' })
    .place([3, 2, 5], 'create:stressometer', { facing: 'east', axis_along_first: 'false' })
    .place([1, 1, 1], 'create:andesite_casing', {})
    .place([1, 2, 1], 'minecraft:water', { level: '0' })
    .place([0, 2, 1], 'minecraft:glass', {})
    .place([1, 2, 0], 'minecraft:glass', {})
    .place([2, 2, 0], 'minecraft:glass', {})
    .place([3, 2, 0], 'minecraft:glass', {})
    .place([1, 2, 2], 'minecraft:glass', {})
    .place([2, 2, 2], 'minecraft:glass', {})
}

/** 例2（create-stress.md）。モーター・応力計・速度コントローラー・大歯車・粉砕ホイール */
function example2(withMotor = true): BlueprintFixture {
  const fx = rig()
    .size([5, 4, 5])
    .place([2, 1, 1], 'create:stressometer', { facing: 'up', axis_along_first: 'true' })
    .place([3, 1, 1], 'create:rotation_speed_controller', { axis: 'x' }, controller(64))
    .place([3, 2, 1], 'create:large_cogwheel', { axis: 'z', ...W })
    .place([3, 2, 2], 'create:crushing_wheel', { axis: 'z' })
  return withMotor ? fx.place([1, 1, 1], 'create:creative_motor', { facing: 'east' }, motor(16)) : fx
}

/** 例5（create-stress.md）。ギアボックスと3本のシャフト */
function example5(): BlueprintFixture {
  return rig()
    .size([4, 3, 5])
    .place([0, 1, 2], 'create:creative_motor', { facing: 'east' }, motor(16))
    .place([1, 1, 2], 'create:gearbox', { axis: 'y' })
    .place([2, 1, 2], 'create:shaft', { axis: 'x', ...W })
    .place([1, 1, 1], 'create:shaft', { axis: 'z', ...W })
    .place([1, 1, 3], 'create:shaft', { axis: 'z', ...W })
}

/** 例6 の蒸気エンジンの軸（エンジン [1,1,2] の南へ2つ先） */
const EXAMPLE6_SHAFT: Vec3 = [1, 1, 4]

/**
 * 例6（create-stress.md）。1×1×4 のタンク（[1,1..4,1]）のボイラーと、一番下のタンクの南の壁の、南を向いた蒸気エンジン。
 * 真下は燃えているブレイズバーナー（熱 1）。大きさ 4 なので段階は 1 で、エンジン1台の効率は 1（ST-RUN-BOILER-EFFICIENCY）。
 * 一番上のタンクの北に、南北の管（水を入れる口。北の端は設計図の外へ続く）。
 * エンジンの2つ先に、効率 1 で回っているときの生データを持った東西の軸（powered_shaft）を置く
 */
function example6(): BlueprintFixture {
  const fx = rig().size([3, 6, 6]).place([1, 0, 1], 'create:blaze_burner', { blaze: 'kindled', facing: 'south' })
  for (let i = 0; i < 4; i++) {
    const props = { bottom: String(i === 0), top: String(i === 3), shape: 'window', light_level: '0' }
    const be = i === 0 ? nbt.compound({ id: nbt.string('create:fluid_tank'), Size: nbt.int(1), Height: nbt.int(4) }) : undefined
    fx.place([1, 1 + i, 1], 'create:fluid_tank', props, be)
  }
  // EnginePos は軸からエンジンを引いた相対位置（PoweredShaftBlockEntity.update）
  const shaft = nbt.compound({
    id: nbt.string('create:powered_shaft'),
    Direction: nbt.int(1),
    EnginePos: nbt.compound({ X: nbt.int(0), Y: nbt.int(0), Z: nbt.int(2) }),
    EnginePower: nbt.float(1),
    EngineType: nbt.string('create:steam_engine'),
  })
  return fx
    .place([1, 1, 2], 'create:steam_engine', { face: 'wall', facing: 'south', ...W })
    .place(EXAMPLE6_SHAFT, 'create:powered_shaft', { axis: 'x', ...W }, shaft)
    .place([1, 4, 0], 'create:fluid_pipe', { north: 'true', south: 'true', east: 'false', west: 'false', up: 'false', down: 'false', ...W })
}

/** pos のプローブの label の値が text を含まなければ、そのことを返す */
function expectProbe(r: CalcResult, pos: Vec3, label: string, text: string): string[] {
  const got = r.probes?.find((p) => p.pos.join() === pos.join())?.values.find((x) => x.label === label)?.value.value ?? null
  return got?.includes(text) ? [] : [`${pos.join(',')} の「${label}」に「${text}」がない（${got}）`]
}

const STRESS_STEPS = [
  'エンジニアのゴーグルを付け、応力計を見て、応力と容量を読む',
  'ゴーグルで見るブロックの回転数を読む',
]

const STRESS_RIGS: readonly TestRig[] = [
  {
    id: 'stress-1-water-wheel',
    issue: 110,
    title: '例1：水車と大歯車で加速し、プレスを回す',
    rules: ['ST-SOURCE-WATER-WHEEL', 'ST-LINK-LARGE-SMALL', 'ST-STEP-STRESS', 'ST-STEP-OVERLOAD'],
    build: example1,
    steps: [
      '水は設計図に入っている。西のガラスと安山岩ケーシングの上の水源から、水車の上を東へ流れ、水車の東の側を落ち、一番下の段を西へ流れているかを見る。水がなければ、ケーシングの上に水バケツで水源を置く',
      '水車の回る向きは、水の流れる向きで決まる。アプリは設計図の水を広げて向きを決める（#279）。水車が回るかと、回る向きがプレスと逆かを見る',
      ...STRESS_STEPS,
      '過負荷（回転が止まり、ゴーグルに過負荷と出る）かを見る',
    ],
    watch: [
      { pos: [2, 1, 1], label: '水車' },
      { pos: [3, 2, 3], label: 'プレス' },
      { pos: [3, 2, 5], label: '応力計' },
    ],
    check: (r) => [...expectRpm(r, [2, 1, 1], -8), ...expectRpm(r, [3, 2, 3], 16), ...expectRpm(r, [3, 2, 5], 16)],
  },
  {
    id: 'stress-2-speed-controller',
    issue: 110,
    title: '例2：速度コントローラー',
    rules: ['ST-STEP-CONTROLLER', 'ST-LINK-CONTROLLER'],
    build: () => example2(),
    steps: ['速度コントローラーの目標が 64 になっているかを見る（スパナで右クリック。違えば 64 にする）', ...STRESS_STEPS],
    watch: [
      { pos: [3, 2, 2], label: '粉砕ホイール' },
      { pos: [2, 1, 1], label: '応力計' },
    ],
    check: (r) => [...expectRpm(r, [2, 1, 1], 16), ...expectRpm(r, [3, 2, 2], 64)],
  },
  {
    id: 'stress-3-direction-conflict',
    issue: 110,
    title: '例3：向きの衝突',
    rules: ['ST-STEP-SPEED'],
    build: () =>
      rig()
        .size([5, 3, 3])
        .place([1, 1, 1], 'create:creative_motor', { facing: 'east' }, motor(16))
        .place([2, 1, 1], 'create:shaft', { axis: 'x', ...W })
        .place([3, 1, 1], 'create:creative_motor', { facing: 'west' }, motor(16)),
    steps: [
      'モーターを1つずつ、順を変えて置く。あとから置いたモーターが壊れる（アイテムになって落ちる）か、壊れずに先のモーターの向きで回るかを見る',
      '壊れたら、シャフトを置き直し、右のモーターの回転数を −16 にしてから置くと回るかを見る',
    ],
    watch: [{ pos: [2, 1, 1], label: 'シャフト' }],
    check: (r) => (hasIssue(r, '向きがぶつかって') ? [] : ['向きの衝突が出ない']),
  },
  {
    id: 'stress-4-speed-conflict',
    issue: 110,
    title: '例4：速度の衝突（大歯車と小歯車を、かみ合わせとチェーンの2つの道でつなぐ）',
    rules: ['ST-STEP-RATIOS', 'ST-LINK-CHAIN', 'ST-LINK-LARGE-SMALL'],
    // 書類の例4 の形は、大歯車の横に小歯車があり、ゲームでは小歯車が外れる（PL-COG-LARGE-NEXT-TO-SMALL）。
    // そこで、斜めにかみ合う大歯車と小歯車（小歯車は −2 倍）を、別の道でも −1 倍でつなぐ。
    // 別の道：大歯車 → チェーンドライブ（1 倍）→ 小歯車どうしのかみ合わせ（−1 倍）→ シャフト → 小歯車
    build: () =>
      rig()
        .size([4, 4, 5])
        .place([1, 1, 0], 'create:creative_motor', { facing: 'south' }, motor(16))
        .place([1, 1, 1], 'create:large_cogwheel', { axis: 'z', ...W })
        .place([2, 2, 1], 'create:cogwheel', { axis: 'z', ...W })
        .place([1, 1, 2], 'create:encased_chain_drive', { axis: 'z', axis_along_first: 'true', part: 'start' })
        .place([2, 1, 2], 'create:encased_chain_drive', { axis: 'z', axis_along_first: 'true', part: 'end' })
        .place([2, 1, 3], 'create:cogwheel', { axis: 'z', ...W })
        .place([2, 2, 3], 'create:cogwheel', { axis: 'z', ...W })
        .place([2, 2, 2], 'create:shaft', { axis: 'z', ...W }),
    steps: ['置いた直後に、どれかのブロックが壊れるかを見る'],
    watch: [{ pos: [2, 2, 1], label: '小歯車' }],
    check: (r) => {
      const problems = hasIssue(r, '回転数がぶつかって') ? [] : ['速度の衝突が出ない']
      if (hasIssue(r, '向きがぶつかって')) problems.push('向きの衝突になる')
      if (r.issues.some((i) => i.message.includes('設置の規則'))) problems.push('ゲームで外れる置き方がある')
      return problems
    },
  },
  {
    id: 'stress-5-gearbox',
    issue: 110,
    title: '例5：ギアボックスの向き',
    rules: ['ST-FACE-GEARBOX', 'ST-FACE-OWN-SPEED'],
    build: example5,
    steps: [
      '東・北・南の3本のシャフトが回る向きを見る（シャフトの端を見て、時計回りか反時計回りか）',
      'ゴーグルでギアボックス自身の回転数を読む',
    ],
    watch: [
      { pos: [1, 1, 2], label: 'ギアボックス' },
      { pos: [2, 1, 2], label: '東のシャフト' },
      { pos: [1, 1, 1], label: '北のシャフト' },
      { pos: [1, 1, 3], label: '南のシャフト' },
    ],
    check: (r) => [
      ...expectRpm(r, [1, 1, 2], 16),
      ...expectRpm(r, [2, 1, 2], -16),
      ...expectRpm(r, [1, 1, 1], -16),
      ...expectRpm(r, [1, 1, 3], 16),
    ],
  },
  {
    id: 'stress-6-steam-engine',
    issue: 110,
    title: '例6：蒸気エンジン（効率 100%）',
    rules: ['ST-SOURCE-STEAM-ENGINE', 'ST-SOURCE-STEAM-ENGINE-VALID', 'ST-RUN-BOILER-LEVEL', 'ST-RUN-BOILER-EFFICIENCY', 'ST-RUN-STEAM-DIRECTION'],
    build: example6,
    steps: [
      'タンクの真下のブレイズバーナーに燃料（石炭など）を入れ続ける（クリエイティブのブレイズケーキを食べさせてもよい）',
      'タンクの北の管の、北の端に水を送る（機械式ポンプで水源から送る）',
      'ゴーグルでタンクを見て、ボイラーの段階と、エンジンの効率が 100% になっているかを見る',
      'ゴーグルで蒸気エンジンの軸（1,1,4）の回転数と、容量を読む',
    ],
    watch: [{ pos: EXAMPLE6_SHAFT, label: '蒸気エンジンの軸' }],
    check: (r) => [...expectRpm(r, EXAMPLE6_SHAFT, 64), ...expectProbe(r, EXAMPLE6_SHAFT, '供給', '16,384 SU')],
  },
  {
    id: 'stress-7-controller-faster-output',
    issue: 110,
    title: '速度コントローラーの出力側に、設定値より速い動力源があるとき',
    rules: ['ST-STEP-CONTROLLER', 'ST-STEP-CONTROLLER-BOTH'],
    // 北を向いたモーターは回転数の符号が逆になるので、−128 にすると粉砕ホイールと同じ向きに 128 で回そうとする
    build: () => example2().place([3, 2, 3], 'create:creative_motor', { facing: 'north' }, motor(-128)),
    steps: [
      '速度コントローラーの目標が 64、南のモーターが −128 になっているかを見る',
      '入力側（応力計）が設定値の 64、出力側（粉砕ホイール）が 128 で回るかを見る',
      ...STRESS_STEPS,
    ],
    watch: [
      { pos: [3, 2, 2], label: '粉砕ホイール' },
      { pos: [2, 1, 1], label: '応力計' },
    ],
    check: (r) => [...expectRpm(r, [2, 1, 1], 64), ...expectRpm(r, [3, 2, 2], 128)],
  },
  {
    id: 'stress-8-controller-reverse',
    issue: 110,
    title: '未確認事項：速度コントローラーを大歯車の側から回したとき',
    rules: ['ST-STEP-CONTROLLER-REVERSE'],
    build: () => example2(false).place([3, 2, 3], 'create:creative_motor', { facing: 'north' }, motor(32)),
    steps: ['速度コントローラーの目標が 64、南のモーターが 32 になっているかを見る', 'コントローラーと応力計が、目標の 64 で回るかを見る', ...STRESS_STEPS],
    watch: [
      { pos: [3, 1, 1], label: '速度コントローラー' },
      { pos: [2, 1, 1], label: '応力計' },
      { pos: [3, 2, 2], label: '粉砕ホイール' },
    ],
    check: (r) => [...expectRpm(r, [3, 1, 1], 64)].filter(() => !overloaded(r, [3, 1, 1])),
  },
  {
    id: 'stress-9-gearbox-ring',
    issue: 110,
    title: '未確認事項：ギアボックスの輪',
    rules: ['ST-FACE-GEARBOX'],
    build: () =>
      rig()
        .size([5, 3, 5])
        .place([0, 1, 1], 'create:creative_motor', { facing: 'east' }, motor(16))
        .place([1, 1, 1], 'create:gearbox', { axis: 'y' })
        .place([3, 1, 1], 'create:gearbox', { axis: 'y' })
        .place([1, 1, 3], 'create:gearbox', { axis: 'y' })
        .place([3, 1, 3], 'create:gearbox', { axis: 'y' })
        .place([2, 1, 1], 'create:shaft', { axis: 'x', ...W })
        .place([2, 1, 3], 'create:shaft', { axis: 'x', ...W })
        .place([1, 1, 2], 'create:shaft', { axis: 'z', ...W })
        .place([3, 1, 2], 'create:shaft', { axis: 'z', ...W }),
    steps: ['置いた直後に、どれかのブロックが壊れるかを見る', '4本のシャフトが回る向きを見る'],
    watch: [
      { pos: [2, 1, 1], label: '北のシャフト' },
      { pos: [2, 1, 3], label: '南のシャフト' },
      { pos: [1, 1, 2], label: '西のシャフト' },
      { pos: [3, 1, 2], label: '東のシャフト' },
    ],
    check: (r) => (r.issues.some((i) => i.message.includes('ぶつかって')) ? ['輪で衝突が出る'] : []),
  },
  {
    id: 'stress-10-overload',
    issue: 376,
    title: '過負荷：水車1台で、プレスを3台回すと止まる',
    rules: ['ST-STEP-OVERLOAD', 'ST-STEP-STRESS', 'ST-CAPACITY', 'ST-IMPACT'],
    // 例1 は応力と供給が同じ 256 SU で、回る。プレスを1台足すと 384 SU になる
    build: () =>
      example1()
        .size([5, 4, 8])
        .place([3, 2, 5], 'create:mechanical_press', { facing: 'south' })
        .place([3, 2, 6], 'create:stressometer', { facing: 'east', axis_along_first: 'false' }),
    steps: ['水の流れが stress-1-water-wheel と同じかを見る', '水車とプレスが止まっているかを見る', ...STRESS_STEPS],
    watch: [
      { pos: [2, 1, 1], label: '水車' },
      { pos: [3, 2, 6], label: '応力計' },
    ],
    check: (r) => (overloaded(r, [3, 2, 6]) ? [] : ['過負荷にならない']),
  },
  {
    id: 'stress-11-large-gears',
    issue: 376,
    title: '大歯車どうしを直角にかみ合わせる',
    rules: ['ST-LINK-LARGE-LARGE'],
    build: () =>
      rig()
        .size([5, 4, 3])
        .place([2, 0, 1], 'create:creative_motor', { facing: 'up' }, motor(16))
        .place([2, 1, 1], 'create:large_cogwheel', { axis: 'y', ...W })
        .place([3, 2, 1], 'create:large_cogwheel', { axis: 'x', ...W })
        .place([1, 2, 1], 'create:large_cogwheel', { axis: 'x', ...W }),
    steps: ['縦の大歯車が2つとも 16 RPM で、互いに逆に回るかを見る'],
    watch: [
      { pos: [3, 2, 1], label: '東の大歯車' },
      { pos: [1, 2, 1], label: '西の大歯車' },
    ],
    check: (r) => [...expectRpm(r, [3, 2, 1], 16), ...expectRpm(r, [1, 2, 1], -16)],
  },
  {
    id: 'stress-12-too-fast',
    issue: 376,
    title: '回転数の上限（256 RPM）を超えると壊れる',
    rules: ['ST-STEP-MAX-SPEED'],
    build: () =>
      rig()
        .size([4, 3, 4])
        .place([1, 0, 1], 'create:creative_motor', { facing: 'up' }, motor(256))
        .place([1, 1, 1], 'create:large_cogwheel', { axis: 'y', ...W })
        .place([2, 1, 2], 'create:cogwheel', { axis: 'y', ...W }),
    steps: ['置いた直後に、小歯車か大歯車が壊れるかを見る'],
    watch: [{ pos: [2, 1, 2], label: '小歯車' }],
    check: (r) => expectIssue(r, '回転が速すぎます'),
  },
  {
    id: 'stress-13-faster-motor',
    issue: 376,
    title: '同じ向きの動力源が2つあると、速いほうに合わせて回る',
    rules: ['ST-STEP-SPEED', 'ST-CAPACITY-GENERATED'],
    // 西を向いたモーターは、回転数の符号が逆になる
    build: () =>
      rig()
        .size([5, 2, 1])
        .place([0, 0, 0], 'create:creative_motor', { facing: 'east' }, motor(16))
        .place([1, 0, 0], 'create:shaft', { axis: 'x', ...W })
        .place([2, 0, 0], 'create:mechanical_press', { facing: 'east' })
        .place([3, 0, 0], 'create:shaft', { axis: 'x', ...W })
        .place([4, 0, 0], 'create:creative_motor', { facing: 'west' }, motor(-64)),
    steps: ['全体が 64 RPM で回るかを見る', ...STRESS_STEPS],
    watch: [{ pos: [2, 0, 0], label: 'プレス' }],
    check: (r) => expectRpm(r, [2, 0, 0], 64),
  },
]

/** 回転数ごとに作る試験台の回転数 */
export const RIG_SPEEDS = [16, 64, 256] as const

/** ベルト10ブロック。北を向いたモーター（ベルトの南）が西の端のシャフトを回し、物は西から東へ進む */
function beltRig(rpm: number): BlueprintFixture {
  const fx = rig()
    .size([12, 3, 5])
    .place([1, 1, 3], 'create:creative_motor', { facing: 'north' }, motor(rpm))
    .place([1, 1, 2], 'create:shaft', { axis: 'z', ...W })
    .place([10, 1, 2], 'create:shaft', { axis: 'z', ...W })
  const plan = planBeltConnection(fx.toBlueprint(), [1, 1, 2], [10, 1, 2])
  if (plan === null || typeof plan === 'string') throw new Error(`ベルトを掛けられません：${plan}`)
  for (const s of plan.segments) fx.place(s.pos, s.after.state!, s.after.blockEntity ?? undefined)
  return fx
}

/** 石臼。下から上を向いたモーターで回す */
function millstoneRig(rpm: number): BlueprintFixture {
  return rig()
    .size([3, 3, 3])
    .place([1, 0, 1], 'create:creative_motor', { facing: 'up' }, motor(rpm))
    .place([1, 1, 1], 'create:millstone', {})
}

/** プレスと、2段下のデポ。東を向いたモーターで回す */
function pressRig(rpm: number): BlueprintFixture {
  return rig()
    .size([3, 4, 3])
    .place([0, 2, 1], 'create:creative_motor', { facing: 'east' }, motor(rpm))
    .place([1, 2, 1], 'create:mechanical_press', { facing: 'east' })
    .place([1, 0, 1], 'create:depot', W)
}

const THROUGHPUT_RIGS: readonly TestRig[] = RIG_SPEEDS.flatMap((rpm): TestRig[] => [
  {
    id: `throughput-belt-${rpm}rpm`,
    issue: 125,
    title: `ベルト 10 ブロック（${rpm} RPM）`,
    rules: ['TP-BELT-RATE'],
    build: () => beltRig(rpm),
    ports: [itemInput([1, 1, 2], 'minecraft:cobblestone', 1)],
    steps: [
      'ベルトの西の端（モーターのある端）に丸石を1個落とし、東の端に着くまでの秒数を計る（3回計って平均）。期待値は 10 ÷ 表の輸送量（ブロック/秒）',
    ],
    watch: [{ pos: [5, 1, 2], label: 'ベルト' }],
    check: (r) => {
      const toEast = (r.itemMoves ?? []).some((m) => m.to[0] > m.from[0])
      return toEast ? [] : ['ベルトが西から東へ流れない']
    },
  },
  {
    id: `throughput-millstone-${rpm}rpm`,
    issue: 125,
    title: `石臼で小麦を挽く（${rpm} RPM）`,
    rules: ['TP-MILLSTONE-TIME'],
    build: () => millstoneRig(rpm),
    ports: [itemInput([1, 1, 1], 'minecraft:wheat', 1)],
    steps: ['小麦 64 個を持って石臼を右クリックして入れ、全部が挽き終わる（ゴーグルで中身が空になる）までの秒数を計る。期待値は表の1個の時間 × 64'],
    watch: [{ pos: [1, 1, 1], label: '石臼' }],
    check: (r) => expectRpm(r, [1, 1, 1], rpm),
  },
  {
    id: `throughput-press-${rpm}rpm`,
    issue: 125,
    title: `プレスで鉄板を作る（${rpm} RPM）`,
    rules: ['TP-PRESS-TIME'],
    build: () => pressRig(rpm),
    ports: [itemInput([1, 0, 1], 'minecraft:iron_ingot', 1)],
    steps: ['鉄インゴット 64 個を持ってデポを右クリックして置き、全部が鉄板になるまでの秒数を計る。期待値は表の1個の時間 × 64'],
    watch: [{ pos: [1, 2, 1], label: 'プレス' }],
    check: (r) => expectRpm(r, [1, 2, 1], rpm),
  },
])

/**
 * 粉砕ホイールの組（#283）。軸 Z のホイール2つ（西 x=1、東 x=3）を、南を向いたモーター2台で回す。
 * 2台とも同じ値なので、ホイールは同じ向きに回り、処理しない
 */
function crushingDirectionRig(): BlueprintFixture {
  return rig()
    .size([5, 3, 3])
    .place([1, 1, 0], 'create:creative_motor', { facing: 'south' }, motor(16))
    .place([3, 1, 0], 'create:creative_motor', { facing: 'south' }, motor(16))
    .place([1, 1, 1], 'create:crushing_wheel', { axis: 'z' })
    .place([2, 1, 1], 'create:crushing_wheel_controller', { facing: 'down', valid: 'false' })
    .place([3, 1, 1], 'create:crushing_wheel', { axis: 'z' })
    .place([2, 0, 1], 'create:depot', W)
}

/**
 * ベイスンと2段上のミキサー（#283）。ミキサーは東の小歯車とかみ合い、上を向いたモーターが小歯車を回す。
 * 真下の (1,0,1) は空けておき、ゲームでブレイズバーナーを置く
 */
function basinHeatRig(): BlueprintFixture {
  return rig()
    .size([4, 5, 3])
    .place([2, 2, 1], 'create:creative_motor', { facing: 'up' }, motor(64))
    .place([2, 3, 1], 'create:cogwheel', { axis: 'y', ...W })
    .place([1, 3, 1], 'create:mechanical_mixer', {})
    .place([1, 1, 1], 'create:basin', { facing: 'down' })
}

/** 東へ吹く扇風機と、2マス先のデポ（#283）。間の (2,1,1) は空けておき、ゲームでブレイズバーナーを置く */
function fanBurnerRig(): BlueprintFixture {
  return rig()
    .size([5, 3, 3])
    .place([0, 1, 1], 'create:creative_motor', { facing: 'east' }, motor(64))
    .place([1, 1, 1], 'create:encased_fan', { facing: 'east' })
    .place([3, 1, 1], 'create:depot', W)
}

const START_RIGS: readonly TestRig[] = [
  {
    id: 'start-1-crushing-direction',
    issue: 283,
    title: '粉砕ホイールは内向きに回るときだけ砕く',
    rules: ['TP-CRUSHING-PAIR', 'TP-CRUSHING-FACING'],
    build: crushingDirectionRig,
    ports: [itemInput([2, 1, 1], 'minecraft:gravel', 1)],
    steps: [
      '2台のモーターは同じ 16 RPM。2つのホイールの間に上から砂利を1個落とす。砕かれずに残るか、上へはじかれるかを見る（アプリは「同じ向きに回っていて処理しない」）',
      '西のモーター（1,1,0）を −16 にする。砂利を落とし、砕かれて下のデポに出るかを見る（アプリは中心の向きを下とする）',
      '西のモーターを +16、東のモーター（3,1,0）を −16 にする。砂利を落とし、上へはじき返されるかを見る（アプリは中心の向きを上とし、処理しない）',
    ],
    watch: [{ pos: [2, 1, 1], label: '粉砕ホイールの中心' }],
    check: (r) => [...expectRpm(r, [1, 1, 1], 16), ...expectRpm(r, [3, 1, 1], 16)],
  },
  {
    id: 'start-2-basin-heat',
    issue: 283,
    title: 'ベイスンの熱する・液体の要るレシピは、条件を満たすときだけ混ぜる',
    rules: ['TP-BASIN-HEAT', 'TP-BURNER-HEAT', 'TP-BASIN-FLUID', 'TP-BASIN-FILTER'],
    build: basinHeatRig,
    steps: [
      'ベイスンの真下（1,0,1）にブレイズバーナー（ブレイズ入り）を置く。燃料は入れない',
      'TechReborn の Flint Dust と Steel Dust、ガラスを1個ずつベイスンに入れる（Create Astral の Fusion Glass は熱するレシピ。真鍮のミキサーのレシピは Create Astral にない）。混ぜないかを見る',
      'バーナーに石炭を1個入れる。燃えて、Fusion Glass ができるかを見る',
      'バーナーの燃料が切れて火が小さくなったあと（ゴーグルで熱を見る）、もう一度入れて、混ぜないかを見る',
      'JEI で、ミキサーの水の要るレシピを1つ選び、材料の物だけを入れる。混ぜないかを見る。水バケツで水を入れると混ぜるかを見る',
      'ベイスンのフィルターに、できる物と違う物を入れる。条件を満たしても混ぜないかを見る',
    ],
    watch: [{ pos: [1, 3, 1], label: 'ミキサー' }],
    check: (r) => expectRpm(r, [1, 3, 1], -64),
  },
  {
    id: 'start-3-fan-burner',
    issue: 283,
    title: '燃料のないブレイズバーナーを通る風は燻すだけ',
    rules: ['TP-BURNER-HEAT', 'TP-FAN-CATALYST'],
    build: fanBurnerRig,
    steps: [
      '扇風機の前（2,1,1）にブレイズバーナー（ブレイズ入り）を置く。燃料は入れない',
      'デポに生の牛肉と鉄の原石を置く。牛肉は焼けて（燻す）、原石は変わらないかを見る',
      'バーナーに石炭を入れる。鉄の原石が鉄インゴットになる（焼く）かを見る',
    ],
    watch: [{ pos: [1, 1, 1], label: '扇風機' }],
    check: (r) => expectRpm(r, [1, 1, 1], 64),
  },
]

export const TEST_RIGS: readonly TestRig[] = [...STRESS_RIGS, ...THROUGHPUT_RIGS, ...START_RIGS, ...CONDITION_RIGS]
