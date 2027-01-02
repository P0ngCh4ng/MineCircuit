import { describe, expect, it } from 'vitest'
import { blueprintFixture, state } from '../../../tests/fixtures/blueprintFixture'
import { battery, GtBuild, type GtItem, type GtOptions } from '../../../tests/fixtures/gregtech/gtBuild'
import { COUNTERS, TEST_BOOK } from '../../../tests/fixtures/gregtech/gtRigs'
import { rotationAbout } from '../../domain/blockTransform'
import { nbt, type NbtTag, type RawNbt } from '../../domain/nbt'
import { DIRECTIONS } from '../../domain/direction'
import { ResourceLocation } from '../../domain/resourceLocation'
import type { Vec3 } from '../../domain/vec3'
import { readRecipe, type RecipeBook } from '../../io/modpack/recipes'
import { uncalculatedReason } from '../uncalculated'
import { gtBlockOf, MACHINES, tankSize, tierOf } from './gtBlocks'
import { batteryOf, fluidInTag, itemInTag, itemsOfTag, readFluids, readStacks, stackSize } from './gtItems'
import { AssumptionLog } from '../assumptionLog'
import { setUpGt } from './gtEvaluate'
import { GT_LOAD_PORT, gregtechPlugin, runGregtech, transformGtBlockEntity } from './gtPlugin'
import { fuelOf, pickRecipe } from './gtRecipes'
import { GtWorld, type Machine } from './gtSim'
import { Boiler, boilerSpec, steamBatch } from './gtSteam'
import { fluidNature } from './gtFluids'
import { Outbox } from './gtOutbox'
import { Drum, FluidPipe, misfitOf } from './gtPipes'
import { GREGTECH_TRANSPORT, GREGTECH_UNCALCULATED } from './gtTransport'

type Make = (b: GtBuild) => void
const build = (make: Make) => {
  const b = new GtBuild()
  make(b)
  return b.done().toBlueprint()
}
interface Options {
  readonly book?: RecipeBook | null
  readonly loads?: readonly (readonly [Vec3, number])[]
}
async function run(make: Make | ReturnType<typeof build>, { book = TEST_BOOK, loads = [] }: Options = {}) {
  const pack = { hasNamespace: () => true, config: async () => null, ...(book ? { recipeBook: async () => book } : {}) }
  const ports = loads.map(([pos, eu], i) => ({ id: `${i}`, pos, pluginId: 'gregtech-power', kind: GT_LOAD_PORT, params: { eu } }))
  const r = await runGregtech(typeof make === 'function' ? build(make) : make, { pack, ports } as never)
  const at = (pos: Vec3) => Object.fromEntries(r.probes!.find((p) => p.pos.join() === pos.join())!.values.map((v) => [v.label, v.value.value]))
  return { ...r, at, messages: r.issues.map((i) => i.message).join('\n'), notes: r.assumptions.map((a) => a.message).join('\n') }
}
const messages = async (make: Make, o?: Options) => (await run(make, o)).messages

const M: Vec3 = [1, 0, 0]
const machine = (b: GtBuild, name: string, o: GtOptions = {}, tier = 'lv', pos: Vec3 = M): GtBuild => b.machine(pos, `${tier}_${name}`, MACHINES[name]!.slots, o)
const counter = (item: string, o: GtOptions = {}): GtOptions => ({ items: [[item]], ...o })
/** 電源の隣に置いた機械 */
const fed = (name: string, o: GtOptions, tier = 'lv', voltage = 32): Make => (b) => void machine(b.creative([0, 0, 0], voltage, 4), name, o, tier)
const cells = (n: number, charge: number): GtItem[] => Array.from({ length: n }, () => battery('lv_lithium_battery', charge))
const box = (b: GtBuild, pos: Vec3, n: number, charge: number, facing: 'east' | 'down' = 'down'): GtBuild => b.box(pos, 'lv_battery_buffer_4x', 4, cells(n, charge), { facing })

describe('発電機・電池箱・電線', () => {
  it('発電機から機械へ。作る電気・使う電気・燃料の減る速さを出す', async () => {
    const r = await run((b) => void machine(b.machine([0, 0, 0], 'lv_combustion', [0, 0, 1, 0], { facing: 'east', fluids: [['gtceu:diesel', 8000]] }).cable(M), 'extractor', counter(COUNTERS.lv), 'lv', [2, 0, 0]))
    expect(r.messages).toBe('')
    expect(r.summary.map((s) => `${s.label}：${s.value.value}`)).toEqual(['作れる電気（GregTech）：32 EU/t', '機械の使う電気：30 EU/t', 'GregTech の電気 1：作れる 32 EU/t / 使う 30 EU/t'])
    expect(r.at([0, 0, 0])).toMatchObject({ 段: 'LV（32 EU）', 作る電気: '32 EU/t', 燃料: expect.stringMatching(/^gtceu:diesel 1\.\d+ mB\/秒$/), 出した電気: expect.stringMatching(/^平均 3\d/) })
    expect(r.at([2, 0, 0])).toMatchObject({ レシピ: 'rigs:lv', 使う電気: '30 EU/t', 電気: '足りる', '1 回の時間': '2 秒', できる液体: 'minecraft:water 0.5 mB/秒' })
    expect(r.at(M)).toEqual({ 流せる電圧: '32 EU（LV）', 電流: expect.stringMatching(/最大 1 A \/ 1 A$/), 流れる電気: expect.any(String), '1 ブロックで下がる電圧': '1 EU' })
    expect(r.notes).toContain('gtceu/dumped')
  })

  it('燃料の入っていない発電機は動くとみなし、燃料にならない液体と、止める設定は知らせる', async () => {
    const generator = (o: GtOptions): Make => (b) => void box(b.machine([0, 0, 0], 'lv_combustion', [0, 0, 1, 0], { facing: 'east', ...o }), M, 4, 0)
    expect((await run(generator({}))).notes).toContain('燃料が足りるだけ来る')
    expect(await messages(generator({ fluids: [['minecraft:water', 100]] }))).toContain('燃料になりません')
    const off = { recipeLogic: nbt.compound({ status: nbt.string('suspend') }) }
    expect(await messages(generator({ data: off }))).toContain('止める設定')
    expect(await messages(fed('extractor', counter(COUNTERS.lv, { data: off })))).toContain('止める設定')
  })

  it('電池箱の電気が減る速さと、なくなるまでの時間を出す', async () => {
    const drain = (charge: number, count = 1) => run((b) => void machine(box(b, [0, 0, 0], count, charge, 'east'), 'extractor', counter(COUNTERS.lv)))
    // 調べている間になくなるときは、なくなった時間を出す
    expect((await drain(120_000)).messages).toContain('電池箱の電気が、約 3 分でなくなります')
    expect((await drain(20_000)).messages).toMatch(/電池箱の電気が、3\d(\.\d+)? 秒でなくなります/)
    const r = await run((b) => void machine(b.box([0, 0, 0], 'lv_battery_buffer_4x', 4, [battery('lv_lithium_battery', 300_000, 400_000)], { facing: 'east' }), 'extractor', counter(COUNTERS.lv)))
    expect(r.messages).toMatch(/1 tick に 30.* EU ずつ減ります。この速さなら、約 \d+ 分で/)
    expect(r.at([0, 0, 0])).toMatchObject({ 電池: '1 個', ためた電気: expect.stringContaining('/ 400,000 EU'), 増える電気: expect.stringContaining('平均 -') })
    const big = (b: GtBuild) => void machine(b.box([0, 0, 0], 'lv_battery_buffer_4x', 4, [battery('lv_lithium_battery', 1e9, 1e9)], { facing: 'east' }), 'extractor', counter(COUNTERS.lv))
    expect(await messages(big)).toMatch(/約 \d+ 時間で/)
    // 増えている電池箱は知らせない。機械の充電の枠の電池も数えない
    expect(await messages((b) => void box(b.creative([0, 0, 0], 32, 1), M, 1, 0))).toBe('')
  })

  it('電池の入っていない箱と、段の高い電池を知らせる', async () => {
    expect(await messages((b) => void box(b.creative([0, 0, 0], 32, 1), M, 0, 0))).toContain('電池が入っていない')
    expect(await messages((b) => void box(b, M, 0, 0))).toBe('')
    expect(await messages((b) => void b.creative([0, 0, 0], 32, 1).box(M, 'lv_battery_buffer_4x', 4, [battery('hv_lithium_battery', 0)]))).toContain('HV の箱に入れて')
  })

  it('電線が燃える・溶ける・熱くなる', async () => {
    const wire = (id: string, voltage: number, amps: number, sinks = 1): Make => (b) => {
      b.creative([0, 0, 0], voltage, amps).cable([1, 0, 0], id)
      for (let i = 0; i < sinks; i++) b.box(([[2, 0, 0], [1, 1, 0], [1, 0, 1]] as Vec3[])[i]!, 'hv_battery_buffer_4x', 4, [1, 2, 3, 4].map(() => battery('hv_lithium_battery', 0, 2 ** 40)), { facing: i === 0 ? 'east' : i === 1 ? 'up' : 'south' })
    }
    expect(await messages(wire('tin_single_cable', 512, 1))).toMatch(/電線が(燃えてなくなります|被覆が溶けます)。流せる電圧は 32 EU（LV） までですが、512 EU（HV） が来ます/)
    expect(await messages(wire('tin_single_wire', 32, 4))).toContain('電流が流れすぎて、燃えてなくなります。流せるのは 1 A まで')
    expect((await run(wire('tin_single_wire', 32, 4))).at([1, 0, 0])['いちばん高い温度']).toMatch(/度から燃える/)
    expect(await messages(wire('tin_single_cable', 32, 4))).toMatch(/電流が流れすぎて/)
    // 1500 度から 3000 度までで止まると、被覆だけが溶ける
    const melted = await run((b) => void box(b.creative([0, 0, 0], 32, 1).cable([1, 0, 0], 'tin_single_cable', null, 1900), [2, 0, 0], 2, 0))
    expect(melted.messages).toContain('被覆が溶けます')
    // 機械の電気が半分より減ったときだけ、1 A 多く流れる
    const warm = await run((b) => void machine(b.creative([0, 0, 0], 32, 3).line([1, 0, 0], 0, 3, 'tin_double_cable'), 'extractor', counter(COUNTERS.two, { energy: 1100 }), 'lv', [4, 0, 0]))
    expect(warm.messages).toMatch(/度まで熱くなります。今の使い方では燃えません/)
    // 電圧が高くても、機械の電気がすぐいっぱいになれば燃えない
    const rare = await run((b) => void machine(b.creative([0, 0, 0], 128, 1).cable([1, 0, 0]), 'extractor', { energy: 1984 }, 'lv', [2, 0, 0]))
    expect(rare.messages).toContain('今の使い方では燃えません')
  })

  it('電気が届かない理由を分ける', async () => {
    const far: Make = (b) => void machine(b.creative([0, 0, 0], 32, 1).line([1, 0, 0], 0, 33), 'extractor', counter(COUNTERS.lv), 'lv', [34, 0, 0])
    const r = await run(far)
    expect(r.messages).toContain('電線で下がる電圧が、送る電圧以上です')
    expect(r.at([34, 0, 0]).電気).toBe('届かない')
    expect(await messages((b) => void machine(b.cable([0, 0, 0]), 'extractor', counter(COUNTERS.lv)))).toContain('機械 1 台に電気が来ません')
    const both = await run((b) => void machine(machine(b.cable([1, 0, 0]), 'extractor', counter(COUNTERS.lv), 'lv', [0, 0, 0]), 'extractor', counter(COUNTERS.lv), 'lv', [2, 0, 0]))
    expect(both.issues.map((i) => i.positions?.length)).toEqual([2])
    // 空の電池箱
    expect(await messages((b) => void machine(box(b, [0, 0, 0], 1, 0, 'east'), 'extractor', counter(COUNTERS.lv)))).toContain('機械 1 台に電気が届きません。発電機と電池箱の前面の向き')
  })

  it('電気が足りない機械。ときどき止まるか、いつまでも終わらないか', async () => {
    const weak = (voltage: number, item: string): Make => (b) => void machine(b.creative([0, 0, 0], voltage, 1), 'extractor', counter(item))
    const short = await run(weak(20, COUNTERS.lv))
    expect(short.messages).toMatch(/機械 1 台がときどき止まります。30 EU\/t 要りますが、届くのは平均 [\d.]+ EU\/t/)
    expect(short.at(M).電気).toContain('ときどき止まる')
    const never = await run(weak(8, COUNTERS.long))
    expect(never.messages).toContain('レシピがいつまでも終わりません')
    expect(never.at(M).電気).toContain('いつまでも終わらない')
  })

  it('電圧が高すぎる機械は爆発する', async () => {
    expect(await messages(fed('extractor', counter(COUNTERS.lv), 'lv', 128))).toContain('128 EU（MV） の電気が来て、爆発します。受けられる電圧は 32 EU（LV） までです。')
    expect(await messages((b) => void b.creative([0, 0, 0], 128, 1).creative([1, 0, 0], 32, 1, false))).toContain('爆発します。変圧器で')
    expect(await messages((b) => void b.creative([0, 0, 0], 32, 1).creative([1, 0, 0], 32, 1, false).creative([2, 0, 0], 32, 1))).toBe('')
    const fx = new GtBuild().done().place([0, 0, 0], 'gtceu:creative_energy', {}, nbt.compound({ active: nbt.byte(1) }))
    expect((await run(fx.toBlueprint())).messages).toBe('')
  })
})

describe('機械', () => {
  it('タグの材料・精錬・2 つの枠に分けた材料・材料のいらないレシピ', async () => {
    const of = (json: object): RecipeBook => ({ ...TEST_BOOK, recipes: [readRecipe('a:b', { type: 'gtceu:bender', duration: 20, tickInputs: { eu: [{ content: 16 }] }, outputs: {}, ...json })!] })
    const plates = of({ inputs: { item: [{ content: { type: 'gtceu:sized', count: 3, ingredient: { tag: 'forge:plates/steel' } } }] } })
    const two: GtOptions = { items: [['gtceu:steel_plate', 4], ['gtceu:steel_plate', 2]] }
    expect((await run(fed('bender', two), { book: plates })).at(M).レシピ).toBe('a:b')
    expect(await messages(fed('bender', { items: [['gtceu:steel_plate', 1], ['a:b', 1]] }), { book: plates })).toContain('レシピがありません')
    expect(await messages(fed('bender', counter('a:b')), { book: of({ inputs: {} }) })).toContain('レシピがありません')
    expect((await run(fed('electric_furnace', counter('minecraft:stone')))).at(M)).toMatchObject({ レシピ: 'minecraft:smooth_stone', 使う電気: '4 EU/t' })
    // 電気を使わないレシピと、タグの液体
    const free = of({ type: 'gtceu:mixer', tickInputs: {}, inputs: { fluid: [{ content: { amount: 10, value: { tag: 'forge:oxygen' } } }] } })
    expect((await run(fed('mixer', { fluids: [['gtceu:oxygen', 10]] }), { book: free })).at(M)).toMatchObject({ レシピ: 'a:b', 使う電気: '0 EU/t' })
  })

  it('カバーの付いた機械・クリエイティブの電池・番号のない回路', async () => {
    const extra = (data: Record<string, NbtTag>, o: GtOptions = {}): Make => fed('extractor', counter(COUNTERS.lv, { data, ...o }))
    expect((await run(extra({ cover: nbt.compound({ north: nbt.compound({}) }) }))).notes).toContain('カバーの動き')
    const self: Make = (b) => void machine(b, 'extractor', counter(COUNTERS.lv, { battery: ['gtceu:lv_lithium_battery', 1, { Charge: nbt.long(100n), Infinite: nbt.byte(1) }] }))
    expect((await run(self)).at(M).電気).toBe('足りる')
    expect(batteryOf({ id: 'gtceu:energy_module', count: 1, tag: null })!.charge).toBe(0)
    expect(await messages(extra({ circuitInventory: nbt.compound({ storage: nbt.compound({ Items: nbt.list('compound', [nbt.compound({ id: nbt.string('gtceu:programmed_circuit') })]) }) }) }))).toBe('')
  })

  it('[GT-MACERATOR] 分解のレシピで、量の同じ物の一部だけが出るときは、仮定に載せる', async () => {
    const book = (counts: readonly number[], second = 'minecraft:bell'): RecipeBook => ({
      ...TEST_BOOK,
      recipes: TEST_BOOK.recipes.filter((r) => r.type === 'gtceu:macerator').map((r) => ({
        ...r,
        id: 'gtceu:macerator/macerate_test',
        tiered: { ...r.tiered!, outputs: counts.map((count, i) => ({ item: i === 0 ? 'minecraft:lever' : second, count })) },
      })),
    })
    const notes = async (b: RecipeBook, tier = 'lv') => (await run(fed('macerator', counter('minecraft:warped_button'), tier), { book: b })).notes
    expect(await notes(book([2, 2]))).toContain('量の同じ minecraft:bell が代わりに出る')
    expect(await notes(book([2, 1]))).not.toContain('代わりに出る')
    expect(await notes(book([2, 2]), 'hv')).not.toContain('代わりに出る')
    expect(await notes(book([2, 2], 'gtceu:tiny_bone_dust'))).not.toContain('代わりに出る')
    expect(await notes(TEST_BOOK)).not.toContain('代わりに出る')
  })

  it('できる物の速さ。確率でできる物は平均', async () => {
    const r = await run(fed('sifter', counter('minecraft:warped_button'), 'mv', 128))
    expect(r.at(M).できる物).toBe('minecraft:string 1,080 個/分')
    const lathe = await run(fed('lathe', { items: [['minecraft:warped_button', 64]] }))
    expect(lathe.probes!.find((p) => p.pos === undefined || p.pos[0] === 1)!.values.filter((v) => v.label === 'できる物').map((v) => [v.value.value, v.value.note])).toEqual([['minecraft:stone_button 24 個/分', undefined], ['minecraft:lever 48 個/分', undefined]])
    expect((await run(fed('extractor', counter(COUNTERS.two), 'mv', 128))).at(M).使う電気).toBe('60 EU/t（2 A）')
  })

  it('合うレシピがない・出口がふさがっている・段が足りない・条件がある', async () => {
    expect(await messages(fed('extractor', counter('minecraft:dirt')))).toContain('レシピがありません')
    expect(await messages(fed('extractor', counter(COUNTERS.lv, { fluidsOut: [['minecraft:lava', 1]] })))).toContain('ふさがっていて動きません')
    expect(await messages(fed('extractor', counter(COUNTERS.mv)))).toContain('レシピに 120 EU（MV） の機械が要ります')
    const book = (type: string): RecipeBook => ({ ...TEST_BOOK, recipes: [readRecipe('a:b', { type: 'gtceu:lathe', duration: 20, tickInputs: { eu: [{ content: 16 }] }, inputs: { item: [{ content: { item: 'a:in' } }] }, outputs: { fluid: [{ content: { amount: 1, value: { tag: 'forge:oxygen' } } }] }, recipeConditions: [{ type }] })!] })
    expect(await messages(fed('lathe', counter('a:in')), { book: book('cleanroom') })).toContain('クリーンルームが要ります')
    expect(await messages(fed('lathe', counter('a:in')), { book: book('biome') })).toContain('biomeが要ります')
    expect((await run(fed('lathe', counter('a:in')), { book: book('biome') })).at(M).できる液体).toMatch(/^forge:oxygen/)
  })

  it('[GT-RECIPE-DUMP] レシピがなければ、書き出し方を知らせる。仮の入出力で電気を決められる', async () => {
    const r = await run(fed('extractor', counter(COUNTERS.lv)), { book: null })
    expect(r.notes).toContain('dumpRecipes')
    expect((await run(fed('extractor', {}))).notes).toContain('止まっているとみなした')
    const given = await run(fed('extractor', {}, 'mv', 128), { loads: [[M, 30]] })
    expect(given.at(M)).toMatchObject({ 使う電気: '120 EU/t', 電気: '足りる' })
    expect(given.at(M).レシピ).toBeUndefined()
    const unset = await runGregtech(build(fed('extractor', {})), { pack: null, ports: [{ id: 'a', pos: M, pluginId: 'gregtech-power', kind: GT_LOAD_PORT, params: {} }] } as never)
    expect(unset.probes!.find((p) => p.pos[0] === 1)!.values.find((v) => v.label === '使う電気')?.value.value).toBe('0 EU/t')
    expect((await run(fed('air_scrubber', counter(COUNTERS.lv)))).notes).toContain('空気の汚れ')
    // 合うレシピが 2 つあれば、どちらか分からないと知らせる
    const twice: RecipeBook = { ...TEST_BOOK, recipes: [...TEST_BOOK.recipes, { ...TEST_BOOK.recipes[0]!, id: 'a:other' }] }
    expect((await run(fed('extractor', counter(COUNTERS.lv)), { book: twice })).notes).toContain('合うレシピが 2 個')
  })

  it('動いている途中のレシピは、生データから読む', async () => {
    const saved = (eu: NbtTag | null, body = true, id = true): GtOptions => ({
      data: {
        recipeLogic: nbt.compound({
          status: nbt.string('working'),
          lastRecipe: nbt.compound({ ...(id ? { id: nbt.string('rigs:x') } : {}), ...(body ? { recipe: nbt.compound({ duration: nbt.int(100), ...(eu ? { tickInputs: nbt.compound({ eu }) } : {}) }) } : {}) }),
        }),
      },
    })
    const entry = (content: NbtTag): NbtTag => nbt.list('compound', [nbt.compound({ content })])
    const use = async (o: GtOptions) => (await run(fed('extractor', o))).at(M).使う電気
    expect(await use(saved(entry(nbt.long(16n))))).toBe('16 EU/t')
    expect(await use(saved(entry(nbt.compound({ voltage: nbt.long(8n), amperage: nbt.long(2n) }))))).toBe('16 EU/t（2 A）')
    expect(await use(saved(null))).toBe('0 EU/t')
    expect(await use(saved(nbt.list('int', [nbt.int(1)])))).toBe('0 EU/t')
    expect(await use(saved(null, false))).toBeUndefined()
    expect(await use(saved(null, true, false))).toBeUndefined()
    const short = nbt.compound({ status: nbt.string('waiting'), lastOriginRecipe: nbt.compound({ id: nbt.string('rigs:lv'), recipe: nbt.compound({}) }) })
    expect((await run(fed('extractor', { data: { recipeLogic: short } }))).at(M)).toMatchObject({ '1 回の時間': '0.05 秒', できる液体: expect.stringContaining('minecraft:water') })
  })

  it('生データのないブロックと電線', async () => {
    const fx = blueprintFixture({ dataVersion: 3465 })
    const names = ['lv_extractor', 'lv_combustion', 'lv_battery_buffer_4x', 'lv_charger_4x', 'lv_transformer_1a', 'lv_diode', 'lv_machine_hull']
    names.forEach((n, i) => fx.place([i * 2, 0, 1], `gtceu:${n}`, { facing: 'north' }))
    fx.place([1, 0, 1], 'gtceu:tin_single_cable', { waterlogged: 'false' }).place([0, 2, 1], 'gtceu:creative_energy', {}).place([1, 1, 1], 'minecraft:stone', {}).place([2, 0, 0], 'minecraft:chest', {})
    const r = await run(fx.toBlueprint())
    expect(r.notes).toContain('つながりの生データのない電線')
    // 発電機の前に、ほかの Mod のブロックがある
    expect(r.notes).toContain('ほかの Mod のブロックと')
    expect((await run((b) => void b.cable([0, 0, 0], 'tin_single_cable', ['east']).fx.place([1, 0, 0], 'minecraft:stone', {}))).notes).toContain('ほかの Mod のブロックと')
    expect((await run((b) => void b.cable([0, 0, 0], 'tin_single_cable', ['east']).fx.place([1, 0, 0], 'minecraft:air', {}))).notes).not.toContain('ほかの Mod のブロックと')
  })
})

describe('蒸気', () => {
  const COAL: GtItem = ['minecraft:coal', 4]
  const B: Vec3 = [0, 1, 0]
  const S: Vec3 = [1, 1, 0]
  const hammer = (b: GtBuild, item: string | null = COUNTERS.lv, o: Parameters<GtBuild['steam']>[4] = {}, tier = 'lp', pos: Vec3 = S): GtBuild => b.steam(pos, `${tier}_steam_forge_hammer`, [1, 1, 0, 0], 0, { items: item ? [[item]] : [], ...o })

  it('ボイラーから機械へ。作る蒸気・使う蒸気・燃料・温まる時間を出す', async () => {
    const r = await run((b) => void hammer(b.boiler(B, 'hp_steam_solid_boiler', { fuel: COAL }), 'minecraft:warped_button', { items: [[COUNTERS.long]] }))
    expect(r.messages).toBe('')
    expect(r.summary.map((s) => s.label)).toEqual(['作れる蒸気（GregTech）', '機械の使う蒸気'])
    expect(r.summary[0]!.value.value).toBe('300 mB/秒')
    expect(r.at(B)).toMatchObject({ 段: '高圧', 作る蒸気: '300 mB/秒', 使う水: '2 mB/秒', 燃料: 'minecraft:coal 1 個で 40 秒', 温まる時間: '蒸気が出るまで 60 秒、いちばん熱くなるまで 約 10 分', 機械へ出した蒸気: expect.stringMatching(/^平均/) })
    expect(r.at(S)).toMatchObject({ 段: '低圧', レシピ: 'rigs:steam_long', 使う蒸気: '40 mB/秒', 蒸気: '足りる', '1 回の時間': '90 秒', できる物: expect.stringContaining('minecraft:lever') })
    expect(r.notes).toContain('いちばん熱くなったあとの量')
    const liquid = await run((b) => void b.boiler(B, 'lp_steam_liquid_boiler', { liquid: ['minecraft:lava', 1000] }).other([1, 1, 0], 'minecraft:stone'))
    expect(liquid.at(B).燃料).toMatch(/^minecraft:lava [\d.]+ mB\/秒$/)
    expect(liquid.notes).toContain('ほかのブロック（組み立てる機械の口など）に流れる蒸気')
    expect((await run((b) => void b.boiler(B, 'lp_steam_solid_boiler', { fuel: COAL }), { book: null })).at(B).燃料).toBeUndefined()
    // 生データのないボイラーは、冷えている
    const bare = blueprintFixture({ dataVersion: 3465 }).place([0, 0, 0], 'gtceu:lp_steam_solid_boiler', { facing: 'north' }).toBlueprint()
    expect(setUpGt({ bp: bare, book: null, log: new AssumptionLog(), loads: new Map() }).devices[0]!.device).toMatchObject({ temperature: 0, water: 0, stored: 0 })
  })

  it('蒸気が足りない機械と、蒸気の届かない機械', async () => {
    const short = await run((b) => void hammer(b.boiler(B, 'lp_steam_solid_boiler', { fuel: COAL }), COUNTERS.quick))
    expect(short.messages).toMatch(/蒸気が足りず、機械 1 台が止まります。[\d,]+ mB\/秒 要りますが、届くのは平均 [\d.]+ mB\/秒/)
    expect(short.at(S).蒸気).toContain('ときどき止まる')
    const off = await run((b) => void hammer(b.boiler(B, 'lp_steam_solid_boiler', { fuel: COAL, data: { recipeLogic: nbt.compound({ status: nbt.string('suspend') }) } })))
    expect(off.messages).toContain('止める設定')
    expect(off.at(S).蒸気).toBe('届かない')
    expect(off.summary[0]!.value.value).toBe('0 mB/秒')
    // 電気の電源が隣にあっても、ボイラーと蒸気の機械は電気を受けない
    expect((await run((b) => void hammer(b.boiler(B, 'lp_steam_solid_boiler').creative([0, 0, 0], 32, 1).creative([1, 0, 0], 32, 1), COUNTERS.long))).at([0, 0, 0]).出した電気).toMatch(/^平均 0 EU/)
    const alone = await run((b) => void hammer(b))
    expect(alone.messages).toBe('')
    expect(alone.at(S).蒸気).toBe('足りる')
    expect(alone.notes).toContain('ボイラーの蒸気が届かない蒸気の機械')
    // 前面と下からは、蒸気が出ない
    expect((await run((b) => void hammer(b.boiler(B, 'lp_steam_solid_boiler', { facing: 'east' })))).notes).toContain('ボイラーの蒸気が届かない蒸気の機械')
    expect((await run((b) => void hammer(b.boiler(B, 'lp_steam_solid_boiler'), COUNTERS.lv, {}, 'lp', [0, 0, 0]))).notes).toContain('ボイラーの蒸気が届かない蒸気の機械')
    // 太陽光は、どの横の面からも出る
    expect((await run((b) => void hammer(b.boiler(B, 'lp_steam_solar_boiler', { facing: 'east' })))).notes).not.toContain('ボイラーの蒸気が届かない蒸気の機械')
    expect((await run((b) => void hammer(b.boiler(B, 'lp_steam_solar_boiler'), COUNTERS.lv, {}, 'lp', [0, 0, 0]))).notes).toContain('ボイラーの蒸気が届かない蒸気の機械')
  })

  it('排気の面がふさがった機械・動かないレシピ・燃料にならない物・空の見えないボイラー', async () => {
    const blocked = await run((b) => void hammer(b).other([1, 1, 1], 'minecraft:stone'))
    expect(blocked.messages).toContain('蒸気の機械 1 台の排気の面がふさがっています')
    expect(blocked.at(S).できる物).toBeUndefined()
    expect((await run((b) => void hammer(b, COUNTERS.lv, { vent: 'up' }).other([1, 1, 1], 'minecraft:stone'))).messages).toBe('')
    expect((await run((b) => void hammer(b, COUNTERS.lv, { data: { outputFacing: nbt.string('x') } }).other([1, 1, 1], 'minecraft:snow'))).messages).toBe('')
    expect((await run((b) => void hammer(b, null))).at(S)).toEqual({ 段: '低圧' })
    // 仮の入出力で決めた電気の分の蒸気
    expect((await run((b) => void hammer(b, null), { loads: [[S, 16]] })).at(S)).toEqual({ 段: '低圧', 使う蒸気: '320 mB/秒', 蒸気: '足りる' })
    const high: RecipeBook = { ...TEST_BOOK, recipes: [readRecipe('a:b', { type: 'gtceu:forge_hammer', duration: 20, tickInputs: { eu: [{ content: 120 }] }, inputs: { item: [{ content: { item: 'a:in' } }] }, outputs: {} })!] }
    expect(await messages((b) => void hammer(b, 'a:in'), { book: high })).toContain('蒸気の機械で動くのは、LV までのレシピです')
    expect(await messages((b) => void b.boiler(B, 'lp_steam_solid_boiler', { fuel: ['minecraft:stone', 1] }))).toContain('このボイラーの燃料になりません')
    expect(await messages((b) => void b.boiler(B, 'lp_steam_solar_boiler').other([0, 3, 0], 'minecraft:stone'))).toContain('空が見えないので、温まりません')
    expect(await messages((b) => void b.boiler(B, 'lp_steam_solar_boiler').other([0, 3, 0], 'minecraft:glass'))).toBe('')
  })

  it('[GT-BOILER-HEAT] 燃料が切れると、待ってから冷える。太陽光の冷え方は速い', () => {
    const cooled = (fuel: 'solid' | 'solar', ticks: number): number => {
      const boiler = new Boiler([0, 0, 0], boilerSpec(fuel, 1), 'north', 0, 200, 0, 10)
      expect(boiler.input()).toEqual([0, 0])
      for (let i = 0; i < ticks; i++) boiler.tick(new GtWorld([boiler], []))
      return boiler.temperature
    }
    expect([cooled('solid', 50), cooled('solid', 51), cooled('solid', 92)]).toEqual([200, 199, 198])
    expect([cooled('solar', 60), cooled('solar', 61)]).toEqual([200, 197])
    expect([99, 100, 500].map((t) => steamBatch(boilerSpec('solid', 0), t))).toEqual([0, 12, 60])
  })

  it('電気の機械と一緒にあるときは、電気と蒸気のまとめを両方出す', async () => {
    const r = await run((b) => void hammer(machine(b.creative([0, 0, 0], 32, 1), 'extractor', counter(COUNTERS.lv)), COUNTERS.lv, { vent: 'up' }))
    expect(r.summary.map((s) => s.label)).toEqual(['作れる電気（GregTech）', '機械の使う電気', 'GregTech の電気 1', '作れる蒸気（GregTech）', '機械の使う蒸気'])
  })
})

describe('液体のパイプとドラム', () => {
  const WATER = 'minecraft:water'
  const SOURCE: Vec3 = [0, 1, 0]
  const source = (b: GtBuild, fluid = WATER, pipe = 'bronze_small_fluid_pipe'): GtBuild => b.drum(SOURCE, 'steel_drum', [fluid, 10_000], true).pipe([0, 0, 0], pipe, ['up', 'east'])
  const turbine = (b: GtBuild, pos: Vec3, tier = 'lv'): GtBuild => b.machine(pos, `${tier}_steam_turbine`, [0, 0, 1, 1], { facing: 'east' })

  it('ドラムからパイプを通ってドラムへ。流せる量と流れる量を出す', async () => {
    const r = await run((b) => void source(b).pipe([1, 0, 0], 'bronze_small_fluid_pipe', ['west', 'east']).drum([2, 0, 0], 'steel_drum'))
    expect(r.messages).toBe('')
    expect(r.at([1, 0, 0])).toMatchObject({ 入る量: '800 mB', 流せる量: '800 mB/秒', 耐える温度: '1,696 K', 中の液体: WATER, 流れる量: expect.stringMatching(/^平均 [\d,.]+ mB\/秒$/) })
    expect(r.at(SOURCE)).toMatchObject({ 中の液体: WATER, 下へ出す量: expect.stringMatching(/^平均 [1-9]/) })
    expect(r.at([2, 0, 0])).toMatchObject({ 入る量: expect.stringMatching(/^平均 [1-9]/) })
    expect(r.notes).toContain('ドラムは、中の液体が来続ける')
    const empty = await run((b) => void b.pipe([0, 0, 0], 'bronze_quadruple_fluid_pipe', ['east']).drum(M, 'steel_drum'))
    expect(empty.at([0, 0, 0])).toEqual({ 入る量: '800 mB × 4 本', 流せる量: '800 mB/秒（1 本）', 耐える温度: '1,696 K' })
    expect(empty.at(M)).toEqual({})
  })

  it('[GT-PIPE-FIT] 通れない液体を、理由ごとに知らせる', async () => {
    const broken = (fluid: string, pipe = 'bronze_small_fluid_pipe') => messages((b) => void source(b, fluid, pipe))
    expect(await broken('gtceu:tungsten')).toContain('液体のパイプ 1 本を通れない液体が来ます。gtceu:tungsten は、温度がパイプの上限より高いので、燃えます')
    expect(await broken('gtceu:oxygen', 'wood_small_fluid_pipe')).toContain('漏れて爆発')
    expect(await broken('gtceu:sulfuric_acid')).toContain('酸なので')
    expect(await broken('gtceu:liquid_oxygen')).toContain('低温の液体なので')
    expect(await broken('gtceu:helium_plasma')).toContain('プラズマなので')
    const two = (b: GtBuild) => void source(b, 'gtceu:sulfuric_acid').drum([3, 1, 0], 'steel_drum', ['gtceu:sulfuric_acid', 10], true).pipe([3, 0, 0], 'bronze_small_fluid_pipe', ['up'])
    expect(await messages(two)).toContain('液体のパイプ 2 本')
    // 分からない液体は、壊れないとみなす
    expect(fluidNature('create:honey')).toBeNull()
    expect(misfitOf({ heat: 0, gas: false, acid: false, cold: false, plasma: false }, 'create:honey')).toBeNull()
  })

  it('[GT-GENERATOR-TANK] パイプの蒸気で動く発電機。足りなければ知らせる', async () => {
    const boiler = (b: GtBuild): GtBuild => b.boiler([0, 0, 0], 'hp_steam_solid_boiler', { fuel: ['minecraft:coal', 4] })
    const short = await run((b) => void turbine(boiler(b).pipe(M, 'bronze_small_fluid_pipe', ['west', 'east']), [2, 0, 0], 'mv').box([3, 0, 0], 'mv_battery_buffer_4x', 4, [battery('mv_lithium_battery', 0)]))
    expect(short.messages).toMatch(/届く燃料が足りません。作れる電気は平均 [\d.]+ EU\/t で、燃料が足りれば 128 EU\/t です/)
    expect(short.at([2, 0, 0]).燃料).toMatch(/^gtceu:steam [\d.]+ mB\/秒$/)
    expect(short.notes).toContain('届いた分だけで動く')
    const enough = await run((b) => void box(turbine(source(b, 'gtceu:steam', 'bronze_normal_fluid_pipe').pipe(M, 'bronze_normal_fluid_pipe', ['west', 'east']), [2, 0, 0]), [3, 0, 0], 4, 0))
    expect(enough.messages).toBe('')
    expect(await messages((b) => void box(turbine(source(b), M), [2, 0, 0], 4, 0))).toContain('燃料になりません')
    // 先に燃料でない液体が入っていると、蒸気は入らない
    const stuck = await run((b) => void source(b, 'gtceu:steam').machine(M, 'lv_steam_turbine', [0, 0, 1, 1], { facing: 'east', fluids: [[WATER, 10]] }))
    expect(stuck.messages).toContain('燃料になりません')
    expect(stuck.at(SOURCE).下へ出す量).toBe('平均 0 mB/秒')
  })

  it('機械に入る液体は計算しない。蒸気の機械には、蒸気だけが入る', async () => {
    expect((await run((b) => void machine(source(b), 'extractor'))).notes).toContain('電気の機械とボイラーに入る液体は計算していない')
    const fedBy = (fluid: string) => run((b) => void source(b, fluid).steam(M, 'lp_steam_forge_hammer', [1, 1, 0, 0], 0, { items: [[COUNTERS.lv]] }))
    expect((await fedBy('gtceu:steam')).at(M).蒸気).toBe('足りる')
    expect((await fedBy('gtceu:steam')).notes).not.toContain('ボイラーの蒸気が届かない')
    expect((await fedBy(WATER)).notes).toContain('ボイラーの蒸気が届かない')
  })

  it('[GT-PIPE-CONNECT] つながりの生データがなければ、隣の全部につながる。入れない面へは流れない', async () => {
    const bare = blueprintFixture({ dataVersion: 3465 }).place([0, 0, 0], 'gtceu:bronze_small_fluid_pipe', { waterlogged: 'false' }).place([1, 0, 0], 'gtceu:steel_drum', {}).toBlueprint()
    expect((await run(bare)).notes).toContain('生データのない液体のパイプ')
    const pipes = setUpGt({ bp: bare, book: null, log: new AssumptionLog(), loads: new Map() }).pipes
    expect([...pipes.values()][0]!.sides).toEqual(new Set(['east']))
    // 空の本数は、生データに isNull と書かれる
    const empty = nbt.compound({ connections: nbt.int(0), Fluids: nbt.list('compound', [nbt.compound({ isNull: nbt.byte(1) })]) })
    const dry = blueprintFixture({ dataVersion: 3465 }).place([0, 0, 0], 'gtceu:bronze_small_fluid_pipe', { waterlogged: 'false' }, empty).toBlueprint()
    expect([...setUpGt({ bp: dry, book: null, log: new AssumptionLog(), loads: new Map() }).pipes.values()][0]!.channels).toEqual([{ fluid: '', amount: 0 }])
    const blocked = await run((b) => void source(b).pipe(M, 'bronze_small_fluid_pipe', ['west', 'east'], [], ['west']).drum([2, 0, 0], 'steel_drum'))
    expect(blocked.at([2, 0, 0])).toEqual({})
  })

  it('[GT-PIPE-SPREAD] 空いた本数だけ、別の液体が入る。6 面から来たあとも配る', () => {
    const proof = { heat: 9999, gas: true, acid: true, cold: true, plasma: true }
    const pipe = new FluidPipe([0, 0, 0], { ...proof, capacity: 100, channels: 1 }, new Set(DIRECTIONS), new Set(), [], () => 0)
    const world = new GtWorld([], [], [pipe])
    expect(pipe.pour('up', WATER, 60, true)).toBe(60)
    expect([pipe.pour('up', 'minecraft:lava', 60, true), pipe.pour('up', WATER, 60, false)]).toEqual([0, 40])
    for (const d of DIRECTIONS) pipe.pour(d, WATER, 1, true)
    for (let i = 0; i < 10; i++) world.tick()
    expect(pipe.channels[0]!.amount).toBe(66)
    const drum = new Drum([0, 0, 0], 100, proof, WATER, 90, false)
    expect([drum.input(), drum.accepts(), drum.pour('down', WATER, 5, true), drum.pour('up', WATER, 50, true), drum.pour('up', WATER, 5, true)]).toEqual([[0, 0], false, 0, 10, 0])
  })
})

describe('物のパイプと、自動の搬出', () => {
  const auto = (items: string | null, fluids: string | null = null): GtOptions['data'] => ({
    ...(items === null ? {} : { autoOutputItems: nbt.byte(1), outputFacingItems: nbt.string(items) }),
    ...(fluids === null ? {} : { autoOutputFluids: nbt.byte(1), outputFacingFluids: nbt.string(fluids) }),
  })
  /** 50 tick で、ボタン 1 個とレバー 2 個ができる旋盤 */
  const lathe = (data: GtOptions['data'], o: GtOptions = {}, pos: Vec3 = M): Make => (b) => void machine(b.creative([pos[0] - 1, pos[1], pos[2]], 32, 2), 'lathe', { items: [['minecraft:warped_button', 64]], data, ...o }, 'lv', pos)
  const SMALL = 'tin_small_item_pipe'

  it('[GT-AUTO-OUTPUT] 出す面の先の入れ物と、パイプの先を、届く順に出す', async () => {
    const r = await run((b) => {
      lathe(auto('east'), {}, [1, 0, 1])(b)
      b.itemPipe([2, 0, 1], 'brass_normal_item_pipe', ['west', 'north', 'south']).barrel([2, 0, 0]).itemPipe([2, 0, 2], 'osmium_normal_item_pipe', ['north', 'south'])
      b.barrel([2, 0, 3], [], 'minecraft:chest')
    })
    expect(r.messages).toBe('')
    expect(r.at([1, 0, 1])).toMatchObject({ 物が届く先: '1. minecraft:barrel（2, 0, 0）、2. minecraft:chest（2, 0, 3）' })
    expect(r.at([2, 0, 1])).toEqual({ 通せる量: '1 秒に 64 個', 優先の値: '2,048（通った合計が小さい先から届く）', 通る物: expect.stringMatching(/^平均 1 分に 7\d(\.\d+)? 個$/) })
    expect(r.at([2, 0, 2])).not.toHaveProperty('通る物')
    expect(r.notes).toContain('いつも 1 番目の先に届く')
    const near = await run((b) => void lathe(auto('east'))(b.barrel([2, 0, 0])))
    expect(near.at(M)).toMatchObject({ 物が届く先: 'minecraft:barrel（2, 0, 0）' })
  })

  it('[GT-AUTO-OUTPUT] 出す面の先に、受けるものがないときは知らせる', async () => {
    const next = async (make: Make): Promise<boolean> => (await messages((b) => (lathe(auto('east'))(b), make(b)))).includes('物を受けるブロックがありません')
    const mixer = (b: GtBuild, out: string, allow = 0): GtBuild => machine(b, 'mixer', { data: { outputFacingItems: nbt.string(out), allowInputFromOutputSideItems: nbt.byte(allow) } }, 'lv', [2, 0, 0])
    expect(await Promise.all([
      next(() => {}),
      next((b) => b.other([2, 0, 0], 'minecraft:stone')),
      next((b) => b.itemPipe([2, 0, 0], SMALL, ['up'])),
      next((b) => b.itemPipe([2, 0, 0], SMALL, ['west', 'east'], ['west']).barrel([3, 0, 0])),
      next((b) => mixer(b, 'west')),
      next((b) => b.device([2, 0, 0], 'lv_output_bus')),
      next((b) => machine(b, 'chemical_reactor', { data: {} }, 'lv', [2, 0, 0]).other([2, 0, 0], 'a:b')),
    ])).toEqual([true, true, true, true, true, true, true])
    expect(await Promise.all([
      next((b) => mixer(b, 'west', 1)),
      next((b) => mixer(b, 'up')),
      next((b) => b.device([2, 0, 0], 'lv_input_bus')),
      next((b) => b.other([2, 0, 0], 'minecraft:furnace')),
    ])).toEqual([false, false, false, false])
    // 設定がない機械は、ほかの方法で取り出すとみなす
    expect(await messages(lathe({}))).toBe('')
    // 材料がなければ、出すものもない
    expect(await messages(lathe(auto('east', 'east'), { items: [] }))).toBe('')
  })

  it('ほかの Mod のブロックは、生データがあれば受けるとみなす', async () => {
    const r = await run(lathe(auto('east')))
    expect(r.messages).toContain('1 台')
    const fx = new GtBuild()
    lathe(auto('east'))(fx)
    fx.fx.place([2, 0, 0], 'a:box', {}, nbt.compound({ id: nbt.string('a:box') }))
    const other = await run(fx.done().toBlueprint())
    expect([other.messages, other.notes.includes('ほかの Mod のブロックは、生データがあれば')]).toEqual(['', true])
  })

  it('[GT-ITEM-RATE] パイプの量が足りないときと、同じ入れ物に 2 か所からつながるときは知らせる', async () => {
    const quick: RecipeBook = { ...TEST_BOOK, recipes: [readRecipe('a:q', { type: 'gtceu:lathe', duration: 20, tickInputs: { eu: [{ content: 8 }] }, inputs: { item: [{ content: { type: 'gtceu:sized', count: 1, ingredient: { item: 'minecraft:dirt' } } }] }, outputs: { item: [{ content: { type: 'gtceu:sized', count: 40, ingredient: { item: 'minecraft:stone' } } }] } })!] }
    const make = (id: string): Make => (b) => (lathe(auto('east'), { items: [['minecraft:dirt']] })(b), void b.itemPipe([2, 0, 0], id, ['west', 'east']).barrel([3, 0, 0]))
    expect(await messages(make(SMALL), { book: quick })).toContain('できる物は 1 秒に 40 個ですが、通せるのは 16 個までです')
    expect(await messages(make('brass_normal_item_pipe'), { book: quick })).toBe('')
    const twice = await messages((b) => (lathe(auto('east'))(b), void b.itemPipe([2, 0, 0], SMALL, ['west', 'east', 'south']).itemPipe([2, 0, 1], SMALL, ['north', 'east']).itemPipe([3, 0, 1], SMALL, ['west', 'north']).barrel([3, 0, 0])))
    expect(twice).toContain('2 か所からつながっています')
    // 2 台が同じパイプに入れる
    expect(await messages((b) => (make(SMALL)(b), lathe(auto('down'), {}, [2, 1, 0])(b), void b.itemPipe([2, 0, 0], SMALL, ['west', 'up', 'east'])), { book: quick })).toContain('通せるのは 16 個')
  })

  it('[GT-AUTO-OUTPUT] 機械が出した液体が、発電機の燃料になる', async () => {
    const gas: RecipeBook = { ...TEST_BOOK, recipes: [readRecipe('a:g', { type: 'gtceu:electrolyzer', duration: 20, tickInputs: { eu: [{ content: 8 }] }, inputs: { item: [{ content: { type: 'gtceu:sized', count: 1, ingredient: { item: 'minecraft:dirt' } } }] }, outputs: { fluid: [{ content: { amount: 2, value: [{ fluid: 'gtceu:methane' }] } }, { content: { amount: 2, value: [{ tag: 'a:none' }] } }] } })!] }
    const electrolyzer = (b: GtBuild): GtBuild => machine(b.creative([0, 0, 0], 32, 1), 'electrolyzer', { items: [['minecraft:dirt']], data: auto(null, 'east') })
    const fuel = await run((b) => void box(electrolyzer(b).machine([2, 0, 0], 'lv_gas_turbine', [0, 0, 1, 0], { facing: 'east' }), [3, 0, 0], 4, 0), { book: gas })
    expect(fuel.at(M)).toMatchObject({ 出した液体: '平均 2 mB/秒' })
    expect(fuel.at([2, 0, 0])).toMatchObject({ 燃料: 'gtceu:methane 2 mB/秒' })
    expect(fuel.messages).toContain('届く燃料が足りません')
    expect(await messages((b) => void electrolyzer(b), { book: gas })).toContain('液体を受けるブロックがありません')
    expect(await messages((b) => void electrolyzer(b).other([2, 0, 0], 'minecraft:stone'), { book: gas })).toContain('液体を受けるブロック')
    const foreign = new GtBuild()
    electrolyzer(foreign).fx.place([2, 0, 0], 'a:tank', {}, nbt.compound({ id: nbt.string('a:tank') }))
    expect((await run(foreign.done().toBlueprint(), { book: gas })).messages).toBe('')
    // 届いた先の動きを計算しないタンクには、全部入るとみなす
    expect((await run((b) => void electrolyzer(b).device([2, 0, 0], 'lv_super_tank'), { book: gas })).at(M)).not.toHaveProperty('出した液体')
  })

  it('つながりの生データがないパイプは、隣の全部につながるとみなす', async () => {
    const fx = new GtBuild()
    lathe(auto('east'))(fx)
    fx.barrel([3, 0, 0]).fx.place([2, 0, 0], `gtceu:${SMALL}`, { waterlogged: 'false' })
    const r = await run(fx.done().toBlueprint())
    expect([r.messages, r.notes.includes('つながりの生データのない物のパイプ')]).toEqual(['', true])
  })

  it('[GT-AUTO-OUTPUT] 出口がいっぱいなら止まり、空くと動く', () => {
    const start = (stones: number, make: Make) => {
      const bp = build((b) => (lathe(auto('east'), { itemsOut: [['minecraft:lever', 64], ['minecraft:stone', stones]], energy: 2048 })(b), make(b)))
      return setUpGt({ bp, book: TEST_BOOK, log: new AssumptionLog(), loads: new Map() })
    }
    const runs = (make: Make): number => {
      const { world, devices } = start(64, make)
      world.run(200)
      return (devices.find((d) => d.block.kind === 'machine')!.device as Machine).finished
    }
    expect([runs(() => {}), runs((b) => b.barrel([2, 0, 0]))]).toEqual([0, 3])
  })

  it('[GT-AUTO-OUTPUT] できた液体は、同じ液体のタンクか、空のタンクに入る', () => {
    const WATER = 'minecraft:water'
    const fluids = (ids: readonly string[]) => ids.map((id) => ({ fluids: id ? [id] : [], tags: [], amount: 60 }))
    const of = (ids: readonly string[], tanks: { id: string; count: number }[]): Outbox => new Outbox([0, 0, 0], null, 'up', [], fluids(ids), { slots: 0, tanks: 2, size: 100 }, [], tanks, 0)
    const water = (count: number) => ({ id: WATER, count })
    expect([of([WATER], [water(30)]), of([WATER], [water(50)]), of(['a:b'], [water(1)]), of(['a:b', 'a:c'], [water(1)]), of(['a:b'], [water(1), water(0)]), of([''], [])].map((o) => o.fits())).toEqual([true, false, true, false, true, true])
  })
})

describe('プラグインと表', () => {
  it('GregTech の、電気の計算で扱うブロックがあるときだけ動く', () => {
    const supports = (id: string) => gregtechPlugin().supports(blueprintFixture({ dataVersion: 3465 }).place([0, 0, 0], id, {}).toBlueprint(), null)
    expect(['gtceu:lv_lathe', 'gtceu:tin_single_wire', 'gtceu:bronze_crate', 'minecraft:stone'].map(supports)).toEqual([true, true, false, false])
  })

  it('[GT-BLOCKS] 名前から、段・本数・枠の数を決める', () => {
    const of = (path: string) => gtBlockOf(new ResourceLocation('gtceu', path))
    expect([of('mv_transformer_4a'), of('ev_charger_4x'), of('hv_steam_turbine')]).toMatchObject([{ kind: 'transformer', tier: 2, amps: 4 }, { kind: 'charger', tier: 4, slots: 4 }, { kind: 'generator', recipe: 'steam_turbine' }])
    expect([of('lv_fisher'), of('steel_block'), of('unknown_single_wire'), of('iridium_single_wire'), of('lp_steam_miner')]).toEqual([null, null, null, null, null])
    // 超伝導の素材には、被覆のある電線がない
    expect([of('manganese_phosphide_single_cable'), of('manganese_phosphide_single_wire')]).toMatchObject([null, { loss: 0 }])
    expect(gtBlockOf(new ResourceLocation('minecraft', 'stone'))).toBeNull()
    expect(tierOf(1e12)).toBe(14)
    expect([tankSize('fixed', 1), tankSize('large', 5), tankSize('default', 4), tankSize('default', 5), tankSize('capped', 5)]).toEqual([16_000, 64_000, 32_000, 64_000, 16_000])
  })

  it('[GT-TAGS] タグを、名前の決まりと例外の表で読む', () => {
    expect(itemInTag(null, 'forge:plates/steel', 'gtceu:steel_plate')).toBe(true)
    expect(itemsOfTag(null, 'forge:ingots/iron')).toEqual(['minecraft:iron_ingot'])
    expect(itemsOfTag({ ...TEST_BOOK, itemTags: { 'a:b': ['a:c'] } }, 'a:b')).toEqual(['a:c'])
    expect([fluidInTag(null, 'forge:water', 'minecraft:water'), fluidInTag(null, 'forge:oxygen', 'gtceu:oxygen'), fluidInTag(null, 'a:x', 'gtceu:x')]).toEqual([true, true, false])
    expect(fluidInTag({ ...TEST_BOOK, fluidTags: { 'a:x': ['a:y'] } }, 'a:x', 'a:y')).toBe(true)
  })

  it('物と液体の生データ。形の違う項目は飛ばす', () => {
    const list = (...tags: RawNbt[]): RawNbt => nbt.compound({ Items: nbt.list('compound', tags) }) as RawNbt
    expect(readStacks(list(nbt.compound({}) as RawNbt, nbt.compound({ id: nbt.string('a:b') }) as RawNbt))).toEqual([{ id: 'a:b', count: 1, tag: null }])
    expect(readStacks(nbt.compound({ Items: nbt.list('int', [nbt.int(1)]) }) as RawNbt)).toEqual([])
    expect(readFluids(nbt.compound({ storages: nbt.list('int', [nbt.int(1)]) }) as RawNbt)).toEqual([])
    expect(readFluids(nbt.compound({ storages: nbt.list('compound', [nbt.compound({ p: nbt.compound({ FluidName: nbt.string('a:b') }) })]) }) as RawNbt)).toEqual([])
    const tag = nbt.compound({ Infinite: nbt.byte(1) })
    expect(batteryOf({ id: 'gtceu:max_battery', count: 1, tag: tag.type === 'compound' ? tag : null })).toMatchObject({ infinite: true, charge: 2 ** 63 })
    expect([batteryOf({ id: 'a:b', count: 1, tag: null }), batteryOf({ id: 'gtceu:energy_module', count: 2, tag: null })]).toEqual([null, null])
  })

  it('重なる数と、燃料と、レシピの選び方の端の場合', () => {
    expect(['minecraft:stone', 'a:b', 'gtceu:steel_gear', 'gtceu:small_steel_gear', 'gtceu:empty_spray_can', 'gtceu:red_dye_spray_can'].map(stackSize)).toEqual([64, 64, 16, 64, 64, 1])
    const fuel: RecipeBook = { ...TEST_BOOK, recipes: [readRecipe('a:f', { type: 'gtceu:gas_turbine', duration: 7, tickOutputs: { eu: [{ content: 32 }] }, inputs: { fluid: [{ content: { amount: 3, value: { fluid: 'a:gas' } } }] } })!] }
    expect(fuelOf(fuel, 'gas_turbine', 'a:gas')).toEqual({ amount: 3, ticks: 7, power: 32, source: 'modpack' })
    expect([fuelOf(fuel, 'gas_turbine', 'a:x'), fuelOf(null, 'gas_turbine', 'a:x'), fuelOf(null, 'gas_turbine', 'gtceu:water')]).toEqual([null, null, null])
    const empty = { items: [], fluids: [], circuit: null, itemsOut: [], fluidsOut: [] }
    expect(pickRecipe(TEST_BOOK, 'mixer', MACHINES.mixer!, 1, { ...empty, circuit: 3, items: [{ id: 'minecraft:warped_button', count: 9, tag: null }] }, null)).toEqual({ problem: 'noRecipe' })
  })

  it('[GT-NBT-TURN] 回すと、電線のつながり・出口の面・カバーの面も移る', () => {
    const t = rotationAbout({ min: [0, 0, 0], max: [2, 2, 2] }, 1)
    const data = nbt.compound({
      connections: nbt.int(0b000100),
      blockedConnections: nbt.byte(0b000011),
      outputFacingItems: nbt.string('north'),
      outputFacingFluids: nbt.string('x'),
      cover: nbt.compound({ north: nbt.compound({}), id: nbt.int(1) }),
    }) as RawNbt
    const moved = transformGtBlockEntity(state('gtceu:tin_single_cable'), data, t)!.nbt
    const side = (moved.value.get('outputFacingItems') as { value: string }).value
    expect(['east', 'west']).toContain(side)
    expect(moved.value.get('connections')).toEqual(nbt.int(side === 'east' ? 0b100000 : 0b010000))
    expect(moved.value.get('blockedConnections')).toEqual(nbt.byte(0b000011))
    expect(moved.value.get('outputFacingFluids')).toEqual(nbt.string('x'))
    expect([...(moved.value.get('cover') as RawNbt).value.keys()]).toEqual([side, 'id'])
    expect(transformGtBlockEntity(state('minecraft:stone'), data, t)).toBeNull()
    const odd = nbt.compound({ connections: nbt.long(4n) }) as RawNbt
    expect(transformGtBlockEntity(state('gtceu:tin_single_cable'), odd, t)!.nbt).toEqual(odd)
  })

  it('[GT-PORTS] 物と液体の口。物の行き先は計算しない', async () => {
    const table = await GREGTECH_TRANSPORT.load()
    const port = (id: string) => table.contact(state(id))
    expect(port('gtceu:lv_lathe[facing=north]')).toMatchObject({ items: true })
    expect(port('gtceu:oil')).toMatchObject({ fluidBlock: 'gtceu:oil' })
    expect(port('gtceu:rubber_leaves')).toBeTruthy()
    expect(port('gtceu:lv_super_chest[facing=north]')).toMatchObject({ items: true })
    expect(port('gtceu:lv_super_tank[facing=north]')?.fluids).not.toContain('north')
    expect([port('gtceu:lp_steam_furnace[facing=north]'), port('gtceu:hp_steam_solid_boiler[facing=north]')]).toMatchObject([{ items: true, fluids: [...DIRECTIONS] }, { items: true, fluids: [...DIRECTIONS] }])
    expect(port('gtceu:hp_steam_solar_boiler[facing=north]')?.items ?? false).toBe(false)
    expect(port('gtceu:bronze_crate')).toMatchObject({ items: true })
    expect(port('gtceu:lv_input_bus[facing=north]')).toMatchObject({ items: true })
    expect(port('gtceu:bronze_drum')?.fluids).toContain('up')
    expect(port('gtceu:lv_input_hatch[facing=north]')).toMatchObject({ items: true })
    expect([port('gtceu:lv_energy_input_hatch[facing=north]')?.items ?? false, port('gtceu:steel_block')?.items ?? false]).toEqual([false, false])
    expect(uncalculatedReason([GREGTECH_UNCALCULATED], 'gtceu', 'electric_blast_furnace')).toContain('組み立てる形')
  })
})
