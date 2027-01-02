import { strToU8 } from 'fflate'
import { describe, expect, it } from 'vitest'
import { fakeJar } from '../../../tests/fixtures/fakeJar'
import { MemoryFileSource } from '../memoryFileSource'
import { unifyConfigOf, unifyRecipeJson, unifyRecipes, unifyTags, type UnifyInput } from './almostUnified'
import { scanJarContent } from './jarScanner'
import { flattenItemTags } from './itemTags'
import { inlineScriptRunner } from './kubejsScripts/runScripts'
import { ModpackLoader } from './modpackLoader'
import { readRecipe, type ProcessingRecipe } from './recipes'

type Json = Record<string, unknown>

/** a を b より優先し、鉄と銅のインゴット・粉・鉱石をまとめる設定 */
const UNIFY: Json = {
  modPriorities: ['a', 'b'],
  tags: ['forge:ingots/{material}', 'forge:dusts/{material}', 'forge:ores/{material}'],
  materials: ['iron', 'copper'],
  stoneStrata: ['stone', 'deepslate'],
}
const TAGS = {
  'forge:ingots/iron': ['b:iron_ingot', 'a:iron_ingot'],
  'forge:ingots/copper': ['b:copper_ingot'],
  'forge:ingots/gold': ['b:gold_ingot', 'a:gold_ingot'],
  'forge:ores/iron': ['b:iron_ore', 'a:iron_ore', 'b:deepslate_iron_ore', 'a:deepslate_iron_ore', 'b:netherrack_iron'],
}
const input = (unify: Json = {}, duplicates: Json | null = null, registry: UnifyInput['registry'] = null): UnifyInput => ({ unify: { ...UNIFY, ...unify }, duplicates, registry })
const files = (tags: Record<string, string[]>) => Object.fromEntries(Object.entries(tags).map(([t, values]) => [t, { replace: false, values }]))
const tagsOf = (unify: Json = {}, items: Record<string, string[]> = {}, blocks: Record<string, string[]> = {}) => {
  const out = unifyTags(input(unify), files({ ...TAGS, ...items }), files(blocks))
  return { ...out, items: flattenItemTags(out.itemTags), blocks: flattenItemTags(out.blockTags) }
}
const unified = (json: Json, unify: Json = {}, items: Record<string, string[]> = {}) => unifyRecipeJson(json, tagsOf(unify, items).replacements)

describe('Almost Unified の設定', () => {
  const mod = { version: '1.20.1-0.11.0', loader: 'forge' as const }

  it('Forge の 0.x だけを読む。ほかの版と、読めない設定は理由を返す', () => {
    expect(unifyConfigOf(mod, UNIFY, null)).toEqual({ config: { unify: UNIFY, duplicates: null }, reason: null })
    expect(unifyConfigOf({ ...mod, version: '0.11.0' }, UNIFY, { strictMode: true }).config?.duplicates).toEqual({ strictMode: true })
    expect(unifyConfigOf({ ...mod, version: '1.21.1-1.2.0' }, UNIFY, null).reason).toContain('1.21.1-1.2.0 の決まりは調べていません')
    expect(unifyConfigOf({ loader: 'fabric', version: null }, UNIFY, null).reason).toContain('版が分からない')
    expect(unifyConfigOf(mod, null, null).reason).toContain('unify.json を読めません')
    expect(unifyConfigOf(mod, { ...UNIFY, tags: 'x' }, null).reason).toContain('unify.json を読めません')
  })
})

describe('Almost Unified のタグの段階', () => {
  it('[AU-TAGS] tags と materials を組み合わせた名前のうち、実際にあるタグだけをまとめる', () => {
    const { replacements: r } = tagsOf()
    expect(r.replacement('b:iron_ingot')).toBe('a:iron_ingot')
    expect(r.replacement('b:gold_ingot')).toBeUndefined()
    expect(r.replacement('x:none')).toBeUndefined()
    expect(tagsOf({ ignoredTags: ['forge:ingots/iron'] }).replacements.replacement('b:iron_ingot')).toBeUndefined()
    expect(tagsOf({ ignoredItems: ['b:iron_.*'] }).replacements.replacement('b:iron_ingot')).toBeUndefined()
  })

  it('[AU-CUSTOM] customTags の物を足す。登録にない物は足さない', () => {
    const custom = { customTags: { 'forge:ingots/iron': ['c:iron', 'c:absent'] } }
    expect(tagsOf(custom).items['forge:ingots/iron']).toEqual(['b:iron_ingot', 'a:iron_ingot', 'c:iron', 'c:absent'])
    const registry = { items: ['a:iron_ingot', 'b:iron_ingot', 'c:iron'], blocks: [] } as unknown as UnifyInput['registry']
    expect(flattenItemTags(unifyTags(input(custom, null, registry), files(TAGS), {}).itemTags)['forge:ingots/iron']).toEqual(['b:iron_ingot', 'a:iron_ingot', 'c:iron'])
  })

  it('[AU-OWNER] tagOwnerships の参照のタグの物を、持ち主のタグに足す。足した物は、入れ子の先のタグには広がらない', () => {
    const own = tagsOf({ tagOwnerships: { 'forge:ingots/iron': ['x:iron'], 'x:unused': ['x:iron'] } }, { 'x:iron': ['c:iron'], 'x:all': ['#forge:ingots/iron'] })
    expect(own.items['forge:ingots/iron']).toEqual(['b:iron_ingot', 'a:iron_ingot', 'c:iron'])
    expect(own.items['x:all']).toEqual(['b:iron_ingot', 'a:iron_ingot'])
    expect(own.items['x:unused']).toBeUndefined()
    expect(unifyRecipeJson({ type: 'x:y', input: { tag: 'x:iron' } }, own.replacements)).toEqual({ type: 'x:y', input: { tag: 'forge:ingots/iron' } })
  })

  it('[AU-INHERIT] 優先の物に、まとめる相手の物のタグを足す。ALLOW は書いたものだけ、DENY は書いたもの以外', () => {
    const items = { 'x:magnetic': ['b:iron_ingot'], 'x:other': ['b:iron_ingot'] }
    const rule = { 'x:magnetic': ['forge:ingots/.*'] }
    const allow = tagsOf({ itemTagInheritanceMode: 'ALLOW', itemTagInheritance: rule }, items).items
    expect([allow['x:magnetic'], allow['x:other']]).toEqual([['b:iron_ingot', 'a:iron_ingot'], ['b:iron_ingot']])
    const deny = tagsOf({ itemTagInheritanceMode: 'DENY', itemTagInheritance: rule }, items).items
    expect([deny['x:magnetic'], deny['x:other']]).toEqual([['b:iron_ingot'], ['b:iron_ingot', 'a:iron_ingot']])
  })

  it('[AU-INHERIT] ブロックのタグは、優先の物がどれかのブロックのタグに入っているときだけ足す', () => {
    const mode = { blockTagInheritanceMode: 'DENY', blockTagInheritance: {} }
    expect(tagsOf(mode, {}, { 'x:ore': ['b:iron_ore'], 'x:pick': ['a:iron_ore'] }).blocks['x:ore']).toEqual(['b:iron_ore', 'a:iron_ore'])
    expect(tagsOf(mode, {}, { 'x:ore': ['b:iron_ore'] }).blocks['x:ore']).toEqual(['b:iron_ore'])
  })

  it('[AU-PREFER] modPriorities の順に、物の ID の短いものを選ぶ。priorityOverrides はそのタグだけ先に見る', () => {
    const items = { 'forge:dusts/iron': ['a:long_iron_dust', 'a:iron_dust', 'b:iron_dust'] }
    expect(tagsOf({}, items).replacements.preferred('forge:dusts/iron')).toBe('a:iron_dust')
    expect(tagsOf({ priorityOverrides: { 'forge:dusts/iron': 'b' } }, items).replacements.preferred('forge:dusts/iron')).toBe('b:iron_dust')
    expect(tagsOf({ modPriorities: ['z'] }, items).replacements.preferred('forge:dusts/iron')).toBeUndefined()
  })

  it('[AU-STRATA] 鉱石は、同じ石の種類のものだけに替える。石の種類は forge:ores_in_ground のタグか、ID の名前で決める', () => {
    const { replacements: r } = tagsOf({}, { 'forge:ores_in_ground/deepslate': ['b:netherrack_iron'] })
    expect(r.replacement('b:iron_ore')).toBe('a:iron_ore')
    expect(r.replacement('b:deepslate_iron_ore')).toBe('a:deepslate_iron_ore')
    expect(r.replacement('b:netherrack_iron')).toBe('a:deepslate_iron_ore')
  })
})

describe('Almost Unified のレシピの段階', () => {
  it('[AU-FIELDS] 材料の物はまとめるタグに、できる物は優先の物にする。まとめない物だけなら変えない', () => {
    expect(unified({ type: 'create:milling', ingredients: [{ item: 'b:iron_ingot' }, { base: { item: 'b:iron_ingot' } }], results: [{ item: 'b:iron_ingot', count: 2 }, { item: 'x:y' }] })).toEqual({
      type: 'create:milling',
      ingredients: [{ tag: 'forge:ingots/iron' }, { base: { tag: 'forge:ingots/iron' } }],
      results: [{ item: 'a:iron_ingot', count: 2 }, { item: 'x:y' }],
    })
    expect(unified({ type: 'minecraft:smelting', ingredient: { tag: 'x:y' }, result: 'b:iron_ingot' })?.result).toBe('a:iron_ingot')
    expect(unified({ type: 'x:y', output: { tag: 'forge:ingots/iron', amount: 1 } })?.output).toEqual({ item: 'a:iron_ingot', amount: 1 })
    expect(unified({ type: 'x:y', input: { item: 'x:y' }, other: { item: 'b:iron_ingot' } })).toBeNull()
  })

  it('[AU-FIELDS] 作業台の key、鍛冶台の base と addition、Mod ごとの項目も替える', () => {
    const iron = { item: 'b:iron_ingot' }
    const tag = { tag: 'forge:ingots/iron' }
    expect(unified({ type: 'minecraft:crafting_shaped', pattern: ['#'], key: { '#': iron }, result: { item: 'x:y' } })?.key).toEqual({ '#': tag })
    expect(unified({ type: 'x:y', key: { '#': iron } })).toBeNull()
    expect(unified({ type: 'minecraft:smithing', base: iron, addition: iron, result: { item: 'x:y' } })).toMatchObject({ base: tag, addition: tag })
    expect(unified({ type: 'x:y', base: iron })).toBeNull()
    expect(unified({ type: 'mekanism:sawing', itemInput: { ingredient: iron }, mainOutput: iron })).toEqual({ type: 'mekanism:sawing', itemInput: { ingredient: tag }, mainOutput: { item: 'a:iron_ingot' } })
    expect(unified({ type: 'ae2:inscriber', ingredients: { middle: iron } })?.ingredients).toEqual({ middle: tag })
    expect(unified({ type: 'ad_astra:compressing', result: { id: 'b:iron_ingot' } })?.result).toEqual({ id: 'a:iron_ingot' })
  })

  const recipe = (id: string, json: Json): ProcessingRecipe => readRecipe(id, json, true)!
  const smelt = (item: string, time = 200, experience = 0.5) => ({ type: 'minecraft:smelting', ingredient: { tag: 'x:y' }, result: item, cookingtime: time, experience })
  const ids = (recipes: [string, Json][], unify: Json = {}, duplicates: Json | null = null, unregistered: [string, Json][] = []) => {
    const others = recipes.filter(([id]) => id.startsWith('o:')).map(([id, json]) => ({ id, type: String(json.type), json: JSON.stringify(json) }))
    const out = unifyRecipes(input(unify, duplicates), tagsOf(unify).replacements, {
      recipes: recipes.filter(([id]) => !id.startsWith('o:')).map(([id, json]) => recipe(id, json)),
      otherRecipes: others,
      unregistered: unregistered.map(([id, json]) => ({ id, type: String(json.type), json: JSON.stringify(json) })),
    })
    return [...out.recipes, ...out.otherRecipes].map((r) => r.id)
  }

  it('[AU-RECIPES] ignoredRecipes・ignoredRecipeTypes のレシピは替えない。forge:conditional の中は替えるだけで、重なりは比べない', () => {
    const run = (unify: Json, json: Json = smelt('b:iron_ingot')) => unifyRecipes(input(unify), tagsOf(unify).replacements, { recipes: [recipe('x:a', json), recipe('x:b', json)], otherRecipes: [], unregistered: [] }).recipes
    expect(run({}).map((r) => [r.id, r.results[0]!.item])).toEqual([['x:a', 'a:iron_ingot']])
    expect(run({ ignoredRecipes: ['x:.*'] }).map((r) => r.results[0]!.item)).toEqual(['b:iron_ingot', 'b:iron_ingot'])
    expect(run({ ignoredRecipeTypes: ['minecraft:smelting'] })).toHaveLength(2)
    const entry = (item: string) => ({ conditions: [{ type: 'forge:mod_loaded', modid: 'x' }], recipe: smelt(item) })
    const inside = run({}, { type: 'forge:conditional', recipes: [entry('b:iron_ingot'), entry('b:iron_ingot')] })
    expect(inside.map((r) => [r.results[0]!.item, r.otherwise?.results[0]!.item])).toEqual([['a:iron_ingot', 'a:iron_ingot'], ['a:iron_ingot', 'a:iron_ingot']])
    expect(inside[0]).not.toHaveProperty('source')
    expect(inside[0]).toHaveProperty('conditions')
  })

  it('[AU-DUPLICATE] 替えて同じになったレシピは、時間・経験値の大きいほうを残す。同じなら、替えたものの初めの ID を残す', () => {
    expect(ids([['x:a', smelt('a:iron_ingot')], ['x:b', smelt('b:iron_ingot')]])).toEqual(['x:b'])
    expect(ids([['x:a', smelt('a:iron_ingot', 300)], ['x:b', smelt('b:iron_ingot')]])).toEqual(['x:a'])
    expect(ids([['x:a', smelt('b:iron_ingot')], ['x:b', smelt('b:iron_ingot', 200, 1)]])).toEqual(['x:b'])
    const lower = { defaultDuplicateRules: { ignoredFields: [], rules: { cookingtime: 'LowerRule' } } }
    expect(ids([['x:a', smelt('b:iron_ingot', 300)], ['x:b', smelt('b:iron_ingot')]], {}, lower)).toEqual(['x:b'])
    expect(ids([['o:a', { type: 'x:y', output: 'b:iron_ingot' }], ['o:b', { type: 'x:y', output: 'a:iron_ingot' }]])).toEqual(['o:a'])
  })

  it('[AU-DUPLICATE] 替えたレシピがなければ消さない（strictMode なら消す）。比べないと書いたレシピも消さない', () => {
    const same: [string, Json][] = [['x:a', smelt('a:iron_ingot')], ['x:b', smelt('a:iron_ingot')]]
    expect(ids(same)).toEqual(['x:a', 'x:b'])
    expect(ids(same, {}, { strictMode: true })).toEqual(['x:a'])
    const two: [string, Json][] = [['x:a', smelt('b:iron_ingot')], ['x:b', smelt('b:iron_ingot')]]
    expect(ids(two, {}, { ignoredRecipes: ['x:b'] })).toEqual(['x:a', 'x:b'])
    expect(ids(two, {}, { ignoredRecipeTypes: ['minecraft:smelting'] })).toEqual(['x:a', 'x:b'])
  })

  it('[AU-DUPLICATE] 条件に合わずに登録しないレシピも、比べる相手になる', () => {
    expect(ids([['x:b', smelt('b:iron_ingot')]], {}, null, [['x:a', smelt('b:iron_ingot')]])).toEqual([])
  })

  it('[AU-DUPLICATE] 作業台のレシピは、字でなくマスごとの材料で比べる。key にない字があれば比べない', () => {
    const craft = (c: string, item = 'b:iron_ingot', pattern = [`${c} `, ` ${c}`]) => ({ type: 'minecraft:crafting_shaped', pattern, key: { [c]: { item } }, result: { item: 'x:y' } })
    expect(ids([['x:a', craft('#')], ['x:b', craft('I')]])).toEqual(['x:a'])
    expect(ids([['x:a', craft('#')], ['x:b', craft('I', 'x:z')]])).toEqual(['x:a', 'x:b'])
    expect(ids([['o:a', craft('#', 'b:iron_ingot', ['#?'])], ['o:b', craft('#', 'b:iron_ingot', ['#?'])]])).toEqual(['o:a', 'o:b'])
  })

  it('[AU-DUPLICATE] shouldSanitize なら、個数 1 を書いたものと書かないものを同じとみなす', () => {
    const mill = (result: unknown): Json => ({ type: 'create:milling', ingredients: [{ item: 'b:iron_ingot' }], results: [result] })
    const two: [string, Json][] = [['x:a', mill({ item: 'x:y' })], ['x:b', mill({ item: 'x:y', count: 1 })], ['x:c', mill({ item: 'x:y', count: 2 })]]
    expect(ids(two)).toEqual(['x:a', 'x:b', 'x:c'])
    expect(ids(two, {}, { defaultDuplicateRules: { shouldSanitize: true } })).toEqual(['x:a', 'x:c'])
  })
})

describe('Almost Unified のある Modpack を読む', () => {
  const smelt = (item: string) => JSON.stringify({ type: 'minecraft:smelting', ingredient: { item: 'x:raw' }, result: item, cookingtime: 200 })
  const load = async (extra: Record<string, string>, version = '1.20.1-0.11.0') => {
    const mods = fakeJar({
      forgeMods: [{ modId: 'a' }, { modId: 'b' }, { modId: 'x' }],
      lang: Object.fromEntries(['a', 'b', 'c'].map((m) => [m, { en_us: { [`item.${m}.iron_ingot`]: 'Iron' } }])),
      files: {
        'data/forge/tags/items/ingots/iron.json': JSON.stringify({ values: ['b:iron_ingot', 'a:iron_ingot'] }),
        'data/b/recipes/iron.json': smelt('b:iron_ingot'),
        'data/a/recipes/iron.json': smelt('a:iron_ingot'),
      },
    })
    const entries: [string, Uint8Array][] = [
      ['mods/mods.jar', mods],
      ['mods/unify.jar', fakeJar({ forgeMods: [{ modId: 'almostunified', version }] })],
      ...Object.entries(extra).map(([path, text]): [string, Uint8Array] => [path, strToU8(text)]),
    ]
    const scans: (boolean | undefined)[] = []
    const scan = async (jar: string, content: Parameters<typeof scanJarContent>[1]) => {
      scans.push(content.keepRecipeSource)
      return scanJarContent(jar, content)
    }
    const pack = await new ModpackLoader(new MemoryFileSource(entries), { scan, scripts: inlineScriptRunner }).load()
    return { pack, scans, recipes: (await pack.recipeBook()).recipes }
  }
  const CONFIG = { 'config/almostunified/unify.json': JSON.stringify(UNIFY) }

  it('[AU-RECIPES] 設定があれば、レシピをまとめる。JSON の文字は本に残さない', async () => {
    const { pack, scans, recipes } = await load(CONFIG)
    expect(scans).toEqual([true, true])
    expect(recipes.map((r) => [r.id, r.results[0]!.item])).toEqual([['b:iron', 'a:iron_ingot']])
    expect(recipes[0]).not.toHaveProperty('source')
    expect(pack.problems).toEqual([])
  })

  it('[AU-RECIPES] KubeJS のタグのイベントのあと、レシピのイベントの前に当てはめる', async () => {
    const script = `
      ServerEvents.tags('item', (e) => e.add('forge:ingots/iron', 'c:iron_ingot'))
      ServerEvents.recipes((e) => e.replaceOutput({ id: 'b:iron' }, 'a:iron_ingot', 'x:late'))`
    const c = { ...CONFIG, 'kubejs/server_scripts/a.js': script, 'kubejs/data/c/recipes/iron.json': smelt('c:iron_ingot') }
    const { recipes } = await load(c)
    expect(recipes.map((r) => [r.id, r.results[0]!.item])).toEqual([['b:iron', 'x:late']])
  })

  it('[AU-RECIPES][TP-KJS-FOR-EACH] スクリプトの recipe.json は、まとめたあとの JSON', async () => {
    const script = `ServerEvents.recipes((e) => e.forEachRecipe({ id: 'b:iron' }, (r) => e.custom({ type: 'create:milling', ingredients: [{ item: 'x:in' }], results: [{ item: r.json.toString().includes('a:iron_ingot') ? 'x:after' : 'x:before' }] }).id('x:out')))`
    const { recipes } = await load({ ...CONFIG, 'kubejs/server_scripts/a.js': script })
    expect(recipes.find((r) => r.id === 'x:out')?.results[0]!.item).toBe('x:after')
  })

  it('調べていない版と、読めない設定は、まとめずに理由を知らせる', async () => {
    const old = await load(CONFIG, '2.0.0')
    expect(old.recipes).toHaveLength(2)
    expect(old.pack.problems.map((p) => p.message)).toEqual([expect.stringContaining('調べていません')])
    expect((await load({})).pack.problems.map((p) => p.message)).toEqual([expect.stringContaining('unify.json を読めません')])
  })
})
