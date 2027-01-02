import { describe, expect, it } from 'vitest'
import { state } from '../../../tests/fixtures/blueprintFixture'
import { IfBuild, type IfItem, type IfOptions, type IfTank } from '../../../tests/fixtures/industrialforegoing/ifBuild'
import { TEST_BOOK } from '../../../tests/fixtures/industrialforegoing/ifRigs'
import { mirrorWithin, rotationAbout } from '../../domain/blockTransform'
import { nbt, type NbtTag } from '../../domain/nbt'
import type { Vec3 } from '../../domain/vec3'
import { readRecipe, type ProcessingRecipe, type RecipeBook } from '../../io/modpack/recipes'
import { AssumptionLog } from '../assumptionLog'
import type { CalcMode, CalcModpack } from '../calcPlugin'
import { MYCELIAL, type Mycelial } from './ifBlocks'
import { burnOf } from './ifFuels'
import { PUSH_LIMIT } from './ifLinks'
import { IF_ITEM_PORT, industrialForegoingPlugin, runIndustrialForegoing, transformIfBlockEntity } from './ifPlugin'
import { evaluateIf, key } from './ifPower'
import { workArea } from './ifRange'
import { sideAt } from './ifStores'
import { INDUSTRIAL_FOREGOING_TRANSPORT } from './ifTransport'
import { IF_CONFIGS, loadIfValues } from './ifValues'

type Make = (b: IfBuild) => unknown
const build = (make: Make) => {
  const b = new IfBuild()
  make(b)
  return b.fx.toBlueprint()
}
/** configs は、ファイルの名前の一部 → 中身。all なら、ほかのファイルは空 */
const packOf = (configs: Readonly<Record<string, string>> | 'all' | null = null, book: RecipeBook | null = TEST_BOOK): CalcModpack => ({
  hasNamespace: () => true,
  config: async (path) => (configs === null ? null : configs === 'all' ? '' : (Object.entries(configs).find(([k]) => path.includes(k))?.[1] ?? null)),
  ...(book ? { recipeBook: async () => book } : {}),
})
const bookOf = (jsons: readonly object[], itemTags: RecipeBook['itemTags'] = {}): RecipeBook => ({ ...TEST_BOOK, recipes: jsons.map((j, i) => readRecipe(`t:r${i}`, j as never)).filter((r): r is ProcessingRecipe => r !== null), itemTags })

interface Options {
  readonly configs?: Readonly<Record<string, string>>
  readonly book?: RecipeBook | null
  readonly mode?: CalcMode
  readonly made?: string
}
const AT: Vec3 = [3, 3, 3]
async function evaluate(make: Make, o: Options = {}) {
  const log = new AssumptionLog()
  const values = await loadIfValues(packOf(o.configs ?? null))
  const r = evaluateIf({ bp: build(make), values, book: o.book === undefined ? TEST_BOOK : o.book, mode: o.mode ?? 'saved', log }, new Map(o.made ? [[key(AT), o.made]] : []))
  const at = (pos: Vec3) => r.devices.find((d) => d.pos.join() === pos.join())!
  return { ...r, at, supplyAt: (pos: Vec3) => r.supply.get(at(pos)), assumptions: log.list().map((a) => a.message).join('\n') }
}
const one = async (id: string, o: IfOptions = {}, more: Options & { around?: Make } = {}) => {
  const r = await evaluate((b) => {
    b.machine(AT, id, o)
    more.around?.(b)
  }, more)
  return { ...r.at(AT), assumptions: r.assumptions }
}
const planAt = async (...args: Parameters<typeof one>) => (await one(...args)).plan!
const run = (make: Make, ctx: object = {}) => runIndustrialForegoing(build(make), { pack: packOf('all'), ports: [], ...ctx } as never)
const messages = async (make: Make, ctx?: object) => (await run(make, ctx)).issues.map((i) => i.message).join('\n')
const valuesAt = async (make: Make, ctx?: object, pos = AT) => Object.fromEntries((await run(make, ctx)).probes!.find((p) => p.pos.join() === pos.join())!.values.map((v) => [v.label, v.value.value]))

const IF = (s: string): string => `industrialforegoing:${s}`
const WATER = 'minecraft:water'
const LAVA = 'minecraft:lava'
const slot = (id: string, count = 64, tag?: Record<string, NbtTag>): Readonly<Record<number, IfItem>> => ({ 0: tag ? [id, count, tag] : [id, count] })
const SLUDGE: IfOptions = { tanks: { sludge: [IF('sludge'), 8000] } }
const ORE = 'forge:raw_materials/iron'
const enchants = (key: string, ...list: (readonly [string, number])[]) => ({ [key]: nbt.list('compound', list.map(([id, lvl]) => nbt.compound({ id: nbt.string(id), lvl: nbt.int(lvl) }))) })

describe('設定と生データ', () => {
  it('[IF-CONFIG] 設定の数を使い、ない項目とファイルは初期値を使う', async () => {
    const agriculture = '[MachineAgricultureHusbandryConfig]\n[MachineAgricultureHusbandryConfig.SewageComposterConfig]\nmaxProgress = 40\npowerPerTick = "x"'
    const d = await one('sewage_composter', { tanks: { sewage: [IF('sewage'), 3000] } }, { configs: { agriculture } })
    expect([d.cycle, d.use]).toEqual([40, 40])
    const v = await loadIfValues(packOf({ agriculture }))
    expect(v.source).toBe('builtin')
    expect(v.notes[0]).toContain(`${IF_CONFIGS.core}・`)
    expect((await loadIfValues(packOf('all'))).notes).toEqual([])
    expect((await loadIfValues(packOf('all'))).source).toBe('modpack')
    expect((await loadIfValues(null)).notes[0]).toContain('Modpack がない')
    // 長さが設定で変わらない機械と、電気が設定で変わらない機械
    const resource = '[MachineResourceProductionConfig.DyeMixerConfig]\nmaxProgress = 7\npowerPerTick = 9'
    const dye = await one('dye_mixer', { slots: { inputRed: slot('minecraft:red_dye'), inputGreen: slot('minecraft:green_dye'), inputBlue: slot('minecraft:blue_dye') } }, { configs: { resource } })
    expect([dye.cycle, dye.use]).toEqual([100, 30])
  })

  it('[IF-NBT] 枠・液体・電気の生データを読み、壊れた枠は飛ばす', async () => {
    const entry = (o: Record<string, NbtTag>) => nbt.compound(o)
    const Items = nbt.list('compound', [entry({ Slot: nbt.int(0), id: nbt.string('minecraft:carrot') }), entry({ Slot: nbt.int(1), id: nbt.string('minecraft:carrot'), Count: nbt.byte(0) }), entry({ id: nbt.string('minecraft:carrot'), Count: nbt.byte(1) }), entry({ Slot: nbt.int(3), Count: nbt.byte(1) }), entry({ Slot: nbt.int(2), id: nbt.string('minecraft:potato'), Count: nbt.byte(5) })])
    const plan = await planAt('bioreactor', { tanks: { water: [WATER, 16_000] }, data: { input: nbt.compound({ Inventory: nbt.compound({ Items }) }) } })
    expect(plan.uses.map((u) => u.what)).toEqual(['minecraft:potato', WATER])
    expect((await planAt('bioreactor', { data: { input: nbt.compound({ Items: nbt.list('int', [nbt.int(1)]) }) } })).idle).toBe('materials')
    expect((await one('infinity_charger', { energy: 500 })).stored).toBe(500)
    expect((await one('sludge_refiner', { energy: 500 })).stored).toBe(500)
    const bare = await evaluate((b) => b.fx.place(AT, IF('sludge_refiner'), { subfacing: 'north' }))
    expect((await valuesAt((b) => b.fx.place(AT, IF('sludge_refiner'), { subfacing: 'north' })))['ためた電気']).toBe('0 / 10,000 FE')
    // 枠の番号の小さい物を先に使う
    expect((await planAt('spores_recreator', { data: { input: nbt.compound({ Items: nbt.list('compound', [1, 0].map((n) => entry({ Slot: nbt.int(n), id: nbt.string(`a:${n}`), Count: nbt.byte(1) }))) }) } })).uses[0]!.what).toBe('a:0')
    expect([bare.at(AT).stored, bare.at(AT).plan!.idle]).toEqual([0, 'materials'])
  })
})

describe('電気で動く機械', () => {
  it('[IF-PROCESS] 1 tick ごとに電気を使い、長さの tick で終わる', async () => {
    const d = await one('sludge_refiner', SLUDGE)
    expect([d.cycle, d.use, d.unknownUse, d.plan!.runs, d.operations]).toEqual([100, 40, 0, 16, 1])
  })

  it('[IF-WORK][IF-WORK-WAIT] まとめて電気を使い、仕事ごとの割合だけ待つ', async () => {
    const d = await one('stasis_chamber')
    expect([d.cycle, d.use]).toEqual([25, 40])
  })

  it('[IF-ADDON] 速度・効率・処理・範囲のアドオン', async () => {
    const cycles = async (addons: IfOptions['addons']) => {
      const d = await one('sludge_refiner', { ...SLUDGE, addons: addons! })
      return [d.cycle, d.use, d.operations]
    }
    expect(await cycles({ speed: 3 })).toEqual([34, 40, 1])
    expect(await cycles({ efficiency: 0.9 })).toEqual([90, 40, 1])
    expect(await cycles({ processing: 2 })).toEqual([100, 40, 2])
    const d = await one('stasis_chamber', { addons: { processing: 3 } })
    expect(d.use).toBe(120)
    // 種類の分からないアドオンは、何もしない
    expect((await one('sludge_refiner', { ...SLUDGE, slots: { augmentInventory: slot('a:b', 1) } })).cycle).toBe(100)
  })

  it('[IF-PROCESS-STOP][IF-WORK-SLOW] 電気が足りないと、1 つめは終わらず、2 つめは遅くなる', async () => {
    const gen: Make = (b) => b.machine([3, 2, 3], 'pitiful_generator', { slots: { fuel: slot('minecraft:coal') } })
    expect(await messages((b) => (gen(b), b.machine(AT, 'sludge_refiner', SLUDGE)))).toContain('仕事が終わりません')
    expect(await messages((b) => (gen(b), b.machine(AT, 'stasis_chamber')))).toContain('機械 1 台が遅くなります')
    const v = await valuesAt((b) => (gen(b), b.machine(AT, 'sludge_refiner', SLUDGE)))
    expect(v['電気']).toBe('足りない')
    expect(v).not.toHaveProperty('1 秒にできる物')
  })

  it('[IF-UNPOWERED] 水を集める機械と液体抽出機は、電気がなくても動く', async () => {
    const around: Make = (b) => b.block([3, 2, 3], WATER, { level: '0' }).block([3, 4, 3], WATER).block([2, 3, 3], WATER, { level: '3' })
    const d = await one('water_condensator', {}, { around })
    expect([d.cycle, d.slowCycle, d.plan!.makes[0]!.amount, d.plan!.unpowered!.makes[0]!.amount]).toEqual([10, 50, 200, 100])
    const v = await valuesAt((b) => (b.machine(AT, 'water_condensator'), around(b)))
    expect([v['1 回の時間'], v['1 回にできる物'], v['電気']]).toEqual(['2.5 秒', 'minecraft:water 100 mB', '出どころがない'])
  })

  it('[IF-NEEDS] まわりで決まる機械は、仕事が続いたときの電気だけを出す', async () => {
    const d = await one('mob_crusher')
    expect([d.use, d.unknownUse, d.plan!.unsure]).toEqual([0, 5, true])
    const v = await valuesAt((b) => b.machine(AT, 'mob_crusher'))
    expect(v['使用（仕事が続いたときの平均）']).toBe('5 FE/t')
    expect(await valuesAt((b) => b.machine(AT, 'mechanical_dirt'))).toHaveProperty('使用（仕事が続いたときの平均）')
    // 中に物があれば動くかもしれない機械
    expect((await planAt('potion_brewer')).idle).toBe('materials')
    expect((await planAt('potion_brewer', {}, { mode: 'running' })).idle).toBeUndefined()
    expect((await one('potion_brewer', { slots: { bottleInput: slot('minecraft:potion', 1) } })).unknownUse).toBe(80)
    const enchanted = { inputEnchantedItem: slot('minecraft:iron_sword', 1) }
    expect((await planAt('enchantment_extractor', { slots: enchanted })).runs).toBe(Infinity)
    expect((await planAt('enchantment_extractor', { slots: enchanted, data: { extractEnchants: nbt.byte(1) } })).idle).toBe('materials')
  })

  it('[IF-PLACER] 設置機は、電気がたまっていれば動き、減らさない', async () => {
    const d = await one('block_placer')
    expect([d.use, d.unknownUse, d.holds]).toEqual([0, 0, 1000])
    expect(await valuesAt((b) => b.machine(AT, 'block_placer'))).toMatchObject({ 要る電気: '1,000 FE', 電気: '出どころがない' })
    const supply = async (make: Make) => (await evaluate(make)).supplyAt(AT)
    expect(await supply((b) => b.machine(AT, 'block_placer', { energy: 1000 }))).toBeUndefined()
    expect(await supply((b) => b.machine(AT, 'block_placer').power([3, 4, 3]))).toBeUndefined()
    expect(await supply((b) => b.machine(AT, 'block_placer').machine([3, 4, 3], 'pitiful_generator', { slots: { fuel: slot('minecraft:coal') } }))).toBeUndefined()
    expect(await supply((b) => b.machine(AT, 'block_placer').machine([3, 4, 3], 'pitiful_generator'))).toBe('noSource')
  })

  it('[IF-OUTPUT] できた物が入らなければ止まる。押し出す面があれば動く', async () => {
    const input: IfOptions = { tanks: { sewage: [IF('sewage'), 3000] } }
    const full = Object.fromEntries(Array.from({ length: 12 }, (_, i) => [i, ['minecraft:dirt', 64] as const]))
    expect((await planAt('sewage_composter', { ...input, slots: { fertilizerOutput: full } })).idle).toBe('full')
    expect((await planAt('sewage_composter', { ...input, slots: { fertilizerOutput: { ...full, 11: [IF('fertilizer'), 62] } } })).runs).toBe(2)
    expect((await planAt('sewage_composter', { ...input, slots: { fertilizerOutput: { ...full, 11: [IF('fertilizer'), 62, { a: nbt.int(1) }] } } })).idle).toBe('full')
    expect((await planAt('sewage_composter', { ...input, slots: { fertilizerOutput: full }, faces: { fertilizerOutput: { TOP: 'PUSH' } } })).runs).toBe(3)
    expect(await messages((b) => b.machine(AT, 'sewage_composter', { ...input, slots: { fertilizerOutput: full } }))).toContain('出口から取り出してください')
  })

  it('[IF-REDSTONE] 赤石の設定で止まる', async () => {
    const paused = async (redstone: string, on: boolean) => (await one('sludge_refiner', { ...SLUDGE, redstone }, on ? { around: (b) => b.block([2, 3, 3], 'minecraft:redstone_block') } : {})).paused
    expect(await paused('ignore', true)).toBeUndefined()
    expect([await paused('no_redstone', true), await paused('no_redstone', false)]).toEqual(['redstone', undefined])
    expect([await paused('with_redstone', true), await paused('with_redstone', false)]).toEqual([undefined, 'redstone'])
    expect(await paused('once', false)).toBe('once')
    expect(await messages((b) => b.machine(AT, 'sludge_refiner', { ...SLUDGE, redstone: 'once' }))).toContain('信号が来るたびに 1 回')
    expect(await messages((b) => b.machine(AT, 'sludge_refiner', { ...SLUDGE, redstone: 'with_redstone' }))).toContain('赤石の設定で')
  })

  it('[IF-RANGE] 向きとアドオンで範囲が決まる', async () => {
    expect(workArea('behind', [5, 5, 5], 'north', null)).toEqual({ from: [5, 5, 6], to: [5, 5, 6] })
    expect(workArea('behind', [5, 5, 5], 'east', 1)).toEqual({ from: [0, 5, 3], to: [4, 5, 7] })
    expect(workArea('topUp', [5, 5, 5], 'east', 0)).toEqual({ from: [4, 7, 4], to: [6, 7, 6] })
    expect(workArea('top', [5, 5, 5], 'up', null)).toEqual({ from: [5, 6, 5], to: [5, 6, 5] })
    expect(workArea('bottom', [5, 5, 5], 'north', null)).toEqual({ from: [4, 4, 4], to: [6, 4, 6] })
    expect(workArea('laser', [5, 5, 5], 'up', null)).toEqual({ from: [4, 2, 4], to: [6, 4, 6] })
    expect((await valuesAt((b) => b.machine(AT, 'plant_gatherer', { addons: { range: 1 } })))['仕事をする範囲']).toContain('5×1×5')
    // 範囲アドオンを入れられない機械には、効かない
    expect((await one('block_breaker', { addons: { range: 1 } })).area).toEqual({ from: [3, 3, 4], to: [3, 3, 4] })
  })
})

describe('材料から物を作る機械', () => {
  const MIX = { type: IF('dissolution_chamber'), input: [{ item: 'a:x' }, { tag: 'a:ys' }], inputFluid: '{Amount:100,FluidName:"minecraft:water"}', output: { item: 'a:z', count: 2 }, processingTime: 50, outputFluid: '{Amount:30,FluidName:"minecraft:lava"}' }
  const book = bookOf([MIX, { ...MIX, input: [{ item: 'a:one' }], output: { item: 'a:w' }, outputFluid: '' }], { 'a:ys': ['a:y', 'a:y2'] })
  const mix = (items: readonly IfItem[], amount = 250, more: Partial<IfOptions> = {}): IfOptions => ({ slots: { input: { ...items }, ...more.slots }, tanks: { inputFluid: [WATER, amount], ...more.tanks }, ...(more.faces ? { faces: more.faces } : {}) })
  const XY: readonly IfItem[] = [['a:x', 5], ['a:y2', 3]]

  it('[IF-DISSOLUTION] 過不足なく合うレシピで動く', async () => {
    const d = await one('dissolution_chamber', mix(XY), { book })
    expect([d.cycle, d.use, d.plan!.runs]).toEqual([50, 90, 2])
    expect(d.plan).toMatchObject({ uses: [{ what: 'a:x' }, { what: '#a:ys' }, { what: WATER, amount: 100 }], makes: [{ what: 'a:z', amount: 2 }, { what: LAVA, amount: 30 }] })
    const idle = async (o: IfOptions, b: RecipeBook | null = book) => (await planAt('dissolution_chamber', o, { book: b })).idle
    expect(await idle(mix([['a:x']]))).toBe('noRecipe')
    expect(await idle(mix([...XY, ['a:x']]))).toBe('noRecipe')
    expect(await idle(mix([['a:x', 5, { a: nbt.int(1) }], ['a:y']]))).toBe('noRecipe')
    expect(await idle(mix(XY, 99))).toBe('noRecipe')
    expect(await idle({ slots: { input: { ...XY } } })).toBe('noRecipe')
    expect(await idle({})).toBe('materials')
    expect(await idle(mix(XY), null)).toBe('noBook')
    expect(await idle(mix(XY), bookOf([MIX]))).toBe('noRecipe')
    // できた液体の入る所
    expect(await idle(mix(XY, 250, { tanks: { outputFluid: [WATER, 5] } }))).toBe('full')
    expect(await idle(mix(XY, 250, { tanks: { outputFluid: [LAVA, 15_980] } }))).toBe('full')
    expect(await idle(mix(XY, 250, { tanks: { outputFluid: [LAVA, 15_980] }, faces: { outputFluid: { TOP: 'PUSH' } } }))).toBeUndefined()
    expect((await planAt('dissolution_chamber', mix([['a:one']]), { book })).makes).toEqual([{ what: 'a:w', amount: 1, unit: '個' }])
  })

  it('[IF-DISSOLUTION] 作る物を選ぶと、材料が来続けるとみなす。合うものが 2 つなら知らせる', async () => {
    expect((await planAt('dissolution_chamber', {}, { book, made: 'a:z' })).runs).toBe(96)
    expect((await planAt('dissolution_chamber', {}, { book, made: 'a:none' })).idle).toBe('noRecipe')
    const two = bookOf([MIX, { ...MIX, output: { item: 'a:z2' } }], { 'a:ys': ['a:y2'] })
    const note = (b: RecipeBook | null) => run((x) => x.machine(AT, 'dissolution_chamber', mix(XY)), { pack: packOf('all', b) }).then((r) => r.assumptions.map((a) => a.message).join())
    expect((await planAt('dissolution_chamber', mix(XY), { book: two })).uncertain).toBe(true)
    expect(await note(two)).toContain('どれを使うか分からない')
    expect(await note(null)).toContain('レシピがない')
    const port = { kind: IF_ITEM_PORT, pos: AT, params: {}, items: { result: 'a:z' } }
    expect((await valuesAt((x) => x.machine(AT, 'dissolution_chamber'), { pack: packOf('all', book), ports: [port, { ...port, items: undefined }, { ...port, kind: 'x' }] }))['1 回にできる物']).toBe('a:z 2 個、minecraft:lava 30 mB')
  })

  it('[IF-LATEX][IF-COMPOSTER][IF-SLUDGE] 液体から作る機械', async () => {
    const latex = await planAt('latex_processing_unit', { tanks: { latex: [IF('latex'), 1600], water: [WATER, 2000] } })
    expect([latex.runs, latex.uses.map((u) => u.amount), latex.makes[0]!.what]).toEqual([2, [750, 500], IF('dryrubber')])
    expect((await planAt('latex_processing_unit', { tanks: { latex: [WATER, 1600] } })).idle).toBe('materials')
    expect((await planAt('sewage_composter', { tanks: { sewage: [IF('sewage'), 2500] } })).runs).toBe(2)
    expect((await planAt('sludge_refiner', SLUDGE)).makes[0]!.what).toBe(`#${IF('sludge')}`)
    const filled = await one('sludge_refiner', {}, { mode: 'running' })
    expect(filled.plan!.runs).toBe(Infinity)
    expect(filled.assumptions).toContain('足りるだけ入るとみなした')
  })

  it('[IF-SPORES] タグのあるきのこは水、ほかは溶岩', async () => {
    const use = async (id: string, b: RecipeBook | null, tank: IfTank = [WATER, 300]) => {
      const p = await planAt('spores_recreator', { slots: { input: slot(id, 2) }, tanks: { tank } }, { book: b })
      return [p.uses[1]!.what, p.runs]
    }
    const tags = bookOf([], { 'forge:mushrooms': ['minecraft:red_mushroom'] })
    expect(await use('minecraft:red_mushroom', tags)).toEqual([WATER, 2])
    expect(await use('minecraft:crimson_fungus', tags, [LAVA, 100])).toEqual([LAVA, 1])
    expect(await use('minecraft:crimson_fungus', null)).toEqual([LAVA, 0])
    expect(await use('minecraft:red_mushroom', null)).toEqual([WATER, 2])
    expect((await planAt('spores_recreator')).idle).toBe('materials')
  })

  const smelt = (from: string, result: string) => ({ type: 'minecraft:smelting', ingredient: { item: from }, result, experience: 0, cookingtime: 200 })
  it('[IF-FURNACE] 3 つの枠を 1 回で焼く', async () => {
    const b = bookOf([smelt('a:x', 'a:y'), smelt('a:p', 'a:q'), smelt('a:p', 'a:r')])
    const plan = await planAt('resourceful_furnace', { slots: { input: { 0: ['a:x', 3], 1: ['a:dirt', 3], 2: ['a:x', 2] } } }, { book: b })
    expect([plan.uses.length, plan.makes.map((m) => m.what), plan.uncertain]).toEqual([2, ['a:y', 'a:y'], undefined])
    const out = { output: { 0: ['a:z', 64], 1: ['a:z', 64], 2: ['a:z', 64] } } as const
    const why = async (slots: IfOptions['slots'], bk: RecipeBook | null = b) => (await planAt('resourceful_furnace', { slots: slots! }, { book: bk })).idle
    expect(await why({})).toBe('materials')
    expect(await why({ input: slot('a:x') }, null)).toBe('noBook')
    expect(await why({ input: slot('a:dirt') })).toBe('noRecipe')
    expect(await why({ input: slot('a:x'), ...out })).toBe('full')
    expect((await planAt('resourceful_furnace', { slots: { input: slot('a:p') } }, { book: b })).uncertain).toBe(true)
  })

  const ores = bookOf([], { [ORE]: ['minecraft:raw_iron'], 'forge:raw_materials/tin': ['a:raw_tin'], 'forge:dusts/iron': ['a:iron_dust'] })
  it('[IF-WASH] 粉のタグのある鉱石だけを洗う', async () => {
    const wash = (id: string, b: RecipeBook | null = ores, tanks: IfOptions['tanks'] = {}) => planAt('washing_factory', { slots: { input: slot(id, 5) }, tanks: { meatInput: [IF('meat'), 300], ...tanks } }, { book: b })
    expect((await wash('minecraft:raw_iron')).runs).toBe(3)
    expect((await wash('a:raw_tin')).idle).toBe('noRecipe')
    expect((await wash('minecraft:raw_iron', null)).idle).toBe('noBook')
    expect((await planAt('washing_factory')).idle).toBe('materials')
    // 中の液体の鉱石が違うと入らない
    expect((await wash('minecraft:raw_iron', ores, { meatOutput: [IF('raw_ore_meat'), 100, 'forge:raw_materials/tin'] })).idle).toBe('full')
    expect((await wash('minecraft:raw_iron', ores, { meatOutput: [IF('raw_ore_meat'), 7800, ORE] })).runs).toBe(2)
  })

  it('[IF-SIEVE] 鉱石の液体と砂から、粉を作る', async () => {
    const sieve = (o: { ore?: string; sand?: number; out?: IfItem; push?: boolean }, b: RecipeBook | null = ores) =>
      planAt('fluid_sieving_machine', { tanks: { input: [IF('fermented_ore_meat'), 500, ...(o.ore === '' ? [] : [o.ore ?? ORE])] as unknown as IfTank }, slots: { sand: slot('minecraft:sand', o.sand ?? 3), ...(o.out ? { output: { 0: o.out } } : {}) }, ...(o.push ? { faces: { output: { TOP: 'PUSH' } } } : {}) }, { book: b })
    expect((await sieve({})).runs).toBe(3)
    expect((await sieve({ ore: '' })).idle).toBe('materials')
    expect((await planAt('fluid_sieving_machine')).idle).toBe('materials')
    expect((await sieve({ ore: 'forge:raw_materials/tin' })).idle).toBe('noRecipe')
    expect((await sieve({ sand: 9, out: ['a:iron_dust', 62] })).runs).toBe(2)
    expect((await sieve({ out: ['a:dirt', 1] })).idle).toBe('full')
    expect((await sieve({ out: ['a:iron_dust', 1] }, null)).idle).toBe('full')
    expect((await sieve({ out: ['a:dirt', 1], push: true })).runs).toBe(3)
  })

  it('[IF-FERMENT] 始める量がたまると、選んだ倍率に増やす', async () => {
    const ferment = (amount: number, data: Record<string, number> = {}, tanks: IfOptions['tanks'] = {}) =>
      one('fermentation_station', { tanks: { input: [IF('raw_ore_meat'), amount, ORE], ...tanks }, data: Object.fromEntries(Object.entries(data).map(([k, v]) => [k, nbt.int(v)])) })
    const d = await ferment(4000)
    expect([d.cycle, d.plan!.makes[0]!.amount, d.plan!.runs]).toEqual([100, 8000, 1])
    expect((await ferment(3999)).plan!.idle).toBe('seal')
    expect((await ferment(2000, { seal: 1, production: 1 })).plan!.makes[0]!.amount).toBe(6000)
    expect((await ferment(1000, { seal: 2, production: 2 }, { catalyst: [IF('pink_slime'), 20] })).plan!.uses[1]).toMatchObject({ what: IF('pink_slime'), amount: 20 })
    expect((await ferment(1000, { seal: 2, production: 3 }, { catalyst: [IF('pink_slime'), 20] })).plan!.idle).toBe('materials')
    expect((await ferment(4000, { seal: 9, production: 9 })).cycle).toBe(100)
    expect((await one('fermentation_station')).plan!.idle).toBe('materials')
  })

  it('[IF-DYE] 選んだ染料の、色の量を使う', async () => {
    const d = await planAt('dye_mixer', { slots: { inputRed: slot('minecraft:red_dye', 2) }, data: { dye: nbt.int(14), red: nbt.compound({ Tick: nbt.int(3) }) } })
    expect([d.uses, d.makes[0]!.what, d.runs]).toEqual([[{ what: 'minecraft:red_dye', amount: 1, unit: '個' }], 'minecraft:red_dye', 3])
    expect((await planAt('dye_mixer', { data: { dye: nbt.int(99) } })).makes[0]!.what).toBe('minecraft:white_dye')
    expect((await planAt('dye_mixer')).idle).toBe('materials')
  })

  const gen = (name: string, output: string, water: readonly [number, number], lava: readonly [number, number]) => ({ type: IF('stonework_generate'), output: { item: output, count: 1 }, waterNeed: water[0], waterConsume: water[1], lavaNeed: lava[0], lavaConsume: lava[1], name })
  const stoneBook = (() => {
    const base = bookOf([
      gen('cobblestone', 'a:cobble', [1000, 0], [1000, 0]), gen('netherrack', 'a:rack', [250, 250], [400, 200]),
      { type: IF('crusher'), input: { item: 'a:cobble' }, output: { item: 'a:gravel' } }, smelt('a:cobble', 'a:stone'),
      { type: 'minecraft:crafting_shaped', pattern: ['##', '##'], key: { '#': { item: 'a:cobble' } }, result: { item: 'a:bricks', count: 4 } },
      { type: 'minecraft:crafting_shaped', pattern: ['####'], key: { '#': { item: 'a:cobble' } }, result: { item: 'a:bar' } },
      { type: 'minecraft:crafting_shapeless', ingredients: Array(9).fill({ item: 'a:cobble' }), result: { item: 'a:block' } },
    ])
    const named = ['stonework_generate/cobblestone', 'stonework_generate/netherrack']
    return { ...base, recipes: base.recipes.map((r, i) => (named[i] ? { ...r, id: IF(named[i]) } : r)) }
  })()
  const stone = (stages: readonly number[], o: { name?: string; water?: number; lava?: number } = {}, b: RecipeBook | null = stoneBook) =>
    planAt('material_stonework_factory', { tanks: { water: [WATER, o.water ?? 1000], lava: [LAVA, o.lava ?? 1000] }, data: { ...(o.name ? { generatorRecipe: nbt.string(IF(`stonework_generate/${o.name}`)) } : {}), ...Object.fromEntries(['first', 'second', 'third', 'fourth'].slice(0, stages.length).map((s, i) => [`${s}RecipeId`, nbt.int(stages[i]!)])) } }, { book: b })

  it('[IF-STONEWORK] 石を作る。水と溶岩が減るものは、なくなるまで', async () => {
    const plain = await stone([4, 4, 4, 4])
    expect([plain.makes[0], plain.uses, plain.runs]).toEqual([{ what: 'a:cobble', amount: 1, unit: '個' }, [], Infinity])
    const rack = await stone([4, 4, 4, 4], { name: 'netherrack' })
    expect([rack.runs, rack.uses.map((u) => u.amount)]).toEqual([4, [250, 200]])
    expect((await stone([4], { water: 999 })).idle).toBe('materials')
    expect((await stone([4], {}, null)).idle).toBe('noBook')
    expect((await stone([4], {}, bookOf([]))).idle).toBe('noRecipe')
    expect((await planAt('material_stonework_factory', { tanks: { water: [LAVA, 2000] } }, { book: stoneBook })).idle).toBe('materials')
  })

  it('[IF-STONEWORK-STAGE] 段の順に変わり、できない段で止まる', async () => {
    const made = async (stages: readonly number[]) => {
      const { what, amount } = (await stone(stages)).makes[0]!
      return [what, Math.round(amount * 1000) / 1000]
    }
    expect(await made([1, 4])).toEqual(['a:gravel', 0.5])
    expect(await made([0, 4])).toEqual(['a:stone', 0.5])
    expect(await made([2, 4])).toEqual(['a:bricks', 0.8])
    expect(await made([3, 4])).toEqual(['a:block', 0.1])
    expect(await made([1, 1])).toEqual(['a:gravel', 0.5])
    // 書いていない段は、焼く
    expect(await made([])).toEqual(['a:stone', 0.5])
  })

  it('[IF-SORTER][IF-ENCHANT] エンチャントの仕分け機と工場', async () => {
    const sword = ['minecraft:iron_sword', 1, enchants('Enchantments', ['minecraft:mending', 1])] as const satisfies IfItem
    const four = (i: IfItem) => ({ 0: i, 1: i, 2: i, 3: i })
    expect((await planAt('enchantment_sorter', { slots: { input: slot('minecraft:stone', 40) } })).uses[0]!.amount).toBe(40)
    expect((await planAt('enchantment_sorter')).idle).toBe('materials')
    expect((await planAt('enchantment_sorter', { slots: { input: { 0: sword }, enchantedItems: four(sword) } })).idle).toBe('full')
    expect((await planAt('enchantment_sorter', { slots: { input: { 0: sword }, enchantedItems: four(sword) }, faces: { enchantedItems: { TOP: 'PUSH' } } })).runs).toBe(1)
    expect((await planAt('enchantment_sorter', { slots: { input: slot('minecraft:stone', 4), noEnchanted: four(['minecraft:stone', 62]) } })).runs).toBe(1)
    expect((await planAt('enchantment_sorter', { slots: { input: slot('minecraft:stone', 9), noEnchanted: four(['minecraft:stone', 62]) } })).idle).toBe('full')
    const tank: IfOptions['tanks'] = { tank: [IF('essence'), 32_000] }
    const book1 = { inputFirst: slot('minecraft:book', 1) }
    expect((await planAt('enchantment_factory', { slots: book1, tanks: tank })).runs).toBe(1)
    expect((await planAt('enchantment_factory', { slots: book1 })).idle).toBe('materials')
    expect((await planAt('enchantment_factory', { tanks: tank })).uses.length).toBe(1)
    expect((await planAt('enchantment_factory', { slots: { ...book1, output: slot('minecraft:book', 1) }, tanks: tank })).idle).toBe('full')
  })

  it('[IF-BIOREACTOR] 枠の数が多いほど、多く作る', async () => {
    const bio = (items: readonly IfItem[], tanks: IfOptions['tanks'] = {}) => planAt('bioreactor', { slots: { input: { ...items } }, tanks: { water: [WATER, 16_000], ...tanks } })
    expect((await bio([['minecraft:carrot', 60]])).makes[0]!.amount).toBe(95)
    const two = await bio([['minecraft:carrot', 60], ['minecraft:potato', 5]])
    expect([two.makes[0]!.amount, two.runs]).toEqual([224, 5])
    expect((await bio([])).idle).toBe('materials')
    expect((await bio([['minecraft:carrot', 60]], { biofuel: [IF('biofuel'), 15_990] })).idle).toBe('full')
  })

  it('[IF-CONDENSATOR][IF-FISHER] 水源が要る', async () => {
    const wet: Make = (b) => b.block([3, 2, 3], 'minecraft:oak_slab', { waterlogged: 'true', type: 'bottom' }).block([3, 4, 3], 'minecraft:stone').block([2, 3, 3], WATER, { level: '0' })
    expect((await planAt('water_condensator', {}, { around: wet })).makes[0]!.amount).toBe(200)
    expect((await planAt('water_condensator', {}, { around: (b) => b.block([2, 3, 3], WATER) })).idle).toBe('water')
    const pool = (n: number): Make => (b) => {
      for (let i = 0; i < n; i++) b.block([2 + (i % 3), 2, 2 + Math.floor(i / 3)], WATER, { level: '0' })
    }
    expect((await one('marine_fisher', {}, { around: pool(9) })).use).toBe(50)
    expect((await planAt('marine_fisher', {}, { around: pool(8) })).idle).toBe('water')
    expect(await messages((b) => b.machine(AT, 'marine_fisher'))).toContain('水源を置いてください')
  })

  it('[IF-EXTRACTOR] 後ろのブロックから液体を出す', async () => {
    const extract = (input: string, fluid: string, more: object = {}) => ({ type: IF('fluid_extractor'), input: { item: input }, output: `{Amount:3,FluidName:"${fluid}"}`, result: 'a:air', breakChance: 0.01, ...more })
    const b = bookOf([extract('a:log', WATER, { defaultRecipe: true }), extract('a:log', IF('latex')), extract('a:old', WATER, { defaultRecipe: true })])
    const from = (block: string | null, o: IfOptions = {}, bk: RecipeBook | null = b) => planAt('fluid_extractor', o, { book: bk, ...(block ? { around: (x) => x.block([3, 3, 4], block) } : {}) })
    const latex = await from('a:log')
    expect([latex.makes[0]!.amount, latex.unpowered!.makes[0]!.amount]).toEqual([9, 3])
    expect((await from('a:old')).makes[0]!.amount).toBe(3)
    expect((await from(null)).idle).toBe('target')
    expect((await from('a:dirt')).idle).toBe('target')
    expect((await from('a:log', {}, null)).idle).toBe('noBook')
    const tank = (t: IfTank, faces: IfOptions['faces'] = {}) => from('a:log', { tanks: { tank: t }, faces }).then((p) => p.idle)
    expect([await tank([IF('latex'), 1000]), await tank([WATER, 1]), await tank([IF('latex'), 5]), await tank([IF('latex'), 1000], { tank: { TOP: 'PUSH' } })]).toEqual(['full', 'full', undefined, undefined])
  })
})

describe('発電機', () => {
  it('[IF-GENERATOR] ピティフルとバイオ燃料の発電機', async () => {
    const coal = await one('pitiful_generator', { slots: { fuel: slot('minecraft:coal', 2) }, data: { progressBar: nbt.compound({ Tick: nbt.int(50) }) } })
    expect([coal.make, coal.transfer, coal.burning]).toEqual([30, 1000, { what: 'minecraft:coal', unit: '個', each: 1, ticks: 1600, lasts: 3250 }])
    const bio = await one('biofuel_generator', { tanks: { biofuel: [IF('biofuel'), 100] } })
    expect([bio.make, bio.burning!.lasts]).toEqual([160, 400])
    expect((await one('pitiful_generator')).make).toBe(0)
    expect((await one('pitiful_generator', { data: { progressBar: nbt.compound({ Tick: nbt.int(50) }) } })).make).toBe(30)
    const filled = await one('pitiful_generator', {}, { mode: 'running' })
    expect([filled.make, filled.assumptions.includes('足りるだけ入るとみなした')]).toEqual([30, true])
    const odd = await one('pitiful_generator', { slots: { fuel: slot('a:odd') } })
    expect([odd.make, odd.burning, odd.assumptions.includes('燃える時間が分からない')]).toEqual([30, undefined, true])
  })

  const P = (id: string): Record<string, NbtTag> => ({ Potion: nbt.string(id) })
  const fuel: readonly (readonly [string, Mycelial, IfItem | undefined, IfTank | undefined, readonly [number, number] | null])[] = [
    ['IF-MYCELIAL-FURNACE', 'furnace', ['minecraft:coal'], undefined, [1600, 80]],
    ['IF-MYCELIAL-FURNACE', 'furnace', ['minecraft:dirt'], undefined, null],
    ['IF-MYCELIAL-SLIMEY', 'slimey', ['minecraft:slime_ball'], ['minecraft:milk', 250], [400, 200]],
    ['IF-MYCELIAL-SLIMEY', 'slimey', undefined, ['minecraft:milk', 250], null],
    ['IF-MYCELIAL-CULINARY', 'culinary', ['minecraft:bread'], undefined, [800, 48]],
    ['IF-MYCELIAL-CULINARY', 'culinary', ['a:bread'], undefined, null],
    ['IF-MYCELIAL-POTION', 'potion', ['minecraft:splash_potion', 1, P('minecraft:strong_swiftness')], undefined, [1880, 56]],
    ['IF-MYCELIAL-POTION', 'potion', ['minecraft:potion'], undefined, null],
    ['IF-MYCELIAL-POTION', 'potion', ['minecraft:arrow', 1, P('minecraft:swiftness')], undefined, null],
    ['IF-MYCELIAL-DISENCHANTMENT', 'disenchantment', ['minecraft:enchanted_book', 1, enchants('StoredEnchantments', ['minecraft:sharpness', 5])], undefined, [320, 160]],
    ['IF-MYCELIAL-DISENCHANTMENT', 'disenchantment', ['minecraft:iron_sword', 1, enchants('Enchantments', ['a:b', 1])], undefined, null],
    ['IF-MYCELIAL-DISENCHANTMENT', 'disenchantment', ['minecraft:iron_sword', 1, { Enchantments: nbt.list('compound', [nbt.compound({})]) }], undefined, null],
    ['IF-MYCELIAL-DISENCHANTMENT', 'disenchantment', ['minecraft:iron_sword'], undefined, null],
    ['IF-MYCELIAL-ENDER', 'ender', ['minecraft:ender_eye'], undefined, [3200, 80]],
    ['IF-MYCELIAL-EXPLOSIVE', 'explosive', ['minecraft:tnt'], undefined, [3200, 160]],
    ['IF-MYCELIAL-EXPLOSIVE', 'explosive', undefined, undefined, null],
    ['IF-MYCELIAL-FROSTY', 'frosty', ['minecraft:snowball'], undefined, [400, 5]],
    ['IF-MYCELIAL-HALITOSIS', 'halitosis', ['minecraft:dragon_breath'], undefined, [12_000, 40]],
    ['IF-MYCELIAL-MAGMA', 'magma', ['minecraft:redstone'], [LAVA, 250], [500, 100]],
    ['IF-MYCELIAL-MAGMA', 'magma', undefined, [LAVA, 250], [500, 50]],
    ['IF-MYCELIAL-MAGMA', 'magma', undefined, [LAVA, 249], null],
    ['IF-MYCELIAL-MAGMA', 'magma', undefined, undefined, null],
    ['IF-MYCELIAL-PINK', 'pink', ['minecraft:pink_wool'], undefined, [69, 135]],
    ['IF-MYCELIAL-PINK', 'pink', ['pink:wool'], undefined, null],
    ['IF-MYCELIAL-NETHERSTAR', 'netherstar', ['minecraft:nether_star'], undefined, [2400, 4000]],
    ['IF-MYCELIAL-DEATH', 'death', ['minecraft:bone'], undefined, [200, 20]],
    ['IF-MYCELIAL-ROCKET', 'rocket', ['minecraft:firework_rocket', 1, { Fireworks: nbt.compound({}) }], undefined, [80, 0]],
    ['IF-MYCELIAL-ROCKET', 'rocket', ['minecraft:firework_rocket'], undefined, null],
    ['IF-MYCELIAL-ROCKET', 'rocket', ['minecraft:firework_rocket', 1, { Fireworks: nbt.compound({ Flight: nbt.byte(2), Explosions: nbt.list('compound', [nbt.compound({ Type: nbt.byte(3), Colors: nbt.intArray([1]), FadeColors: nbt.intArray([1]), Trail: nbt.byte(1) }), nbt.compound({ Type: nbt.byte(9), Flicker: nbt.byte(1) }), nbt.compound({})]) }) }], undefined, [280, 120]],
    ['IF-MYCELIAL-CRIMED', 'crimed', ['minecraft:shroomlight'], undefined, [200, 40]],
    ['IF-MYCELIAL-MEATALLURGIC', 'meatallurgic', ['minecraft:iron_ingot'], [IF('meat'), 250], [400, 200]],
  ]
  it.each(fuel)('[%s] %s の燃料 %j %j は %j', (_rule, type, item, tank, want) => {
    const s = item && { id: item[0], count: 1, tag: item[2] ? { type: 'compound' as const, value: new Map(Object.entries(item[2])) } : null }
    expect(burnOf(type, s, tank ? { id: tank[0], amount: tank[1], ore: null } : null)).toEqual(want)
  })

  it('[IF-MYCELIAL-CULINARY] スクリプトが食べ物の満腹度を変えたかもしれなければ、仮定に載せる', async () => {
    const changed: RecipeBook = { ...TEST_BOOK, itemChanges: { compost: {}, durability: [], foods: true } }
    const notes = async (type: string, item: string, book = changed) => {
      const r = await run((b) => void b.machine(AT, `mycelial_${type}`, { slots: { input_0: { 0: [item, 64] } } }), { pack: packOf('all', book) })
      return r.assumptions.some((a) => a.message.includes('栄養の値を変えている'))
    }
    expect([await notes('culinary', 'minecraft:bread'), await notes('culinary', 'minecraft:bread', TEST_BOOK), await notes('culinary', 'minecraft:dirt'), await notes('furnace', 'minecraft:coal')]).toEqual([true, false, false, false])
  })

  it('[IF-MYCELIAL] 燃料のもつ時間と、燃えている途中の量', async () => {
    const d = await one('mycelial_ender', { slots: { input_0: slot('minecraft:ender_pearl', 3) } })
    expect([d.make, d.capacity, d.burning]).toEqual([40, 100_000, { what: 'minecraft:ender_pearl', unit: '個', each: 1, ticks: 1600, lasts: 4800 }])
    const magma = await one('mycelial_magma', { tanks: { input_0: [LAVA, 1000] } })
    expect([magma.make, magma.burning!.unit, magma.burning!.lasts]).toEqual([50, 'mB', 2000])
    const meat = (slots: IfOptions['slots']) => one('mycelial_meatallurgic', { slots: slots!, tanks: { input_0: [IF('meat'), 1000] } })
    expect([(await meat({ input_1: slot('minecraft:iron_ingot', 2) })).burning!.lasts, (await meat({})).make]).toEqual([800, 0])
    expect((await one('mycelial_slimey')).make).toBe(0)
    const left = (data: Record<string, NbtTag>, mode: CalcMode = 'saved') => one('mycelial_ender', { data: { progressBar: nbt.compound({ Tick: nbt.int(9) }), ...data } }, { mode })
    expect([(await left({ powerGeneration: nbt.int(80) })).make, (await left({})).make]).toEqual([80, 0])
    expect((await one('mycelial_ender', {}, { mode: 'running' })).make).toBe(0)
    // 解呪の発電機は、外した物が残っていると動かない
    const mending = { input_0: slot('minecraft:enchanted_book', 1, enchants('StoredEnchantments', ['minecraft:mending', 1])) }
    expect((await one('mycelial_disenchantment', { slots: mending })).make).toBe(160)
    expect((await one('mycelial_disenchantment', { slots: { ...mending, input_1: slot('minecraft:book', 1) } })).make).toBe(0)
  })

  const LIT = { progressBar: nbt.compound({ Tick: nbt.int(9) }), powerGeneration: nbt.int(20) }
  const reactor = (leave: string | null, owner = 'a'): Make => (b) => {
    MYCELIAL.forEach((m, i) => {
      b.machine([i * 2, 1, 0], `mycelial_${m}`, { data: { ...(m === leave ? {} : LIT), owner: nbt.string('a') } }).machine([i * 2, 0, 0], 'infinity_charger')
    })
    b.machine([0, 5, 0], 'mycelial_reactor', { data: { owner: nbt.string(owner) } }).machine([0, 6, 0], 'infinity_charger')
  }
  it('[IF-REACTOR] 同じ持ち主の 16 種類が動いていると動く', async () => {
    expect((await evaluate(reactor(null))).at([0, 5, 0]).make).toBe(25_000_000)
    expect((await evaluate(reactor('pink'))).missing.get('0,5,0')).toEqual(['pink'])
    expect((await evaluate(reactor(null, 'b'))).missing.get('0,5,0')!.length).toBe(16)
    expect(await messages(reactor('pink'))).toContain('足りない種類：pink')
    const bare = await evaluate((b) => (b.fx.place(AT, IF('mycelial_reactor'), {}), b.fx.place([3, 5, 3], IF('mycelial_ender'), { subfacing: 'north' })))
    expect([bare.at(AT).owner, bare.at([3, 5, 3]).owner]).toEqual(['', ''])
  })
})

describe('電気の流れ', () => {
  const ENDER: IfOptions = { slots: { input_0: slot('minecraft:ender_pearl') } }
  const BIO: IfOptions = { tanks: { biofuel: [IF('biofuel'), 4000] } }

  it('[IF-FLOW] 隣にだけ渡る。足りるか、ためた電気で足りるか、足りないか', async () => {
    const supply = async (make: Make) => (await evaluate((b) => (b.machine(AT, 'sludge_refiner', SLUDGE), make(b)))).supplyAt(AT)
    expect(await supply((b) => b.machine([3, 2, 3], 'biofuel_generator', BIO))).toBe('enough')
    expect(await supply((b) => b.machine([3, 1, 3], 'biofuel_generator', BIO))).toBe('noSource')
    expect(await supply((b) => b.machine([3, 2, 3], 'pitiful_generator', { slots: { fuel: slot('minecraft:coal') } }))).toBe('short')
    expect(await supply((b) => b.machine([3, 2, 3], 'pitiful_generator', { energy: 5000, slots: { fuel: slot('minecraft:coal') } }))).toBe('battery')
    // 合計は足りるが、1 台に多く渡ることがある
    const tight = await evaluate((b) => b.machine(AT, 'sludge_refiner', SLUDGE).machine([5, 3, 3], 'sludge_refiner', SLUDGE).machine([4, 3, 3], 'mycelial_ender', ENDER).machine([6, 3, 3], 'mycelial_ender', ENDER))
    expect([...tight.supply.values()]).toContain('tight')
    // 隣の電気を受け取るブロックがない発電機
    expect(await messages((b) => b.machine(AT, 'biofuel_generator', BIO).machine([3, 4, 3], 'mycelial_ender', ENDER))).toContain('満ちるまでたまるだけ')
    expect(await messages((b) => b.machine(AT, 'biofuel_generator', BIO).power([3, 4, 3]))).toBe('')
    expect(await messages((b) => b.machine(AT, 'biofuel_generator'))).toContain('燃料を入れてください')
  })

  it('[IF-PUSH-ORDER] 充電器より後の隣には渡らない', async () => {
    const supply = async (charger: Vec3) => (await evaluate((b) => b.machine([3, 2, 3], 'biofuel_generator', BIO).machine(AT, 'sludge_refiner', SLUDGE).machine(charger, 'infinity_charger'))).supplyAt(AT)
    expect(await supply([3, 1, 3])).toBe('noSource')
    expect(await supply([2, 2, 3])).toBe('enough')
  })

  it('[IF-SHARE] 機械的な土は、横の同じブロックと分け合う', async () => {
    const r = await evaluate((b) => b.machine([3, 2, 3], 'biofuel_generator', BIO).machine(AT, 'mechanical_dirt').machine([4, 3, 3], 'mechanical_dirt').machine([4, 4, 3], 'mechanical_dirt').machine([5, 3, 3], 'hydroponic_bed'))
    expect([r.supplyAt(AT), r.supplyAt([4, 3, 3]), r.supplyAt([4, 4, 3]), r.supplyAt([5, 3, 3])]).toEqual(['enough', 'enough', 'noSource', 'noSource'])
  })

  it('[IF-OUTSIDE] ほかの Mod のブロックに触れた機械は、足りるとみなす', async () => {
    const r = await evaluate((b) => b.machine(AT, 'sludge_refiner', SLUDGE).power([3, 4, 3]))
    expect([r.supplyAt(AT), r.assumptions.includes('足りるだけ来るとみなした')]).toEqual(['outside', true])
    const plain = await evaluate((b) => b.machine(AT, 'sludge_refiner', SLUDGE).block([3, 4, 3], 'a:wall'))
    expect(plain.supplyAt(AT)).toBe('noSource')
  })

  it('電気の問題を、1 台か、まとめて知らせる', async () => {
    expect(await messages((b) => b.machine(AT, 'sludge_refiner', SLUDGE))).toContain('電気が来ません')
    const pitiful: IfOptions = { slots: { fuel: slot('minecraft:coal') } }
    const both: Make = (b) => b.machine([3, 2, 3], 'pitiful_generator', pitiful).machine(AT, 'sludge_refiner', SLUDGE).machine([3, 1, 3], 'sludge_refiner', SLUDGE)
    expect((await run(both)).issues.find((i) => i.message.includes('2 台'))!.positions!.length).toBe(2)
    expect(await messages((b) => b.machine([3, 2, 3], 'pitiful_generator', { ...pitiful, energy: 5000 }).machine(AT, 'sludge_refiner', SLUDGE))).toContain('約 25 秒で足りなくなります')
    expect(await messages((b) => b.machine(AT, 'sludge_refiner', SLUDGE).machine([5, 3, 3], 'sludge_refiner', SLUDGE).machine([4, 3, 3], 'mycelial_ender', ENDER).machine([6, 3, 3], 'mycelial_ender', ENDER))).toContain('届かないことがあります')
  })
})

describe('レーザードリル', () => {
  const B: Vec3 = [3, 3, 5]
  const ore = (output: object, weight: number, lens: number, more: object = {}) => ({ type: IF('laser_drill_ore'), catalyst: { item: IF(`laser_lens${lens}`) }, output, pointer: 0, rarity: [{ depth_min: 5, depth_max: 60, weight, whitelist: {}, blacklist: {}, ...more }] })
  const wet = (lens: number, fluid: string, entity = 'minecraft:empty') => ({ type: IF('laser_drill_fluid'), catalyst: { item: IF(`laser_lens${lens}`) }, entity, output: `{Amount:100,FluidName:"${fluid}"}`, pointer: 0, rarity: [{ depth_min: 0, depth_max: 100, weight: 8, whitelist: {}, blacklist: {} }] })
  const book = bookOf([
    ore({ item: 'a:x' }, 10, 1), { ...ore({ tag: 'a:one' }, 6, 2), catalyst: { tag: 'a:lenses' } }, ore({ tag: 'a:none' }, 99, 2), ore({ tag: 'a:two' }, 4, 3),
    ore({ item: 'a:nether' }, 50, 4, { whitelist: { type: 'minecraft:worldgen/biome', values: ['minecraft:nether_wastes'] } }), wet(5, WATER), wet(6, LAVA, 'minecraft:pig'),
  ], { 'a:lenses': [IF('laser_lens2')], 'a:one': ['a:y'], 'a:two': ['a:p', 'a:q'] })
  const laser = (id: 'ore_laser_base' | 'fluid_laser_base', o: IfOptions = {}, depth: number | null = 20, n = 1): Make => (b) => {
    for (let i = 0; i < n; i++) b.machine([3, 3 + i, 3], 'laser_drill', { energy: 10_000 })
    b.machine(B, id, { ...o, data: { ...o.data, ...(depth === null ? {} : { miningDepth: nbt.int(depth) }) } })
  }
  const base = async (make: Make, bk: RecipeBook | null = book) => {
    const r = await evaluate(make, { book: bk })
    return { ...r.bases[0]!, assumptions: r.assumptions }
  }

  it('[IF-LASER] 範囲の中の、最初の基部を進める', async () => {
    const r = await evaluate((b) => b.machine(AT, 'laser_drill').machine([3, 3, 5], 'ore_laser_base').machine([2, 2, 6], 'fluid_laser_base'), { book })
    expect(Object.fromEntries(r.bases.map((b) => [b.id, b.drills.length]))).toEqual({ ore_laser_base: 0, fluid_laser_base: 1 })
    expect((await planAt('laser_drill')).idle).toBe('target')
    expect(await messages((b) => b.machine(AT, 'ore_laser_base'))).toContain('レーザードリルがない')
  })

  it('[IF-LASER-RATE] ドリルの仕事の数だけで 1 回掘る', async () => {
    const pack = { pack: packOf('all', book) }
    const time = async (o: IfOptions, n: number) => (await valuesAt(laser('ore_laser_base', o, 20, n), pack, B))['1 回の時間']
    expect([await time({}, 1), await time({}, 2), await time({ addons: { efficiency: 0.1 } }, 1)]).toEqual(['250 秒', '125 秒', '25 秒'])
    expect(await valuesAt((b) => b.machine(AT, 'ore_laser_base'), pack)).toEqual({ 届くドリル: '0 台' })
    expect(await valuesAt((b) => b.machine(AT, 'laser_drill', { redstone: 'with_redstone' }).machine(B, 'ore_laser_base'), pack, B)).toEqual({ 届くドリル: '1 台' })
  })

  it('[IF-LASER-WEIGHT] 高さとレンズで、出る割合が決まる', async () => {
    const plain = await base(laser('ore_laser_base'))
    expect(plain.finds).toEqual([{ what: 'a:x', share: 0.5 }, { what: 'a:y', share: 0.3 }, { what: '#a:two', share: 0.2 }])
    expect(plain.assumptions).toContain('決まったバイオーム')
    const lens = await base(laser('ore_laser_base', { slots: { lens: { 0: [IF('laser_lens2')], 1: [IF('laser_lens2')] } } }))
    expect(lens.finds![0]).toEqual({ what: 'a:y', share: 22 / 36 })
    expect((await base(laser('ore_laser_base', {}, 200))).problem).toBe('noRecipe')
    expect((await base(laser('ore_laser_base', {}, null))).problem).toBe('noDepth')
    expect((await base(laser('ore_laser_base', {}, -100))).problem).toBe('noDepth')
    expect((await base(laser('ore_laser_base'), null)).problem).toBe('noBook')
    const output = (count: number) => ({ slots: { output: Object.fromEntries(Array.from({ length: 15 }, (_, i) => [i, ['a:x', count] as const])) } })
    expect([(await base(laser('ore_laser_base', output(64)))).problem, (await base(laser('ore_laser_base', output(63)))).problem]).toEqual(['full', undefined])
    const pack = { pack: packOf('all', book) }
    expect((await valuesAt(laser('ore_laser_base'), pack, B))['1 回に出る物の確率']).toBe('a:x 50%、a:y 30%、#a:two 20%')
    expect(await messages(laser('ore_laser_base', output(64)), pack)).toContain('出た物が消えます')
    expect(await messages(laser('ore_laser_base', {}, null), pack)).not.toContain('基部')
  })

  it('[IF-LASER-FLUID] 液体は、レンズで決まる', async () => {
    const at = (lens: number | null, tank?: IfTank) => base(laser('fluid_laser_base', { ...(lens ? { slots: { catalyst: { 0: [IF(`laser_lens${lens}`)] as const } } } : {}), ...(tank ? { tanks: { output: tank } } : {}) }))
    expect(await at(5)).toMatchObject({ finds: [{ what: WATER, share: 1 }], amount: 100 })
    const pig = await at(6)
    expect([pig.entity, pig.assumptions.includes('いるとみなした')]).toEqual(['minecraft:pig', true])
    expect([(await at(null)).problem, (await at(7)).problem, (await at(5, [LAVA, 1])).problem, (await at(5, [WATER, 32_000])).problem, (await at(5, [WATER, 5])).problem]).toEqual(['noLens', 'noRecipe', 'full', 'full', undefined])
    const v = await valuesAt(laser('fluid_laser_base', { slots: { catalyst: { 0: [IF('laser_lens6')] } } }), { pack: packOf('all', book) }, B)
    expect(v['1 回に出る液体']).toBe('minecraft:lava 100 mB')
  })
})

describe('面と受け渡し', () => {
  it('[IF-SIDES] 向きから見た面の名前', () => {
    expect(['up', 'down', 'north', 'south', 'east', 'west'].map((d) => sideAt('north', d as never))).toEqual(['TOP', 'BOTTOM', 'FRONT', 'BACK', 'LEFT', 'RIGHT'])
    expect([sideAt('up', 'north'), sideAt('up', 'up'), sideAt('east', 'south')]).toEqual(['BOTTOM', 'TOP', 'LEFT'])
  })

  it('[IF-PUSH] 押し出す先と、引き込む元を出す', async () => {
    const make: Make = (b) => b.machine(AT, 'latex_processing_unit', { slots: { output: slot('a:x', 1) }, tanks: { water: [WATER, 5] }, faces: { output: { TOP: 'PUSH' }, water: { LEFT: 'PULL' } }, addons: { speed: 1 } }).block([3, 4, 3], 'a:chest')
    const r = (await run(make)).probes![0]!.values.filter((v) => v.label.includes('（output）') || v.label.includes('（water）'))
    expect(r.map((v) => [v.label, v.value.value, v.value.note])).toEqual([
      ['押し出す先（output）', 'a:chest', `1 秒に ${PUSH_LIMIT['個']} 個 まで`],
      ['引き込む元（water）', 'ブロックがない', '1 秒に 800 mB まで'],
    ])
    // 上を向くブロックは、どの設定でも北を相手にする
    const up = await valuesAt((b) => b.machine(AT, 'fluid_collector', { facing: 'up', tanks: { tank: [WATER, 5] }, faces: { tank: { BACK: 'PUSH' } } }).block([3, 3, 2], 'a:tank'))
    expect(up['押し出す先（tank）']).toBe('a:tank')
  })

  it('[IF-NBT-TURN] 回転と反転で、面の設定を移す', () => {
    const box = { min: [0, 0, 0] as Vec3, max: [2, 2, 2] as Vec3 }
    const turn = rotationAbout(box, 1)
    const mirror = mirrorWithin(box, 'x')
    const modes = (o: Record<string, string>) => nbt.compound({ FacingModes: nbt.compound(Object.fromEntries(Object.entries(o).map(([k, v]) => [k, nbt.string(v)]))) })
    const data = (o: NbtTag) => nbt.compound({ a: o, n: nbt.int(1), plain: nbt.compound({}), in: nbt.compound({ Inventory: o }) }) as never
    const read = (r: ReturnType<typeof transformIfBlockEntity>, k: string): unknown => {
      const own = (r!.nbt.value.get(k) as { value: Map<string, { value: Map<string, { value: string }> }> }).value
      const target = k === 'in' ? (own.get('Inventory') as unknown as { value: typeof own }).value : own
      return Object.fromEntries([...target.get('FacingModes')!.value].map(([a, b]) => [a, b.value]))
    }
    const SIX = { LEFT: 'PUSH', TOP: 'PULL', ODD: 'x' }
    const facing = state(IF('sludge_refiner'), { subfacing: 'north' })
    const fixedBlock = state(IF('ore_laser_base'))
    expect(read(transformIfBlockEntity(facing, data(modes(SIX)), turn), 'a')).toEqual(SIX)
    expect(read(transformIfBlockEntity(facing, data(modes(SIX)), mirror), 'in')).toEqual({ RIGHT: 'PUSH', TOP: 'PULL', ODD: 'x' })
    expect(read(transformIfBlockEntity(fixedBlock, data(modes({ FRONT: 'PUSH' })), turn), 'a')).toEqual({ LEFT: 'PUSH' })
    const up = data(modes(SIX))
    expect(transformIfBlockEntity(state(IF('fluid_placer'), { facing: 'up' }), up, turn)).toEqual({ nbt: up, unresolved: false })
    expect(transformIfBlockEntity(state('a:b'), up, turn)).toBeNull()
  })

  it('[IF-PORTS] 物と液体の口を、Create の計算に渡す', async () => {
    const answers = await INDUSTRIAL_FOREGOING_TRANSPORT.load()
    const at = (id: string, p: Record<string, string> = {}) => answers.contact(state(IF(id), p))!
    expect([at('sludge_refiner').items, at('sludge_refiner').fluids.length, at('dye_mixer').fluids.length, at('laser_drill').items]).toEqual([true, 6, 0, false])
    expect([at('mycelial_magma').fluids.length, at('mycelial_pink').fluids.length]).toEqual([6, 0])
    expect([at('latex').fluidBlock, at('conveyor').solid, at('pity_black_hole_unit').items, at('pity_black_hole_tank').fluids.length, at('black_hole_controller').items]).toEqual([IF('latex'), ['down'], true, 6, true])
    expect([at('mycelial_reactor').items, at('machine_frame_pity').items]).toEqual([false, false])
  })
})

describe('画面に出す値', () => {
  it('IF のブロックがあるときだけ動く', () => {
    const p = industrialForegoingPlugin()
    expect([p.supports(build((b) => b.machine(AT, 'sludge_refiner')), null), p.supports(build((b) => b.block(AT, IF('conveyor'))), null), p.supports(build((b) => b.block(AT, 'a:b')), null)]).toEqual([true, false, false])
  })

  it('機械・発電機・網の値を出す', async () => {
    const make: Make = (b) => b.machine([3, 2, 3], 'biofuel_generator', { tanks: { biofuel: [IF('biofuel'), 100] } }).machine(AT, 'sludge_refiner', { ...SLUDGE, addons: { processing: 2 } }).machine([4, 2, 3], 'mob_crusher')
    expect(await valuesAt(make)).toMatchObject({ '使用（平均）': '40 FE/t', 電気: '足りる', '1 回に行う数': '2 回', '1 回に使う物': `${IF('sludge')} 500 mB`, '1 秒にできる物': `#${IF('sludge')} 0.4 個`, '今の中身で続く回数': '16 回', ためた電気: '0 / 10,000 FE' })
    expect(await valuesAt(make, {}, [3, 2, 3])).toMatchObject({ 発電: '160 FE/t', 減る燃料: `${IF('biofuel')} 1 mB で 0.2 秒`, '今の燃料でもつ時間': '20 秒' })
    const r = await run(make)
    expect(r.summary.find((s) => s.network)!.value.value).toContain('ほかの機械が動くと、さらに 5 FE/t')
    expect(await messages((b) => b.machine(AT, 'dye_mixer'))).toContain('材料が足りない')
    const bare = await runIndustrialForegoing(build((b) => b.machine(AT, 'dye_mixer')), { pack: null, ports: [] } as never)
    expect(bare.assumptions[0]!.message).toContain('内蔵の初期値')
  })
})
