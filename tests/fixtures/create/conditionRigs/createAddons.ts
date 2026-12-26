// 試験台：Create Astral に入っているアドオン（#364）。公開の前に、Create Astral のワールドで見る。
// どれも、始めから要る物と液体が入っている。期待値は Create Astral の設定とレシピで計算したものを使う。
import { createBuiltinRegistry } from '../../../../src/calc/builtinPlugins'
import type { CalcContext, CalcResult } from '../../../../src/calc/calcPlugin'
import { runPlugins } from '../../../../src/calc/pluginRegistry'
import type { Blueprint } from '../../../../src/domain/blueprint'
import { nbt, type RawNbt } from '../../../../src/domain/nbt'
import type { BlueprintFixture } from '../../blueprintFixture'
import { expectAssumption, expectRpm, itemInput, motor, rig, type TestRig, W } from '../rigHelpers'

/** アプリと同じ組（アドオンの表つき）で計算し、Create の結果を返す */
async function runWithAddons(bp: Blueprint, ctx: CalcContext): Promise<CalcResult> {
  const [create] = await runPlugins(createBuiltinRegistry(), bp, ctx.pack, ctx.ports, 'running')
  if (create?.status !== 'ok') throw new Error('Create の計算に失敗した')
  return create.result
}

const CHEST = { facing: 'north', type: 'single', ...W }
const CHUTE = { facing: 'down', shape: 'normal', ...W }

function chest(item?: string, count = 0): RawNbt {
  const slot = item === undefined ? [] : [nbt.compound({ Slot: nbt.byte(0), id: nbt.string(item), Count: nbt.byte(count) })]
  return nbt.compound({ id: nbt.string('minecraft:chest'), Items: nbt.list('compound', slot) })
}

/** 送信機の生データ。チャンネル 3、合言葉 rig */
function transmitter(id: string): RawNbt {
  return nbt.compound({ id: nbt.string(id), ForgeData: nbt.compound({ channel: nbt.int(3), password: nbt.string('rig') }) })
}

/** 1ブロックの液体タンク。buckets は入っている量（バケツ） */
function tank(fluid: string, buckets: number): RawNbt {
  return nbt.compound({
    id: nbt.string('create:fluid_tank'),
    Size: nbt.int(1),
    Height: nbt.int(1),
    TankContent: nbt.compound({ Variant: nbt.compound({ fluid: nbt.string(fluid) }), Amount: nbt.long(BigInt(buckets * 81000)) }),
  })
}
const TANK = { bottom: 'true', top: 'true', shape: 'window', light_level: '0' }

/** 1：チェスト → シュート → 圧延機 → シュート → チェスト。圧延機はコピーのシャフトで回す */
function rollingRig(): BlueprintFixture {
  return rig()
    .size([4, 6, 3])
    .place([0, 3, 1], 'create:creative_motor', { facing: 'east' }, motor(64))
    .place([1, 3, 1], 'copycats:copycat_shaft', { axis: 'x', ...W })
    .place([2, 5, 1], 'minecraft:chest', CHEST, chest('minecraft:gold_nugget', 32))
    .place([2, 4, 1], 'create:chute', CHUTE)
    .place([2, 3, 1], 'createaddition:rolling_mill', { facing: 'east' })
    .place([2, 2, 1], 'create:chute', CHUTE)
    .place([2, 1, 1], 'minecraft:chest', CHEST, chest())
}

/** 2：離れた2つの送信機で、回転と物を送る */
function transmitterRig(): BlueprintFixture {
  const energy = 'createendertransmission:energy_transmitter'
  const item = 'createendertransmission:item_transmitter'
  return rig()
    .size([9, 4, 5])
    .place([0, 1, 1], 'create:creative_motor', { facing: 'east' }, motor(32))
    .place([1, 1, 1], energy, { facing: 'east' }, transmitter(energy))
    .place([6, 1, 1], energy, { facing: 'east' }, transmitter(energy))
    .place([7, 1, 1], 'create:stressometer', { facing: 'up', axis_along_first: 'true' })
    .place([1, 3, 3], 'minecraft:chest', CHEST, chest('minecraft:cobblestone', 32))
    .place([1, 2, 3], 'create:chute', CHUTE)
    .place([1, 1, 3], item, {}, transmitter(item))
    .place([6, 3, 3], item, {}, transmitter(item))
    .place([6, 2, 3], 'create:chute', CHUTE)
    .place([6, 1, 3], 'minecraft:chest', CHEST, chest())
}

/** 3：下のタンク（溶けたアメジスト 8 バケツ）→ 遠心分離機 → 上のタンク。横の小さい歯車で回す */
function centrifugeRig(): BlueprintFixture {
  return rig()
    .size([4, 4, 3])
    .place([1, 1, 1], 'create:creative_motor', { facing: 'up' }, motor(256))
    .place([1, 2, 1], 'create:cogwheel', { axis: 'y', ...W })
    .place([2, 1, 1], 'create:fluid_tank', TANK, tank('estrogen:molten_amethyst', 8))
    .place([2, 2, 1], 'estrogen:centrifuge', {})
    .place([2, 3, 1], 'create:fluid_tank', TANK, nbt.compound({ id: nbt.string('create:fluid_tank'), Size: nbt.int(1), Height: nbt.int(1) }))
}

/** 4：燃えているブレイズバーナー → ベイスン → 溶かすふた */
function meltingRig(): BlueprintFixture {
  const burner = nbt.compound({ id: nbt.string('create:blaze_heater'), fuelLevel: nbt.int(1), burnTimeRemaining: nbt.int(10000) })
  return rig()
    .size([3, 4, 3])
    .place([1, 1, 1], 'create:blaze_burner', { blaze: 'kindled', facing: 'south' }, burner)
    .place([1, 2, 1], 'create:basin', { facing: 'down' })
    .place([1, 3, 1], 'createbigcannons:basin_foundry_lid', {})
}

const NO_RECIPE = 'Modpack のレシピがないので、機械でできる物が分からず'

function probeHas(r: CalcResult, pos: string, text: string): string[] {
  const values = r.probes?.find((p) => p.pos.join() === pos)?.values ?? []
  return values.some((v) => String(v.value.value).includes(text)) ? [] : [`${pos} のプローブに「${text}」がない（${values.map((v) => `${v.label}=${v.value.value}`).join('／')}）`]
}

export const CREATE_ADDON_RIGS: readonly TestRig[] = [
  {
    id: 'astral-1-rolling-mill',
    issue: 364,
    title: '圧延機：回転数で決まる速さで、金の粒を金のピンに変える',
    rules: ['AD-CC-SHAFT', 'AD-CA-ROLLING'],
    build: rollingRig,
    ports: [itemInput([2, 5, 1], 'minecraft:gold_nugget', 0.5)],
    calc: runWithAddons,
    steps: [
      '圧延機が、コピーのシャフトを通して回っているかを見る（64 RPM）',
      '上のチェストの金の粒 32 個が全部なくなり、下のチェストに金のピンが 32 個そろうまでの時間を測る。アプリの計算では、およそ 40 秒',
      '下のチェストに、金の粒のまま落ちた物がないかを見る',
    ],
    watch: [{ pos: [2, 3, 1], label: '圧延機' }],
    check: (r) => [...expectRpm(r, [2, 3, 1], 64), ...expectAssumption(r, NO_RECIPE)],
  },
  {
    id: 'astral-2-ender-transmitters',
    issue: 364,
    title: '送信機：離れた送信機へ、回転と物が届く',
    rules: ['AD-ET-ENERGY', 'AD-ET-CHANNEL', 'AD-ET-ITEM'],
    build: transmitterRig,
    ports: [itemInput([1, 3, 3], 'minecraft:cobblestone', 1)],
    calc: runWithAddons,
    steps: [
      '4つの送信機を右クリックし、チャンネルが 3、合言葉が rig かを見る。違えば、同じ値を入れる',
      '東の応力計が回っているかと、回る速さを見る（32 RPM）。ゴーグルで、使っている応力を読む（送信機1つが 8 SU/RPM なので、2つで 512 SU）',
      '西のチェストの丸石 32 個が、東の下のチェストに届くかを見る',
    ],
    watch: [
      { pos: [7, 1, 1], label: '応力計' },
      { pos: [6, 1, 3], label: '東のチェスト' },
    ],
    check: (r) => [...expectRpm(r, [7, 1, 1], 32), ...probeHas(r, '6,1,3', 'minecraft:cobblestone')],
  },
  {
    id: 'astral-3-centrifuge',
    issue: 364,
    title: '遠心分離機：256 RPM のときだけ、下のタンクの液体を変えて上のタンクに入れる',
    rules: ['AD-ES-CENTRIFUGE', 'AD-ES-SPEED', 'AD-ES-FLUID'],
    build: centrifugeRig,
    calc: runWithAddons,
    steps: [
      '下のタンクに、溶けたアメジストが 8 バケツ入っているかを見る。なければ、置いたときに設計図の液体が消えている。バケツで入れる',
      '下のタンクが空になり、上のタンクに Shimmer が 8 バケツたまるまでの時間を測る。アプリの計算では、およそ 40 秒',
      'モーターを 128 RPM にして、下のタンクにもう一度入れる。液体が変わらないかを見る',
    ],
    watch: [{ pos: [2, 2, 1], label: '遠心分離機' }],
    check: (r) => expectRpm(r, [2, 2, 1], -256),
  },
  {
    id: 'astral-4-melting-lid',
    issue: 364,
    title: '溶かすふた：回転なしで、熱だけで鋳鉄を溶かす',
    rules: ['AD-BC-MELTING', 'TP-BASIN-HEAT'],
    build: meltingRig,
    ports: [itemInput([1, 2, 1], 'createbigcannons:cast_iron_ingot', 0.05)],
    calc: runWithAddons,
    steps: [
      'ブレイズバーナーが燃えているかを見る。燃えていなければ、石炭を1個入れる',
      'ふたを一度外し、ベイスンに鋳鉄のインゴットを4個入れて、ふたを戻す',
      '4個が全部溶けるまでの時間を測る。アプリの計算では、1個 9 秒なので、およそ 36 秒',
      'バーナーの火が消えたあとに1個入れる。溶けないかを見る',
    ],
    watch: [{ pos: [1, 2, 1], label: 'ベイスン' }],
    check: (r) => expectAssumption(r, NO_RECIPE),
  },
]
