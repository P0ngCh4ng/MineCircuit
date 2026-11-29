// 試験台：Crafts & Additions の電気（#286）。MineCircuit で開いて、問題・仮定・期待値を見る。
// C&A は Create Astral の版（Fabric 1.18.2、20230704a）。接続のプロパティは facing・mode だけ、電線の長さの上限は 12。
// 発電機の軸の口は facing の面だけなので、回してもらう側に facing を向ける（docs/createaddition-power.md「バージョンの違い」）。
import { createBuiltinRegistry } from '../../../../src/calc/builtinPlugins'
import type { CalcContext, CalcResult } from '../../../../src/calc/calcPlugin'
import { runPlugins } from '../../../../src/calc/pluginRegistry'
import type { Blueprint } from '../../../../src/domain/blueprint'
import { nbt, type RawNbt } from '../../../../src/domain/nbt'
import type { Vec3 } from '../../../../src/domain/vec3'
import type { BlueprintFixture } from '../../blueprintFixture'
import { expectAssumption, expectIssue, expectRpm, motor, rig, type TestRig, W } from '../rigHelpers'

/**
 * Create の応力 → C&A の電力の順に走らせ（アプリと同じ。calc/builtinPlugins.ts）、結果を1つにまとめる。
 * 見方はアプリの初めの見方（動かしたとき）にする。足りないモーターを止めるのは、動かしたときだけなので（CA-MOTOR-SETTLE）。
 * プローブは C&A のものを先に置く（期待値の表は、同じ位置の最初のプローブを出す）
 */
async function runCreateAdditionRig(bp: Blueprint, ctx: CalcContext): Promise<CalcResult> {
  const outcomes = await runPlugins(createBuiltinRegistry(), bp, ctx.pack, ctx.ports, 'running')
  const results: CalcResult[] = []
  for (const o of outcomes) {
    if (o.status === 'error') throw new Error(`${o.label} の計算に失敗した：${o.message}`)
    results.push(o.result)
  }
  const [create, ...rest] = results
  const ordered = [...rest, create]
  return {
    summary: ordered.flatMap((r) => r.summary),
    issues: ordered.flatMap((r) => r.issues),
    assumptions: ordered.flatMap((r) => r.assumptions),
    probes: ordered.flatMap((r) => r.probes ?? []),
    rotations: create.rotations,
  }
}

function electricMotor(rpm: number): RawNbt {
  return nbt.compound({ id: nbt.string('createaddition:electric_motor'), ScrollValue: nbt.int(rpm) })
}

/** 接続の生データ。電線1本につき、相手の位置（この接続からの相対）。種類は銅（0） */
function wires(...offsets: Vec3[]): RawNbt {
  return nbt.compound({
    id: nbt.string('createaddition:connector'),
    nodes: nbt.list(
      'compound',
      offsets.map((o, i) => nbt.compound({ id: nbt.int(i), other: nbt.int(0), type: nbt.int(0), x: nbt.int(o[0]), y: nbt.int(o[1]), z: nbt.int(o[2]) })),
    ),
  })
}

function accumulator(stored: number): RawNbt {
  return nbt.compound({ id: nbt.string('createaddition:modular_accumulator'), EnergyContent: nbt.int(stored) })
}

const MOTOR = { powered: 'false' }

/** 電力の値を読むプローブの値。なければ null */
function probeValue(r: CalcResult, pos: Vec3, label: string): string | null {
  const v = r.probes?.find((p) => p.pos.join() === pos.join() && p.values.some((x) => x.label === label))?.values.find((x) => x.label === label)
  return v ? String(v.value.value) : null
}

function expectProbe(r: CalcResult, pos: Vec3, label: string, want: string): string[] {
  const got = probeValue(r, pos, label)
  return got === want ? [] : [`${pos.join(',')} の「${label}」が「${want}」でなく「${got}」`]
}

/** 1：電気モーターだけ。東にシャフト */
function noInputRig(): BlueprintFixture {
  return rig()
    .size([3, 2, 3])
    .place([0, 1, 1], 'createaddition:electric_motor', { facing: 'east', ...MOTOR }, electricMotor(32))
    .place([1, 1, 1], 'create:shaft', { axis: 'x', ...W })
}

/** 2：モーターに push の接続。電線の先の接続は石に付いていて、何ともやりとりしない */
function noSourceRig(): BlueprintFixture {
  return rig()
    .size([5, 3, 3])
    .place([0, 1, 1], 'createaddition:electric_motor', { facing: 'east', ...MOTOR }, electricMotor(32))
    .place([1, 1, 1], 'create:shaft', { axis: 'x', ...W })
    .place([0, 2, 1], 'createaddition:connector', { facing: 'down', mode: 'push' }, wires([3, 0, 0]))
    .place([3, 1, 1], 'minecraft:stone', {})
    .place([3, 2, 1], 'createaddition:connector', { facing: 'down', mode: 'none' }, wires([-3, 0, 0]))
}

// 3・4 の位置。クリエイティブモーター → 発電機1 →（電線）→ モーター1 → シャフト → 発電機2 →（電線）→ モーター2 → シャフト
const ALT1: Vec3 = [1, 1, 1]
const MOTOR1: Vec3 = [4, 1, 1]
const SHAFT1: Vec3 = [5, 1, 1]
const ALT2: Vec3 = [6, 1, 1]
const MOTOR2: Vec3 = [9, 1, 1]
const SHAFT2: Vec3 = [10, 1, 1]
const ACCUMULATOR: Vec3 = [1, 1, 3]
/** 4 の蓄電池の蓄え（FE）。足りない分 38 FE/t で、およそ 2.2 分もつ */
const ACCUMULATOR_STORED = 100_000

/** 3：電気を足りなくできる2段の組。withAccumulator なら、発電機1の接続に pull の接続を付けた蓄電池をつなぐ（4） */
function chainRig(creativeRpm: number, withAccumulator = false): BlueprintFixture {
  const fx = rig()
    .size([12, 3, withAccumulator ? 5 : 3])
    .place([0, 1, 1], 'create:creative_motor', { facing: 'east' }, motor(creativeRpm))
    .place(ALT1, 'createaddition:alternator', { facing: 'west' })
    .place([1, 2, 1], 'createaddition:connector', { facing: 'down', mode: 'pull' }, withAccumulator ? wires([3, 0, 0], [0, 0, 2]) : wires([3, 0, 0]))
    .place([4, 2, 1], 'createaddition:connector', { facing: 'down', mode: 'push' }, wires([-3, 0, 0]))
    .place(MOTOR1, 'createaddition:electric_motor', { facing: 'east', ...MOTOR }, electricMotor(32))
    .place(SHAFT1, 'create:shaft', { axis: 'x', ...W })
    .place(ALT2, 'createaddition:alternator', { facing: 'west' })
    .place([6, 2, 1], 'createaddition:connector', { facing: 'down', mode: 'pull' }, wires([3, 0, 0]))
    .place([9, 2, 1], 'createaddition:connector', { facing: 'down', mode: 'push' }, wires([-3, 0, 0]))
    .place(MOTOR2, 'createaddition:electric_motor', { facing: 'east', ...MOTOR }, electricMotor(4))
    .place(SHAFT2, 'create:shaft', { axis: 'x', ...W })
  if (!withAccumulator) return fx
  // 発電機1の接続の電線の id は、モーター1 へが 0、蓄電池へが 1。蓄電池の接続から見た相手の口は 1
  return fx
    .place(ACCUMULATOR, 'createaddition:modular_accumulator', { top: 'true', bottom: 'true' }, accumulator(ACCUMULATOR_STORED))
    .place([1, 2, 3], 'createaddition:connector', { facing: 'down', mode: 'pull' }, nbt.compound({
      id: nbt.string('createaddition:connector'),
      nodes: nbt.list('compound', [nbt.compound({ id: nbt.int(0), other: nbt.int(1), type: nbt.int(0), x: nbt.int(0), y: nbt.int(0), z: nbt.int(-2) })]),
    }))
}

/** 5：クリエイティブモーター 64 RPM → 発電機。発電機の上にテスラコイル */
function teslaRig(): BlueprintFixture {
  return rig()
    .size([3, 3, 3])
    .place([0, 1, 1], 'create:creative_motor', { facing: 'east' }, motor(64))
    .place([1, 1, 1], 'createaddition:alternator', { facing: 'west' })
    .place([1, 2, 1], 'createaddition:tesla_coil', { facing: 'up', powered: 'false' })
}

const NO_INPUT = '電気モーターに電気が来ていないので、回りません。接続（電線から出す向き）か発電機をつないでください。'
const NO_SOURCE = '電気モーターが、発電機・蓄えのある蓄電池・電源のどれにもつながっていないので、回りません。'
const SHORT_1 = '電力 1：電気が足りません（作る 22 FE/t、使う 60 FE/t）。ゲームではモーターが止まります。'
const SHORT_2 = '電力 2：電気が足りません（作る 0 FE/t、使う 8 FE/t）。ゲームではモーターが止まります。'
const STORED_1 = '電力 1：作る量より 38 FE/t 多く使います。蓄電池の今の蓄え（100,000 FE）でおよそ 2.2 分もち、そのあとモーターが止まります。'
const TESLA = '電力 1：使う量の分からないブロックが上限（5,000 FE/t）まで使うと、電気が足りません（作る 90 FE/t、使う最大 5,000 FE/t）。'

const GOGGLES = 'エンジニアのゴーグルを付け、モーターとシャフトが回っているか（回転数）を見る'

const CHAIN_WATCH = [
  { pos: ALT1, label: '発電機1' },
  { pos: MOTOR1, label: '電気モーター1' },
  { pos: ALT2, label: '発電機2' },
  { pos: MOTOR2, label: '電気モーター2' },
]

export const CREATE_ADDITION_RIGS: readonly TestRig[] = [
  {
    id: 'ca-1-motor-no-input',
    issue: 286,
    title: '電気の入口のない電気モーターは回らない',
    rules: ['CA-MOTOR-FEED', 'CA-MOTOR-NO-POWER'],
    build: noInputRig,
    calc: runCreateAdditionRig,
    steps: ['設計図を置く。電気モーター（0,1,1）は 32 RPM で、東にシャフトがある', GOGGLES, 'しばらく待っても、モーターとシャフトが回らないかを見る'],
    appChecks: [
      `問題に「${NO_INPUT}」が出る`,
      '電気モーターのプローブの「状態」が「止まっている（電気が来ていない）」、「使う量」が「0 FE/t」',
      'シャフトの回転数が 0 RPM',
    ],
    watch: [{ pos: [0, 1, 1], label: '電気モーター' }],
    check: (r) => [
      ...expectIssue(r, NO_INPUT),
      ...expectProbe(r, [0, 1, 1], '状態', '止まっている（電気が来ていない）'),
      ...expectRpm(r, [1, 1, 1], 0),
    ],
  },
  {
    id: 'ca-2-motor-no-source',
    issue: 286,
    title: '電線の先に電気の出どころがないモーターは回らない',
    rules: ['CA-MOTOR-FEED', 'CA-MOTOR-NO-POWER', 'CA-CONNECTOR-SIDE', 'CA-WIRE-NODES'],
    build: noSourceRig,
    calc: runCreateAdditionRig,
    steps: [
      '設計図を置く。モーターの上の接続（0,2,1）は出す向き（push）、石の上の接続（3,2,1）とは銅の電線でつながっている',
      '電線が張られているかを見る。張られていなければ、銅の電線で2つの接続をつなぐ',
      GOGGLES,
      'しばらく待っても、モーターとシャフトが回らないかを見る',
    ],
    appChecks: [
      `問題に「${NO_SOURCE}」が出る`,
      '電気モーターのプローブの「状態」が「止まっている（電気の出どころがない）」',
      '2つの接続と電気モーターが同じ「電力 1」に入る',
      'シャフトの回転数が 0 RPM',
    ],
    watch: [
      { pos: [0, 1, 1], label: '電気モーター' },
      { pos: [0, 2, 1], label: 'モーターの接続' },
    ],
    check: (r) => [
      ...expectIssue(r, NO_SOURCE),
      ...expectProbe(r, [0, 1, 1], '状態', '止まっている（電気の出どころがない）'),
      ...expectProbe(r, [3, 2, 1], 'ネットワーク', '電力 1'),
      ...expectRpm(r, [1, 1, 1], 0),
    ],
  },
  {
    id: 'ca-3-network-short',
    issue: 286,
    title: '電気が足りないと、1台目のモーターが止まり、続いて2台目も止まる（16 RPM）',
    rules: ['CA-ALT-OUTPUT', 'CA-MOTOR-USE', 'CA-NET-SHORTAGE', 'CA-MOTOR-SETTLE'],
    build: () => chainRig(16),
    calc: runCreateAdditionRig,
    steps: [
      '設計図を置く。クリエイティブモーター（0,1,1）は 16 RPM、電気モーター1（4,1,1）は 32 RPM、電気モーター2（9,1,1）は 4 RPM',
      '電線が2本（発電機1とモーター1の上、発電機2とモーター2の上）張られているかを見る。張られていなければ、銅の電線でつなぐ',
      GOGGLES,
      'モーター1が回らないか、回ってもすぐ止まるかを見る。そのあと、モーター2も止まるかを見る',
    ],
    appChecks: [
      `問題に「${SHORT_1}」が出る`,
      '発電機1のプローブの「作る量」が「22 FE/t」、電気モーター1の「使う量」が「60 FE/t」',
      `問題に「${SHORT_2}」も出る（モーター1が止まり、発電機2が回らないため）`,
      '電気モーター1と2のプローブの「状態」が「止まる（電気が足りない）」、シャフト（5,1,1）と（10,1,1）が 0 RPM',
      `計算の見方を「保存された状態」にすると、電気が足りない問題は「${SHORT_1}」だけになり、モーター1と2は「回っている」になる（足りないモーターを止めるのは、動かしたときだけ）`,
    ],
    watch: CHAIN_WATCH,
    check: (r) => [
      ...expectIssue(r, SHORT_1),
      ...expectIssue(r, SHORT_2),
      ...expectProbe(r, ALT1, '作る量', '22 FE/t'),
      ...expectProbe(r, MOTOR1, '状態', '止まる（電気が足りない）'),
      ...expectProbe(r, MOTOR2, '状態', '止まる（電気が足りない）'),
      ...expectRpm(r, SHAFT1, 0),
      ...expectRpm(r, SHAFT2, 0),
    ],
  },
  {
    id: 'ca-3b-network-enough',
    issue: 286,
    title: '電気が足りれば、2台とも回る（64 RPM）',
    rules: ['CA-ALT-OUTPUT', 'CA-MOTOR-USE', 'CA-NET-SURPLUS', 'CA-KIN-MOTOR', 'CA-KIN-ALTERNATOR'],
    build: () => chainRig(64),
    calc: runCreateAdditionRig,
    steps: [
      '設計図を置く。ca-3-network-short と同じ組で、クリエイティブモーター（0,1,1）だけ 64 RPM',
      '電線が2本張られているかを見る。張られていなければ、銅の電線でつなぐ',
      GOGGLES,
      'モーター1が 32 RPM、モーター2が 4 RPM で回り続けるかを見る',
    ],
    appChecks: [
      '電気が足りない問題が出ない。応力の警告「応力の余裕が少なくなっています（使用 2,048 SU / 供給 2,048 SU、使用率 100%）。負荷を足すと止まります。」は出る（モーター1の容量と発電機2の応力がちょうど同じ）',
      'まとめに「電力 1：発電 90 FE/t / 使用 60 FE/t（余り 30 FE/t）」と「電力 2：発電 45 FE/t / 使用 8 FE/t（余り 37 FE/t）」が出る',
      '電気モーター1と2のプローブの「状態」が「回っている」',
      'シャフト（5,1,1）が 32 RPM、シャフト（10,1,1）が 4 RPM',
    ],
    watch: CHAIN_WATCH,
    check: (r) => [
      ...(r.issues.some((i) => i.message.includes('電気が足りません')) ? ['電気が足りない問題が出る'] : []),
      ...expectProbe(r, ALT1, '作る量', '90 FE/t'),
      ...expectProbe(r, ALT2, '作る量', '45 FE/t'),
      ...expectProbe(r, MOTOR1, '状態', '回っている'),
      ...expectProbe(r, MOTOR2, '状態', '回っている'),
      ...expectRpm(r, SHAFT1, 32),
      ...expectRpm(r, SHAFT2, 4),
    ],
  },
  {
    id: 'ca-4-network-short-accumulator',
    issue: 286,
    title: '足りなくても、蓄えのある蓄電池があれば、蓄えが減ってからモーターが止まる',
    rules: ['CA-STORED', 'CA-NET-SHORTAGE', 'CA-CONNECTOR-MODE', 'CA-MOTOR-SETTLE'],
    build: () => chainRig(16, true),
    calc: runCreateAdditionRig,
    steps: [
      '設計図を置く。ca-3-network-short（16 RPM）の組に、蓄電池（1,1,3）を足したもの。蓄電池の上の接続は取り込む向き（pull）で、発電機1の上の接続と電線でつながっている',
      '電線が3本張られているかを見る。張られていなければ、銅の電線でつなぐ',
      `ゴーグルで蓄電池の蓄えを見る。${ACCUMULATOR_STORED.toLocaleString('ja-JP')} FE でなければ、その値を書き留める（設計図から蓄えが入らないことがある）`,
      'モーター1と2が回り始めた時刻を書き留める。蓄電池の蓄えが減り、モーター1が止まるまでの時間を測る（アプリは およそ 2.2 分）',
      'モーター1が止まったあと、モーター2も止まるかを見る',
    ],
    appChecks: [
      `問題に「${STORED_1}」が出る（警告）`,
      '電気モーター1と2のプローブの「状態」が「回っている」（蓄えがあるので、まだ止めない）',
      '蓄電池のプローブの「蓄えた量」が「100,000 FE」',
    ],
    watch: [...CHAIN_WATCH, { pos: ACCUMULATOR, label: '蓄電池' }],
    check: (r) => [
      ...expectIssue(r, STORED_1),
      ...expectProbe(r, MOTOR1, '状態', '回っている'),
      ...expectProbe(r, MOTOR2, '状態', '回っている'),
      ...expectProbe(r, ACCUMULATOR, '蓄えた量', '100,000 FE'),
      ...expectRpm(r, SHAFT1, 32),
    ],
  },
  {
    id: 'ca-5-tesla-coil',
    issue: 286,
    title: 'テスラコイルの使う量は分からないので、受け取れる上限で数える',
    rules: ['CA-UNKNOWN-BLOCK', 'CA-UNKNOWN-USE', 'CA-ADJ-OUTPUT', 'CA-NET-SHORTAGE'],
    build: teslaRig,
    calc: runCreateAdditionRig,
    steps: [
      '設計図を置く。クリエイティブモーター（0,1,1）は 64 RPM で発電機を回し、発電機の上にテスラコイル（1,2,1）がある',
      'ゴーグルで発電機とテスラコイルの電気の量を見る',
      'JEI でテスラコイルの充電のレシピを見て、充電できる物をコイルの前に置き、充電の速さ（電気の減り方）を測る。何もないときに電気を使うかも見る',
    ],
    appChecks: [
      `問題に「${TESLA}」が出る（警告）`,
      'まとめに「電力 1：発電 90 FE/t / 使用 0 FE/t（ほかに最大 5,000 FE/t）」が出る',
      'テスラコイルのプローブの「使う量」が「最大 5,000 FE/t（分からないので、受け取れる上限）」',
      '仮定に「createaddition:tesla_coil の使う量は分からないので、受け取れる上限（5,000 FE/t）まで使うとみなした」が出る',
    ],
    watch: [
      { pos: [1, 1, 1], label: '発電機' },
      { pos: [1, 2, 1], label: 'テスラコイル' },
    ],
    check: (r) => [
      ...expectIssue(r, TESLA),
      ...expectProbe(r, [1, 2, 1], '使う量', '最大 5,000 FE/t（分からないので、受け取れる上限）'),
      ...expectAssumption(r, 'createaddition:tesla_coil の使う量は分からないので、受け取れる上限（5,000 FE/t）まで使うとみなした'),
    ],
  },
]
