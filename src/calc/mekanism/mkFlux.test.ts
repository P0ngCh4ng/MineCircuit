import { describe, expect, it } from 'vitest'
import { MkBuild, type MkOptions, type MkTank } from '../../../tests/fixtures/mekanism/mkBuild'
import { TEST_BOOK } from '../../../tests/fixtures/mekanism/mkRigs'
import { nbt } from '../../domain/nbt'
import { readRecipe, type RecipeBook } from '../../io/modpack/recipes'
import { AssumptionLog } from '../assumptionLog'
import type { CalcMode } from '../calcPlugin'
import { DEFAULT_HEIGHT, PLAINS } from './mkDevices'
import { FLUX_MACHINES } from './mkFluxMachines'
import { runMekanism } from './mkPlugin'
import { evaluateMk } from './mkPower'
import { loadMkValues, mkConfigPath } from './mkValues'

interface Options {
  readonly book?: RecipeBook | null
  readonly mode?: CalcMode
  readonly general?: string
  readonly storage?: string
  readonly around?: (b: MkBuild) => void
}
const build = (id: string, o: MkOptions, around?: (b: MkBuild) => void) => {
  const b = new MkBuild().device([0, 0, 0], id, o)
  around?.(b)
  return b.fx.toBlueprint()
}
const pack = ({ general, storage, book = TEST_BOOK }: Options) => ({
  hasNamespace: () => true,
  config: (path: string) => Promise.resolve((path === mkConfigPath('general') ? general : path === mkConfigPath('machine-storage') ? storage : null) ?? null),
  ...(book ? { recipeBook: async () => book } : {}),
})
async function one(id: string, o: MkOptions = {}, more: Options = {}) {
  const values = await loadMkValues(pack(more))
  const r = evaluateMk({ bp: build(id, o, more.around), values, book: more.book === undefined ? TEST_BOOK : more.book, mode: more.mode ?? 'saved', log: new AssumptionLog(), given: new Map(), climate: PLAINS, height: DEFAULT_HEIGHT })
  const d = r.devices.find((x) => x.pos.join() === '0,0,0')!
  return { ...d, ...d.flux!, id: d.flux!.found.recipe?.id ?? null, problems: d.flux!.found.problems }
}
const run = async (id: string, o: MkOptions = {}, more: Options = {}) => {
  const r = await runMekanism(build(id, o, more.around), { pack: pack(more), ports: [], mode: more.mode ?? 'saved' } as never)
  return { text: JSON.stringify(r), issues: r.issues.map((i) => i.message).join('\n') }
}

const A = 'minecraft:echo_shard'
const gas = (i: number, id: string, n = 5000): MkTank => ['gas', i, `mekanism:${id}`, n]
const lava = (n = 5000): MkTank => ['fluid', 0, 'minecraft:lava', n]
const DISSOLVE: MkOptions = { items: { 1: [A, 64] }, tanks: [gas(0, 'oxygen')] }
const withRecipes = (...list: readonly (readonly [string, object])[]): RecipeBook => ({ ...TEST_BOOK, recipes: list.map(([type, json], i) => readRecipe(`t:${i}`, { type: `mekanism:${type}`, ...json })!) })

describe('気体と液体の機械', () => {
  it('[MK-FLUX-TANKS] 入れ物の番号と種類で中身を読む。量のない入れ物は空とみなす', async () => {
    expect(Object.keys(FLUX_MACHINES)).toHaveLength(15)
    expect((await one('chemical_washer', { tanks: [lava(), ['slurry', 0, 'mekanism:dirty_iron', 50]] })).id).toBe('rigs:wash')
    expect((await one('isotopic_centrifuge', { tanks: [gas(1, 'hydrogen')] })).found.empty).toBe(true)
    const bare = nbt.list('compound', [nbt.compound({ Tank: nbt.byte(0), stored: nbt.compound({ gasName: nbt.string('mekanism:hydrogen') }) })])
    expect((await one('isotopic_centrifuge', { data: { GasTanks: bare } })).found.empty).toBe(true)
  })

  it('[MK-FLUX-PICK] 材料・気体・液体の全部が合うレシピで動く', async () => {
    // 左右は、どちらの順でもよい
    for (const list of [['hydrogen', 'sodium'], ['sodium', 'hydrogen']]) expect((await one('chemical_infuser', { tanks: list.map((g, i) => gas(i, g)) })).id).toBe('rigs:mix_gas')
    expect((await one('chemical_infuser', { tanks: [gas(0, 'hydrogen'), gas(1, 'hydrogen')] })).problems).toEqual(['noRecipe'])
    expect((await one('chemical_infuser', { tanks: [gas(0, 'hydrogen')] })).problems).toEqual(['noChemical'])
    expect((await one('chemical_infuser', { tanks: [gas(0, 'hydrogen', 1), gas(1, 'sodium')] })).problems).toEqual(['noChemical'])
    // 回転式は、設定の向きのレシピだけ
    const rotary = async (mode: number, tank: MkTank) => (await one('rotary_condensentrator', { tanks: [tank], data: { mode: nbt.byte(mode) } }))
    expect((await rotary(1, lava())).found.outputs).toMatchObject([{ id: 'mekanism:antimatter', amount: 3 }])
    expect((await rotary(0, gas(0, 'antimatter'))).found.outputs).toMatchObject([{ id: 'minecraft:lava', amount: 2 }])
    expect((await rotary(0, lava())).found.empty).toBe(true)
    const oneWay = withRecipes(['rotary', { fluidInput: { fluid: 'minecraft:lava', amount: 1 }, gasOutput: { gas: 'mekanism:oxygen', amount: 1 } }])
    expect((await one('rotary_condensentrator', { tanks: [gas(0, 'oxygen')] }, { book: oneWay })).problems).toEqual(['noRecipe'])
    // 除く物は使えない
    const paint = async (item: string) => (await one('painting_machine', { items: { 1: [item, 1] }, tanks: [['pigment', 0, 'mekanism:red', 50]] }))
    expect([(await paint('minecraft:nether_star')).id, (await paint('minecraft:heart_of_the_sea')).problems]).toEqual(['rigs:paint_except', ['noRecipe']])
    expect((await one('chemical_oxidizer', { items: { 0: [A, 64] } }, { book: null })).problems).toEqual(['noBook'])
  })

  it('[MK-FOOD] 食べ物の栄養の値 × 50 mB のペーストができる', async () => {
    const eat = (item: string, n = 9) => one('nutritional_liquifier', { items: { 0: [item, n] } })
    expect((await eat('minecraft:bread')).found.outputs).toEqual([{ kind: 'fluid', id: 'mekanism:nutritional_paste', amount: 250 }])
    expect((await eat('minecraft:bread')).rates).toMatchObject({ ticks: 100, times: 1, power: 200 })
    expect((await eat('minecraft:cake')).problems).toEqual(['noRecipe'])
    expect((await eat('farmersdelight:hamburger')).problems).toEqual(['unknownFood'])
    expect((await run('nutritional_liquifier', { items: { 0: ['farmersdelight:hamburger', 1] } })).issues).toContain('本体の食べ物だけを計算します')
  })

  it('[MK-FOOD-SCRIPT] スクリプトが食べ物の栄養の値を変えたかもしれなければ、仮定に載せる', async () => {
    const book: RecipeBook = { ...TEST_BOOK, itemChanges: { compost: {}, durability: [], foods: true } }
    const notes = async (id: string, o: MkOptions, more: Options = { book }) => (await run(id, o, more)).text.includes('栄養の値を変えている')
    const bread: MkOptions = { items: { 0: ['minecraft:bread', 9] } }
    expect([await notes('nutritional_liquifier', bread), await notes('nutritional_liquifier', bread, {}), await notes('nutritional_liquifier', {}), await notes('chemical_oxidizer', { items: { 0: [A, 64] } })]).toEqual([true, false, false, false])
  })

  it('[MK-FLUX-PICK] タグの液体と気体', async () => {
    const wash = withRecipes(['washing', { fluidInput: { tag: 'minecraft:water', amount: 5 }, slurryInput: { slurry: 'a:b', amount: 1 }, output: { slurry: 'a:c', amount: 1 } }])
    const use = async (fluid: string, book: RecipeBook) => (await one('chemical_washer', { tanks: [['fluid', 0, fluid, 100], ['slurry', 0, 'a:b', 9]] }, { book })).id
    // タグの中身が分からなければ、同じ名前の液体が入る
    expect([await use('minecraft:water', wash), await use('x:water', wash), await use('x:oil', wash)]).toEqual(['t:0', 't:0', null])
    const tagged = { ...wash, fluidTags: { 'minecraft:water': ['x:oil'] } }
    expect([await use('x:oil', tagged), await use('x:water', tagged)]).toEqual(['t:0', null])
    const nuclear = withRecipes(['activating', { input: { tag: 'mekanism:deuterium', amount: 1 }, output: { gas: 'a:b', amount: 1 } }])
    const sun = async (id: string) => (await one('solar_neutron_activator', { tanks: [['gas', 0, id, 9]] }, { book: nuclear })).id
    expect([await sun('mekanismgenerators:deuterium'), await sun('a:deuterium')]).toEqual(['t:0', null])
    const unknown = withRecipes(['activating', { input: { tag: 'a:none', amount: 1 }, output: { gas: 'a:b', amount: 1 } }])
    expect((await one('solar_neutron_activator', { tanks: [['gas', 0, 'a:x', 9]] }, { book: unknown })).id).toBeNull()
  })

  it('[MK-FLUX-PICK] 合うレシピが 2 つ以上あって順が分からなければ、仮定に載せる', async () => {
    const same = ['oxidizing', { input: { ingredient: { item: A } }, output: { gas: 'a:b', amount: 1 } }] as const
    const { text } = await run('chemical_oxidizer', { items: { 0: [A, 1] } }, { book: withRecipes(same, same) })
    expect(text).toContain('ゲームがどれを使うか分からない')
  })

  it('[MK-FLUX-ROOM] できた物・気体・液体が入らないと止まる', async () => {
    const separate = async (...t: MkTank[]) => (await one('electrolytic_separator', { tanks: [lava(), ...t] })).problems
    expect(await separate(gas(0, 'hydrogen', 2398), gas(1, 'oxygen', 2399))).toEqual([])
    expect(await separate(gas(0, 'hydrogen', 2399))).toEqual(['full'])
    expect(await separate(gas(1, 'chlorine', 1))).toEqual(['full'])
    expect((await one('chemical_crystallizer', { tanks: [gas(0, 'hydrogen')], items: { 1: ['minecraft:coal', 63] } })).problems).toEqual(['full'])
  })

  it('[MK-FLUX-DUMP] 出口の中身を捨てる設定なら、詰まらない。両方があふれた分だけ捨てる設定なら、両方が 9 割で止まる', async () => {
    const dump = async (left: number, right: number, amounts: readonly [number, number], general?: string) =>
      (await one('electrolytic_separator', { tanks: [lava(), gas(0, 'hydrogen', amounts[0]), gas(1, 'oxygen', amounts[1])], data: { dumpLeft: nbt.int(left), dumpRight: nbt.int(right) } }, general ? { general } : {})).problems
    expect(await dump(2, 2, [2400, 2400])).toEqual([])
    expect(await dump(1, 2, [2400, 2400])).toEqual([])
    expect(await dump(1, 0, [2400, 2400])).toEqual(['full'])
    expect(await dump(1, 1, [2160, 2160])).toEqual(['full'])
    expect(await dump(1, 1, [2159, 2160])).toEqual([])
    expect(await dump(1, 1, [0, 0])).toEqual([])
    expect(await dump(1, 1, [2160, 2160], '[general]\n\t[general.auto_eject]\n\t\tdumpExcessKeepRatio = 1.0\n')).toEqual([])
  })

  it('[MK-FLUX-SPEED] 1 tick に何回もする機械と、時間のかかる機械', async () => {
    const infuser = async (upgrades: MkOptions['upgrades']) => (await one('chemical_infuser', { tanks: [gas(0, 'hydrogen'), gas(1, 'sodium')], upgrades: upgrades! })).rates
    expect(await infuser({})).toMatchObject({ ticks: 1, times: 1, power: 200 })
    expect(await infuser({ speed: 4 })).toMatchObject({ ticks: 1, times: 16, power: 2000 })
    // ためた電気で足りる回数まで
    expect(await infuser({ speed: 8 })).toMatchObject({ times: 4, power: 20_000 })
    expect(await infuser({ speed: 8, energy: 8 })).toMatchObject({ times: 256, power: 2000 })
    expect((await one('chemical_oxidizer', { items: { 0: [A, 9] }, upgrades: { speed: 4 } })).rates).toMatchObject({ ticks: 31, times: 1, power: 2000 })
    expect((await one('pressurized_reaction_chamber', { items: { 0: [A, 9] }, tanks: [lava(), gas(0, 'hydrogen')] })).rates).toMatchObject({ ticks: 40, power: 65 })
    expect((await one('pressurized_reaction_chamber')).unknownUse).toBe(5)
  })

  it('[MK-FLUX-POWER] 電気分解装置の 1 回の電気は、レシピで決まり、アップグレードで変わらない', async () => {
    const d = await one('electrolytic_separator', { tanks: [lava()], upgrades: { speed: 3 } })
    expect([d.rates.power, d.rates.times, d.use]).toEqual([600, 8, 4800])
    expect((await one('electrolytic_separator')).unknownUse).toBe(400)
    // 1 回の電気がたまらない機械は、動かない
    expect((await one('electrolytic_separator', { tanks: [lava()] }, { storage: '[storage]\n\telectrolyticSeparator = "500"\n' })).problems).toEqual(['capacity'])
  })

  it('[MK-FLUX-CHARGE] 合成機は、ためた電気が多いほど速い', async () => {
    const d = await one('antiprotonic_nucleosynthesizer', { items: { 1: [A, 9] }, tanks: [gas(0, 'hydrogen')] })
    expect([d.rates.ticks, d.rates.most, d.use]).toEqual([50, 100, 100_000])
  })

  it('[MK-FLUX-SUN] 太陽の光で動く機械は電気を使わない。上に空が要る', async () => {
    const on: MkOptions = { tanks: [gas(0, 'hydrogen')] }
    expect((await one('solar_neutron_activator', on)).rates).toMatchObject({ ticks: 1, times: 56, power: 0 })
    expect((await one('solar_neutron_activator', on, { general: '[general]\n\tmaxSolarNeutronActivatorRate = 1\n' })).rates).toMatchObject({ ticks: 2, times: 1 })
    expect((await one('solar_neutron_activator', on, { around: (b) => b.block([0, 3, 0], 'minecraft:stone') })).problems).toEqual(['noSun'])
    const { text, issues } = await run('solar_neutron_activator', on)
    expect(text).toContain('正午の速さ')
    expect(text).not.toContain('ためた電気')
    expect(issues).not.toContain('電気が')
  })

  it('[MK-CHEMICAL] 溶解室の気体は、枠の物からも変わる', async () => {
    expect((await one('chemical_dissolution_chamber', { items: { 0: ['minecraft:dragon_breath', 9], 1: [A, 9] } })).id).toBe('rigs:dissolve')
    expect((await one('chemical_dissolution_chamber', { items: { 0: [A, 9], 1: [A, 9] } })).problems).toEqual(['noChemical'])
  })

  it('速さと量を出す。足りない気体は、動いているとみなすときだけ来るとみなす', async () => {
    const { text } = await run('chemical_dissolution_chamber', DISSOLVE)
    for (const part of ['5 秒', 'mekanism:oxygen 20 mB/秒', '平均。1 tick ごとに変わる', 'mekanism:dirty_iron 100 mB/秒', '使う速さで来続ける']) expect(text).toContain(part)
    expect((await run('isotopic_centrifuge', { tanks: [gas(0, 'hydrogen')], upgrades: { speed: 1 } })).text).toContain('2 回')
    const crystal = await run('antiprotonic_nucleosynthesizer', { items: { 1: [A, 9] }, tanks: [gas(0, 'hydrogen')] })
    for (const part of ['ためた電気が多いほど速い', 'minecraft:coal 1 個']) expect(crystal.text).toContain(part)
    const dry: MkOptions = { items: { 1: [A, 64] } }
    expect((await run('chemical_dissolution_chamber', dry)).issues).toContain('足りません')
    expect((await run('chemical_dissolution_chamber', dry, { mode: 'running' })).text).toContain('足りるだけ来るとみなした')
    expect((await run('chemical_dissolution_chamber', DISSOLVE, { book: null })).text).toContain('レシピがない')
  })
})
