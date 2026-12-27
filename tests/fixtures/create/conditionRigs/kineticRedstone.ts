// 試験台：回るブロックとレッドストーンの信号（#281）。MineCircuit で開いて、問題・仮定・期待値を見る。
// 規則は docs/create-stress.md の `ST-REDSTONE-SAVED`、docs/create-throughput.md の `TP-PATH-REDSTONE`・`TP-JAM-DEPLOYER`・`TP-CRAFTER-SIGNAL`。
// 信号は計算せず、保存した状態（powered・Signal・Powered）を使う。どの試験台も、レバーを入れた状態で保存したものと同じにする。

import type { CalcResult } from '../../../../src/calc/calcPlugin'
import { nbt } from '../../../../src/domain/nbt'
import type { Vec3 } from '../../../../src/domain/vec3'
import type { BlueprintFixture } from '../../blueprintFixture'
import { expectAssumption, expectRpm, handInventory, itemInput, motor, rig, type TestRig, W } from '../rigHelpers'

const OUTSIDE = '信号の源が設計図の外なら、置いた所では変わる'

/** 床のレバー。真下に石を置いて支える */
function lever(fx: BlueprintFixture, pos: Vec3, powered: boolean): BlueprintFixture {
  return fx
    .place([pos[0], pos[1] - 1, pos[2]], 'minecraft:stone', {})
    .place(pos, 'minecraft:lever', { face: 'floor', facing: 'north', powered: String(powered) })
}

/** チェスト（1つ分）。生データはゲームが保存するのと同じく、空の Items を持つ */
function chest(fx: BlueprintFixture, pos: Vec3): BlueprintFixture {
  return fx.place(pos, 'minecraft:chest', { facing: 'north', type: 'single', ...W }, nbt.compound({ id: nbt.string('minecraft:chest'), Items: nbt.list('compound') }))
}

function key(p: Vec3): string {
  return p.join(',')
}

/** pos のプローブの label の値。なければ null */
function probeText(r: CalcResult, pos: Vec3, label: string): string | null {
  const v = r.probes?.find((p) => key(p.pos) === key(pos))?.values.find((x) => x.label === label)?.value
  return v ? String(v.value) : null
}

/** pos のプローブの「物の通り道」に text があることを確かめる */
function expectNote(r: CalcResult, pos: Vec3, text: string): string[] {
  return probeText(r, pos, '物の通り道')?.includes(text) ? [] : [`${key(pos)} の物の通り道に「${text}」が出ない`]
}

// ---- クラッチ・ギアシフト ----

/** 北の列（z=1）はクラッチ、南の列（z=4）はギアシフト。どちらも西のモーター（16 RPM）→ 信号の入ったブロック → シャフト。北に入れたレバー */
function clutchGearshiftRig(): BlueprintFixture {
  const fx = rig().size([5, 3, 6])
  for (const [z, block] of [
    [1, 'create:clutch'],
    [4, 'create:gearshift'],
  ] as const) {
    fx.place([1, 1, z], 'create:creative_motor', { facing: 'east' }, motor(16))
      .place([2, 1, z], block, { axis: 'x', powered: 'true' })
      .place([3, 1, z], 'create:shaft', { axis: 'x', ...W })
    lever(fx, [2, 1, z - 1], true)
  }
  return fx
}

// ---- 調整できるチェーンギアシフト ----

/** 南を向いたモーター（16 RPM）→ 調整できるチェーンギアシフト（西に入れたレバー。強さ 15）→ 上のチェーンドライブ → シャフト */
function chainGearshiftRig(): BlueprintFixture {
  const fx = rig()
    .size([3, 4, 5])
    .place([1, 1, 0], 'create:creative_motor', { facing: 'south' }, motor(16))
    .place(
      [1, 1, 1],
      'create:adjustable_chain_gearshift',
      { axis: 'z', axis_along_first: 'false', part: 'start', powered: 'true' },
      nbt.compound({ id: nbt.string('create:adjustable_chain_gearshift'), Signal: nbt.int(15) }),
    )
    .place([1, 2, 1], 'create:encased_chain_drive', { axis: 'z', axis_along_first: 'false', part: 'end' })
    .place([1, 2, 2], 'create:shaft', { axis: 'z', ...W })
  return lever(fx, [0, 1, 1], true)
}

// ---- ガントリーのシャフト ----

/** 東を向いたガントリーのシャフト3本（北に入れたレバー）。真ん中の上に上を向いた台車。西のモーター（16 RPM）が回す */
function gantryRig(): BlueprintFixture {
  const fx = rig()
    .size([6, 4, 3])
    .place([0, 1, 1], 'create:creative_motor', { facing: 'east' }, motor(16))
    .place([1, 1, 1], 'create:gantry_shaft', { facing: 'east', part: 'start', powered: 'true' })
    .place([2, 1, 1], 'create:gantry_shaft', { facing: 'east', part: 'middle', powered: 'true' })
    .place([3, 1, 1], 'create:gantry_shaft', { facing: 'east', part: 'end', powered: 'true' })
    .place([2, 2, 1], 'create:gantry_carriage', { facing: 'up', axis_along_first: 'false' })
  return lever(fx, [1, 1, 0], true)
}

// ---- デプロイヤー ----

/**
 * デポの2段上に、下を向いたデプロイヤー（手に安山岩の合金。西に入れたレバー）。北のモーター（南向き）が回す。
 * デポに皮をはいだオークの原木を置くと、信号がなければ安山岩のケーシングにする（Create の item_application）
 */
function deployerRig(): BlueprintFixture {
  const fx = rig()
    .size([3, 5, 3])
    .place([1, 1, 1], 'create:depot', {})
    .place([1, 3, 0], 'create:creative_motor', { facing: 'south' }, motor(64))
    .place(
      [1, 3, 1],
      'create:deployer',
      { facing: 'down', axis_along_first: 'false' },
      nbt.compound({
        id: nbt.string('create:deployer'),
        Mode: nbt.string('USE'),
        Powered: nbt.byte(1),
        HeldItem: nbt.compound({ id: nbt.string('create:andesite_alloy'), Count: nbt.byte(1) }),
        Inventory: handInventory('create:andesite_alloy'),
      }),
    )
  return lever(fx, [0, 3, 1], true)
}

// ---- メカニカルクラフター ----

/**
 * 北を向いたメカニカルクラフター2台。上（1,2,1）→ 下（1,1,1）→ 下のチェスト。上のクラフターは空のまま。
 * 東の小歯車を、南のモーター（北向き、32 RPM）が回す。下のクラフターの西に、切ったレバー
 */
function crafterRig(): BlueprintFixture {
  const fx = rig()
    .size([4, 4, 4])
    .place([1, 1, 1], 'create:mechanical_crafter', { facing: 'north', pointing: 'down', ...W })
    .place([1, 2, 1], 'create:mechanical_crafter', { facing: 'north', pointing: 'down', ...W })
    .place([2, 2, 1], 'create:cogwheel', { axis: 'z', ...W })
    .place([2, 2, 2], 'create:creative_motor', { facing: 'north' }, motor(32))
  chest(fx, [1, 0, 1])
  return lever(fx, [0, 1, 1], false)
}

const CRAFTER_MISSING = '材料が届かないクラフター（(1, 2, 1)）があるので、組み立てない。レッドストーンの信号を入れると空きのまま組み立てるが、信号は設計図に保存されないので、入らないとした'

export const KINETIC_REDSTONE_RIGS: readonly TestRig[] = [
  {
    id: 'redstone-4-clutch-gearshift',
    issue: 281,
    title: 'クラッチ・ギアシフト：信号が入っている（powered=true）と、切る・逆に回す',
    rules: ['ST-REDSTONE-SAVED', 'ST-FACE-CLUTCH', 'ST-FACE-GEARSHIFT'],
    build: clutchGearshiftRig,
    steps: [
      '北の列はモーター → クラッチ → シャフト、南の列はモーター → ギアシフト → シャフト。どちらもブロックの北のレバーが入っている',
      '北の列：クラッチの先のシャフトが回らないことを見る。レバーを切ると、モーターと同じ向きに回ることを見る',
      '南の列：ギアシフトの先のシャフトが、モーターと逆向きに回ることを見る（ゴーグルで回転数が −16）。レバーを切ると同じ向きになることを見る',
    ],
    appChecks: [
      `仮定に「クラッチに信号が入っている（保存した状態）ので、回転を切るとした。${OUTSIDE}」が出る`,
      `仮定に「ギアシフトに信号が入っている（保存した状態）ので、片側の回る向きを逆にするとした。${OUTSIDE}」が出る`,
      'クラッチの先のシャフト（3, 1, 1）は回らない。ギアシフトの先のシャフト（3, 1, 4）は −16 RPM',
    ],
    watch: [
      { pos: [3, 1, 1], label: 'クラッチの先のシャフト' },
      { pos: [3, 1, 4], label: 'ギアシフトの先のシャフト' },
    ],
    check: (r) => [
      ...expectRpm(r, [3, 1, 1], 0),
      ...expectRpm(r, [3, 1, 4], -16),
      ...expectAssumption(r, 'クラッチに信号が入っている（保存した状態）ので、回転を切るとした'),
      ...expectAssumption(r, 'ギアシフトに信号が入っている（保存した状態）ので、片側の回る向きを逆にするとした'),
    ],
  },
  {
    id: 'redstone-5-chain-gearshift',
    issue: 281,
    title: '調整できるチェーンギアシフト：強さ 15 の信号（Signal=15）でチェーンの先が 2 倍の速さ',
    rules: ['ST-REDSTONE-SAVED', 'ST-LINK-CHAIN'],
    build: chainGearshiftRig,
    steps: [
      'モーター（16 RPM）→ 調整できるチェーンギアシフト → 上のチェーンドライブ → シャフト。ギアシフトの西のレバーが入っている（強さ 15）',
      'ゴーグルで、上のチェーンドライブと先のシャフトが 32 RPM で回ることを見る',
      'レバーを切る。2 秒ほどで 16 RPM になることを見る（ゲームは 40 tick ごとに信号を読み直す）',
    ],
    appChecks: [
      `仮定に「調整できるチェーンギアシフトに強さ 15 の信号が入っている（保存した状態）ので、チェーンでつながる先との速度比を変えるとした。${OUTSIDE}」が出る`,
      '上のチェーンドライブ（1, 2, 1）と先のシャフト（1, 2, 2）は 32 RPM',
    ],
    watch: [
      { pos: [1, 1, 1], label: '調整できるチェーンギアシフト' },
      { pos: [1, 2, 2], label: '先のシャフト' },
    ],
    check: (r) => [
      ...expectRpm(r, [1, 1, 1], 16),
      ...expectRpm(r, [1, 2, 2], 32),
      ...expectAssumption(r, '調整できるチェーンギアシフトに強さ 15 の信号が入っている（保存した状態）'),
    ],
  },
  {
    id: 'redstone-6-gantry-shaft',
    issue: 281,
    title: 'ガントリーのシャフト：信号が入っている（powered=true）と、台車は動かずに歯車が回る',
    rules: ['ST-REDSTONE-SAVED', 'ST-LINK-GANTRY', 'ST-LINK-GANTRY-SUPPORT'],
    build: gantryRig,
    steps: [
      'モーター（16 RPM）→ 東を向いたガントリーのシャフト3本。真ん中のシャフトの上に、上を向いた台車。最初のシャフトの北のレバーが入っている',
      'シャフトが回っても台車が動かず、台車の歯車が回ることを見る（ゴーグルで 16 RPM）',
      'レバーを切る。台車が仕掛けとしてシャフトに沿って動くことを見る',
    ],
    appChecks: [
      `仮定に「ガントリーのシャフトに信号が入っている（保存した状態）ので、台車を動かさず、台車の歯車を回すとした。${OUTSIDE}」が出る`,
      '台車（2, 2, 1）は 16 RPM',
    ],
    watch: [
      { pos: [2, 1, 1], label: '真ん中のシャフト' },
      { pos: [2, 2, 1], label: '台車' },
    ],
    check: (r) => [
      ...expectRpm(r, [2, 1, 1], 16),
      ...expectRpm(r, [2, 2, 1], 16),
      ...expectAssumption(r, 'ガントリーのシャフトに信号が入っている（保存した状態）ので、台車を動かさず、台車の歯車を回すとした'),
    ],
  },
  {
    id: 'redstone-7-deployer-powered',
    issue: 281,
    title: 'デプロイヤー：信号が入っている（Powered=true）と、下のデポの物を処理しない',
    rules: ['TP-JAM-DEPLOYER', 'TP-PATH-REDSTONE'],
    build: deployerRig,
    ports: [{ ...itemInput([1, 1, 1], 'minecraft:stripped_oak_log', 1), id: 'input-depot' }],
    steps: [
      'デポの2段上に下を向いたデプロイヤー。手に安山岩の合金を1個持っている（持っていなければ持たせる）。デプロイヤーの西のレバーが入っている',
      'デポに皮をはいだオークの原木を1個置く。デプロイヤーが動かず、原木がそのまま残ることを見る',
      'レバーを切る。デプロイヤーが動き、原木が安山岩のケーシングになることを見る',
    ],
    appChecks: [
      '仮定に「デプロイヤーに信号が入っている（保存した状態）ので止まるとした。信号の源が設計図の外なら、置いた所では変わる」が出る',
      'デプロイヤー（1, 3, 1）のプローブの「物の通り道」に「レッドストーンの信号で止まっているので、下を通る物を処理しない」が出る',
      'デポ（1, 1, 1）のプローブの「溜まる物」が「minecraft:stripped_oak_log 1 個/秒」',
    ],
    watch: [
      { pos: [1, 3, 1], label: 'デプロイヤー' },
      { pos: [1, 1, 1], label: 'デポ' },
    ],
    check: (r) => [
      ...expectRpm(r, [1, 3, 1], 64),
      ...expectAssumption(r, 'デプロイヤーに信号が入っている（保存した状態）ので止まるとした'),
      ...expectNote(r, [1, 3, 1], 'レッドストーンの信号で止まっているので、下を通る物を処理しない'),
      ...(probeText(r, [1, 1, 1], '溜まる物')?.includes('minecraft:stripped_oak_log') ? [] : ['デポに原木が溜まらない']),
    ],
  },
  {
    id: 'redstone-8-crafter-signal',
    issue: 281,
    title: 'メカニカルクラフター：材料のないクラフターがあっても、信号を入れた瞬間に組み立てる',
    rules: ['TP-CRAFTER-SIGNAL', 'TP-CRAFTER'],
    build: crafterRig,
    ports: [{ ...itemInput([1, 1, 1], 'minecraft:oak_log', 1), id: 'input-crafter' }],
    steps: [
      '北を向いたメカニカルクラフター2台。上のクラフターの矢印は下、下のクラフターの矢印も下（下のチェストへ）。下のクラフターの西のレバーは切ってある',
      '下のクラフターにオークの原木を1個入れる（手で右クリック）。上のクラフターは空のまま。しばらく待って、組み立てないことを見る',
      'レバーを入れる。原木が組み立てられ、オークの板材 4 枚が下のチェストに入ることを見る',
      'レバーを入れたまま、もう1個原木を入れる。組み立てないことを見る（信号が入った瞬間だけ組み立てる）',
    ],
    appChecks: [`仮定に「${CRAFTER_MISSING}」が出る`, '下のチェスト（1, 0, 1）には何も届かない'],
    watch: [
      { pos: [1, 1, 1], label: '下のクラフター' },
      { pos: [1, 2, 1], label: '上のクラフター' },
    ],
    check: (r) => [
      ...expectAssumption(r, CRAFTER_MISSING),
      ...((r.itemMoves ?? []).some((m) => key(m.to) === '1,0,1') ? ['下のチェストに物が届く'] : []),
    ],
  },
]
