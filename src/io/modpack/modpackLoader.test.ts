import { describe, expect, it } from 'vitest'
import { strToU8 } from 'fflate'
import { fakeJar } from '../../../tests/fixtures/fakeJar'
import { fakeResourcePackFolder, fakeResourcePackZip } from '../../../tests/fixtures/fakeResourcePack'
import { ResourceLocation } from '../../domain/resourceLocation'
import { FileNotFoundError } from '../fileSource'
import { MemoryFileSource } from '../memoryFileSource'
import { scanJarContent } from './jarScanner'
import {
  JAR_SUMMARY_FORMAT,
  jarCacheKey,
  MemoryJarCache,
  ModpackLoadAbortedError,
  ModpackLoader,
  modVersionsOf,
  scriptRegistryOf,
  type JarScanner,
  type ModpackLoadProgress,
} from './modpackLoader'

const rl = (s: string) => ResourceLocation.parse(s)

function gearJar(name = 'テスト歯車'): Uint8Array {
  return fakeJar({
    forgeMods: [{ modId: 'gears', displayName: 'Gears', version: '1.0' }],
    lang: { gears: { ja_jp: { 'block.gears.gear': name }, en_us: { 'block.gears.gear': 'Gear', 'block.gears.big': 'Big' } } },
    blockStates: { 'gears:gear': { variants: { 'facing=north': { model: 'gears:block/gear' } } } },
  })
}

function pipesJar(): Uint8Array {
  return fakeJar({
    fabricMod: { modId: 'pipes', displayName: 'Pipes', version: '2.0' },
    lang: { pipes: { en_us: { 'block.pipes.pipe': 'Pipe' } } },
  })
}

/** 何回 jar を開いたかを数える */
function countingScanner(): { scan: JarScanner; scanned: string[] } {
  const scanned: string[] = []
  return {
    scanned,
    scan: async (jar, content) => {
      scanned.push(jar)
      return scanJarContent(jar, content)
    },
  }
}

describe('ModpackLoader', () => {
  it('mods/*.jar を読み、Mod の一覧・namespace・表示名をまとめる', async () => {
    const source = new MemoryFileSource([
      ['mods/b-pipes.jar', pipesJar()],
      ['mods/a-gears.jar', gearJar()],
      ['mods/readme.txt', strToU8('jar ではない')],
      ['config/gears-common.toml', strToU8('﻿speed = 16\n')],
    ])
    const pack = await new ModpackLoader(source).load()
    expect(pack.mods.map((m) => [m.modId, m.name, m.version, m.jar])).toEqual([
      ['gears', 'Gears', '1.0', 'a-gears.jar'],
      ['pipes', 'Pipes', '2.0', 'b-pipes.jar'],
    ])
    expect(pack.modIds()).toEqual(['gears', 'pipes'])
    expect(pack.jarCount).toBe(2)
    expect(pack.namespaces).toEqual(['gears', 'pipes'])
    expect(pack.hasNamespace('gears')).toBe(true)
    expect(pack.hasNamespace('minecraft')).toBe(true)
    expect(pack.hasNamespace('missing')).toBe(false)
    expect(pack.displayName(rl('gears:gear'), 'ja_jp')).toBe('テスト歯車')
    expect(pack.displayName(rl('gears:big'), 'ja_jp')).toBeNull()
    expect(pack.displayName(rl('gears:big'), 'en_us')).toBe('Big')
    expect(pack.displayName(rl('minecraft:stone'), 'en_us')).toBeNull()
    expect(pack.displayNameCount('en_us')).toBe(3)
    expect(pack.blockStateDefinition(rl('gears:gear'))).toEqual({
      variants: { 'facing=north': { model: 'gears:block/gear' } },
    })
    expect(pack.blockStateDefinition(rl('pipes:pipe'))).toBeNull()
    expect(await pack.config('config/gears-common.toml')).toBe('speed = 16\n')
    expect(await pack.config('config/none.toml')).toBeNull()
    expect(pack.problems).toEqual([])
  })

  it('読めない jar は problems に入れて、ほかの jar は読む', async () => {
    const source = new MemoryFileSource([
      ['mods/a.jar', gearJar()],
      ['mods/broken.jar', strToU8('not a zip')],
    ])
    const pack = await new ModpackLoader(source).load()
    expect(pack.mods.map((m) => m.modId)).toEqual(['gears'])
    expect(pack.problems).toHaveLength(1)
    expect(pack.problems[0].jar).toBe('broken.jar')
  })

  it('mods/ がなければ FileNotFoundError', async () => {
    await expect(new ModpackLoader(new MemoryFileSource([['config/x.toml', strToU8('')]])).load()).rejects.toThrow(
      FileNotFoundError,
    )
  })

  it('進み具合を知らせる', async () => {
    const source = new MemoryFileSource([
      ['mods/a.jar', gearJar()],
      ['mods/b.jar', pipesJar()],
    ])
    const seen: ModpackLoadProgress[] = []
    await new ModpackLoader(source, { onProgress: (p) => seen.push(p) }).load()
    expect(seen).toEqual([
      { done: 0, total: 3, fromCache: 0, current: 'a.jar' },
      { done: 1, total: 3, fromCache: 0, current: 'b.jar' },
      { done: 2, total: 3, fromCache: 0, current: 'Minecraft 本体' },
      { done: 3, total: 3, fromCache: 0, current: null },
    ])
  })

  it('大きさと更新時刻が同じ jar は、中身を読まずに保存した結果を使う', async () => {
    const cache = new MemoryJarCache()
    const reads: string[] = []
    const make = (gearStat: { size: number; lastModified: number }, gearName: string) => {
      const source = new MemoryFileSource()
      const gearBytes = gearJar(gearName)
      source.add('mods/a.jar', async () => {
        reads.push('a.jar')
        return gearBytes.slice().buffer
      }, gearStat)
      const pipeBytes = pipesJar()
      source.add('mods/b.jar', async () => {
        reads.push('b.jar')
        return pipeBytes.slice().buffer
      }, { size: 50, lastModified: 1 })
      return source
    }

    const first = countingScanner()
    await new ModpackLoader(make({ size: 100, lastModified: 1 }, '歯車1'), { cache, scan: first.scan }).load()
    expect(first.scanned).toEqual(['a.jar', 'b.jar'])

    // 何も変わっていない
    reads.length = 0
    const second = countingScanner()
    const progress: ModpackLoadProgress[] = []
    const pack2 = await new ModpackLoader(make({ size: 100, lastModified: 1 }, '歯車1'), {
      cache,
      scan: second.scan,
      onProgress: (p) => progress.push(p),
    }).load()
    expect(second.scanned).toEqual([])
    expect(reads).toEqual([])
    expect(progress.at(-1)).toEqual({ done: 3, total: 3, fromCache: 2, current: null })
    expect(pack2.displayName(rl('gears:gear'), 'ja_jp')).toBe('歯車1')

    // a.jar だけ更新した
    const third = countingScanner()
    const pack3 = await new ModpackLoader(make({ size: 120, lastModified: 2 }, '歯車2'), { cache, scan: third.scan }).load()
    expect(third.scanned).toEqual(['a.jar'])
    expect(pack3.displayName(rl('gears:gear'), 'ja_jp')).toBe('歯車2')
  })

  it('大きさと更新時刻が分からなければ、中身から鍵を作って保存した結果を使う', async () => {
    const cache = new MemoryJarCache()
    const bytes = gearJar()
    const first = countingScanner()
    await new ModpackLoader(new MemoryFileSource([['mods/a.jar', bytes]]), { cache, scan: first.scan }).load()
    const second = countingScanner()
    await new ModpackLoader(new MemoryFileSource([['mods/a.jar', bytes]]), { cache, scan: second.scan }).load()
    expect(first.scanned).toEqual(['a.jar'])
    expect(second.scanned).toEqual([])

    const third = countingScanner()
    await new ModpackLoader(new MemoryFileSource([['mods/a.jar', gearJar('別の名前')]]), { cache, scan: third.scan }).load()
    expect(third.scanned).toEqual(['a.jar'])
  })

  it('やめる合図で ModpackLoadAbortedError を投げる', async () => {
    const controller = new AbortController()
    const source = new MemoryFileSource([
      ['mods/a.jar', gearJar()],
      ['mods/b.jar', pipesJar()],
    ])
    const loader = new ModpackLoader(source, {
      signal: controller.signal,
      scan: async (jar, content) => {
        controller.abort()
        return scanJarContent(jar, content)
      },
    })
    await expect(loader.load()).rejects.toThrow(ModpackLoadAbortedError)
  })
})

describe('ModpackLoader（jar の外の翻訳）', () => {
  it('ModTranslations とリソースパックの翻訳を、jar < ModTranslations < リソースパックの順で重ねる', async () => {
    const source = new MemoryFileSource([
      ['mods/a.jar', gearJar('jar の歯車')],
      ['mods/b.jar', pipesJar()],
      ...fakeResourcePackFolder('ModTranslations', {
        mcmeta: false,
        lang: {
          gears: { ja_jp: { 'block.gears.gear': '翻訳の歯車', 'block.gears.big': '翻訳の大歯車' } },
          pipes: { ja_jp: { 'block.pipes.pipe': '翻訳の管' } },
        },
      }),
      ['resourcepacks/ja.zip', fakeResourcePackZip({ lang: { gears: { ja_jp: { 'block.gears.gear': 'パックの歯車' } } } })],
      ...fakeResourcePackFolder('resourcepacks/textures-only'),
    ])
    const pack = await new ModpackLoader(source).load()
    expect(pack.displayName(rl('gears:gear'), 'ja_jp')).toBe('パックの歯車')
    expect(pack.displayName(rl('gears:big'), 'ja_jp')).toBe('翻訳の大歯車')
    expect(pack.displayName(rl('pipes:pipe'), 'ja_jp')).toBe('翻訳の管')
    expect(pack.displayName(rl('gears:gear'), 'en_us')).toBe('Gear')
    expect(pack.langPacks).toEqual(['ModTranslations', 'resourcepacks/ja.zip'])
    // リソースパックは Mod ではないので、namespace やブロック状態の定義は増やさない
    expect(pack.namespaces).toEqual(['gears', 'pipes'])
    expect(pack.jarCount).toBe(2)
    expect(pack.problems).toEqual([])
  })

  it('KubeJS で登録した namespace を足し、kubejs/assets/ の翻訳を jar < kubejs < ModTranslations の順で重ねる', async () => {
    const source = new MemoryFileSource([
      ['mods/a.jar', gearJar('jar の歯車')],
      ['kubejs/startup_scripts/blocks.js', strToU8('event.create("astral:dust")')],
      ...fakeResourcePackFolder('kubejs', {
        mcmeta: false,
        lang: {
          astral: { ja_jp: { 'block.astral.dust': '星の粉' } },
          gears: { ja_jp: { 'block.gears.gear': 'KubeJS の歯車', 'block.gears.big': 'KubeJS の大歯車' } },
        },
      }),
      ...fakeResourcePackFolder('ModTranslations', {
        mcmeta: false,
        lang: { gears: { ja_jp: { 'block.gears.gear': '翻訳の歯車' } } },
      }),
    ])
    const pack = await new ModpackLoader(source).load()
    expect(pack.hasNamespace('astral')).toBe(true)
    expect(pack.namespaces).toEqual(['astral', 'gears'])
    expect(pack.displayName(rl('astral:dust'), 'ja_jp')).toBe('星の粉')
    expect(pack.displayName(rl('gears:big'), 'ja_jp')).toBe('KubeJS の大歯車')
    expect(pack.displayName(rl('gears:gear'), 'ja_jp')).toBe('翻訳の歯車')
    expect(pack.langPacks).toEqual(['kubejs', 'ModTranslations'])
    expect(pack.jarCount).toBe(1)
    expect(pack.problems).toEqual([])
  })

  it('KubeJS のスクリプトのブロックの blockstates とモデルを組み立てる。kubejs/assets/ の本物のファイルが優先', async () => {
    const source = new MemoryFileSource([
      ['mods/a.jar', gearJar()],
      ['kubejs/startup_scripts/blocks.js', strToU8('onEvent("block.registry", e => { e.create("astral:coil"); e.create("astral:dummy").textureAll("astral:block/m") })')],
      ['kubejs/assets/astral/models/block/coil.json', strToU8('{"parent":"block/cube_all","textures":{"all":"astral:block/real"}}')],
    ])
    const pack = await new ModpackLoader(source).load()
    expect(pack.blockStateDefinition(rl('astral:dummy'))).toEqual({ variants: { '': { model: 'astral:block/dummy' } } })
    expect(pack.blockIds()).toEqual(expect.arrayContaining(['astral:coil', 'astral:dummy']))
    const assets = pack.assets()
    expect(JSON.parse((await assets.readText('assets/astral/models/block/dummy.json'))!).textures).toEqual({ all: 'astral:block/m' })
    expect(JSON.parse((await assets.readText('assets/astral/models/block/coil.json'))!).textures).toEqual({ all: 'astral:block/real' })
  })

  it('リソースパックどうしは options.txt の後ろのものを優先し、書いていないものはその下に置く', async () => {
    const zip = (name: string) => fakeResourcePackZip({ lang: { gears: { ja_jp: { 'block.gears.gear': name } } } })
    const make = (options: string | null) =>
      new MemoryFileSource([
        ['mods/a.jar', gearJar()],
        ['resourcepacks/a.zip', zip('a')],
        ['resourcepacks/b.zip', zip('b')],
        ...fakeResourcePackFolder('resourcepacks/c', { lang: { gears: { ja_jp: { 'block.gears.gear': 'c' } } } }),
        ...(options === null ? [] : ([['options.txt', strToU8(options)]] as const)),
      ])
    const name = async (options: string | null) =>
      (await new ModpackLoader(make(options)).load()).displayName(rl('gears:gear'), 'ja_jp')
    // options.txt がなければ名前順（後ろの c が優先）
    expect(await name(null)).toBe('c')
    expect(await name('resourcePacks:["vanilla","file/b.zip","file/a.zip"]\n')).toBe('a')
    expect(await name('resourcePacks:["vanilla","file/a.zip","file/b.zip"]\n')).toBe('b')
  })

  it('zip のリソースパックは jar と同じく保存し、変わっていなければ読み直さない', async () => {
    const cache = new MemoryJarCache()
    // zip には作った時刻が入り、作り直すと中身が変わることがあるので、1回だけ作る
    const jar = gearJar()
    const zip = fakeResourcePackZip({ lang: { gears: { ja_jp: { 'block.gears.gear': 'パック' } } } })
    const make = () =>
      new MemoryFileSource([
        ['mods/a.jar', jar],
        ['resourcepacks/ja.zip', zip],
      ])
    const first = countingScanner()
    await new ModpackLoader(make(), { cache, scan: first.scan }).load()
    expect(first.scanned).toEqual(['a.jar', 'resourcepacks/ja.zip'])

    const second = countingScanner()
    const progress: ModpackLoadProgress[] = []
    const pack = await new ModpackLoader(make(), { cache, scan: second.scan, onProgress: (p) => progress.push(p) }).load()
    expect(second.scanned).toEqual([])
    expect(progress).toEqual([
      { done: 0, total: 3, fromCache: 0, current: 'a.jar' },
      { done: 1, total: 3, fromCache: 1, current: 'resourcepacks/ja.zip' },
      { done: 2, total: 3, fromCache: 2, current: 'Minecraft 本体' },
      { done: 3, total: 3, fromCache: 2, current: null },
    ])
    expect(pack.displayName(rl('gears:gear'), 'ja_jp')).toBe('パック')
  })

  it('読めないリソースパックは problems に入れて、ほかは読む', async () => {
    const source = new MemoryFileSource([
      ['mods/a.jar', gearJar('jar の歯車')],
      ['resourcepacks/broken.zip', strToU8('not a zip')],
      ['resourcepacks/bad-json.zip', fakeResourcePackZip({ files: { 'assets/gears/lang/ja_jp.json': '{ broken' } })],
    ])
    const pack = await new ModpackLoader(source).load()
    expect(pack.displayName(rl('gears:gear'), 'ja_jp')).toBe('jar の歯車')
    expect(pack.problems.map((p) => p.jar).sort()).toEqual(['resourcepacks/bad-json.zip', 'resourcepacks/broken.zip'])
    expect(pack.problems.find((p) => p.jar === 'resourcepacks/bad-json.zip')?.message).toBe(
      'assets/gears/lang/ja_jp.json: JSON として読めません',
    )
  })
})

describe('ModpackLoader（KubeJS のレシピ）', () => {
  it('kubejs/data/ のレシピを読み、レシピを変えるサーバーのスクリプトがあるかを調べる', async () => {
    const source = new MemoryFileSource([
      ['mods/a.jar', gearJar()],
      [
        'kubejs/data/kubejs/recipes/milling/wheat.json',
        strToU8(JSON.stringify({ type: 'create:milling', ingredients: [{ item: 'minecraft:wheat' }], processingTime: 150 })),
      ],
      ['kubejs/data/kubejs/recipes/shaped.json', strToU8(JSON.stringify({ type: 'minecraft:crafting_shaped' }))],
      ['kubejs/server_scripts/recipes.js', strToU8("ServerEvents.recipes(event => { event.remove({ output: 'minecraft:stick' }) })")],
    ])
    const pack = await new ModpackLoader(source).load()
    const book = await pack.recipeBook()
    expect(book.recipes).toMatchObject([{ id: 'kubejs:milling/wheat', type: 'create:milling', items: ['minecraft:wheat'], tags: [], duration: 150 }])
    expect(book.scriptsChangeRecipes).toBe(true)
    expect(pack.problems).toEqual([])
  })

  it('レシピを変えるスクリプトがなければ scriptsChangeRecipes は false。読めないレシピは problems に入れる', async () => {
    const source = new MemoryFileSource([
      ['mods/a.jar', gearJar()],
      ['kubejs/data/kubejs/recipes/broken.json', strToU8('{ not json')],
      ['kubejs/server_scripts/other.js', strToU8("ServerEvents.tags('item', event => {})")],
    ])
    const pack = await new ModpackLoader(source).load()
    const book = await pack.recipeBook()
    expect(book).toEqual({
      recipes: [],
      scriptsChangeRecipes: false,
      itemTags: {},
      fluidTags: {},
      blockTags: {},
      tagOwners: ['gears'],
      order: { minecraft: null, kubejs: false, files: null },
      itemData: { enchantments: {}, dataMaps: {} },
    })
    expect(pack.problems.map((p) => p.jar)).toEqual(['kubejs/data'])
  })
})

describe('ModpackLoader（アイテムのタグ）', () => {
  it('[TP-RECIPE-TAGS] jar と kubejs/data/ のアイテムのタグをまとめ、入れ子のタグを平らにして recipeBook で返す', async () => {
    const tagJar = fakeJar({
      forgeMods: [{ modId: 'ores', version: '1.0' }],
      files: {
        'data/forge/tags/items/ores.json': JSON.stringify({ values: ['#forge:ores/zinc'] }),
        'data/forge/tags/items/ores/zinc.json': JSON.stringify({ values: ['ores:zinc_ore'] }),
      },
    })
    const source = new MemoryFileSource([
      ['mods/a.jar', gearJar()],
      ['mods/ores.jar', tagJar],
      ['kubejs/data/forge/tags/items/ores/zinc.json', strToU8(JSON.stringify({ values: ['kubejs:zinc_ore'] }))],
    ])
    const pack = await new ModpackLoader(source).load()
    const { itemTags } = await pack.recipeBook()
    expect(itemTags).toEqual({
      'forge:ores': ['ores:zinc_ore', 'kubejs:zinc_ore'],
      'forge:ores/zinc': ['ores:zinc_ore', 'kubejs:zinc_ore'],
    })
  })
})

describe('jarCacheKey', () => {
  it('大きさと更新時刻、または中身から作る', () => {
    expect(jarCacheKey('a.jar', { size: 10, lastModified: 5 }, null)).toBe(`v${JAR_SUMMARY_FORMAT}|a.jar|10|5`)
    const k1 = jarCacheKey('a.jar', null, new Uint8Array([1, 2, 3]))
    const k2 = jarCacheKey('a.jar', null, new Uint8Array([1, 2, 4]))
    expect(k1).not.toBe(k2)
    expect(k1.startsWith(`v${JAR_SUMMARY_FORMAT}|a.jar|3|h`)).toBe(true)
  })
})

describe('modVersionsOf（#338）', () => {
  it('[TP-KJS-CREATE-VERSION] jar に書いた Mod の版を、Mod の ID ごとにまとめる（版の分からない Mod は入れない）', () => {
    expect(
      modVersionsOf([
        { mods: [{ modId: 'kubejs', name: 'KubeJS', version: '2101.7.2-build.381', jar: 'mods/kubejs.jar' }] },
        {
          mods: [
            { modId: 'kubejs_create', name: 'KubeJS Create', version: '2101.3.1', jar: 'mods/kjsc.jar' },
            { modId: 'unknown', name: 'X', version: null, jar: 'mods/x.jar' },
          ],
        },
      ]),
    ).toEqual({ kubejs: '2101.7.2-build.381', kubejs_create: '2101.3.1' })
  })
})

describe('scriptRegistryOf（#344）', () => {
  const jar = {
    mods: [{ modId: 'create', name: 'Create', version: null, jar: 'mods/create.jar' }],
    namespaces: ['create', 'flywheel'],
    lang: {
      ja_jp: { 'item.create.shaft_item': '軸', 'fluid.create.honey': 'はちみつ', 'block.create.shaft': '軸', 'item.bad': 'x', 'item.create.': 'x' },
      en_us: { 'item.create.sub.part': 'Part' },
    },
    blockStates: { 'create:shaft': {}, 'create:a/b': {} },
    assets: ['assets/create/models/item/wrench.json', 'assets/create/models/block/shaft.json', 'assets/create/models/item/x/y.json'],
  }
  const vanilla = { mods: [], namespaces: ['minecraft'], lang: { ja_jp: {}, en_us: { 'item.minecraft.stick': 'Stick' } }, blockStates: { 'minecraft:stone': {} }, assets: [] }
  const kubejs = { namespaces: ['astral'], blocks: [{ id: 'astral:coil', textures: {} as never, model: null }] }

  it('[TP-KJS-TAGS] 翻訳のキー・アイテムのモデル・ブロックの状態の定義・KubeJS のブロックと、本体の液体から、登録にある ID を集める', () => {
    expect(scriptRegistryOf([jar], vanilla, kubejs)).toEqual({
      namespaces: ['astral', 'create', 'flywheel', 'minecraft'],
      items: ['create:shaft_item', 'create:sub.part', 'create:wrench', 'create:x.y', 'minecraft:stick'],
      blocks: ['astral:coil', 'create:a.b', 'create:shaft', 'minecraft:stone'],
      fluids: ['create:honey', 'minecraft:empty', 'minecraft:flowing_lava', 'minecraft:flowing_water', 'minecraft:lava', 'minecraft:water'],
    })
    // 本体の jar を読めなければ、本体の液体も入れない
    expect(scriptRegistryOf([jar], null, kubejs).fluids).toEqual(['create:honey'])
  })
})

describe('ModpackLoader（KubeJS のスクリプトを動かす。#145）', () => {
  const json = (v: unknown) => strToU8(JSON.stringify(v))
  function createJar(): Uint8Array {
    return fakeJar({
      forgeMods: [{ modId: 'create', displayName: 'Create' }],
      files: {
        'data/create/recipes/milling/wheat.json': json({ type: 'create:milling', ingredients: [{ item: 'minecraft:wheat' }], processingTime: 150 }),
        'data/create/recipes/milling/bone.json': json({ type: 'create:milling', ingredients: [{ item: 'minecraft:bone' }], processingTime: 50 }),
        'data/c/tags/items/grain.json': json({ values: ['minecraft:wheat'] }),
      },
    })
  }
  const scripts = {
    'kubejs/server_scripts/constants.js': strToU8('// priority: 10\nconst TIME = 200'),
    'kubejs/server_scripts/recipes/milling.js': strToU8(`
      onEvent('recipes', event => {
        event.remove({ id: 'create:milling/bone' })
        event.recipes.createMilling('create:cinder_flour', 'minecraft:netherrack').processingTime(TIME)
      })
      onEvent('item.tags', event => event.add('c:grain', 'minecraft:rice'))
    `),
  }

  it('[TP-KJS-STARTUP] startup_scripts/ の global に入れた値を、レシピのスクリプトで使う（#363）', async () => {
    const { inlineScriptRunner } = await import('./kubejsScripts/runScripts')
    const source = new MemoryFileSource([
      ['mods/create.jar', createJar()],
      ['kubejs/startup_scripts/units.js', strToU8('global.time = 30')],
      ['kubejs/startup_scripts/blocks.js', strToU8('throw new Error("動かさない")')],
      ['kubejs/server_scripts/r.js', strToU8("onEvent('recipes', (e) => { e.recipes.createMilling('minecraft:gravel', 'minecraft:flint').processingTime(global.time) })")],
    ])
    const book = await (await new ModpackLoader(source, { scripts: inlineScriptRunner }).load()).recipeBook()
    expect(book.recipes.find((r) => r.id === 'kubejs:script/r/1')?.duration).toBe(30)
    expect(book.scripts?.errors).toEqual([])
  })

  it('ScriptRunner を渡すと、スクリプトで足す・消す・タグを変えたレシピの本を作る', async () => {
    const { inlineScriptRunner } = await import('./kubejsScripts/runScripts')
    const source = new MemoryFileSource([['mods/create.jar', createJar()], ...Object.entries(scripts)])
    const pack = await new ModpackLoader(source, { scripts: inlineScriptRunner }).load()
    const book = await pack.recipeBook()
    expect(book.recipes.map((r) => [r.id, r.duration])).toEqual([
      ['create:milling/wheat', 150],
      ['kubejs:script/recipes/milling/1', 200],
    ])
    expect(book.itemTags['c:grain']).toEqual(['minecraft:wheat', 'minecraft:rice'])
    expect(book.scriptsChangeRecipes).toBe(false)
    expect(book.scripts).toMatchObject({ files: 2, added: 1, removed: 1, replaced: 0, errors: [], failed: null })
  })

  it('[TP-KJS-FOR-EACH] recipe.json を使うスクリプトがあれば、読み方の表にある種類のレシピの JSON も渡す（#494）', async () => {
    const { inlineScriptRunner } = await import('./kubejsScripts/runScripts')
    const load = async (body: string) => {
      const source = new MemoryFileSource([
        ['mods/create.jar', createJar()],
        ['kubejs/server_scripts/a.js', strToU8(`onEvent('recipes', (e) => { e.forEachRecipe({ id: 'create:milling/wheat' }, (r) => { ${body} }) })`)],
      ])
      return (await new ModpackLoader(source, { scripts: inlineScriptRunner }).load()).recipeBook()
    }
    const book = await load("if (!r.json.toString().includes('create:milling')) throw new Error('JSON が違う')")
    expect(book.scripts).toMatchObject({ errors: [], unsupported: [] })
    expect(book.recipes.every((r) => r.source === undefined)).toBe(true)
  })

  it('[TP-KJS-FOR-EACH][TP-RECIPE-SOURCES] forEachRecipe を使うスクリプトがあれば、読み方の表にない種類のレシピも渡す。後のファイルと条件に従う', async () => {
    const { inlineScriptRunner } = await import('./kubejsScripts/runScripts')
    const json = (type: string, more = {}) => JSON.stringify({ type, ...more })
    const recipe = (name: string) => `data/kitchen/recipes/${name}.json`
    const mod = fakeJar({
      fabricMod: { modId: 'kitchen', version: '1' },
      files: {
        [recipe('a')]: json('kitchen:cooking'),
        [recipe('b')]: json('kitchen:cooking', { 'fabric:load_conditions': [{ condition: 'fabric:all_mods_loaded', values: ['absent'] }] }),
        [recipe('c')]: json('kitchen:cooking'),
        [recipe('d')]: json('create:milling', { ingredients: [{ item: 'a:b' }], results: [{ item: 'a:c' }] }),
      },
    })
    const given = async (script: string) => {
      const files = { [`kubejs/${recipe('c')}`]: json('kitchen:other'), [`kubejs/${recipe('d')}`]: json('kitchen:other'), 'kubejs/server_scripts/a.js': script }
      const source = new MemoryFileSource([['mods/kitchen.jar', mod], ...Object.entries(files).map(([path, t]) => [path, new TextEncoder().encode(t)] as const)])
      let types: unknown = null
      const pack = await new ModpackLoader(source, {
        scripts: (input) => {
          types = input.otherRecipes?.map((r) => [r.id, r.type]).sort()
          return inlineScriptRunner(input)
        },
      }).load()
      // 後のファイルが別の種類なら、前のレシピは残らない
      expect((await pack.recipeBook()).recipes).toEqual([])
      return types
    }
    expect(await given(`onEvent('recipes', e => e.forEachRecipe({ type: 'kitchen:cooking' }, () => {}))`)).toEqual([
      ['kitchen:a', 'kitchen:cooking'],
      ['kitchen:c', 'kitchen:other'],
      ['kitchen:d', 'kitchen:other'],
    ])
    expect(await given(`onEvent('recipes', e => e.remove({ id: 'x:y' }))`)).toEqual([])
  })

  it('[TP-RECIPE-SOURCES] 中身のないファイルや壊れたファイルも、優先度の低い同じ ID のレシピを隠す（#494）', async () => {
    const jar = fakeJar({
      forgeMods: [{ modId: 'a' }],
      files: Object.fromEntries(['empty', 'broken', 'kept'].map((name) => [`data/a/recipes/${name}.json`, JSON.stringify({ type: 'create:milling', ingredients: [{ item: 'a:b' }], results: [{ item: 'a:c' }] })])),
    })
    const source = new MemoryFileSource([['mods/a.jar', jar], ['kubejs/data/a/recipes/empty.json', strToU8('{}')], ['kubejs/data/a/recipes/broken.json', strToU8('{"type":')]])
    expect((await (await new ModpackLoader(source).load()).recipeBook()).recipes.map((r) => r.id)).toEqual(['a:kept'])
  })

  it('JSON の文字も残す読み方は、ふつうの読み方と別に保存する（Almost Unified。#494）', async () => {
    const cache = new MemoryJarCache()
    const scanned = async (...more: [string, Uint8Array][]) => {
      const source = new MemoryFileSource(more)
      source.add('mods/a.jar', async () => gearJar().slice().buffer, { size: 100, lastModified: 1 })
      const { scan, scanned } = countingScanner()
      await new ModpackLoader(source, { cache, scan }).load()
      return scanned
    }
    const unify: [string, Uint8Array] = ['config/almostunified/unify.json', strToU8('{}')]
    expect([await scanned(), await scanned(), await scanned(unify), await scanned(unify), await scanned()]).toEqual([['a.jar'], [], ['a.jar'], [], []])
  })

  it('[TP-KJS-CREATE-VERSION] jar に書いた Mod の版を、スクリプトを動かすときに渡す（#338）', async () => {
    const { inlineScriptRunner } = await import('./kubejsScripts/runScripts')
    const kjsCreate = fakeJar({ neoforgeMods: [{ modId: 'kubejs_create', displayName: 'KubeJS Create', version: '2101.3.1' }] })
    const source = new MemoryFileSource([['mods/create.jar', createJar()], ['mods/kubejs-create.jar', kjsCreate], ...Object.entries(scripts)])
    let versions: unknown = null
    await new ModpackLoader(source, {
      scripts: (input) => {
        versions = input.modVersions
        return inlineScriptRunner(input)
      },
    }).load()
    expect(versions).toEqual({ kubejs_create: '2101.3.1' })
  })

  it('ScriptRunner がなければスクリプトは動かさず、レシピを変えるスクリプトがあることだけを知らせる', async () => {
    const source = new MemoryFileSource([['mods/create.jar', createJar()], ...Object.entries(scripts)])
    const book = await (await new ModpackLoader(source).load()).recipeBook()
    expect(book.recipes.map((r) => r.id).sort()).toEqual(['create:milling/bone', 'create:milling/wheat'])
    expect(book.scriptsChangeRecipes).toBe(true)
    expect(book.scripts).toBeUndefined()
  })

  it('動かせなかったときは jar のレシピを使い、失敗を本に残す。スクリプトがなければ動かさない', async () => {
    const source = new MemoryFileSource([['mods/create.jar', createJar()], ...Object.entries(scripts)])
    const failing = async () => ({
      recipes: [],
      itemTags: {},
      blockTags: {},
      fluidTags: {},
      summary: { files: 0, added: 0, removed: 0, replaced: 0, unsupported: [], errors: [], failed: '20 秒で終わらなかったので打ち切った' },
    })
    const book = await (await new ModpackLoader(source, { scripts: failing }).load()).recipeBook()
    expect(book.recipes.map((r) => r.id).sort()).toEqual(['create:milling/bone', 'create:milling/wheat'])
    expect(book.scriptsChangeRecipes).toBe(true)
    expect(book.scripts?.failed).toBe('20 秒で終わらなかったので打ち切った')

    let called = 0
    const none = new MemoryFileSource([['mods/create.jar', createJar()]])
    await new ModpackLoader(none, { scripts: async () => (called++, failing()) }).load()
    expect(called).toBe(0)
  })
})
