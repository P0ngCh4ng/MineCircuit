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
  configs: {},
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

  it('[TP-RECIPE-CONDITIONS] forge:conditional の包みの条件にも合うときだけ使う。Fabric の KubeJS 1802 は、包みの条件に合えば、いつも1つ目を使う', () => {
    const on = (mod: string) => [{ condition: 'fabric:all_mods_loaded', values: [mod] }]
    const entry = (mod: string, result: string) => ({ 'fabric:load_conditions': on(mod), recipe: { type: 'minecraft:stonecutting', ingredient: { item: 'a:b' }, result, count: 1 } })
    const read = (outer: string, takesFirst: boolean) => {
      const r = readRecipe('a:x', { type: 'forge:conditional', 'fabric:load_conditions': on(outer), recipes: [entry('ae2', 'a:first'), entry('create', 'a:second')] })!
      return registeredRecipe(r, context({ takesFirst }))?.results[0]?.item
    }
    expect([read('create', false), read('ae2', false), read('create', true), read('ae2', true)]).toEqual(['a:second', undefined, 'a:first', undefined])
  })

  it('[HP-RECIPE-CONDITIONS] Hephaestus の条件：タグの重なりと差に、入っている物があるか。タグの中身が分からなければ使う', () => {
    const tags: Record<string, string[]> = { 'c:ores': ['a:ore', 'a:raw'], 'c:raw': ['a:raw'], 'c:other': ['a:other'] }
    const ctx = context({ itemsInTag: (tag) => (tag === 'c:unknown' ? null : (tags[tag] ?? [])) })
    const both = (...list: string[]) => fabric({ condition: 'tconstruct:tag_intersection_present', tags: list }, ctx)
    expect([both('c:ores', 'c:raw'), both('c:ores', 'c:other'), both(), both('c:ores', 'c:unknown')]).toEqual([true, false, false, true])
    const difference = (base: string, ...subtracted: string[]) => ({ condition: 'tconstruct:tag_difference_present', base, subtracted })
    expect([fabric(difference('c:ores', 'c:raw'), ctx), fabric(difference('c:raw', 'c:ores'), ctx), fabric(difference('c:none'), ctx), fabric(difference('c:raw', 'c:unknown'), ctx)]).toEqual([true, false, false, true])
    expect([fabric(difference('c:none')), fabric({ condition: 'tconstruct:tag_intersection_present' }, ctx)]).toEqual([true, true])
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

  it('[TP-RECIPE-CONDITIONS] Mod の設定で決まる条件は、設定ファイルの値で決める。ファイルや項目がなければ、初期値が false のもののほかは登録する', () => {
    const toml = '#General Settings\n[general]\n\t#allow coin recipe\n\tcan_press_coins = false\n\tother = true\n'
    const deco = (config: string) => ({ condition: 'createdeco:config', config })
    const set = (configs: Record<string, string>) => context({ configs })
    expect(fabric(deco('can_press_coins'), set({ 'config/createdeco-common.toml': toml }))).toBe(false)
    expect(fabric(deco('other'), set({ 'config/createdeco-common.toml': toml }))).toBe(true)
    expect(fabric(deco('none'), set({ 'config/createdeco-common.toml': toml }))).toBe(true)
    expect(fabric(deco('can_press_coins'))).toBe(false)
    expect(fabric(deco('other'))).toBe(true)
    const json = set({ 'config/dustrial_decor.json': '{\n  "note": "true: false",\n  "enableVerticalSlabs": false\n}' })
    expect(fabric({ condition: 'dustrial_decor:config_enabled', config: 'enableVerticalSlabs' }, json)).toBe(false)
    // 条件に書く名前と、設定ファイルの項目の名前が違う Mod
    const tconstruct = set({ 'config/tconstruct-common.toml': '[recipes]\n\taddGravelToFlintRecipe = false\n\tslimeRecipeFix = true\n' })
    expect(fabric({ condition: 'tconstruct:config', prop: 'gravel_to_flint' }, tconstruct)).toBe(false)
    expect(fabric({ condition: 'tconstruct:config', prop: 'slime_recipe_fix' }, tconstruct)).toBe(true)
  })

  it('[TP-RECIPE-CONDITIONS] Mantle・CoFH Core・PneumaticCraft・Thermal・item_exists の条件（#494）', () => {
    const tags: Record<string, string[]> = { 'c:ores': ['a:ore', 'a:dense'], 'c:dense': ['a:dense'] }
    const ctx = context({ loaders: new Set<ModLoader>(['forge']), itemsInTag: (tag) => (tag === 'c:unknown' ? null : (tags[tag] ?? [])) })
    const forge = (condition: Record<string, unknown>) => meetsConditions(recipe({ conditions: [condition] }), ctx)
    for (const type of ['mantle:tag_filled', 'cofh_core:tag_exists']) expect([forge({ type, tag: 'c:full' }), forge({ type, tag: 'c:none' })]).toEqual([true, false])
    expect([forge({ type: 'pneumaticcraft:fluid_tag_present', tag: 'c:water' }), forge({ type: 'pneumaticcraft:fluid_tag_present', tag: 'c:full' })]).toEqual([true, false])
    const combined = (match: unknown, ignore?: unknown) => forge({ type: 'mantle:tag_combination_filled', match, ...(ignore ? { ignore } : {}) })
    expect([combined('c:ores', 'c:dense'), combined(['c:ores', 'c:dense']), combined('c:dense', ['c:ores']), combined(['c:ores', 'c:none']), combined([]), combined('c:unknown')]).toEqual([true, true, false, false, false, true])
    const flag = (name: string) => forge({ type: 'thermal:flag', flag: name })
    expect([flag('mod_create'), flag('mod_quark'), flag('beekeeper_armor'), flag('steel'), forge({ type: 'a:flag', flag: 'mod_quark' })]).toEqual([true, false, false, true, true])
    const exists = (item: string) => forge({ type: 'forge:item_exists', item })
    expect([exists('create:x'), exists('quark:x'), exists('stone')]).toEqual([true, false, true])
  })

  it('[TP-RECIPE-CONDITIONS] Quark の印は、分類・機能・細かい項目の全部が true のとき。oddities は Quark Oddities が要る（#494）', () => {
    const toml = [
      '[categories]', '\tbuilding = true', '\ttools = false', '\toddities = true', '', '[building]', '\t"Variant Chests" = false', '\t"Compressed Blocks" = true', '\t"More Brick Types" = false',
      '\t[building.compressed_blocks]', '\t\t"Enable Charcoal Block" = true', '\t\t"Enable Apple Crate" = false', '\t\t"Enable Cocoa Bean Sack" = false',
      '\t[building.more_brick_types]', '\t\t"Enable Dirt Bricks" = true', '[tools]', '\tTrowel = true', '[oddities]', '\tCrate = true', '[general]', '\tStray = false',
    ].join('\n')
    const on = (flag: string, mods = ['quark'], text: string | null = toml) => meetsConditions(recipe({ 'fabric:load_conditions': [{ type: 'quark:flag', flag }] }), context({ mods: new Set(mods), configs: text === null ? {} : { 'config/quark-common.toml': text } }))
    expect(['variant_chests', 'compressed_blocks', 'charcoal_block', 'apple_crate', 'cocoa_beans_sack', 'dirt_bricks', 'trowel', 'crate'].map((f) => on(f))).toEqual([false, true, true, false, false, false, false, false])
    expect(on('crate', ['quark', 'quarkoddities'])).toBe(true)
    // 条件の名前と、設定の項目の名前が違うもの
    const renamed = '[categories]\n\ttools = true\n\tbuilding = true\n[tools]\n\t"Better Stone Tool Crafting" = false\n[building]\n\t"Variant Chests" = false\n\t[building.variant_chests]\n\t\t"Enable Reverting Wooden Chests" = true'
    expect(['better_stone_tools', 'chest_reversion'].map((f) => [on(f, ['quark'], renamed), on(f, ['quark'], renamed.replaceAll('= false', '= true'))])).toEqual([[false, true], [false, true]])
    // 項目がないか、機能の項目でなければ、決めない
    expect([on('unknown'), on('stray'), on('variant_chests', ['quark'], null)]).toEqual([true, true, true])
  })

  it('[TP-RECIPE-CONDITIONS] Create: Connected の機能は、機能か、copycat の分類が false なら使わない（#494）', () => {
    const on = (feature: string, text: string) => meetsConditions(recipe({ 'fabric:load_conditions': [{ type: 'create_connected:feature_enabled', feature: `create_connected:${feature}` }] }), context({ configs: { 'config/create_connected-common.toml': text } }))
    const toml = '[features]\n\tbrake = false\n\tcopycat_slab = true\n\tcrank_wheel = true\n[feature_categories]\n\tcopycats = false\n'
    expect(['brake', 'copycat_slab', 'crank_wheel'].map((f) => on(f, toml))).toEqual([false, false, true])
    expect(on('copycat_slab', toml.replace('copycats = false', 'copycats = true'))).toBe(true)
  })

  it('[TP-RECIPE-INGREDIENTS] 差の材料は、base から subtracted を除いた物。Fabric は、そのレシピを捨てる（#494）', async () => {
    const files = {
      'data/a/recipes/dye.json': JSON.stringify({ type: 'crafting_shapeless', ingredients: [{ type: 'forge:difference', base: { tag: 'a:all' }, subtracted: { item: 'a:red' } }], result: { item: 'a:red' } }),
      'data/a/tags/items/all.json': JSON.stringify({ values: ['a:red', 'a:blue'] }),
    }
    const book = async (meta: Record<string, string>, more: [string, Uint8Array][] = []) => (await new ModpackLoader(new MemoryFileSource([['mods/a.jar', fakeJar({ files: { ...meta, ...files } })], ...more]), { scripts: inlineScriptRunner }).load()).recipeBook()
    const forge = { 'META-INF/mods.toml': 'modLoader="javafml"\n[[mods]]\nmodId="a"\nversion="1"\n[[dependencies.a]]\nmodId="forge"\n' }
    const { recipes, itemTags } = await book(forge)
    const [tag] = recipes[0]!.tags
    expect([recipes[0]!.type, tag, itemTags[tag!]]).toEqual(['minecraft:crafting_shapeless', 'difference/#a:all|a:red', ['a:blue']])
    expect((await book({ 'fabric.mod.json': JSON.stringify({ id: 'a', version: '1' }) })).recipes).toEqual([])
    // スクリプトの条件の input も、差の物だけに合う
    const kube = fakeJar({ files: { 'META-INF/mods.toml': 'modLoader="javafml"\n[[mods]]\nmodId="kubejs"\nversion="2001.6.5"\n' } })
    const removed = async (input: string) => (await book(forge, [['mods/k.jar', kube], ['kubejs/server_scripts/s.js', strToU8(`ServerEvents.recipes(e => { e.remove({ input: '${input}' }) })`)]])).recipes.length
    expect([await removed('a:red'), await removed('a:blue')]).toEqual([1, 0])
    const read = (base: unknown, subtracted: unknown) => readRecipe('a:x', { type: 'minecraft:stonecutting', ingredient: { type: 'neoforge:difference', base, subtracted }, result: 'a:y', count: 1 })?.tags
    expect(read([{ item: 'a:b' }, { tag: 'a:t' }], { tag: 'a:s' })).toEqual(['difference/a:b,#a:t|#a:s'])
    expect(read(null, { tag: 'a:s' })).toEqual([])
    expect(read({ type: 'forge:difference', base: { tag: 'a:t' }, subtracted: { tag: 'a:s' } }, { tag: 'a:u' })).toEqual([])
  })

  it('[TP-RECIPE-CONDITIONS] 入っている Mod の設定ファイルを読む', async () => {
    const coin = { type: 'create:pressing', ingredients: [{ item: 'minecraft:iron_nugget' }], results: [{ item: 'createdeco:iron_coin' }], 'fabric:load_conditions': [{ condition: 'createdeco:config', config: 'can_press_coins' }] }
    const jar = fakeJar({ files: { 'fabric.mod.json': JSON.stringify({ id: 'createdeco', version: '1' }), 'data/createdeco/recipes/coin.json': JSON.stringify(coin) } })
    const count = async (files: [string, Uint8Array][]) => (await (await new ModpackLoader(new MemoryFileSource([['mods/deco.jar', jar], ...files])).load()).recipeBook()).recipes.length
    expect(await count([])).toBe(0)
    expect(await count([['config/createdeco-common.toml', strToU8('[general]\n\tcan_press_coins = true\n')]])).toBe(1)
    expect(await count([['config/createdeco-common.toml', strToU8('[general]\n\tcan_press_coins = false\n')]])).toBe(0)
  })

  it('[TP-RECIPE-UNKNOWN-ITEM] 入っていない Mod の物を材料かできる物に書いたレシピは、使わない。読めない jar があれば使う', async () => {
    const mill = (from: string, to: string) => JSON.stringify({ type: 'create:milling', ingredients: [{ item: from }], results: [{ item: to }] })
    const files = { 'data/a/recipes/own.json': mill('a:x', 'minecraft:sand'), 'data/a/recipes/from.json': mill('b:x', 'minecraft:sand'), 'data/a/recipes/to.json': mill('a:x', 'b:x') }
    const jar = fakeJar({ files: { 'fabric.mod.json': JSON.stringify({ id: 'a', version: '1' }), ...files } })
    const ids = async (more: [string, Uint8Array][]) => (await (await new ModpackLoader(new MemoryFileSource([['mods/a.jar', jar], ...more])).load()).recipeBook()).recipes.map((r) => r.id).sort()
    expect(await ids([])).toEqual(['a:own'])
    expect(await ids([['mods/broken.jar', strToU8('x')]])).toEqual(['a:from', 'a:own', 'a:to'])
  })

  it('[TP-RECIPE-CRAFTING-KINDS] 作業台のレシピと同じに動くほかの Mod の種類は、作業台のレシピとして使う。まわりの空きも照合するものは使わない', async () => {
    const shaped = (type: string, pattern: string[]) => JSON.stringify({ type, pattern, key: { S: { item: 'a:x' } }, result: { item: 'a:y' } })
    const files = {
      'data/a/recipes/bag.json': shaped('travelersbackpack:backpack_shaped', ['SS', ' S']),
      'data/a/recipes/loose.json': JSON.stringify({ type: 'travelersbackpack:backpack_shapeless', ingredients: [{ item: 'a:x' }], result: { item: 'a:y' } }),
      'data/a/recipes/full.json': shaped('reborncore:padded', ['S S', ' S ', 'S S']),
      'data/a/recipes/left.json': shaped('reborncore:padded', ['S  ', 'S  ', 'S  ']),
      'data/a/recipes/bad.json': JSON.stringify({ type: 'reborncore:padded', key: {}, result: { item: 'a:y' } }),
    }
    const jar = fakeJar({ files: { 'fabric.mod.json': JSON.stringify({ id: 'a', version: '1' }), ...files } })
    const { recipes } = await (await new ModpackLoader(new MemoryFileSource([['mods/a.jar', jar]])).load()).recipeBook()
    expect(recipes.map((r) => `${r.id} ${r.type}`).sort()).toEqual(['a:bag minecraft:crafting_shaped', 'a:full minecraft:crafting_shaped', 'a:loose minecraft:crafting_shapeless'])
  })

  it('[TP-RECIPE-SUBSTITUTES] Yttr の代わりに使える物を、物を名指しする材料に足す。タグの材料には足さない', async () => {
    const files = {
      'data/a/yttr_substitutes.json': JSON.stringify({ 'a:pure?': 'a:x', 'a:odd': 1 }),
      'data/a/recipes/mill.json': JSON.stringify({ type: 'create:milling', ingredients: [{ item: 'a:x' }], results: [{ item: 'a:x' }] }),
      'data/a/recipes/tag.json': JSON.stringify({ type: 'create:milling', ingredients: [{ tag: 'a:t' }], results: [{ item: 'a:y' }] }),
      'data/a/recipes/mix.json': JSON.stringify({ type: 'create:mixing', ingredients: [{ item: 'a:x' }, { item: 'a:y' }], results: [{ item: 'a:y' }] }),
      'data/a/recipes/grid.json': JSON.stringify({ type: 'minecraft:crafting_shaped', pattern: ['S ', 'SS'], key: { S: { item: 'a:x' } }, result: { item: 'a:y' } }),
      'data/a/recipes/seq.json': JSON.stringify({ type: 'create:sequenced_assembly', ingredient: { item: 'a:x' }, transitionalItem: { item: 'a:y' }, loops: 1, results: [{ item: 'a:y' }], sequence: [{ type: 'create:deploying', ingredients: [{ item: 'a:y' }, { item: 'a:x' }], results: [{ item: 'a:y' }] }] }),
      'data/a/tags/items/t.json': JSON.stringify({ values: ['a:x'] }),
    }
    const exact = { item: 'a:x', 'yttr:no_substitution': true }
    Object.assign(files, {
      'data/a/recipes/exact.json': JSON.stringify({ type: 'create:milling', ingredients: [exact], results: [{ item: 'a:y' }] }),
      'data/a/recipes/half.json': JSON.stringify({ type: 'minecraft:crafting_shapeless', ingredients: [exact, { item: 'a:x' }], result: { item: 'a:y' } }),
    })
    const jar = fakeJar({ files: { 'fabric.mod.json': JSON.stringify({ id: 'a', version: '1' }), ...files } })
    const book = async (more: [string, Uint8Array][] = []) => (await new ModpackLoader(new MemoryFileSource([['mods/a.jar', jar], ...more])).load()).recipeBook()
    const { recipes } = await book()
    const of = (id: string) => recipes.find((r) => r.id === id)!
    expect(of('a:mill')).toMatchObject({ items: ['a:x', 'a:pure'], results: [{ item: 'a:x' }] })
    expect(of('a:tag')).toMatchObject({ items: [], tags: ['a:t'] })
    expect(of('a:mix').ingredients?.map((i) => i.items)).toEqual([['a:x', 'a:pure'], ['a:y']])
    expect(of('a:grid').grid?.rows?.map((row) => row.map((c) => c?.items ?? null))).toEqual([[['a:x', 'a:pure'], null], [['a:x', 'a:pure'], ['a:x', 'a:pure']]])
    expect(JSON.stringify(of('a:seq').sequence)).toContain('a:pure')
    // 足さない印のある材料
    expect(of('a:exact')).toMatchObject({ items: ['a:x'], ingredients: [{ items: ['a:x'] }] })
    expect(of('a:half').grid?.ingredients.map((i) => i.items)).toEqual([['a:x'], ['a:x', 'a:pure']])
    // 同じ場所のファイルは、一番上のものだけを使う
    const kube = fakeJar({ files: { 'fabric.mod.json': JSON.stringify({ id: 'kubejs', version: '1802.5.5-build.569' }) } })
    const replaced = await book([['mods/kubejs.jar', kube], ['kubejs/data/a/yttr_substitutes.json', strToU8(JSON.stringify({ 'a:other': 'a:y' }))]])
    expect(replaced.recipes.find((r) => r.id === 'a:mill')?.items).toEqual(['a:x'])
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
