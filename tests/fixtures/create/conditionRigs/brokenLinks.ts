// 試験台：つながりや形が壊れたブロック（#285）。MineCircuit で開いて、問題・仮定・期待値を見る。
// チェーンコンベア（ST-LINK-CHAIN-CONVEYOR-MUTUAL）は Create 6.0 だけにあり、0.5.1 の一覧にないので作らない。
import { BROKEN_BELT_MESSAGE } from '../../../../src/calc/create/beltChain'
import { planBeltConnection } from '../../../../src/calc/create/createBeltConnector'
import type { CalcResult } from '../../../../src/calc/calcPlugin'
import { nbt, type RawNbt } from '../../../../src/domain/nbt'
import type { Vec3 } from '../../../../src/domain/vec3'
import type { BlueprintFixture } from '../../blueprintFixture'
import { expectAssumption, expectIssue, itemInput, motor, rig, type TestRig, W } from '../rigHelpers'

const STOP_NOTE = 'ベルトがつながっていない（ゲームでは壊れて落ちる）ので、物はここで止まる'
const MISMATCH_NOTE = '機械アームの点の種類 create:depot に、この位置のブロックが合わないので、ゲームはこの点を使わない。この点を使わないとした'
const NO_TYPE_NOTE = '機械アームの点に種類（Type）がないので、ゲームはこの点を使わない。この点を使わないとした'

/**
 * 西の端 (1,1,2) から東の端 (endX,1,2) へ、正しくベルトを掛けた設計図。
 * 北を向いたモーター（西の端の南）が西の端のシャフトを回す。壊すのは呼んだ側
 */
function beltBase(endX: number): BlueprintFixture {
  const fx = rig()
    .size([endX + 2, 3, 5])
    .place([1, 1, 3], 'create:creative_motor', { facing: 'north' }, motor(16))
    .place([1, 1, 2], 'create:shaft', { axis: 'z', ...W })
    .place([endX, 1, 2], 'create:shaft', { axis: 'z', ...W })
  const plan = planBeltConnection(fx.toBlueprint(), [1, 1, 2], [endX, 1, 2])
  if (plan === null || typeof plan === 'string') throw new Error(`ベルトを掛けられません：${plan}`)
  for (const s of plan.segments) fx.place(s.pos, s.after.state!, s.after.blockEntity ?? undefined)
  return fx
}

/** 正しく掛けたベルトの、pos の区間の向きだけを逆にする（生データの Controller・Length・Index はそのまま） */
function reverseSegment(fx: BlueprintFixture, pos: Vec3): BlueprintFixture {
  const bp = fx.toBlueprint()
  const state = bp.get(pos)!
  const be: RawNbt | undefined = bp.blockEntityAt(pos) ?? undefined
  return fx.place(pos, 'create:belt', { ...state.properties, facing: 'west' }, be)
}

/** 壊れるベルトの問題が出て、問題（つながったまとまりごとに1つ）の位置が区間 positions をすべて含むか */
function expectBrokenBelt(r: CalcResult, positions: readonly Vec3[]): string[] {
  const issues = r.issues.filter((i) => i.message === BROKEN_BELT_MESSAGE)
  if (issues.length === 0) return expectIssue(r, BROKEN_BELT_MESSAGE)
  const have = issues.flatMap((i) => i.positions ?? [i.pos]).map((p) => p.join())
  return positions.filter((p) => !have.includes(p.join())).map((p) => `${p.join(',')} が壊れるベルトに入らない`)
}

/** 物がベルトの西の端から先へ進まないか */
function expectNoFlowEast(r: CalcResult): string[] {
  return (r.itemMoves ?? []).some((m) => m.to[0] > m.from[0]) ? ['物が西の端から東へ進む'] : []
}

/** 機械アームのある設計図の、点の位置（アームは (2,1,2)） */
const ARM: Vec3 = [2, 1, 2]
const TAKE_DEPOT: Vec3 = [1, 1, 2]
const CHEST: Vec3 = [2, 1, 1]
const NO_TYPE_DEPOT: Vec3 = [2, 1, 3]
const GOOD_DEPOT: Vec3 = [1, 1, 3]

/** 点の生データ（1.18.2 は Pos を {X, Y, Z} で書く）。type が null なら Type を書かない */
function armPoint(at: Vec3, mode: 'TAKE' | 'DEPOSIT', type: string | null): RawNbt {
  const rel = [at[0] - ARM[0], at[1] - ARM[1], at[2] - ARM[2]]
  return nbt.compound({
    ...(type === null ? {} : { Type: nbt.string(type) }),
    Pos: nbt.compound({ X: nbt.int(rel[0]!), Y: nbt.int(rel[1]!), Z: nbt.int(rel[2]!) }),
    Mode: nbt.string(mode),
  })
}

/**
 * 機械アームと、点の4つ。アームは東の小歯車とかみ合い、上を向いたモーターが小歯車を回す。
 * 取る点：西のデポ。置く点：北のチェスト（種類はデポ）、南のデポ（種類なし）、南西のデポ（種類はデポ）
 */
function armRig(): BlueprintFixture {
  const points = nbt.list('compound', [
    armPoint(TAKE_DEPOT, 'TAKE', 'create:depot'),
    armPoint(CHEST, 'DEPOSIT', 'create:depot'),
    armPoint(NO_TYPE_DEPOT, 'DEPOSIT', null),
    armPoint(GOOD_DEPOT, 'DEPOSIT', 'create:depot'),
  ])
  return rig()
    .size([5, 3, 5])
    .place([3, 0, 2], 'create:creative_motor', { facing: 'up' }, motor(64))
    .place([3, 1, 2], 'create:cogwheel', { axis: 'y', ...W })
    .place(
      ARM,
      'create:mechanical_arm',
      { ceiling: 'false' },
      nbt.compound({ id: nbt.string('create:mechanical_arm'), InteractionPoints: points, ScrollValue: nbt.int(0), Powered: nbt.byte(0) }),
    )
    .place(TAKE_DEPOT, 'create:depot', {})
    .place(CHEST, 'minecraft:chest', { facing: 'north', type: 'single', ...W })
    .place(NO_TYPE_DEPOT, 'create:depot', {})
    .place(GOOD_DEPOT, 'create:depot', {})
}

const BELT_APP_CHECKS = [
  `問題に「${BROKEN_BELT_MESSAGE}」が出て（つながったまとまりごとに1つ）、ベルトの区間がすべて印の付いた位置に入るかを見る`,
  'ベルトの区間に回転数が出ないかを見る（壊れる区間は回転のつながりに入れない）',
  `物の入口の区間に「${STOP_NOTE}」が出て、物が東へ進まないかを見る`,
]

export const BROKEN_LINK_RIGS: readonly TestRig[] = [
  {
    id: 'link-1-belt-gap',
    issue: 285,
    title: '真ん中の区間がないベルト（3区間の真ん中を空気にした）',
    rules: ['ST-LINK-BELT-CHAIN'],
    build: () => beltBase(3).remove([2, 1, 2]),
    ports: [itemInput([1, 1, 2], 'minecraft:cobblestone', 1)],
    steps: [
      'ゲームでは作れない形。設計図を置いた直後に、西と東の区間が壊れて落ちるかを見る',
      '壊れたあと、軸の口のあった両端の区間がシャフトになるかを見る',
      '西のモーターを回したまま、東のシャフトが回らないかを見る',
    ],
    appChecks: BELT_APP_CHECKS,
    watch: [{ pos: [1, 1, 3], label: 'モーター' }],
    check: (r) => [
      ...expectBrokenBelt(r, [
        [1, 1, 2],
        [3, 1, 2],
      ]),
      ...expectNoFlowEast(r),
    ],
  },
  {
    id: 'link-2-belt-start-only',
    issue: 285,
    title: '保存した Length は 2 だが、start の区間しかないベルト',
    rules: ['ST-LINK-BELT-CHAIN'],
    // 2区間で掛けてから、end の区間を消す。残る区間の生データは Length 2 のまま
    build: () => beltBase(2).remove([2, 1, 2]),
    ports: [itemInput([1, 1, 2], 'minecraft:cobblestone', 1)],
    steps: [
      'ゲームでは作れない形。設計図を置いた直後に、1区間だけのベルトが壊れて落ちるかを見る',
      '壊れたあと、その区間がシャフトになり、モーターで回るかを見る',
    ],
    appChecks: BELT_APP_CHECKS,
    watch: [{ pos: [1, 1, 3], label: 'モーター' }],
    check: (r) => [...expectBrokenBelt(r, [[1, 1, 2]]), ...expectNoFlowEast(r)],
  },
  {
    id: 'link-3-belt-reversed-middle',
    issue: 285,
    title: '保存した Controller・Length はそろっているが、真ん中の区間だけ向きが逆のベルト',
    rules: ['ST-LINK-BELT-CHAIN'],
    // アプリで1ブロックだけ回すとできる形。生データは3区間のベルトのまま
    build: () => reverseSegment(beltBase(3), [2, 1, 2]),
    ports: [itemInput([1, 1, 2], 'minecraft:cobblestone', 1)],
    steps: [
      'ゲームでは作れない形（真ん中の区間が西を向く）。設計図を置いた直後に、3区間とも壊れて落ちるかを見る',
      '壊れたあと、両端の区間がシャフトになるかを見る',
    ],
    appChecks: BELT_APP_CHECKS,
    watch: [{ pos: [1, 1, 3], label: 'モーター' }],
    check: (r) => [
      ...expectBrokenBelt(r, [
        [1, 1, 2],
        [2, 1, 2],
        [3, 1, 2],
      ]),
      ...expectNoFlowEast(r),
    ],
  },
  {
    id: 'link-4-arm-points',
    issue: 285,
    title: '機械アームの点：種類と合わないチェスト、種類のないデポは使わない',
    rules: ['TP-ARM-POINT'],
    build: armRig,
    ports: [itemInput(TAKE_DEPOT, 'minecraft:cobblestone', 1)],
    steps: [
      '設計図をクリエイティブで置く（生データの点が要る。スキーマティキャノンではアームの点が残らないことがある）',
      '機械アームを手に持って、アームを右クリックせずに見る。光る点が西のデポ（取る）と南西のデポ（置く）だけで、北のチェストと南のデポが光らないかを見る',
      '西のデポに丸石を置く。アームが南西のデポにだけ置き、チェストと南のデポに置かないかを見る',
    ],
    appChecks: [
      `仮定に「${MISMATCH_NOTE}」が北のチェスト（2,1,1）について出るかを見る`,
      `仮定に「${NO_TYPE_NOTE}」が南のデポ（2,1,3）について出るかを見る`,
      '南西のデポ（1,1,3）の「届く物」に丸石が出て、チェストと南のデポに出ないかを見る',
    ],
    watch: [
      { pos: ARM, label: '機械アーム' },
      { pos: GOOD_DEPOT, label: '南西のデポ' },
    ],
    check: (r) => {
      const to = (p: Vec3) => (r.itemMoves ?? []).some((m) => m.to.join() === p.join())
      const problems = [...expectAssumption(r, MISMATCH_NOTE), ...expectAssumption(r, NO_TYPE_NOTE)]
      if (!to(GOOD_DEPOT)) problems.push('南西のデポに物が届かない')
      if (to(CHEST)) problems.push('チェストに物が届く')
      if (to(NO_TYPE_DEPOT)) problems.push('種類のない点のデポに物が届く')
      return problems
    },
  },
]
