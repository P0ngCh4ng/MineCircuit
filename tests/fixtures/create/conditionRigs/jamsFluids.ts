// 試験台：物が詰まる所と液体の通り道（#282・#284）。MineCircuit で開いて、問題・仮定・期待値を見る。
import type { CalcContext, CalcModpack, CalcResult } from '../../../../src/calc/calcPlugin'
import { planBeltConnection } from '../../../../src/calc/create/createBeltConnector'
import { runCreateStress } from '../../../../src/calc/create/createStressPlugin'
import type { VirtualPort } from '../../../../src/calc/virtualPort'
import { nbt, type NbtList, type RawNbt } from '../../../../src/domain/nbt'
import type { Blueprint } from '../../../../src/domain/blueprint'
import type { Vec3 } from '../../../../src/domain/vec3'
import type { BlueprintFixture } from '../../blueprintFixture'
import { expectAssumption, expectRpm, itemInput, motor, rig, type TestRig, W } from '../rigHelpers'

/** 物が止まる問題の文の頭（TP-JAM） */
const JAM = '物がここで止まり、ベルトが詰まります。'

/** 物の入口。同じ物を2か所から入れるので、ID を分ける */
function input(name: string, pos: Vec3, item: string, rate = 1): VirtualPort {
  return { ...itemInput(pos, item, rate), id: `input-${name}` }
}

/** pos のプローブの値に text を含むものがあるか */
function probeHas(r: CalcResult, pos: Vec3, text: string): boolean {
  const probe = r.probes?.find((p) => p.pos.join() === pos.join())
  return probe?.values.some((v) => String(v.value.value).includes(text)) ?? false
}

/** pos のプローブに text が出なければ、そのことを返す */
function expectProbe(r: CalcResult, pos: Vec3, text: string): string[] {
  return probeHas(r, pos, text) ? [] : [`${pos.join(',')} のプローブに「${text}」が出ない`]
}

/** 問題の文に text を含むものがあれば、そのことを返す */
function expectNoIssue(r: CalcResult, text: string): string[] {
  return r.issues.some((i) => i.message.includes(text)) ? [`問題「${text}」が出る`] : []
}

/** 仮定の文に text を含むものがあれば、そのことを返す */
function expectNoAssumption(r: CalcResult, text: string): string[] {
  return r.assumptions.some((a) => a.message.includes(text)) ? [`仮定「${text}」が出る`] : []
}

/** pos の問題の文 */
function issuesAt(r: CalcResult, pos: Vec3): string[] {
  return r.issues.filter((i) => i.pos?.join() === pos.join()).map((i) => i.message)
}

/** pos に text を含む問題がなければ、そのことを返す */
function expectIssueAt(r: CalcResult, pos: Vec3, text: string): string[] {
  return issuesAt(r, pos).some((m) => m.includes(text)) ? [] : [`${pos.join(',')} に問題「${text}」が出ない`]
}

/** 1.18 の物の NBT（ItemStack.save） */
function stack(id: string, count = 1): RawNbt {
  return nbt.compound({ id: nbt.string(id), Count: nbt.byte(count) })
}

/** 空の手（ItemStack.EMPTY.save） */
const EMPTY_STACK = stack('minecraft:air', 0)

/** 液体のタンク1つ分（SmartFluidTankBehaviour の Tanks）。Fabric の FluidStack と、表示の高さ（LerpedFloat） */
function emptyTanks(): NbtList {
  return nbt.list('compound', [
    nbt.compound({
      TankContent: nbt.compound({ Variant: nbt.compound({ fluid: nbt.string('minecraft:empty') }), Amount: nbt.long(0n) }),
      Level: nbt.compound({ Speed: nbt.float(0), Target: nbt.float(0), Value: nbt.float(0) }),
    }),
  ])
}

/** タンクが空のスパウト */
function emptySpout(): RawNbt {
  return nbt.compound({ id: nbt.string('create:spout'), Tanks: emptyTanks(), ProcessingTicks: nbt.int(-1) })
}

/** 中身のない入れ物（樽・チェスト） */
function container(id: string): RawNbt {
  return nbt.compound({ id: nbt.string(id), Items: nbt.list('compound') })
}

/** 東西につながった液体の管（ゲームが置いたときの状態） */
const PIPE_X = { north: 'false', south: 'false', east: 'true', west: 'true', up: 'false', down: 'false', ...W }

/**
 * (fromX..toX, y, z) の東へ進むベルト。北を向いたモーター (fromX, y, z+1) が西の端のシャフトを回す（回転数 32）。
 * ベルトは planBeltConnection で掛ける（画面のベルトの道具と同じ状態になる）
 */
export function eastBelt(fx: BlueprintFixture, y: number, z: number, fromX: number, toX: number): BlueprintFixture {
  fx.place([fromX, y, z + 1], 'create:creative_motor', { facing: 'north' }, motor(32))
    .place([fromX, y, z], 'create:shaft', { axis: 'z', ...W })
    .place([toX, y, z], 'create:shaft', { axis: 'z', ...W })
  const plan = planBeltConnection(fx.toBlueprint(), [fromX, y, z], [toX, y, z])
  if (plan === null || typeof plan === 'string') throw new Error(`ベルトを掛けられません：${plan}`)
  for (const s of plan.segments) fx.place(s.pos, s.after.state!, s.after.blockEntity ?? undefined)
  return fx
}

/** 水の水源 pos を、下・東・北・南のガラスで囲む（水が流れ出ないように） */
export function waterSource(fx: BlueprintFixture, pos: Vec3): BlueprintFixture {
  return fluidSource(fx, pos, 'minecraft:water')
}

/** 液体の源1つと、下・東・北・南のガラス */
export function fluidSource(fx: BlueprintFixture, [x, y, z]: Vec3, fluid: 'minecraft:water' | 'minecraft:lava'): BlueprintFixture {
  return fx
    .place([x, y, z], fluid, { level: '0' })
    .place([x, y - 1, z], 'minecraft:glass', {})
    .place([x + 1, y, z], 'minecraft:glass', {})
    .place([x, y, z - 1], 'minecraft:glass', {})
    .place([x, y, z + 1], 'minecraft:glass', {})
}

/**
 * デポ (1,0,z) の2段上のスパウト (1,2,z) と、東のポンプ (2,2,z)。pumpFacing はポンプが押す向き。
 * turning なら、ポンプの上の小歯車 (2,3,z) と、東を向いたモーター (1,3,z) で回す（ポンプは小歯車としてかみ合う）
 */
export function spoutWithPump(fx: BlueprintFixture, z: number, pumpFacing: 'west' | 'east', turning: boolean): BlueprintFixture {
  fx.place([1, 0, z], 'create:depot', W)
    .place([1, 2, z], 'create:spout', {}, emptySpout())
    .place([2, 2, z], 'create:mechanical_pump', { facing: pumpFacing, ...W })
  if (turning) fx.place([2, 3, z], 'create:cogwheel', { axis: 'x', ...W }).place([1, 3, z], 'create:creative_motor', { facing: 'east' }, motor(32))
  return fx
}

/** スパウトの下のデポに、水入りバケツが溜まるか */
function expectWaterBucket(r: CalcResult, depot: Vec3): string[] {
  return expectProbe(r, depot, 'minecraft:water_bucket')
}

const SPOUT_JAM = 'スパウトのタンクが空で、回っているポンプが管で液体を送らないので、下の物はスパウトの下で止まる'

// ---- #282 物が止まる所 ----

/** ベルト2本。北のベルト (z=1) のファンネルには信号、南のベルト (z=4) のファンネルには合わないフィルター */
function beltFunnelRig(): BlueprintFixture {
  const fx = rig().size([9, 4, 7])
  for (const z of [1, 4]) eastBelt(fx, 1, z, 1, 6).place([5, 2, z], 'minecraft:barrel', { facing: 'up', open: 'false' }, container('minecraft:barrel'))
  const funnel = (filter: string | null) =>
    nbt.compound({
      id: nbt.string('create:funnel'),
      ...(filter ? { Filter: stack(filter), FilterAmount: nbt.int(64) } : {}),
      TransferCooldown: nbt.int(0),
    })
  return fx
    .place([4, 2, 1], 'create:brass_belt_funnel', { facing: 'west', shape: 'retracted', powered: 'true', ...W }, funnel(null))
    .place([4, 3, 1], 'minecraft:redstone_block', {})
    .place([4, 2, 4], 'create:brass_belt_funnel', { facing: 'west', shape: 'retracted', powered: 'false', ...W }, funnel('minecraft:dirt'))
}

/** 手が空のデプロイヤー。北はベルト (z=1) の上、南はデポ (z=4) の上。どちらも南を向いたモーターで回す */
function deployerRig(): BlueprintFixture {
  const deployer = nbt.compound({
    id: nbt.string('create:deployer'),
    Mode: nbt.string('USE'),
    State: nbt.string('WAITING'),
    Timer: nbt.int(0),
    HeldItem: EMPTY_STACK,
    Inventory: nbt.list('compound'),
  })
  const fx = eastBelt(rig().size([7, 5, 6]), 1, 1, 1, 5)
  return fx
    .place([3, 3, 1], 'create:deployer', { facing: 'down', axis_along_first: 'false' }, deployer)
    .place([3, 3, 0], 'create:creative_motor', { facing: 'south' }, motor(32))
    .place([3, 1, 4], 'create:depot', W)
    .place([3, 3, 4], 'create:deployer', { facing: 'down', axis_along_first: 'false' }, deployer)
    .place([3, 3, 3], 'create:creative_motor', { facing: 'south' }, motor(32))
}

/** 北はデポ (1,1,1) の2段上の、タンクが空のスパウト。南はベルト (z=4) の先の、管のないアイテムドレイン (4,1,4) */
function spoutDrainRig(): BlueprintFixture {
  const fx = rig()
    .size([7, 4, 7])
    .place([1, 1, 1], 'create:depot', W)
    .place([1, 3, 1], 'create:spout', {}, emptySpout())
  return eastBelt(fx, 1, 4, 1, 3)
    .place([4, 1, 4], 'create:item_drain', {}, nbt.compound({ id: nbt.string('create:item_drain'), Tanks: emptyTanks() }))
    .place([5, 1, 4], 'create:depot', W)
}

/** 上を向いたソー (2,1,1)。フィルターは石。南を向いたモーター (2,1,0) で回す。東西にデポ */
function sawFilterRig(): BlueprintFixture {
  const saw = nbt.compound({
    id: nbt.string('create:saw'),
    Filter: stack('minecraft:stone'),
    FilterAmount: nbt.int(64),
    RecipeIndex: nbt.int(0),
  })
  return rig()
    .size([5, 3, 3])
    .place([2, 1, 0], 'create:creative_motor', { facing: 'south' }, motor(32))
    .place([2, 1, 1], 'create:mechanical_saw', { facing: 'up', axis_along_first: 'false', flipped: 'false' }, saw)
    .place([1, 1, 1], 'create:depot', W)
    .place([3, 1, 1], 'create:depot', W)
}

/** デポ (1,1,1)、1段上の引くファンネル（北向き。後ろの南にチェスト）、2段上のプレス（東を向いたモーターで回す） */
function depotFunnelRig(): BlueprintFixture {
  return rig()
    .size([3, 5, 4])
    .place([1, 1, 1], 'create:depot', W)
    .place([1, 2, 1], 'create:brass_belt_funnel', { facing: 'north', shape: 'pulling', powered: 'false', ...W }, nbt.compound({ id: nbt.string('create:funnel'), TransferCooldown: nbt.int(0) }))
    .place([1, 2, 2], 'minecraft:chest', { facing: 'north', type: 'single', ...W }, container('minecraft:chest'))
    .place([1, 3, 1], 'create:mechanical_press', { facing: 'east' })
    .place([0, 3, 1], 'create:creative_motor', { facing: 'east' }, motor(64))
}

// ---- #284 液体の通り道 ----

/** 3本の列：北 (z=1) はスパウトへ押すポンプ、真ん中 (z=4) は逆向きのポンプ、南 (z=7) は回っていないポンプ */
function pumpDirectionRig(): BlueprintFixture {
  const fx = rig().size([7, 5, 9])
  const line = (z: number, facing: 'west' | 'east', turning: boolean) =>
    waterSource(spoutWithPump(fx, z, facing, turning).place([3, 2, z], 'create:fluid_pipe', PIPE_X), [4, 2, z])
  line(1, 'west', true)
  line(4, 'east', true)
  line(7, 'west', false)
  return fx
}

/** 2本の列：北 (z=1) はポンプと水源の間に管 15 本、南 (z=4) は 16 本 */
function pumpRangeRig(near = 15): BlueprintFixture {
  const fx = rig().size([near + 7, 5, 6])
  const line = (z: number, pipes: number) => {
    spoutWithPump(fx, z, 'west', true)
    for (let i = 0; i < pipes; i++) fx.place([3 + i, 2, z], 'create:fluid_pipe', PIPE_X)
    waterSource(fx, [3 + pipes, 2, z])
  }
  line(1, near)
  line(4, near + 1)
  return fx
}

/** Create Astral の create-server.toml の `[fluids] mechanicalPumpRange`（defaultconfigs/ と、どちらのワールドも 25） */
const ASTRAL_PUMP_RANGE = 25

/** create-server.toml に `mechanicalPumpRange = 25` だけを書いた Modpack（Create Astral と同じ設定） */
const ASTRAL_PUMP_CONFIG: CalcModpack = {
  hasNamespace: (ns) => ns === 'create',
  config: async (path) => (path === 'defaultconfigs/create-server.toml' ? `[fluids]\n\tmechanicalPumpRange = ${ASTRAL_PUMP_RANGE}\n` : null),
}

/** Modpack を渡されなければ、Create Astral と同じポンプの設定で計算する */
function runWithAstralPumpRange(bp: Blueprint, ctx: CalcContext): Promise<CalcResult> {
  return runCreateStress(bp, { ...ctx, pack: ctx.pack ?? ASTRAL_PUMP_CONFIG })
}

/**
 * 3本の列：スパウト ← ポンプ ← ホースプーリー (3,2,z)。真下 (3,1,z) が水の水源。
 * 北 (z=1) のプーリーは facing=north（管の口は西の面で、ポンプとつながる。軸の口は東）。
 * 真ん中 (z=5) は facing=east（管の口は北の面で、ポンプとつながらない。軸の口は南）。
 * 南 (z=9) は北と同じ向きで、逆に回す（ホースを下ろさない）
 */
function hosePulleyRig(): BlueprintFixture {
  const fx = rig().size([6, 5, 11])
  const pulley = nbt.compound({
    id: nbt.string('create:hose_pulley'),
    Tanks: emptyTanks(),
    Offset: nbt.compound({ Speed: nbt.float(0), Target: nbt.float(0), Value: nbt.float(0) }),
  })
  const line = (z: number, facing: 'north' | 'east', motorAt: Vec3, motorFacing: 'west' | 'north', rpm: number) => {
    spoutWithPump(fx, z, 'west', true)
      .place([3, 2, z], 'create:hose_pulley', { facing }, pulley)
      .place(motorAt, 'create:creative_motor', { facing: motorFacing }, motor(rpm))
      .place([3, 1, z], 'minecraft:water', { level: '0' })
      .place([3, 0, z], 'minecraft:glass', {})
      .place([2, 1, z], 'minecraft:glass', {})
      .place([4, 1, z], 'minecraft:glass', {})
      .place([3, 1, z - 1], 'minecraft:glass', {})
      .place([3, 1, z + 1], 'minecraft:glass', {})
  }
  line(1, 'north', [4, 2, 1], 'west', -32)
  line(5, 'east', [3, 2, 6], 'north', -32)
  line(9, 'north', [4, 2, 9], 'west', 32)
  return fx
}

const BUCKET_STEP = 'スパウトの下のデポに空のバケツを1個ずつ置き、水入りバケツになるかを見る'

export const JAM_FLUID_RIGS: readonly TestRig[] = [
  {
    id: 'jam-1-belt-funnel',
    issue: 282,
    title: 'ベルトの逆を向いたファンネルが取り込めないと、物はその前で止まる',
    rules: ['TP-JAM-BELT-FUNNEL', 'TP-JAM'],
    build: beltFunnelRig,
    ports: [input('cobblestone-north', [1, 1, 1], 'minecraft:cobblestone'), input('stone-south', [1, 1, 4], 'minecraft:stone')],
    steps: [
      '北のベルトの西の端に丸石を置く。ファンネル（上にレッドストーンブロック）の前で止まり、後ろに物が溜まるかを見る',
      '南のベルトの西の端に石を置く。フィルターが土のファンネルの前で止まるかを見る',
      '南のファンネルのフィルターを外す。石が樽に入るかを見る',
      '北のレッドストーンブロックを外し、ファンネルの後ろの樽も壊す。丸石が、やはりファンネルの前で止まるかを見る',
      'ファンネルをスパナで右クリックして横（北）を向ける。物が止まらずに通り過ぎるかを見る',
    ],
    appChecks: [
      `問題に「${JAM}ベルトのファンネルにレッドストーンの信号が入っていて取り込まないので、物はファンネルの前で止まる」が、北のベルトの (4, 1, 1) に出る`,
      `問題に「${JAM}minecraft:stone はベルトのファンネルのフィルターに合わないので、物はファンネルの前で止まる」が、南のベルトの (4, 1, 4) に出る`,
      'まとめの生産ラインの行に「物が止まる所が 2 か所ある（問題を見る）」と出る',
      'ファンネルの下のベルトのプローブの「物の通り道」に同じ理由が出る。樽 (5, 2, 1)・(5, 2, 4) に物が溜まらない',
    ],
    watch: [
      { pos: [4, 1, 1], label: '北のベルト（ファンネルの下）' },
      { pos: [4, 1, 4], label: '南のベルト（ファンネルの下）' },
    ],
    check: (r) => [
      ...expectIssueAt(r, [4, 1, 1], 'ベルトのファンネルにレッドストーンの信号が入っていて取り込まない'),
      ...expectIssueAt(r, [4, 1, 4], 'minecraft:stone はベルトのファンネルのフィルターに合わない'),
    ],
  },
  {
    id: 'jam-2-deployer',
    issue: 282,
    title: '手が空のデプロイヤーの下で、物は止まる（ベルトとデポ）',
    rules: ['TP-JAM-DEPLOYER', 'TP-JAM'],
    build: deployerRig,
    ports: [input('stone-belt', [1, 1, 1], 'minecraft:stone'), input('stone-depot', [3, 1, 4], 'minecraft:stone')],
    steps: [
      '北のベルトの西の端に石を置く。デプロイヤーの下で止まり、後ろに物が溜まるかを見る',
      '南のデポに石を置く。デプロイヤーが動いたあとも、石がデポに残るかを見る',
      '北のデプロイヤーに丸石を持たせる（右クリック）。石が通り過ぎるかを見る',
      '北のデプロイヤーの手を空に戻し、スパナで叩く設定にする。石が通り過ぎるかを見る',
    ],
    appChecks: [
      `問題に「${JAM}デプロイヤーの手が空なので、下の物はデプロイヤーの下で止まる」が、(3, 3, 1) と (3, 3, 4) の2か所に出る`,
      'ベルトの東の端の先に、石が出ていかない',
    ],
    watch: [
      { pos: [3, 3, 1], label: '北のデプロイヤー' },
      { pos: [3, 3, 4], label: '南のデプロイヤー' },
    ],
    check: (r) => [
      ...expectRpm(r, [3, 3, 1], 32),
      ...expectIssueAt(r, [3, 3, 1], 'デプロイヤーの手が空なので'),
      ...expectIssueAt(r, [3, 3, 4], 'デプロイヤーの手が空なので'),
    ],
  },
  {
    id: 'jam-3-spout-drain',
    issue: 282,
    title: 'タンクが空のスパウトの下のガラス瓶と、管のないアイテムドレインのバケツは止まる',
    rules: ['TP-JAM-SPOUT', 'TP-JAM-DRAIN', 'TP-JAM'],
    build: spoutDrainRig,
    ports: [input('bottle', [1, 1, 1], 'minecraft:glass_bottle'), input('water-bucket', [1, 1, 4], 'minecraft:water_bucket')],
    beforeJam: [{ pos: [5, 1, 4], item: 'minecraft:bucket' }],
    steps: [
      '北のデポにガラス瓶を置く。スパウトが何もせず、瓶がデポに残るかを見る（スパウトにポンプも管もない）',
      '南のベルトの西の端に、水入りバケツを1個ずつ置く。1個目は空のバケツになって東のデポに出るかを見る',
      '2個目の水入りバケツが、アイテムドレインの真ん中で止まるかを見る（ドレインのタンク 1500 mB は1個目で満杯に近い。ゴーグルで量を見る）',
    ],
    appChecks: [
      `問題に「${JAM}${SPOUT_JAM}」が、スパウト (1, 3, 1) に出る`,
      `問題に「${JAM}アイテムドレインのタンク（1500 mB）から液体を抜く管がないので、タンクが満杯になると、物はドレインの真ん中で止まる（タンクが空なら、先に 1 個を処理する）」が、(4, 1, 4) に出る`,
      '東のデポ (5, 1, 4) に物が溜まらない（アプリは1個目から止まるとする。ゲームでは2個目で止まる）',
    ],
    watch: [
      { pos: [1, 3, 1], label: 'スパウト' },
      { pos: [4, 1, 4], label: 'アイテムドレイン' },
    ],
    check: (r) => [
      ...expectIssueAt(r, [1, 3, 1], SPOUT_JAM),
      ...expectIssueAt(r, [4, 1, 4], '物はドレインの真ん中で止まる（タンクが空なら、先に 1 個を処理する）'),
    ],
  },
  {
    id: 'jam-4-saw-filter',
    issue: 282,
    title: 'ソーのフィルターに合うレシピがなければ、切らずに放り出す',
    rules: ['TP-SAW-FILTER'],
    build: sawFilterRig,
    // ソーは1個 50 tick（24 個/分）なので、処理が追いつく数にする
    ports: [input('oak-log', [2, 1, 1], 'minecraft:oak_log', 0.2)],
    steps: [
      'ソーのフィルターが石になっているかを見る（違えば石を入れる）',
      'ソーの上にオークの原木を1個落とす。切られずに、そのまま東か西のデポへ放り出されるかを見る',
      'フィルターを外し、もう一度原木を落とす。樹皮を剥いだ原木になるかを見る',
    ],
    appChecks: [
      'Modpack（Create Astral）を読み込んでから開く',
      'ソー (2, 1, 1) のプローブの「物の通り道」に「minecraft:oak_log から、フィルターに合う物を作るレシピがないので、切らずにそのまま放り出す」と出る',
      '原木（minecraft:oak_log）がそのままデポに溜まる',
      'Modpack なしでは、仮定に「Modpack のレシピがないので、機械でできる物が分からず、物の通り道は機械で止まる」と出て、ソーのプローブの「レシピ」は「Modpack を読んでいないので、レシピが分からない（minecraft:oak_log）。…」になる',
    ],
    watch: [{ pos: [2, 1, 1], label: 'ソー' }],
    // Modpack なしではレシピが分からない。回っていることと、レシピが分からない仮定だけを見る
    check: (r) => [...expectRpm(r, [2, 1, 1], 32), ...expectAssumption(r, 'Modpack のレシピがないので、機械でできる物が分からず'), ...expectNoIssue(r, '処理が追いつきません')],
  },
  {
    id: 'jam-5-depot-funnel-first',
    issue: 282,
    title: 'デポの上の引くファンネルは、2段上のプレスより先に物を取る',
    rules: ['TP-DEPOT-FUNNEL-FIRST', 'TP-BLOCK-DEPOT'],
    build: depotFunnelRig,
    ports: [input('iron-ingot', [1, 1, 1], 'minecraft:iron_ingot')],
    steps: [
      'デポに鉄インゴットを1個置く。プレスが押す前に、ファンネルがインゴットをチェストに入れるかを見る（チェストの中身が鉄インゴットか）',
      'ファンネルのフィルターに鉄板を入れる。インゴットはプレスで鉄板になってから、チェストに入るかを見る',
    ],
    appChecks: [
      'チェスト (1, 2, 2) のプローブの「溜まる物」に「minecraft:iron_ingot 1 個/秒」が出る',
      'プレス (1, 3, 1) のプローブに、届く物やレシピが出ない',
      '問題が出ない',
    ],
    watch: [
      { pos: [1, 1, 1], label: 'デポ' },
      { pos: [1, 2, 2], label: 'チェスト' },
    ],
    check: (r) => [
      ...expectProbe(r, [1, 2, 2], 'minecraft:iron_ingot'),
      ...expectNoAssumption(r, '機械でできる物が分からず'),
      ...expectNoIssue(r, JAM),
    ],
  },
  {
    id: 'fluid-1-pump-direction',
    issue: 284,
    title: '水源 → 管 → ポンプ → スパウト：スパウトへ押して回っているポンプだけが水を送る',
    rules: ['TP-SPOUT-PUMP', 'TP-SPOUT-FLUID', 'TP-JAM-SPOUT'],
    build: pumpDirectionRig,
    // 32 RPM のポンプは 16 mB/tick なので、1 バケツずつ入れるスパウトは 0.32 個/秒まで（TP-SPOUT-RATE）。北の列はそれより少なく入れる
    ports: [input('bucket-1', [1, 0, 1], 'minecraft:bucket', 0.25), input('bucket-2', [1, 0, 4], 'minecraft:bucket'), input('bucket-3', [1, 0, 7], 'minecraft:bucket')],
    steps: [
      '3本の列は、北からスパウトへ押すポンプ、逆向きのポンプ、回っていないポンプ。どれも水源はガラスで囲ってある',
      `${BUCKET_STEP}。北の列だけ入り、真ん中と南の列は入らず、バケツがデポに残るかを見る`,
      '北の列のモーターの回転数を −32 にする。それでも水が入るか（回る向きで流れが変わらないか）を見る。0.5.1 で入らなくなれば、計算の規則を直す',
      '北の列のポンプを外し、管だけにする。入らなくなるかを見る',
    ],
    appChecks: [
      '北のスパウト (1, 2, 1) のプローブの「レシピ」に minecraft:water_bucket が出て、北のデポ (1, 0, 1) に minecraft:water_bucket が溜まる',
      '仮定に「スパウトのタンクが空なので、回っているポンプが管で送る minecraft:water が入るとした」が出る',
      '問題に「動力源につながっていません。回りません。（ブロック 1 個）」が、南のポンプ (2, 2, 7) に出る',
      `問題に「${JAM}${SPOUT_JAM}。管の先の minecraft:water は、回っているポンプでスパウトへ送られていない（ポンプがスパウトと逆の向きに押す）」が、真ん中のスパウト (1, 2, 4) に出る`,
      `問題に「${JAM}${SPOUT_JAM}。管の先の minecraft:water は、回っているポンプでスパウトへ送られていない（ポンプが止まっている）」が、南のスパウト (1, 2, 7) に出る`,
    ],
    watch: [
      { pos: [1, 2, 1], label: '北のスパウト' },
      { pos: [2, 2, 1], label: '北のポンプ' },
      { pos: [1, 2, 4], label: '真ん中のスパウト' },
      { pos: [1, 2, 7], label: '南のスパウト' },
    ],
    check: (r) => [
      ...expectWaterBucket(r, [1, 0, 1]),
      ...expectAssumption(r, 'スパウトのタンクが空なので、回っているポンプが管で送る minecraft:water が入るとした'),
      ...expectIssueAt(r, [1, 2, 4], '（ポンプがスパウトと逆の向きに押す）'),
      ...expectIssueAt(r, [1, 2, 7], '（ポンプが止まっている）'),
      ...(issuesAt(r, [1, 2, 1]).length > 0 ? ['北のスパウトに問題が出る'] : []),
    ],
  },
  {
    id: 'fluid-2-pump-range',
    issue: 284,
    title: 'ポンプと水源の間の管は 15 本まで（16 本では届かない）。設定の初期値 mechanicalPumpRange = 16 のとき',
    rules: ['TP-SPOUT-PUMP'],
    build: () => pumpRangeRig(),
    ports: [input('bucket-15', [1, 0, 1], 'minecraft:bucket'), input('bucket-16', [1, 0, 4], 'minecraft:bucket')],
    steps: [
      `この試験台は設定の初期値（mechanicalPumpRange = 16）の決まりを見る。Create Astral の create-server.toml は mechanicalPumpRange = ${ASTRAL_PUMP_RANGE} なので、Astral では両方の列に入る（境目は fluid-2b-pump-range-astral で見る）`,
      '北の列はポンプと水源の間に管 15 本、南の列は 16 本',
      `${BUCKET_STEP}。北の列だけ入り、南の列は入らないかを見る`,
      '南の列の管を1本外して 15 本にする（水源も1つ西へ移す）。入るようになるかを見る',
    ],
    appChecks: [
      'Modpack なし（内蔵の初期値）で開いたとき：',
      '北のスパウト (1, 2, 1) のプローブの「レシピ」に minecraft:water_bucket が出て、北のデポ (1, 0, 1) に minecraft:water_bucket が溜まる',
      `問題に「${JAM}${SPOUT_JAM}。管の先の minecraft:water は、回っているポンプでスパウトへ送られていない（ポンプから 16 ブロックより遠い）」が、南のスパウト (1, 2, 4) に出る`,
      `Create Astral の Modpack を読んで開いたとき：設定の mechanicalPumpRange = ${ASTRAL_PUMP_RANGE} を使うので、南のデポ (1, 0, 4) にも minecraft:water_bucket が溜まり、問題は出ない`,
    ],
    watch: [
      { pos: [1, 2, 1], label: '北のスパウト（管 15 本）' },
      { pos: [1, 2, 4], label: '南のスパウト（管 16 本）' },
    ],
    check: (r) => [...expectWaterBucket(r, [1, 0, 1]), ...expectIssueAt(r, [1, 2, 4], '（ポンプから 16 ブロックより遠い）')],
  },
  {
    id: 'fluid-2b-pump-range-astral',
    issue: 284,
    title: `Create Astral の設定（mechanicalPumpRange = ${ASTRAL_PUMP_RANGE}）では、ポンプと水源の間の管は ${ASTRAL_PUMP_RANGE - 1} 本まで（${ASTRAL_PUMP_RANGE} 本では届かない）`,
    rules: ['TP-SPOUT-PUMP', 'TP-CONFIG'],
    build: () => pumpRangeRig(ASTRAL_PUMP_RANGE - 1),
    calc: runWithAstralPumpRange,
    ports: [input('bucket-24', [1, 0, 1], 'minecraft:bucket'), input('bucket-25', [1, 0, 4], 'minecraft:bucket')],
    steps: [
      `Create Astral のワールドで置く（create-server.toml の [fluids] mechanicalPumpRange = ${ASTRAL_PUMP_RANGE}）`,
      `北の列はポンプと水源の間に管 ${ASTRAL_PUMP_RANGE - 1} 本、南の列は ${ASTRAL_PUMP_RANGE} 本`,
      `${BUCKET_STEP}。北の列だけ入り、南の列は入らないかを見る`,
      `南の列の管を1本外して ${ASTRAL_PUMP_RANGE - 1} 本にする（水源も1つ西へ移す）。入るようになるかを見る`,
    ],
    appChecks: [
      `Create Astral の Modpack を読んで開く（設定の mechanicalPumpRange = ${ASTRAL_PUMP_RANGE} を使う。Modpack なしでは初期値 16 になり、両方の列に問題が出る）`,
      '北のスパウト (1, 2, 1) のプローブの「レシピ」に minecraft:water_bucket が出て、北のデポ (1, 0, 1) に minecraft:water_bucket が溜まる',
      `問題に「${JAM}${SPOUT_JAM}。管の先の minecraft:water は、回っているポンプでスパウトへ送られていない（ポンプから ${ASTRAL_PUMP_RANGE} ブロックより遠い）」が、南のスパウト (1, 2, 4) に出る`,
    ],
    watch: [
      { pos: [1, 2, 1], label: `北のスパウト（管 ${ASTRAL_PUMP_RANGE - 1} 本）` },
      { pos: [1, 2, 4], label: `南のスパウト（管 ${ASTRAL_PUMP_RANGE} 本）` },
    ],
    check: (r) => [...expectWaterBucket(r, [1, 0, 1]), ...expectIssueAt(r, [1, 2, 4], `（ポンプから ${ASTRAL_PUMP_RANGE} ブロックより遠い）`)],
  },
  {
    id: 'fluid-3-hose-pulley',
    issue: 284,
    title: 'ホースプーリーの管の口は、facing の反時計回りの面だけ。ホースは回転が正のときだけ下りる',
    rules: ['TP-SPOUT-HOSE-PULLEY', 'TP-SPOUT-PUMP'],
    build: hosePulleyRig,
    ports: [input('bucket-north', [1, 0, 1], 'minecraft:bucket'), input('bucket-middle', [1, 0, 5], 'minecraft:bucket'), input('bucket-south', [1, 0, 9], 'minecraft:bucket')],
    steps: [
      '3本の列は、スパウト ← ポンプ ← ホースプーリー。プーリーの真下に水源がある。北と南のプーリーは管の口（西の面）がポンプを向き、真ん中のプーリーは管の口が北を向く。南のプーリーだけ逆に回す',
      '北のプーリーがホースを水まで下ろすのを待つ。南のプーリーは下ろさないことを見る',
      `${BUCKET_STEP}。北の列だけ入り、ほかの列は入らないかを見る`,
      '真ん中のプーリーとポンプの間に管が描かれない（つながっていない）かを見る',
    ],
    appChecks: [
      '北のスパウト (1, 2, 1) のプローブの「レシピ」に minecraft:water_bucket が出て、北のデポ (1, 0, 1) に minecraft:water_bucket が溜まる',
      `問題に「${JAM}${SPOUT_JAM}」が、真ん中のスパウト (1, 2, 5) と南のスパウト (1, 2, 9) に出る（管の先に液体が見つからないので、理由は付かない）`,
    ],
    watch: [
      { pos: [1, 2, 1], label: '北のスパウト' },
      { pos: [3, 2, 1], label: '北のホースプーリー' },
      { pos: [1, 2, 5], label: '真ん中のスパウト' },
      { pos: [1, 2, 9], label: '南のスパウト' },
    ],
    check: (r) => [...expectWaterBucket(r, [1, 0, 1]), ...expectIssueAt(r, [1, 2, 5], SPOUT_JAM), ...expectIssueAt(r, [1, 2, 9], SPOUT_JAM)],
  },
]
