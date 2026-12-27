import { strToU8 } from 'fflate'
import { describe, expect, it } from 'vitest'
import { fakeJar } from '../../../../tests/fixtures/fakeJar'
import { MemoryFileSource } from '../../memoryFileSource'
import type { ModLoader } from '../modMetadata'
import { ModpackLoader } from '../modpackLoader'
import { fakeClientJar } from '../../../../tests/fixtures/fakeGameFolder'
import { inlineScriptRunner } from '../kubejsScripts/runScripts'
import { registeredRecipe, readRecipe, type ConditionContext, type ProcessingRecipe } from './index'

const context = (over: Partial<ConditionContext> = {}): ConditionContext => ({
  loaders: new Set<ModLoader>(['fabric']),
  mods: new Set(['create']),
  modsComplete: true,
  itemTagFilled: (tag) => tag === 'c:full',
  fluidTagFilled: (tag) => tag === 'c:water',
  ...over,
})
const recipe = (conditions: Record<string, unknown>) =>
  readRecipe('a:x', { type: 'create:milling', ingredients: [{ item: 'a:b' }], results: [{ item: 'a:c' }], ...conditions })!
const meetsConditions = (r: ProcessingRecipe, ctx: ConditionContext) => registeredRecipe(r, ctx) !== null
const fabric = (condition: unknown, ctx = context()) => meetsConditions(recipe({ 'fabric:load_conditions': [condition] }), ctx)
const neo = (condition: unknown) => meetsConditions(recipe({ 'neoforge:conditions': [condition] }), context({ loaders: new Set<ModLoader>(['neoforge']) }))

describe('レシピの条件（#376）', () => {
  it('[TP-RECIPE-CONDITIONS] 条件を書いていないレシピは持たず、いつも使う', () => {
    expect(recipe({})).not.toHaveProperty('conditions')
    expect(meetsConditions(recipe({}), context())).toBe(true)
  })

  it('[TP-RECIPE-CONDITIONS] Fabric の条件：Mod が全部・どれか入っているか、タグに物があるか、not・and・or', () => {
    const mods = (condition: string, ...values: string[]) => ({ condition: `fabric:${condition}`, values })
    expect(fabric(mods('all_mods_loaded', 'create', 'fabric'))).toBe(true)
    expect(fabric(mods('all_mods_loaded', 'create', 'tconstruct'))).toBe(false)
    expect(fabric(mods('any_mod_loaded', 'create', 'tconstruct'))).toBe(true)
    expect(fabric(mods('any_mod_loaded', 'tconstruct'))).toBe(false)
    expect(fabric(mods('item_tags_populated', 'c:full'))).toBe(true)
    expect(fabric(mods('item_tags_populated', 'c:none'))).toBe(false)
    expect(fabric(mods('fluid_tags_populated', 'c:water'))).toBe(true)
    expect(fabric(mods('fluid_tags_populated', 'c:full'))).toBe(false)
    const absent = mods('all_mods_loaded', 'tconstruct')
    expect(fabric({ condition: 'fabric:not', value: absent })).toBe(true)
    expect(fabric({ condition: 'fabric:and', values: [mods('all_mods_loaded', 'create'), absent] })).toBe(false)
    expect(fabric({ condition: 'fabric:or', values: [mods('all_mods_loaded', 'create'), absent] })).toBe(true)
  })

  it('[TP-RECIPE-CONDITIONS] Forge・NeoForge の条件：mod_loaded・tag_empty・true・false', () => {
    expect(neo({ type: 'neoforge:mod_loaded', modid: 'create' })).toBe(true)
    expect(neo({ type: 'neoforge:mod_loaded', modid: 'ae2' })).toBe(false)
    expect(neo({ type: 'neoforge:tag_empty', tag: 'c:none' })).toBe(true)
    expect(neo({ type: 'neoforge:tag_empty', tag: 'c:full' })).toBe(false)
    expect(neo({ type: 'neoforge:true' })).toBe(true)
    expect(neo({ type: 'neoforge:false' })).toBe(false)
  })

  it('[TP-RECIPE-CONDITIONS] Crafts & Additions の条件：液体のタグに物があるか', () => {
    expect(neo({ type: 'createaddition:has_fluid_tag', fluidTag: 'c:water' })).toBe(true)
    expect(neo({ type: 'createaddition:has_fluid_tag', fluidTag: 'c:creosote' })).toBe(false)
  })

  it('[TP-RECIPE-CONDITIONS] forge:conditional は、条件に合う最初のレシピを使う。読めない項目は飛ばす', () => {
    const entry = (mod: string, result: string) => ({
      'fabric:load_conditions': [{ condition: 'fabric:all_mods_loaded', values: [mod] }],
      recipe: { type: 'minecraft:stonecutting', ingredient: { item: 'a:b' }, result, count: 1 },
    })
    const read = (...recipes: unknown[]) => {
      const r = readRecipe('a:x', { type: 'forge:conditional', recipes })
      return r && registeredRecipe(r, context())?.results[0]?.item
    }
    expect(read(entry('create', 'a:first'), entry('create', 'a:second'))).toBe('a:first')
    expect(read(entry('ae2', 'a:first'), 'oops', { recipe: { type: 'a:unknown' } }, entry('create', 'a:second'))).toBe('a:second')
    expect(read({ recipe: { type: 'minecraft:stonecutting', ingredient: { item: 'a:b' }, result: 'a:always', count: 1 } })).toBe('a:always')
    expect(read(entry('ae2', 'a:first'))).toBeUndefined()
    expect(readRecipe('a:x', { type: 'forge:conditional' })).toBeNull()
  })

  it('[TP-RECIPE-CONDITIONS] 分からない条件で決められなければ使う。分かる条件に1つでも合わなければ使わない', () => {
    const absent = { condition: 'fabric:all_mods_loaded', values: ['tconstruct'] }
    for (const unknown of [{ condition: 'a:other' }, 'oops', { condition: 'fabric:all_mods_loaded' }]) {
      expect(fabric(unknown)).toBe(true)
      expect(fabric({ condition: 'fabric:not', value: unknown })).toBe(true)
      expect(meetsConditions(recipe({ 'fabric:load_conditions': [unknown, absent] }), context())).toBe(false)
    }
    expect(meetsConditions(recipe({ 'fabric:load_conditions': 'oops' }), context())).toBe(true)
    // 読めない jar があれば、一覧にない Mod は入っているかもしれない
    expect(fabric(absent, context({ modsComplete: false }))).toBe(true)
  })

  it('[TP-RECIPE-CONDITIONS] Modpack のローダーの項目だけを見る', () => {
    const r = recipe({ conditions: [{ type: 'forge:mod_loaded', modid: 'ae2' }] })
    expect(meetsConditions(r, context())).toBe(true)
    expect(meetsConditions(r, context({ loaders: new Set<ModLoader>(['forge']) }))).toBe(false)
  })

  it('[TP-RECIPE-CONDITIONS] Modpack を読むと、相手の Mod がないレシピは一覧に入らない。provides の名前は入っているとする', async () => {
    const need = (id: string, mod: string) => ({
      [`data/a/recipes/${id}.json`]: JSON.stringify({ type: 'create:milling', ingredients: [{ item: 'a:b' }], results: [{ item: 'a:c' }], 'fabric:load_conditions': [{ condition: 'fabric:all_mods_loaded', values: [mod] }] }),
    })
    const jar = fakeJar({ files: { 'fabric.mod.json': JSON.stringify({ id: 'a', version: '1', provides: ['old_a', 1] }), ...need('own', 'a'), ...need('provided', 'old_a'), ...need('absent', 'tconstruct') } })
    const ids = async (files: [string, Uint8Array][]) => (await (await new ModpackLoader(new MemoryFileSource(files)).load()).recipeBook()).recipes.map((r) => r.id).sort()
    expect(await ids([['mods/a.jar', jar]])).toEqual(['a:own', 'a:provided'])
    expect(await ids([['mods/a.jar', jar], ['mods/broken.jar', new Uint8Array([1, 2, 3])]])).toEqual(['a:absent', 'a:own', 'a:provided'])
  })

  it('[TP-RECIPE-CONDITIONS] KubeJS のスクリプトを動かしたときは、スクリプトのあとのタグで条件を調べる。読めないデータパックがあれば決めない（#376）', async () => {
    const jar = fakeJar({
      files: {
        'fabric.mod.json': JSON.stringify({ id: 'kubejs', version: '1802.5.5-build.569' }),
        'data/a/recipes/x.json': JSON.stringify({ type: 'create:milling', ingredients: [{ item: 'minecraft:dirt' }], results: [{ item: 'minecraft:sand' }], 'fabric:load_conditions': [{ condition: 'fabric:item_tags_populated', values: ['a:t'] }] }),
        'data/a/tags/items/t.json': JSON.stringify({ values: [] }),
      },
    })
    const ids = async (script: string, more: [string, Uint8Array][] = []) => {
      const source = new MemoryFileSource([['versions/1.18.2/1.18.2.jar', fakeClientJar()], ['mods/a.jar', jar], ['kubejs/server_scripts/s.js', strToU8(script)], ...more])
      const pack = await new ModpackLoader(source, { scripts: inlineScriptRunner }).load()
      return (await pack.recipeBook()).recipes.map((r) => r.id)
    }
    expect(await ids('')).toEqual([])
    expect(await ids(`onEvent('item.tags', e => { e.add('a:t', 'minecraft:stone') })`)).toEqual(['a:x'])
    // startup のスクリプトが足す物は登録にある。どこにもない namespace の物は数えない
    const pack = `onEvent('item.tags', e => { e.add('a:t', 'pack:ingot') })`
    expect(await ids(pack)).toEqual([])
    expect(await ids(pack, [['kubejs/startup_scripts/i.js', strToU8(`onEvent('item.registry', e => { e.create('pack:ingot') })`)]])).toEqual(['a:x'])
    const openLoader = fakeJar({ files: { 'fabric.mod.json': JSON.stringify({ id: 'openloader', version: '12.0.1' }) } })
    expect(await ids('', [['mods/o.jar', openLoader], ['config/openloader/data/bad.zip', new Uint8Array([1, 2])]])).toEqual(['a:x'])
  })
})
