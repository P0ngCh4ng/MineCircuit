import { describe, expect, it } from 'vitest'
import { cell, TrBuild, type ItemSpec, type MachineOptions } from '../../../tests/fixtures/techreborn/trBuild'
import { state } from '../../../tests/fixtures/blueprintFixture'
import { Blueprint } from '../../domain/blueprint'
import type { BlockTransform } from '../../domain/blockTransform'
import { transformVanillaState } from '../../edit/stateTransform'
import { DIRECTIONS, type Direction } from '../../domain/direction'
import { nbt, type RawNbt } from '../../domain/nbt'
import type { Vec3 } from '../../domain/vec3'
import type { ProcessingRecipe, RecipeBook } from '../../io/modpack/recipes'
import { AssumptionLog } from '../assumptionLog'
import type { CalcMode, CalcModpack } from '../calcPlugin'
import { cycleTicks, type Stack } from './trMachines'
import { CANNON_CABLE_MESSAGE, CANNON_MESSAGE, DETECTOR_MESSAGE, MACHINE_ITEMS_PORT, runTechReborn, techRebornPlugin, transformTrBlockEntity } from './trPlugin'
import { evaluateTr } from './trPower'
import { fusionRing, shapeCells } from './trShapes'
import { loadTrValues, trConfigPath } from './trValues'

type Make = (b: TrBuild) => void
const build = (make: Make): Blueprint => {
  const b = new TrBuild()
  make(b)
  return b.done().toBlueprint()
}
type Files = Partial<Record<'generators' | 'machines' | 'items' | 'misc', string>>
const packOf = (files: Files = {}, book: RecipeBook | null = null): CalcModpack => ({
  hasNamespace: () => true,
  config: async (path) => Object.entries(files).find(([f]) => trConfigPath(f as 'misc') === path)?.[1] ?? null,
  ...(book ? { recipeBook: async () => book } : {}),
})
const want = (items: string[], more: object = {}) => ({ items, tags: [], count: 1, ...more })
const made = (item: string, count = 1, more: object = {}) => ({ item, count, chance: 1, ...more })
const powered = (type: string, power: number, duration: number, inputs: object[], results: object[], more: object = {}): ProcessingRecipe =>
  ({ id: `t:${type}_${results.map((r) => (r as { item: string }).item).join()}`, type: `techreborn:${type}`, items: [], tags: [], duration, results, powered: { power, inputs, ...more } }) as unknown as ProcessingRecipe
const bookOf = (...recipes: ProcessingRecipe[]): RecipeBook => ({ recipes, scriptsChangeRecipes: false, itemTags: { 'c:iron': ['minecraft:iron_ingot'] }, order: { minecraft: '1.18.2', kubejs: false, files: null } }) as unknown as RecipeBook

const STONE_GRIND = powered('grinder', 2, 180, [want(['minecraft:cobblestone'])], [made('minecraft:gravel')])
const FURNACE = { id: 't:stone', type: 'minecraft:smelting', items: ['minecraft:cobblestone'], tags: ['c:iron'], duration: 200, results: [made('minecraft:stone')] } as unknown as ProcessingRecipe
const BOOK = bookOf(STONE_GRIND, FURNACE)
const WORK: Record<number, ItemSpec> = { 0: { id: 'minecraft:cobblestone', count: 64 } }
const COAL: MachineOptions = { items: { 0: { id: 'minecraft:coal', count: 64 } } }

async function evaluate(make: Make, o: { files?: Files; book?: RecipeBook | null; mode?: CalcMode; given?: ReadonlyMap<string, ReadonlyMap<number, Stack>> } = {}) {
  const log = new AssumptionLog()
  const values = await loadTrValues(packOf(o.files))
  const r = evaluateTr({ bp: build(make), values, book: o.book === undefined ? BOOK : o.book, mode: o.mode ?? 'saved', log, given: o.given ?? new Map() })
  const at = (pos: Vec3) => r.devices.find((d) => String(d.pos) === String(pos))!
  return { ...r, at, supplyAt: (pos: Vec3) => r.supply.get(at(pos)), assumptions: log.list().map((a) => a.message).join('\n') }
}
/** 1台だけ置いたときの値 */
const one = async (id: string, o: MachineOptions = {}, more: Parameters<typeof evaluate>[1] & { around?: Make } = {}) => {
  const r = await evaluate((b) => {
    b.machine([5, 3, 5], id, o)
    more.around?.(b)
  }, more)
  return { ...r.at([5, 3, 5]), assumptions: r.assumptions }
}
const run = (make: Make, book: RecipeBook | null = BOOK, ports: object[] = []) => runTechReborn(build(make), { pack: packOf({}, book), ports } as never)
const messages = async (make: Make, book?: RecipeBook | null) => (await run(make, book)).issues.map((i) => i.message).join('\n')
const faces = (f: Readonly<Record<Direction, number>>): number[] => DIRECTIONS.map((d) => f[d])

describe('TechReborn の設定', () => {
  it('[TR-CONFIG] 項目の value を読む。ないとき・読めないときは内蔵の初期値', async () => {
    const own = await loadTrValues(packOf({ machines: '{"compressor":{"CompressorInput":{"value":7},"CompressorMaxEnergy":{"value":"x"}}}', misc: '{"general":{"IC2TransformersStyle":{"value":false}}}', items: '{', generators: '[]' }))
    expect([own.get('machines.compressor.CompressorInput'), own.get('machines.compressor.CompressorMaxEnergy'), own.get('misc.general.IC2TransformersStyle'), own.source]).toEqual([7, 1000, 0, 'modpack'])
    expect(own.notes.join()).toContain('items.json を読めない')
    expect((await loadTrValues(packOf({ misc: '{"general":{"IC2TransformersStyle":{"value":true}}}' }))).get('misc.general.IC2TransformersStyle')).toBe(1)
    expect((await loadTrValues(packOf())).notes.join()).toContain('がないので')
    const none = await loadTrValues(null)
    expect([none.source, none.notes[0]]).toEqual(['builtin', expect.stringContaining('Modpack がない')])
  })
})

describe('TechReborn の発電機', () => {
  it('[TR-GEN-FUEL] 燃料が入っているか、燃えている間だけ作る。「動いているとき」は燃料があるとみなす', async () => {
    expect((await one('solid_fuel_generator', COAL)).make).toBe(10)
    expect((await one('solid_fuel_generator', { data: { BurnTime: nbt.int(5) } })).make).toBe(10)
    expect((await one('solid_fuel_generator')).make).toBe(0)
    const running = await one('solid_fuel_generator', {}, { mode: 'running' })
    expect([running.make, running.assumptions]).toEqual([10, expect.stringContaining('燃料が足りるだけ')])
  })

  it.each([
    ['thermal_generator', 'ThermalGeneratorBlockEntity', 'minecraft:lava', 1000, 16],
    ['thermal_generator', 'ThermalGeneratorBlockEntity', 'minecraft:water', 1000, 0],
    ['thermal_generator', 'ThermalGeneratorBlockEntity', 'minecraft:lava', 0, 0],
    ['diesel_generator', 'DieselGeneratorBlockEntity', 'techreborn:diesel', 1000, 20],
  ])('[TR-GEN-FLUID] %s（%s の %s %i mB）', async (id, name, fluid, mb, make) => {
    expect((await one(id, { tank: { name, fluid, mb } })).make).toBe(make)
  })

  it('[TR-GEN-FLUID] タンクの項目がなければ作らない', async () => {
    expect((await one('gas_turbine')).make).toBe(0)
    expect((await one('gas_turbine', { data: { GasTurbineBlockEntity: nbt.compound({ Amount: nbt.long(5n) }) } })).make).toBe(0)
  })

  it('[TR-GEN-WATER] 横の水の数だけ作る。水入りのブロックと、上下の水は数えない', async () => {
    const mill = await one('water_mill', {}, { around: (b) => b.block([4, 3, 5], 'minecraft:water').block([5, 3, 4], 'minecraft:water').block([5, 2, 5], 'minecraft:water').block([6, 3, 5], 'minecraft:oak_slab', { waterlogged: 'true' }) })
    expect(mill.make).toBeCloseTo(0.2)
  })

  it('[TR-GEN-WIND][TR-GEN-ROD] 風車は高さ 65 以上、避雷針は 0 とみなす', async () => {
    const [wind, rod] = [await one('wind_mill'), await one('lightning_rod')]
    expect([wind.make, wind.assumptions, rod.make, rod.assumptions]).toEqual([2, expect.stringContaining('65 以上'), 0, expect.stringContaining('雷雨')])
  })

  it('[TR-GEN-EGG] 真上にドラゴンの卵があるときだけ作る', async () => {
    expect((await one('dragon_egg_syphon', {}, { around: (b) => b.block([5, 4, 5], 'minecraft:dragon_egg') })).make).toBe(4)
    expect((await one('dragon_egg_syphon')).make).toBe(0)
  })

  it.each([
    ['minecraft:glass', 24, 4],
    ['minecraft:stone', 0, undefined],
    ['minecraft:tinted_glass', 0, undefined],
  ])('[TR-GEN-SUN] 上に %s があるとき', async (above, make, night) => {
    const sun = await one('industrial_solar_panel', {}, { around: (b) => b.block([5, 6, 5], above) })
    expect([sun.make, sun.night, sun.capacity]).toEqual([make, night, 48_000])
  })

  it('[TR-GEN-SUN] creative_solar_panel は、空に関わらずいくらでも作る', async () => {
    const sun = await one('creative_solar_panel', {}, { around: (b) => b.block([5, 4, 5], 'minecraft:stone') })
    expect([sun.make, sun.capacity]).toEqual([Infinity, Infinity])
  })
})

describe('TechReborn の電気の口', () => {
  it('[TR-TRANSFORMER] facing の面で高い段を受け、ほかから低い段で出す。設定で逆になる', async () => {
    const t = await one('mv_transformer', { facing: 'up' })
    expect([faces(t.input), faces(t.output)]).toEqual([[0, 512, 0, 0, 0, 0], [128, 0, 128, 128, 128, 128]])
    const turned = await one('mv_transformer', { facing: 'up' }, { files: { misc: '{"general":{"IC2TransformersStyle":{"value":false}}}' } })
    expect([faces(turned.input), faces(turned.output)]).toEqual([[512, 0, 512, 512, 512, 512], [0, 128, 0, 0, 0, 0]])
  })

  it('[TR-STORAGE] facing の面だけから出し、ほかで受ける', async () => {
    const s = await one('medium_voltage_su', { facing: 'west' })
    expect([faces(s.input), faces(s.output), s.capacity]).toEqual([[128, 128, 128, 128, 0, 128], [0, 0, 0, 0, 128, 0], 4_000_000])
  })

  it('[TR-AESU] 出力は生データの output。超伝導のアップグレードで上限が増える', async () => {
    const limits = async (o: MachineOptions) => {
      const a = await one('adjustable_su', { facing: 'up', ...o })
      return [a.input.down, a.output.up]
    }
    expect(await limits({})).toEqual([8192, 0])
    expect(await limits({ data: { output: nbt.int(1_000_000) } })).toEqual([8192, 8192])
    expect(await limits({ upgrades: ['superconductor'], data: { output: nbt.int(1_000_000) } })).toEqual([73_728, 73_728])
    // 生データがなければ、置いたときの 64
    const bp = new TrBuild().block([0, 0, 0], 'techreborn:adjustable_su').done().toBlueprint()
    const r = evaluateTr({ bp, values: await loadTrValues(null), book: null, mode: 'saved', log: new AssumptionLog(), given: new Map() })
    expect(r.devices[0]!.output.north).toBe(64)
  })

  it('[TR-IDSU] 同じ持ち主の中身は共有。持ち主がいなければ、電気の口がない', async () => {
    const owner = { ownerUdid: nbt.string('a') }
    const r = await evaluate((b) => b.machine([0, 0, 0], 'creative_solar_panel').machine([1, 0, 0], 'interdimensional_su', { facing: 'up', data: owner }).machine([5, 0, 0], 'interdimensional_su', { facing: 'east', data: owner }).machine([6, 0, 0], 'grinder', { items: WORK }))
    expect(r.supplyAt([6, 0, 0])).toBe('enough')
    expect(r.assumptions).toContain('持ち主ごとに共有')
    const alone = await one('interdimensional_su')
    expect([faces(alone.input), alone.owner, alone.assumptions]).toEqual([[0, 0, 0, 0, 0, 0], undefined, expect.stringContaining('持ち主のいない')])
  })

  it.each([
    [0, 32, 5, 1_000_000],
    [1, 32, 6, 2_000_000],
    [32, 128, 37, 33_000_000],
    [128, 512, 133, 129_000_000],
  ])('[TR-LESU] lsu_storage %i 個', async (n, input, output, capacity) => {
    const s = await one('lapotronic_su', { facing: 'west' }, { around: (b) => {
      for (let i = 0; i < n; i++) b.block([6 + (i % 8), 3, 5 + Math.floor(i / 8)], 'techreborn:lsu_storage')
    } })
    expect([s.input.east, s.output.west, s.capacity]).toEqual([input, output, capacity])
  })

  it('[TR-LESU] かたまりは1つだけ使う。lapotronic_su が2つ並ぶときと、容量があふれるときは決まった値にする', async () => {
    const two = await one('lapotronic_su', { facing: 'west' }, { around: (b) => b.block([5, 2, 5], 'techreborn:lsu_storage').block([5, 4, 5], 'techreborn:lsu_storage').machine([5, 1, 5], 'lapotronic_su') })
    expect([two.output.west, two.assumptions]).toEqual([6, expect.stringMatching(/1つだけ使う[\s\S]*2つ以上ある/)])
    const big = await one('lapotronic_su', {}, { files: { machines: '{"lesu":{"LesuMaxEnergyPerBlock":{"value":2000000000}}}' }, around: (b) => b.block([6, 3, 5], 'techreborn:lsu_storage').block([6, 4, 5], 'techreborn:lsu_storage').block([5, 4, 5], 'techreborn:lsu_storage') })
    expect(big.capacity).toBeGreaterThan(0)
    const over = await one('lapotronic_su', {}, { files: { machines: '{"lesu":{"LesuMaxEnergyPerBlock":{"value":2000000000}}}' }, around: (b) => b.block([6, 3, 5], 'techreborn:lsu_storage') })
    expect(over.capacity).toBe(2147483647)
  })

  it('[TR-MACHINE-IN][TR-LAMP] 機械は6面、ランプは facing の反対だけで受ける', async () => {
    const [m, l] = [await one('assembly_machine'), await one('lamp_led', { facing: 'up' })]
    expect([faces(m.input), faces(m.output), m.capacity]).toEqual([[128, 128, 128, 128, 128, 128], [0, 0, 0, 0, 0, 0], 10_000])
    expect([faces(l.input), l.use]).toEqual([[32, 0, 0, 0, 0, 0], 1])
  })

  it('[TR-UPGRADE][TR-TIER] アップグレードで、入力の上限・容量・時間・電気が変わる', async () => {
    const m = async (upgrades: string[]) => {
      const d = await one('grinder', { upgrades, items: WORK })
      return [d.input.up, d.capacity, d.job!.ticks, d.job!.power]
    }
    expect(await m([])).toEqual([32, 1000, 180, 2])
    expect(await m(['overclocker'])).toEqual([64, 2000, 135, 3])
    expect(await m(['overclocker', 'overclocker', 'overclocker', 'overclocker'])).toEqual([512, 5000, 4, 18])
    expect(await m(['transformer', 'overclocker', 'energy_storage'])).toEqual([128, 42_000, 135, 3])
    expect(await m(['transformer', 'transformer', 'transformer', 'transformer'])).toEqual([8192, 1000, 180, 2])
    // 使わない機械
    expect((await one('auto_crafting_table', { upgrades: ['transformer'] })).input.up).toBe(32)
  })

  it('[TR-REDSTONE] 赤石の設定で、電気の出し入れとレシピが止まる', async () => {
    const m = async (part: 'power_io' | 'recipe_processing', mode: number, signal: boolean, id = 'grinder') => {
      const d = await one(id, { items: WORK, redstone: { [part]: mode } }, signal ? { around: (b) => b.block([5, 2, 5], 'minecraft:redstone_block') } : {})
      return [d.input.up, d.problem ?? 'ok']
    }
    expect(await m('power_io', 1, false)).toEqual([0, 'ok'])
    expect(await m('power_io', 1, true)).toEqual([32, 'ok'])
    expect(await m('power_io', 2, true)).toEqual([0, 'ok'])
    expect(await m('recipe_processing', 1, false)).toEqual([32, 'paused'])
    expect(await m('recipe_processing', 0, false)).toEqual([32, 'ok'])
    expect(await m('recipe_processing', 1, false, 'electric_furnace')).toEqual([32, 'ok'])
  })

  it('向きのプロパティがなければ北、電気に関わらないブロックは数えない', async () => {
    const bp = new TrBuild().block([0, 0, 0], 'techreborn:lamp_led').block([1, 0, 0], 'techreborn:basic_machine_casing').block([2, 0, 0], 'minecraft:stone').done().toBlueprint()
    const r = evaluateTr({ bp, values: await loadTrValues(null), book: null, mode: 'saved', log: new AssumptionLog(), given: new Map() })
    expect(r.devices.map((d) => faces(d.input))).toEqual([[0, 0, 0, 32, 0, 0]])
  })
})

describe('TechReborn の電線と電気の流れ', () => {
  const generator = (b: TrBuild, pos: Vec3): TrBuild => b.machine(pos, 'solid_fuel_generator', COAL)
  const grinder = (b: TrBuild, pos: Vec3, o: MachineOptions = {}): TrBuild => b.machine(pos, 'grinder', { items: WORK, ...o })

  it('[TR-CABLE-NET][TR-CABLE-LOOK] 種類の違う電線はつながらない。通す量が同じなら、つながって見えるので知らせる', async () => {
    const make = (a: string, c: string): Make => (b) => grinder(generator(b, [0, 0, 0]).cable([1, 0, 0], a).cable([2, 0, 0], c), [3, 0, 0])
    expect((await evaluate(make('copper_cable', 'copper_cable'))).supplyAt([3, 0, 0])).toBe('enough')
    const fake = await evaluate(make('copper_cable', 'insulated_copper_cable'))
    expect([fake.supplyAt([3, 0, 0]), fake.fakeJoints]).toEqual(['noSource', [[[1, 0, 0], [2, 0, 0]]]])
    expect((await evaluate(make('tin_cable', 'gold_cable'))).fakeJoints).toEqual([])
    expect(await messages(make('insulated_copper_cable', 'copper_cable'))).toContain('つながって見えるのに')
    // 輪になった電線と、2 本ある電線
    const loop = await evaluate((b) => b.line([0, 0, 0], 0, 2).line([0, 0, 1], 0, 2).cable([5, 0, 5]))
    expect(loop.networks.map((n) => n.cables.map((c) => c.cells.length))).toEqual([[4], [1]])
  })

  it('[TR-CABLE-RATE] 面と網を通る量の上限', async () => {
    const r = await evaluate((b) => {
      b.machine([0, 0, 1], 'creative_solar_panel').cable([1, 0, 1])
      for (const [i, p] of ([[2, 0, 1], [1, 0, 0], [1, 0, 2]] as Vec3[]).entries()) b.machine(p, 'recycler', { items: WORK, upgrades: Array<string>(i + 2).fill('overclocker') })
    }, { book: bookOf(powered('recycler', 20, 100, [want(['minecraft:cobblestone'])], [made('techreborn:scrap')])) })
    // 1 面 32 E/t しか入らないので、3 台には足りない
    expect(([[2, 0, 1], [1, 0, 0], [1, 0, 2]] as Vec3[]).map((p) => r.supplyAt(p))).toEqual(['short', 'short', 'short'])
  })

  it('[TR-DIRECT][TR-FLOW][TR-NO-SOURCE] 足りる・減り続ける・足りない・届かない・来ない', async () => {
    const line = (n: number, more?: Make): Make => (b) => {
      b.line([0, 0, 1], 0, 8)
      generator(b, [0, 0, 0])
      for (let i = 0; i < n; i++) grinder(b, [i, 0, 2])
      more?.(b)
    }
    expect((await evaluate(line(5))).supplyAt([0, 0, 2])).toBe('enough')
    expect((await evaluate(line(6))).supplyAt([0, 0, 2])).toBe('short')
    const battery = line(6, (b) => b.machine([8, 0, 1], 'low_voltage_su', { facing: 'west', energy: 20_000 }))
    expect((await evaluate(battery)).supplyAt([0, 0, 2])).toBe('battery')
    expect((await evaluate(line(6, (b) => b.cable([9, 0, 9], 'gold_cable', 5)))).supplyAt([0, 0, 2])).toBe('short')
    expect(await messages(battery)).toMatch(/約 517 秒で足りなくなります/)
    expect(await messages(line(6))).toMatch(/機械 6 台が遅くなるか止まります。11.93 E\/t 要りますが、届くのは 10 E\/t/)
    const turned: Make = (b) => grinder(generator(b, [0, 0, 0]).machine([1, 0, 0], 'lv_transformer', { facing: 'east' }), [2, 0, 0])
    expect((await evaluate(turned)).supplyAt([2, 0, 0])).toBe('unreachable')
    expect(await messages(turned)).toContain('出す面の向き')
    expect(await messages((b) => grinder(b, [0, 0, 0]))).toContain('電気が来ません')
    // 電線に残った電気
    expect((await evaluate((b) => grinder(b.cable([0, 0, 0], 'tin_cable', 100), [1, 0, 0]))).supplyAt([1, 0, 0])).toBe('battery')
  })

  it('[TR-FLOW-ORDER] 合計は足りても、受け取る順で届かないことがある', async () => {
    // 左の機械は左の発電機だけ。真ん中の 5 台は、左右どちらの発電機からも受け取れる
    const make: Make = (b) => {
      generator(b, [0, 0, 1]).line([1, 0, 1], 0, 5)
      grinder(b, [1, 0, 0])
      for (let x = 1; x <= 5; x++) grinder(b, [x, 0, 2])
      b.line([1, 0, 3], 0, 5)
      generator(b, [0, 0, 3])
    }
    const r = await evaluate(make)
    expect([r.supplyAt([1, 0, 0]), r.supplyAt([1, 0, 2])]).toEqual(['tight', 'enough'])
    expect(await messages(make)).toContain('先に受け取った側から減ります')
    // 蓄電機が別の所にあっても、同じことが起こる
    const charged = await evaluate((b) => {
      make(b)
      for (let x = 2; x <= 5; x++) grinder(b, [x, 0, 0])
      for (let x = 1; x <= 2; x++) grinder(b, [x, 0, 4])
      b.machine([6, 0, 3], 'low_voltage_su', { facing: 'west', energy: 20_000 })
    })
    expect(charged.supplyAt([1, 0, 0])).toBe('short')
  })

  it('ほかの Mod の電気の口につながる電線には、足りるだけ来るとみなす', async () => {
    const r = await evaluate((b) => {
      b.block([0, 0, 0], 'othermod:generator').machine([2, 0, 0], 'grinder', { items: WORK })
      b.fx.place([1, 0, 0], 'techreborn:tin_cable', { west: 'true', east: 'true', up: 'true' })
      b.fx.place([1, 0, 2], 'techreborn:tin_cable')
    })
    expect([r.supplyAt([2, 0, 0]), r.assumptions]).toEqual(['enough', expect.stringContaining('ほかの Mod のブロック')])
  })
})

describe('TechReborn の機械のレシピ', () => {
  const job = async (id: string, items: Record<number, ItemSpec>, book: RecipeBook, o: MachineOptions = {}) => {
    const d = await one(id, { items, ...o }, { book })
    return d.job?.recipe.results[0]?.item ?? d.problem
  }

  it('[TR-RECIPE-PICK] 材料は、それぞれ個数以上あれば合う。順は問わない。タグ・NBT・液体の条件も見る', async () => {
    const alloy = bookOf(powered('alloy_smelter', 6, 300, [want([], { tags: ['c:iron', 'c:none'], count: 3 }), want(['minecraft:gold_ingot'])], [made('t:alloy')]))
    const iron = { id: 'minecraft:iron_ingot', count: 3 }
    const gold = { id: 'minecraft:gold_ingot' }
    expect(await job('alloy_smelter', { 0: iron, 1: gold }, alloy)).toBe('t:alloy')
    expect(await job('alloy_smelter', { 0: gold, 1: iron }, alloy)).toBe('t:alloy')
    expect(await job('alloy_smelter', { 0: gold, 1: { ...iron, count: 2 } }, alloy)).toBe('noRecipe')
    expect(await job('alloy_smelter', { 0: gold }, alloy)).toBe('noRecipe')
    expect(await job('alloy_smelter', {}, alloy)).toBe('empty')

    const extract = bookOf(
      powered('extractor', 2, 100, [want(['t:a'], { nbt: 'empty' })], [made('t:plain')]),
      powered('extractor', 2, 100, [want(['t:b'], { nbt: { snbt: '{k:1,l:["x"],m:[I;1,2]}' } })], [made('t:tagged')]),
      powered('extractor', 2, 100, [want([], { fluid: { id: 'minecraft:water', holders: ['techreborn:cell'] } })], [made('t:cell')]),
      powered('extractor', 2, 100, [want([], { fluid: { id: 'minecraft:lava' } })], [made('t:any')]),
    )
    const tag = nbt.compound({ m: nbt.intArray([1, 2]), l: nbt.list('string', [nbt.string('x')]), k: nbt.byte(1) })
    expect(await job('extractor', { 0: { id: 't:a' } }, extract)).toBe('t:plain')
    expect(await job('extractor', { 0: { id: 't:a', tag } }, extract)).toBe('noRecipe')
    expect(await job('extractor', { 0: { id: 't:b' } }, extract)).toBe('noRecipe')
    expect(await job('extractor', { 0: { id: 't:b', tag: nbt.compound({ k: nbt.byte(1) }) } }, extract)).toBe('noRecipe')
    // 数の型と項目の順は問わない
    expect(await job('extractor', { 0: { id: 't:b', tag } }, extract)).toBe('t:tagged')
    expect(await job('extractor', { 0: cell('minecraft:water') }, extract)).toBe('t:cell')
    expect(await job('extractor', { 0: { id: 'minecraft:water_bucket' } }, extract)).toBe('noRecipe')
    expect(await job('extractor', { 0: { id: 'minecraft:lava_bucket' } }, extract)).toBe('t:any')
    expect(await job('extractor', { 0: { id: 'minecraft:stick' } }, extract)).toBe('noRecipe')
  })

  it('[TR-RECIPE-OUTPUT] できる物の枠が、空か同じ物で 64 個以下になるときだけ動く', async () => {
    const book = bookOf(powered('grinder', 2, 180, [want(['minecraft:cobblestone'])], [made('t:out', 2)]))
    const tagged = bookOf(powered('grinder', 2, 180, [want(['minecraft:cobblestone'])], [made('t:out', 2, { nbt: { key: 'tag', snbt: '{k:1}' } })]))
    const out = (count: number, id = 't:out', tag?: ItemSpec['tag']) => ({ ...WORK, 1: { id, count, ...(tag ? { tag } : {}) } })
    expect(await job('grinder', out(62), book)).toBe('t:out')
    expect(await job('grinder', out(63), book)).toBe('noRecipe')
    expect(await job('grinder', out(1, 't:other'), book)).toBe('noRecipe')
    expect(await job('grinder', out(1), tagged)).toBe('noRecipe')
    expect(await job('grinder', out(1, 't:out', nbt.compound({ k: nbt.int(1) })), tagged)).toBe('t:out')
  })

  it('[TR-RECIPE-TIME] 1 回は、電気を使う tick より 1 tick 長い。使う電気は、ためられる量まで', async () => {
    const d = await one('grinder', { items: WORK })
    expect([cycleTicks(d.job!), d.use]).toEqual([181, (2 * 180) / 181])
    const heavy = await one('grinder', { items: WORK, upgrades: ['overclocker', 'overclocker', 'overclocker', 'overclocker'] }, { book: bookOf(powered('grinder', 9000, 10, [want(['minecraft:cobblestone'])], [made('t:x')])) })
    expect([heavy.job!.ticks, heavy.job!.power]).toEqual([1, 5000])
  })

  it('[TR-RECIPE-TANK] タンクの液体が同じで、量が足りるときだけ動く', async () => {
    const book = bookOf(powered('industrial_grinder', 64, 100, [want(['minecraft:cobblestone'])], [made('t:dust')], { tank: { fluid: 'minecraft:water', amount: 81_000 } }))
    const free = bookOf(powered('industrial_grinder', 64, 100, [want(['minecraft:cobblestone'])], [made('t:dust')], { tank: { fluid: 'minecraft:water', amount: 0 } }))
    const grind = async (tank: { fluid: string; mb: number } | null, b = book) => {
      const d = await one('industrial_grinder', { items: WORK, ...(tank ? { tank: { name: 'IndustrialGrinderBlockEntity', ...tank } } : {}) }, { book: b, around: form('industrial_grinder', 'grinder') })
      return d.job ? 'ok' : d.problem
    }
    expect(await grind({ fluid: 'minecraft:water', mb: 1000 })).toBe('ok')
    expect(await grind({ fluid: 'minecraft:water', mb: 999 })).toBe('noRecipe')
    expect(await grind({ fluid: 'minecraft:lava', mb: 1000 })).toBe('noRecipe')
    expect(await grind(null)).toBe('noRecipe')
    expect(await grind(null, free)).toBe('ok')
  })

  it('[TR-RECIPE-TANK] 液体複製機は、輪の中心の液体と同じ液体を、タンクの空きに作る', async () => {
    const book = bookOf(powered('fluid_replicator', 2, 100, [want(['t:uu'])], [], { tank: { fluid: 'minecraft:water', amount: 81_000 } }))
    const replicate = async (pool: string, tank: { fluid: string; mb: number } | null) => {
      const around: Make = (b) => {
        form('fluid_replicator', 'fluidReplicator')(b)
        b.block([5, 3, 7], pool)
      }
      const d = await one('fluid_replicator', { items: { 0: { id: 't:uu' } }, ...(tank ? { tank: { name: 'FluidReplicatorBlockEntity', ...tank } } : {}) }, { book, around })
      return d.job ? 'ok' : d.problem
    }
    expect(await replicate('minecraft:water', null)).toBe('ok')
    expect(await replicate('minecraft:water', { fluid: 'minecraft:water', mb: 15_000 })).toBe('ok')
    expect(await replicate('minecraft:water', { fluid: 'minecraft:water', mb: 15_001 })).toBe('noRecipe')
    expect(await replicate('minecraft:water', { fluid: 'minecraft:lava', mb: 1 })).toBe('noRecipe')
    expect(await replicate('minecraft:lava', null)).toBe('noRecipe')
  })

  it('[TR-ROLLING] 並びで選ぶ。ずれと左右の入れ替えを許す', async () => {
    const iron = { items: ['minecraft:iron_ingot'], tags: [] }
    const gold = { items: [], tags: ['c:gold'] }
    const book = { ...bookOf({ ...powered('rolling_machine', 5, 250, [], [made('t:plate')]), grid: { rows: [[iron, gold], [iron, null]], ingredients: [] } } as unknown as ProcessingRecipe), itemTags: { 'c:gold': ['minecraft:gold_ingot'] } } as unknown as RecipeBook
    const grid = (slots: Record<number, 'i' | 'g'>, more: Record<number, ItemSpec> = {}) => ({ ...Object.fromEntries(Object.entries(slots).map(([k, v]) => [k, { id: v === 'i' ? 'minecraft:iron_ingot' : 'minecraft:gold_ingot' }])), ...more })
    expect(await job('rolling_machine', grid({ 0: 'i', 1: 'g', 3: 'i' }), book)).toBe('t:plate')
    expect(await job('rolling_machine', grid({ 4: 'g', 5: 'i', 8: 'i' }), book)).toBe('t:plate')
    expect(await job('rolling_machine', grid({ 0: 'i', 1: 'i', 3: 'i' }), book)).toBe('noRecipe')
    expect(await job('rolling_machine', grid({ 0: 'i', 1: 'g', 3: 'i', 8: 'i' }), book)).toBe('noRecipe')
    expect(await job('rolling_machine', grid({ 0: 'i', 1: 'g', 3: 'i' }, { 9: { id: 't:other' } }), book)).toBe('noRecipe')
  })

  it('[TR-FURNACE] 電気炉は、かまどのレシピを 1 E/t で動かす。タグの材料も見る', async () => {
    const d = await one('electric_furnace', { items: WORK, upgrades: ['overclocker', 'overclocker', 'overclocker', 'overclocker'] })
    expect([d.job!.ticks, d.job!.power]).toEqual([2, 9])
    expect(await job('electric_furnace', { 0: { id: 'minecraft:iron_ingot' } }, BOOK)).toBe('minecraft:stone')
    expect(await job('electric_furnace', { 0: { id: 'minecraft:dirt' } }, BOOK)).toBe('noRecipe')
    expect(await job('electric_furnace', { ...WORK, 1: { id: 'minecraft:dirt' } }, BOOK)).toBe('noRecipe')
    expect(await job('electric_furnace', { 1: { id: 'minecraft:dirt' } }, BOOK)).toBe('empty')
  })

  it('[TR-AUTOCRAFT] 自動作業台は、作業台のレシピを 120 tick・10 E/t で動かす', async () => {
    const plank = { items: ['minecraft:oak_planks'], tags: [] }
    const log = { items: ['minecraft:oak_log'], tags: [] }
    const crafting = (type: string, grid: object, item: string, count: number) => ({ id: `t:${item}`, type: `minecraft:${type}`, items: [], tags: [], duration: 0, results: [made(item, count)], grid }) as unknown as ProcessingRecipe
    const book = bookOf(
      crafting('crafting_shaped', { rows: [[plank], [plank]], ingredients: [] }, 'minecraft:stick', 4),
      crafting('crafting_shapeless', { ingredients: [log] }, 'minecraft:oak_planks', 4),
      crafting('crafting_shapeless', { ingredients: [log, plank] }, 't:mixed', 1),
    )
    const planks = { id: 'minecraft:oak_planks', count: 9 }
    const d = await one('auto_crafting_table', { items: { 1: planks, 4: planks } }, { book })
    expect([d.job!.recipe.results[0]!.item, d.job!.ticks, d.job!.power]).toEqual(['minecraft:stick', 120, 10])
    expect(await job('auto_crafting_table', { 5: { id: 'minecraft:oak_log' } }, book)).toBe('minecraft:oak_planks')
    expect(await job('auto_crafting_table', { 5: { id: 'minecraft:oak_log' }, 0: planks }, book)).toBe('t:mixed')
    expect(await job('auto_crafting_table', { 5: planks, 0: planks }, book)).toBe('noRecipe')
    expect(await job('auto_crafting_table', { 5: { id: 'minecraft:oak_log' }, 9: { ...planks, count: 60 } }, book)).toBe('noRecipe')
  })

  it('[TR-RECYCLER][TR-SCRAPBOX] できる物が毎回変わる機械は、そう書く', async () => {
    const book = bookOf(powered('scrapbox', 5, 100, [want(['techreborn:scrap_box'])], [made('minecraft:dirt')]), powered('recycler', 2, 100, [want(['minecraft:cobblestone'])], [made('techreborn:scrap')]))
    const r = await run((b) => b.machine([0, 0, 0], 'scrapboxinator', { items: { 0: { id: 'techreborn:scrap_box' } } }).machine([2, 0, 0], 'recycler', { items: WORK }), book)
    const values = r.probes!.map((p) => p.values.find((v) => v.label === 'できる物')?.value.value)
    expect(values).toEqual(['決まっていない（毎回変わる）', 'techreborn:scrap 1 個'])
  })

  it('入れ物の読めない項目は飛ばす。個数がなければ 1 個とみなす', async () => {
    const items = nbt.compound({ Items: nbt.list('compound', [nbt.compound({ Slot: nbt.byte(0) }), nbt.compound({ Slot: nbt.byte(0), id: nbt.string('minecraft:cobblestone') })]) })
    expect((await one('grinder', { data: { Items: items } })).job).toBeDefined()
    expect((await one('grinder', { data: { Items: nbt.compound({ Items: nbt.list('string', [nbt.string('x')]) }) } })).problem).toBe('empty')
  })
})

/** [5, 3, 5] に北向きに置いた機械の周りの形 */
function form(_id: string, shape: 'grinder' | 'blastFurnace' | 'distillationTower' | 'vacuumFreezer' | 'implosionCompressor' | 'fluidReplicator' | 'greenhouse', facing: Direction = 'north', tier: 'basic' | 'advanced' | 'industrial' = 'basic'): Make {
  return (b) => {
    for (const c of shapeCells([5, 3, 5], facing, shape)) {
      if (c.wants.startsWith('基本') || c.wants === '機械ケーシング') b.casing(c.pos, c.wants === '機械ケーシング' ? tier : 'basic')
      else if (c.wants.startsWith('発展')) b.casing(c.pos, 'advanced')
      else if (c.wants.startsWith('工業')) b.casing(c.pos, 'industrial')
      else if (c.wants === '水') b.block(c.pos, 'minecraft:water')
      else if (c.wants.includes('ランプ')) b.block(c.pos, 'techreborn:lamp_led', { facing: 'down', active: 'true' })
    }
  }
}

describe('TechReborn の組み立てる機械', () => {
  it.each([
    ['industrial_grinder', 'grinder', 'east'],
    ['industrial_sawmill', 'grinder', 'south'],
    ['distillation_tower', 'distillationTower', 'west'],
    ['vacuum_freezer', 'vacuumFreezer', 'north'],
    ['implosion_compressor', 'implosionCompressor', 'north'],
    ['greenhouse_controller', 'greenhouse', 'west'],
    ['industrial_blast_furnace', 'blastFurnace', 'north'],
  ] as const)('[TR-SHAPE] %s は、形ができていれば動き、1つ欠けると動かない', async (id, shape, facing) => {
    const built = form(id, shape, facing)
    expect((await one(id, { facing }, { around: built })).shape!.problems).toEqual([])
    const last = shapeCells([5, 3, 5], facing, shape).at(-1)!
    const broken = await one(id, { facing, items: WORK }, { around: (b) => {
      built(b)
      b.block(last.pos, 'minecraft:dirt')
    } })
    expect(broken.shape!.problems).toEqual([{ pos: last.pos, wants: last.wants }])
    if (id !== 'greenhouse_controller') expect(broken.problem).toBe('shape')
  })

  it('[TR-SHAPE] 足りないブロックの名前と数を知らせる', async () => {
    expect(await messages((b) => b.machine([5, 3, 5], 'fluid_replicator', { items: WORK }))).toContain('発展した機械ケーシング 8 個')
  })

  it('[TR-HEAT] 熱は、ケーシングの合計と、中の溶岩。外にケーシングがつながると 0 になる', async () => {
    const heat = async (tier: 'basic' | 'advanced' | 'industrial', more: Make = () => {}) =>
      (await one('industrial_blast_furnace', {}, { around: (b) => {
        form('', 'blastFurnace', 'north', tier)(b)
        more(b)
      } })).heat
    expect([await heat('basic'), await heat('advanced'), await heat('industrial')]).toEqual([34 * 40, 34 * 68, 34 * 95])
    const lava = (...ys: number[]): Make => (b) => ys.forEach((y) => b.block([5, y, 7], 'minecraft:lava', { level: '0' }))
    expect([await heat('basic', lava(4)), await heat('basic', lava(4, 5))]).toEqual([1360, 1860])
    expect(await heat('basic', (b) => b.casing([5, 7, 7], 'basic'))).toBe(0)
    // 流れている溶岩は、形として認めない
    expect((await one('industrial_blast_furnace', {}, { around: (b) => {
      form('', 'blastFurnace')(b)
      b.block([5, 4, 7], 'minecraft:lava', { level: '3' }).block([5, 5, 7], 'minecraft:lava')
    } })).shape!.problems).toHaveLength(1)
  })

  it('[TR-HEAT] 熱の足りないレシピは動かず、要る熱を知らせる', async () => {
    const book = bookOf(powered('blast_furnace', 128, 100, [want(['minecraft:cobblestone'])], [made('t:steel')], { heat: 1500 }), powered('blast_furnace', 128, 100, [want(['minecraft:cobblestone'])], [made('t:titanium')], { heat: 2000 }))
    const make = (tier: 'basic' | 'advanced'): Make => (b) => {
      b.machine([5, 3, 5], 'industrial_blast_furnace', { items: WORK })
      form('', 'blastFurnace', 'north', tier)(b)
    }
    expect(await messages(make('basic'), book)).toContain('レシピには 1,500 要りますが、今は 1,360')
    expect(await messages(make('advanced'), book)).not.toContain('熱')
  })
})

describe('TechReborn の核融合炉', () => {
  const fuel = { 0: cell('techreborn:deuterium'), 1: cell('techreborn:tritium') }
  const recipe = (power: number, startPower?: number) => bookOf(powered('fusion_reactor', power, 1024, [want([], { fluid: { id: 'techreborn:deuterium' } }), want([], { fluid: { id: 'techreborn:tritium' } })], [made('t:helium')], startPower === undefined ? {} : { startPower }))
  const started = { hasStartedCrafting: nbt.byte(1) }
  const reactor = (o: MachineOptions, size = 6, more: Parameters<typeof one>[2] = {}) => one('fusion_control_computer', o, { book: recipe(16384, 40_000_000), around: (b) => b.ring([5, 3, 5], size), ...more })

  it('[TR-FUSION-RING] 輪が欠けていれば動かない。大きさは設定の最大まで', async () => {
    expect((await reactor({ items: fuel, data: started })).problem).toBeUndefined()
    const gap = await reactor({ items: fuel, data: started }, 6, { around: (b) => b.ring([5, 3, 5], 6, 0) })
    expect([gap.problem, gap.shape!.problems.length, gap.input.north]).toEqual(['noRing', 1, 8192])
    expect(fusionRing(6).length).toBeGreaterThan(0)
    expect((await reactor({ data: { size: nbt.int(9) } }, 6, { files: { machines: '{"fusion_reactor":{"FusionReactorMaxCoilSize":{"value":6}}}' } })).shape!.problems).toEqual([])
  })

  it('[TR-FUSION-RUN] 点火の前は横から受け、点火したあとは上下から出す', async () => {
    const idle = await reactor({ items: fuel })
    expect([faces(idle.input), idle.make, idle.ignition]).toEqual([[0, 0, 8192, 8192, 8192, 8192], 0, 40_000_000])
    const on = await reactor({ items: fuel, data: started })
    expect([faces(on.input), faces(on.output), on.make]).toEqual([[0, 0, 0, 0, 0, 0], [1_000_000, 1_000_000, 0, 0, 0, 0], 16384])
    const running = await reactor({ items: fuel }, 6, { mode: 'running' })
    expect([running.make, running.assumptions]).toEqual([16384, expect.stringContaining('点火が済んで')])
    expect((await reactor({ items: fuel, data: started, redstone: { recipe_processing: 1 } })).problem).toBe('paused')
    expect((await reactor({ data: started })).problem).toBe('empty')
    expect((await reactor({ items: fuel, data: started }, 6, { book: recipe(-2048) })).make).toBe(2048)
    // 大きさ 8 の倍率は 0.5 × 3^1.8 = 3.61
    expect((await reactor({ items: fuel, data: { ...started, size: nbt.int(8) } }, 8)).make).toBe(Math.trunc(16384 * 3.61))
  })

  it('[TR-FUSION-RUN] 点火に要る電気を知らせる', async () => {
    expect(await messages((b) => b.machine([5, 3, 5], 'fusion_control_computer', { items: fuel }).ring([5, 3, 5], 6), recipe(16384, 40_000_000))).toContain('40,000,000 E より多くたまると')
  })
})

describe('TechReborn の計算の結果', () => {
  it('使う量が決まらない機械は、最大の量だけを出す', async () => {
    const r = await run((b) => b.machine([0, 0, 0], 'solid_fuel_generator', COAL).machine([1, 0, 0], 'matter_fabricator').machine([0, 0, 1], 'block_breaker').machine([2, 0, 0], 'industrial_solar_panel').machine([0, 1, 0], 'player_detector').cable([0, 0, 2]))
    expect(r.summary[2]!.value.value).toMatch(/発電 34 E\/t \/ 使用 0.05 E\/t（ほかに最大 8,197 E\/t）/)
    const labels = r.probes!.flatMap((p) => p.values.map((v) => v.label))
    expect(labels).toEqual(expect.arrayContaining(['使用（最大）', '発電（夜）', '1 面に流れる上限', '電気']))
  })

  it('いくらでも作る発電機と、動いている機械の表示', async () => {
    const r = await run((b) => b.machine([0, 0, 0], 'creative_solar_panel').machine([1, 0, 0], 'grinder', { items: WORK }).machine([5, 0, 0], 'grinder', { items: WORK }).machine([9, 3, 9], 'industrial_blast_furnace'))
    expect(r.summary[0]!.value.value).toBe('いくらでも')
    const time = r.probes!.map((p) => p.values.find((v) => v.label === '1 回の時間')?.value)
    expect(time.filter(Boolean).map((v) => [v!.value, v!.note])).toEqual([['9.05 秒', undefined], ['9.05 秒', '電気が足りるときの時間']])
  })

  it('レシピがないと、使う電気は分からないと書く。止めた機械・動かない材料を知らせる', async () => {
    const none = await run((b) => b.machine([0, 0, 0], 'grinder', { items: WORK }), null)
    expect(none.assumptions.map((a) => a.message).join()).toContain('レシピがない')
    expect(await messages((b) => b.machine([0, 0, 0], 'grinder', { items: { 0: { id: 't:x' } } }))).toContain('動くレシピがありません')
    expect(await messages((b) => b.machine([0, 0, 0], 'grinder', { items: WORK, redstone: { recipe_processing: 1 } }))).toContain('赤石の設定で')
  })

  it('合うレシピが2つ以上で順が分からなければ、仮定に載せる', async () => {
    const two = { ...bookOf(STONE_GRIND, powered('grinder', 2, 90, [want(['minecraft:cobblestone'])], [made('t:other')])), order: undefined } as unknown as RecipeBook
    const r = await run((b) => b.machine([0, 0, 0], 'grinder', { items: WORK }), two)
    expect(r.assumptions.map((a) => a.message).join()).toContain('どれを使うか分からない')
  })

  it('仮の入出力の物を、材料の枠に入れて計算する', async () => {
    const make: Make = (b) => b.machine([0, 0, 0], 'grinder')
    const port = (items?: object, kind = MACHINE_ITEMS_PORT) => ({ kind, pos: [0, 0, 0], params: {}, ...(items ? { items } : {}) })
    const jobs = async (ports: object[]) => (await run(make, BOOK, ports)).probes![0]!.values.some((v) => v.label === 'できる物')
    expect(await jobs([port({ first: 'minecraft:cobblestone' })])).toBe(true)
    expect(await jobs([port({}), port(), port({ first: 'minecraft:cobblestone' }, 'other')])).toBe(false)
  })

  it('リージョンが重なる所は、先のリージョンのブロックだけを使う', async () => {
    const [first] = build((b) => b.machine([0, 0, 0], 'grinder', { items: WORK })).regions
    const [second] = build((b) => b.machine([0, 0, 0], 'solid_fuel_generator', COAL)).regions
    const r = evaluateTr({ bp: new Blueprint('x', 'litematic', 2975, [first!, second!]), values: await loadTrValues(null), book: BOOK, mode: 'saved', log: new AssumptionLog(), given: new Map() })
    expect(r.devices.map((d) => d.id)).toEqual(['grinder'])
  })

  it('TechReborn の電気のブロックがあるときだけ使う', () => {
    const supports = (make: Make): boolean => techRebornPlugin().supports(build(make), null)
    expect(supports((b) => b.cable([0, 0, 0]))).toBe(true)
    expect(supports((b) => b.block([0, 0, 0], 'techreborn:rubber_log'))).toBe(false)
    expect(supports((b) => b.block([0, 0, 0], 'minecraft:stone'))).toBe(false)
  })

  it('[TR-CANNON][TR-DETECTOR] 置いたときに消えるものと、置けないブロックを知らせる', async () => {
    const issue = async (id: string, o: MachineOptions) => (await run((b) => b.machine([0, 0, 0], id, o))).issues.filter((i) => i.severity === 'info').map((i) => i.message)
    const slot = (key: string, value: number) => ({ slotConfig: nbt.compound({ slot_0: nbt.compound({ [key]: nbt.byte(value) }), size: nbt.int(1) }) })
    expect(await issue('grinder', {})).toEqual([])
    expect(await issue('grinder', { data: slot('input', 0), redstone: { item_io: 0 } })).toEqual([])
    for (const o of [{ items: WORK }, { upgrades: ['overclocker'] }, { redstone: { item_io: 2 } }, { data: slot('input', 1) }, { data: slot('output', 1) }]) expect(await issue('grinder', o)).toEqual([CANNON_MESSAGE])
    expect(await issue('adjustable_su', { data: { output: nbt.int(5) } })).toEqual([CANNON_MESSAGE])
    expect(await issue('fusion_control_computer', { data: { size: nbt.int(9) } })).toEqual([CANNON_MESSAGE])
    expect(await issue('player_detector', {})).toEqual([DETECTOR_MESSAGE])
  })
})

describe('TechReborn の電線をキャノンで置くとき', () => {
  it('[TR-CANNON-CABLE] 電線から電気を受ける機械があれば知らせる。発電機と電線だけなら知らせない', async () => {
    const at = async (make: Make) => (await run(make)).issues.find((i) => i.message === CANNON_CABLE_MESSAGE)?.pos
    expect(await at((b) => b.machine([0, 0, 0], 'creative_solar_panel').line([1, 0, 0], 0, 2, 'copper_cable').machine([3, 0, 0], 'grinder'))).toEqual([3, 0, 0])
    expect(await at((b) => b.machine([0, 0, 0], 'creative_solar_panel').line([1, 0, 0], 0, 2, 'copper_cable'))).toBeUndefined()
    expect(await at((b) => b.machine([0, 0, 0], 'creative_solar_panel').machine([1, 0, 0], 'grinder'))).toBeUndefined()
  })
})

describe('TechReborn の回転と反転', () => {
  const quarter: BlockTransform = { translate: [0, 0, 0], quarterTurns: 1, mirror: 'none', pivot: [0, 0, 0] }

  it('[TR-TURN] 変圧器と機械の向きを、回転でも反転でも変える', () => {
    const turn = (id: string, t: BlockTransform) => transformVanillaState(state(`techreborn:${id}`, { facing: 'east' }), t).properties.facing
    for (const id of ['lv_transformer', 'lamp_led', 'grinder']) expect([turn(id, quarter), turn(id, { ...quarter, quarterTurns: 0, mirror: 'x' })]).toEqual(['south', 'west'])
  })

  const side = (n: number, value: number) => nbt.compound({ side: nbt.int(n), config: nbt.byte(value) })

  it('[TR-NBT-TURN] 出し入れの面の設定を、方角に合わせて移す', () => {
    const sides = nbt.compound({ side_0: side(0, 9), side_2: side(2, 1), side_5: side(5, 2), input: nbt.byte(1) })
    const raw = nbt.compound({ slotConfig: nbt.compound({ size: nbt.int(1), slot_0: sides }), fluidConfig: sides, energy: nbt.int(3) }) as RawNbt
    const out = transformTrBlockEntity(state('techreborn:grinder'), raw, quarter)!
    // 北（2）→ 東（5）、東（5）→ 南（3）
    const turned = (out.nbt.value.get('fluidConfig') as RawNbt).value
    expect([turned.get('side_0'), turned.get('side_5'), turned.get('side_3')]).toEqual([side(0, 9), side(5, 1), side(3, 2)])
    expect(((out.nbt.value.get('slotConfig') as RawNbt).value.get('slot_0') as RawNbt).value.get('side_5')).toEqual(side(5, 1))
    expect(out.unresolved).toBe(false)
  })

  it('[TR-NBT-TURN] ほかの Mod のブロックは扱わない。設定がなければそのまま', () => {
    const raw = nbt.compound({ energy: nbt.int(3) }) as RawNbt
    expect(transformTrBlockEntity(state('minecraft:chest'), raw, quarter)).toBeNull()
    expect(transformTrBlockEntity(state('techreborn:grinder'), raw, quarter)!.nbt).toEqual(raw)
  })
})
