// 試験台：物を受け取るブロックとレッドストーン（#280・#281）。MineCircuit で開いて、問題・仮定・期待値を見る。
// 受け取るブロックの規則は docs/create-throughput.md「受け取るブロック（#280）」、信号は `TP-PATH-REDSTONE` と各ブロックの規則。

import type { CalcResult } from '../../../../src/calc/calcPlugin'
import { planBeltConnection } from '../../../../src/calc/create/createBeltConnector'
import { BlockState } from '../../../../src/domain/blockState'
import { nbt, type NbtTag, type RawNbt } from '../../../../src/domain/nbt'
import type { Vec3 } from '../../../../src/domain/vec3'
import type { BlueprintFixture } from '../../blueprintFixture'
import { expectAssumption, expectRpm, itemInput, motor, rig, type TestRig, W } from '../rigHelpers'

// ---- 道具 ----

/** チェスト（1つ分）。生データはゲームが保存するのと同じく、空の Items を持つ */
function chest(fx: BlueprintFixture, pos: Vec3, facing = 'west'): BlueprintFixture {
  return fx.place(pos, 'minecraft:chest', { facing, type: 'single', ...W }, nbt.compound({ id: nbt.string('minecraft:chest'), Items: nbt.list('compound') }))
}

/** 下向きのホッパー */
function hopper(fx: BlueprintFixture, pos: Vec3): BlueprintFixture {
  return fx.place(
    pos,
    'minecraft:hopper',
    { enabled: 'true', facing: 'down' },
    nbt.compound({ id: nbt.string('minecraft:hopper'), Items: nbt.list('compound'), TransferCooldown: nbt.int(0) }),
  )
}

/** 入れた（powered=true）床のレバー。真下に石を置いて支える */
function lever(fx: BlueprintFixture, pos: Vec3): BlueprintFixture {
  return fx
    .place([pos[0], pos[1] - 1, pos[2]], 'minecraft:stone', {})
    .place(pos, 'minecraft:lever', { face: 'floor', facing: 'north', powered: 'true' })
}

/** 入れるファンネル（安山岩） */
function funnel(facing: string): Record<string, string> {
  return { extracting: 'false', facing, powered: 'false', ...W }
}

/** 物の入口。同じ物を2か所に入れるときは id を変える */
function input(id: string, pos: Vec3, item: string, rate = 1) {
  return { ...itemInput(pos, item, rate), id }
}

/** 物の入れ物 1 個（1.18 の ItemStack） */
function stack(item: string): RawNbt {
  return nbt.compound({ id: nbt.string(item), Count: nbt.byte(1) })
}

/**
 * z の列に、西（x=1）から東（x=length）へ進むベルトを敷く。北を向いたモーター（ベルトの南）が西の端のシャフトを回す（beltRig と同じ）。
 * casingAt の区間は、トンネルを載せるためにケースを付ける（ゲームはトンネルを置くとケースを付ける）
 */
function beltLine(fx: BlueprintFixture, z: number, length: number, rpm: number, casingAt: number[] = []): BlueprintFixture {
  fx.place([1, 1, z + 1], 'create:creative_motor', { facing: 'north' }, motor(rpm))
    .place([1, 1, z], 'create:shaft', { axis: 'z', ...W })
    .place([length, 1, z], 'create:shaft', { axis: 'z', ...W })
  const plan = planBeltConnection(fx.toBlueprint(), [1, 1, z], [length, 1, z])
  if (plan === null || typeof plan === 'string') throw new Error(`ベルトを掛けられません：${plan}`)
  for (const s of plan.segments) {
    const after = s.after.state!
    if (!casingAt.includes(s.pos[0])) {
      fx.place(s.pos, after, s.after.blockEntity ?? undefined)
      continue
    }
    const be = s.after.blockEntity
    const cased = be ? nbt.compound([...be.value, ['Casing', nbt.string('ANDESITE')]]) : undefined
    fx.place(s.pos, new BlockState(after.id, { ...after.properties, casing: 'true' }), cased)
  }
  return fx
}

function key(p: Vec3): string {
  return p.join(',')
}

/** pos のプローブの label の値。なければ null */
function probeText(r: CalcResult, pos: Vec3, label: string): string | null {
  const v = r.probes?.find((p) => key(p.pos) === key(pos))?.values.find((x) => x.label === label)?.value
  return v ? String(v.value) : null
}

/** pos に item が溜まる（溜まる物に載る）ことを確かめる */
function expectSink(r: CalcResult, pos: Vec3, item: string): string[] {
  return probeText(r, pos, '溜まる物')?.includes(item) ? [] : [`${key(pos)} に ${item} が溜まらない`]
}

/** pos に物が届かない（物の動きの行き先にならない）ことを確かめる */
function expectNoArrival(r: CalcResult, pos: Vec3): string[] {
  return (r.itemMoves ?? []).some((m) => key(m.to) === key(pos)) ? [`${key(pos)} に物が届く`] : []
}

/** pos のプローブの「物の通り道」に text があることを確かめる */
function expectNote(r: CalcResult, pos: Vec3, text: string): string[] {
  return probeText(r, pos, '物の通り道')?.includes(text) ? [] : [`${key(pos)} の物の通り道に「${text}」が出ない`]
}

// ---- 受け取るブロック（#280） ----

const BELT_LENGTH = 4
/** ベルトの端の先（x） */
const END = BELT_LENGTH + 1
/** ベルトの列（z）。チェスト・ホッパー・デポ・上向きのファンネル・ベルトの方を向いたファンネル */
const ROWS = { chest: 1, hopper: 4, depot: 7, upFunnel: 10, backFunnel: 13 } as const

/** 64 RPM のベルト5本。端の先に、受け取るかを見るブロックを1つずつ置く */
function beltEndRig(): BlueprintFixture {
  const fx = rig().size([END + 2, 3, ROWS.backFunnel + 2])
  for (const z of Object.values(ROWS)) beltLine(fx, z, BELT_LENGTH, 64)
  chest(fx, [END, 1, ROWS.chest])
  hopper(fx, [END, 1, ROWS.hopper])
  fx.place([END, 1, ROWS.depot], 'create:depot', W)
  fx.place([END, 1, ROWS.upFunnel], 'create:andesite_funnel', funnel('up'))
  chest(fx, [END, 0, ROWS.upFunnel])
  fx.place([END, 1, ROWS.backFunnel], 'create:andesite_funnel', funnel('west'))
  chest(fx, [END + 1, 1, ROWS.backFunnel])
  return fx
}

const BELT_REFUSES = 'はベルトから物を受け取らないので、物はここで止まるか前に放り出される（放り出された物の行き先はたどらない）'
const BACK_FUNNEL = 'ベルトから水平のファンネルの口へは、物が入るとした（Create のソースでは入らないように読めるが、ゲームで確かめていない）'

/** イジェクター2台。北の列はチェスト、南の列はホッパーへ、東へ 2 ブロック投げる。イジェクターの軸は南北なので、北のモーターで回す */
function ejectorTargetRig(): BlueprintFixture {
  const fx = rig().size([5, 3, 6])
  for (const z of [1, 4]) {
    fx.place([1, 1, z - 1], 'create:creative_motor', { facing: 'south' }, motor(64)).place(
      [1, 1, z],
      'create:weighted_ejector',
      { facing: 'east', ...W },
      nbt.compound({
        id: nbt.string('create:weighted_ejector'),
        HorizontalDistance: nbt.int(2),
        VerticalDistance: nbt.int(0),
        Powered: nbt.byte(0),
      }),
    )
  }
  chest(fx, [3, 1, 1])
  hopper(fx, [3, 1, 4])
  return fx
}

/**
 * ベルト5ブロックの真ん中（x=3）に真鍮のトンネル。トンネルの区間の北にチェスト、南にデポ、ベルトの端の先にデポ。
 * トンネルの生データは置かない（ゲームは置いたあと、隣のブロックから口を付け直す）。形は南のデポに口を開けた t_left
 */
function brassTunnelRig(): BlueprintFixture {
  const z = 1
  const fx = rig().size([8, 4, 4])
  beltLine(fx, z, 5, 64, [3])
  fx.place([3, 2, z], 'create:brass_tunnel', { axis: 'x', shape: 't_left' })
  chest(fx, [3, 1, z - 1], 'south')
  fx.place([3, 1, z + 1], 'create:depot', W)
  fx.place([6, 1, z], 'create:depot', W)
  return fx
}

/** ブレイズバーナーと、その上の上向きの入れるファンネル */
function burnerFunnelRig(): BlueprintFixture {
  return rig().size([3, 3, 3]).place([1, 0, 1], 'create:blaze_burner', { blaze: 'smouldering', facing: 'north' }).place([1, 1, 1], 'create:andesite_funnel', funnel('up'))
}

const BURNER_REFUSES = 'ブレイズバーナーは入れ物を持たず、燃料を入れられるのは機械アームとデプロイヤーだけなので、物を受け取らない'

const RECEIVE_RIGS: readonly TestRig[] = [
  {
    id: 'receive-1-belt-end',
    issue: 280,
    title: 'ベルトの端の先のブロック：デポと上向きのファンネルにだけ入る',
    rules: ['TP-RECEIVE-BELT', 'TP-BLOCK-BELT', 'TP-BLOCK-FUNNEL-INSERT'],
    build: beltEndRig,
    ports: Object.entries(ROWS).map(([name, z]) => input(`input-${name}`, [1, 1, z], 'minecraft:cobblestone')),
    steps: [
      '5本のベルトは、どれも 64 RPM で西から東へ進む。端の先は北から、チェスト・ホッパー・デポ・上向きのファンネル（下にチェスト）・ベルトの方を向いた水平のファンネル（後ろにチェスト）',
      'それぞれのベルトの西の端に丸石を1個ずつ置き、端まで流す',
      'チェストとホッパーの列：丸石が端で止まるか、前に放り出されるかを見る。チェストとホッパーに入らないことを見る',
      'デポの列：丸石がデポに載ることを見る',
      '上向きのファンネルの列：丸石がファンネルに入り、下のチェストに入ることを見る',
      '水平のファンネルの列：丸石が後ろのチェストに入るかを見る（アプリは入るとしている。入らなければ報告する）',
    ],
    appChecks: [
      `仮定に「minecraft:chest（(${END}, 1, ${ROWS.chest})）${BELT_REFUSES}」が出る`,
      `仮定に「minecraft:hopper（(${END}, 1, ${ROWS.hopper})）${BELT_REFUSES}」が出る`,
      `デポ（${END}, 1, ${ROWS.depot}）のプローブの「溜まる物」が「minecraft:cobblestone 1 個/秒」`,
      `上向きのファンネルの下のチェスト（${END}, 0, ${ROWS.upFunnel}）のプローブの「溜まる物」が「minecraft:cobblestone 1 個/秒」`,
      `仮定に「${BACK_FUNNEL}」が出て、後ろのチェスト（${END + 1}, 1, ${ROWS.backFunnel}）に丸石が溜まる`,
      '物の流れで、チェストとホッパーの列の丸石はベルトの端で止まる',
    ],
    watch: [
      { pos: [BELT_LENGTH, 1, ROWS.chest], label: 'チェストの列のベルトの端' },
      { pos: [BELT_LENGTH, 1, ROWS.hopper], label: 'ホッパーの列のベルトの端' },
      { pos: [END, 1, ROWS.depot], label: 'デポ' },
      { pos: [END, 1, ROWS.upFunnel], label: '上向きのファンネル' },
      { pos: [END, 0, ROWS.upFunnel], label: '上向きのファンネルの下のチェスト' },
      { pos: [END, 1, ROWS.backFunnel], label: '水平のファンネル' },
    ],
    check: (r) => [
      ...expectAssumption(r, `minecraft:chest（(${END}, 1, ${ROWS.chest})）${BELT_REFUSES}`),
      ...expectAssumption(r, `minecraft:hopper（(${END}, 1, ${ROWS.hopper})）${BELT_REFUSES}`),
      ...expectNoArrival(r, [END, 1, ROWS.chest]),
      ...expectNoArrival(r, [END, 1, ROWS.hopper]),
      ...expectSink(r, [END, 1, ROWS.depot], 'minecraft:cobblestone'),
      ...expectSink(r, [END, 0, ROWS.upFunnel], 'minecraft:cobblestone'),
      ...expectAssumption(r, BACK_FUNNEL),
      ...expectSink(r, [END + 1, 1, ROWS.backFunnel], 'minecraft:cobblestone'),
    ],
  },
  {
    id: 'receive-2-ejector-target',
    issue: 280,
    title: 'イジェクターの投げる先：ホッパーには入り、チェストには入らない',
    rules: ['TP-RECEIVE-LAUNCH', 'TP-RECEIVE-DROP', 'TP-EJECTOR'],
    build: ejectorTargetRig,
    ports: [input('input-chest', [1, 1, 1], 'minecraft:cobblestone'), input('input-hopper', [1, 1, 4], 'minecraft:cobblestone')],
    steps: [
      '2台のイジェクターは、どちらも東へ 2 ブロック投げる（スパナで見る。違えば 2 にする）。北の列の先はチェスト、南の列の先はホッパー',
      'それぞれのイジェクターに丸石を1個ずつ載せる',
      '北の列：丸石がチェストの上に落ちて残り、チェストに入らないことを見る',
      '南の列：丸石がホッパーに入ることを見る',
    ],
    appChecks: [
      '北のイジェクター（1, 1, 1）のプローブの「物の通り道」に「minecraft:chest（(3, 1, 1)）はイジェクターから受け取らないので、物はその上に落ちて残る」が出る',
      'ホッパー（3, 1, 4）のプローブの「届く物」が「minecraft:cobblestone 1 個/秒（(1, 1, 4)から）」',
      '物の流れで、南の列の丸石がホッパーへ放物線で飛ぶ。北の列は飛ばない',
    ],
    watch: [
      { pos: [1, 1, 1], label: '北のイジェクター' },
      { pos: [1, 1, 4], label: '南のイジェクター' },
      { pos: [3, 1, 4], label: 'ホッパー' },
    ],
    check: (r) => [
      ...expectRpm(r, [1, 1, 1], 64),
      ...expectRpm(r, [1, 1, 4], 64),
      ...expectNote(r, [1, 1, 1], 'minecraft:chest（(3, 1, 1)）はイジェクターから受け取らないので、物はその上に落ちて残る'),
      ...expectNoArrival(r, [3, 1, 1]),
      ...(probeText(r, [3, 1, 4], '届く物')?.includes('minecraft:cobblestone 1 個/秒（(1, 1, 4)から）') ? [] : ['ホッパーに丸石が届かない']),
    ],
  },
  {
    id: 'receive-3-brass-tunnel-chest',
    issue: 280,
    title: '真鍮のトンネル：横のチェストには分けない',
    rules: ['TP-BRASS-TUNNEL-EXIT', 'TP-BRASS-TUNNEL', 'TP-RECEIVE-BELT'],
    build: brassTunnelRig,
    ports: [input('input-tunnel', [1, 1, 1], 'minecraft:cobblestone', 2)],
    steps: [
      'ベルトは 64 RPM で西から東へ進む。真ん中（3, 2, 1）に真鍮のトンネル。トンネルの北にチェスト、南にデポ、ベルトの端の先にデポ',
      'トンネルの口（ふた）が、南と東西に付き、北（チェストの側）に付かないことを見る',
      'ベルトの西の端に丸石を1個ずつ続けて置く（全部で 10 個ほど）',
      '丸石が南のデポと端のデポに分かれ、北のチェストに入らないことを見る',
    ],
    appChecks: [
      '南のデポ（3, 1, 2）と端のデポ（6, 1, 1）のプローブの「溜まる物」が、どちらも「minecraft:cobblestone 1 個/秒」',
      'チェスト（3, 1, 0）には何も届かない（物の流れの矢印がない）',
    ],
    watch: [
      { pos: [3, 1, 1], label: 'トンネルの下のベルト' },
      { pos: [3, 1, 2], label: '南のデポ' },
      { pos: [6, 1, 1], label: '端のデポ' },
    ],
    check: (r) => [
      ...expectSink(r, [3, 1, 2], 'minecraft:cobblestone 1 個/秒'),
      ...expectSink(r, [6, 1, 1], 'minecraft:cobblestone 1 個/秒'),
      ...expectNoArrival(r, [3, 1, 0]),
    ],
  },
  {
    id: 'receive-4-burner-funnel',
    issue: 280,
    title: 'ブレイズバーナーの上の入れるファンネル：燃料は入らない',
    rules: ['TP-BLOCK-BLAZE-BURNER', 'TP-BLOCK-FUNNEL-INSERT'],
    build: burnerFunnelRig,
    ports: [input('input-funnel', [1, 1, 1], 'minecraft:coal')],
    steps: [
      'ブレイズバーナー（ブレイズ入り）の上に、上向きの入れるファンネルが付いている。バーナーの火が消えている（燃料がない）ことを見る',
      'ファンネルの上から石炭を1個投げ入れる（Q キー）',
      'バーナーの火が付かず、石炭がファンネルの上に残ることを見る',
    ],
    appChecks: [`仮定に「${BURNER_REFUSES}」が出る`, 'ブレイズバーナー（1, 0, 1）には何も届かない（物の流れの矢印がない）'],
    watch: [{ pos: [1, 1, 1], label: 'ファンネル' }],
    check: (r) => [...expectAssumption(r, BURNER_REFUSES), ...expectNoArrival(r, [1, 0, 1])],
  },
]

// ---- レッドストーンの信号で止まる機械（#281） ----

const SIGNAL_NOTE = 'に信号が入っている（保存した状態）ので止まるとした。信号の源が設計図の外なら、置いた所では変わる'

/** 1.18 の機械アームの点（Pos は {X, Y, Z}） */
function armPoint(type: string, rel: Vec3, mode: 'TAKE' | 'DEPOSIT'): RawNbt {
  return nbt.compound({
    Type: nbt.string(type),
    Pos: nbt.compound({ X: nbt.int(rel[0]), Y: nbt.int(rel[1]), Z: nbt.int(rel[2]) }),
    Mode: nbt.string(mode),
  })
}

/**
 * デポ → 機械アーム → デポ。アームは南の小歯車とかみ合い、上を向いたモーターが小歯車を回す。北に入れたレバー。
 * 0.5.1 の機械アームはチェストを点にできない（TP-ARM-POINT）ので、取る先と置く先はデポにする
 */
function poweredArmRig(): BlueprintFixture {
  const fx = rig()
    .size([5, 3, 4])
    .place([2, 0, 2], 'create:creative_motor', { facing: 'up' }, motor(64))
    .place([2, 1, 2], 'create:cogwheel', { axis: 'y', ...W })
    .place(
      [2, 1, 1],
      'create:mechanical_arm',
      { ceiling: 'false' },
      nbt.compound({
        id: nbt.string('create:mechanical_arm'),
        InteractionPoints: nbt.list('compound', [armPoint('create:depot', [-1, 0, 0], 'TAKE'), armPoint('create:depot', [1, 0, 0], 'DEPOSIT')]),
        Powered: nbt.byte(1),
        ScrollValue: nbt.int(0),
      }),
    )
    .place([1, 1, 1], 'create:depot', W)
    .place([3, 1, 1], 'create:depot', W)
  return lever(fx, [2, 1, 0])
}

/** 東へ 2 ブロック投げるイジェクターと、投げる先のデポ。北のモーターで回す。西に入れたレバー */
function poweredEjectorRig(): BlueprintFixture {
  const fx = rig()
    .size([5, 3, 3])
    .place([1, 1, 0], 'create:creative_motor', { facing: 'south' }, motor(64))
    .place(
      [1, 1, 1],
      'create:weighted_ejector',
      { facing: 'east', ...W },
      nbt.compound({
        id: nbt.string('create:weighted_ejector'),
        HorizontalDistance: nbt.int(2),
        VerticalDistance: nbt.int(0),
        Powered: nbt.byte(1),
      }),
    )
    .place([3, 1, 1], 'create:depot', W)
  return lever(fx, [0, 1, 1])
}

/** シュート → スマートシュート → チェストの列。filter を渡すと、スマートシュートのフィルターにする */
function smartChuteColumn(fx: BlueprintFixture, x: number, powered: boolean, filter: string | null): BlueprintFixture {
  const be: Record<string, NbtTag> = { id: nbt.string('create:smart_chute') }
  if (filter) {
    be.Filter = stack(filter)
    be.FilterAmount = nbt.int(64)
  }
  fx.place([x, 3, 1], 'create:chute', { facing: 'down', shape: 'normal', ...W })
    .place([x, 2, 1], 'create:smart_chute', { powered: String(powered) }, nbt.compound(be))
  return chest(fx, [x, 1, 1])
}

/** 西の列：信号の入ったスマートシュート（北に入れたレバー）。東の列：フィルターが土のスマートシュート */
function smartChuteRig(): BlueprintFixture {
  const fx = rig().size([5, 5, 3])
  smartChuteColumn(fx, 1, true, null)
  lever(fx, [1, 2, 0])
  return smartChuteColumn(fx, 3, false, 'minecraft:dirt')
}

const REDSTONE_RIGS: readonly TestRig[] = [
  {
    id: 'redstone-1-arm-powered',
    issue: 281,
    title: '機械アーム：信号が入っている（Powered=true）と運ばない',
    rules: ['TP-BLOCK-ARM-POWERED', 'TP-PATH-REDSTONE'],
    build: poweredArmRig,
    ports: [input('input-arm', [1, 1, 1], 'minecraft:cobblestone')],
    steps: [
      '機械アームは西のデポから取り、東のデポに置く（アームを持って選ぶと、点が光る）。アームの北のレバーは入っている',
      '西のデポに丸石を1個置く。アームが運ばず、丸石が西のデポに残ることを見る',
      'レバーを切る。アームが丸石を東のデポに運ぶことを見る',
    ],
    appChecks: [
      `仮定に「機械アーム${SIGNAL_NOTE}」が出る`,
      '機械アーム（2, 1, 1）のプローブの「物の通り道」に「レッドストーンの信号が入っているので、物を運ばない」が出る',
      '西のデポ（1, 1, 1）のプローブの「溜まる物」が「minecraft:cobblestone 1 個/秒」。東のデポ（3, 1, 1）には何も届かない',
    ],
    watch: [
      { pos: [2, 1, 1], label: '機械アーム' },
      { pos: [1, 1, 1], label: '西のデポ' },
    ],
    check: (r) => [
      ...expectRpm(r, [2, 1, 1], -64),
      ...expectAssumption(r, `機械アーム${SIGNAL_NOTE}`),
      ...expectNote(r, [2, 1, 1], 'レッドストーンの信号が入っているので、物を運ばない'),
      ...expectSink(r, [1, 1, 1], 'minecraft:cobblestone'),
      ...expectNoArrival(r, [3, 1, 1]),
    ],
  },
  {
    id: 'redstone-2-ejector-powered',
    issue: 281,
    title: 'イジェクター：信号が入っている（Powered=true）と投げない',
    rules: ['TP-EJECTOR-POWERED', 'TP-PATH-REDSTONE'],
    build: poweredEjectorRig,
    ports: [input('input-ejector', [1, 1, 1], 'minecraft:cobblestone')],
    steps: [
      'イジェクターは東へ 2 ブロック先のデポへ投げる（スパナで見る。違えば 2 にする）。イジェクターの西のレバーは入っている',
      'イジェクターに丸石を1個載せる。投げずに、イジェクターの上に残ることを見る',
      'レバーを切る。丸石がデポへ投げられることを見る',
    ],
    appChecks: [
      `仮定に「イジェクター${SIGNAL_NOTE}」が出る`,
      'イジェクター（1, 1, 1）のプローブの「物の通り道」に「レッドストーンの信号が入っているので、物を投げない」が出て、「溜まる物」が「minecraft:cobblestone 1 個/秒」',
      'デポ（3, 1, 1）には何も届かない',
    ],
    watch: [{ pos: [1, 1, 1], label: 'イジェクター' }],
    check: (r) => [
      ...expectRpm(r, [1, 1, 1], 64),
      ...expectAssumption(r, `イジェクター${SIGNAL_NOTE}`),
      ...expectNote(r, [1, 1, 1], 'レッドストーンの信号が入っているので、物を投げない'),
      ...expectSink(r, [1, 1, 1], 'minecraft:cobblestone'),
      ...expectNoArrival(r, [3, 1, 1]),
    ],
  },
  {
    id: 'redstone-3-smart-chute',
    issue: 281,
    title: 'スマートシュート：信号が入っているか、フィルターに合わないと受け取らない',
    rules: ['TP-BLOCK-SMART-CHUTE', 'TP-PATH-REDSTONE', 'TP-FILTER'],
    build: smartChuteRig,
    ports: [
      input('input-powered', [1, 3, 1], 'minecraft:cobblestone'),
      input('input-filtered-cobblestone', [3, 3, 1], 'minecraft:cobblestone'),
      input('input-filtered-dirt', [3, 3, 1], 'minecraft:dirt'),
    ],
    steps: [
      'どちらの列も、上からシュート・スマートシュート・チェスト。西の列のスマートシュートの北のレバーは入っている。東の列のスマートシュートのフィルターは土',
      '西の列：上のシュートに丸石を1個入れる。スマートシュートが受け取らず、丸石が上のシュートに残ることを見る。レバーを切ると、下のチェストに入ることを見る',
      '東の列：上のシュートに丸石を1個入れる。スマートシュートが受け取らず、上のシュートに残ることを見る',
      '東の列：上のシュートを空にしてから、土を1個入れる。下のチェストに入ることを見る',
    ],
    appChecks: [
      `仮定に「スマートシュート${SIGNAL_NOTE}」が出る`,
      '仮定に「minecraft:cobblestone はスマートシュートのフィルターに合わないので、スマートシュートは受け取らない」が出る',
      '西の列のチェスト（1, 1, 1）には何も届かない',
      '東の列のチェスト（3, 1, 1）のプローブの「溜まる物」が「minecraft:dirt 1 個/秒」で、丸石は入らない',
    ],
    watch: [
      { pos: [1, 3, 1], label: '西の列の上のシュート' },
      { pos: [3, 3, 1], label: '東の列の上のシュート' },
      { pos: [3, 1, 1], label: '東の列のチェスト' },
    ],
    check: (r) => [
      ...expectAssumption(r, `スマートシュート${SIGNAL_NOTE}`),
      ...expectAssumption(r, 'minecraft:cobblestone はスマートシュートのフィルターに合わないので、スマートシュートは受け取らない'),
      ...expectNoArrival(r, [1, 1, 1]),
      ...expectSink(r, [3, 1, 1], 'minecraft:dirt'),
      ...(probeText(r, [3, 1, 1], '溜まる物')?.includes('minecraft:cobblestone') ? ['東の列のチェストに丸石が溜まる'] : []),
    ],
  },
]

export const ITEM_RECEIVE_RIGS: readonly TestRig[] = [...RECEIVE_RIGS, ...REDSTONE_RIGS]
