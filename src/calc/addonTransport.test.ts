// アドオンを通る物・液体・熱（docs/create-addons.md。#364）。Create の通り道の計算に、本物のアドオンの表をつないで確かめる。
import { describe, expect, it } from 'vitest'
import { blueprintFixture, state, type BlueprintFixture } from '../../tests/fixtures/blueprintFixture'
import { connector, controller, drawer, shadow, type SlotSpec } from '../../tests/fixtures/extendeddrawers/edRigs'
import { nbt, type NbtCompound } from '../domain/nbt'
import type { Vec3 } from '../domain/vec3'
import { readRecipe, type ProcessingRecipe, type RecipeBook } from '../io/modpack/recipes'
import { AssumptionLog } from './assumptionLog'
import { ASTRAL_ADDITIONS_TRANSPORT, SHIMMER_TRANSPORT } from './astraladditions/aaTransport'
import { createBuiltinRegistry } from './builtinPlugins'
import type { CalcMode, CalcModpack, CalcResult } from './calcPlugin'
import { COPYCATS_KINETICS } from './copycats/copycatsKinetics'
import { AddonBlueprint } from './create/addonView'
import { heatBelow } from './create/blazeBurner'
import { loadAddonTables } from './create/createAddons'
import { traceItemPaths, type ItemPathResult } from './create/createItemPath'
import { spoutFluid } from './create/spoutDrain'
import { CREATE_ADDITION_KINETICS } from './createaddition/createAdditionKinetics'
import { BIG_CANNONS_KINETICS } from './createbigcannons/bigCannonsKinetics'
import { ENDER_TRANSMISSION_KINETICS } from './createendertransmission/enderTransmissionKinetics'
import { ESTROGEN_KINETICS } from './estrogen/estrogenKinetics'
import { chest as plainChest, chute, dsu, hopper, levitation } from '../../tests/fixtures/yttr/ytRigs'
import { lootr, reinforcedChest, trashCan } from '../../tests/fixtures/containers/ctRigs'
import { LOOTR_TRANSPORT, REINFORCED_CHESTS_TRANSPORT, TRASH_CANS_TRANSPORT } from './containers/ctTransport'
import { EXTENDED_DRAWERS_TRANSPORT } from './extendeddrawers/edTransport'
import { runPlugins } from './pluginRegistry'
import { AD_ASTRA_TRANSPORT } from './adastra/asTransport'
import { YTTR_TRANSPORT } from './yttr/ytTransport'
import type { VirtualPort } from './virtualPort'

const ADDONS = [CREATE_ADDITION_KINETICS, COPYCATS_KINETICS, ENDER_TRANSMISSION_KINETICS, ESTROGEN_KINETICS, BIG_CANNONS_KINETICS, EXTENDED_DRAWERS_TRANSPORT, REINFORCED_CHESTS_TRANSPORT, TRASH_CANS_TRANSPORT, LOOTR_TRANSPORT, ASTRAL_ADDITIONS_TRANSPORT, SHIMMER_TRANSPORT, YTTR_TRANSPORT, AD_ASTRA_TRANSPORT]

const recipe = (id: string, json: Record<string, unknown>): ProcessingRecipe => readRecipe(id, json)!
const book = (...recipes: ProcessingRecipe[]): RecipeBook => ({ recipes, scriptsChangeRecipes: false, itemTags: {} })

const port = (pos: Vec3, item: string, rate = 0.1): VirtualPort => ({
  id: pos.join(),
  pos,
  pluginId: 'create-stress',
  kind: 'item-input',
  params: { rate },
  items: { item },
})

const view = async (fx: BlueprintFixture) => new AddonBlueprint(fx.toBlueprint(), await loadAddonTables(ADDONS, fx.toBlueprint(), null))

async function trace(
  fx: BlueprintFixture,
  ports: VirtualPort[],
  speeds: Record<string, number>,
  recipes: RecipeBook | null,
): Promise<{ result: ItemPathResult; notes: string[] }> {
  const log = new AssumptionLog()
  const result = traceItemPaths(ports, { bp: await view(fx), recipes, log, rpmAt: (p) => speeds[p.join(',')] ?? null, bulkPressing: false })
  return { result, notes: log.list().map((a) => a.message) }
}

const at = (r: ItemPathResult, pos: string) => r.records.find((x) => x.pos.join(',') === pos)
const sinks = (r: ItemPathResult) => Object.fromEntries(r.records.flatMap((x) => x.sinks.map((s) => [`${x.pos.join(',')} ${s.item}`, Number(s.rate.toFixed(4))])))

async function run(fx: BlueprintFixture, recipes: RecipeBook | null, mode: CalcMode = 'saved'): Promise<CalcResult> {
  const pack: CalcModpack | null = recipes && { hasNamespace: () => true, config: async () => null, list: async () => [], recipeBook: async () => recipes }
  const [create] = await runPlugins(createBuiltinRegistry(), fx.toBlueprint(), pack, [], mode)
  if (create?.status !== 'ok') throw new Error('計算できない')
  return create.result
}
const probe = (r: CalcResult, pos: string, label = '液体の処理') =>
  r.probes?.find((p) => p.pos.join(',') === pos)?.values.find((v) => v.label === label)?.value.value

const network = (channel: number, password = ''): NbtCompound =>
  nbt.compound({ ForgeData: nbt.compound({ channel: nbt.int(channel), password: nbt.string(password) }) })
const tank = (fluid: string, amount = 81000): NbtCompound =>
  nbt.compound({ TankContent: nbt.compound({ Variant: nbt.compound({ fluid: nbt.string(fluid) }), Amount: nbt.int(amount) }) })
const EMPTY_TANK = nbt.compound({ Size: nbt.int(1) })
const pipe = (...open: string[]) =>
  Object.fromEntries(['north', 'south', 'east', 'west', 'up', 'down', 'waterlogged'].map((d) => [d, String(open.includes(d))]))
const pump = (facing: string) => ({ facing, waterlogged: 'false' })
const FUNNEL = { facing: 'east', extracting: 'true', powered: 'false', waterlogged: 'false' }

describe('Copycats+ の管（#364）', () => {
  it('[AD-CC-PIPE] コピーの管とガラスの管は、Create の管と同じに液体を通す', async () => {
    const fx = blueprintFixture({ size: [5, 1, 1] })
      .place([0, 0, 0], 'create:spout')
      .place([1, 0, 0], 'copycats:copycat_glass_fluid_pipe', { axis: 'x', alt: 'false', waterlogged: 'false' })
      .place([2, 0, 0], 'create:mechanical_pump', pump('west'))
      .place([3, 0, 0], 'copycats:copycat_fluid_pipe', pipe('east', 'west'))
      .place([4, 0, 0], 'create:fluid_tank', {}, tank('minecraft:lava'))
    const rpm = (): number => 64
    const sf = spoutFluid(await view(fx), [0, 0, 0], rpm)
    expect(sf.candidates).toEqual(['minecraft:lava'])
    expect(sf.supply['minecraft:lava']?.perTick).toBeGreaterThan(0)
    // アドオンの見方がなければ、管と分からない
    expect(spoutFluid(fx.toBlueprint(), [0, 0, 0], rpm).candidates).toEqual([])
  })
})

describe('Ender Transmission の送信機（#364）', () => {
  it('[AD-ET-ITEM] 送信機に入った物は、同じ組のどの送信機からも取り出せる', async () => {
    const fx = blueprintFixture({ size: [9, 2, 1] })
      .place([0, 1, 0], 'createendertransmission:item_transmitter', {}, network(2, 'a'))
      .place([4, 1, 0], 'createendertransmission:item_transmitter', {}, network(2, 'a'))
      .place([5, 1, 0], 'create:andesite_funnel', FUNNEL)
      .place([5, 0, 0], 'create:depot')
      .place([7, 1, 0], 'createendertransmission:item_transmitter', {}, network(3, 'a'))
      .place([8, 1, 0], 'create:andesite_funnel', FUNNEL)
      .place([8, 0, 0], 'create:depot')
    const { result } = await trace(fx, [port([0, 1, 0], 'minecraft:stone')], {}, null)
    expect(sinks(result)).toEqual({ '5,0,0 minecraft:stone': 0.1 })
  })

  it('[AD-ET-ITEM] 生データのない送信機も入れ物で、ファンネルが入れられる。取り出す所がなければ溜まる', async () => {
    const fx = blueprintFixture({ size: [3, 2, 1] })
      .place([0, 0, 0], 'createendertransmission:item_transmitter')
      .place([0, 1, 0], 'create:andesite_funnel', { ...FUNNEL, facing: 'up', extracting: 'false' })
    const { result } = await trace(fx, [port([0, 1, 0], 'minecraft:stone')], {}, null)
    expect(sinks(result)).toEqual({ '0,0,0 minecraft:stone': 0.1 })
  })

  it('[AD-ET-ITEM] ベルトのファンネルも、後ろの送信機に入れられる', async () => {
    const belt = (part: string) => ({ facing: 'east', slope: 'horizontal', part, casing: 'false', waterlogged: 'false' })
    const fx = blueprintFixture({ size: [2, 2, 2] })
      .place([0, 0, 0], 'create:belt', belt('start'))
      .place([1, 0, 0], 'create:belt', belt('end'))
      .place([1, 1, 0], 'create:andesite_belt_funnel', { facing: 'north', shape: 'pulling', powered: 'false', waterlogged: 'false' })
      .place([1, 1, 1], 'createendertransmission:item_transmitter')
    const { result } = await trace(fx, [port([0, 0, 0], 'minecraft:stone')], { '0,0,0': -32, '1,0,0': -32 }, null)
    expect(sinks(result)).toEqual({ '1,1,1 minecraft:stone': 0.1 })
  })

  /** 溶岩のタンク → ポンプ → 送信機、離れた送信機 → ポンプ → スパウト */
  const fluidRig = (send = 'east', from: NbtCompound = tank('minecraft:lava')) =>
    blueprintFixture({ size: [9, 1, 3] })
      .place([0, 0, 0], 'create:fluid_tank', {}, from)
      .place([1, 0, 0], 'create:mechanical_pump', pump(send))
      .place([2, 0, 0], 'createendertransmission:fluid_transmitter', {}, network(1))
      .place([6, 0, 0], 'createendertransmission:fluid_transmitter', {}, network(1))
      .place([7, 0, 0], 'create:mechanical_pump', pump('east'))
      .place([8, 0, 0], 'create:spout')
  const speed = (rpms: Record<string, number>) => (p: Vec3) => rpms[p.join(',')] ?? null

  it('[AD-ET-FLUID] 送信機に送った液体を、同じ組の送信機から吸える。量は入る量まで', async () => {
    const fx = await view(fluidRig())
    const slow = spoutFluid(fx, [8, 0, 0], speed({ '1,0,0': 8, '7,0,0': 128 }))
    expect(slow.candidates).toEqual(['minecraft:lava'])
    expect(slow.supply['minecraft:lava']?.perTick).toBe(4)
    const fast = spoutFluid(fx, [8, 0, 0], speed({ '1,0,0': 128, '7,0,0': 8 }))
    expect(fast.supply['minecraft:lava']?.perTick).toBe(4)
    // 送る側のポンプが止まっているか、逆向きなら、何も来ない
    expect(spoutFluid(fx, [8, 0, 0], speed({ '1,0,0': 0, '7,0,0': 8 })).candidates).toEqual([])
    expect(spoutFluid(await view(fluidRig('west')), [8, 0, 0], speed({ '1,0,0': 8, '7,0,0': 8 })).candidates).toEqual([])
    // 送る側のポンプの回転数が分からなければ、量も分からない（吸う側の量のまま）
    expect(spoutFluid(fx, [8, 0, 0], speed({ '7,0,0': 8 })).supply['minecraft:lava']?.perTick).toBe(4)
  })

  it('[AD-ET-FLUID] 薬の液体の区別も運ぶ。2つの送信機に別の液体を送るなら、名前順で最初のもの', async () => {
    const potion = nbt.compound({
      TankContent: nbt.compound({
        Variant: nbt.compound({ fluid: nbt.string('create:potion'), tag: nbt.compound({ Potion: nbt.string('minecraft:healing') }) }),
        Amount: nbt.int(81000),
      }),
    })
    const all = speed({ '1,0,0': 64, '7,0,0': 64, '1,0,2': 64 })
    const sf = spoutFluid(await view(fluidRig('east', potion)), [8, 0, 0], all)
    expect(sf.variants['create:potion']).toHaveLength(1)
    const two = fluidRig()
      .place([0, 0, 2], 'create:fluid_tank', {}, tank('minecraft:a_first'))
      .place([1, 0, 2], 'create:mechanical_pump', pump('east'))
      .place([2, 0, 2], 'createendertransmission:fluid_transmitter', {}, network(1))
    expect(spoutFluid(await view(two), [8, 0, 0], all).candidates).toEqual(['minecraft:a_first'])
  })

  it('[AD-ET-FLUID] 送信機どうしが輪になっていても終わる', async () => {
    const fx = blueprintFixture({ size: [4, 1, 1] })
      .place([0, 0, 0], 'createendertransmission:fluid_transmitter', {}, network(1))
      .place([1, 0, 0], 'create:mechanical_pump', pump('east'))
      .place([2, 0, 0], 'createendertransmission:fluid_transmitter', {}, network(1))
    expect(spoutFluid(await view(fx), [2, 0, 0], () => 64).candidates).toEqual([])
  })

  it('[AD-ET-FLUID] 送信機とスパウトで分けるとき、送信機は、吸われる分だけ受け取る。設計図の中で吸う所がなければ、受け取り続けるとする', async () => {
    /** 溶岩のタンク → ポンプ → 分かれ目 → スパウト（上）と送信機（東） */
    const split = (receiver: boolean) => {
      const fx = blueprintFixture({ size: [9, 2, 1] })
        .place([0, 0, 0], 'create:fluid_tank', {}, tank('minecraft:lava'))
        .place([1, 0, 0], 'create:mechanical_pump', pump('east'))
        .place([2, 0, 0], 'create:fluid_pipe', pipe('west', 'east', 'up'))
        .place([2, 1, 0], 'create:basin')
        .place([3, 0, 0], 'createendertransmission:fluid_transmitter', {}, network(1))
      if (receiver) {
        fx.place([5, 0, 0], 'createendertransmission:fluid_transmitter', {}, network(1))
          .place([6, 0, 0], 'create:mechanical_pump', pump('east'))
          .place([7, 0, 0], 'create:creative_fluid_tank')
      }
      return fx
    }
    const rpms = speed({ '1,0,0': 128, '6,0,0': 8 })
    const faces = ['down'] as const
    const known = spoutFluid(await view(split(true)), [2, 1, 0], rpms, faces).supply['minecraft:lava']
    expect(known).toMatchObject({ shared: false, full: true })
    const unknown = spoutFluid(await view(split(false)), [2, 1, 0], rpms, faces).supply['minecraft:lava']
    expect(unknown).toMatchObject({ shared: true, full: false })
    expect(known!.perTick).toBeGreaterThan(unknown!.perTick)
  })
})

describe('アドオンの見方（#364）', () => {
  it('機械・入れ物・管でないアドオンのブロックは、もとのまま', async () => {
    const fx = blueprintFixture({ size: [5, 1, 1] })
      .place([0, 0, 0], 'copycats:copycat_shaft', { axis: 'x' })
      .place([1, 0, 0], 'createaddition:connector', { facing: 'down', mode: 'none' })
      .place([2, 0, 0], 'createbigcannons:cannon_mount', { facing: 'north' })
      .place([3, 0, 0], 'estrogen:estrogen_pill_block')
      .place([4, 0, 0], 'createendertransmission:energy_transmitter', { facing: 'up' })
    const v = await view(fx)
    expect(v.fluidMachines).toEqual([])
    for (let x = 0; x < 5; x++) {
      expect(v.get([x, 0, 0])).toBe(v.regions[0]!.get(x, 0, 0))
      expect([v.itemMachineAt([x, 0, 0]), v.sharedParts([x, 0, 0], 'item'), v.sharedParts([x, 0, 0], 'fluid')]).toEqual([null, null, null])
    }
    expect(v.itemMachineAt([9, 9, 9])).toBeNull()
  })
})

describe('Crafts & Additions の機械（#364）', () => {
  const pin = recipe('x:pin', { type: 'createaddition:rolling', input: { item: 'minecraft:gold_nugget' }, result: { item: 'x:pin', count: 2 } })
  const mill = (facing = 'east') =>
    blueprintFixture({ size: [5, 3, 5] }).place([2, 1, 2], 'createaddition:rolling_mill', { facing, waterlogged: 'false' }, EMPTY_TANK)

  it('[AD-CA-ROLLING] 圧延機は、回転数で決まる時間で処理し、できた物を軸の横のデポへ出す', async () => {
    const go = async (facing: string, rpm: number, out: Vec3) => {
      const { result } = await trace(mill(facing).place(out, 'create:depot'), [port([2, 1, 2], 'minecraft:gold_nugget')], { '2,1,2': rpm }, book(pin))
      return { result, sinks: sinks(result) }
    }
    const x = await go('east', 64, [2, 1, 3])
    expect(x.sinks).toEqual({ '2,1,3 x:pin': 0.2 })
    // 100 tick ÷ 4 = 25 tick。次の物が入るまでの 1 tick を足して 26 tick
    expect(at(x.result, '2,1,2')).toMatchObject({ capacityPerMinute: 1200 / 26, machineName: '圧延機', machine: 'createaddition:rolling' })
    expect(x.result.line?.bottleneck?.machine).toBe('圧延機')
    expect((await go('west', -8, [2, 1, 1])).sinks).toEqual({ '2,1,1 x:pin': 0.2 })
    expect((await go('north', 64, [1, 1, 2])).sinks).toEqual({ '1,1,2 x:pin': 0.2 })
    expect((await go('south', -64, [3, 1, 2])).sinks).toEqual({ '3,1,2 x:pin': 0.2 })
    // 1.20.1 の初期値は 120 tick
    const forge = await trace(mill().dataVersion(3465).place([2, 1, 3], 'create:depot'), [port([2, 1, 2], 'minecraft:gold_nugget')], { '2,1,2': 64 }, book(pin))
    expect(at(forge.result, '2,1,2')?.capacityPerMinute).toBe(1200 / 31)
    // 反対側には出さない
    expect((await go('east', 64, [2, 1, 1])).sinks).toEqual({ '2,1,2 x:pin': 0.2 })
  })

  it('[AD-CA-ROLLING] ベルトから入り、落ちた物も拾う。止まっていれば物も止まる', async () => {
    const belt = mill()
      .place([2, 1, 0], 'create:belt', { facing: 'south', slope: 'horizontal', part: 'start', casing: 'false', waterlogged: 'false' })
      .place([2, 1, 1], 'create:belt', { facing: 'south', slope: 'horizontal', part: 'end', casing: 'false', waterlogged: 'false' })
    const moving = await trace(belt, [port([2, 1, 0], 'minecraft:gold_nugget')], { '2,1,0': 32, '2,1,1': 32, '2,1,2': 32 }, book(pin))
    expect(sinks(moving.result)).toEqual({ '2,1,2 x:pin': 0.2 })
    const drop = blueprintFixture({ size: [2, 2, 1] })
      .place([0, 1, 0], 'minecraft:chest', { facing: 'north', type: 'single', waterlogged: 'false' }, EMPTY_TANK)
      .place([1, 1, 0], 'create:andesite_funnel', FUNNEL)
      .place([1, 0, 0], 'createaddition:rolling_mill', { facing: 'east' }, EMPTY_TANK)
    expect(sinks((await trace(drop, [port([0, 1, 0], 'minecraft:gold_nugget')], { '1,0,0': 32 }, book(pin))).result)).toEqual({ '1,0,0 x:pin': 0.2 })
    const stopped = await trace(mill(), [port([2, 1, 2], 'minecraft:gold_nugget')], {}, book(pin))
    expect(at(stopped.result, '2,1,2')?.notes).toEqual(['止まっているので、物はここで止まる'])
  })

  it('[AD-CA-ROLLING] レシピがない物・Modpack がないときは、機械で止まる。合うレシピが2つ以上なら仮定に載せる', async () => {
    const speeds = { '2,1,2': 32 }
    const none = await trace(mill(), [port([2, 1, 2], 'minecraft:stone')], speeds, book(pin))
    expect(at(none.result, '2,1,2')?.noRecipe).toEqual(['minecraft:stone'])
    const noPack = await trace(mill(), [port([2, 1, 2], 'minecraft:stone')], speeds, null)
    expect(noPack.notes).toContain('圧延機のレシピが分からない')
    const two = await trace(mill(), [port([2, 1, 2], 'minecraft:gold_nugget')], speeds, book({ ...pin, id: 'x:z' }, pin))
    expect(two.notes).toContain('圧延機の材料 minecraft:gold_nugget に合うレシピが 2 つあるので、ID の名前順で最初の x:pin を使った')
  })

  it('[AD-CA-CHARGING] テスラコイルは2段下のデポの物を、ためる電気の時間で変える。レシピのない物は通す', async () => {
    const charging = (energy?: number) =>
      recipe('x:charge', { type: 'createaddition:charging', input: { item: 'x:pin', count: 1 }, result: { item: 'x:charged', count: 1 }, energy })
    const fx = blueprintFixture({ size: [1, 3, 1] })
      .place([0, 0, 0], 'create:depot')
      .place([0, 2, 0], 'createaddition:tesla_coil', { facing: 'up', powered: 'false' })
    const { result, notes } = await trace(fx, [port([0, 0, 0], 'x:pin')], {}, book(charging(5000)))
    expect(sinks(result)).toEqual({ '0,0,0 x:charged': 0.1 })
    // 5000 ÷ 2000 を切り上げて 3 tick
    expect(at(result, '0,2,0')?.capacityPerMinute).toBe(400)
    expect(notes).toContain('テスラコイルに、レシピに要る電気が足りているとした（電気が来るかは、電力の計算を見る）')
    expect(at((await trace(fx, [port([0, 0, 0], 'x:pin')], {}, book({ ...charging(), energy: undefined }))).result, '0,2,0')?.capacityPerMinute).toBe(1200)
    expect(sinks((await trace(fx, [port([0, 0, 0], 'x:other')], {}, book(charging(1)))).result)).toEqual({ '0,0,0 x:other': 0.1 })
    expect((await trace(fx, [port([0, 0, 0], 'x:pin')], {}, null)).notes).toContain('テスラコイルのレシピが分からない')
    // レシピの maxChargeRate のほうが小さければ、そちらで割る
    expect(at((await trace(fx, [port([0, 0, 0], 'x:pin')], {}, book({ ...charging(5000), maxChargeRate: 100 }))).result, '0,2,0')?.capacityPerMinute).toBe(24)
    // 上向きでなければ、物は変わらない
    const side = fx.place([0, 2, 0], 'createaddition:tesla_coil', { facing: 'down', powered: 'false' })
    const passed = await trace(side, [port([0, 0, 0], 'x:pin')], {}, book(charging(5000)))
    expect(sinks(passed.result)).toEqual({ '0,0,0 x:pin': 0.1 })
    expect(at(passed.result, '0,2,0')?.notes.join()).toContain('facing=up')
  })

  it('[AD-CA-VERSION] 1.21.1 の版の機械は計算に入れない', async () => {
    const fx = blueprintFixture({ size: [1, 1, 3], dataVersion: 3955 })
      .place([0, 0, 0], 'createaddition:rolling_mill', { facing: 'east' }, EMPTY_TANK)
      .place([0, 0, 1], 'createaddition:liquid_blaze_burner', { facing: 'east', blaze: 'none' })
    const v = await view(fx)
    expect([v.itemMachineAt([0, 0, 0]), v.fluidMachines]).toEqual([null, []])
  })

  const burner = (fuel: NbtCompound, blaze = 'kindled') =>
    blueprintFixture({ size: [2, 1, 1] }).place([0, 0, 0], 'createaddition:liquid_blaze_burner', { facing: 'east', blaze, waterlogged: 'false' }, fuel)
  const fuelNbt = (level: number, remaining: number, fluid?: NbtCompound): NbtCompound => {
    const map: Record<string, ReturnType<typeof nbt.int> | NbtCompound> = { fuelLevel: nbt.int(level), burnTimeRemaining: nbt.int(remaining) }
    const content = fluid?.value.get('TankContent')
    if (content?.type === 'compound') map.TankContent = content
    return nbt.compound(map)
  }

  it('[AD-CA-BURNER] 液体のバーナーの熱は、ブレイズバーナーと同じく、生データの燃料で決まる', () => {
    const heat = (fuel: NbtCompound, blaze?: string) => {
      const bp = burner(fuel, blaze).toBlueprint()
      return heatBelow(bp.get([0, 0, 0]), bp.blockEntityAt([0, 0, 0]))
    }
    expect(heat(fuelNbt(1, 100))).toEqual({ level: 'kindled', fuelAssumed: true })
    expect(heat(fuelNbt(0, 0))).toEqual({ level: 'smouldering', fuelAssumed: false })
    expect(heat(fuelNbt(2, 0), 'seething')).toEqual({ level: 'kindled', fuelAssumed: true })
    // 生データに燃料がなければ、保存した熱のまま
    expect(heat(nbt.compound({}))).toEqual({ level: 'kindled', fuelAssumed: false })
  })

  it('[AD-CA-BURNING] 液体のバーナーが使う液体の量を出す', async () => {
    const lava = recipe('x:lava', { type: 'createaddition:liquid_burning', input: { fluid: 'minecraft:lava', amount: 81000 }, burnTime: 6000 })
    // 100 mB で 600 tick 燃える
    expect(probe(await run(burner(fuelNbt(1, 5, tank('minecraft:lava'))), book(lava)), '0,0,0')).toBe('minecraft:lava 3.33 mB/秒')
    const two = await run(burner(fuelNbt(1, 5, tank('minecraft:lava'))), book({ ...lava, id: 'x:other', duration: 12000 }, lava))
    expect(two.assumptions.map((a) => a.message)).toContain('液体のバーナーの液体 minecraft:lava に合うレシピが 2 つあるので、ID の名前順で最初の x:lava を使った')
    // Forge の量は mB
    const forge = burner(nbt.compound({ fuelLevel: nbt.int(1), burnTimeRemaining: nbt.int(5), TankContent: nbt.compound({ FluidName: nbt.string('minecraft:lava'), Amount: nbt.int(1000) }) })).dataVersion(3465)
    expect(probe(await run(forge, book(lava)), '0,0,0')).toBe('minecraft:lava 3.33 mB/秒')
    const dud = { ...lava, duration: 0 }
    expect(probe(await run(burner(fuelNbt(1, 5, tank('minecraft:lava'))), book(dud)), '0,0,0')).toBe('minecraft:lava を使うレシピがないので動かない')
    expect(probe(await run(burner(fuelNbt(1, 5, tank('minecraft:water'))), book(lava)), '0,0,0')).toBe('minecraft:water を使うレシピがないので動かない')
    expect(probe(await run(burner(fuelNbt(1, 5)), book(lava)), '0,0,0')).toBe('タンクに液体が入らないので動かない')
    expect(probe(await run(burner(fuelNbt(1, 5, tank('minecraft:lava'))), null), '0,0,0')).toBe('Modpack を読んでいないので、レシピが分からない')
  })
})

describe('液体のバーナーの熱（#237）', () => {
  const burning = (superheated: boolean) =>
    recipe('x:lava', { type: 'createaddition:liquid_burning', input: { fluid: 'minecraft:lava', amount: 81000 }, burnTime: 6000, superheated })
  const BURNER = { facing: 'east', blaze: 'smouldering', waterlogged: 'false' }

  it('[AD-CA-BURNING] 保存した熱によらず、燃やす液体の熱でベイスンを熱する', async () => {
    const go = async (fuel: NbtCompound, superheated: boolean, needs: string) => {
      const fx = blueprintFixture({ size: [1, 4, 1] })
        .place([0, 0, 0], 'createaddition:liquid_blaze_burner', BURNER, fuel)
        .place([0, 1, 0], 'create:basin', { facing: 'down' })
        .place([0, 3, 0], 'create:mechanical_mixer')
      const mixing = recipe('x:mix', { type: 'create:mixing', ingredients: [{ item: 'x:in' }], results: [{ item: 'x:out' }], heatRequirement: needs })
      return sinks((await trace(fx, [port([0, 1, 0], 'x:in')], { '0,3,0': 64 }, book(burning(superheated), mixing))).result)
    }
    expect(await go(tank('minecraft:lava'), false, 'heated')).toEqual({ '0,1,0 x:out': 0.1 })
    expect(await go(tank('minecraft:lava'), true, 'superheated')).toEqual({ '0,1,0 x:out': 0.1 })
    // 熱が足りなければ、物はベイスンで止まる
    expect(await go(tank('minecraft:lava'), false, 'superheated')).toEqual({})
    expect(await go(EMPTY_TANK, false, 'heated')).toEqual({})
  })

  it('[AD-CA-BURNING] ボイラーも熱する。強く熱する液体なら段階が 2 になる', async () => {
    /** 高さ 8 のタンクと、東西の蒸気エンジン2つ。管は北へ、設計図の外へ続く */
    const boiler = async (superheated: boolean, fuel = tank('minecraft:lava')) => {
      const fx = blueprintFixture({ size: [7, 9, 2] }).place([3, 0, 1], 'createaddition:liquid_blaze_burner', BURNER, fuel)
      for (let y = 1; y <= 8; y++) fx.place([3, y, 1], 'create:fluid_tank', {}, y === 1 ? nbt.compound({ Size: nbt.int(1), Height: nbt.int(8) }) : undefined)
      fx.place([3, 8, 0], 'create:fluid_pipe', pipe('north', 'south'))
      for (const [facing, d] of [['east', 1], ['west', -1]] as const) {
        fx.place([3 + d, 2, 1], 'create:steam_engine', { facing, face: 'wall', waterlogged: 'false' })
        fx.place([3 + 3 * d, 2, 1], 'create:powered_shaft', { axis: 'z', waterlogged: 'false' })
      }
      const r = await run(fx, book(burning(superheated)), 'running')
      return { supply: r.summary.map((s) => `${s.label} ${s.value.value}`).join('、'), notes: r.assumptions.map((a) => a.message) }
    }
    const NOTE = '液体のバーナーの液体は、入り続けるとみなした（切れると熱が弱くなる）'
    const [weak, strong, none] = [await boiler(false), await boiler(true), await boiler(false, EMPTY_TANK)]
    expect([weak, strong, none].map((b) => b.notes.includes(NOTE))).toEqual([true, true, false])
    expect(weak.supply).toContain('供給 8,192 SU')
    expect(strong.supply).toContain('供給 16,384 SU')
    expect(none.supply).toContain('供給 0 SU')
  })
})

describe('Estrogen の遠心分離機（#364）', () => {
  const gas = recipe('x:gas', {
    type: 'estrogen:centrifuging',
    ingredients: [{ fluid: 'minecraft:lava', amount: 810 }],
    results: [{ fluid: 'x:gas', amount: 810 }],
  })
  const speed = (rpms: Record<string, number>) => (p: Vec3) => rpms[p.join(',')] ?? null
  /** 真下のタンク (1,0,0)、遠心分離機 (1,1,0)、真上のタンク (1,2,0)、そこから東のスパウトへ吸うポンプ */
  const rig = (below: NbtCompound = tank('minecraft:lava')) =>
    blueprintFixture({ size: [4, 4, 1] })
      .place([1, 0, 0], 'create:fluid_tank', {}, below)
      .place([1, 1, 0], 'estrogen:centrifuge')
      .place([1, 2, 0], 'create:fluid_tank', {}, EMPTY_TANK)
      .place([2, 2, 0], 'create:mechanical_pump', pump('east'))
      .place([3, 2, 0], 'create:spout')

  it('[AD-ES-FLUID] 真上のタンクから、できた液体を吸える。量はできる量まで', async () => {
    const extra = { book: book(gas) }
    const go = async (fx: BlueprintFixture, rpms: Record<string, number>, more: object = extra) =>
      spoutFluid(await view(fx), [3, 2, 0], speed(rpms), undefined, undefined, undefined, more).supply['x:gas']?.perTick
    // 1 tick に 10 mB を 10 mB に変える
    expect(await go(rig(), { '1,1,0': -256, '2,2,0': 128 })).toBe(10)
    // 真上のタンクと関係のない機械は見ない
    const other = rig().place([0, 0, 0], 'createaddition:liquid_blaze_burner', { facing: 'east', blaze: 'none' })
    expect(await go(other, { '1,1,0': -256, '2,2,0': 128 })).toBe(10)
    expect(await go(rig(), { '1,1,0': 128, '2,2,0': 128 })).toBeUndefined()
    // 真下のタンクへ 1 tick に 4 mB しか入らなければ、できる量も 4/10 になる
    const fed = rig(EMPTY_TANK).place([0, 0, 0], 'create:mechanical_pump', pump('east'))
    const source = blueprintFixture({ size: [5, 4, 1] })
      .place([0, 0, 0], 'create:fluid_tank', {}, tank('minecraft:lava'))
      .place([1, 0, 0], 'create:mechanical_pump', pump('east'))
      .place([2, 0, 0], 'create:fluid_tank', {}, EMPTY_TANK)
      .place([2, 1, 0], 'estrogen:centrifuge')
      .place([2, 2, 0], 'create:fluid_tank', {}, EMPTY_TANK)
      .place([3, 2, 0], 'create:mechanical_pump', pump('east'))
      .place([4, 2, 0], 'create:spout')
    const sf = spoutFluid(await view(source), [4, 2, 0], speed({ '1,0,0': 8, '2,1,0': 256, '3,2,0': 128 }), undefined, undefined, undefined, extra)
    expect(sf.supply['x:gas']?.perTick).toBeCloseTo(4)
    // 何も入らなければ、できる液体もない
    expect(await go(fed, { '0,0,0': 8, '1,1,0': 256, '2,2,0': 128 })).toBeUndefined()
  })

  it('[AD-ES-FLUID] 使う液体・できる液体の量を出す。動かなければ理由を出す', async () => {
    const motor = nbt.compound({ ScrollValue: nbt.int(256) })
    const spin = (fx: BlueprintFixture) => fx.place([0, 0, 0], 'create:creative_motor', { facing: 'up' }, motor).place([0, 1, 0], 'create:cogwheel', { axis: 'y' })
    expect(probe(await run(spin(rig()), book(gas)), '1,1,0')).toBe('minecraft:lava 200 mB/秒 → x:gas 200 mB/秒')
    // クリエイティブ流体タンクの液体も使う
    const creative = rig().place([1, 0, 0], 'create:creative_fluid_tank', {}, tank('minecraft:lava'))
    expect(probe(await run(spin(creative), book(gas)), '1,1,0')).toBe('minecraft:lava 200 mB/秒 → x:gas 200 mB/秒')
    expect(probe(await run(spin(rig()), book({ ...gas, fluidResultAmount: 81 })), '1,1,0')).toBe('レシピ x:gas は使う量とできる量が違うので、ゲームでは動かない')
    expect(probe(await run(rig(), book(gas)), '1,1,0')).toBe('256 RPM で回っていないので動かない')
    expect(probe(await run(spin(rig(EMPTY_TANK)), book(gas)), '1,1,0')).toBe('真下のタンクに液体が入らないので動かない')
    const lone = (tankAt: Vec3) => spin(blueprintFixture({ size: [2, 3, 1] }).place([1, 1, 0], 'estrogen:centrifuge').place(tankAt, 'create:fluid_tank', {}, tank('minecraft:lava')))
    expect(probe(await run(lone([1, 2, 0]), book(gas)), '1,1,0')).toBe('真下に液体タンクがないので動かない')
    expect(probe(await run(lone([1, 0, 0]), book(gas)), '1,1,0')).toBe('真上に液体タンクがないので動かない')
    const noAmount = { ...gas, fluidAmount: undefined }
    expect(probe(await run(spin(rig()), book(noAmount)), '1,1,0')).toBe('minecraft:lava を使うレシピがないので動かない')
  })
})

describe('Create Big Cannons の溶かすふた（#364）', () => {
  const melt = (over: Record<string, unknown> = {}) =>
    recipe('x:melt', {
      type: 'createbigcannons:melting',
      ingredients: [{ item: 'x:ingot' }],
      results: [{ fluid: 'x:molten', amount: 9000 }],
      processingTime: 180,
      heatRequirement: 'heated',
      ...over,
    })
  const rig = (blaze: string) =>
    blueprintFixture({ size: [1, 3, 1] })
      .place([0, 0, 0], 'create:blaze_burner', { blaze, facing: 'north', waterlogged: 'false' })
      .place([0, 1, 0], 'create:basin', { facing: 'down' })
      .place([0, 2, 0], 'createbigcannons:basin_foundry_lid')

  it('[AD-BC-MELTING] 真下のベイスンの物を、熱の条件に合えば溶かす。回転は要らない', async () => {
    const hot = await trace(rig('kindled'), [port([0, 1, 0], 'x:ingot')], {}, book(melt()))
    expect(at(hot.result, '0,1,0')).toMatchObject({ machineName: '溶かすふた' })
    expect(at(hot.result, '0,1,0')?.capacityPerMinute).toBeCloseTo(1200 / 180)
    expect(at(hot.result, '0,1,0')?.notes.join()).toContain('液体（x:molten）')
    const cold = await trace(rig('smouldering'), [port([0, 1, 0], 'x:ingot')], {}, book(melt()))
    expect(at(cold.result, '0,1,0')?.notes.join()).toContain('熱する（fading 以上）必要がある')
    const quick = await trace(rig('kindled'), [port([0, 1, 0], 'x:ingot')], {}, book(melt({ processingTime: undefined, results: [{ item: 'x:out' }] })))
    expect(at(quick.result, '0,1,0')?.capacityPerMinute).toBe(60)
    expect(sinks(quick.result)).toEqual({ '0,1,0 x:out': 0.1 })
  })

  it('[AD-BC-MELTING][TP-TAKE-FIRST] ふたの付いたベイスンからも、溶かす前の物が取り出される', async () => {
    const fx = blueprintFixture({ size: [2, 3, 1] })
      .place([0, 0, 0], 'create:blaze_burner', { blaze: 'kindled', facing: 'north', waterlogged: 'false' })
      .place([0, 1, 0], 'create:basin', { facing: 'down' })
      .place([0, 2, 0], 'createbigcannons:basin_foundry_lid')
      .place([1, 1, 0], 'create:andesite_funnel', { facing: 'east', extracting: 'true', powered: 'false' })
      .place([1, 0, 0], 'create:depot')
    const { result } = await trace(fx, [port([0, 1, 0], 'x:ingot')], {}, book(melt()))
    expect(sinks(result)).toEqual({ '1,0,0 x:ingot': 0.1 })
  })
})

describe('Extended Drawers のドロワー（#453）', () => {
  const STONE = 'minecraft:stone'
  const filter = nbt.compound({ Filter: nbt.compound({ id: nbt.string(STONE), Count: nbt.byte(1) }) })
  /** アクセスポイント（0,1,0）に入れ、つながった x=3 の口 out から取り出す。x=2 がドロワー */
  const line = (out: (fx: BlueprintFixture, pos: Vec3) => BlueprintFixture, slots: readonly SlotSpec[]) =>
    out(drawer(connector(controller(blueprintFixture({ size: [5, 2, 1] }), [0, 1, 0]), [1, 1, 0]), [2, 1, 0], 'double', slots), [3, 1, 0])
  const shadowOut = (fx: BlueprintFixture, pos: Vec3) => shadow(fx, pos, STONE)
  const pull = (fx: BlueprintFixture, id = 'andesite_funnel', data?: NbtCompound) => fx.place([4, 1, 0], `create:${id}`, FUNNEL, data).place([4, 0, 0], 'create:depot')
  const go = (fx: BlueprintFixture, item = STONE, pos: Vec3 = [0, 1, 0]) => trace(fx, [port(pos, item)], {}, null)
  const notesAt = (r: ItemPathResult, pos: string) => at(r, pos)?.notes.join() ?? ''

  it('[ED-PORTS] アクセスポイントに入った物は、つながった口のファンネルから取り出せる', async () => {
    const { result } = await go(pull(line(controller, [{ item: STONE, amount: 1 }])))
    expect(sinks(result)).toEqual({ '4,0,0 minecraft:stone': 0.1 })
    const free = await go(pull(line(controller, [])))
    expect(sinks(free.result)).toEqual({ '4,0,0 minecraft:stone': 0.1 })
    const two = await go(drawer(line(controller, []), [4, 1, 0], 'single', []))
    expect(two.notes.join()).toContain('空いた枠のある 2 台のどれに入るかは決まらない')
  })

  it('[ED-PORTS] 入る枠がない物とコネクターは、物を受け取らない', async () => {
    const full = await go(line(controller, [{ item: 'minecraft:dirt', amount: 1 }, { item: 'minecraft:sand', amount: 1 }]))
    expect(full.notes.join()).toContain('minecraft:stone の入った枠も、空いた枠もない')
    expect((await go(line(controller, []), STONE, [1, 1, 0])).notes.join()).toContain('入れ物でない')
  })

  it('[ED-FIRST] シャドウドロワーの物より先に別の物があれば、フィルターのないファンネル・シュートは取り出せない', async () => {
    const second = [{ item: 'minecraft:dirt', amount: 1 }, { item: STONE, amount: 1 }]
    expect(sinks((await go(pull(line(shadowOut, [...second].reverse())))).result)).toEqual({ '4,0,0 minecraft:stone': 0.1 })
    const stuck = await go(pull(line(shadowOut, second)))
    expect(sinks(stuck.result)).toEqual({ '0,1,0 minecraft:stone': 0.1 })
    expect(notesAt(stuck.result, '4,1,0')).toContain('minecraft:stone のフィルターを付けると取り出せる')
    expect(sinks((await go(pull(line(shadowOut, second), 'brass_funnel', filter))).result)).toEqual({ '4,0,0 minecraft:stone': 0.1 })
    const chute = await go(line(shadowOut, second).place([3, 0, 0], 'create:chute', { facing: 'down', shape: 'normal' }))
    expect(sinks(chute.result)).toEqual({ '0,1,0 minecraft:stone': 0.1 })
    const belt = await go(line(shadowOut, second).place([4, 1, 0], 'create:andesite_belt_funnel', { facing: 'east', shape: 'pushing', powered: 'false', waterlogged: 'false' }).place([4, 0, 0], 'create:depot'))
    expect(sinks(belt.result)).toEqual({ '0,1,0 minecraft:stone': 0.1 })
  })

  it('ドロワーだけの設計図では、Create の計算を動かさない', async () => {
    const statuses = await runPlugins(createBuiltinRegistry(), line(controller, []).toBlueprint(), null, [], 'saved')
    expect(statuses).toHaveLength(1)
  })
})

describe('Reinforced Chests の大きいチェスト（#456）', () => {
  it('[CT-CHEST-DOUBLE] 左の半分に入った物は、右の半分のファンネルから取り出せる', async () => {
    const chests = (type: string) => reinforcedChest(reinforcedChest(blueprintFixture({ size: [3, 2, 1] }), [0, 1, 0], 'iron', { type: 'left' }), [1, 1, 0], 'iron', { type })
    const go = (type: string) => trace(chests(type).place([2, 1, 0], 'create:andesite_funnel', FUNNEL).place([2, 0, 0], 'create:depot'), [port([0, 1, 0], 'minecraft:stone')], {}, null)
    expect(sinks((await go('right')).result)).toEqual({ '2,0,0 minecraft:stone': 0.1 })
    expect(sinks((await go('single')).result)).toEqual({ '0,1,0 minecraft:stone': 0.1 })
  })
})

describe('Trash Cans と Lootr（#470）', () => {
  const out = (fx: BlueprintFixture) => trace(fx.place([1, 1, 0], 'create:andesite_funnel', FUNNEL).place([1, 0, 0], 'create:depot'), [port([0, 1, 0], 'minecraft:stone')], {}, null)
  it('[CT-TRASH] ごみ箱に入った物は消え、ファンネルで取り出せない', async () => {
    const r = await out(trashCan(blueprintFixture({ size: [2, 2, 1] }), [0, 1, 0], 'item'))
    expect(at(r.result, '1,0,0')).toBeUndefined()
    expect(r.notes.join()).toContain('ごみ箱に入った物は消える')
  })
  it('[CT-LOOTR-FORGET] 樽からは取り出せる。残った物は消えると仮定に載せる', async () => {
    const r = await out(lootr(blueprintFixture({ size: [2, 2, 1] }), [0, 1, 0], 'lootr_barrel'))
    expect(sinks(r.result)).toEqual({ '1,0,0 minecraft:stone': 0.1 })
    expect(r.notes.join()).toContain('ワールドを読み直すと消える')
  })
})

describe('Astral Additions（#464）', () => {
  const shimmer = (id: string, item: string, count: number, more: Record<string, boolean> = {}) =>
    recipe(id, { type: 'astraladditions:shimmer_transmute', input: { item, count, ...more }, output: [{ item: `${item}_out`, count: 2 }] })
  /** 扇風機の風の中のデポ (2,0,0) に、チェストの下のファンネルから 1 個ずつ落とす */
  const dropping = (item: string, recipes: RecipeBook) =>
    trace(
      blueprintFixture()
        .place([0, 1, 0], 'create:encased_fan', { facing: 'east' })
        .place([1, 1, 0], 'kubejs:shimmer', { level: '0' })
        .place([3, 1, 0], 'kubejs:other')
        .place([3, 0, 0], 'astraladditions:jar')
        .place([2, 4, 0], 'astraladditions:jar')
        .place([2, 0, 0], 'create:depot')
        .place([2, 2, 0], 'create:andesite_funnel', { facing: 'down', extracting: 'true', powered: 'false', waterlogged: 'false' })
        .place([2, 3, 0], 'minecraft:chest', { facing: 'north', type: 'single', waterlogged: 'false' }),
      [port([2, 3, 0], item)],
      { '0,1,0': 64 },
      recipes,
    )

  it('[AA-FAN-COUNT] 1 個ずつ来る物は、5 個ちょうどのレシピに合わない。何個でもよいレシピなら変わる', async () => {
    const exact = await dropping('a:x', book(shimmer('a:5', 'a:x', 5)))
    expect(exact.result.records.flatMap((r) => r.notes)).toContain('a:x は 1 個ずつ来るので、きらめきで変えるレシピの個数に合わず、物は変わらない')
    const any = await dropping('a:x', book(shimmer('a:5', 'a:x', 5), shimmer('a:any', 'a:x', 3, { ignore_count: true })))
    expect(sinks(any.result)).toEqual({ '2,0,0 a:x_out': 0.2 })
    expect(any.notes.some((n) => n.includes('個ずつの山'))).toBe(false)
  })

  it('[AA-FAN] 合うレシピが 2 つあれば仮定に載せる。ベルトの上の物も変わる', async () => {
    const two = await dropping('a:x', book(shimmer('a:1', 'a:x', 1), shimmer('a:2', 'a:x', 1)))
    expect(two.notes.some((n) => n.includes('合うレシピが 2 つ'))).toBe(true)
    const fx = blueprintFixture().place([0, 1, 0], 'create:encased_fan', { facing: 'east' }).place([1, 1, 0], 'kubejs:shimmer', { level: '0' })
    const parts = ['start', 'middle', 'middle', 'middle', 'end']
    parts.forEach((part, i) => fx.place([2 + i, 0, 0], 'create:belt', { part, slope: 'horizontal', facing: 'east', casing: 'false', waterlogged: 'false' }))
    const speeds = Object.fromEntries([['0,1,0', 256], ...parts.map((_, i) => [`${2 + i},0,0`, -4])]) as Record<string, number>
    const belt = await trace(fx, [port([2, 0, 0], 'a:x')], speeds, book(shimmer('a:1', 'a:x', 1)))
    expect(belt.result.records.some((r) => r.recipes.length > 0)).toBe(true)
  })
})

describe('Yttr を通る物', () => {
  const H: Vec3 = [1, 3, 1]
  const dirt = 'minecraft:dirt'

  it('[YT-PORTS][YT-CHUTE-PATH] シュートに入った物は、つながった先の入れ物に届く', async () => {
    const { result } = await trace(plainChest(chute(chute(hopper(blueprintFixture(), H), [1, 2, 1], 'pass'), [1, 1, 1], 'pass'), [1, 0, 1]), [port(H, dirt)], {}, null)
    expect(sinks(result)).toEqual({ '1,0,1 minecraft:dirt': 0.1 })
  })

  it('[YT-PORTS][YT-CHUTE-MODE] 詰まったシュートと上へ運ぶシュートには入らない。外へ出た物は仮定に載せる', async () => {
    const stuck = await trace(chute(hopper(blueprintFixture(), H), [1, 2, 1], 'clogged'), [port(H, dirt)], {}, null)
    expect(JSON.stringify(stuck)).toContain('シュートの先が詰まっている')
    const blocked = await trace(chute(hopper(blueprintFixture(), H), [1, 2, 1], 'pass').place([1, 1, 1], 'minecraft:stone'), [port(H, dirt)], {}, null)
    expect(JSON.stringify(blocked)).toContain('シュートの先が詰まっている')
    const up = await trace(chute(hopper(blueprintFixture(), H), [1, 2, 1], 'levitate'), [port(H, dirt)], {}, null)
    expect(JSON.stringify(up)).toContain('浮上室からしか')
    const out = await trace(chute(hopper(blueprintFixture(), H), [1, 2, 1], 'drop'), [port(H, dirt)], {}, null)
    expect(out.notes.join()).toContain('シュートから外へ出た物（1, 1, 1）')
  })

  it('[YT-CENTRIFUGE-SIDES][YT-FILLER-SIDES] 計算していない流れを、ブロックごとに知らせる', async () => {
    const v = await view(blueprintFixture().place([0, 0, 0], 'yttr:centrifuge').place([1, 0, 0], 'yttr:can_filler'))
    expect([...v.unhandled]).toEqual([
      ['yttr:centrifuge', expect.stringContaining('横から入れた物は燃料になり、できた物は下から取り出せる')],
      ['yttr:can_filler', expect.stringContaining('できた缶の流れ')],
    ])
    expect((await YTTR_TRANSPORT.load(null, blueprintFixture().toBlueprint())).block()).toBeNull()
  })

  it('[YT-PORTS][YT-LEVITATE] 浮上室に入った物は、上の入れ物に届く', async () => {
    const fx = plainChest(levitation(hopper(blueprintFixture(), [0, 0, 1], {}, 'east'), [1, 0, 1], 'solid', {}), [1, 1, 1])
    expect(sinks((await trace(fx, [port([0, 0, 1], dirt)], {}, null)).result)).toEqual({ '1,1,1 minecraft:dirt': 0.1 })
  })

  it('[YT-PORTS][YT-DSU][YT-SSD][YT-VOID-CAULDRON] DSU には入らない。SSD には入る。大釜に入った物は消える', async () => {
    expect(JSON.stringify(await trace(dsu(hopper(blueprintFixture(), [1, 3, 1]), [1, 1, 1], {}), [port(H, dirt)], {}, null))).toContain('手でしか物を入れられない')
    const into = (id: string) => trace(hopper(blueprintFixture(), H).place([1, 2, 1], id, {}, nbt.compound({ id: nbt.string(id) })), [port(H, dirt)], {}, null)
    expect(sinks((await into('yttr:ssd')).result)).toEqual({ '1,2,1 minecraft:dirt': 0.1 })
    expect(JSON.stringify(await into('yttr:void_cauldron'))).toContain('虚無の大釜に入った物は消える')
    expect(sinks((await into('yttr:lamp')).result)).toEqual({})
    expect(JSON.stringify(await into('yttr:replicator'))).toContain('行き先は扱わない')
  })
})

describe('Ad Astra の機械に入る物', () => {
  const H: Vec3 = [1, 3, 1]
  const iron = 'minecraft:iron_ingot'
  const into = (name: string) => trace(hopper(blueprintFixture(), H).place([1, 2, 1], `ad_astra:${name}`, {}, nbt.compound({ id: nbt.string(`ad_astra:${name}`) })), [port(H, iron)], {}, null)

  it('[AS-PORTS] 圧縮機に入る。できた物の流れは計算していないと知らせる', async () => {
    const r = await into('compressor')
    expect(JSON.stringify(r)).toContain('行き先は扱わない')
    const v = await view(blueprintFixture().place([0, 0, 0], 'ad_astra:compressor').place([1, 0, 0], 'ad_astra:water_pump'))
    expect([...v.unhandled]).toEqual([['ad_astra:compressor', expect.stringContaining('できた物の流れは計算していない')]])
  })

  it('[AS-PORTS] 水ポンプ・電線・飾りのブロックには入らない', async () => {
    for (const name of ['water_pump', 'steel_cable']) expect(sinks((await into(name)).result)).toEqual({})
    const t = await AD_ASTRA_TRANSPORT.load()
    expect([t.block(), t.contact(state('ad_astra:vent')), t.contact(state('ad_astra:compressor'))]).toEqual([null, { items: false, fluids: [], solid: [] }, expect.objectContaining({ items: true, fluids: [] })])
  })
})
