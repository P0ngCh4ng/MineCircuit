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
import { expectAssumption, expectIssue, expectRpm, motor, overloaded, rig, type TestRig, W } from '../rigHelpers'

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
  return nbt.compound({
    id: nbt.string('createaddition:modular_accumulator'),
    EnergyContent: nbt.compound({ energy: nbt.int(stored) }),
    EnergyCapacity: nbt.int(2_000_000),
    Size: nbt.int(1),
    Height: nbt.int(1),
  })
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

// 3・4 の位置。クリエイティブモーター → 発電機1 →（電線）→ モーター1 → 小さい歯車 → 大きい歯車 → 発電機2 →（電線）→ モーター2 → シャフト
// モーター1 から発電機2 へは、歯車で回転数を半分にする。同じ回転数だと、モーター1の容量と発電機2の応力がちょうど同じになり、
// 軸に応力のある設定（Create Astral は shaft = 0.02 SU/RPM）では、軸の分だけ応力が足りなくなる。
// Create Astral の発電機は 30 RPM より遅いと電気を作らない（CA-ALT-MIN-SPEED）ので、どちらの発電機も 32 RPM 以上にする。
// 発電機2 をモーター1 の隣に置くと、電気を直に渡して（CA-ADJ-OUTPUT）2つのネットワークが1つになるので、それもしない
const ALT1: Vec3 = [1, 1, 1]
const MOTOR1: Vec3 = [4, 1, 1]
const COG1: Vec3 = [5, 1, 1]
const LARGE_COG1: Vec3 = [5, 2, 2]
const ALT2: Vec3 = [6, 2, 2]
const MOTOR2: Vec3 = [9, 1, 1]
const SHAFT2: Vec3 = [10, 1, 1]
const ACCUMULATOR: Vec3 = [1, 1, 3]
/** 4 の蓄電池の蓄え（FE）。内蔵の初期値では、足りない分 75 FE/t で、およそ 1.1 分もつ */
const ACCUMULATOR_STORED = 100_000

/** 3：電気を足りなくできる2段の組。withAccumulator なら、発電機1の接続に pull の接続を付けた蓄電池をつなぐ（4） */
function chainRig(creativeRpm: number, withAccumulator = false): BlueprintFixture {
  const fx = rig()
    .size([12, 4, withAccumulator ? 5 : 4])
    .place([0, 1, 1], 'create:creative_motor', { facing: 'east' }, motor(creativeRpm))
    .place(ALT1, 'createaddition:alternator', { facing: 'west' })
    .place([1, 2, 1], 'createaddition:connector', { facing: 'down', mode: 'pull' }, withAccumulator ? wires([3, 0, 0], [0, 0, 2]) : wires([3, 0, 0]))
    .place([4, 2, 1], 'createaddition:connector', { facing: 'down', mode: 'push' }, wires([-3, 0, 0]))
    .place(MOTOR1, 'createaddition:electric_motor', { facing: 'east', ...MOTOR }, electricMotor(64))
    .place(COG1, 'create:cogwheel', { axis: 'x', ...W })
    .place(LARGE_COG1, 'create:large_cogwheel', { axis: 'x', ...W })
    .place(ALT2, 'createaddition:alternator', { facing: 'west' })
    .place([6, 3, 2], 'createaddition:connector', { facing: 'down', mode: 'pull' }, wires([3, -1, -1]))
    .place([9, 2, 1], 'createaddition:connector', { facing: 'down', mode: 'push' }, wires([-3, 1, 1]))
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
// 下の4つは、Modpack なし（内蔵の初期値）で計算したときの文。check だけで使う。画面で見る文（appChecks）には数を書かない
const SHORT_1 = '電力 1：電気が足りません（作る 45 FE/t、使う 120 FE/t）。ゲームではモーターが、回ったり止まったりを繰り返します。'
const SHORT_2 = '電力 2：電気が足りません（作る 0 FE/t、使う 8 FE/t）。ゲームではモーターが止まります。'
const STORED_1 = '電力 1：作る量より 75 FE/t 多く使います。蓄電池の今の蓄え（100,000 FE）でおよそ 1.1 分もち、そのあと電気が足りなくなります。'
const TESLA = '電力 1：使う量の分からないブロックが上限（5,000 FE/t）まで使うと、電気が足りません（作る 90 FE/t、使う最大 5,000 FE/t）。'

/** アプリの文の数の注意。Modpack を読むと C&A の設定で電気の量が変わる */
const NUMBERS = '括弧の中の数は Modpack の設定で変わる（Create Astral は内蔵の初期値と違う）。下の期待値の表と「アプリが出す問題」の数と同じかを見る'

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
    title: '電気が足りないと、1台目のモーターは回ったり止まったりを繰り返す。計算は2台とも止める（32 RPM）',
    rules: ['CA-ALT-OUTPUT', 'CA-MOTOR-USE', 'CA-NET-SHORTAGE', 'CA-MOTOR-SETTLE'],
    build: () => chainRig(32),
    calc: runCreateAdditionRig,
    steps: [
      '設計図を置く。クリエイティブモーター（0,1,1）は 32 RPM、電気モーター1（4,1,1）は 64 RPM、電気モーター2（9,1,1）は 4 RPM。モーター1は小さい歯車（5,1,1）と大きい歯車（5,2,2）で、発電機2（6,2,2）を半分の回転数で回す',
      '電線が2本（発電機1とモーター1の上、発電機2の上とモーター2の上）張られているかを見る。張られていなければ、銅の電線でつなぐ',
      GOGGLES,
      'モーター1が、回ったり止まったりを繰り返すかを1分ほど見る。モーター2は、蓄えがあるので回り続けることがある',
    ],
    appChecks: [
      '問題に「電力 1：電気が足りません（作る … FE/t、使う … FE/t）。ゲームではモーターが、回ったり止まったりを繰り返します。」が出る。作る量は発電機1のプローブの「作る量」、使う量は電気モーター1の「使う量」と同じ',
      '問題に「電力 2：電気が足りません（作る 0 FE/t、使う … FE/t）。ゲームではモーターが止まります。」も出る（モーター1が止まり、発電機2が回らないため）',
      NUMBERS,
      '電気モーター1と2のプローブの「状態」が「回り続けない（電気が足りない）」、発電機2（6,2,2）とシャフト（10,1,1）が 0 RPM',
      '計算の見方を「保存された状態」にすると、電気が足りない問題は「電力 1：電気が足りません」の1つだけになり、モーター1と2は「回っている」になる（足りないモーターを止めるのは、動かしたときだけ）',
    ],
    watch: CHAIN_WATCH,
    check: (r) => [
      ...expectIssue(r, SHORT_1),
      ...expectIssue(r, SHORT_2),
      ...expectProbe(r, ALT1, '作る量', '45 FE/t'),
      ...expectProbe(r, MOTOR1, '状態', '回り続けない（電気が足りない）'),
      ...expectProbe(r, MOTOR2, '状態', '回り続けない（電気が足りない）'),
      ...expectRpm(r, ALT2, 0),
      ...expectRpm(r, SHAFT2, 0),
    ],
  },
  {
    id: 'ca-3b-network-enough',
    issue: 286,
    title: '電気が足りれば、2台とも回る（128 RPM）',
    rules: ['CA-ALT-OUTPUT', 'CA-MOTOR-USE', 'CA-NET-SURPLUS', 'CA-KIN-MOTOR', 'CA-KIN-ALTERNATOR'],
    build: () => chainRig(128),
    calc: runCreateAdditionRig,
    steps: [
      '設計図を置く。ca-3-network-short と同じ組で、クリエイティブモーター（0,1,1）だけ 128 RPM',
      '電線が2本張られているかを見る。張られていなければ、銅の電線でつなぐ',
      GOGGLES,
      'モーター1が 64 RPM、モーター2が 4 RPM で回り続けるかを見る',
    ],
    appChecks: [
      '問題が出ない（電気も応力も足りる。発電機2は半分の回転数なので、モーター1の容量の半分ほどしか使わない）',
      'まとめに「電力 1：発電 … FE/t / 使用 … FE/t（余り … FE/t）」と「電力 2：発電 … FE/t / 使用 … FE/t（余り … FE/t）」が出る。発電は発電機のプローブの「作る量」、使用は電気モーターの「使う量」と同じ',
      NUMBERS,
      '電気モーター1と2のプローブの「状態」が「回っている」',
      '電気モーター1（4,1,1）が 64 RPM、発電機2（6,2,2）が 32 RPM（向きは逆）、シャフト（10,1,1）が 4 RPM',
    ],
    watch: CHAIN_WATCH,
    check: (r) => [
      ...(r.issues.some((i) => i.message.includes('電気が足りません')) ? ['電気が足りない問題が出る'] : []),
      ...(overloaded(r, MOTOR1) ? ['モーター1の応力が足りない'] : []),
      ...expectProbe(r, ALT1, '作る量', '180 FE/t'),
      ...expectProbe(r, ALT2, '作る量', '45 FE/t'),
      ...expectProbe(r, MOTOR1, '状態', '回っている'),
      ...expectProbe(r, MOTOR2, '状態', '回っている'),
      ...expectRpm(r, ALT2, -32),
      ...expectRpm(r, SHAFT2, 4),
    ],
  },
  {
    id: 'ca-4-network-short-accumulator',
    issue: 286,
    title: '足りなくても、蓄えのある蓄電池があれば、蓄えが減ってからモーターが止まる',
    rules: ['CA-STORED', 'CA-NET-SHORTAGE', 'CA-CONNECTOR-MODE', 'CA-MOTOR-SETTLE'],
    build: () => chainRig(32, true),
    calc: runCreateAdditionRig,
    steps: [
      '設計図を置く。ca-3-network-short（32 RPM）の組に、蓄電池（1,1,3）を足したもの。蓄電池の上の接続は取り込む向き（pull）で、発電機1の上の接続と電線でつながっている',
      '電線が3本張られているかを見る。張られていなければ、銅の電線でつなぐ',
      `ゴーグルで蓄電池の蓄えを見る。${ACCUMULATOR_STORED.toLocaleString('ja-JP')} FE でなければ、その値を書き留める（設計図から蓄えが入らないことがある）`,
      'モーター1と2が回り始めた時刻を書き留める。蓄電池の蓄えが減り、モーター1が止まるまでの時間を測る（アプリの見込みは、下の「アプリが出す問題」の「およそ … 分もち」）',
      'モーター1が止まったあと、モーター2も止まるかを見る',
    ],
    appChecks: [
      `問題に「電力 1：作る量より … FE/t 多く使います。蓄電池の今の蓄え（${ACCUMULATOR_STORED.toLocaleString('ja-JP')} FE）でおよそ … 分もち、そのあと電気が足りなくなります。」が出る（警告）`,
      NUMBERS,
      '電気モーター1と2のプローブの「状態」が「回っている」（蓄えがあるので、まだ止めない）',
      '蓄電池のプローブの「蓄えた量」が「100,000 FE」',
    ],
    watch: [...CHAIN_WATCH, { pos: ACCUMULATOR, label: '蓄電池' }],
    check: (r) => [
      ...expectIssue(r, STORED_1),
      ...expectProbe(r, MOTOR1, '状態', '回っている'),
      ...expectProbe(r, MOTOR2, '状態', '回っている'),
      ...expectProbe(r, ACCUMULATOR, '蓄えた量', '100,000 FE'),
      ...expectRpm(r, ALT2, -32),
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
      '問題に「電力 1：使う量の分からないブロックが上限（… FE/t）まで使うと、電気が足りません（作る … FE/t、使う最大 … FE/t）。」が出る（警告）。上限はテスラコイルのプローブの「使う量」、作る量は発電機の「作る量」と同じ',
      'まとめに「電力 1：発電 … FE/t / 使用 0 FE/t（ほかに最大 … FE/t）」が出る',
      'テスラコイルのプローブの「使う量」が「最大 … FE/t（分からないので、受け取れる上限）」',
      '仮定に「createaddition:tesla_coil の使う量は分からないので、受け取れる上限（… FE/t）まで使うとみなした」が出る',
      NUMBERS,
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
