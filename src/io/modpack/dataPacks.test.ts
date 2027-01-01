// データパック（docs/create-throughput.md の TP-RECIPE-DATAPACKS。#334）
import { describe, expect, it } from 'vitest'
import { strToU8, zipSync } from 'fflate'
import { fakeJar } from '../../../tests/fixtures/fakeJar'
import { fakeClientJar } from '../../../tests/fixtures/fakeGameFolder'
import { nbt, type NbtTag } from '../../domain/nbt'
import { MemoryFileSource } from '../memoryFileSource'
import { serializeNbtFile } from '../nbt'
import {
  findOpenLoaderPacks,
  findWorldDataPacks,
  kubejsDataIndex,
  listWorlds,
  openLoaderSupport,
  orderDataPacks,
  readDataFolder,
  readLevelDataPacks,
  walkFiles,
  type DataPackLocation,
} from './dataPacks'
import { ModpackLoader } from './modpackLoader'

const json = (v: unknown) => strToU8(JSON.stringify(v))
const milling = (item: string, time: number) => json({ type: 'create:milling', ingredients: [{ item }], processingTime: time })
const META = json({ pack: { pack_format: 9, description: 'x' } })

/** level.dat（Data.DataPacks の Enabled・Disabled だけ） */
async function levelDat(enabled: string[], disabled: string[] = []): Promise<Uint8Array> {
  const list = (ids: string[]) => nbt.list('string', ids.map((id) => nbt.string(id)))
  const packs = nbt.compound({ Enabled: list(enabled), Disabled: list(disabled) })
  return serializeNbtFile({ name: '', root: nbt.compound({ Data: nbt.compound({ DataPacks: packs }) }) })
}

const at = (id: string, origin: DataPackLocation['origin'] = 'world', zip = false): DataPackLocation => ({
  id,
  path: origin === 'openloader' ? id.slice('openloader/'.length) : id,
  zip,
  origin,
})

describe('データパックを探す', () => {
  it('[TP-RECIPE-DATAPACKS] saves/ の下のフォルダがワールド。datapacks/ の .zip と pack.mcmeta のあるフォルダがパック', async () => {
    const source = new MemoryFileSource([
      ['saves/W/level.dat', new Uint8Array()],
      ['saves/A/datapacks/b.zip', new Uint8Array()],
      ['saves/A/datapacks/a/pack.mcmeta', META],
      ['saves/A/datapacks/nometa/data/x/recipes/a.json', json({})],
      ['saves/A/datapacks/readme.txt', strToU8('x')],
      ['saves/note.txt', strToU8('x')],
    ])
    expect(await listWorlds(source)).toEqual(['A', 'W'])
    expect(await listWorlds(new MemoryFileSource([]))).toEqual([])
    expect(await findWorldDataPacks(source, 'A')).toEqual([
      { id: 'file/a', path: 'saves/A/datapacks/a', zip: false, origin: 'world' },
      { id: 'file/b.zip', path: 'saves/A/datapacks/b.zip', zip: true, origin: 'world' },
    ])
    expect(await findWorldDataPacks(source, 'W')).toEqual([])
  })

  it('[TP-RECIPE-DATAPACKS] OpenLoader は datapacks/ と config/openloader/packs/ をたどる。data・assets の中には入らない', async () => {
    const source = new MemoryFileSource([
      ['datapacks/one/pack.mcmeta', META],
      ['datapacks/one/data/x/recipes/a.json', json({})],
      ['datapacks/nodata/pack.mcmeta', META],
      ['datapacks/group/two.ZIP', new Uint8Array()],
      ['datapacks/group/three.jar', new Uint8Array()],
      ['datapacks/group/other.txt', new Uint8Array()],
      ['datapacks/data/hidden.zip', new Uint8Array()],
      ['datapacks/assets/hidden.zip', new Uint8Array()],
      ['config/openloader/packs/four.zip', new Uint8Array()],
    ])
    expect((await findOpenLoaderPacks(source, '1.21.1')).packs.map((p) => [p.id, p.zip])).toEqual([
      ['openloader/datapacks/group/three.jar', true],
      ['openloader/datapacks/group/two.ZIP', true],
      ['openloader/datapacks/one', false],
      ['openloader/config/openloader/packs/four.zip', true],
    ])
    expect(await findOpenLoaderPacks(new MemoryFileSource([]), '1.21.1')).toEqual({ packs: [], skipped: [] })
  })

  it('[TP-RECIPE-DATAPACKS] 1.18.2 の OpenLoader は config/openloader/data/ のすぐ下だけを見る。ID は data/<名前>（#376）', async () => {
    const source = new MemoryFileSource([
      ['config/openloader/data/a/pack.mcmeta', META],
      ['config/openloader/data/group/b/pack.mcmeta', META],
      ['config/openloader/data/C.JAR', new Uint8Array()],
      ['config/openloader/data/note.txt', new Uint8Array()],
      ['datapacks/d/pack.mcmeta', META],
    ])
    expect(await findOpenLoaderPacks(source, '1.18.2')).toEqual({
      packs: [
        { id: 'data/C.JAR', path: 'config/openloader/data/C.JAR', zip: true, origin: 'openloader' },
        { id: 'data/a', path: 'config/openloader/data/a', zip: false, origin: 'openloader' },
      ],
      skipped: [],
    })
  })

  it('[TP-RECIPE-DATAPACKS] OpenLoader の設定：使わない・datapacks/ を見ない・追加の場所。フォルダの外の場所は読まない（#376）', async () => {
    const ids = async (minecraft: string, options: unknown) => {
      const source = new MemoryFileSource([
        [`config/openloader/${minecraft === '1.18.2' ? 'advanced_options' : 'options'}.json`, typeof options === 'string' ? strToU8(options) : json(options)],
        ['config/openloader/data/a.zip', new Uint8Array()],
        ['config/openloader/packs/a.zip', new Uint8Array()],
        ['datapacks/d.zip', new Uint8Array()],
        ['extra/e.zip', new Uint8Array()],
      ])
      const { packs, skipped } = await findOpenLoaderPacks(source, minecraft)
      return [...packs.map((p) => p.id), ...skipped]
    }
    expect(await ids('1.18.2', { dataPacks: { enabled: false } })).toEqual([])
    expect(await ids('1.18.2', { dataPacks: { additionalFolders: ['./extra', 'C:\\packs'] } })).toEqual(['data/a.zip', 'data/e.zip', 'OpenLoader の追加の場所「C:\\packs」（Modpack のフォルダの外）'])
    expect(await ids('1.18.2', 'こわれた')).toEqual(['data/a.zip'])
    expect(await ids('1.21.1', { load_data_packs: { value: false } })).toEqual([])
    expect(await ids('1.21.1', { load_datapacks_dir: { value: false }, additional_locations: { value: ['extra/e.zip', 'extra/none.zip', '../other', 3] } })).toEqual([
      'openloader/extra/e.zip',
      'openloader/config/openloader/packs/a.zip',
      'OpenLoader の追加の場所「../other」（Modpack のフォルダの外）',
    ])
  })

  it('[TP-RECIPE-DATAPACKS] OpenLoader のフォルダを読むのは Minecraft 1.21.1 と、Forge の 1.20.1、Fabric の 1.18.2 のときだけ', () => {
    const mod = { modId: 'openloader', name: 'OpenLoader', version: '19.0.0', jar: 'o.jar' }
    expect(openLoaderSupport([], '1.21.1')).toEqual({ read: false, note: null })
    expect(openLoaderSupport([mod], '1.21.1')).toEqual({ read: true, note: null })
    expect(openLoaderSupport([{ ...mod, loader: 'fabric' }], '1.18.2')).toEqual({ read: true, note: null })
    expect(openLoaderSupport([{ ...mod, loader: 'forge' }], '1.18.2').read).toBe(false)
    expect(openLoaderSupport([{ ...mod, loader: 'forge' }], '1.20.1')).toEqual({ read: true, note: null })
    expect(openLoaderSupport([{ ...mod, loader: 'fabric' }], '1.20.1').note).toBe('OpenLoader 19.0.0（Minecraft 1.20.1）のフォルダは読まない（調べたのは 1.21.1 と、Forge の 1.20.1、Fabric の 1.18.2 のもの）')
    expect(openLoaderSupport([{ ...mod, version: null }], null).note).toBe(
      'OpenLoader（Minecraft の版が分からない）のフォルダは読まない（調べたのは 1.21.1 と、Forge の 1.20.1、Fabric の 1.18.2 のもの）',
    )
  })
})

describe('データパックの順', () => {
  it('[TP-RECIPE-DATAPACKS] 1.20.1 の新しいパックは、ワールドと OpenLoader を分けずに ID の順（#494）', () => {
    const found = [at('file/w'), at('data/b.zip', 'openloader'), at('data/C.JAR', 'openloader')]
    const ids = (minecraft: string) => orderDataPacks(found, null, false, minecraft).packs.map((p) => p.id)
    expect(ids('1.20.1')).toEqual(['data/C.JAR', 'data/b.zip', 'file/w'])
    expect(ids('1.18.2')).toEqual(['file/w', 'data/C.JAR', 'data/b.zip'])
  })

  it('[TP-RECIPE-DATAPACKS] level.dat の使うパックの順。新しいパックはそのあとに、ワールド → OpenLoader の順で、それぞれ ID の順', () => {
    const found = [at('file/b'), at('file/a'), at('file/c'), at('openloader/datapacks/z', 'openloader'), at('openloader/datapacks/y', 'openloader')]
    // OpenLoader の ID はゲームでは絶対パス（Windows は \）
    const level = { enabled: ['vanilla', 'file/c', 'openloader/E:\\pack\\datapacks\\z', 'file/missing'], disabled: ['file/b'] }
    expect(orderDataPacks(found, level)).toEqual({
      packs: [at('file/c'), at('openloader/datapacks/z', 'openloader'), at('file/a'), at('openloader/datapacks/y', 'openloader')],
      skipped: ['file/b（level.dat で使わないパック）'],
      belowMods: 0,
    })
    // level.dat がなければ、どれも新しいパック
    expect(orderDataPacks(found, null).packs.map((p) => p.id)).toEqual([
      'file/a',
      'file/b',
      'file/c',
      'openloader/datapacks/y',
      'openloader/datapacks/z',
    ])
    // OpenLoader のパックは使わないパックに書いてあっても外さない。ほかのパックの ID には合わない
    const ol = at('openloader/datapacks/y', 'openloader')
    expect(orderDataPacks([ol], { enabled: ['file/datapacks/y'], disabled: ['openloader/x/datapacks/y'] }).packs).toEqual([ol])
  })

  it('[TP-RECIPE-DATAPACKS] Fabric は、level.dat の並びで Fabric Mods より前のパックを Mod の jar より下にする。並びになければ、どれも下', () => {
    const found = [at('file/a'), at('file/b'), at('file/new')]
    const level = { enabled: ['vanilla', 'file/b', 'Fabric Mods', 'file/a'], disabled: [] }
    const ordered = orderDataPacks(found, level, true)
    expect(ordered.packs.map((p) => p.id)).toEqual(['file/b', 'file/a', 'file/new'])
    expect(ordered.belowMods).toBe(1)
    expect(orderDataPacks(found, null, true).belowMods).toBe(3)
    expect(orderDataPacks(found, level, false).belowMods).toBe(0)
    // 新しいワールドの OpenLoader のパックは、Mod の jar より上（#376）
    const added = orderDataPacks([at('data/o', 'openloader'), ...found], null, true)
    expect([added.packs.map((p) => p.id), added.belowMods]).toEqual([['file/a', 'file/b', 'file/new', 'data/o'], 3])
    expect(orderDataPacks([at('data/o', 'openloader')], { enabled: ['data/o', 'Fabric Mods'], disabled: [] }, true).belowMods).toBe(1)
  })

  it('[TP-RECIPE-DATAPACKS] Fabric の新しいワールドでは、データパックの replace と同じ ID のレシピより、Mod の jar のものが上', async () => {
    const milling = (result: string) => JSON.stringify({ type: 'create:milling', ingredients: [{ item: 'a:b' }], results: [{ item: result }] })
    const load = async (loader: Record<string, unknown>) => {
      const jar = fakeJar({ ...loader, files: { ...(loader.files as Record<string, string>), 'data/a/recipes/x.json': milling('a:jar'), 'data/a/tags/items/t.json': JSON.stringify({ values: ['a:jar'] }) } })
      const pack = 'saves/w/datapacks/p'
      const source = new MemoryFileSource([
        ['mods/a.jar', jar],
        [`${pack}/pack.mcmeta`, strToU8('{}')],
        [`${pack}/data/a/recipes/x.json`, strToU8(milling('a:pack'))],
        [`${pack}/data/a/tags/items/t.json`, strToU8(JSON.stringify({ replace: true, values: ['a:pack'] }))],
      ])
      const book = await (await new ModpackLoader(source, { world: 'w' }).load()).recipeBook()
      return [book.recipes[0]?.results[0]?.item, book.itemTags['a:t']]
    }
    expect(await load({ files: { 'fabric.mod.json': JSON.stringify({ id: 'a', version: '1' }) } })).toEqual(['a:jar', ['a:pack', 'a:jar']])
    expect(await load({ forgeMods: [{ modId: 'a', displayName: 'A' }] })).toEqual(['a:pack', ['a:pack']])
  })

  it('[TP-RECIPE-DATAPACKS] kubejs/data は、1.21 では最後の zip のパックのすぐ後、ほかの版ではいちばん上', () => {
    const packs = [{ zip: false }, { zip: true }, { zip: false }]
    expect(kubejsDataIndex(packs, '1.21.1')).toBe(2)
    expect(kubejsDataIndex([{ zip: false }], '1.21.1')).toBe(1)
    expect(kubejsDataIndex(packs, '1.18.2')).toBe(3)
    expect(kubejsDataIndex(packs, null)).toBe(3)
  })

  it('level.dat の DataPacks を読む。ファイル・項目がなければ null', async () => {
    const source = new MemoryFileSource([
      ['saves/A/level.dat', await levelDat(['vanilla', 'file/a'], ['file/b'])],
      ['saves/B/level.dat', await serializeNbtFile({ name: '', root: nbt.compound({ Data: nbt.compound() }) })],
      ['saves/C/level.dat', await serializeNbtFile({ name: '', root: nbt.compound({ Data: nbt.compound({ DataPacks: nbt.compound({ Enabled: nbt.int(1) as NbtTag }) }) }) })],
      ['saves/D/level.dat', await serializeNbtFile({ name: '', root: nbt.compound({ Data: nbt.int(1) }) })],
    ])
    expect(await readLevelDataPacks(source, 'A')).toEqual({ enabled: ['vanilla', 'file/a'], disabled: ['file/b'] })
    expect(await readLevelDataPacks(source, 'B')).toBeNull()
    expect(await readLevelDataPacks(source, 'C')).toEqual({ enabled: [], disabled: [] })
    expect(await readLevelDataPacks(source, 'D')).toBeNull()
    expect(await readLevelDataPacks(source, 'E')).toBeNull()
  })
})

describe('フォルダのデータを読む', () => {
  it('data/ のレシピとタグを読む。読めないファイルは problems に書いて続ける', async () => {
    const source = new MemoryFileSource([
      ['p/data/x/recipes/milling/a.json', milling('minecraft:wheat', 100)],
      ['p/data/x/recipes/shaped.json', json({ type: 'minecraft:crafting_shaped' })],
      ['p/data/x/recipes/broken.json', strToU8('{ not json')],
      ['p/data/c/tags/items/grain.json', json({ values: ['minecraft:wheat'] })],
      ['p/data/c/tags/blocks/soft.json', json({ values: ['minecraft:dirt'] })],
      ['p/data/c/tags/fluids/hot.json', json({ values: ['minecraft:lava'] })],
      ['p/data/x/enchantment/keen.json', json({ max_level: 4 })],
    ])
    const data = await readDataFolder(source, 'p')
    expect(data.recipes.map((r) => r.id)).toEqual(['x:milling/a'])
    expect(data.recipeFiles.recipes.sort()).toEqual(['x:milling/a', 'x:shaped'])
    expect(data.itemTags['c:grain']?.values).toEqual(['minecraft:wheat'])
    expect(data.blockTags['c:soft']?.values).toEqual(['minecraft:dirt'])
    expect(data.fluidTags['c:hot']?.values).toEqual(['minecraft:lava'])
    expect(data.itemData.enchantments).toEqual({ 'x:keen': 4 })
    expect(data.problems).toHaveLength(1)
    expect(data.problems[0]).toContain('p/data/x/recipes/broken.json')
  })

  it('フォルダがなければ何もしない。ほかの読めないエラーは投げる', async () => {
    const seen: string[] = []
    await walkFiles(new MemoryFileSource([]), 'none', async (p) => void seen.push(p), [])
    expect(seen).toEqual([])
    const broken = new MemoryFileSource([])
    broken.list = async () => {
      throw new Error('壊れている')
    }
    await expect(walkFiles(broken, 'x', async () => {}, [])).rejects.toThrow('壊れている')
    await expect(listWorlds(broken)).rejects.toThrow('壊れている')
    broken.read = async () => {
      throw new Error('読めない')
    }
    await expect(readLevelDataPacks(broken, 'A')).rejects.toThrow('読めない')
  })
})

describe('ModpackLoader（データパック。#334）', () => {
  const createJar = () =>
    fakeJar({
      forgeMods: [{ modId: 'create', displayName: 'Create' }],
      files: { 'data/create/recipes/milling/wheat.json': milling('minecraft:wheat', 150) },
    })

  it('[TP-RECIPE-DATAPACKS] ワールドを選ばなければ、ワールドのデータパックは読まない', async () => {
    const source = new MemoryFileSource([
      ['mods/create.jar', createJar()],
      ['saves/A/datapacks/p/pack.mcmeta', META],
      ['saves/A/datapacks/p/data/create/recipes/milling/wheat.json', milling('minecraft:wheat', 50)],
    ])
    const pack = await new ModpackLoader(source).load()
    expect(pack.worlds).toEqual(['A'])
    expect(pack.world).toBeNull()
    const book = await pack.recipeBook()
    expect(book.recipes.map((r) => [r.id, r.duration])).toEqual([['create:milling/wheat', 150]])
    expect(book.dataPacks).toEqual({ world: null, worlds: 1, packs: [], skipped: [] })
  })

  it('[TP-RECIPE-DATAPACKS] 選んだワールドのデータパックは jar より優先し、level.dat の順に重ねる。zip のパックも読む', async () => {
    const zip = zipSync({
      'pack.mcmeta': META,
      'data/create/recipes/milling/wheat.json': milling('minecraft:wheat', 20),
      'data/c/tags/items/grain.json': json({ values: ['minecraft:rice'] }),
      'data/x/enchantment/keen.json': json({ max_level: 2 }),
      'data/neoforge/data_maps/item/furnace_fuels.json': json({ values: { 'minecraft:stick': { burn_time: 100 } } }),
    })
    const source = new MemoryFileSource([
      ['mods/create.jar', createJar()],
      ['saves/A/level.dat', await levelDat(['vanilla', 'file/z.zip', 'file/p'], ['file/off'])],
      ['saves/A/datapacks/p/pack.mcmeta', META],
      ['saves/A/datapacks/p/data/create/recipes/milling/wheat.json', milling('minecraft:wheat', 50)],
      ['saves/A/datapacks/p/data/x/recipes/milling/bone.json', milling('minecraft:bone', 60)],
      ['saves/A/datapacks/p/data/x/enchantment/keen.json', json({ max_level: 6 })],
      ['saves/A/datapacks/z.zip', zip],
      ['saves/A/datapacks/off/pack.mcmeta', META],
      ['saves/A/datapacks/nometa.zip', zipSync({ 'data/x/recipes/a.json': json({}) })],
    ])
    const pack = await new ModpackLoader(source, { world: 'A' }).load()
    expect(pack.world).toBe('A')
    expect(pack.dataPacks).toEqual(['file/z.zip', 'file/p'])
    const book = await pack.recipeBook()
    expect(book.recipes.map((r) => [r.id, r.duration]).sort()).toEqual([
      ['create:milling/wheat', 50],
      ['x:milling/bone', 60],
    ])
    expect(book.itemTags['c:grain']).toEqual(['minecraft:rice'])
    // エンチャントと NeoForge の物の data map も読む（#333）。p は z.zip より上
    expect(book.itemData?.enchantments).toEqual({ 'x:keen': 6 })
    expect(book.itemData?.dataMaps['neoforge:furnace_fuels']).toHaveLength(1)
    expect(book.dataPacks).toEqual({
      world: 'A',
      worlds: 1,
      packs: ['file/z.zip', 'file/p'],
      skipped: ['file/off（level.dat で使わないパック）', 'file/nometa.zip（pack.mcmeta がない）'],
    })
    expect(pack.problems).toEqual([])
  })

  it('[TP-RECIPE-DATAPACKS] ないワールド・読めない level.dat・読めない zip は、知らせて続ける', async () => {
    const source = new MemoryFileSource([
      ['mods/create.jar', createJar()],
      ['saves/A/level.dat', strToU8('not nbt')],
      ['saves/A/datapacks/bad.zip', strToU8('not zip')],
    ])
    const missing = await new ModpackLoader(source, { world: 'B' }).load()
    expect(missing.world).toBeNull()
    expect((await missing.recipeBook()).dataPacks?.skipped).toEqual(['ワールド「B」が saves/ にない'])
    const pack = await new ModpackLoader(source, { world: 'A' }).load()
    expect(pack.problems.map((p) => p.jar)).toEqual(['saves/A/level.dat', 'saves/A/datapacks/bad.zip'])
  })

  it('[TP-RECIPE-DATAPACKS] 1.21.1 の OpenLoader のフォルダを読む。kubejs/data は最後の zip のパックのすぐ後', async () => {
    const source = new MemoryFileSource([
      ['versions/1.21.1/1.21.1.jar', fakeClientJar()],
      ['mods/create.jar', createJar()],
      ['mods/openloader.jar', fakeJar({ forgeMods: [{ modId: 'openloader', displayName: 'OpenLoader', version: '21.1.5' }] })],
      ['mods/kubejs.jar', fakeJar({ forgeMods: [{ modId: 'kubejs', displayName: 'KubeJS' }] })],
      ['datapacks/early.zip', zipSync({ 'pack.mcmeta': META, 'data/create/recipe/milling/wheat.json': milling('minecraft:wheat', 10) })],
      ['datapacks/late/pack.mcmeta', META],
      ['datapacks/late/data/create/recipe/milling/bone.json', milling('minecraft:bone', 30)],
      ['datapacks/nodata.zip', zipSync({ 'pack.mcmeta': META })],
      ['kubejs/data/create/recipe/milling/wheat.json', milling('minecraft:wheat', 70)],
      ['kubejs/data/create/recipe/milling/bone.json', milling('minecraft:bone', 80)],
    ])
    const pack = await new ModpackLoader(source).load()
    expect(pack.dataPacks).toEqual(['openloader/datapacks/early.zip', 'openloader/datapacks/late'])
    const book = await pack.recipeBook()
    // kubejs/data は early.zip より上、late より下
    expect(book.recipes.map((r) => [r.id, r.duration]).sort()).toEqual([
      ['create:milling/bone', 30],
      ['create:milling/wheat', 70],
    ])
    expect(book.dataPacks?.skipped).toEqual(['openloader/datapacks/nodata.zip（data/ がない）'])
    expect(book.order?.ids).toEqual(expect.arrayContaining(['create:milling/wheat', 'create:milling/bone']))
  })
})
