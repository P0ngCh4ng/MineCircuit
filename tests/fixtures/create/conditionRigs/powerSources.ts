// 試験台：動力源が動く条件（#279）。MineCircuit で開いて、問題・仮定・期待値を見る。
// ボイラー・蒸気エンジン・風車は「動かしたとき」の見方でだけ調べるので、どの試験台も「動かしたとき」で計算する（アプリの初めの見方）。
import type { CalcContext } from '../../../../src/calc/calcPlugin'
import { runCreateStress } from '../../../../src/calc/create/createStressPlugin'
import type { Blueprint } from '../../../../src/domain/blueprint'
import { nbt } from '../../../../src/domain/nbt'
import { addVec3, type Vec3 } from '../../../../src/domain/vec3'
import { directionVector, oppositeDirection } from '../../../../src/domain/direction'
import { clockwiseAround } from '../../../../src/calc/create/waterWheel'
import type { BlueprintFixture } from '../../blueprintFixture'
import { expectAssumption, expectIssue, expectRpm, hasIssue, motor, rig, type TestRig, W } from '../rigHelpers'

/** アプリの初めの見方（動かしたとき）で計算する */
function running(bp: Blueprint, ctx: CalcContext) {
  return runCreateStress(bp, { ...ctx, mode: 'running' })
}

const OPEN_RUNNING = 'MineCircuit で開き、計算の見方が「動かしたとき」になっているかを見る'

// ---- 1. 大きな水車の 3×3 の空き（ST-WATER-WHEEL-LARGE-SPACE） ----

const LARGE_WHEEL: Vec3 = [2, 2, 1]
/** 3×3 の右上（北東の上）。ふさぐ試験台では、ここを石にする */
const LARGE_WHEEL_BLOCK: Vec3 = [3, 3, 1]

/**
 * 大きな水車（軸 z、中心 [2,2,1]）と、周りの羽の台8マス。
 * 水は西のガラスの隣の水源から、水車の上を東へ流れ、東の側を落ちる。ガラスは水が南北へ広がらないための壁
 */
function largeWheelRig(blocked: boolean): BlueprintFixture {
  const fx = rig().size([6, 6, 3]).place(LARGE_WHEEL, 'create:large_water_wheel', { axis: 'z', extension: 'false' })
  // 羽の台の向きは、ゲームが置くのと同じ（隣の4マスは中心へ、角の4マスは時計回りの隣へ。LargeWaterWheelBlock.tick）
  for (const side of ['up', 'down', 'east', 'west'] as const) {
    const corner = clockwiseAround(side, 'z')
    const s = directionVector(side)
    const c = directionVector(corner)
    fx.place(addVec3(LARGE_WHEEL, s), 'create:water_wheel_structure', { facing: oppositeDirection(side) })
    fx.place(addVec3(addVec3(LARGE_WHEEL, s), c), 'create:water_wheel_structure', { facing: oppositeDirection(corner) })
  }
  fx.place([0, 4, 1], 'minecraft:glass', {})
    .place([0, 3, 1], 'minecraft:glass', {})
    .place([1, 4, 1], 'minecraft:water', { level: '0' })
  for (let x = 1; x <= 4; x++) fx.place([x, 4, 0], 'minecraft:glass', {}).place([x, 4, 2], 'minecraft:glass', {})
  if (blocked) fx.place(LARGE_WHEEL_BLOCK, 'minecraft:stone', {})
  return fx
}

// ---- 2・3. ボイラーと蒸気エンジン（ST-RUN-BOILER-WATER・ST-RUN-STEAM-SHAFT） ----

/** 蒸気エンジンが回す軸（エンジン [2,1,1] の東へ2つ先） */
const ENGINE_SHAFT: Vec3 = [4, 1, 1]
const ENGINE: Vec3 = [2, 1, 1]

/**
 * 1×1×4 のタンク（[1,1..4,1]）のボイラー。真下は火をつけたブレイズバーナー（弱い熱）。
 * 一番下のタンクの東の壁に、東を向いた蒸気エンジン。エンジンの2つ先に軸。
 * pipe なら、一番上のタンクの北に、南北の管（水を入れる口）を付ける
 */
function boilerRig(o: { pipe: boolean; shaftAxis: 'x' | 'y' | 'z' }): BlueprintFixture {
  const fx = rig().size([6, 6, 3]).place([1, 0, 1], 'create:lit_blaze_burner', { flame_type: 'regular' })
  for (let i = 0; i < 4; i++) {
    const props = { bottom: String(i === 0), top: String(i === 3), shape: 'window', light_level: '0' }
    const be = i === 0 ? nbt.compound({ id: nbt.string('create:fluid_tank'), Size: nbt.int(1), Height: nbt.int(4) }) : undefined
    fx.place([1, 1 + i, 1], 'create:fluid_tank', props, be)
  }
  fx.place(ENGINE, 'create:steam_engine', { face: 'wall', facing: 'east', ...W })
  fx.place(ENGINE_SHAFT, 'create:shaft', { axis: o.shaftAxis, ...W })
  if (o.pipe) {
    fx.place([1, 4, 0], 'create:fluid_pipe', { north: 'true', south: 'true', east: 'false', west: 'false', up: 'false', down: 'false', ...W })
  }
  return fx
}

const BOILER_STEPS = [
  'タンクの真下のブレイズバーナーに、火打石と打ち金で火がついているかを見る（ついていなければ火をつける）',
]
const WATER_STEP = 'タンクの北の管の、北の端に水を送る（機械式ポンプで水源から送る）。ゴーグルでタンクを見て、ボイラーに水が入っているかを見る'

const NO_WATER = 'ボイラーに水を入れる管がありません。タンクに管かポンプをつなぎ、水を入れ続けてください'
const SHAFT_AXIS = '蒸気エンジンの軸の向きが違います。軸を、エンジンの向きと直角に置いてください'

// ---- 4. ガントリーの台車（ST-LINK-GANTRY-SUPPORT） ----

const CARRIAGE: Vec3 = [1, 2, 1]
const CARRIAGE_INPUT: Vec3 = [1, 2, 2]

/**
 * 縦のガントリーのシャフト（[0,1..3,1]、上向き）と、その東の面の台車（東向き）。
 * 台車は南の軸から、南のモーターで回す。withShaft でなければ、ガントリーのシャフトを置かない（後ろは空気）
 */
function gantryRig(withShaft: boolean): BlueprintFixture {
  const fx = rig()
    .size([3, 5, 4])
    .place(CARRIAGE, 'create:gantry_carriage', { facing: 'east', axis_along_first: 'false' })
    .place(CARRIAGE_INPUT, 'create:shaft', { axis: 'z', ...W })
    .place([1, 2, 3], 'create:creative_motor', { facing: 'north' }, motor(16))
  if (withShaft) {
    const parts = ['start', 'middle', 'end']
    parts.forEach((part, i) => fx.place([0, 1 + i, 1], 'create:gantry_shaft', { facing: 'up', part, powered: 'false' }))
  }
  return fx
}

const NO_GANTRY_SHAFT = 'ガントリーの台車の後ろにガントリーのシャフトがありません。台車は壊れて落ちます'

// ---- 5. 風車（ST-RUN-WINDMILL-ASSEMBLE・ST-RUN-WINDMILL-SAILS） ----

const BEARING: Vec3 = [2, 2, 2]

/**
 * 北を向いた風車の軸受（[2,2,2]）。正面 [2,2,1] に front のブロック。
 * sailsInFront でなければ、正面のブロックの周り（同じ面 z=1）に帆を8枚。
 * sailsInFront なら、正面のブロックのさらに北の面（z=0）に帆を 3×3 の9枚（正面のブロックには帆の表の面だけが付く）
 */
function windmillRig(front: 'minecraft:slime_block' | 'minecraft:obsidian', sailsInFront: boolean): BlueprintFixture {
  const fx = rig()
    .size([5, 5, 4])
    .place(BEARING, 'create:windmill_bearing', { facing: 'north' })
    .place([2, 2, 1], front, {})
  for (let x = 1; x <= 3; x++) {
    for (let y = 1; y <= 3; y++) {
      if (sailsInFront) fx.place([x, y, 0], 'create:white_sail', { facing: 'north' })
      else if (x !== 2 || y !== 2) fx.place([x, y, 1], 'create:white_sail', { facing: 'north' })
    }
  }
  return fx
}

const WINDMILL_BLOCKED = '風車の軸受の正面に、動かせないブロックがあります。風車を組み立てられません。'
const ASSEMBLE_STEP = '風車の軸受を素手で右クリックして、組み立てる'

export const POWER_SOURCE_RIGS: readonly TestRig[] = [
  {
    id: 'power-1-large-wheel-open',
    issue: 279,
    title: '大きな水車（比べる元）：周りの 3×3 が空いていれば回る',
    rules: ['ST-WATER-WHEEL-LARGE-SPACE', 'ST-SOURCE-WATER-WHEEL'],
    build: () => largeWheelRig(false),
    calc: running,
    steps: [
      '水は設計図に入っている。西のガラスの隣の水源から、水車の上を東へ流れ、水車の東の側を落ちているかを見る。水がなければ、(1,4,1) に水バケツで水源を置く',
      '水車が回るかを見る。ゴーグルで水車の回転数を読む',
    ],
    appChecks: [OPEN_RUNNING, '問題に「大きな水車の周りがふさがっています」が出ない', '水車の回転数が −4 RPM'],
    watch: [{ pos: LARGE_WHEEL, label: '大きな水車' }],
    check: (r) => {
      const problems = hasIssue(r, '大きな水車の周りがふさがっています') ? ['ふさがっていると出る'] : []
      return [...problems, ...expectRpm(r, LARGE_WHEEL, -4)]
    },
  },
  {
    id: 'power-1-large-wheel-blocked',
    issue: 279,
    title: '大きな水車：周りの 3×3 に石があると回らない（壊れる）',
    rules: ['ST-WATER-WHEEL-LARGE-SPACE'],
    build: () => largeWheelRig(true),
    calc: running,
    steps: [
      '設計図を置く。水車の右上（3,3,1）の羽の台の位置に石がある',
      '置いた直後に、水車が壊れる（アイテムになって落ちる）か、回らないかを見る',
      '壊れなければ、石を壊して羽の台を空けると回るかを見る（power-1-large-wheel-open と同じ形になる）',
    ],
    appChecks: [
      OPEN_RUNNING,
      '大きな水車に、問題「大きな水車の周りがふさがっています。軸に垂直な 3×3 のマスを空けてください（水車は壊れます）」が出る',
      '水車の回転数が 0 RPM',
    ],
    watch: [{ pos: LARGE_WHEEL, label: '大きな水車' }],
    check: (r) => [...expectIssue(r, '大きな水車の周りがふさがっています。軸に垂直な 3×3 のマスを空けてください（水車は壊れます）'), ...expectRpm(r, LARGE_WHEEL, 0)],
  },
  {
    id: 'power-2-boiler-working',
    issue: 279,
    title: 'ボイラー（比べる元）：水を入れる管があり、軸がエンジンと直角なら回る',
    rules: ['ST-RUN-BOILER-WATER', 'ST-RUN-STEAM-SHAFT', 'ST-RUN-BOILER-HEAT'],
    build: () => boilerRig({ pipe: true, shaftAxis: 'y' }),
    calc: running,
    steps: [...BOILER_STEPS, WATER_STEP, '蒸気エンジンの東の縦の軸（4,1,1）が回るかを見る。ゴーグルで軸の回転数と、ボイラーの段階を読む'],
    appChecks: [
      OPEN_RUNNING,
      '仮定に「ボイラーの管の先をたどれない（設計図の外・スマート管・ほかの Mod のブロック）ので、水が足りるだけ入るとみなした」が出る（管が設計図の北の端の外へ続くため）',
      '問題に「ボイラーに水を入れる管がありません」「蒸気エンジンの軸の向きが違います」が出ない',
      '軸（4,1,1）の回転数が 16 RPM',
    ],
    watch: [{ pos: ENGINE_SHAFT, label: '蒸気エンジンの軸' }],
    check: (r) => [
      ...expectAssumption(r, 'ボイラーの管の先をたどれない'),
      ...(hasIssue(r, NO_WATER) || hasIssue(r, SHAFT_AXIS) ? ['水か軸の問題が出る'] : []),
      ...expectRpm(r, ENGINE_SHAFT, 16),
    ],
  },
  {
    id: 'power-2-boiler-no-water',
    issue: 279,
    title: 'ボイラー：水を入れる管がないと、蒸気エンジンは回らない',
    rules: ['ST-RUN-BOILER-WATER'],
    build: () => boilerRig({ pipe: false, shaftAxis: 'y' }),
    calc: running,
    steps: [
      ...BOILER_STEPS,
      'タンクに管やポンプをつながない（水バケツでも入れない）',
      '蒸気エンジンの東の縦の軸（4,1,1）が回らないかを見る。ゴーグルでボイラーを見て、水が足りないと出るかを見る',
      'タンクにバケツで水を1杯だけ入れ、少しして止まるか（入れ続けないと動かないか）を見る',
    ],
    appChecks: [
      OPEN_RUNNING,
      'タンクの一番下（1,1,1）に、問題「ボイラーに水を入れる管がありません。タンクに管かポンプをつなぎ、水を入れ続けてください」が出る',
      '軸（4,1,1）の回転数が 0 RPM',
    ],
    watch: [{ pos: ENGINE_SHAFT, label: '蒸気エンジンの軸' }],
    check: (r) => [...expectIssue(r, NO_WATER), ...expectRpm(r, ENGINE_SHAFT, 0)],
  },
  {
    id: 'power-3-steam-shaft-axis',
    issue: 279,
    title: '蒸気エンジン：軸がエンジンの向きと同じ軸（東西）だと回らない',
    rules: ['ST-RUN-STEAM-SHAFT'],
    build: () => boilerRig({ pipe: true, shaftAxis: 'x' }),
    calc: running,
    steps: [
      ...BOILER_STEPS,
      WATER_STEP,
      '蒸気エンジンの東の軸（4,1,1）は東西向き（エンジンの向きと同じ軸）。回らないか、蒸気エンジンの軸（powered_shaft）に変わらないかを見る',
      '軸を壊し、縦向きに置き直すと回るかを見る（power-2-boiler-working と同じ形になる）',
    ],
    appChecks: [
      OPEN_RUNNING,
      '軸（4,1,1）に、問題「蒸気エンジンの軸の向きが違います。軸を、エンジンの向きと直角に置いてください」が出る',
      '問題に「ボイラーに水を入れる管がありません」が出ない',
      '軸（4,1,1）の回転数が 0 RPM',
    ],
    watch: [{ pos: ENGINE_SHAFT, label: '蒸気エンジンの軸' }],
    check: (r) => [...expectIssue(r, SHAFT_AXIS), ...(hasIssue(r, NO_WATER) ? ['水の問題が出る'] : []), ...expectRpm(r, ENGINE_SHAFT, 0)],
  },
  {
    id: 'power-4-gantry-supported',
    issue: 279,
    title: 'ガントリーの台車（比べる元）：後ろにガントリーのシャフトがあれば残る',
    rules: ['ST-LINK-GANTRY-SUPPORT'],
    build: () => gantryRig(true),
    calc: running,
    steps: [
      '設計図を置く。台車（1,2,1）が、西の縦のガントリーのシャフトに付いたまま残るかを見る',
      'モーターが台車を回し、台車がシャフトに沿って動くかを見る',
    ],
    appChecks: [OPEN_RUNNING, '問題に「ガントリーの台車の後ろにガントリーのシャフトがありません」が出ない', '台車（1,2,1）と南の軸（1,2,2）の回転数が −16 RPM'],
    watch: [
      { pos: CARRIAGE, label: 'ガントリーの台車' },
      { pos: CARRIAGE_INPUT, label: '台車の南の軸' },
    ],
    check: (r) => [...(hasIssue(r, NO_GANTRY_SHAFT) ? ['台車の問題が出る'] : []), ...expectRpm(r, CARRIAGE, -16)],
  },
  {
    id: 'power-4-gantry-no-shaft',
    issue: 279,
    title: 'ガントリーの台車：後ろのガントリーのシャフトを外すと壊れる',
    rules: ['ST-LINK-GANTRY-SUPPORT'],
    build: () => gantryRig(false),
    calc: running,
    steps: [
      'power-4-gantry-supported を置き、台車の西のガントリーのシャフト（0,1〜3,1）を壊す。台車が壊れて落ちるかを見る',
      'この設計図を置いたときも、置いた直後に台車が壊れて落ちるかを見る',
    ],
    appChecks: [
      OPEN_RUNNING,
      '台車（1,2,1）に、問題「ガントリーの台車の後ろにガントリーのシャフトがありません。台車は壊れて落ちます」が出る',
      '台車は計算に入らない（台車に回転数が出ない）。南の軸（1,2,2）とモーターだけが回る',
    ],
    watch: [{ pos: CARRIAGE_INPUT, label: '台車の南の軸' }],
    check: (r) => {
      const problems = expectIssue(r, NO_GANTRY_SHAFT)
      if (r.rotations?.some((x) => x.pos.join() === CARRIAGE.join())) problems.push('台車が計算に入る')
      return [...problems, ...expectRpm(r, CARRIAGE_INPUT, -16)]
    },
  },
  {
    id: 'power-5-windmill-working',
    issue: 279,
    title: '風車（比べる元）：スライムの横の面に帆を8枚付ければ組み立てられる',
    rules: ['ST-RUN-WINDMILL-SAILS', 'ST-RUN-WINDMILL-SPEED'],
    build: () => windmillRig('minecraft:slime_block', false),
    calc: running,
    steps: [ASSEMBLE_STEP, '組み立てられ、帆が回るかを見る。ゴーグルで軸受の回転数を読む'],
    appChecks: [OPEN_RUNNING, '仮定に「風車は組み立てて回しているとみなした（帆 8 枚）」が出る', '軸受の回転数が 1 RPM'],
    watch: [{ pos: BEARING, label: '風車の軸受' }],
    check: (r) => [...expectAssumption(r, '風車は組み立てて回しているとみなした（帆 8 枚）'), ...expectRpm(r, BEARING, 1)],
  },
  {
    id: 'power-5-windmill-obsidian',
    issue: 279,
    title: '風車：軸受の正面に黒曜石があると組み立てられない',
    rules: ['ST-RUN-WINDMILL-ASSEMBLE'],
    build: () => windmillRig('minecraft:obsidian', false),
    calc: running,
    steps: [ASSEMBLE_STEP, '組み立てられないかを見る（帆が回らない）'],
    appChecks: [OPEN_RUNNING, `軸受（2,2,2）に、問題「${WINDMILL_BLOCKED}」が出る`, '軸受の回転数が 0 RPM'],
    watch: [{ pos: BEARING, label: '風車の軸受' }],
    check: (r) => [...expectIssue(r, WINDMILL_BLOCKED), ...expectRpm(r, BEARING, 0)],
  },
  {
    id: 'power-5-windmill-slime-front',
    issue: 279,
    title: '風車：帆の表の面にだけスライムが付いていると、帆は一緒に動かず組み立てられない',
    rules: ['ST-RUN-WINDMILL-SAILS'],
    build: () => windmillRig('minecraft:slime_block', true),
    calc: running,
    steps: [
      ASSEMBLE_STEP,
      'スライムだけが組み立てられ、北の9枚の帆は残るか（組み立てられないか、帆が回らないか）を見る',
    ],
    appChecks: [OPEN_RUNNING, '軸受（2,2,2）に、問題「帆が足りません（0 枚。8 枚以上が必要）。風車を組み立てられません。」が出る', '軸受の回転数が 0 RPM'],
    watch: [{ pos: BEARING, label: '風車の軸受' }],
    check: (r) => [...expectIssue(r, '帆が足りません（0 枚。8 枚以上が必要）。風車を組み立てられません。'), ...expectRpm(r, BEARING, 0)],
  },
]
