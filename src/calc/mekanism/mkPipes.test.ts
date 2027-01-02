import { describe, expect, it } from 'vitest'
import { MkBuild, NONE, PULL, PUSH, type MkOptions } from '../../../tests/fixtures/mekanism/mkBuild'
import { TEST_BOOK } from '../../../tests/fixtures/mekanism/mkRigs'
import { nbt } from '../../domain/nbt'
import type { Vec3 } from '../../domain/vec3'
import { readRecipe, type RecipeBook } from '../../io/modpack/recipes'
import { AssumptionLog } from '../assumptionLog'
import type { CalcMode } from '../calcPlugin'
import { DEFAULT_HEIGHT, PLAINS } from './mkDevices'
import { mekanismPlugin, runMekanism } from './mkPlugin'
import { evaluateMk } from './mkPower'
import { evaluatePipes } from './mkPipes'
import { loadMkValues } from './mkValues'

type Make = (b: MkBuild) => void
const build = (make: Make) => {
  const b = new MkBuild()
  make(b)
  return b.fx.toBlueprint()
}
const pack = { hasNamespace: () => true, config: async () => null, recipeBook: async () => TEST_BOOK }
async function evaluate(make: Make, drain: Vec3 | null = null, mode: CalcMode = 'saved', book: RecipeBook = TEST_BOOK) {
  const ctx = { bp: build(make), values: await loadMkValues(pack), book, mode, log: new AssumptionLog(), given: new Map(), climate: PLAINS, height: DEFAULT_HEIGHT }
  const r = evaluatePipes(ctx, evaluateMk(ctx).devices, drain)
  return { ...r, got: r.feeds.reduce((n, f) => n + f.got, 0) }
}
const run = (make: Make, mode: CalcMode = 'saved') => runMekanism(build(make), { pack, ports: [], mode } as never)
const messages = async (make: Make, mode?: CalcMode) => (await run(make, mode)).issues.map((i) => i.message).join('\n')
const assumed = async (make: Make, mode?: CalcMode) => (await run(make, mode)).assumptions.map((a) => a.message).join('\n')

const H = 'mekanism:hydrogen'
const MUCH = 1e15
const gas = (id = H, o: MkOptions = {}): MkOptions => ({ facing: 'east', tanks: [['gas', 0, id, MUCH]], ...o })
const SINK: MkOptions = { config: { 2: { front: 1, left: 1, right: 1, back: 1, top: 1, bottom: 1 } }, pumps: { 2: false } }
/** タンクから管 2 本を通って、受けるだけのタンクへ */
const line = (from: MkOptions, sides: readonly Parameters<MkBuild['pipe']>[2][] = [], tier = 'basic', id = 'creative'): Make => (b) => {
  b.device([0, 0, 0], `${id}_chemical_tank`, from)
  for (const x of [1, 2]) b.pipe([x, 0, 0], `${tier}_pressurized_tube`, sides[x - 1])
  b.device([3, 0, 0], 'ultimate_chemical_tank', SINK)
}
const END: Vec3 = [3, 0, 0]
const centrifuge: MkOptions = { facing: 'south', tanks: [['gas', 0, H, 10]], pumps: { 2: false } }

describe('管と自動の搬出', () => {
  it('[MK-PIPE-NET] 違う段でもつながる。つながない面と、違うものの入った管ではつながらない', async () => {
    expect((await evaluate(line(gas()), END)).nets).toMatchObject([{ fluid: false, capacity: 8000, content: { id: H }, mixed: false }])
    expect((await evaluate(line(gas(), [{ east: NONE }]), END)).nets).toHaveLength(2)
    expect((await evaluate(line(gas(), [{}, { west: NONE }]), END)).got).toBe(0)
    const held = (id: string) => ({ boxedChemical: nbt.compound({ chemicalType: nbt.string('gas'), gasName: nbt.string(id), amount: nbt.long(5n) }) })
    for (const [other, count] of [[H, 1], ['mekanism:oxygen', 2]] as const) {
      expect((await evaluate((b) => b.pipe([0, 0, 0], 'basic_pressurized_tube', {}, false, held(H)).pipe([1, 0, 0], 'basic_pressurized_tube', {}, false, held(other)))).nets).toHaveLength(count)
    }
    // 液体のパイプと気体の管は、つながらない
    const both = await evaluate((b) => b.pipe([0, 0, 0], 'basic_mechanical_pipe', {}, false, { fluid: nbt.compound({ FluidName: nbt.string('minecraft:lava'), Amount: nbt.int(5) }) }).pipe([1, 0, 0], 'basic_pressurized_tube'))
    expect(both.nets.map((n) => n.content)).toEqual([{ kind: 'fluid', id: 'minecraft:lava' }, null])
    // 赤石に反応する管
    const wired: Make = (b) => b.device([0, 0, 0], 'creative_chemical_tank', gas()).pipe([1, 0, 0], 'basic_pressurized_tube', {}, true).device([2, 0, 0], 'ultimate_chemical_tank', SINK)
    expect((await evaluate(wired, [2, 0, 0])).got).toBe(4000)
    expect((await evaluate((b) => { wired(b); b.block([1, 1, 0], 'minecraft:redstone_block') }, [2, 0, 0])).got).toBe(0)
  })

  it('[MK-PIPE-RATE] 1 tick に通る量は、つながった管の容量の合計まで', async () => {
    expect((await evaluate(line(gas()), END)).got).toBe(8000)
    expect((await evaluate(line(gas(), [], 'elite'), END)).got).toBe(512_000)
  })

  it('[MK-PIPE-PULL] 引き出す面は、段ごとの量まで取り出す。搬出が切ってあっても取り出す', async () => {
    const off = gas(H, { pumps: { 2: false } })
    expect((await evaluate(line(off), END)).got).toBe(0)
    expect((await evaluate(line(off, [{ west: PULL }]), END)).got).toBe(750)
    expect((await evaluate(line(off, [{ west: PULL }], 'advanced'), END)).got).toBe(2000)
    expect((await evaluate(line(gas(), [{ west: PUSH }]), END)).got).toBe(0)
  })

  it('[MK-PIPE-EJECT] タンクは段ごとの量まで出す。赤石の設定・捨てる設定・切の設定で出さない', async () => {
    const basic = (o: MkOptions = {}) => evaluate(line({ facing: 'east', tanks: [['gas', 0, H, 9000]], ...o }, [], 'basic', 'basic'), END)
    expect((await basic()).got).toBe(1000)
    expect((await basic({ control: 1 })).got).toBe(0)
    expect((await basic({ data: { dumping: nbt.int(2) } })).got).toBe(0)
    expect((await evaluate(line(gas(H, { data: { dumping: nbt.int(2) } })), END)).got).toBe(8000)
    // 隣のタンクへ、管なしで入れる
    expect((await evaluate((b) => b.device([0, 0, 0], 'creative_chemical_tank', gas()).device([1, 0, 0], 'ultimate_chemical_tank', SINK), [1, 0, 0])).got).toBe(1e12)
    // 液体のタンクは、設定を入れたときだけ、下へ出す
    const fluid = (active: boolean | null, pos: Vec3) =>
      evaluate((b) => {
        const o: MkOptions = { tanks: [['fluid', 0, 'minecraft:lava', 9000]], data: { activeState: nbt.byte(active ? 1 : 0) } }
        if (active === null) b.fx.place(pos, 'mekanism:basic_fluid_tank', { active: 'true' })
        else b.device(pos, 'basic_fluid_tank', o)
        b.pipe([1, 1, 0], 'basic_mechanical_pipe').device([2, 1, 0], 'ultimate_fluid_tank')
      }, [2, 1, 0])
    expect((await fluid(true, [1, 2, 0])).got).toBe(1000)
    expect((await fluid(false, [1, 2, 0])).got).toBe(0)
    expect((await fluid(true, [0, 1, 0])).got).toBe(0)
    expect((await fluid(null, [1, 2, 0])).stores.map((s) => s.rate)).toEqual([0, 1000])
    expect((await run((b) => b.fx.place([0, 0, 0], 'mekanism:basic_fluid_tank', { active: 'false' }))).probes![0]!.values.map((v) => v.value.value)).toEqual(['なし', '出さない'])
  })

  it('[MK-PIPE-SIDES] 面の設定に合う入れ物だけが、受けて出す', async () => {
    const front = (type: number) => evaluate(line(gas(H, { config: { 2: { front: type } } })), END)
    expect([(await front(1)).got, (await front(4)).got, (await front(0)).got]).toEqual([0, 8000, 0])
    // 回転式凝縮機は、受ける面からも引き出せる
    const rotary = await evaluate((b) => b.device([0, 0, 0], 'rotary_condensentrator', { facing: 'south', tanks: [['fluid', 0, 'minecraft:lava', 9000]], data: { mode: nbt.byte(1) } }).pipe([1, 0, 0], 'basic_pressurized_tube', { west: PULL }))
    expect(rotary.nets[0]!.content).not.toBeNull()
  })

  it('[MK-PIPE-SHARE] 届く量が足りない機械は遅くなり、作る量も減る', async () => {
    const fed = (speed: number): Make => (b) => b.device([0, 0, 0], 'creative_chemical_tank', gas(H, { pumps: { 2: false } })).pipe([1, 0, 0], 'basic_pressurized_tube', { west: PULL }).device([2, 0, 0], 'isotopic_centrifuge', { ...centrifuge, upgrades: { speed } })
    expect([...(await evaluate(fed(0))).share.values()]).toEqual([1])
    const many: Make = (b) => {
      b.device([0, 0, 0], 'basic_chemical_tank', { facing: 'east', tanks: [['gas', 0, H, 9000]], pumps: { 2: false } }).pipe([1, 0, 0], 'basic_pressurized_tube', { west: PULL })
      for (let x = 2; x < 6; x++) b.pipe([x, 0, 0], 'basic_pressurized_tube').device([x, 0, 1], 'isotopic_centrifuge', { ...centrifuge, upgrades: { speed: 8, energy: 8 } })
    }
    const r = await evaluate(many)
    expect(r.got).toBeCloseTo(750)
    for (const s of r.share.values()) expect(s).toBeLessThan(1)
    expect(r.stock).toEqual([[0, 0, 0]])
    expect(await messages(many)).toContain('が足りず、機械 4 台が遅くなります。40,960 mB/秒 要りますが、届くのは 15,000 mB/秒')
    expect(await assumed(many)).toContain('タンクの中身は、なくならないとみなした')
    expect(await assumed(many)).not.toContain('使う速さで来続けるとみなした')
    const values = (await run(many)).probes!.find((p) => p.pos.join() === '2,0,1')?.values.map((v) => v.label)
    expect(values).toContain('管から届く量')
  })

  const split = (o: MkOptions = {}): MkOptions => ({ facing: 'north', tanks: [['fluid', 0, 'minecraft:lava', 24_000]], ...o })
  it('[MK-PIPE-FULL] つながった機械が使い切れない出口は、いつか詰まる', async () => {
    const pair = (end: Make): Make => (b) => {
      b.device([0, 0, 0], 'electrolytic_separator', split({ upgrades: { speed: 8 } })).pipe([1, 0, 0], 'basic_pressurized_tube')
      end(b)
    }
    const slow = pair((b) => b.device([2, 0, 0], 'isotopic_centrifuge', centrifuge))
    expect(await messages(slow)).toContain('使う量より多くできます')
    expect(await messages(pair((b) => b.device([2, 0, 0], 'isotopic_centrifuge', centrifuge).device([1, 0, 1], 'ultimate_chemical_tank', SINK)))).not.toContain('使う量より多く')
    expect(await messages(pair(() => {}))).not.toContain('使う量より多く')
    // 計算しないブロックへも流れるときと、使う量のほうが多いときは、詰まらない
    expect(await messages(pair((b) => { b.device([2, 0, 0], 'isotopic_centrifuge', centrifuge); b.fx.place([1, 1, 0], 'mekanism:boiler_valve', {}) }))).not.toContain('使う量より多く')
    const fast: Make = (b) => b.device([0, 0, 0], 'electrolytic_separator', split()).pipe([1, 0, 0], 'basic_pressurized_tube').device([2, 0, 0], 'isotopic_centrifuge', { ...centrifuge, upgrades: { speed: 8, energy: 8 } })
    expect(await messages(fast)).not.toContain('使う量より多く')
    expect(await messages(fast)).toContain('が足りず')
  })

  it('[MK-PIPE-DRY] 管がつながっていても、合うものが来なければ知らせる', async () => {
    const dry = (source: Make, sides = {}): Make => (b) => {
      b.pipe([1, 0, 0], 'basic_pressurized_tube', sides).device([2, 0, 0], 'isotopic_centrifuge', centrifuge)
      source(b)
    }
    expect(await messages(dry(() => {}))).toContain('つながった管から')
    expect(await messages(dry((b) => b.device([0, 0, 0], 'creative_chemical_tank', gas('mekanism:oxygen'))))).toContain('つながった管から')
    expect(await messages(dry(() => {}, { east: NONE }))).not.toContain('管')
    expect(await messages(dry((b) => b.device([0, 0, 0], 'creative_chemical_tank', gas())))).not.toContain('管')
    // 中に残っているものだけがある
    const left: Make = (b) => b.pipe([1, 0, 0], 'basic_pressurized_tube', {}, false, { boxedChemical: nbt.compound({ gasName: nbt.string(H), amount: nbt.long(5n) }) }).device([2, 0, 0], 'isotopic_centrifuge', centrifuge)
    expect(await messages(left)).toContain('使い切ると止まります')
    // 2 種類の出どころ
    expect(await messages((b) => { line(gas())(b); b.device([1, 0, 1], 'creative_chemical_tank', gas('mekanism:oxygen', { facing: 'north' })) })).toContain('2 種類以上')
  })

  it('[MK-PIPE-OUTSIDE] 計算しないブロックの口があれば、足りるとみなす', async () => {
    const outside = (place: Make, sides: object, inside = true): Make => (b) => {
      b.pipe([1, 0, 0], 'basic_pressurized_tube', sides, false, inside ? { boxedChemical: nbt.compound({ gasName: nbt.string(H), amount: nbt.long(5n) }) } : {}).device([2, 0, 0], 'isotopic_centrifuge', centrifuge)
      place(b)
    }
    const other: Make = (b) => b.fx.place([0, 0, 0], 'other:tank', {}, nbt.compound({}))
    expect(await assumed(outside(other, { west: PULL }))).toContain('計算しないブロックから')
    expect(await messages(outside(other, { west: PULL }))).not.toContain('使い切ると止まります')
    expect(await messages(outside(other, { west: PULL }, false))).not.toContain('管')
    expect(await messages(outside(other, {}))).toContain('使い切ると止まります')
    expect(await messages(outside((b) => b.fx.place([0, 0, 0], 'other:stone', {}), { west: PULL }))).toContain('使い切ると止まります')
    expect((await evaluate((b) => { b.pipe([0, 0, 0], 'basic_pressurized_tube'); b.fx.place([1, 0, 0], 'mekanism:boiler_valve', {}) })).nets[0]!.outside).toBe(true)
  })

  it('物の機械と発電機にも、管から届く量を出す', async () => {
    const feed = async (id: string, o: MkOptions, fluid: string | null, gasId = H) =>
      evaluate((b) => {
        b.device([2, 0, 0], id, { facing: 'south', ...o })
        if (fluid) b.device([0, 0, 0], 'creative_fluid_tank', { tanks: [['fluid', 0, fluid, 1e9]] }).pipe([1, 0, 0], 'basic_mechanical_pipe', { west: PULL })
        else b.device([0, 0, 0], 'creative_chemical_tank', gas(gasId)).pipe([1, 0, 0], 'basic_pressurized_tube')
      })
    const ETHANOL = 'mekanismgenerators:bioethanol'
    expect((await feed('bio_generator', { fluid: [ETHANOL, 9000] }, ETHANOL)).feeds).toMatchObject([{ need: 1, got: 1 }])
    expect((await feed('heat_generator', { fluid: ['minecraft:lava', 9000] }, 'minecraft:lava')).feeds).toMatchObject([{ need: 10, got: 10 }])
    const shard = { items: { 0: ['minecraft:echo_shard', 64] } } as const
    expect((await feed('purification_chamber', { ...shard, gas: ['mekanism:oxygen', 210] }, null, 'mekanism:oxygen')).feeds).toMatchObject([{ need: 1, got: 1 }])
  })

  it('入れ物が空の機械と、止まっている機械', async () => {
    // 「動いているとき」の計算では、空の入れ物は、タグに合うものを受ける
    const washer = (fluid: string): Make => (b) => b.device([2, 0, 0], 'chemical_washer', { facing: 'north', tanks: [['slurry', 0, 'mekanism:dirty_iron', 1000]] }).pipe([1, 0, 0], 'basic_mechanical_pipe', { west: PULL }).device([0, 0, 0], 'creative_fluid_tank', { tanks: [['fluid', 0, fluid, 1e9]] })
    const wash = readRecipe('t:wash', { type: 'mekanism:washing', fluidInput: { amount: 5, tag: 'minecraft:water' }, slurryInput: { amount: 1, slurry: 'mekanism:dirty_iron' }, output: { amount: 1, slurry: 'mekanism:clean_iron' } })!
    const inject = readRecipe('t:inject', { type: 'mekanism:injecting', itemInput: { ingredient: { item: 'minecraft:echo_shard' } }, chemicalInput: { tag: 'mekanism:water_vapor', amount: 1 }, output: { item: 'minecraft:coal' } })!
    const book = { ...TEST_BOOK, recipes: [wash, inject] }
    expect((await evaluate(washer('minecraft:water'), null, 'running', book)).feeds).toMatchObject([{ got: 5 }])
    expect((await evaluate(washer('minecraft:lava'), null, 'running', book)).dry).toMatchObject([{ id: 'minecraft:water' }])
    const steam: Make = (b) => b.device([0, 0, 0], 'creative_chemical_tank', gas('mekanism:steam')).pipe([1, 0, 0], 'basic_pressurized_tube').device([2, 0, 0], 'chemical_injection_chamber', { facing: 'south', items: { 0: ['minecraft:echo_shard', 64] } })
    expect((await evaluate(steam, null, 'running', book)).feeds).toMatchObject([{ id: 'mekanism:water_vapor', got: 1 }])
    expect((await evaluate(line(gas()))).feeds).toEqual([])
    const idle = await evaluate((b) => b.device([0, 0, 0], 'creative_chemical_tank', gas()).pipe([1, 0, 0], 'basic_pressurized_tube').device([2, 0, 0], 'isotopic_centrifuge', { facing: 'south' }))
    expect(idle.feeds).toEqual([])
    // 生データのない管と、上だけで受ける散布機
    const plain = await run((b) => { b.fx.place([0, 0, 0], 'mekanism:basic_mechanical_pipe', {}); b.device([0, 0, 1], 'fluidic_plenisher') })
    expect(plain.summary.at(-1)).toMatchObject({ label: 'Mekanism の液体のパイプ 1' })
  })

  it('管かタンクだけの設計図も計算する', () => {
    const plugin = mekanismPlugin()
    expect(plugin.supports(build((b) => b.pipe([0, 0, 0], 'basic_mechanical_pipe')), null)).toBe(true)
    expect(plugin.supports(build((b) => b.device([0, 0, 0], 'basic_chemical_tank')), null)).toBe(true)
    expect(plugin.supports(build((b) => b.fx.place([0, 0, 0], 'mekanism:steel_casing', {})), null)).toBe(false)
  })
})
