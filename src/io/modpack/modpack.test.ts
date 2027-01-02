import { describe, expect, it } from 'vitest'
import { ResourceLocation } from '../../domain/resourceLocation'
import { jarKeyPrefix } from './indexedDbJarCache'
import type { JarSummary } from './jarScanner'
import { Modpack, modpackItemData, recipeOrderInfo } from './modpack'
import { MemoryFileSource } from '../memoryFileSource'
import type { ProcessingRecipe } from './recipes'

function recipe(id: string, duration: number): ProcessingRecipe {
  return { id, type: 'create:milling', items: ['minecraft:wheat'], tags: [], duration, results: [] }
}

function summary(jar: string, partial: Partial<JarSummary>): JarSummary {
  return { jar, mods: [], namespaces: [], lang: { ja_jp: {}, en_us: {} }, blockStates: {}, problems: [], assets: [], recipes: [], itemTags: {}, fluidTags: {}, blockTags: {}, ...partial }
}

describe('recipeOrderInfo（TP-RECIPE-ORDER。#324）', () => {
  const vanilla = (version: string | null, recipeFiles?: JarSummary['recipeFiles']) => ({
    status: { kind: 'found' as const, version: version ?? '', where: 'Modpack', jarPath: 'v.jar', jaJp: false },
    assets: { version: version ?? '', source: new MemoryFileSource([]), jarPath: 'v.jar', summary: summary('v.jar', recipeFiles ? { recipeFiles } : {}), jaJp: {} },
  })
  const kubejs = { modId: 'kubejs', name: 'KubeJS', version: '1', jar: 'kubejs.jar' }
  const files = (recipes: string[], recipe: string[] = []) => ({ recipes, recipe })

  it('本体の jar・jar・kubejs/data のレシピのファイルの ID を、版のフォルダだけ、同じ ID は1つに数える。KubeJS の有無', () => {
    const jars = [summary('a.jar', { recipeFiles: files(['a:x', 'minecraft:stone'], ['a:new']), mods: [kubejs] }), summary('old.jar', {})]
    expect(recipeOrderInfo(vanilla('1.18.2', files(['minecraft:stone', 'minecraft:planks'])), jars, files(['kubejs:k', 'a:x']))).toEqual({
      minecraft: '1.18.2',
      kubejs: true,
      files: 4,
      ids: ['minecraft:stone', 'minecraft:planks', 'a:x', 'kubejs:k'],
    })
    expect(recipeOrderInfo(vanilla('1.21.1', files([], ['minecraft:stone'])), jars, undefined)).toEqual({ minecraft: '1.21.1', kubejs: true, files: 2, ids: ['minecraft:stone', 'a:new'] })
    expect(recipeOrderInfo(vanilla('2.0', files([], ['minecraft:stone'])), [], undefined).files).toBe(1)
  })

  it('版が分からなければ両方のフォルダを数える。本体の jar を読めていなければ数は null', () => {
    const missing = { status: { kind: 'missing' as const, version: '1.18.2' }, assets: null }
    expect(recipeOrderInfo(missing, [], undefined)).toEqual({ minecraft: '1.18.2', kubejs: false, files: null })
    expect(recipeOrderInfo(null, [], undefined)).toEqual({ minecraft: null, kubejs: false, files: null })
    const unknown = { ...vanilla(null, files(['a:x'], ['a:y'])), status: { kind: 'missing' as const, version: null } }
    expect(recipeOrderInfo(unknown, [], undefined)).toEqual({ minecraft: null, kubejs: false, files: 2, ids: ['a:y', 'a:x'] })
  })
})

describe('Modpack', () => {
  it('後の jar の表示名を優先し、item の名前でも探す', () => {
    const pack = new Modpack(
      [
        summary('a.jar', { namespaces: ['x'], lang: { ja_jp: { 'block.x.a': '前', 'item.x.b': 'アイテムB' }, en_us: {} } }),
        summary('b.jar', { namespaces: ['x', 'y'], lang: { ja_jp: { 'block.x.a': '後' }, en_us: {} } }),
      ],
      null,
    )
    expect(pack.displayName(ResourceLocation.parse('x:a'), 'ja_jp')).toBe('後')
    expect(pack.displayName(ResourceLocation.parse('x:b'), 'ja_jp')).toBe('アイテムB')
    expect(pack.namespaces).toEqual(['x', 'y'])
  })

  it('[CM-STRUCTURE] 上下にも向くブロックを、ブロック状態の定義の facing から見分ける。定義がなければ false', () => {
    const blockStates = {
      'x:six': { variants: { 'facing=north': { model: 'm' }, 'facing=up': { model: 'm' } } },
      'x:later': { variants: { 'extended=true,facing=down': { model: 'm' } } },
      'x:parts': { multipart: [{ when: { facing: 'north|up' }, apply: { model: 'm' } }] },
      'x:four': { variants: { 'facing=north': { model: 'm:up' }, 'facing=south': { model: 'm:down' } } },
      'x:other': { variants: { 'horizontal_facing=up': { model: 'm' }, 'up=true': { model: 'm' } } },
    }
    const pack = new Modpack([summary('a.jar', { blockStates })], null)
    expect(['x:six', 'x:later', 'x:parts', 'x:four', 'x:other', 'x:none'].map((id) => pack.facesVertically(id))).toEqual([true, true, true, false, false, false])
  })

  it('jar の中の問題を problems に入れる。source がなければ config は null', async () => {
    const pack = new Modpack([summary('a.jar', { problems: ['p1'] })], null, [{ jar: 'z.jar', message: 'm' }])
    expect(pack.problems).toEqual([
      { jar: 'z.jar', message: 'm' },
      { jar: 'a.jar', message: 'p1' },
    ])
    expect(await pack.config('config/a.toml')).toBeNull()
    expect(await pack.list('saves/')).toEqual([])
  })

  it('list でフォルダの中を名前順に返す。フォルダがなければ空の配列', async () => {
    const enc = new TextEncoder()
    const source = new MemoryFileSource([
      ['saves/b/serverconfig/create-server.toml', enc.encode('x')],
      ['saves/a/level.dat', enc.encode('')],
      ['saves/readme.txt', enc.encode('')],
    ])
    const pack = new Modpack([], source)
    expect(await pack.list('saves/')).toEqual(['a/', 'b/', 'readme.txt'])
    expect(await pack.list('saves/b/serverconfig')).toEqual(['create-server.toml'])
    expect(await pack.list('config/')).toEqual([])
  })

  it('レシピを ID でまとめ、後の jar、さらに kubejs/data/ のものを優先する', async () => {
    const pack = new Modpack(
      [
        summary('a.jar', { recipes: [recipe('create:milling/wheat', 100), recipe('create:milling/a', 50)] }),
        summary('b.jar', { recipes: [recipe('create:milling/wheat', 200), recipe('create:milling/b', 60)] }),
      ],
      null,
      [],
      [],
      [],
      null,
      null,
      {},
      { recipes: [recipe('create:milling/a', 10), recipe('kubejs:milling/c', 70)], scriptsChangeRecipes: true, itemTags: {} },
    )
    const book = await pack.recipeBook()
    expect(Object.fromEntries(book.recipes.map((r) => [r.id, r.duration]))).toEqual({
      'create:milling/wheat': 200,
      'create:milling/a': 10,
      'create:milling/b': 60,
      'kubejs:milling/c': 70,
    })
    expect(book.scriptsChangeRecipes).toBe(true)
  })

  it('[TP-RECIPE-SOURCES] Minecraft 本体の jar のレシピ（扇風機の料理のレシピ。#235）も使い、同じ ID なら Mod の jar を優先する', async () => {
    const cooking = (id: string, result: string): ProcessingRecipe => ({
      id,
      type: 'minecraft:smelting',
      items: ['minecraft:raw_copper'],
      tags: [],
      duration: 0,
      results: [{ item: result, count: 1, chance: 1 }],
    })
    const vanilla = summary('client.jar', {
      recipes: [cooking('minecraft:copper_ingot', 'minecraft:copper_ingot'), cooking('minecraft:glass', 'minecraft:glass')],
    })
    const pack = new Modpack(
      [summary('a.jar', { recipes: [cooking('minecraft:glass', 'minecraft:tinted_glass')] })],
      null,
      [],
      [],
      [],
      {
        status: { kind: 'found', version: '1.18.2', where: 'Modpack', jarPath: 'versions/1.18.2/1.18.2.jar', jaJp: false },
        assets: { version: '1.18.2', source: new MemoryFileSource([]), jarPath: 'versions/1.18.2/1.18.2.jar', summary: vanilla, jaJp: {} },
      },
    )
    const book = await pack.recipeBook()
    expect(Object.fromEntries(book.recipes.map((r) => [r.id, r.results[0]?.item]))).toEqual({
      'minecraft:copper_ingot': 'minecraft:copper_ingot',
      'minecraft:glass': 'minecraft:tinted_glass',
    })
  })

  it('KubeJS のレシピがなければ jar のレシピだけで、スクリプトはレシピを変えていない扱い', async () => {
    const pack = new Modpack([summary('a.jar', { recipes: [recipe('create:milling/wheat', 100)] })], null)
    expect(await pack.recipeBook()).toEqual({
      recipes: [recipe('create:milling/wheat', 100)],
      scriptsChangeRecipes: false,
      itemTags: {},
      fluidTags: {},
      blockTags: {},
      itemData: { enchantments: {}, dataMaps: {} },
      tagOwners: [],
      order: { minecraft: null, kubejs: false, files: null },
    })
  })

  it('アイテムのタグを Minecraft 本体 → jar の順 → kubejs/data/ の順にまとめ、入れ子のタグを平らにする', async () => {
    const vanilla = summary('client.jar', {
      itemTags: { 'minecraft:logs': { replace: false, values: ['minecraft:oak_log', '#minecraft:birch_logs'] }, 'minecraft:birch_logs': { replace: false, values: ['minecraft:birch_log'] } },
    })
    const pack = new Modpack(
      [
        summary('a.jar', {
          itemTags: {
            'forge:ores/iron': { replace: false, values: ['minecraft:iron_ore'] },
            'forge:ores': { replace: false, values: ['#forge:ores/iron', '#forge:ores/unknown'] },
            'minecraft:logs': { replace: false, values: ['a:log'] },
          },
        }),
        summary('b.jar', { itemTags: { 'forge:ores/iron': { replace: false, values: ['b:iron_ore'] } } }),
      ],
      null,
      [],
      [],
      [],
      {
        status: { kind: 'found', version: '1.20.1', where: 'Modpack', jarPath: 'versions/1.20.1/1.20.1.jar', jaJp: false },
        assets: { version: '1.20.1', source: new MemoryFileSource([]), jarPath: 'versions/1.20.1/1.20.1.jar', summary: vanilla, jaJp: {} },
      },
      null,
      {},
      { recipes: [], scriptsChangeRecipes: false, itemTags: { 'forge:ores/iron': { replace: true, values: ['kubejs:iron_ore'] } } },
    )
    const { itemTags } = await pack.recipeBook()
    expect(itemTags['minecraft:logs']).toEqual(['minecraft:oak_log', 'minecraft:birch_log', 'a:log'])
    expect(itemTags['forge:ores/iron']).toEqual(['kubejs:iron_ore'])
    expect(itemTags['forge:ores']).toEqual(['kubejs:iron_ore'])
  })

  it('[TP-RECIPE-SLICE-DICE] 1.20.1 に Create Slice & Dice があれば、調理鍋のレシピからミキサーのレシピを作り、設定に従う（#494）', async () => {
    const recipe = (type: string, id: string) => ({ id, type, items: [], tags: [], duration: 1, results: [], ingredients: [] })
    const book = (version: string, configs?: Record<string, string>) => {
      const client = summary('client.jar', {})
      const pack = new Modpack(
        [summary('s.jar', { mods: [{ jar: 's.jar', modId: 'sliceanddice', name: 'S', version: '3.6.0' }], recipes: [recipe('farmersdelight:cooking', 'a:x'), recipe('farmersdelight:cutting', 'a:y')].map((r) => ({ ...r, results: [{ item: 'minecraft:stone', count: 1, chance: 1 }] })) })],
        null,
        [],
        [],
        [],
        {
          status: { kind: 'found', version, where: 'Modpack', jarPath: 'c.jar', jaJp: false },
          assets: { version, source: new MemoryFileSource([]), jarPath: 'c.jar', summary: client, jaJp: {} },
          ...(configs ? { configs } : {}),
        },
      )
      return pack.recipeBook()
    }
    const made = await book('1.20.1')
    expect(made.recipes.map((r) => r.id)).toEqual(['a:x', 'a:y', 'sliceanddice:cooking/a/x_0'])
    expect(made.order?.reindexed).toBe(2)
    expect((await book('1.20.1', { 'config/sliceanddice-common.toml': '[basin_cooking]\nenabled = false' })).recipes).toHaveLength(2)
    const other = await book('1.18.2')
    expect([other.recipes.length, other.order?.reindexed]).toEqual([2, undefined])
  })

  it('液体のタグを Minecraft 本体 → jar の順にまとめ、入れ子のタグを平らにする（#284）', async () => {
    const vanilla = summary('client.jar', { fluidTags: { 'minecraft:water': { replace: false, values: ['minecraft:water', 'minecraft:flowing_water'] } } })
    const pack = new Modpack(
      [
        summary('a.jar', { fluidTags: { 'minecraft:water': { replace: false, values: ['create:honey'] } } }),
        summary('b.jar', { fluidTags: { 'c:water': { replace: false, values: ['#minecraft:water'] } } }),
      ],
      null,
      [],
      [],
      [],
      {
        status: { kind: 'found', version: '1.18.2', where: 'Modpack', jarPath: 'versions/1.18.2/1.18.2.jar', jaJp: false },
        assets: { version: '1.18.2', source: new MemoryFileSource([]), jarPath: 'versions/1.18.2/1.18.2.jar', summary: vanilla, jaJp: {} },
      },
    )
    const { fluidTags } = await pack.recipeBook()
    expect(fluidTags?.['c:water']).toEqual(['minecraft:water', 'minecraft:flowing_water', 'create:honey'])
    // 前の形式で保存した結果（fluidTags がない）でも動く
    const old = { ...summary('old.jar', {}), fluidTags: undefined } as unknown as JarSummary
    expect((await new Modpack([old], null).recipeBook()).fluidTags).toEqual({})
  })
})

describe('Modpack のブロックのタグ（#310）', () => {
  const vanilla = summary('client.jar', {
    blockTags: { 'minecraft:fences': { replace: false, values: ['minecraft:oak_fence', 'minecraft:nether_brick_fence'] } },
  })
  const vanillaResult = {
    status: { kind: 'found', version: '1.18.2', where: 'Modpack', jarPath: 'versions/1.18.2/1.18.2.jar', jaJp: false },
    assets: { version: '1.18.2', source: new MemoryFileSource([]), jarPath: 'versions/1.18.2/1.18.2.jar', summary: vanilla, jaJp: {} },
  } as const
  const jars = [
    summary('create.jar', { blockTags: { 'create:fan_transparent': { replace: false, values: ['create:sail_frame', '#minecraft:fences'] } } }),
    summary('deco.jar', {
      blockTags: { 'create:fan_transparent': { replace: false, values: ['createdeco:brass_bars'] }, 'minecraft:fences': { replace: false, values: ['deco:fence'] } },
    }),
  ]
  const kubejs = {
    recipes: [],
    scriptsChangeRecipes: false,
    itemTags: {},
    blockTags: { 'minecraft:fences': { replace: false, values: ['pack:fence'] } },
    fluidTags: { 'minecraft:water': { replace: false, values: ['pack:brine'] } },
  }

  it('[TP-RECIPE-INGREDIENTS] ブロックのタグの材料は、同じ ID のアイテムのタグとして引ける（#376）', async () => {
    const mud = { ...recipe('create:mixing/mud', 10), tags: ['block_tag/minecraft:mud', 'block_tag/minecraft:none'] }
    const pack = new Modpack([summary('a.jar', { recipes: [mud], blockTags: { 'minecraft:mud': { replace: false, values: ['minecraft:dirt'] } } })], null)
    expect((await pack.recipeBook()).itemTags).toMatchObject({ 'block_tag/minecraft:mud': ['minecraft:dirt'], 'block_tag/minecraft:none': [] })
  })

  it('[TP-TAG-SOURCES] Minecraft 本体 → jar の順 → kubejs/data/ の順にまとめ、入れ子のタグを平らにする。kubejs/data の液体のタグも入る', async () => {
    const book = await new Modpack(jars, null, [], [], [], vanillaResult, null, {}, kubejs).recipeBook()
    expect(book.blockTags?.['create:fan_transparent']).toEqual([
      'create:sail_frame',
      'minecraft:oak_fence',
      'minecraft:nether_brick_fence',
      'deco:fence',
      'pack:fence',
      'createdeco:brass_bars',
    ])
    expect(book.fluidTags?.['minecraft:water']).toEqual(['pack:brine'])
  })

  it('KubeJS のスクリプトを動かせていれば、そのブロック・液体のタグを使う。前の形式の結果（blockTags がない）でも動く', async () => {
    const scripts = {
      recipes: [],
      itemTags: {},
      blockTags: { 'create:fan_transparent': { replace: true, values: ['pack:only'] } },
      fluidTags: { 'c:brine': { replace: false, values: ['pack:brine'] } },
      summary: { files: 1, added: 0, removed: 0, replaced: 0, unsupported: [], errors: [], failed: null },
    }
    const book = await new Modpack(jars, null, [], [], [], vanillaResult, null, {}, kubejs, scripts).recipeBook()
    expect(book.blockTags).toEqual({ 'create:fan_transparent': ['pack:only'] })
    expect(book.fluidTags).toEqual({ 'c:brine': ['pack:brine'] })
    const old = { ...summary('old.jar', {}), blockTags: undefined } as unknown as JarSummary
    expect((await new Modpack([old], null).recipeBook()).blockTags).toEqual({})
  })

  it('[TP-TAG-BLOCK] タグを読んだ jar の Mod の ID（本体の jar を読めたら minecraft）を tagOwners に持つ（#316）', async () => {
    const mod = (modId: string, jar: string) => ({ modId, name: modId, version: null, jar })
    const withMods = [
      summary('create.jar', { mods: [mod('create', 'create.jar'), mod('flywheel', 'create.jar!/flywheel.jar')] }),
      summary('deco.jar', { mods: [mod('createdeco', 'deco.jar'), mod('create', 'deco.jar!/create.jar')] }),
    ]
    expect((await new Modpack(withMods, null, [], [], [], vanillaResult).recipeBook()).tagOwners).toEqual(['create', 'createdeco', 'flywheel', 'minecraft'])
    expect((await new Modpack(withMods, null).recipeBook()).tagOwners).toEqual(['create', 'createdeco', 'flywheel'])
  })
})

describe('jarKeyPrefix', () => {
  it('同じ jar の鍵に共通の前半を返す', () => {
    expect(jarKeyPrefix('v1|create-6.0.jar|100|200')).toBe('v1|create-6.0.jar|')
    expect(jarKeyPrefix('v1|a.jar|3|h0000abcd')).toBe('v1|a.jar|')
  })
})

describe('Modpack.itemIds（#127）', () => {
  it('翻訳のアイテムとブロックの名前から ID を作る。説明文などのキーは入れない', () => {
    const pack = new Modpack(
      [
        summary('a.jar', {
          lang: {
            ja_jp: { 'item.create.wheat_flour': '小麦粉', 'block.create.millstone': '石臼' },
            en_us: { 'item.create.wheat_flour': 'Wheat Flour', 'entity.create.seat': 'Seat' },
          },
        }),
      ],
      null,
    )
    expect(pack.itemIds()).toEqual(['create:millstone', 'create:wheat_flour'])
  })
})

describe('modpackItemData（#333）', () => {
  it('[TP-FILTER-ATTRIBUTE] 本体の jar → jar → kubejs/data の順にまとめる。同じ ID のエンチャントは後のもの', () => {
    const data = (enchantments: Record<string, number>) => ({ enchantments, dataMaps: {} })
    const vanilla = {
      status: { kind: 'found' as const, version: '1.21.1', where: 'Modpack', jarPath: 'v.jar', jaJp: false },
      assets: { version: '1.21.1', source: new MemoryFileSource([]), jarPath: 'v.jar', summary: summary('v.jar', { itemData: data({ 'minecraft:sharpness': 5, 'minecraft:mending': 1 }) }), jaJp: {} },
    }
    const jars = [summary('a.jar', { itemData: data({ 'minecraft:sharpness': 7 }) }), summary('old.jar', {})]
    expect(modpackItemData(vanilla, jars, data({ 'minecraft:mending': 3 })).enchantments).toEqual({ 'minecraft:sharpness': 7, 'minecraft:mending': 3 })
    expect(modpackItemData(null, [], undefined)).toEqual({ enchantments: {}, dataMaps: {} })
  })

  it('[TP-RECIPE-DATAPACKS] データパックの物のデータは jar より後。kubejs/data はデータパックの kubejsIndex 番目の前（#334）', () => {
    const data = (enchantments: Record<string, number>) => ({ enchantments, dataMaps: {} })
    const pack = (id: string, level: number) => ({
      id,
      path: id,
      zip: false,
      recipes: [],
      itemTags: {},
      blockTags: {},
      fluidTags: {},
      recipeFiles: { recipes: [], recipe: [] },
      itemData: data({ 'minecraft:sharpness': level }),
    })
    const jars = [summary('a.jar', { itemData: data({ 'minecraft:sharpness': 7 }) })]
    const packs = [pack('file/a', 8), pack('file/b', 9)]
    const kubejs = data({ 'minecraft:sharpness': 10 })
    expect(modpackItemData(null, jars, kubejs, { packs, kubejsIndex: 2 }).enchantments).toEqual({ 'minecraft:sharpness': 10 })
    expect(modpackItemData(null, jars, kubejs, { packs, kubejsIndex: 1 }).enchantments).toEqual({ 'minecraft:sharpness': 9 })
    expect(modpackItemData(null, jars, undefined, { packs: [packs[0]!], kubejsIndex: 0 }).enchantments).toEqual({ 'minecraft:sharpness': 8 })
  })
})
