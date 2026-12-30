import { describe, expect, it } from 'vitest'
import { fakeJar } from '../../../../tests/fixtures/fakeJar'
import { MemoryFileSource } from '../../memoryFileSource'
import { ModpackLoader } from '../modpackLoader'
import { runtimeRecipes } from './index'

const CREATE_6 = { create: '6.0.10' }

/** `種類 材料 -> できる物 x個数 時間` の一覧 */
function made(items: string[], modVersions: Record<string, string> = CREATE_6): string[] {
  return runtimeRecipes({ modVersions, items: new Set(items) }).recipes.map((r) => {
    const from = r.items[0] ?? `#${r.tags[0]}`
    return `${r.type.slice('create:'.length)} ${from} -> ${r.results[0].item} x${r.results[0].count} ${r.duration}`
  })
}

describe('Create 6 が起動のときに作るレシピ（#376）', () => {
  it('[TP-RECIPE-RUNTIME] 原木 → 樹皮を剥いだ原木 → 板材 → 板材から切り出すもの。登録にない物は作らない', () => {
    const oak = ['log', 'planks', 'stairs', 'slab', 'fence', 'fence_gate', 'door', 'trapdoor', 'pressure_plate', 'button', 'sign'].map((s) => `minecraft:oak_${s}`)
    expect(made([...oak, 'minecraft:stripped_oak_log'])).toEqual([
      'cutting minecraft:oak_log -> minecraft:stripped_oak_log x1 50',
      'cutting minecraft:stripped_oak_log -> minecraft:oak_planks x6 50',
      'cutting minecraft:oak_planks -> minecraft:oak_stairs x1 50',
      'cutting minecraft:oak_planks -> minecraft:oak_slab x2 50',
      'cutting minecraft:oak_planks -> minecraft:oak_fence x1 50',
      'cutting minecraft:oak_planks -> minecraft:oak_fence_gate x1 50',
      'cutting minecraft:oak_planks -> minecraft:oak_door x1 50',
      'cutting minecraft:oak_planks -> minecraft:oak_trapdoor x1 50',
      'cutting minecraft:oak_planks -> minecraft:oak_pressure_plate x1 50',
      'cutting minecraft:oak_planks -> minecraft:oak_button x1 50',
      'cutting minecraft:oak_planks -> minecraft:oak_sign x1 50',
    ])
    expect(made(['minecraft:stripped_oak_log'])).toEqual([])
    expect(made(['minecraft:stone'])).toEqual([])
  })

  it('[TP-RECIPE-RUNTIME] 名前に block を含む木は板材3個。樹皮と菌糸からは、板材から先を作らない', () => {
    expect(made(['minecraft:stripped_bamboo_block', 'minecraft:bamboo_planks'])).toEqual([
      'cutting minecraft:stripped_bamboo_block -> minecraft:bamboo_planks x3 50',
    ])
    expect(made(['minecraft:stripped_oak_wood', 'minecraft:oak_wood', 'minecraft:oak_planks', 'minecraft:oak_door'])).toEqual([
      'cutting minecraft:oak_wood -> minecraft:stripped_oak_wood x1 50',
      'cutting minecraft:stripped_oak_wood -> minecraft:oak_planks x6 50',
    ])
  })

  it('[TP-RECIPE-RUNTIME] stripped が前にも後にも付く名前と、板材の名前が違う木を読む', () => {
    expect(made(['a:big_stripped_fir_log', 'a:big_fir_log', 'a:fir_planks'])).toEqual([
      'cutting a:big_fir_log -> a:big_stripped_fir_log x1 50',
      'cutting a:big_stripped_fir_log -> a:fir_planks x6 50',
    ])
    expect(made(['a:fir_log_old_stripped', 'a:fir_log_old', 'a:fir_planks'])).toEqual([
      'cutting a:fir_log_old -> a:fir_log_old_stripped x1 50',
      'cutting a:fir_log_old_stripped -> a:fir_planks x6 50',
    ])
    expect(made(['ars_nouveau:stripped_blue_archwood_log', 'ars_nouveau:archwood_planks'])).toEqual([
      'cutting ars_nouveau:stripped_blue_archwood_log -> ars_nouveau:archwood_planks x6 50',
    ])
    expect(made(['ars_nouveau:stripped_blue_archwood', 'ars_nouveau:archwood_planks'])).toEqual([
      'cutting ars_nouveau:stripped_blue_archwood -> ars_nouveau:archwood_planks x6 50',
    ])
    expect(made(['botania:stripped_livingwood', 'botania:livingwood_planks', 'botania:livingwood_planks_slab', 'botania:livingwood_fence'])).toEqual([
      'cutting botania:stripped_livingwood -> botania:livingwood_planks x6 50',
      'cutting botania:livingwood_planks -> botania:livingwood_planks_slab x2 50',
      'cutting botania:livingwood_planks -> botania:livingwood_fence x1 50',
    ])
  })

  it('[TP-RECIPE-RUNTIME] 樹皮を剥いだものがない木は、タグを作って板材にする', () => {
    const { recipes, itemTags, recipeFiles } = runtimeRecipes({ modVersions: CREATE_6, items: new Set(['a:fir_log', 'a:fir_wood', 'a:fir_planks']) })
    const tag = 'create:runtime_generated/compat/a/fir'
    expect(recipes.map((r) => [r.tags, r.results[0].item])).toContainEqual([[tag], 'a:fir_planks'])
    expect(itemTags[tag]).toEqual({ replace: false, values: ['a:fir_log', 'a:fir_wood'] })
    expect(recipeFiles.recipe).toContain('create:cutting/runtime_generated/compat/create/tag_runtime_generated/compat/a/fir_to_fir_planks')
    expect(made(['a:fir_log'])).toEqual([])
  })

  it('[TP-RECIPE-RUNTIME] 樹皮を剥いだものがない木では、_ のない wood・数字の入った名前・bioshroom_block を使わない', () => {
    expect(made(['a:livingwood', 'a:livingwood_planks'])).toEqual([])
    expect(made(['a:fir2_log', 'a:fir2_planks'])).toEqual([])
    expect(made(['a:red_bioshroom_block', 'a:red_bioshroom_planks'])).toEqual([])
    expect(made(['a:red_bioshroom_stem', 'a:red_bioshroom_planks'])).toHaveLength(1)
  })

  it('[TP-RECIPE-RUNTIME] stripped_ の付く名前で、木の種類の終わりのあとに残りがあれば、剥いだ木とみなさない', () => {
    expect(made(['a:stripped_fir_log_slab', 'a:fir_log_slab', 'a:fir_planks'])).toEqual([])
  })

  it('[TP-RECIPE-RUNTIME] 本体のコンクリートパウダーを洗うとコンクリートになる。Mod のものは、同じ名前でも作らない', () => {
    expect(made(['minecraft:red_concrete_powder', 'minecraft:red_concrete', 'a:red_concrete_powder', 'a:red_concrete'])).toEqual([
      'splashing minecraft:red_concrete_powder -> minecraft:red_concrete x1 0',
    ])
  })

  it('[TP-RECIPE-RUNTIME] Create 6 より前と、Create がないときは作らない', () => {
    const items = ['minecraft:red_concrete_powder', 'minecraft:red_concrete']
    expect(made(items, { create: '1.21.1-6.0.10' })).toHaveLength(1)
    expect(made(items, { create: '0.5.1-f-build.1417+mc1.18.2' })).toEqual([])
    expect(made(items, {})).toEqual([])
  })

  it('[TP-RECIPE-RUNTIME] Compressor があれば、同じブロック 9 個を1つにするレシピと、戻すレシピを 8 段まで作る', () => {
    const recipes = runtimeRecipes({ modVersions: { compressor: '0.2.0' }, items: new Set() }).recipes
    const of = (id: string) => recipes.find((r) => r.id === id)!
    expect(recipes).toHaveLength(14 * 8 * 2)
    expect(of('compressor:compressed_dirt')).toMatchObject({ type: 'minecraft:crafting_shaped', items: ['minecraft:dirt'], results: [{ item: 'compressor:compressed_dirt', count: 1 }] })
    expect(of('compressor:octuple_compressed_dirt').items).toEqual(['compressor:septuple_compressed_dirt'])
    expect(of('compressor:compressed_dirt_sl')).toMatchObject({ type: 'minecraft:crafting_shapeless', results: [{ item: 'minecraft:dirt', count: 9 }] })
    expect(runtimeRecipes({ modVersions: {}, items: new Set() }).recipes).toEqual([])
  })

  it('[TP-RECIPE-RUNTIME] Modpack を読むと、jar にある物から作ったレシピがレシピの一覧に入る', async () => {
    const model = (name: string) => [`assets/a/models/item/${name}.json`, '{}'] as const
    const jar = (version: string) =>
      fakeJar({ neoforgeMods: [{ modId: 'create', version }], files: Object.fromEntries(['stripped_fir_log', 'fir_log'].map(model)) })
    const load = async (version: string) => {
      const pack = await new ModpackLoader(new MemoryFileSource([['mods/create.jar', jar(version)]])).load()
      return (await pack.recipeBook()).recipes.map((r) => r.id)
    }
    expect(await load('6.0.10')).toEqual(['create:cutting/runtime_generated/compat/a/fir_log_to_stripped_fir_log'])
    expect(await load('0.5.1')).toEqual([])
  })
})
