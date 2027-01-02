import { describe, expect, it } from 'vitest'
import { MkBuild, NONE, PULL, PUSH, type MkOptions } from '../../../tests/fixtures/mekanism/mkBuild'
import { TEST_BOOK } from '../../../tests/fixtures/mekanism/mkRigs'
import { blueprintFixture, state } from '../../../tests/fixtures/blueprintFixture'
import { mirrorWithin, rotationAbout, transformDirection } from '../../domain/blockTransform'
import type { Blueprint } from '../../domain/blueprint'
import { nbt } from '../../domain/nbt'
import type { Vec3 } from '../../domain/vec3'
import { readRecipe, type RecipeBook } from '../../io/modpack/recipes'
import { AssumptionLog } from '../assumptionLog'
import type { CalcMode, CalcModpack } from '../calcPlugin'
import { uncalculatedReason } from '../uncalculated'
import { DEFAULT_HEIGHT, PLAINS, type Climate, type GivenItems } from './mkDevices'
import { chemicalPerRun, times } from './mkMachines'
import { MK_ITEMS_PORT, mekanismPlugin, runMekanism, transformMkBlockEntity } from './mkPlugin'
import { evaluateMk } from './mkPower'
import { MEKANISM_GENERATORS_TRANSPORT, MEKANISM_TRANSPORT, MEKANISM_UNCALCULATED } from './mkTransport'
import { loadMkValues, mkConfigPath } from './mkValues'

type Make = (b: MkBuild) => void
const build = (make: Make) => {
  const b = new MkBuild()
  make(b)
  return b.fx.toBlueprint()
}
type Files = Partial<Record<'general' | 'machine-usage' | 'machine-storage' | 'tiers' | 'generators', string>>
const packOf = (files: Files = {}, book: RecipeBook | null = TEST_BOOK): CalcModpack => ({
  hasNamespace: () => true,
  config: async (path) => Object.entries(files).find(([f]) => mkConfigPath(f as 'general') === path)?.[1] ?? null,
  ...(book ? { recipeBook: async () => book } : {}),
})

interface Options {
  readonly files?: Files
  readonly book?: RecipeBook | null
  readonly mode?: CalcMode
  readonly given?: ReadonlyMap<string, GivenItems>
  readonly climate?: Climate
}
async function evaluate(make: Make, o: Options = {}) {
  const log = new AssumptionLog()
  const values = await loadMkValues(packOf(o.files))
  const r = evaluateMk({ bp: build(make), values, book: o.book === undefined ? TEST_BOOK : o.book, mode: o.mode ?? 'saved', log, given: o.given ?? new Map(), climate: o.climate ?? PLAINS, height: DEFAULT_HEIGHT })
  const at = (pos: Vec3) => r.devices.find((d) => d.pos.join() === pos.join())!
  return { ...r, at, supplyAt: (pos: Vec3) => r.supply.get(at(pos)), assumptions: log.list().map((a) => a.message).join('\n') }
}
const AT: Vec3 = [3, 3, 3]
/** 1 台だけ置いたときの値 */
const one = async (id: string, o: MkOptions = {}, more: Options & { around?: Make } = {}) => {
  const r = await evaluate((b) => {
    b.device(AT, id, o)
    more.around?.(b)
  }, more)
  return { ...r.at(AT), assumptions: r.assumptions }
}
const run = (make: Make, ctx: object = {}) => runMekanism(build(make), { pack: packOf(), ports: [], ...ctx } as never)
const messages = async (make: Make, ctx?: object) => (await run(make, ctx)).issues.map((i) => i.message).join('\n')

const SHARD = 'minecraft:echo_shard'
const STAR = 'minecraft:nether_star'
const WORK: MkOptions = { items: { 0: [SHARD, 64] } }
const BIO: MkOptions = { fluid: ['mekanismgenerators:bioethanol', 20_000] }
const cube = (b: MkBuild, pos: Vec3, facing: MkOptions['facing'], o: MkOptions = {}, tier = 'basic') => b.device(pos, `${tier}_energy_cube`, { facing: facing!, energy: 4_000_000, ...o })

describe('設定と生データ', () => {
  it('[MK-CONFIG] Modpack の設定を使い、ない項目は内蔵の初期値を使う', async () => {
    const files = { 'machine-usage': '[usage]\n\tcrusher = "80"\n\tcombiner = "x"\n' }
    expect((await one('crusher', WORK, { files })).use).toBe(80)
    expect((await one('enrichment_chamber', WORK, { files })).use).toBe(50)
    expect((await loadMkValues(packOf(files))).notes[0]).toContain('general.toml')
    expect((await loadMkValues(null)).notes).toEqual(['Modpack がないので、Mekanism の内蔵の初期値を使った'])
  })

  it('[MK-NBT] 枠・数・電気・気体を読む。形の違う項目は、ないものとする', async () => {
    const d = await one('purification_chamber', { energy: 1234.5, gas: ['mekanism:oxygen', 210], ...WORK })
    expect([d.stored, d.use]).toEqual([1234.5, 200])
    const many = nbt.list('compound', [nbt.compound({ Slot: nbt.byte(0), SizeOverride: nbt.int(3), Item: nbt.compound({ id: nbt.string(STAR), Count: nbt.byte(1) }) }), nbt.compound({ Slot: nbt.byte(1) })])
    expect((await one('enrichment_chamber', { data: { Items: many } })).use).toBe(50)
    expect((await one('purification_chamber', { ...WORK, data: { GasTanks: nbt.list('compound', [nbt.compound({ Tank: nbt.byte(0) })]) } })).process!.found.problems).toEqual(['noChemical'])
    // 数のない物・気体は、ないものとする
    const nameless = nbt.list('compound', [nbt.compound({ Slot: nbt.byte(0), Item: nbt.compound({ id: nbt.string(STAR) }) })])
    expect((await one('enrichment_chamber', { data: { Items: nameless } })).process!.found.empty).toBe(true)
    const gas = nbt.list('compound', [nbt.compound({ stored: nbt.compound({ gasName: nbt.string('mekanism:oxygen') }) })])
    expect((await one('purification_chamber', { ...WORK, data: { GasTanks: gas } })).process!.found.problems).toEqual(['noChemical'])
    // 生データも向きもないブロック
    const bare = await run((b) => { b.fx.place([0, 0, 0], 'mekanism:crusher', {}).place([1, 0, 0], 'mekanism:basic_universal_cable', {}); b.device([2, 0, 0], 'bio_generator', { ...BIO, facing: 'west' }) })
    expect(bare.summary).toHaveLength(3)
  })

  it('[MK-AMOUNT] 倍率は小数 4 桁に丸め、答えは 4 桁で切り捨てる', () => {
    expect([times(50, 10 ** 0.25), times(0.0001, 0.5), times(1, 1.00005)]).toEqual([88.915, 0, 1.0001])
  })
})

describe('機械', () => {
  it('[MK-RUN] 200 tick で 1 回。使う電気は、動いている処理の分', async () => {
    const d = await one('crusher', WORK)
    expect([d.process!.rates.ticks, d.use, d.capacity]).toEqual([200, 50, 20_000])
    const small = await one('crusher', WORK, { files: { 'machine-storage': '[storage]\n\tcrusher = "40"\n' } })
    expect([small.use, small.process!.found.problems]).toEqual([0, ['capacity']])
  })

  it('[MK-UPGRADE] スピードとエネルギーのアップグレード。使えない種類は数えない', async () => {
    const rates = async (upgrades: MkOptions['upgrades'], id = 'crusher') => (await one(id, { ...WORK, upgrades: upgrades! })).process!.rates
    expect(await rates({ speed: 8 })).toMatchObject({ ticks: 20, power: 5000, capacity: 20_000 })
    expect(await rates({ speed: 8, energy: 8 })).toMatchObject({ ticks: 20, power: 500, capacity: 200_000 })
    expect(await rates({ speed: 4 })).toMatchObject({ ticks: 63, power: 500 })
    expect(await rates({ gas: 8 })).toMatchObject({ gas: 1 })
    expect(await rates({ gas: 8 }, 'purification_chamber')).toMatchObject({ gas: 0.1 })
    expect(await rates({ speed: 99 })).toMatchObject({ ticks: 20 })
  })

  it('[MK-SLOTS] [MK-FACTORY] 工場は、枠の組ごとに 1 つの処理をする', async () => {
    const d = await one('basic_sawing_factory', { items: { 0: [SHARD], 3: [SHARD], 6: [STAR] } })
    expect([d.use, d.capacity, d.process!.found.jobs.map((j) => j.lane.output)]).toEqual([150, 30_000, [1, 4, 7]])
    const infusing = await one('basic_infusing_factory', { items: { 0: [SHARD], 4: [SHARD], 6: ['minecraft:dragon_breath', 2] } })
    expect(infusing.process!.found.jobs).toHaveLength(2)
    expect((await one('metallurgic_infuser', { items: { 0: ['minecraft:dragon_breath', 2], 1: [SHARD] } })).use).toBe(50)
  })

  it('[MK-RECIPE-PICK] 材料の種類と数が合うレシピで動く', async () => {
    const problem = async (items: MkOptions['items'], id = 'enrichment_chamber') => (await one(id, { items: items! })).process!.found.problems
    expect(await problem({ 0: [STAR, 3] })).toEqual([])
    expect(await problem({ 0: [STAR, 2] })).toEqual(['noRecipe'])
    expect(await problem({ 0: [SHARD, 2], 1: [STAR] }, 'combiner')).toEqual([])
    expect(await problem({ 0: [SHARD, 2] }, 'combiner')).toEqual(['noRecipe'])
    expect((await one('crusher', WORK, { book: null })).process!.found.problems).toEqual(['noBook'])
    // 精錬は Minecraft のレシピ。タグの材料も読む
    expect((await one('energized_smelter', WORK)).use).toBe(50)
    const tagged = (id: string, count: number) => readRecipe(id, { type: 'mekanism:crushing', input: { ingredient: { tag: 'rigs:dust' } }, output: { item: 'minecraft:coal', count } })!
    const book: RecipeBook = { recipes: [tagged('rigs:a', 1), tagged('rigs:b', 2)], itemTags: { 'rigs:dust': [SHARD] }, scriptsChangeRecipes: false }
    expect((await one('crusher', WORK, { book })).process!.found.jobs).toMatchObject([{ recipe: { id: 'rigs:a' }, uncertain: true }])
    expect((await one('crusher', { items: { 0: [STAR] } }, { book: { ...book, itemTags: {} } })).process!.found.problems).toEqual(['noRecipe'])
    expect((await run((b) => b.device(AT, 'crusher', WORK), { pack: packOf({}, book) })).assumptions.map((a) => a.message).join()).toContain('rigs:a とみなした')
  })

  it('[MK-OUTPUT] できた物と副産物が枠に入らないと止まる', async () => {
    const problem = async (id: string, items: MkOptions['items']) => (await one(id, { items: { 0: [SHARD], ...items } })).process!.found.problems
    expect(await problem('enrichment_chamber', { 1: ['minecraft:coal', 62] })).toEqual([])
    expect(await problem('enrichment_chamber', { 1: ['minecraft:coal', 63] })).toEqual(['full'])
    expect(await problem('enrichment_chamber', { 1: ['minecraft:stone', 1] })).toEqual(['full'])
    expect(await problem('precision_sawmill', { 2: ['minecraft:stone', 1] })).toEqual(['full'])
  })

  it('[MK-CHEMICAL] 気体と注入物は、入れ物か、変わる物から取る', async () => {
    const problem = async (id: string, o: MkOptions, mode: CalcMode = 'saved') => (await one(id, o, { mode })).process!.found
    expect((await problem('purification_chamber', WORK)).problems).toEqual(['noChemical'])
    expect(await problem('purification_chamber', WORK, 'running')).toMatchObject({ problems: [], supplied: true })
    expect((await problem('purification_chamber', { items: { 0: [SHARD], 1: ['minecraft:dragon_breath', 1] } })).problems).toEqual([])
    expect((await problem('purification_chamber', { items: { 0: [SHARD], 1: ['minecraft:dragon_breath', 1] }, gas: ['mekanism:hydrogen', 1] })).problems).toEqual(['noChemical'])
    for (const gas of ['mekanism:water_vapor', 'mekanism:steam']) expect((await problem('chemical_injection_chamber', { items: { 0: [STAR] }, gas: [gas, 9] })).problems).toEqual([])
    expect((await problem('chemical_injection_chamber', { items: { 0: [STAR] }, gas: ['mekanism:oxygen', 9] })).problems).toEqual(['noChemical'])
    // 中身の分からないタグには、同じ名前の気体だけが入るとみなす
    const tagged = readRecipe('rigs:tag', { type: 'mekanism:purifying', itemInput: { ingredient: { item: SHARD } }, chemicalInput: { tag: 'rigs:gas', amount: 1 }, output: { item: 'minecraft:coal' } })!
    expect((await one('purification_chamber', { ...WORK, gas: ['mekanism:oxygen', 9] }, { book: { ...TEST_BOOK, recipes: [tagged] } })).process!.found.problems).toEqual(['noChemical'])
  })

  it('[MK-GAS-USE] 1 回に使う量。浄化と注入は平均で、アップグレードで変わる', async () => {
    const per = async (id: string, o: MkOptions) => {
      const { machine, rates, found } = (await one(id, o)).process!
      return chemicalPerRun(machine, found.jobs[0]!.recipe, rates)
    }
    expect(await per('osmium_compressor', { ...WORK, gas: ['mekanism:oxygen', 9], upgrades: { speed: 8 } })).toBe(200)
    expect(await per('purification_chamber', { ...WORK, gas: ['mekanism:oxygen', 9], upgrades: { speed: 8 } })).toBe(2000)
    expect(await per('purification_chamber', { ...WORK, gas: ['mekanism:oxygen', 9], upgrades: { gas: 8 } })).toBe(20)
    expect(await per('metallurgic_infuser', { items: { 1: [SHARD] }, infusion: ['mekanism:redstone', 10] })).toBe(10)
    expect(await per('crusher', WORK)).toBeNull()
  })

  it('[MK-OTHER] ほかの機械は、動いているときの量だけを出す', async () => {
    expect(await one('chemical_washer', { upgrades: { energy: 8 } })).toMatchObject({ use: 0, unknownUse: 20 })
    expect(await one('electrolytic_separator')).toMatchObject({ unknownUse: 400, more: true })
    const heater = nbt.list('compound', [nbt.compound({ Container: nbt.byte(0), energyUsage: nbt.string('250') })])
    expect(await one('resistive_heater', { data: { EnergyContainers: heater } })).toMatchObject({ unknownUse: 250, capacity: 100_000, input: ['east', 'west'] })
    expect(await one('resistive_heater')).toMatchObject({ unknownUse: 100 })
    expect(await one('chemical_washer', { control: 1 })).toMatchObject({ unknownUse: 0 })
  })

  it('[MK-REDSTONE] 赤石の設定で止まる', async () => {
    // 使う量だけを出す機械も、止まっていれば使わない
    const liquifier = await one('nutritional_liquifier')
    expect([liquifier.unknownUse, liquifier.input.length]).toEqual([200, 6])
    expect((await one('nutritional_liquifier', { control: 1 })).unknownUse).toBe(0)
    const block: Make = (b) => b.block([3, 4, 3], 'minecraft:redstone_block')
    const on = async (control: number, around?: Make) => (await one('crusher', { ...WORK, control }, around ? { around } : {})).use > 0
    expect([await on(0), await on(1), await on(1, block), await on(2), await on(2, block), await on(3, block)]).toEqual([true, false, true, true, false, false])
  })
})

describe('電気の口', () => {
  it('[MK-SIDES] 面の設定は、正面から見た向きで決まる', async () => {
    const only = (i: number) => ({ front: 0, left: 0, right: 0, back: 0, top: 0, bottom: 0, ...{ [['front', 'left', 'right', 'back', 'top', 'bottom'][i]!]: 1 } })
    const face = async (facing: MkOptions['facing'], i: number, id = 'crusher') => (await one(id, { facing: facing!, sides: only(i) })).input.join()
    expect(await Promise.all([0, 1, 2, 3, 4, 5].map((i) => face('east', i)))).toEqual(['east', 'south', 'north', 'west', 'up', 'down'])
    expect(await Promise.all([0, 1, 2, 3, 4, 5].map((i) => face('up', i, 'basic_energy_cube')))).toEqual(['up', 'east', 'west', 'down', 'south', 'north'])
    expect(await Promise.all([4, 5].map((i) => face('down', i, 'basic_energy_cube')))).toEqual(['north', 'south'])
    // 機械が使えるのは「入力」だけ
    expect((await one('crusher', { sides: { front: 7, back: 2 } })).input).toHaveLength(4)
  })

  it('[MK-CUBE] [MK-EJECT] キューブは前から出し、ほかの面で受ける。クリエイティブは減らない', async () => {
    const d = await one('basic_energy_cube', { facing: 'up', energy: 5 })
    expect([d.eject, d.input.length, d.ejectRate, d.capacity]).toEqual([['up'], 5, 4000, 4_000_000])
    expect(await one('basic_energy_cube', { facing: 'up', ejects: false })).toMatchObject({ eject: [], pull: ['up'] })
    expect(await one('creative_energy_cube', { energy: 700 })).toMatchObject({ make: 700, ejectRate: Infinity, capacity: Infinity })
    expect((await one('basic_energy_cube', { sides: { front: 7 } })).input).toHaveLength(6)
  })

  it('[MK-MINER-PORT] 採掘機の左右の口は、外枠の外側にある', async () => {
    const supply = async (x: number, y = 3, d: 'west' | 'up' = 'west') => (await evaluate((b) => cube(b.device(AT, 'digital_miner', { facing: 'north' }), [x, y, 3], d))).supplyAt(AT)
    expect([await supply(5), await supply(4), await supply(3, 2, 'up')]).toEqual(['enough', 'unreachable', 'enough'])
    expect((await evaluate((b) => cube(b.device(AT, 'digital_miner').cable([5, 3, 3]), [6, 3, 3], 'west'))).supplyAt(AT)).toBe('enough')
  })

  it('[MK-PORTS] 物と液体の口。物の行き先は計算しない', async () => {
    const [mek, gen] = [await MEKANISM_TRANSPORT.load(), await MEKANISM_GENERATORS_TRANSPORT.load()]
    const port = (id: string) => (id.startsWith('mekanismgenerators') ? gen : mek).contact(state(id))
    expect(port('mekanism:crusher[facing=north,active=false]')).toMatchObject({ items: true })
    expect(port('mekanism:nutritional_liquifier[facing=north,active=false]')).toBeTruthy()
    expect(port('mekanism:electric_pump[facing=north]')).toBeTruthy()
    expect(port('mekanismgenerators:bio_generator[facing=north]')).toBeTruthy()
    expect(port('mekanism:steel_casing')?.items ?? false).toBe(false)
    expect(port('mekanism:oxygen')).toMatchObject({ fluidBlock: 'mekanism:oxygen' })
    expect(port('mekanism:basic_mechanical_pipe')).toMatchObject({ items: false, fluids: expect.arrayContaining(['up', 'north']) })
    expect(uncalculatedReason([MEKANISM_UNCALCULATED], 'mekanism', 'logistical_sorter')).toContain('仕分け')
  })
})

describe('ケーブルと流れ', () => {
  const line = (o: { tier?: string; sides?: Parameters<MkBuild['cable']>[2]; cube?: MkOptions; redstone?: boolean; cubeTier?: string } = {}): Make => (b) =>
    cube(b, [0, 0, 0], 'east', o.cube, o.cubeTier).cable([1, 0, 0], o.tier, o.sides, o.redstone).device([2, 0, 0], 'purification_chamber', { ...WORK, gas: ['mekanism:oxygen', 210], upgrades: { speed: 8 } })
  const M: Vec3 = [2, 0, 0]

  it('[MK-CABLE-NET] [MK-CABLE-RATE] つながったケーブルは 1 つの網。上限は容量の合計', async () => {
    const r = await evaluate((b) => b.line([0, 0, 0], 0, 3).cable([3, 0, 0], 'advanced').cable([5, 0, 0]))
    expect(r.networks.flatMap((n) => n.cables).map((c) => [c.cells.length, c.capacity])).toEqual([[4, 152_000], [1, 8000]])
    // 1 tick に 20000 使う機械に、8000 の網では足りない
    expect((await evaluate(line({ cubeTier: 'elite' }))).supplyAt(M)).toBe('short')
    expect((await evaluate(line({ cubeTier: 'elite', tier: 'advanced' }))).supplyAt(M)).toBe('battery')
  })

  it('[MK-CABLE-SIDE] 送る・引き出す・つながないの設定', async () => {
    const supply = async (sides: Parameters<MkBuild['cable']>[2]) => (await evaluate(line({ sides, cubeTier: 'elite', tier: 'advanced' }))).supplyAt(M)
    expect([await supply({ west: PUSH }), await supply({ west: PULL }), await supply({ west: NONE })]).toEqual(['unreachable', 'battery', 'unreachable'])
    expect([await supply({ east: PUSH }), await supply({ east: PULL }), await supply({ east: NONE })]).toEqual(['battery', 'noSource', 'noSource'])
  })

  it('[MK-PULL] 引き出す面は、自動の搬出が切ってあっても、上限を超えて取り出す', async () => {
    expect((await evaluate(line({ tier: 'advanced', cube: { ejects: false } }))).supplyAt(M)).toBe('unreachable')
    expect((await evaluate(line({ tier: 'advanced', cube: { ejects: false }, sides: { west: PULL } }))).supplyAt(M)).toBe('battery')
    expect((await evaluate(line({ tier: 'advanced' }))).supplyAt(M)).toBe('short')
  })

  it('[MK-CABLE-REDSTONE] 赤石に反応するケーブルは、信号があると切れる', async () => {
    const r = await evaluate((b) => {
      line({ redstone: true, cubeTier: 'elite', tier: 'advanced' })(b)
      b.block([1, 1, 0], 'minecraft:redstone_block')
    })
    expect(r.supplyAt(M)).toBe('noSource')
    expect((await evaluate(line({ redstone: true, cubeTier: 'elite', tier: 'advanced' }))).supplyAt(M)).toBe('battery')
  })

  const gens = (n: number, machines: number, more?: Make): Make => (b) => {
    b.line([0, 1, 1], 0, 8)
    for (let i = 0; i < n; i++) b.device([i, 1, 2], 'bio_generator', BIO)
    for (let i = 0; i < machines; i++) b.device([i, 1, 0], 'basic_crushing_factory', { items: { 0: [SHARD], 2: [SHARD], 4: [SHARD] } })
    more?.(b)
  }

  it('[MK-FLOW] 作る量で足りるか、ためた電気で足りるか、足りないかを分ける', async () => {
    expect((await evaluate(gens(1, 2))).supplyAt([0, 1, 0])).toBe('enough')
    expect((await evaluate(gens(1, 3))).supplyAt([0, 1, 0])).toBe('short')
    // ためるだけでなく、電気を出せるキューブ
    expect((await evaluate(gens(1, 3, (b) => cube(b, [7, 1, 2], 'north', { sides: { front: 4, left: 0, right: 0, back: 0, top: 0, bottom: 0 } })))).supplyAt([0, 1, 0])).toBe('battery')
    expect((await evaluate((b) => b.device([0, 0, 0], 'crusher', WORK))).supplyAt([0, 0, 0])).toBe('noSource')
    // ケーブルの中の電気だけで動く
    const inCable = await evaluate((b) => { b.device([0, 0, 0], 'crusher', WORK); b.fx.place([1, 0, 0], 'mekanism:basic_universal_cable', {}, nbt.compound({ energy: nbt.string('900') })) })
    expect(inCable.supplyAt([0, 0, 0])).toBe('battery')
  })

  it('[MK-FLOW-ORDER] 合計は足りても、受け取り方で届かないことがある', async () => {
    // 左の発電機は 2 つの機械に、右の発電機は 1 つだけに触れる
    const r = await evaluate((b) =>
      b.device([1, 0, 0], 'bio_generator', { ...BIO, facing: 'south' }).cable([1, 0, 1]).device([0, 0, 1], 'advanced_crushing_factory', { items: { 0: [SHARD], 2: [SHARD], 4: [SHARD], 6: [SHARD], 8: [SHARD] } })
        .device([2, 0, 1], 'advanced_crushing_factory', { items: { 0: [SHARD], 2: [SHARD], 4: [SHARD], 6: [SHARD], 8: [SHARD] } }).device([3, 0, 1], 'bio_generator', { ...BIO, facing: 'west' }),
    )
    expect([r.supplyAt([0, 0, 1]), r.supplyAt([2, 0, 1])]).toEqual(['tight', 'enough'])
  })

  it('[MK-FILLING] ためるだけのキューブは、満ちるまで機械と等しく電気を受け取る', async () => {
    const side: Make = (b) => b.device([7, 1, 0], 'basic_energy_cube', { facing: 'up' })
    expect((await evaluate(gens(1, 2, side))).supplyAt([0, 1, 0])).toBe('filling')
    // 分けても足りる
    expect((await evaluate(gens(2, 2, side))).supplyAt([0, 1, 0])).toBe('enough')
    // 満ちたキューブは受け取らない
    expect((await evaluate(gens(1, 2, (b) => b.device([7, 1, 0], 'basic_energy_cube', { facing: 'up', energy: 4_000_000 })))).supplyAt([0, 1, 0])).toBe('enough')
    expect((await evaluate(gens(0, 1, (b) => { side(b); cube(b, [7, 1, 2], 'north') }))).supplyAt([0, 1, 0])).toBe('filling')
  })

  it('[MK-OUTSIDE] 量の分からない電気の口につながった網は、足りるとみなす', async () => {
    const r = await evaluate((b) => b.device([0, 0, 0], 'crusher', WORK).cable([1, 0, 0]).block([2, 0, 0], 'mekanism:laser_amplifier'))
    expect([r.supplyAt([0, 0, 0]), r.assumptions.includes('作る量の分からない')]).toEqual(['enough', true])
    expect((await evaluate((b) => b.device([0, 0, 0], 'crusher', WORK).cable([1, 0, 0]).block([2, 0, 0], 'mekanism:steel_casing'))).supplyAt([0, 0, 0])).toBe('noSource')
    const other = await evaluate((b) => {
      b.device([0, 0, 0], 'crusher', WORK).cable([1, 0, 0])
      b.fx.place([2, 0, 0], 'powah:energy_cell_basic', {}, nbt.compound({}))
    })
    expect(other.supplyAt([0, 0, 0])).toBe('enough')
  })
})

describe('発電機', () => {
  const VOID: Climate = { temperature: 0.5, downfall: 0.5, rains: false }

  it('[MK-GEN-OUT] 出す面と、出す量の上限（作る量の 2 倍）', async () => {
    expect(await one('wind_generator', { facing: 'east' })).toMatchObject({ eject: ['east', 'down'], ejectRate: 960 })
    expect(await one('bio_generator', { ...BIO, control: 1 })).toMatchObject({ eject: [], pull: ['north'], make: 0, paused: true })
  })

  it('[MK-SOLAR] [MK-CLIMATE] 太陽光は、気温と湿度で変わる', async () => {
    expect((await one('solar_generator')).make).toBeCloseTo(44, 6)
    expect((await one('solar_generator', {}, { climate: VOID })).make).toBeCloseTo(54.5, 6)
    expect((await one('advanced_solar_generator', {}, { climate: VOID })).make).toBeCloseTo(327, 6)
  })

  it('[MK-SKY] 空が見えない所では作らない。ガラスは通す', async () => {
    const roof = (id: string, y: number): { around: Make } => ({ around: (b) => b.block([3, y, 3], id) })
    expect(await one('solar_generator', {}, roof('minecraft:stone', 6))).toMatchObject({ make: 0, idle: 'sky' })
    expect((await one('solar_generator', {}, roof('minecraft:glass', 6))).make).toBeGreaterThan(0)
    expect(await one('solar_generator', { props: { fluid_logged: 'water' } })).toMatchObject({ idle: 'sky' })
    const some = (n: number) => one('advanced_solar_generator', {}, { climate: VOID, around: (b) => [2, 3, 4].flatMap((x) => [2, 3, 4].map((z): Vec3 => [x, 7, z])).slice(0, n).forEach((p) => b.block(p, 'minecraft:stone')) })
    expect([(await some(4)).make, (await some(5)).make]).toEqual([181.6812, 0])
  })

  it('[MK-WIND] 風力は、高いほど多い', async () => {
    expect((await one('wind_generator')).make).toBeCloseTo(60 + (420 * (71 - 24)) / (384 - 24), 6)
    expect(await one('wind_generator', {}, { around: (b) => b.block([3, 9, 3], 'minecraft:stone') })).toMatchObject({ make: 0, idle: 'sky' })
  })

  it('[MK-BIO] 燃料があれば決まった量を作る', async () => {
    expect((await one('bio_generator', BIO)).make).toBe(350)
    expect(await one('bio_generator')).toMatchObject({ make: 0, idle: 'fuel' })
    expect((await one('bio_generator', {}, { mode: 'running' })).make).toBe(350)
  })

  it('[MK-HEAT] 熱は、燃やす溶岩と、隣の溶岩で作る', async () => {
    const LAVA: MkOptions = { fluid: ['minecraft:lava', 1000] }
    expect((await one('heat_generator', LAVA, { climate: VOID })).make).toBeCloseTo(113.5947, 3)
    const both = await one('heat_generator', LAVA, { climate: VOID, around: (b) => b.block([3, 2, 3], 'minecraft:lava', { level: '0' }) })
    expect(both.make).toBeCloseTo(138.3058, 3)
    expect(both.ejectRate).toBe(1020)
    expect(await one('heat_generator')).toMatchObject({ make: 0, idle: 'fuel' })
    expect((await one('heat_generator', { props: { fluid_logged: 'lava' } })).make).toBeGreaterThan(0)
  })

  it('[MK-GAS-BURN] 気体は、中の量に比べて燃やす', async () => {
    expect((await one('gas_burning_generator', { gas: ['mekanism:hydrogen', 18_000] })).make).toBe(51_200)
    expect((await one('gas_burning_generator', { gas: ['mekanism:hydrogen', 100] })).make).toBe(400)
    expect((await one('gas_burning_generator', { gas: ['mekanism:ethene', 18_000] })).make).toBe(705 * 256)
    expect(await one('gas_burning_generator', { gas: ['mekanism:oxygen', 100] })).toMatchObject({ make: 0, idle: 'fuel' })
    expect(await one('gas_burning_generator')).toMatchObject({ make: 0 })
    expect((await one('gas_burning_generator', {}, { mode: 'running' })).make).toBe(51_200)
  })
})

describe('プラグイン', () => {
  it('Mekanism の電気のブロックがある設計図だけを計算する', () => {
    const { supports } = mekanismPlugin()
    expect([supports(build((b) => b.device([0, 0, 0], 'crusher')), null), supports(build((b) => b.block([0, 0, 0], 'mekanism:steel_casing')), null), supports(build((b) => b.block([0, 0, 0], 'minecraft:stone')), null)]).toEqual([true, false, false])
  })

  it('まとめ・注意・ブロックごとの値を出す', async () => {
    const r = await run((b) => {
      b.device([1, 0, 0], 'bio_generator', { ...BIO, facing: 'south' }).line([0, 0, 1], 0, 5)
      b.device([0, 0, 2], 'basic_purifying_factory', { ...WORK, gas: ['mekanism:oxygen', 210] }).device([1, 0, 2], 'precision_sawmill', WORK).device([2, 0, 2], 'chemical_washer').device([3, 0, 2], 'laser')
      b.device([4, 0, 2], 'combiner')
    })
    expect(r.summary[0]!.value.value).toBe('350 J/t')
    expect(r.summary[2]!.value.value).toContain('ほかの機械が動くと')
    const at = (pos: Vec3) => r.probes!.find((p) => p.pos.join() === pos.join())!.values.map((v) => `${v.label}:${v.value.value}`)
    expect(at([0, 0, 2])).toEqual(expect.arrayContaining(['1 回の時間:10 秒', '動いている処理:1 / 3', 'できる物:minecraft:coal 3 個', '1 回に使う気体・注入物:mekanism:oxygen 200 mB']))
    expect(at([1, 0, 2])).toContain('副産物:minecraft:diamond 1 個（100%）')
    expect(at([0, 0, 1])).toEqual(['網に流れる上限:40,000 J/t'])
    expect(at([1, 0, 0])).toContain('発電:350 J/t')
  })

  it('電気の注意', async () => {
    const machine: Make = (b) => b.device([2, 0, 0], 'crusher', WORK)
    expect(await messages(machine)).toContain('電気が来ません')
    expect(await messages((b) => { machine(b); cube(b, [1, 0, 0], 'up') })).toContain('電気が届きません')
    expect(await messages((b) => { machine(b); cube(b, [1, 0, 0], 'east') })).toContain('約 4,000 秒で足りなくなります')
    expect(await messages((b) => { b.device([2, 0, 0], 'crusher', { ...WORK, upgrades: { speed: 8 } }); cube(b, [1, 0, 0], 'east') })).toContain('5,000 J/t 要りますが、届くのは 0 J/t')
    expect(await messages((b) => { machine(b); b.device([1, 0, 0], 'bio_generator', { facing: 'east' }) })).toContain('燃料がないので')
    expect(await messages((b) => b.device([1, 0, 0], 'solar_generator').block([1, 1, 0], 'minecraft:stone'))).toContain('空が見えない')
    expect(await messages((b) => b.device([1, 0, 0], 'crusher', { control: 1 }).device([3, 0, 0], 'basic_energy_cube', { control: 1 }))).toMatch(/この機械は止まっています[\s\S]*電気を出しません/)
    expect(await messages((b) => { b.cable([1, 0, 0]).device([0, 0, 0], 'crusher', WORK).device([1, 1, 0], 'basic_energy_cube', { facing: 'up' }); b.device([2, 0, 0], 'bio_generator', { ...BIO, facing: 'west' }) })).toBe('')
    expect(await messages((b) => { b.cable([1, 0, 0]).device([0, 0, 0], 'crusher', WORK).cable([1, 0, 1]).device([1, 1, 0], 'basic_energy_cube', { facing: 'up' }).device([2, 0, 1], 'bio_generator', { ...BIO, facing: 'west' }).device([1, 0, 2], 'basic_crushing_factory', { items: { 0: [SHARD], 2: [SHARD], 4: [SHARD] } }).device([0, 0, 1], 'basic_crushing_factory', { items: { 0: [SHARD], 2: [SHARD], 4: [SHARD] } }) })).toContain('満ちるまで')
    const many: MkOptions = { items: { 0: [SHARD], 2: [SHARD], 4: [SHARD], 6: [SHARD], 8: [SHARD] } }
    const uneven: Make = (b) => b.device([1, 0, 0], 'bio_generator', { ...BIO, facing: 'south' }).cable([1, 0, 1]).device([0, 0, 1], 'advanced_crushing_factory', many).device([2, 0, 1], 'advanced_crushing_factory', many).device([3, 0, 1], 'bio_generator', { ...BIO, facing: 'west' })
    expect(await messages(uneven)).toContain('届かないことがあります')
    expect(await messages((b) => b.device([0, 0, 0], 'crusher', WORK), { pack: null })).not.toContain('レシピ')
  })

  it('いくらでも出すキューブ・量の決まらない機械・注入物の値', async () => {
    const values = async (id: string, o: MkOptions = {}) => (await run((b) => b.device(AT, id, o))).probes![0]!.values
    const text = async (id: string, o?: MkOptions) => (await values(id, o)).map((v) => `${v.label}:${v.value.value}`)
    expect(await text('creative_energy_cube', { energy: 5 })).toEqual(['自分から出す上限:いくらでも', 'ためた電気:5 / いくらでも J'])
    expect((await text('electrolytic_separator'))[0]).toContain('さらに増える')
    expect((await text('chemical_washer'))[0]).toContain('動いているとき')
    const note = async (id: string, o: MkOptions) => (await values(id, o)).find((v) => v.label.startsWith('1 回に使う'))!.value.note
    expect(await note('metallurgic_infuser', { items: { 1: [SHARD] }, infusion: ['mekanism:redstone', 10] })).toBeUndefined()
    expect(await note('purification_chamber', { ...WORK, gas: ['mekanism:oxygen', 9] })).toContain('平均')
    expect(await note('chemical_injection_chamber', { ...WORK, gas: ['mekanism:hydrogen_chloride', 9] })).toContain('平均')
  })

  it('設定のファイルが全部あれば、注意を出さない', async () => {
    expect(await loadMkValues({ hasNamespace: () => true, config: async () => '' })).toMatchObject({ notes: [], source: 'builtin' })
  })

  it('レシピのないときと、仮の入出力', async () => {
    const r = await run((b) => b.device([0, 0, 0], 'crusher', WORK), { pack: null })
    expect(r.assumptions.map((a) => a.message).join()).toContain('Modpack のレシピがない')
    const port = (items: object, params = {}) => ({ kind: MK_ITEMS_PORT, pos: [0, 0, 0], items, params })
    const probes = async (items: object) => (await run((b) => b.device([0, 0, 0], 'combiner'), { ports: [port(items), { kind: 'other', pos: [0, 0, 0] }, { kind: MK_ITEMS_PORT, pos: [9, 9, 9] }] })).probes![0]!.values.map((v) => v.label)
    expect(await probes({ input: SHARD, extra: STAR })).toContain('できる物')
    expect(await probes({ input: SHARD })).not.toContain('できる物')
    expect(await probes({ extra: STAR })).not.toContain('できる物')
    expect(await probes({})).not.toContain('できる物')
    const supplied = await run((b) => b.device([0, 0, 0], 'purification_chamber', WORK), { mode: 'running' })
    expect(supplied.assumptions.map((a) => a.message).join()).toContain('合うものが足りるだけ来る')
    const filled = await run((b) => b.device([0, 0, 0], 'purification_chamber', { ...WORK, gas: ['mekanism:oxygen', 9] }))
    expect(filled.assumptions.map((a) => a.message).join()).toContain('使う速さで来続ける')
  })

  it('[MK-NBT-TURN] 回す・反転すると、面の設定も合わせて移す', async () => {
    const box = { min: [0, 0, 0], max: [0, 0, 0] } as const
    const [turn, mirror] = [rotationAbout(box, 1), mirrorWithin(box, 'x')]
    const cable = nbt.compound({ connection2: nbt.int(1), energy: nbt.string('5') })
    const moved = transformMkBlockEntity(state('mekanism:basic_universal_cable'), cable, turn)!.nbt!
    expect([moved.value.get('connection5'), moved.value.has('connection2'), moved.value.has('energy')]).toEqual([nbt.int(1), false, true])
    // 変えた設計図の面が、元の面を変えたものと同じ
    for (const t of [turn, mirror]) {
      for (const facing of ['north', 'east', 'up', 'down'] as const) {
        const bp = build((b) => b.device([0, 0, 0], 'basic_energy_cube', { facing, sides: { front: 0, left: 1, right: 4, back: 0, top: 7, bottom: 0 }, ejects: true }))
        const before = bp.get([0, 0, 0])!
        const log = new AssumptionLog()
        const values = await loadMkValues(null)
        const read = (b: Blueprint) => evaluateMk({ bp: b, values, book: null, mode: 'saved', log, given: new Map(), climate: PLAINS, height: 64 }).devices[0]!
        const after = blueprintFixture().place([0, 0, 0], before.id.toString(), { ...before.properties, facing: transformDirection(t, facing) }, transformMkBlockEntity(before, bp.blockEntityAt([0, 0, 0])!, t)!.nbt!).toBlueprint()
        expect([...read(after).eject].sort()).toEqual(read(bp).eject.map((d) => transformDirection(t, d)).sort())
        expect([...read(after).input].sort()).toEqual(read(bp).input.map((d) => transformDirection(t, d)).sort())
      }
    }
    const plain = nbt.compound({})
    expect(transformMkBlockEntity(state('mekanism:crusher[facing=north]'), plain, turn)!.nbt).toBe(plain)
    expect(transformMkBlockEntity(state('minecraft:chest'), plain, turn)).toBeNull()
  })
})
