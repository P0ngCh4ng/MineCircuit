import { describe, expect, it } from 'vitest'
import type { ProcessingRecipe } from '../recipes'
import { runKubeJsScripts } from './runScripts'
import { readRecipe } from '../recipes'
import { isKubeJs6, kubejsFluidBucket, kubejsVersionLine, type ScriptRunInput } from './scriptTypes'
import { KUBEJS_2101_NO_CHANCE } from './scriptValues'

const wheat: ProcessingRecipe = {
  id: 'create:milling/wheat',
  type: 'create:milling',
  items: ['minecraft:wheat'],
  tags: [],
  duration: 150,
  results: [{ item: 'create:wheat_flour', count: 1, chance: 1 }],
}
const ironOre: ProcessingRecipe = {
  id: 'create:crushing/iron_ore',
  type: 'create:crushing',
  items: [],
  tags: ['c:ores/iron'],
  duration: 250,
  results: [{ item: 'create:crushed_raw_iron', count: 1, chance: 1 }],
}

function run(scripts: Record<string, string>, over: Partial<ScriptRunInput> = {}) {
  return runKubeJsScripts({
    files: Object.entries(scripts).map(([path, text]) => ({ path, text })),
    recipes: [wheat, ironOre],
    itemTags: { 'c:ores/iron': { replace: false, values: ['minecraft:iron_ore'] } },
    blockTags: {},
    fluidTags: {},
    modIds: ['create', 'minecraft'],
    ...over,
  })
}

const byId = (out: ReturnType<typeof run>, id: string) => out.recipes.find((r) => r.id === id)

describe('runKubeJsScripts（1.18 の書き方）', () => {
  it('[TP-KJS-EVENTS][TP-KJS-RECIPE-CALLS][TP-KJS-ITEMS] onEvent の recipes で createMilling を足し、配列と forEach で並べたものも集める', () => {
    const out = run({
      'recipes/milling.js': `
        (function () {
          onEvent('recipes', (event) => {
            const list = [
              { input: 'minecraft:rooted_dirt', output: 'minecraft:dirt', chance: 1 },
              { input: 'farmersdelight:straw', output: 'minecraft:string', chance: 0.5 },
            ]
            list.forEach((r) => {
              event.recipes.createMilling([Item.of(r.output).withChance(r.chance)], r.input).processingTime(70)
            })
          })
        })()
      `,
    })
    expect(out.summary).toMatchObject({ files: 1, added: 2, removed: 0, replaced: 0, errors: [], failed: null })
    expect(byId(out, 'kubejs:script/recipes/milling/1')).toEqual({
      id: 'kubejs:script/recipes/milling/1',
      type: 'create:milling',
      items: ['minecraft:rooted_dirt'],
      tags: [],
      duration: 70,
      results: [{ item: 'minecraft:dirt', count: 1, chance: 1 }],
      ingredients: [{ items: ['minecraft:rooted_dirt'], tags: [] }],
    })
    expect(byId(out, 'kubejs:script/recipes/milling/2')?.results).toEqual([{ item: 'minecraft:string', count: 1, chance: 0.5 }])
  })

  it('[TP-KJS-RECIPE-CALLS][TP-KJS-FILTERS] 扇風機の処理のレシピ（#235）：smelting・blasting・smoking・create.splashing・createHaunting を足し、種類で消せる', () => {
    const out = run({
      'fan.js': `
        ServerEvents.recipes(event => {
          event.smelting('minecraft:copper_ingot', 'minecraft:raw_copper').id('pack:copper')
          event.blasting('2x minecraft:iron_ingot', '#c:raw_materials/iron').id('pack:iron')
          event.recipes.minecraft.smoking('minecraft:cooked_beef', 'minecraft:beef').id('pack:beef')
          event.recipes.create.splashing([Item.of('minecraft:clay_ball').withChance(0.5)], 'minecraft:gravel').id('pack:wash')
          event.recipes.createHaunting('minecraft:soul_sand', 'minecraft:sand').id('pack:haunt')
          event.campfireCooking('minecraft:cooked_cod', 'minecraft:cod')
          event.smelting('minecraft:glass', 'minecraft:sand').id('pack:glass')
          event.remove({ type: 'minecraft:smelting', output: 'minecraft:glass' })
        })
      `,
    })
    expect(byId(out, 'pack:copper')).toEqual({
      id: 'pack:copper',
      type: 'minecraft:smelting',
      items: ['minecraft:raw_copper'],
      tags: [],
      duration: 200,
      results: [{ item: 'minecraft:copper_ingot', count: 1, chance: 1 }],
    })
    expect(byId(out, 'pack:iron')).toMatchObject({ type: 'minecraft:blasting', tags: ['c:raw_materials/iron'], results: [{ item: 'minecraft:iron_ingot', count: 2, chance: 1 }] })
    expect(byId(out, 'pack:beef')).toMatchObject({ type: 'minecraft:smoking', items: ['minecraft:beef'] })
    expect(byId(out, 'pack:wash')).toMatchObject({ type: 'create:splashing', results: [{ item: 'minecraft:clay_ball', count: 1, chance: 0.5 }] })
    expect(byId(out, 'pack:haunt')).toMatchObject({ type: 'create:haunting', items: ['minecraft:sand'] })
    // スクリプトで足したレシピは、消す相手にならない（どの版も。#342）
    expect(byId(out, 'pack:glass')).toMatchObject({ type: 'minecraft:smelting' })
    // 焚き火の料理は読まない
    expect(out.recipes.some((r) => r.items.includes('minecraft:cod'))).toBe(false)
  })

  it('[TP-KJS-RECIPE-CALLS][TP-RECIPE-CRAFTING] メカニカルクラフターのレシピ（#235）：shaped・shapeless・create.mechanical_crafting・createMechanicalCrafting', () => {
    const out = run({
      'craft.js': `
        ServerEvents.recipes(event => {
          event.shaped('4x minecraft:torch', ['C', 'S'], { C: ['minecraft:coal', 'minecraft:charcoal'], S: '#c:rods/wooden' }).id('pack:torch')
          event.shapeless('minecraft:mushroom_stew', ['minecraft:bowl', '2x minecraft:red_mushroom', ['minecraft:brown_mushroom', 'minecraft:crimson_fungus']]).id('pack:stew')
          event.recipes.create.mechanical_crafting('create:crushing_wheel', [' A ', 'AAA', ' A '], { A: 'create:andesite_alloy' }).id('pack:wheel')
          event.recipes.createMechanicalCrafting('minecraft:diamond', ['AA'], { A: 'minecraft:coal' }).id('pack:diamond')
          event.shapeless('a:dough', [{ type: 'pneumaticcraft:fluid', amount: 1000, fluid: 'minecraft:water' }, 'a:flour']).id('pack:dough')
          event.recipes.minecraft.crafting_shapeless('minecraft:stick', ['minecraft:bamboo', 'minecraft:bamboo']).id('pack:stick')
        })
      `,
    })
    expect(byId(out, 'pack:torch')).toMatchObject({
      type: 'minecraft:crafting_shaped',
      results: [{ item: 'minecraft:torch', count: 4 }],
      grid: {
        rows: [[{ items: ['minecraft:coal', 'minecraft:charcoal'], tags: [] }], [{ items: [], tags: ['c:rods/wooden'] }]],
        ingredients: [],
        mirrored: true,
      },
    })
    expect(byId(out, 'pack:stew')?.grid?.ingredients).toEqual([
      { items: ['minecraft:bowl'], tags: [] },
      { items: ['minecraft:red_mushroom'], tags: [] },
      { items: ['minecraft:red_mushroom'], tags: [] },
      { items: ['minecraft:brown_mushroom', 'minecraft:crimson_fungus'], tags: [] },
    ])
    expect(byId(out, 'pack:wheel')).toMatchObject({ type: 'create:mechanical_crafting', items: ['create:andesite_alloy'] })
    expect(byId(out, 'pack:wheel')?.grid?.rows?.[0]).toEqual([null, { items: ['create:andesite_alloy'], tags: [] }, null])
    expect(byId(out, 'pack:diamond')).toMatchObject({ type: 'create:mechanical_crafting' })
    expect(byId(out, 'pack:dough')!.grid!.ingredients).toEqual([
      { items: ['minecraft:water_bucket', 'pneumaticcraft:small_tank', 'pneumaticcraft:medium_tank', 'pneumaticcraft:large_tank', 'pneumaticcraft:huge_tank'], tags: [] },
      { items: ['a:flour'], tags: [] },
    ])
    expect(byId(out, 'pack:stick')).toMatchObject({ type: 'minecraft:crafting_shapeless' })
  })

  it('[TP-KJS-RECIPE-CALLS] スパウト・ドレインのレシピ（#235）：create.filling は液体の材料（Fluid.of・{ fluidTag }）も持つ', () => {
    const out = run({
      'fluid.js': `
        ServerEvents.recipes(event => {
          event.recipes.create.filling('minecraft:honey_bottle', ['minecraft:glass_bottle', Fluid.of('create:honey', 250)]).id('pack:honey')
          event.recipes.createFilling('minecraft:experience_bottle', ['minecraft:glass_bottle', { fluidTag: 'c:experience', amount: 250 }]).id('pack:xp')
          event.recipes.create.emptying([Fluid.of('create:honey', 250), 'minecraft:glass_bottle'], 'minecraft:honey_bottle').id('pack:drain')
        })
      `,
    })
    expect(byId(out, 'pack:honey')).toMatchObject({
      type: 'create:filling',
      items: ['minecraft:glass_bottle'],
      results: [{ item: 'minecraft:honey_bottle' }],
      fluids: ['create:honey'],
      fluidTags: [],
    })
    expect(byId(out, 'pack:xp')).toMatchObject({ fluids: [], fluidTags: ['c:experience'] })
    expect(byId(out, 'pack:drain')).toMatchObject({ type: 'create:emptying', items: ['minecraft:honey_bottle'], results: [{ item: 'minecraft:glass_bottle' }] })
    expect(byId(out, 'pack:drain')?.fluids).toBeUndefined()
  })

  it('[TP-KJS-FILTERS] 条件の type に namespace がなければ minecraft: だけを補う（どの版も。#265・#342）', () => {
    const glass: ProcessingRecipe = {
      id: 'minecraft:glass',
      type: 'minecraft:smelting',
      items: ['minecraft:sand'],
      tags: [],
      duration: 200,
      results: [{ item: 'minecraft:glass', count: 1, chance: 1 }],
    }
    const script = `
      onEvent('recipes', event => {
        event.remove({ type: 'smelting' })
        event.remove({ type: 'milling' })
        event.remove({ type: 'unknownType' })
      })
    `
    const out = run({ 'types.js': script }, { recipes: [wheat, ironOre, glass] })
    expect(out.recipes.map((r) => r.id)).toEqual(['create:milling/wheat', 'create:crushing/iron_ore'])
    const kept = run({ 'keep.js': `onEvent('recipes', event => { event.remove({ type: 'other:milling' }); event.remove({ type: 'deploying' }) })` })
    expect(kept.recipes.map((r) => r.id)).toEqual(['create:milling/wheat', 'create:crushing/iron_ore'])
    // 正規表現は種類の ID の中を探す（`g` の旗でも毎回はじめから）
    const re = run({ 're.js': `onEvent('recipes', event => { event.remove({ type: /crush/g }) })` })
    expect(re.recipes.map((r) => r.id)).toEqual(['create:milling/wheat'])
  })

  it('[TP-KJS-FILTERS][TP-KJS-REPLACE] remove・replaceInput（2つの引数の古い書き方も）を当てはめる', () => {
    const out = run({
      'a.js': `
        onEvent('recipes', event => {
          event.remove({ type: 'create:milling', output: 'create:wheat_flour' })
          event.replaceInput('#c:ores/iron', 'minecraft:deepslate_iron_ore')
        })
      `,
    })
    expect(byId(out, 'create:milling/wheat')).toBeUndefined()
    expect(byId(out, 'create:crushing/iron_ore')).toMatchObject({ items: ['minecraft:deepslate_iron_ore'], tags: [] })
    expect(out.summary).toMatchObject({ removed: 1, replaced: 1 })
  })

  it('[TP-KJS-REPLACE] 並びのあるレシピは、マスごとに材料を替える。先の物は配列でもよい（#376）', () => {
    const shaped = (id: string, type: string) => readRecipe(id, { type, pattern: ['AB', ' A'], key: { A: { item: 'a:x' }, B: { item: 'a:y' } }, result: { item: 'a:z' } })!
    const recipes = [
      shaped('a:shaped', 'minecraft:crafting_shaped'),
      readRecipe('a:loose', { type: 'minecraft:crafting_shapeless', ingredients: [{ item: 'a:x' }, { item: 'a:y' }], result: { item: 'a:z' } })!,
      shaped('a:other', 'computercraft:turtle'),
      readRecipe('a:bag', { type: 'travelersbackpack:backpack_shapeless', ingredients: [{ item: 'a:x' }], result: { item: 'a:z' } })!,
      readRecipe('a:none', { type: 'minecraft:crafting_shapeless', ingredients: [{ item: 'a:y' }], result: { item: 'a:z' } })!,
    ]
    const after = (line: string, modVersions: Record<string, string>) => run({ 'a.js': `onEvent('recipes', event => { ${line} })` }, { recipes, modVersions })
    const script = `event.replaceInput({}, 'a:x', ['a:p', 'a:q'])`
    const out = after(script, KJS_1802)
    const cells = byId(out, 'a:shaped')!.grid!.rows!.map((row) => row.map((c) => c?.items ?? null))
    expect(cells).toEqual([[['a:p', 'a:q'], ['a:y']], [null, ['a:p', 'a:q']]])
    expect(byId(out, 'a:shaped')!.items).toEqual(['a:p', 'a:q', 'a:y'])
    expect(byId(out, 'a:loose')!.grid!.ingredients.map((i) => i.items)).toEqual([['a:p', 'a:q'], ['a:y']])
    // KubeJS の表にない種類は、1802 では key を替えず ingredients を替える。ほかの版では替えない
    expect(byId(out, 'a:other')!.items).toEqual(['a:x', 'a:y'])
    expect(byId(out, 'a:bag')!.items).toEqual(['a:p', 'a:q'])
    expect(out.summary.replaced).toBe(3)
    expect(byId(after(script, KJS_2101), 'a:bag')!.items).toEqual(['a:x'])
    const results = (modVersions: Record<string, string>) => byId(after(`event.replaceOutput({}, 'a:z', 'a:w')`, modVersions), 'a:bag')!.results[0].item
    expect([results(KJS_1802), results(KJS_2101)]).toEqual(['a:w', 'a:z'])
  })

  it('[TP-KJS-REPLACE] 電気で動く機械のレシピは、1802 だけが替える。個数は残り、NBT の条件は全部消える。先の物が2つ以上ならレシピがなくなる', () => {
    const machine = (id: string, ingredients: object[]) => readRecipe(id, { type: 'techreborn:grinder', power: 2, time: 10, ingredients, results: [{ item: 'a:z' }] })!
    const recipes = [
      machine('a:many', [{ item: 'a:x', count: 4 }, { item: 'a:cell', count: 3, nbt: 'empty' }, { fluid: 'a:f', holder: 'a:x' }]),
      machine('a:none', [{ item: 'a:cell', nbt: 'empty' }]),
      readRecipe('a:roll', { type: 'techreborn:rolling_machine', power: 5, time: 10, shaped: { pattern: ['A'], key: { A: { item: 'a:x' } }, result: { item: 'a:z' } } })!,
    ]
    const after = (line: string, modVersions: Record<string, string>) => run({ 'a.js': `onEvent('recipes', event => { ${line} })` }, { recipes, modVersions })
    const one = after(`event.replaceInput({}, 'a:x', '#a:t')`, KJS_1802)
    expect(byId(one, 'a:many')).toMatchObject({ items: ['a:cell'], tags: ['a:t'] })
    expect(byId(one, 'a:many')!.powered!.inputs).toEqual([{ items: [], tags: ['a:t'], count: 4 }, { items: ['a:cell'], tags: [], count: 3 }, recipes[0]!.powered!.inputs[2]])
    expect([byId(one, 'a:none'), byId(one, 'a:roll')]).toEqual([recipes[1], recipes[2]])
    expect(byId(after(`event.replaceInput({}, 'a:x', '#a:t')`, KJS_2101), 'a:many')).toEqual(recipes[0])
    const two = after(`event.replaceInput({}, 'a:x', ['a:p', 'a:q'])`, KJS_1802)
    expect([byId(two, 'a:many'), two.summary.removed]).toEqual([undefined, 1])
    const results = (modVersions: Record<string, string>) => ['a:none', 'a:roll'].map((id) => byId(after(`event.replaceOutput({}, 'a:z', 'a:w')`, modVersions), id)!.results[0]!.item)
    expect([results(KJS_1802), results(KJS_2101)]).toEqual([['a:w', 'a:z'], ['a:z', 'a:z']])
  })

  it('[HP-RECIPE-KJS] Hephaestus のレシピは、replaceInput・replaceOutput で変わらない。できる物で消すことはできる', () => {
    const recipes = [readRecipe('a:cast', { type: 'tconstruct:casting_table', cast: { item: 'a:x' }, fluid: { name: 'a:f', amount: 9000 }, result: 'a:z', cooling_time: 60 })!]
    const after = (line: string) => run({ 'a.js': `onEvent('recipes', event => { ${line} })` }, { recipes, modVersions: KJS_1802 }).recipes
    expect(recipes[0]!.molten).toBeDefined()
    expect(after(`event.replaceInput({}, 'a:x', 'a:p'); event.replaceOutput({}, 'a:z', 'a:w')`)).toEqual(recipes)
    expect(after(`event.remove({ output: 'a:z' })`)).toEqual([])
    // 消す条件の input は、溶かす物と型に合う
    expect(after(`event.remove({ type: 'tconstruct:casting_table', input: 'a:x' })`)).toEqual([])
    expect(after(`event.remove({ input: 'a:y' })`)).toEqual(recipes)
    const ore = readRecipe('a:ore', { type: 'tconstruct:melting', ingredient: { type: 'forge:difference', base: { tag: 'a:ores' }, subtracted: { item: 'a:rich' } }, result: { fluid: 'a:f', amount: 9000 }, temperature: 500, time: 60 })!
    const left = (input: string) => run({ 'a.js': `onEvent('recipes', event => { event.remove({ input: '${input}' }) })` }, { recipes: [ore], itemTags: { 'a:ores': { replace: false, values: ['a:poor', 'a:rich'] } }, modVersions: KJS_1802 }).recipes.length
    expect(['a:poor', '#a:ores', 'a:rich'].map(left)).toEqual([0, 0, 1])
  })

  it('[HP-FUEL-KJS] Hephaestus の燃料は、消しても残り、先に読んだものが前に並ぶ', () => {
    const fuel = (name: string, duration: number) => ({ type: 'tconstruct:melting_fuel', fluid: { name, amount: 4050 }, duration, temperature: 1000 })
    const recipes = [readRecipe('a:lava', fuel('minecraft:lava', 100))!]
    const after = (line: string) => run({ 'a.js': `onEvent('recipes', event => { ${line} })` }, { recipes, modVersions: KJS_1802 }).recipes.map((r) => `${r.id} ${r.duration}`)
    const add = (id = '') => `event.custom(${JSON.stringify(fuel('minecraft:lava', 150))})${id}`
    expect(after(`event.remove({ id: 'a:lava' }); ${add()}`)).toEqual(['a:lava 100', 'kubejs:script/a/1 150'])
    expect(after(`event.remove({}); ${add(`.id('a:lava')`)}`)).toEqual(['a:lava 100', 'kubejs:script/a/1 150'])
    // スクリプトで足したものどうしは、後のものに替わる
    expect(after(`${add(`.id('a:new')`)}`)).toEqual(['a:lava 100', 'a:new 150'])
  })

  it('[TP-KJS-FILTERS][TP-KJS-REPLACE] 1802 の output は、NBT の付いたできる物に合わない。タグなら合う。ほかの版は NBT を見ない（#376）', () => {
    const recipes = [
      readRecipe('a:plain', { type: 'create:milling', ingredients: [{ item: 'a:x' }], results: [{ item: 'a:sword' }] })!,
      readRecipe('a:enchanted', { type: 'create:milling', ingredients: [{ item: 'a:y' }], results: [{ item: 'a:sword', nbt: '{RepairCost:1}' }] })!,
    ]
    const itemTags = { 'a:swords': { replace: false, values: ['a:sword'] } }
    const after = (line: string, modVersions: Record<string, string>) =>
      run({ 'a.js': `onEvent('recipes', event => { ${line} })` }, { recipes, itemTags, modVersions }).recipes.map((r) => `${r.id} ${r.results[0].item}`)
    expect(after(`event.remove({ output: 'a:sword' })`, KJS_1802)).toEqual(['a:enchanted a:sword'])
    expect(after(`event.remove({ output: '#a:swords' })`, KJS_1802)).toEqual([])
    expect(after(`event.replaceOutput({}, 'a:sword', 'a:axe')`, KJS_1802)).toEqual(['a:plain a:axe', 'a:enchanted a:sword'])
    expect(after(`event.remove({ output: 'a:sword' })`, {})).toEqual([])
  })

  it('[TP-KJS-FLUIDS] 液体の材料に書いた NBT（薬の種類）を読む（#376）', () => {
    const out = run({
      'a.js': `onEvent('recipes', event => {
        event.recipes.createFilling('a:b', ['a:c', { fluid: 'create:potion', amount: 2025, nbt: { Bottle: 'REGULAR', Potion: 'minecraft:swiftness' } }]).id('pack:potion')
        event.recipes.createFilling('a:b', ['a:d', { fluid: 'create:potion', amount: 2025 }]).id('pack:any')
      })`,
    })
    expect(byId(out, 'pack:potion')?.fluidIngredients).toEqual([
      { fluids: ['create:potion'], fluidTags: [], nbt: { key: 'tag', snbt: expect.stringContaining('minecraft:swiftness') } },
    ])
    expect(byId(out, 'pack:any')?.fluidIngredients).toEqual([{ fluids: ['create:potion'], fluidTags: [] }])
  })

  it('[TP-KJS-TAGS] item.tags のイベントでタグを変え、レシピの条件でもそのタグを使う', () => {
    const out = run({
      'tags.js': `onEvent('item.tags', e => { e.add('c:ores/iron', ['minecraft:raw_iron_block', '#c:ores/deep']); e.remove('c:ores/iron', 'minecraft:iron_ore') })`,
      'z.js': `onEvent('recipes', e => { e.remove({ input: 'minecraft:raw_iron_block' }) })`,
    })
    expect(out.itemTags['c:ores/iron'].values).toEqual(['minecraft:raw_iron_block', '#c:ores/deep'])
    expect(byId(out, 'create:crushing/iron_ore')).toBeUndefined()
  })
})

describe('runKubeJsScripts（ブロック・液体のタグ。#310）', () => {
  const tags = {
    blockTags: { 'create:fan_transparent': { replace: false, values: ['create:sail_frame', 'minecraft:iron_bars'] } },
    fluidTags: { 'minecraft:water': { replace: false, values: ['minecraft:water'] } },
  }

  it('[TP-KJS-TAGS] 1.18 の block.tags・tags.blocks・tags.fluids で、ブロック・液体のタグを変える。アイテムのタグは変えない', () => {
    const out = run(
      {
        'a.js': `onEvent('tags.blocks', e => { e.add('create:fan_transparent', 'pack:grate'); e.remove('create:fan_transparent', 'minecraft:iron_bars') })`,
        'b.js': `onEvent('block.tags', e => e.add('create:passive_boiler_heaters', ['pack:stove', '#minecraft:campfires']))`,
        'c.js': `onEvent('tags.fluids', e => e.removeAll('minecraft:water'))`,
        'd.js': `onEvent('fluid.tags', e => e.get('create:fan_processing_catalysts/splashing').add('pack:brine'))`,
      },
      tags,
    )
    expect(out.blockTags).toEqual({
      'create:fan_transparent': { replace: false, values: ['create:sail_frame', 'pack:grate'] },
      'create:passive_boiler_heaters': { replace: false, values: ['pack:stove', '#minecraft:campfires'] },
    })
    expect(out.fluidTags).toEqual({
      'minecraft:water': { replace: true, values: [] },
      'create:fan_processing_catalysts/splashing': { replace: false, values: ['pack:brine'] },
    })
    expect(out.itemTags).toEqual({ 'c:ores/iron': { replace: false, values: ['minecraft:iron_ore'] } })
  })

  it('[TP-KJS-TAGS] 値はいくつでも並べて書ける（足す・外す・全部のタグから外す）', () => {
    const out = run({
      'a.js': `
        ServerEvents.tags('block', e => {
          e.add('pack:a', 'pack:x', '#pack:y', ['pack:z', 'pack:w'])
          e.get('pack:b').add('pack:x', 'pack:z', 'pack:w', 'pack:v')
          e.get('pack:b').remove('pack:x', 'pack:z')
          e.remove('pack:a', 'pack:z', '#pack:y')
          e.add('pack:c', 'pack:k', 'pack:w', 'pack:v')
          e.removeAllTagsFrom('pack:w', 'pack:v')
        })
      `,
    }, tags)
    expect([out.blockTags['pack:a'].values, out.blockTags['pack:b'].values, out.blockTags['pack:c'].values]).toEqual([['pack:x'], [], ['pack:k']])
  })

  it('[TP-KJS-TAGS] 正規表現と @Mod は、その種類の登録から選ぶ。登録の手がかりがなければ数える', () => {
    const script = { 'a.js': `ServerEvents.tags('block', e => { e.add('pack:a', /_ore$/, '@gears', '/^pack:s/'); e.add('pack:b', 'pack:x') })` }
    const registry = { namespaces: ['gears', 'pack'], items: ['pack:item_ore'], blocks: ['pack:tin_ore', 'gears:box', 'pack:slab', 'pack:log'], fluids: [] }
    const modVersions = { kubejs: '2001.6.5-build.26' }
    expect(run(script, { ...tags, registry, modVersions }).blockTags['pack:a'].values).toEqual(['pack:tin_ore', 'gears:box', 'pack:slab'])
    const none = run(script, { ...tags, registry: null, modVersions })
    expect([none.blockTags['pack:a'].values, none.blockTags['pack:b'].values]).toEqual([[], ['pack:x']])
    expect(none.summary.unsupported).toEqual([{ name: 'タグの値 /正規表現/', count: 2 }, { name: 'タグの値 @Mod', count: 1 }])
  })

  it('[TP-KJS-TAGS] 1.19 からの ServerEvents.tags の block・fluid（minecraft: 付きも）。知らない種類は呼ばない', () => {
    const out = run(
      {
        'a.js': `
          ServerEvents.tags('block', e => e.add('create:fan_transparent', 'pack:grate'))
          ServerEvents.tags('minecraft:fluid', e => e.add('minecraft:water', 'pack:brine'))
          ServerEvents.tags('entity_type', e => e.add('c:x', 'minecraft:pig'))
          ServerEvents.tags(42, e => e.add('c:y', 'minecraft:stone'))
        `,
      },
      tags,
    )
    expect(out.blockTags['create:fan_transparent']?.values).toEqual(['create:sail_frame', 'minecraft:iron_bars', 'pack:grate'])
    expect(out.fluidTags['minecraft:water']?.values).toEqual(['minecraft:water', 'pack:brine'])
    expect(Object.keys(out.blockTags)).toEqual(['create:fan_transparent'])
    expect(Object.keys(out.itemTags)).toEqual(['c:ores/iron'])
  })
})

describe('runKubeJsScripts（1.19 からの書き方）', () => {
  it('[TP-KJS-EVENTS][TP-KJS-RECIPE-CALLS][TP-KJS-IDS][TP-KJS-ITEMS] ServerEvents.recipes で create.milling・custom を足し、id で ID を決める', () => {
    const out = run({
      'kubejs.js': `
        ServerEvents.recipes(event => {
          event.recipes.create.crushing(['2x minecraft:gravel', CreateItem.of('minecraft:flint', 0.25)], '#c:cobblestones').id('pack:gravel')
          event.custom({ type: 'create:mixing', ingredients: [{ item: 'minecraft:sand' }], results: [{ id: 'minecraft:clay' }], processing_time: 40 })
          event.custom({ type: 'minecraft:crafting_shaped', pattern: ['A'] })
          event.shaped('minecraft:stick', ['A'], { A: 'minecraft:oak_planks' })
        })
        ServerEvents.tags('item', e => e.add('c:cobblestones', 'minecraft:cobblestone'))
        ServerEvents.tags('block', e => e.add('c:x', 'minecraft:stone'))
      `,
    })
    expect(byId(out, 'pack:gravel')).toEqual({
      id: 'pack:gravel',
      type: 'create:crushing',
      items: [],
      tags: ['c:cobblestones'],
      ingredients: [{ items: [], tags: ['c:cobblestones'] }],
      // processingTime を呼ばなければ、kubejs-create と同じく 100
      duration: 100,
      results: [
        { item: 'minecraft:gravel', count: 2, chance: 1 },
        { item: 'minecraft:flint', count: 1, chance: 0.25 },
      ],
    })
    expect(out.recipes.find((r) => r.type === 'create:mixing')).toMatchObject({ items: ['minecraft:sand'], duration: 40 })
    // 作業台のレシピは、パターンとキーがそろっていれば足す（メカニカルクラフター。#235）
    expect(out.recipes.find((r) => r.type === 'minecraft:crafting_shaped')).toMatchObject({ items: ['minecraft:oak_planks'], results: [{ item: 'minecraft:stick' }] })
    expect(out.itemTags['c:cobblestones'].values).toEqual(['minecraft:cobblestone'])
    expect(out.itemTags['c:x']).toBeUndefined()
    expect(out.summary).toMatchObject({ added: 3, unsupported: [], errors: [] })
  })

  it('[TP-KJS-ORDER] priority の大きいファイルの定数を、後のファイルから使える（大域は1つ）', () => {
    const out = run({
      'constants.js': `const mB = 81`,
      'mix.js': `ServerEvents.recipes(e => { e.recipes.create.mixing('minecraft:clay', 'minecraft:sand').processingTime(mB) })`,
    })
    expect(out.recipes.find((r) => r.type === 'create:mixing')?.duration).toBe(81)
  })

  it('[TP-RECIPE-HEAT] ベイスンのレシピの .heated()・.superheated()・.heatRequirement() で熱の条件を付ける。液体の材料も持つ（#283）', () => {
    const out = run({
      'heat.js': `
        ServerEvents.recipes(e => {
          e.recipes.create.mixing('minecraft:a', ['minecraft:sand', Fluid.of('minecraft:water', 250)]).heated().id('pack:a')
          e.recipes.createCompacting('minecraft:b', 'minecraft:sand').superheated().processingTime(5).id('pack:b')
          e.recipes.create.mixing('minecraft:c', 'minecraft:sand').heatRequirement('SUPERHEATED').heatRequirement('none').id('pack:c')
          e.recipes.create.milling('minecraft:d', 'minecraft:sand').heated().id('pack:d')
        })`,
    })
    const by = (id: string) => out.recipes.find((r) => r.id === id)
    expect(by('pack:a')).toMatchObject({ heat: 'heated', fluids: ['minecraft:water'] })
    expect(by('pack:b')).toMatchObject({ heat: 'superheated', duration: 5 })
    expect(by('pack:c')).not.toHaveProperty('heat')
    expect(by('pack:d')).not.toHaveProperty('heat')
  })

  it('[TP-SEQ-READ] 組み立て工程：段に書いたレシピは工程の中にだけ入り、.transitionalItem()・.loops() を付ける。できる物の確率は重み（#308）', () => {
    const out = run({
      'seq.js': `
        ServerEvents.recipes(e => {
          let inter = 'create:incomplete_pm'
          e.recipes.createSequencedAssembly([
            Item.of('create:precision_mechanism').withChance(120.0),
            Item.of('create:golden_sheet').withChance(40.0),
          ], 'create:golden_sheet', [
            e.recipes.createDeploying(inter, [inter, 'create:cogwheel']).keepHeldItem(),
            e.recipes.createPressing(inter, inter),
            { type: 'create:cutting', ingredients: [{ item: inter }], results: [{ item: inter }] },
          ]).transitionalItem(inter).loops(3).id('pack:pm')
          e.recipes.create.sequenced_assembly(['minecraft:a'], 'minecraft:b', [e.recipes.create.milling('minecraft:c', 'minecraft:d')]).id('pack:bad')
          e.recipes.create.sequenced_assembly(['minecraft:a'], 'minecraft:b', e.recipes.create.pressing('minecraft:c', 'minecraft:b')).transitionalItem('#c:x').loops(1.5).id('pack:one')
          e.recipes.create.milling('minecraft:x', 'minecraft:y').transitionalItem('a:b').loops(2).id('pack:mill')
        })`,
    })
    const by = (id: string) => out.recipes.find((r) => r.id === id)
    expect(by('pack:pm')).toMatchObject({
      type: 'create:sequenced_assembly',
      items: ['create:golden_sheet'],
      transitionalItem: 'create:incomplete_pm',
      loops: 3,
      results: [
        { item: 'create:precision_mechanism', chance: 0.75 },
        { item: 'create:golden_sheet', chance: 0.25 },
      ],
    })
    expect(by('pack:pm')?.sequence?.map((s) => s.type)).toEqual(['create:deploying', 'create:pressing', 'create:cutting'])
    expect(by('pack:pm')?.sequence?.[0]?.keepHeldItem).toBe(true)
    // 段のレシピは、それだけでは足さない。段に使えない種類の段があれば、工程も足さない（その段も足さない）
    expect(out.recipes.filter((r) => r.type === 'create:deploying' || r.type === 'create:pressing' || r.type === 'create:cutting')).toEqual([])
    expect(by('pack:bad')).toBeUndefined()
    expect(out.recipes.filter((r) => r.type === 'create:milling').map((r) => r.id)).toEqual(['create:milling/wheat', 'pack:mill'])
    // 段が1つなら配列でなくてもよい。タグの途中の物・整数でない繰り返しは付けない
    expect(by('pack:one')?.sequence).toHaveLength(1)
    expect(by('pack:one')).not.toHaveProperty('transitionalItem')
    expect(by('pack:one')).not.toHaveProperty('loops')
    expect(by('pack:mill')).not.toHaveProperty('transitionalItem')
    expect(by('pack:mill')).not.toHaveProperty('loops')
    // できる物の確率は、ほかのレシピでは 1 で抑える
    const chance = run({ 'c.js': `ServerEvents.recipes(e => { e.recipes.create.milling([Item.of('minecraft:a').withChance(5)], 'minecraft:b').id('pack:c') })` })
    expect(chance.recipes.find((r) => r.id === 'pack:c')?.results).toEqual([{ item: 'minecraft:a', count: 1, chance: 1 }])
  })

  it('[TP-KJS-SEQ][TP-SEQ-READ] 1.18（onEvent）の組み立て工程は kubejs-create 1802 と同じ：初期値を付け、段を前から見て、使えない段で止まる（#324）', () => {
    const out = run({
      'seq.js': `
        onEvent('recipes', e => {
          let inter = 'create:incomplete_pm'
          e.recipes.createSequencedAssembly(['create:precision_mechanism'], 'create:golden_sheet', [
            e.recipes.createDeploying(inter, [inter, 'create:cogwheel']),
            e.recipes.createPressing(inter, inter),
          ]).id('pack:pm')
          e.recipes.createSequencedAssembly(['minecraft:a'], 'minecraft:b', [
            e.recipes.createDeploying('minecraft:x1', ['minecraft:b', 'minecraft:c']).id('pack:d1'),
            e.recipes.createMilling('minecraft:x2', 'minecraft:b').id('pack:m1'),
            e.recipes.createPressing('minecraft:x3', 'minecraft:b').id('pack:p1'),
          ]).id('pack:bad')
          e.recipes.createSequencedAssembly(['minecraft:a'], 'minecraft:b', [
            { type: 'create:cutting', ingredients: [{ item: 'minecraft:b' }], results: [{ item: 'minecraft:b' }] },
            e.recipes.createPressing('minecraft:x4', 'minecraft:b').id('pack:p2'),
          ]).id('pack:json')
          e.recipes.createSequencedAssembly(['minecraft:a'], 'minecraft:b', [e.recipes.createPressing('minecraft:x5', 'minecraft:b').id('pack:p3')])
            .transitionalItem('minecraft:t').loops(2).id('pack:set')
          e.recipes.createSequencedAssembly(['minecraft:a'], 'minecraft:b', []).id('pack:empty')
        })`,
    })
    const by = (id: string) => byId(out, id)
    // 途中の物と繰り返しを書かなければ、precision_mechanism と 4
    expect(by('pack:pm')).toMatchObject({ transitionalItem: 'create:precision_mechanism', loops: 4 })
    expect(by('pack:pm')?.sequence?.map((s) => s.type)).toEqual(['create:deploying', 'create:pressing'])
    expect(by('pack:set')).toMatchObject({ transitionalItem: 'minecraft:t', loops: 2 })
    // 使えない段（milling）で止まる：工程も、そこまでの段も足さず、後の段は残る。JSON の段でも止まる
    expect(by('pack:bad')).toBeUndefined()
    expect(by('pack:json')).toBeUndefined()
    expect(by('pack:empty')).toBeUndefined()
    expect(out.recipes.filter((r) => r.type !== 'create:sequenced_assembly' && r.id.startsWith('pack:')).map((r) => r.id).sort()).toEqual([
      'pack:p1',
      'pack:p2',
    ])
    expect(out.recipes.filter((r) => r.type === 'create:deploying')).toEqual([])
  })

  it('[TP-DEPLOYER-HELD] デプロイヤーのレシピの .keepHeldItem() で、手の物を減らさない（#308）', () => {
    const out = run({
      'deploy.js': `
        ServerEvents.recipes(e => {
          e.recipes.create.deploying('create:cogwheel', ['create:shaft', '#minecraft:planks']).keepHeldItem().id('pack:a')
          e.recipes.createItemApplication('create:andesite_casing', ['create:andesite_alloy', 'minecraft:stripped_oak_log']).id('pack:b')
          e.recipes.create.milling('minecraft:d', 'minecraft:sand').keepHeldItem().id('pack:c')
        })`,
    })
    const by = (id: string) => out.recipes.find((r) => r.id === id)
    expect(by('pack:a')).toMatchObject({
      type: 'create:deploying',
      keepHeldItem: true,
      ingredients: [{ items: ['create:shaft'], tags: [] }, { items: [], tags: ['minecraft:planks'] }],
    })
    expect(by('pack:b')).toMatchObject({ type: 'create:item_application', results: [{ item: 'create:andesite_casing' }] })
    expect(by('pack:b')).not.toHaveProperty('keepHeldItem')
    expect(by('pack:c')).not.toHaveProperty('keepHeldItem')
  })

  it('[TP-RECIPE-INGREDIENT-LIST][TP-RECIPE-STONECUTTING] 材料の並び（個数の分だけ並べる。配列はどれか1つ）、液体の材料の並び、できる液体。石切台のレシピ（#283）', () => {
    const out = run({
      'list.js': `
        onEvent('recipes', e => {
          e.recipes.createMixing(['minecraft:a', Fluid.of('create:chocolate', 250)], ['2x minecraft:iron_nugget', ['minecraft:sand', '#c:sand'], Fluid.of('minecraft:water', 250), { fluidTag: 'c:milk', amount: 250 }]).id('pack:mix')
          e.recipes.createCompacting(Fluid.of('minecraft:lava', 100), 'minecraft:cobblestone').id('pack:lava')
          e.recipes.createMilling('minecraft:b', '99x minecraft:stone').id('pack:many')
          e.recipes.createFilling('minecraft:c', ['minecraft:glass_bottle', Fluid.of('minecraft:water', 250)]).id('pack:fill')
          e.stonecutting(Item.of('minecraft:stone_slab', 2), 'minecraft:stone').id('pack:slab')
          e.recipes.minecraft.stonecutting('minecraft:stone_bricks', '#c:stones').id('pack:bricks')
          e.recipes.createMilling('minecraft:d', [Fluid.of('minecraft:water', 1)]).id('pack:air')
        })`,
    })
    const by = (id: string) => out.recipes.find((r) => r.id === id)
    const nugget = { items: ['minecraft:iron_nugget'], tags: [] }
    expect(by('pack:mix')).toMatchObject({
      ingredients: [nugget, nugget, { items: ['minecraft:sand'], tags: ['c:sand'] }],
      fluidIngredients: [
        { fluids: ['minecraft:water'], fluidTags: [] },
        { fluids: [], fluidTags: ['c:milk'] },
      ],
      fluidResults: ['create:chocolate'],
      results: [{ item: 'minecraft:a' }],
    })
    expect(by('pack:lava')).toMatchObject({ results: [], fluidResults: ['minecraft:lava'] })
    expect(by('pack:many')?.ingredients).toHaveLength(64)
    // スパウトのレシピはできる液体を持たない
    expect(by('pack:fill')).not.toHaveProperty('fluidResults')
    expect(by('pack:fill')?.fluidIngredients).toEqual([{ fluids: ['minecraft:water'], fluidTags: [] }])
    expect(by('pack:slab')).toEqual({
      id: 'pack:slab',
      type: 'minecraft:stonecutting',
      items: ['minecraft:stone'],
      tags: [],
      duration: 0,
      results: [{ item: 'minecraft:stone_slab', count: 2, chance: 1 }],
    })
    expect(by('pack:bricks')).toMatchObject({ type: 'minecraft:stonecutting', tags: ['c:stones'] })
    expect(by('pack:air')?.ingredients).toEqual([])
  })

  it('[TP-KJS-FOR-EACH] forEachRecipe・findRecipes は、条件に合うレシピだけを渡す', () => {
    const out = run({
      'each.js': `
        ServerEvents.recipes(event => {
          event.forEachRecipe({ type: 'create:milling' }, r => {
            event.recipes.create.milling('minecraft:stick', r.getId()).id('pack:from_' + r.getType().replace(':', '_'))
          })
          global.found = event.findRecipes({ mod: 'create' }).map(r => r.id).join(',')
          global.none = event.findRecipes({ type: 'farmersdelight:cooking' }).length
          event.custom({ type: 'create:milling', ingredients: [{ item: 'minecraft:' + global.none }], results: [{ id: 'minecraft:stone' }] }).id('pack:none')
          event.custom({ type: 'create:milling', ingredients: [{ item: 'minecraft:x' }], results: [{ id: 'minecraft:stone' }] }).id('pack:' + global.found.split(',').length)
        })
      `,
    })
    expect(out.summary.errors).toEqual([])
    // 石臼のレシピ（小麦）だけを渡す。粉砕は渡さない
    expect(out.recipes.filter((r) => r.id.startsWith('pack:from_')).map((r) => r.id)).toEqual(['pack:from_create_milling'])
    // その種類のレシピがなければ、見つからない
    expect(byId(out, 'pack:none')?.items).toEqual(['minecraft:0'])
    // create のレシピは2つ（石臼と粉砕）
    expect(byId(out, 'pack:2')).toBeDefined()
  })

  /** 読み方の表にない種類のレシピ */
  const other = (id: string, data: Record<string, unknown>) => ({ id, type: String(data.type), json: JSON.stringify(data) })
  const others = [
    other('kitchen:soup', {
      type: 'kitchen:cooking',
      ingredients: [{ item: 'x:sauce' }, { tag: 'x:dough' }, { item: 'x:onion' }, [{ item: 'x:cod' }, { item: 'x:salmon' }]],
      result: { item: 'kitchen:soup' },
    }),
    other('kitchen:table', { type: 'kitchen:table', tags: ['x:planks'] }),
    other('kitchen:cut', { type: 'kitchen:cutting', group: 'g', ingredients: [{ item: 'x:log' }], result: [{ item: 'x:stripped', count: 2 }, { item: 'x:bark' }] }),
  ]

  it('[TP-KJS-FOR-EACH] 読み方の表にない種類のレシピも、JSON を読んで別のレシピの元にできる。結果には入れない', () => {
    const out = run(
      {
        'each.js': `
          onEvent('recipes', event => {
            event.forEachRecipe({ type: 'kitchen:table' }, r => {
              JSON.parse(r.json.toString()).tags.forEach(tag => {
                Ingredient.of('#' + tag).getStacks().forEach(s => {
                  event.custom({ type: 'create:cutting', ingredients: [{ tag: tag }], results: [{ item: s.id }] }).id('pack:saw/' + s.id.split(':')[1])
                })
              })
            })
            event.forEachRecipe({ type: 'kitchen:cutting' }, r => {
              const list = Utils.newList()
              r.json.get('result').asJsonArray.forEach(e => list.push(e))
              list.reverse()
              event.custom({ type: 'create:cutting', ingredients: r.json.get('ingredients'), results: list, processingTime: 50 }).id('pack:cut')
            })
            event.forEachRecipe({ type: 'kitchen:cooking' }, r => {
              const name = r.getOriginalRecipeResult().getId().split(':')[1]
              const inputs = r.json.get('ingredients').deepCopy()
              for (let i = 0; i < inputs.size(); i++) {
                if (inputs.get(i).getClass() != 'class com.google.gson.JsonObject') continue
                if (inputs.get(i).has('tag')) inputs.remove(inputs.get(i))
                else if (inputs.get(i).get('item').asString == 'x:sauce') {
                  const $JsonObject = java('com.google.gson.JsonObject')
                  const fluid = new $JsonObject()
                  fluid.add('fluid', 'x:sauce_fluid')
                  fluid.add('amount', 250)
                  inputs.set(i, fluid)
                }
              }
              event.recipes.createMixing({ fluid: 'kubejs:' + name, amount: 250 }, inputs).heatRequirement('heated').id('pack:mix')
            })
          })
        `,
      },
      { otherRecipes: others, modVersions: { kubejs: '1802.5.5', kubejs_create: '1802.2.4' }, itemTags: { 'x:planks': { replace: false, values: ['x:oak', 'x:pine'] } } },
    )
    expect(out.summary.errors).toEqual([])
    expect(byId(out, 'pack:saw/oak')).toMatchObject({ tags: ['x:planks'], results: [{ item: 'x:oak' }] })
    expect(byId(out, 'pack:saw/pine')).toBeDefined()
    expect(byId(out, 'pack:cut')).toMatchObject({ items: ['x:log'], duration: 50, results: [{ item: 'x:bark', count: 1 }, { item: 'x:stripped', count: 2 }] })
    expect(byId(out, 'pack:mix')).toMatchObject({
      heat: 'heated',
      fluids: ['x:sauce_fluid'],
      fluidAmount: 250,
      ingredients: [
        { items: ['x:onion'], tags: [] },
        { items: ['x:cod', 'x:salmon'], tags: [] },
      ],
      fluidResults: ['kubejs:soup'],
    })
    expect(out.recipes.filter((r) => r.id.startsWith('kitchen:'))).toEqual([])
    // 登録にあるか調べられないので、タグを開いた物の数だけ数える。ほかは再現した
    expect(out.summary.unsupported).toEqual([{ name: 'getObjectIds で登録にあるか分からない ID', count: 2 }])
  })

  describe('[TP-KJS-FOR-EACH] 読み方の表にある種類のレシピの JSON を、スクリプトが変える', () => {
    const chamber = (id: string, fluid: string) =>
      readRecipe(
        id,
        {
          type: 'industrialforegoing:dissolution_chamber',
          input: [{ item: 'x:ore' }],
          inputFluid: `{Amount:100,FluidName:"${fluid}"}`,
          output: { item: 'x:gem', count: 1 },
          processingTime: 50,
        },
        true,
      )!
    const recipes = [chamber('x:latex', 'x:latex'), chamber('x:water', 'minecraft:water')]
    const edit = (body: string, kubejs = '2001.6.5', after = '') =>
      run(
        { 'json.js': `ServerEvents.recipes(event => { event.forEachRecipe({ type: 'industrialforegoing:dissolution_chamber' }, recipe => { ${body} }); ${after} })` },
        { recipes, modVersions: { kubejs } },
      )
    const swap = `
      const fluid = recipe.json.get('inputFluid').asString
      if (fluid.includes('x:latex')) {
        recipe.json.remove('inputFluid')
        recipe.json.addProperty('inputFluid', fluid.replace('x:latex', 'y:plastic'))
      }`

    it('2001 では、変えた JSON からレシピを作る。結果に JSON の文字は残さない', () => {
      const out = edit(swap)
      expect(out.summary.errors).toEqual([])
      expect(out.summary.unsupported).toEqual([])
      expect(byId(out, 'x:latex')?.fluids).toEqual(['y:plastic'])
      expect(byId(out, 'x:water')?.fluids).toEqual(['minecraft:water'])
      expect(out.recipes.some((r) => r.source !== undefined)).toBe(false)
    })

    it('2001 では、読めない JSON にすると、レシピがなくなる', () => {
      const out = edit("recipe.json.remove('inputFluid')", '2001.6.5', "event.custom({ type: 'create:milling', ingredients: [], results: [] }).id('n:' + event.countRecipes({}))")
      expect(out.recipes.map((r) => r.id)).toEqual(['n:0'])
    })

    it('ほかの版では、読めるが、変えたことは数えるだけにする', () => {
      const out = edit(swap, '1902.6.2')
      expect(byId(out, 'x:latex')?.fluids).toEqual(['x:latex'])
      expect(out.summary.unsupported).toEqual([{ name: 'recipe.json の書き換え', count: 1 }])
    })

    it('ほかの関数で変えたあとと、JSON を持たないレシピは、再現しないものとして数える', () => {
      const out = run(
        {
          'json.js': `ServerEvents.recipes(event => {
            const [view] = event.findRecipes({ id: 'x:latex' })
            view.json.get('inputFluid')
            event.replaceInput({}, 'x:ore', 'x:dust')
            view.json
            event.forEachRecipe({ id: 'x:water' }, r => { r.json })
            event.forEachRecipe({ id: 'x:bare' }, r => { r.json })
          })`,
        },
        { recipes: [...recipes, { ...recipes[0]!, id: 'x:bare', source: undefined }], modVersions: { kubejs: '2001.6.5' } },
      )
      expect(byId(out, 'x:latex')?.items).toEqual(['x:dust'])
      expect(out.summary.unsupported).toEqual([{ name: 'レシピの json', count: 3 }])
    })
  })

  it('[TP-KJS-FOR-EACH][TP-KJS-FILTERS] 読み方の表にない種類のレシピも、消したら渡さない。物・種類・group・ID で選べる', () => {
    const count = (setup: string, filter: string) => {
      const out = run(
        { 'a.js': `ServerEvents.recipes(e => { ${setup}; const n = e.countRecipes(${filter}); e.custom({ type: 'create:milling', ingredients: [], results: [] }).id('n:' + n + (e.containsRecipe(${filter}) ? 'y' : 'n')) })` },
        { otherRecipes: others },
      )
      expect(out.summary.errors).toEqual([])
      return out.recipes.find((r) => r.id.startsWith('n:'))?.id
    }
    expect(count('', "{ mod: 'kitchen' }")).toBe('n:3y')
    expect(count("e.remove({ type: 'kitchen:cooking' })", "{ mod: 'kitchen' }")).toBe('n:2y')
    expect(count("e.remove({ output: 'kitchen:soup' })", "{ type: 'kitchen:cooking' }")).toBe('n:0n')
    expect(count('', "{ input: 'x:salmon' }")).toBe('n:1y')
    expect(count('', "{ group: 'g' }")).toBe('n:1y')
    // できる物は1つ目だけ
    expect(count('', "{ output: 'x:bark' }")).toBe('n:0n')
    expect(count('', "{ id: 'kitchen:table' }")).toBe('n:1y')
  })

  it('[TP-KJS-ITEMS] 個数は amount とも書ける', () => {
    const out = run({ 'a.js': `onEvent('recipes', e => e.recipes.createMixing('x:c', [{ item: 'x:a', amount: 2 }, { fluid: 'x:f', amount: 9 }]).id('pack:m'))` })
    expect(byId(out, 'pack:m')?.ingredients).toEqual([{ items: ['x:a'], tags: [] }, { items: ['x:a'], tags: [] }])
  })

  it('[TP-KJS-GLOBALS] Platform.isLoaded は Modpack の Mod の一覧で答える', () => {
    const out = run({
      'a.js': `ServerEvents.recipes(e => { if (Platform.isLoaded('mekanism')) e.remove('*'); if (Platform.isLoaded('create')) e.remove({ id: 'create:milling/wheat' }) })`,
    })
    expect(out.recipes.map((r) => r.id)).toEqual(['create:crushing/iron_ore'])
  })
})

describe('runKubeJsScripts（うまく動かないとき）', () => {
  it('[TP-KJS-ERRORS] 知らない呼び出しは数えて何もしない。エラーのファイルは残りを飛ばし、次のファイルは動く', () => {
    const out = run({
      'a.js': `ServerEvents.recipes(e => { const C = Java.loadClass('net.minecraft.Foo'); C.bar(); e.server.runCommandSilent('x'); e.remove({ output: 'create:wheat_flour', weird: 1 }) })`,
      'b.js': `fetch('x'); onEvent('recipes', e => e.remove('create:milling/wheat'))`,
      'c.js': `onEvent('recipes', e => { throw new Error('壊れた') })`,
      'd.js': `onEvent('recipes', e => e.remove({ id: 'create:crushing/iron_ore' }))`,
    })
    expect(out.summary.unsupported.map((u) => u.name)).toEqual(
      expect.arrayContaining(['Java.loadClass', 'レシピのイベントの server', 'レシピの条件 weird']),
    )
    expect(out.summary.errors).toEqual([
      { path: 'b.js', message: 'fetch is not defined' },
      { path: 'c.js', message: '壊れた' },
    ])
    // a.js の知らない項目 weird は飛ばし、output で小麦のレシピを消す（#344）。b.js は登録の前に止まる。d.js は動く
    expect(out.recipes.map((r) => r.id)).toEqual([])
  })

  it('[TP-KJS-GLOBALS][TP-KJS-UNKNOWN-ITEM] 知らない大域・Java のクラス・物の知らない項目は、何もしない値にして続ける', () => {
    const out = run({
      'a.js': `
        const $TreeMap = Java.loadClass('java.util.TreeMap')
        const m = new $TreeMap()
        NativeEvents.onEvent('x', () => {})
        settings.logAddedRecipes = true
        onEvent('recipes', e => {
          e.recipes.createMilling(Item.of('minecraft:dirt').ignoreNBT(), Ingredient.of('#c:ores/iron').or('minecraft:stone')).processingTime(5)
          if (!Ingredient.of(/abc.*/).test('minecraft:stone')) e.remove({ id: 'create:milling/wheat' })
        })
      `,
    })
    expect(out.summary.errors).toEqual([])
    expect(out.recipes.map((r) => r.id)).toEqual(['create:crushing/iron_ore', 'kubejs:script/a/1'])
    expect(out.recipes[1]).toMatchObject({ tags: ['c:ores/iron'], duration: 5, results: [{ item: 'minecraft:dirt', count: 1, chance: 1 }] })
    expect(out.summary.unsupported.map((u) => u.name)).toEqual(
      expect.arrayContaining(['Java.loadClass', '大域の NativeEvents', 'Ingredient.of(/正規表現/)']),
    )
  })

  it('[TP-KJS-ERRORS] 構文の誤りのファイルもエラーにして続ける', () => {
    const out = run({ 'a.js': 'onEvent(', 'b.js': `onEvent('recipes', e => e.remove('*'))` })
    expect(out.summary.errors.map((e) => e.path)).toEqual(['a.js'])
    expect(out.recipes).toEqual([])
  })
})

describe('runKubeJsScripts（安全）', () => {
  // スクリプトから見えたものを、作り物の KubeJS の global に書いてもらい、外から読む
  function probe(code: string): Record<string, unknown> {
    const seen: Record<string, unknown> = {}
    const out = run({
      'probe.js': `
        const seen = {}
        const t = (name, f) => { try { seen[name] = f() } catch (e) { seen[name] = 'throws' } }
        ${code}
        onEvent('recipes', e => { Object.keys(seen).forEach(k => e.recipes.createMilling(k + '=' + String(seen[k]), 'minecraft:stone')) })
      `,
    })
    for (const r of out.recipes) {
      const m = /^minecraft:(.+?)=(.*)$/.exec(r.results[0]?.item ?? '')
      if (m) seen[m[1]] = m[2]
    }
    expect(out.summary.errors).toEqual([])
    return seen
  }

  it('[TP-KJS-STARTUP] startup_scripts/ の global を先に入れる。イベントと数えた呼び出しは残さず、変数は分ける（#363）', () => {
    const out = run(
      {
        'a.js': `
          const { mB } = global.fluids
          onEvent('recipes', (event) => {
            event.recipes.createMilling(Item.of('minecraft:dirt', mB), typeof hidden === 'undefined' ? 'x:hidden' : 'x:a').processingTime(global.time)
          })
        `,
      },
      {
        startupFiles: [
          { path: 'fluids.js', text: `const hidden = 1; global.fluids = Object.freeze({ mB: 2 }); global.time = 40; java('x.Y'); NotKnown.call()` },
          { path: 'broken.js', text: `onEvent('recipes', (event) => { event.recipes.createMilling('x:y', 'x:z') }); onEvent('item.tags', () => {}); throw new Error('だめ')` },
        ],
      },
    )
    expect(out.summary).toMatchObject({ files: 1, added: 1, errors: [{ path: 'startup_scripts/broken.js', message: 'だめ' }] })
    expect(out.summary.unsupported.some((u) => u.name.includes('NotKnown') || u.name.includes('java'))).toBe(false)
    expect(byId(out, 'kubejs:script/a/1')).toMatchObject({ duration: 40, results: [{ item: 'minecraft:dirt', count: 2, chance: 1 }] })
  })

  it('[TP-KJS-GLOBALS] ホストの大域（fetch・process・eval・Function など）は見えない', () => {
    const seen = probe(`
      t('fetch', () => typeof fetch)
      t('xhr', () => typeof XMLHttpRequest)
      t('process', () => typeof process)
      t('eval', () => typeof eval)
      t('function', () => typeof Function)
      t('selffetch', () => typeof self.fetch)
      t('globalfetch', () => typeof globalThis.fetch)
      t('proto', () => Object.getOwnPropertyNames(Object.getPrototypeOf(globalThis)).length + ',' + String(Object.getPrototypeOf(Object.getPrototypeOf(globalThis))))
      t('settimeout', () => typeof setTimeout)
      t('importscripts', () => typeof importScripts)
      t('indexeddb', () => typeof indexedDB)
    `)
    expect(seen).toEqual({
      fetch: 'undefined',
      xhr: 'undefined',
      process: 'undefined',
      eval: 'undefined',
      function: 'undefined',
      selffetch: 'undefined',
      globalfetch: 'undefined',
      proto: '0,null',
      settimeout: 'undefined',
      importscripts: 'undefined',
      indexeddb: 'undefined',
    })
  })
})

describe('runKubeJsScripts の液体の量（#322）', () => {
  it('[TP-KJS-FLUIDS] ドレインのレシピは、できる液体と量を持つ：Fluid.of(id, 量)・Fluid.water(量)・withAmount。量を書かなければ量は持たない', () => {
    const out = run({
      'drain.js': `
        ServerEvents.recipes(e => {
          e.recipes.create.emptying([Fluid.of('create:honey', 250), 'minecraft:glass_bottle'], 'minecraft:honey_bottle').id('pack:of')
          e.recipes.create.emptying(['minecraft:bucket', Fluid.water(1000)], 'minecraft:water_bucket').id('pack:water')
          e.recipes.create.emptying([Fluid.of('create:chocolate').withAmount(500)], 'pack:jar').id('pack:with')
          e.recipes.create.emptying([Fluid.of('create:tea')], 'pack:cup').id('pack:none')
          e.recipes.create.emptying([{ fluid: 'create:honey', amount: 100 }], 'pack:comb').id('pack:json')
          e.recipes.create.emptying([{ id: 'create:honey', amount: 50 }], 'pack:drop').id('pack:json21')
        })
      `,
    })
    expect(byId(out, 'pack:of')).toMatchObject({ fluidResults: ['create:honey'], fluidResultAmount: 250 })
    expect(byId(out, 'pack:water')).toMatchObject({ fluidResults: ['minecraft:water'], fluidResultAmount: 1000 })
    expect(byId(out, 'pack:with')).toMatchObject({ fluidResults: ['create:chocolate'], fluidResultAmount: 500 })
    expect(byId(out, 'pack:none')).toMatchObject({ fluidResults: ['create:tea'] })
    expect(byId(out, 'pack:none')).not.toHaveProperty('fluidResultAmount')
    expect(byId(out, 'pack:json')).toMatchObject({ fluidResults: ['create:honey'], fluidResultAmount: 100 })
    expect(byId(out, 'pack:json21')).toMatchObject({ fluidResults: ['create:honey'], fluidResultAmount: 50 })
  })

  it('[TP-RECIPE-FLUID-AMOUNT] スクリプトの液体の量も端数を切り捨てる。1 より小さい値と数でない値は、量がないものとして扱う（#376）', () => {
    const amounts = (amount: string) => {
      const out = run({
        'amount.js': `
          onEvent('recipes', e => {
            e.recipes.createFilling('x:full', ['x:jar', Fluid.of('x:jam', ${amount})]).id('pack:of')
            e.recipes.createFilling('x:full', ['x:jar', { fluid: 'x:jam', amount: ${amount} }]).id('pack:object')
            e.recipes.createEmptying(['x:jar', Fluid.of('x:jam').withAmount(${amount})], 'x:full').id('pack:with')
            e.recipes.createEmptying(['x:jar', { fluid: 'x:jam', amount: ${amount} }], 'x:full').id('pack:result')
            e.custom({ type: 'create:filling', ingredients: [{ item: 'x:jar' }, { fluid: 'x:jam', amount: ${amount} }], results: [{ item: 'x:full' }] }).id('pack:json')
          })
        `,
      })
      expect(out.summary).toMatchObject({ added: 5, errors: [] })
      return [...['of', 'object', 'json'].map((id) => byId(out, `pack:${id}`)?.fluidAmount), ...['with', 'result'].map((id) => byId(out, `pack:${id}`)?.fluidResultAmount)]
    }
    expect(amounts('250')).toEqual([250, 250, 250, 250, 250])
    expect(amounts('81000 / 7')).toEqual([11571, 11571, 11571, 11571, 11571])
    for (const amount of ['0.9', '0', "'250'"]) expect(amounts(amount)).toEqual([undefined, undefined, undefined, undefined, undefined])
  })

  it('[TP-KJS-FLUIDS] event.custom のドレインのレシピ：1.18 の { fluid, amount }・1.21 の { id, amount }・Fluid.of の量', () => {
    const out = run({
      'custom.js': `
        onEvent('recipes', e => {
          e.custom({ type: 'create:emptying', ingredients: [{ item: 'pack:a' }], results: [{ item: 'minecraft:bucket' }, { fluid: 'create:honey', amount: 250 }] }).id('pack:c18')
          e.custom({ type: 'create:emptying', ingredients: [{ item: 'pack:b' }], results: [{ id: 'create:chocolate', amount: 81000 }] }).id('pack:c21')
          e.custom({ type: 'create:emptying', ingredients: [{ item: 'pack:c' }], results: [Fluid.of('minecraft:lava', 1000)] }).id('pack:cof')
          e.custom({ type: 'create:emptying', ingredients: [{ item: 'pack:d' }], results: [Fluid.of('minecraft:lava')] }).id('pack:cnone')
        })
      `,
    })
    expect(byId(out, 'pack:c18')).toMatchObject({ fluidResults: ['create:honey'], fluidResultAmount: 250 })
    expect(byId(out, 'pack:c21')).toMatchObject({ fluidResults: ['create:chocolate'], fluidResultAmount: 81000 })
    expect(byId(out, 'pack:cof')).toMatchObject({ fluidResults: ['minecraft:lava'], fluidResultAmount: 1000 })
    expect(byId(out, 'pack:cnone')).toMatchObject({ fluidResults: ['minecraft:lava'] })
    expect(byId(out, 'pack:cnone')).not.toHaveProperty('fluidResultAmount')
  })

  it('[TP-KJS-FLUIDS] 量を書かない Fluid.of(id)・Fluid.water() は、その版の 1 バケツ（#334）', () => {
    const scripts = {
      'drain.js': `
        ServerEvents.recipes(e => {
          e.recipes.create.emptying([Fluid.of('create:tea')], 'pack:cup').id('pack:of')
          e.recipes.create.emptying([Fluid.water()], 'pack:bucket').id('pack:water')
          e.recipes.create.emptying([Fluid.of('create:honey', 'x')], 'pack:comb').id('pack:bad')
        })
      `,
    }
    const out = run(scripts, { fluidBucket: 81000 })
    expect(byId(out, 'pack:of')).toMatchObject({ fluidResults: ['create:tea'], fluidResultAmount: 81000 })
    expect(byId(out, 'pack:water')).toMatchObject({ fluidResults: ['minecraft:water'], fluidResultAmount: 81000 })
    // 量に数でないものを書いたときは、量が分からない
    expect(byId(out, 'pack:bad')).not.toHaveProperty('fluidResultAmount')
    expect(byId(run(scripts, { fluidBucket: null }), 'pack:of')).not.toHaveProperty('fluidResultAmount')
  })

  it('[TP-KJS-FLUIDS] 1 バケツの量は、1.21.1 は 1000、1.18.2・1.19.2・1.20.1 は KubeJS のローダーで Forge 1000・Fabric 81000（#342）', () => {
    expect(kubejsFluidBucket('1.21.1', null)).toBe(1000)
    for (const mc of ['1.18.2', '1.19.2', '1.20.1']) {
      expect(kubejsFluidBucket(mc, 'fabric')).toBe(81000)
      expect(kubejsFluidBucket(mc, 'forge')).toBe(1000)
      expect(kubejsFluidBucket(mc, 'neoforge')).toBe(1000)
      // ローダーが分からなければ量も分からない
      expect(kubejsFluidBucket(mc, null)).toBeNull()
    }
    expect(kubejsFluidBucket('1.16.5', 'forge')).toBeNull()
    expect(kubejsFluidBucket(null, 'forge')).toBeNull()
  })
})

/** Modpack の jar の版（TP-KJS-CREATE-VERSION。#338） */
const KJS_2101 = { kubejs: '2101.7.2-build.381', kubejs_create: '2101.3.1' }
/** KubeJS 1802 の Modpack の jar の版（1.18.2。#342） */
const KJS_1802 = { kubejs: '1802.5.5-build.569', kubejs_create: '1802.2.4-build.23' }

describe('runKubeJsScripts の kubejs-create の版ごとの決まり（#338）', () => {
  it('[TP-KJS-CREATE-VERSION] 版の系統は版の頭の4桁。jar の kubejs-create の版で決め、分からなければイベントの書き方で決める', () => {
    expect(kubejsVersionLine('2101.7.2-build.381')).toBe('2101')
    expect(kubejsVersionLine('1802.2.4-build.23')).toBe('1802')
    expect(kubejsVersionLine('${file.jarVersion}')).toBeNull()
    expect(kubejsVersionLine(null)).toBeNull()
    expect(kubejsVersionLine(undefined)).toBeNull()
    const script = `
      let inter = 'create:incomplete_pm'
      e.recipes.create.sequenced_assembly(['minecraft:a'], 'minecraft:b', [e.recipes.create.pressing(inter, inter)]).id('pack:seq')`
    const legacy = `onEvent('recipes', e => { ${script} })`
    const modern = `ServerEvents.recipes(e => { ${script} })`
    // jar が 1802 なら、ServerEvents で登録しても 1802 の初期値を付ける
    expect(byId(run({ 's.js': modern }, { modVersions: { kubejs_create: '1802.2.4-build.23' } }), 'pack:seq')).toMatchObject({
      transitionalItem: 'create:precision_mechanism',
      loops: 4,
    })
    // jar が 1902・2001 なら、onEvent で登録しても 1802 の初期値は付けない（KubeJS 6 は初期値を書き出さない。#340）
    for (const v of ['1902.2.4', '2001.3.0', '2101.3.1']) {
      const seq = byId(run({ 's.js': legacy }, { modVersions: { kubejs_create: v } }), 'pack:seq')
      expect(seq?.sequence).toHaveLength(1)
      expect(seq).not.toHaveProperty('transitionalItem')
      expect(seq).not.toHaveProperty('loops')
    }
    // jar の版が読めなければ、イベントの書き方で決める
    expect(byId(run({ 's.js': legacy }, { modVersions: { kubejs_create: '${file.jarVersion}' } }), 'pack:seq')).toMatchObject({ loops: 4 })
    expect(byId(run({ 's.js': modern }), 'pack:seq')).not.toHaveProperty('loops')
  })

  it('[TP-KJS-SEQ][TP-SEQ-READ] 2101：4つ目・5つ目の引数が途中の物と繰り返し。書かなければ付けない。段のレシピの値は足さない', () => {
    const out = run(
      {
        'seq.js': `
          ServerEvents.recipes(e => {
            let inter = 'create:incomplete_pm'
            e.recipes.create.sequenced_assembly([CreateItem.of('create:precision_mechanism', 120), CreateItem.of('create:golden_sheet', 0.25)], 'create:golden_sheet', [
              e.recipes.create.deploying(inter, [inter, 'create:cogwheel']).id('pack:d'),
              e.recipes.create.pressing(inter, inter),
              e.custom({ type: 'create:cutting', ingredients: [{ item: inter }], results: [{ id: inter }] }),
            ], inter, 3).id('pack:pos')
            e.recipes.create.sequenced_assembly(['minecraft:a'], 'minecraft:b', [e.recipes.create.pressing('minecraft:c', 'minecraft:b')]).id('pack:none')
            e.recipes.create.sequenced_assembly(['minecraft:a'], 'minecraft:b', e.recipes.create.pressing('minecraft:c', 'minecraft:b'), '#c:x', 1.5).id('pack:bad-args')
            e.recipes.create.sequenced_assembly(['minecraft:a'], 'minecraft:b', [e.recipes.create.pressing('minecraft:c', 'minecraft:b')]).transitionalItem('minecraft:t').loops(2).id('pack:set')
          })`,
      },
      { modVersions: KJS_2101 },
    )
    expect(byId(out, 'pack:pos')).toMatchObject({
      transitionalItem: 'create:incomplete_pm',
      loops: 3,
      // CreateItem.of の確率は 0〜1 に抑えてから、重みとして割る（120 → 1）
      results: [
        { item: 'create:precision_mechanism', chance: 0.8 },
        { item: 'create:golden_sheet', chance: 0.2 },
      ],
    })
    expect(byId(out, 'pack:pos')?.sequence?.map((s) => s.type)).toEqual(['create:deploying', 'create:pressing', 'create:cutting'])
    // 途中の物も繰り返しも書かなければ、書き出さない（途中の物のない工程は計算に使わない。繰り返しは Create の初期値）
    expect(byId(out, 'pack:none')).not.toHaveProperty('transitionalItem')
    expect(byId(out, 'pack:none')).not.toHaveProperty('loops')
    // 段が1つなら配列でなくてもよい。タグの途中の物・整数でない繰り返しは付けない
    expect(byId(out, 'pack:bad-args')?.sequence).toHaveLength(1)
    expect(byId(out, 'pack:bad-args')).not.toHaveProperty('transitionalItem')
    expect(byId(out, 'pack:bad-args')).not.toHaveProperty('loops')
    expect(byId(out, 'pack:set')).toMatchObject({ transitionalItem: 'minecraft:t', loops: 2 })
    // 段のレシピは、それだけでは足さない
    expect(out.recipes.filter((r) => ['create:deploying', 'create:pressing', 'create:cutting'].includes(r.type))).toEqual([])
    expect(out.summary.errors).toEqual([])
  })

  it('[TP-KJS-SEQ] 2101：レシピの値でない段で止まり、そこまでの段は足さず後の段は残る。使えない種類の段なら、工程も段も足さない', () => {
    const out = run(
      {
        'seq.js': `
          ServerEvents.recipes(e => {
            e.recipes.create.sequenced_assembly(['minecraft:a'], 'minecraft:b', [
              e.recipes.create.deploying('minecraft:x1', ['minecraft:b', 'minecraft:c']).id('pack:d1'),
              { type: 'create:cutting', ingredients: [{ item: 'minecraft:b' }], results: [{ id: 'minecraft:b' }] },
              e.recipes.create.pressing('minecraft:x2', 'minecraft:b').id('pack:p1'),
            ], 'minecraft:t').id('pack:json')
            e.recipes.create.sequenced_assembly(['minecraft:a'], 'minecraft:b', [
              e.recipes.create.deploying('minecraft:x3', ['minecraft:b', 'minecraft:c']).id('pack:d2'),
              e.recipes.create.milling('minecraft:x4', 'minecraft:b').id('pack:m1'),
              e.recipes.create.pressing('minecraft:x5', 'minecraft:b').id('pack:p2'),
            ], 'minecraft:t').id('pack:mill')
            e.recipes.create.sequenced_assembly(['minecraft:a'], 'minecraft:b', [], 'minecraft:t').id('pack:empty')
          })`,
      },
      { modVersions: KJS_2101 },
    )
    expect(byId(out, 'pack:json')).toBeUndefined()
    expect(byId(out, 'pack:mill')).toBeUndefined()
    expect(byId(out, 'pack:empty')).toBeUndefined()
    expect(out.recipes.filter((r) => r.id.startsWith('pack:')).map((r) => r.id)).toEqual(['pack:p1'])
  })

  it('[TP-KJS-ITEMS] 2101：Item.of(…).withChance(…) はエラーでイベントの残りを飛ばす。CreateItem.of と { output, chance } の確率は 0〜1', () => {
    const out = run(
      {
        'chance.js': `
          ServerEvents.recipes(e => {
            e.recipes.create.crushing([CreateItem.of('2x minecraft:a', 5), { output: 'minecraft:b', chance: 0.5 }, { id: 'minecraft:c', chance: -1 }, 'minecraft:d'], 'minecraft:e').id('pack:ok')
            e.recipes.create.crushing([CreateItem.of(Item.of('minecraft:f', 3)), CreateItem.of('minecraft:g', 'x')], 'minecraft:e').id('pack:of')
            e.recipes.create.crushing([Ingredient.of('minecraft:h').withCount(2)], 'minecraft:e').id('pack:count')
            e.recipes.create.milling([Item.of('minecraft:a').withChance(0.5)], 'minecraft:b').id('pack:after')
          })`,
      },
      { modVersions: KJS_2101 },
    )
    expect(byId(out, 'pack:ok')?.results).toEqual([
      { item: 'minecraft:a', count: 2, chance: 1 },
      { item: 'minecraft:b', count: 1, chance: 0.5 },
      { item: 'minecraft:c', count: 1, chance: 0 },
      { item: 'minecraft:d', count: 1, chance: 1 },
    ])
    expect(byId(out, 'pack:of')?.results).toEqual([
      { item: 'minecraft:f', count: 3, chance: 1 },
      { item: 'minecraft:g', count: 1, chance: 1 },
    ])
    expect(byId(out, 'pack:count')?.results).toEqual([{ item: 'minecraft:h', count: 2, chance: 1 }])
    expect(byId(out, 'pack:after')).toBeUndefined()
    expect(out.summary.errors).toEqual([{ path: 'chance.js', message: KUBEJS_2101_NO_CHANCE }])
    // Ingredient.of(…) の物も、2つ以上の物も同じ
    const many = run({ 'm.js': `ServerEvents.recipes(e => { Ingredient.of(['minecraft:a', 'minecraft:b'])[1].withChance(0.5) })` }, { modVersions: KJS_2101 })
    expect(many.summary.errors).toHaveLength(1)
    // KubeJS 2101 でなければ、withChance を受け付ける
    const old = run({ 'c.js': `ServerEvents.recipes(e => { e.recipes.create.milling([Item.of('minecraft:a').withChance(0.5)], 'minecraft:b').id('pack:c') })` }, { modVersions: { kubejs: '2001.6.5-build.16' } })
    expect(byId(old, 'pack:c')?.results).toEqual([{ item: 'minecraft:a', count: 1, chance: 0.5 }])
  })

  it('[TP-KJS-PROCESSING-TIME] 2101：processingTime を呼ばなければ、粉砕・ソー・石臼は 100、ほかは 0。3つ目の引数も処理時間', () => {
    const out = run(
      {
        'time.js': `
          ServerEvents.recipes(e => {
            e.recipes.create.mixing('minecraft:a', 'minecraft:b').id('pack:mix')
            e.recipes.create.pressing('minecraft:a', 'minecraft:b').id('pack:press')
            e.recipes.create.milling('minecraft:a', 'minecraft:b').id('pack:mill')
            e.recipes.create.crushing('minecraft:a', 'minecraft:b').id('pack:crush')
            e.recipes.create.cutting('minecraft:a', 'minecraft:b').id('pack:cut')
            e.recipes.create.mixing('minecraft:a', 'minecraft:b', 200.5).id('pack:arg')
            e.recipes.create.milling('minecraft:a', 'minecraft:b', null).id('pack:bad')
            e.recipes.create.mixing('minecraft:a', 'minecraft:b').processingTime(40).id('pack:call')
          })`,
      },
      { modVersions: KJS_2101 },
    )
    const time = (id: string) => byId(out, id)?.duration
    expect([time('pack:mix'), time('pack:press'), time('pack:mill'), time('pack:crush'), time('pack:cut')]).toEqual([0, 0, 100, 100, 100])
    expect([time('pack:arg'), time('pack:bad'), time('pack:call')]).toEqual([200, 100, 40])
    // 2101 でなければ、どの種類も 100。3つ目の引数は読まない
    const old = run({ 't.js': `ServerEvents.recipes(e => { e.recipes.create.mixing('minecraft:a', 'minecraft:b', 200).id('pack:mix') })` })
    expect(byId(old, 'pack:mix')?.duration).toBe(100)
  })
})

/** KubeJS 6 の Modpack の jar の版（1.20.1・1.19.2。#340） */
const KJS_2001 = { kubejs: '2001.6.5-build.16', kubejs_create: '2001.3.0' }
const KJS_1902 = { kubejs: '1902.6.2-build.50', kubejs_create: '1902.2.4' }

describe('runKubeJsScripts の KubeJS 6（1902・2001）の決まり（#340）', () => {
  it('[TP-KJS-CREATE-VERSION] KubeJS 6 は 1902.6 からの 1902 と 2001', () => {
    expect(isKubeJs6('1902.6.2-build.50')).toBe(true)
    expect(isKubeJs6('1902.5.1-build.1')).toBe(false)
    expect(isKubeJs6('2001.6.5-build.16')).toBe(true)
    expect(isKubeJs6('1802.5.5-build.569')).toBe(false)
    expect(isKubeJs6('2101.7.2-build.381')).toBe(false)
    expect(isKubeJs6('${file.jarVersion}')).toBe(false)
    expect(isKubeJs6(undefined)).toBe(false)
  })

  it('[TP-KJS-SEQ][TP-KJS-ITEMS] 4つ目・5つ目の引数が途中の物と繰り返し。初期値は書き出さない。段のレシピは足さない。withChance はそのまま重み', () => {
    for (const modVersions of [KJS_2001, KJS_1902]) {
      const out = run(
        {
          'seq.js': `
            ServerEvents.recipes(e => {
              let inter = 'create:incomplete_pm'
              e.recipes.create.sequenced_assembly([Item.of('create:precision_mechanism').withChance(120), Item.of('create:golden_sheet').withChance(30), { item: 'minecraft:x', chance: 50 }], 'create:golden_sheet', [
                e.recipes.create.deploying(inter, [inter, 'create:cogwheel']).id('pack:d'),
                e.recipes.create.pressing(inter, inter),
              ], inter, 3).id('pack:pos')
              e.recipes.create.sequenced_assembly(['minecraft:a'], 'minecraft:b', [e.recipes.create.pressing('minecraft:c', 'minecraft:b')]).id('pack:none')
              e.recipes.create.sequenced_assembly(['minecraft:a'], 'minecraft:b', [e.recipes.create.pressing('minecraft:c', 'minecraft:b')]).transitionalItem('minecraft:t').loops(2).id('pack:set')
            })`,
        },
        { modVersions },
      )
      expect(byId(out, 'pack:pos')).toMatchObject({
        transitionalItem: 'create:incomplete_pm',
        loops: 3,
        // 確率は抑えずに重みとして割る。オブジェクトの chance は読まない（1）
        results: [
          { item: 'create:precision_mechanism', chance: 120 / 151 },
          { item: 'create:golden_sheet', chance: 30 / 151 },
          { item: 'minecraft:x', chance: 1 / 151 },
        ],
      })
      expect(byId(out, 'pack:none')).not.toHaveProperty('transitionalItem')
      expect(byId(out, 'pack:none')).not.toHaveProperty('loops')
      expect(byId(out, 'pack:set')).toMatchObject({ transitionalItem: 'minecraft:t', loops: 2 })
      expect(out.recipes.filter((r) => ['create:deploying', 'create:pressing'].includes(r.type))).toEqual([])
    }
  })

  it('[TP-KJS-SEQ] レシピの値でない段で止まり、後の段は残る。引数の数が合わなければ段を読まずに作らない', () => {
    const out = run(
      {
        'seq.js': `
          ServerEvents.recipes(e => {
            e.recipes.create.sequenced_assembly(['minecraft:a'], 'minecraft:b', [
              e.recipes.create.deploying('minecraft:x1', ['minecraft:b', 'minecraft:c']).id('pack:d1'),
              { type: 'create:cutting', ingredients: [{ item: 'minecraft:b' }], results: [{ item: 'minecraft:b' }] },
              e.recipes.create.pressing('minecraft:x2', 'minecraft:b').id('pack:p1'),
            ], 'minecraft:t').id('pack:json')
            e.recipes.create.sequenced_assembly(['minecraft:a'], 'minecraft:b', [e.recipes.create.pressing('minecraft:x3', 'minecraft:b').id('pack:p2')], 'minecraft:t', 2, 'extra').id('pack:six')
          })`,
      },
      { modVersions: KJS_2001 },
    )
    expect(byId(out, 'pack:json')).toBeUndefined()
    expect(byId(out, 'pack:six')).toBeUndefined()
    expect(out.recipes.filter((r) => r.id.startsWith('pack:')).map((r) => r.id)).toEqual(['pack:p1', 'pack:p2'])
  })

  it('[TP-KJS-PROCESSING-TIME][TP-RECIPE-INGREDIENT-LIST][TP-KJS-ITEMS] 処理時間・熱・手の物の引数、個数はミキサー・圧縮だけ分ける、確率', () => {
    const out = run(
      {
        'p.js': `
          ServerEvents.recipes(e => {
            e.recipes.create.mixing('minecraft:a', ['2x minecraft:b', 'minecraft:c']).id('pack:mix')
            e.recipes.create.pressing('minecraft:a', '2x minecraft:b').id('pack:press')
            e.recipes.create.milling([Item.of('minecraft:a').withChance(2), { item: 'minecraft:d', count: 2, chance: 0.5 }], 'minecraft:b').id('pack:mill')
            e.recipes.create.crushing('minecraft:a', 'minecraft:b').id('pack:crush')
            e.recipes.create.mixing('minecraft:a', 'minecraft:b', 40.5, 'heated').id('pack:heat')
            e.recipes.create.compacting('minecraft:a', 'minecraft:b', 40, 'none').id('pack:none')
            e.recipes.create.deploying('minecraft:a', ['minecraft:b', 'minecraft:c'], 100, 'none', true).id('pack:keep')
            e.recipes.create.milling('minecraft:a', 'minecraft:b', 100, 'none', true).id('pack:five')
            e.recipes.create.milling('minecraft:a').id('pack:one')
          })`,
      },
      { modVersions: KJS_1902 },
    )
    expect(byId(out, 'pack:mix')).toMatchObject({ duration: 0 })
    expect(byId(out, 'pack:mix')?.ingredients).toHaveLength(3)
    expect(byId(out, 'pack:press')).toMatchObject({ duration: 0, ingredients: [{ items: ['minecraft:b'], tags: [] }] })
    expect(byId(out, 'pack:mill')).toMatchObject({
      duration: 100,
      results: [
        { item: 'minecraft:a', count: 1, chance: 1 },
        { item: 'minecraft:d', count: 2, chance: 1 },
      ],
    })
    expect(byId(out, 'pack:crush')?.duration).toBe(100)
    expect(byId(out, 'pack:heat')).toMatchObject({ duration: 40, heat: 'heated' })
    expect(byId(out, 'pack:none')).not.toHaveProperty('heat')
    expect(byId(out, 'pack:keep')).toMatchObject({ duration: 100, keepHeldItem: true })
    // 引数の数に合う並びがなければ作らない
    expect(byId(out, 'pack:five')).toBeUndefined()
    expect(byId(out, 'pack:one')).toBeUndefined()
  })

  it('[TP-KJS-RECIPE-CALLS][TP-KJS-PROCESSING-TIME] event.custom と引数が1つの JSON は、KubeJS 6 が書き足す値を足して読む', () => {
    const script = `
      ServerEvents.recipes(e => {
        e.custom({ type: 'create:milling', ingredients: [{ item: 'minecraft:b' }], results: [{ item: 'minecraft:a', chance: 0.5 }] }).id('pack:custom')
        e.custom({ type: 'create:cutting', ingredients: [{ item: 'minecraft:b' }], results: [{ item: 'minecraft:a' }], processingTime: 30 }).id('pack:cut')
        e.custom({ type: 'create:mixing', ingredients: [{ item: 'minecraft:b', count: 3 }, { tag: 'c:x', count: 1 }, { fluid: 'minecraft:water', amount: 250 }], results: [{ item: 'minecraft:a' }] }).id('pack:mix')
        e.recipes.create.crushing({ type: 'create:milling', ingredients: [{ item: 'minecraft:b' }], results: [{ item: 'minecraft:a' }] }).id('pack:one')
        e.recipes.createMilling({ ingredients: [{ item: 'minecraft:b' }], results: [{ item: 'minecraft:a' }] }).id('pack:prefixed')
      })`
    const out = run({ 'c.js': script }, { modVersions: KJS_2001 })
    expect(byId(out, 'pack:custom')).toMatchObject({ duration: 100, results: [{ item: 'minecraft:a', chance: 0.5 }] })
    expect(byId(out, 'pack:cut')?.duration).toBe(30)
    expect(byId(out, 'pack:mix')?.ingredients).toHaveLength(4)
    expect(byId(out, 'pack:mix')?.fluidIngredients).toHaveLength(1)
    // 引数が1つの JSON は、その関数の種類で読む
    expect(byId(out, 'pack:one')).toMatchObject({ type: 'create:crushing', duration: 100, items: ['minecraft:b'] })
    expect(byId(out, 'pack:prefixed')).toMatchObject({ type: 'create:milling', duration: 100 })
    // 2101 は粉砕・ソー・石臼の処理時間 100 だけを書き足し、材料の個数は分けない（#342）
    const v2101 = run({ 'c.js': script }, { modVersions: KJS_2101 })
    expect(byId(v2101, 'pack:custom')?.duration).toBe(100)
    expect(byId(v2101, 'pack:cut')?.duration).toBe(30)
    expect(byId(v2101, 'pack:mix')).toMatchObject({ duration: 0 })
    expect(byId(v2101, 'pack:mix')?.ingredients).toHaveLength(2)
    expect(byId(v2101, 'pack:one')).toMatchObject({ type: 'create:crushing', duration: 100 })
    // 1.21 の processing_time を書いたものは書き足さない
    const own = run({ 'c.js': `ServerEvents.recipes(e => { e.custom({ type: 'create:milling', ingredients: [{ item: 'minecraft:b' }], results: [{ id: 'minecraft:a' }], processing_time: 7 }).id('pack:own') })` }, { modVersions: KJS_2101 })
    expect(byId(own, 'pack:own')?.duration).toBe(7)
    // 1802 は JSON をそのまま読む。引数が1つの JSON も読む（#342）
    const v1802 = run({ 'c.js': script.replace('ServerEvents.recipes(e =>', "onEvent('recipes', e =>") }, { modVersions: KJS_1802 })
    expect(byId(v1802, 'pack:custom')?.duration).toBe(0)
    expect(byId(v1802, 'pack:mix')?.ingredients).toHaveLength(2)
    expect(byId(v1802, 'pack:one')).toMatchObject({ type: 'create:crushing', duration: 0, items: ['minecraft:b'] })
    expect(byId(v1802, 'pack:prefixed')).toMatchObject({ type: 'create:milling', duration: 0 })
    // 版の分からないときは、引数が1つの JSON として読まない（オブジェクトを出る物として読む）
    const unknown = run({ 'c.js': script })
    expect(byId(unknown, 'pack:one')?.items).toEqual([])
  })

  it('[TP-KJS-FILTERS][TP-KJS-FOR-EACH] 消す・置き換える・forEachRecipe の相手は jar・kubejs/data のレシピだけ。type は minecraft: だけを補う', () => {
    const script = `
      ServerEvents.recipes(e => {
        e.recipes.create.milling('create:wheat_flour', 'minecraft:wheat').id('pack:flour')
        e.custom({ type: 'create:crushing', ingredients: [{ item: 'minecraft:iron_ore' }], results: [{ item: 'minecraft:a' }] }).id('pack:crush')
        global.seen = e.findRecipes({ type: 'create:milling' }).length
        e.forEachRecipe({ type: 'create:crushing' }, r => { global.each = (global.each || 0) + 1 })
        global.count = e.countRecipes({})
        e.remove({ output: 'create:wheat_flour' })
        e.replaceInput({}, 'minecraft:iron_ore', 'minecraft:gold_ore')
        e.remove({ type: 'crushing' })
      })
      ServerEvents.recipes(e => { e.recipes.create.pressing('minecraft:x', 'minecraft:y').id('pack:press'); global.contains = e.containsRecipe({ id: 'pack:flour' }) })`
    const out = run({ 'f.js': script, 'z.js': `ServerEvents.recipes(e => { e.remove({ id: 'pack:press' }); e.remove({ mod: 'pack' }) })` }, { modVersions: KJS_2001 })
    expect(out.recipes.map((r) => r.id).sort()).toEqual(['create:crushing/iron_ore', 'pack:crush', 'pack:flour', 'pack:press'])
    // jar のレシピのタグの材料（鉄の鉱石を含む）は替わり、スクリプトのレシピは替わらない
    expect(byId(out, 'create:crushing/iron_ore')).toMatchObject({ items: ['minecraft:gold_ore'], tags: [] })
    expect(byId(out, 'pack:crush')?.items).toEqual(['minecraft:iron_ore'])
    expect(out.summary).toMatchObject({ removed: 1, replaced: 1 })
    expect(out.summary.errors).toEqual([])
    // 1802・2101・版の分からないときも同じ（#342）
    for (const modVersions of [KJS_1802, KJS_2101, {}]) {
      const other = run({ 'f.js': script, 'z.js': `ServerEvents.recipes(e => { e.remove({ id: 'pack:press' }) })` }, { modVersions })
      expect(other.recipes.map((r) => r.id).sort()).toEqual(['create:crushing/iron_ore', 'pack:crush', 'pack:flour', 'pack:press'])
    }
  })

  it('[TP-KJS-FILTERS][TP-KJS-REPLACE] input と置き換えは、物を受け付ける材料ごと。タグはタグの物で照らす', () => {
    const recipes: ProcessingRecipe[] = [
      { ...ironOre, ingredients: [{ items: [], tags: ['c:ores/iron'] }] },
      { ...wheat, id: 'create:milling/both', items: ['minecraft:wheat', 'minecraft:iron_ore'], ingredients: [{ items: ['minecraft:wheat', 'minecraft:iron_ore'], tags: [] }] },
      {
        ...wheat,
        id: 'create:mixing/two',
        type: 'create:mixing',
        items: ['minecraft:wheat', 'minecraft:sugar'],
        ingredients: [
          { items: ['minecraft:wheat'], tags: [] },
          { items: ['minecraft:sugar'], tags: [] },
        ],
      },
      { ...wheat, id: 'create:milling/sugar', items: ['minecraft:sugar'], results: [{ item: 'minecraft:iron_ore', count: 2, chance: 0.5 }] },
    ]
    const itemTags = { 'c:ores/iron': { replace: false, values: ['minecraft:iron_ore'] }, 'c:empty': { replace: false, values: [] } }
    const out = run(
      {
        'r.js': `
          ServerEvents.recipes(e => {
            global.n = e.countRecipes({ input: '#c:ores/iron' })
            e.remove({ input: '#c:empty' })
            e.replaceInput({ type: 'create:milling' }, '#c:ores/iron', '#c:ores/gold')
            e.replaceInput({ type: 'create:mixing' }, 'minecraft:sugar', 'minecraft:honey')
            e.replaceOutput({}, '#c:ores/iron', 'minecraft:gold_ore')
          })`,
      },
      { modVersions: KJS_2001, recipes, itemTags },
    )
    expect(out.recipes).toHaveLength(4)
    expect(byId(out, 'create:milling/both')).toMatchObject({ items: [], tags: ['c:ores/gold'], ingredients: [{ items: [], tags: ['c:ores/gold'] }] })
    expect(byId(out, 'create:mixing/two')).toMatchObject({
      items: ['minecraft:wheat', 'minecraft:honey'],
      ingredients: [
        { items: ['minecraft:wheat'], tags: [] },
        { items: ['minecraft:honey'], tags: [] },
      ],
    })
    expect(byId(out, 'create:milling/sugar')?.results).toEqual([{ item: 'minecraft:gold_ore', count: 2, chance: 0.5 }])
    expect(byId(out, 'create:crushing/iron_ore')?.tags).toEqual(['c:ores/iron'])
  })

  it('[TP-KJS-REPLACE] 1802・2101・版の分からないときも、元の物を受け付ける材料を材料ごと替える（#342）', () => {
    const recipes: ProcessingRecipe[] = [
      {
        ...ironOre,
        ingredients: [
          { items: [], tags: ['c:ores/iron'] },
          { items: ['minecraft:coal'], tags: [] },
        ],
      },
      { ...wheat, items: ['minecraft:wheat', 'minecraft:iron_ore'] },
    ]
    for (const modVersions of [KJS_1802, KJS_2101, {}]) {
      const out = run(
        { 'r.js': `ServerEvents.recipes(e => { e.replaceInput({}, 'minecraft:iron_ore', '#c:gold'); e.replaceOutput({}, '#c:x', 'minecraft:a') })` },
        { recipes, modVersions },
      )
      expect(byId(out, 'create:crushing/iron_ore')).toMatchObject({
        items: ['minecraft:coal'],
        tags: ['c:gold'],
        ingredients: [
          { items: [], tags: ['c:gold'] },
          { items: ['minecraft:coal'], tags: [] },
        ],
      })
      // 並びのないレシピは、材料の ID とタグを1つの材料とみて替える
      expect(byId(out, 'create:milling/wheat')).toMatchObject({ items: [], tags: ['c:gold'] })
    }
  })
})

describe('runKubeJsScripts の KubeJS 1802・2101 の決まりと、時間の文字・値の関数（#342）', () => {
  const recipes: ProcessingRecipe[] = [
    { ...wheat, group: 'flour' },
    ironOre,
    { ...wheat, id: 'pack:milling/sugar', items: ['minecraft:sugar'] },
  ]
  const ids = (out: ReturnType<typeof run>) => out.recipes.map((r) => r.id)

  it('[TP-KJS-FILTERS] id の /正規表現/ と正規表現、group、mod はどの版も同じ', () => {
    for (const modVersions of [KJS_1802, KJS_2001, KJS_2101, {}]) {
      const del = (filter: string) => ids(run({ 'f.js': `ServerEvents.recipes(e => { e.remove(${filter}) })` }, { recipes, modVersions }))
      expect(del(`{ id: '/MILLING\\\\/W/i' }`)).toEqual(['create:crushing/iron_ore', 'pack:milling/sugar'])
      expect(del(`{ id: /crushing/ }`)).toEqual(['create:milling/wheat', 'pack:milling/sugar'])
      expect(del(`{ id: 'create:milling/wheat' }`)).toEqual(['create:crushing/iron_ore', 'pack:milling/sugar'])
      expect(del(`{ group: 'flour' }`)).toEqual(['create:crushing/iron_ore', 'pack:milling/sugar'])
      // group を書いていないレシピは空の文字
      expect(del(`{ group: '' }`)).toEqual(['create:milling/wheat'])
      expect(del(`{ mod: 'pack' }`)).toEqual(['create:milling/wheat', 'create:crushing/iron_ore'])
    }
    // 読めない正規表現・数の group は何も消さずに数える
    const bad = run({ 'f.js': `ServerEvents.recipes(e => { e.remove({ id: '/(/' }); e.remove({ group: 1 }) })` }, { recipes, modVersions: KJS_2001 })
    expect(ids(bad)).toHaveLength(3)
    expect(bad.summary.unsupported.map((u) => u.name)).toEqual(['レシピの条件 group', 'レシピの条件 id', 'レシピの条件 直せない /正規表現/'])
  })

  it('[TP-KJS-FILTERS] 条件そのものの文字・正規表現・空の配列：1802 はすべてに合い、ほかの版は ID の条件', () => {
    const script = (filter: string) => ({ 'f.js': `ServerEvents.recipes(e => { e.remove(${filter}) })` })
    for (const filter of [`'create:milling/wheat'`, `/wheat/`, `[]`, `['x', 'y']`]) {
      expect(ids(run(script(filter), { recipes, modVersions: KJS_1802 }))).toEqual([])
    }
    for (const modVersions of [KJS_2001, KJS_2101, {}]) {
      expect(ids(run(script(`'create:milling/wheat'`), { recipes, modVersions }))).toEqual(['create:crushing/iron_ore', 'pack:milling/sugar'])
      expect(ids(run(script(`'/wheat|sugar/'`), { recipes, modVersions }))).toEqual(['create:crushing/iron_ore'])
      expect(ids(run(script(`/iron/`), { recipes, modVersions }))).toEqual(['create:milling/wheat', 'pack:milling/sugar'])
      expect(ids(run(script(`[]`), { recipes, modVersions }))).toHaveLength(3)
      expect(ids(run(script(`'-'`), { recipes, modVersions }))).toHaveLength(3)
      expect(ids(run(script(`'*'`), { recipes, modVersions }))).toEqual([])
    }
  })

  it('[TP-KJS-FILTERS] 1802 の exact：false は書かないのと同じ、true は何も消さない。ほかの版は知らない項目', () => {
    const script = { 'f.js': `ServerEvents.recipes(e => { e.remove({ output: 'create:wheat_flour', exact: false }); e.remove({ input: '#c:ores/iron', exact: true }) })` }
    const v1802 = run(script, { recipes, modVersions: KJS_1802 })
    expect(ids(v1802)).toEqual(['create:crushing/iron_ore'])
    expect(v1802.summary.unsupported).toEqual([{ name: 'レシピの条件 exact', count: 1 }])
    // ほかの版は知らない項目として飛ばし、output・input で消す（#344）
    const v2001 = run(script, { recipes, modVersions: KJS_2001 })
    expect(ids(v2001)).toEqual([])
    expect(v2001.summary.unsupported).toEqual([{ name: 'レシピの条件 exact', count: 2 }])
  })

  it('[TP-KJS-FILTERS] 2101 で input・output に物にならない値を書くとエラーで、イベントの残りを飛ばす', () => {
    const script = { 'f.js': `ServerEvents.recipes(e => { e.remove({ input: 'minecraft:air' }); e.remove({ id: 'create:milling/wheat' }) })` }
    const v2101 = run(script, { recipes, modVersions: KJS_2101 })
    expect(ids(v2101)).toHaveLength(3)
    expect(v2101.summary.errors).toHaveLength(1)
    const out = run({ 'f.js': `ServerEvents.recipes(e => { e.remove({ output: '' }) })` }, { recipes, modVersions: KJS_2101 })
    expect(out.summary.errors).toHaveLength(1)
    // ほかの版は空気の材料に合うレシピがないだけ
    const v2001 = run(script, { recipes, modVersions: KJS_2001 })
    expect(ids(v2001)).toEqual(['create:crushing/iron_ore', 'pack:milling/sugar'])
    expect(v2001.summary.errors).toEqual([])
  })

  it('[TP-KJS-REPLACE] できる物：個数と確率は残す。2101 の Create のレシピは個数を先の物の数にする。途中の物は KubeJS 6・2101 だけ', () => {
    const seq: ProcessingRecipe = {
      id: 'create:sequenced_assembly/x',
      type: 'create:sequenced_assembly',
      items: ['minecraft:b'],
      tags: [],
      duration: 0,
      results: [{ item: 'minecraft:iron_ore', count: 1, chance: 1 }],
      transitionalItem: 'minecraft:iron_ore',
      sequence: [],
    }
    const crafted: ProcessingRecipe = { ...wheat, id: 'create:mechanical_crafting/x', type: 'create:mechanical_crafting', results: [{ item: 'minecraft:iron_ore', count: 3, chance: 1 }] }
    const smelted: ProcessingRecipe = { ...wheat, id: 'minecraft:x', type: 'minecraft:smelting', results: [{ item: 'minecraft:iron_ore', count: 2, chance: 1 }] }
    const milled: ProcessingRecipe = {
      ...wheat,
      results: [
        { item: 'minecraft:iron_ore', count: 2, chance: 0.5 },
        { item: 'minecraft:gold_ore', count: 4, chance: 1 },
      ],
    }
    const input = { recipes: [seq, crafted, smelted, milled] }
    const script = { 'r.js': `ServerEvents.recipes(e => { e.replaceOutput({}, '#c:ores/iron', '3x minecraft:copper_ore'); e.replaceOutput({}, 'minecraft:gold_ore', 'minecraft:gold_ore') })` }
    const v2101 = run(script, { ...input, modVersions: KJS_2101 })
    expect(byId(v2101, 'create:milling/wheat')?.results).toEqual([
      { item: 'minecraft:copper_ore', count: 3, chance: 0.5 },
      { item: 'minecraft:gold_ore', count: 4, chance: 1 },
    ])
    expect(byId(v2101, 'create:sequenced_assembly/x')).toMatchObject({ transitionalItem: 'minecraft:copper_ore', results: [{ item: 'minecraft:copper_ore', count: 3 }] })
    expect(byId(v2101, 'create:mechanical_crafting/x')?.results).toEqual([{ item: 'minecraft:copper_ore', count: 3, chance: 1 }])
    expect(byId(v2101, 'minecraft:x')?.results).toEqual([{ item: 'minecraft:copper_ore', count: 2, chance: 1 }])
    const v2001 = run(script, { ...input, modVersions: KJS_2001 })
    expect(byId(v2001, 'create:milling/wheat')?.results[0]).toEqual({ item: 'minecraft:copper_ore', count: 2, chance: 0.5 })
    expect(byId(v2001, 'create:sequenced_assembly/x')).toMatchObject({ transitionalItem: 'minecraft:copper_ore', results: [{ item: 'minecraft:copper_ore', count: 1 }] })
    for (const modVersions of [KJS_1802, {}]) {
      expect(byId(run(script, { ...input, modVersions }), 'create:sequenced_assembly/x')).toMatchObject({
        transitionalItem: 'minecraft:iron_ore',
        results: [{ item: 'minecraft:copper_ore' }],
      })
    }
    // 途中の物だけが合うレシピも置き換える
    const only = run({ 'r.js': `ServerEvents.recipes(e => { e.replaceOutput({}, 'minecraft:t', 'minecraft:u') })` }, { recipes: [{ ...seq, transitionalItem: 'minecraft:t' }], modVersions: KJS_2001 })
    expect(only.recipes[0]).toMatchObject({ transitionalItem: 'minecraft:u', results: [{ item: 'minecraft:iron_ore' }] })
    expect(only.summary.replaced).toBe(1)
  })

  it('[TP-KJS-TIME] 処理時間の文字：KubeJS 6 は数と単位を探して足し、2101 は前から読み、読めなければエラー。1802 は読まない', () => {
    const script = (time: string) => ({
      't.js': `ServerEvents.recipes(e => {
        e.recipes.create.milling('minecraft:a', 'minecraft:b', ${time}).id('pack:arg')
        e.recipes.create.mixing('minecraft:a', 'minecraft:b').processingTime(${time}).id('pack:call')
      })`,
    })
    const times = (time: string, modVersions: Record<string, string>) => {
      const out = run(script(time), { modVersions })
      return [byId(out, 'pack:arg')?.duration, byId(out, 'pack:call')?.duration]
    }
    expect(times(`'10s'`, KJS_2001)).toEqual([200, 200])
    expect(times(`'2s 5t'`, KJS_1902)).toEqual([45, 45])
    expect(times(`'1m'`, KJS_2001)).toEqual([1200, 1200])
    // m を ms より先に試す（ソースのとおり）
    expect(times(`'500ms'`, KJS_2001)).toEqual([600000, 600000])
    expect(times(`'x'`, KJS_2001)).toEqual([0, 0])
    expect(times(`'10s'`, KJS_2101)).toEqual([200, 200])
    expect(times(`'2s 5t'`, KJS_2101)).toEqual([45, 45])
    expect(times(`'500ms'`, KJS_2101)).toEqual([10, 10])
    expect(times(`'1.5s'`, KJS_2101)).toEqual([30, 30])
    const bad = run(script(`'10 seconds'`), { modVersions: KJS_2101 })
    expect(bad.recipes.filter((r) => r.id.startsWith('pack:'))).toEqual([])
    expect(bad.summary.errors).toHaveLength(1)
    // 1802 は数だけ。文字は数えて、処理時間は初期値のまま
    const old = run({ 't.js': `onEvent('recipes', e => { e.recipes.createMixing('minecraft:a', 'minecraft:b').processingTime('10s').id('pack:call') })` }, { modVersions: KJS_1802 })
    expect(byId(old, 'pack:call')?.duration).toBe(100)
    expect(old.summary.unsupported).toEqual([{ name: 'processingTime(文字)', count: 1 }])
  })

  it('[TP-KJS-SETTERS] .results・.ingredients・.ingredient は KubeJS 6・2101 で値を替え、1802 はエラー、版の分からないときは何もしない', () => {
    const script = `ServerEvents.recipes(e => {
      e.recipes.create.mixing('minecraft:a', 'minecraft:b', 50).heated().results(['minecraft:c', Fluid.of('minecraft:lava', 10)]).ingredients(['minecraft:d', Fluid.of('minecraft:water', 100)]).id('pack:mix')
      e.recipes.create.emptying(['minecraft:bucket', Fluid.of('minecraft:water', 1000)], 'minecraft:water_bucket').results([Fluid.of('minecraft:lava', 500)]).id('pack:drain')
      e.recipes.create.sequenced_assembly(['minecraft:a'], 'minecraft:b', [e.recipes.create.pressing('minecraft:t', 'minecraft:t')], 'minecraft:t').results(['minecraft:z']).ingredient('#c:plates').id('pack:seq')
      e.recipes.create.milling('minecraft:a', 'minecraft:b').id('pack:mill')
      e.recipes.create.mechanical_crafting('minecraft:a', ['A'], { A: 'minecraft:b' }).id('pack:craft')
      e.smelting('minecraft:a', 'minecraft:b').results('minecraft:z').id('pack:smelt')
    })`
    for (const modVersions of [KJS_2001, KJS_2101]) {
      const out = run({ 's.js': script }, { modVersions })
      expect(out.summary.errors).toEqual([])
      expect(byId(out, 'pack:mix')).toMatchObject({
        duration: 50,
        heat: 'heated',
        results: [{ item: 'minecraft:c' }],
        fluidResults: ['minecraft:lava'],
        items: ['minecraft:d'],
        fluids: ['minecraft:water'],
        fluidIngredients: [{ fluids: ['minecraft:water'], fluidTags: [] }],
      })
      expect(byId(out, 'pack:drain')).toMatchObject({ results: [], fluidResults: ['minecraft:lava'], fluidResultAmount: 500 })
      expect(byId(out, 'pack:seq')).toMatchObject({ results: [{ item: 'minecraft:z', chance: 1 }], items: [], tags: ['c:plates'], ingredients: [{ items: [], tags: ['c:plates'] }] })
      expect(byId(out, 'pack:mill')?.items).toEqual(['minecraft:b'])
      expect(byId(out, 'pack:craft')?.results).toEqual([{ item: 'minecraft:a', count: 1, chance: 1 }])
      expect(byId(out, 'pack:smelt')?.results).toEqual([{ item: 'minecraft:a', count: 1, chance: 1 }])
    }
    // 版の分からないときは何もしない
    const unknown = run({ 's.js': script }, { modVersions: { kubejs_create: '9999.1.0' } })
    expect(byId(unknown, 'pack:mix')).toMatchObject({ results: [{ item: 'minecraft:a' }], items: ['minecraft:b'] })
    // 1802 はエラーで、イベントの残りを飛ばす
    const old = run(
      { 's.js': `onEvent('recipes', e => { e.recipes.createMilling('minecraft:a', 'minecraft:b').results('minecraft:c').id('pack:m'); e.recipes.createMilling('minecraft:a', 'minecraft:b').id('pack:after') })` },
      { modVersions: KJS_1802 },
    )
    expect(old.summary.errors).toHaveLength(1)
    expect(byId(old, 'pack:after')).toBeUndefined()
  })

  it('[TP-KJS-TAGS] getObjectIds は入れ子のタグをたどった ID を前から順に、重ねずに返す（輪になっても止まる）', () => {
    const itemTags = {
      'pack:a': { replace: false, values: ['minecraft:x', '#pack:b', 'minecraft:y'] },
      'pack:b': { replace: false, values: ['minecraft:z', '#pack:a', '#pack:none', 'minecraft:x', '#pack:c'] },
      'pack:c': { replace: false, values: ['minecraft:w', '#pack:b'] },
    }
    const out = run(
      { 't.js': `ServerEvents.tags('item', e => { e.add('pack:out', e.get('pack:a').getObjectIds()); e.add('pack:empty', e.get('pack:none').getObjectIds()); e.add('pack:bad', e.get(3).getObjectIds()) })` },
      { itemTags },
    )
    expect(out.itemTags['pack:out'].values).toEqual(['minecraft:x', 'minecraft:z', 'minecraft:w', 'minecraft:y'])
    expect(out.itemTags['pack:empty'].values).toEqual([])
  })
})

describe('runKubeJsScripts の条件の形・関数の条件・値の関数・登録（#344）', () => {
  const recipes: ProcessingRecipe[] = [
    { ...wheat, group: 'flour' },
    ironOre,
    { ...wheat, id: 'pack:milling/sugar', items: ['minecraft:sugar'] },
  ]
  const ids = (out: ReturnType<typeof run>) => out.recipes.map((r) => r.id)
  const del = (filter: string, modVersions: Record<string, string>) => run({ 'f.js': `ServerEvents.recipes(e => { e.remove(${filter}) })` }, { recipes, modVersions })
  const ALL = ['create:milling/wheat', 'create:crushing/iron_ore', 'pack:milling/sugar']

  it('[TP-KJS-FILTERS] 1つだけの配列はオブジェクトだけを条件にし、ほかはすべてに合う。2つ以上の配列は、すべてに合うものがあればすべて', () => {
    for (const modVersions of [KJS_1802, KJS_2001, KJS_2101, {}]) {
      expect(ids(del(`['create:milling/wheat']`, modVersions))).toEqual([])
      expect(ids(del(`[{ id: 'create:milling/wheat' }]`, modVersions))).toEqual(['create:crushing/iron_ore', 'pack:milling/sugar'])
      expect(ids(del(`5`, modVersions))).toEqual([])
      expect(ids(del(`['*', 'create:milling/wheat']`, modVersions))).toEqual([])
    }
    for (const modVersions of [KJS_2001, KJS_2101]) {
      expect(ids(del(`['-', 'create:milling/wheat']`, modVersions))).toEqual(['create:crushing/iron_ore', 'pack:milling/sugar'])
      expect(ids(del(`['-', '-']`, modVersions))).toEqual(ALL)
      // or の値は配列でなくてもよい
      expect(ids(del(`{ or: 'create:milling/wheat' }`, modVersions))).toEqual(['create:crushing/iron_ore', 'pack:milling/sugar'])
      expect(ids(del(`{ not: [{ mod: 'pack' }, { id: 'create:milling/wheat' }] }`, modVersions))).toEqual(['create:milling/wheat', 'pack:milling/sugar'])
    }
    // 1802 は文字の or もすべてに合う
    expect(ids(del(`{ or: 'create:milling/wheat' }`, KJS_1802))).toEqual([])
  })

  it('[TP-KJS-FILTERS] 知らない項目は飛ばして数える。知っている項目がなければ、1802・KubeJS 6 はすべて、2101 はエラー', () => {
    for (const modVersions of [KJS_1802, KJS_2001, KJS_2101, {}]) {
      const out = del(`{ output: 'create:wheat_flour', weird: 1 }`, modVersions)
      expect(ids(out)).toEqual(['create:crushing/iron_ore'])
      expect(out.summary.unsupported).toEqual([{ name: 'レシピの条件 weird', count: 1 }])
      // 空のオブジェクトはどの版もすべて
      expect(ids(del(`{}`, modVersions))).toEqual([])
    }
    for (const modVersions of [KJS_1802, KJS_2001, {}]) expect(ids(del(`{ weird: 1 }`, modVersions))).toEqual([])
    const v2101 = run({ 'f.js': `ServerEvents.recipes(e => { e.remove({ weird: 1 }); e.remove({ id: 'create:milling/wheat' }) })` }, { recipes, modVersions: KJS_2101 })
    expect(ids(v2101)).toEqual(ALL)
    expect(v2101.summary.errors).toHaveLength(1)
    expect(v2101.summary.errors[0].message).toContain('Unable to parse recipe filter')
    // 1802 の exact: true は input・output がなければ何も変えない
    expect(ids(del(`{ id: 'create:milling/wheat', exact: true }`, KJS_1802))).toEqual(['create:crushing/iron_ore', 'pack:milling/sugar'])
  })

  it('[TP-KJS-FILTERS] 関数の条件：1802・KubeJS 6 はすべて、版の分からないときは数える、2101 は ctx.recipe() で調べる', () => {
    // 1802・KubeJS 6 は型の作り方（RecipeFilter.of）が先に読み、オブジェクトでないのですべてに合う（#346）
    for (const modVersions of [KJS_1802, KJS_2001]) {
      const out = del(`r => false`, modVersions)
      expect(ids(out)).toEqual([])
      expect(out.summary.unsupported).toEqual([])
      expect(ids(del(`{ not: r => false }`, modVersions))).toEqual(ALL)
    }
    const unknown = del(`ctx => true`, {})
    expect(ids(unknown)).toEqual(ALL)
    expect(unknown.summary.unsupported).toEqual([{ name: 'レシピの条件 関数', count: 1 }])
    expect(ids(del(`ctx => ctx.recipe().getMod() == 'pack'`, KJS_2101))).toEqual(['create:milling/wheat', 'create:crushing/iron_ore'])
    expect(ids(del(`ctx => ctx.recipe().getGroup() === 'flour' || ctx.recipe().getPath() === 'crushing/iron_ore'`, KJS_2101))).toEqual(['pack:milling/sugar'])
    expect(ids(del(`{ not: ctx => ctx.recipe().getType() == 'create:crushing' }`, KJS_2101))).toEqual(['create:crushing/iron_ore'])
    expect(
      ids(del(`[ctx => ctx.recipe().hasInput(ctx, '#c:ores/iron'), ctx => ctx.recipe().hasOutput(ctx, 'create:wheat_flour') && ctx.recipe().id == 'pack:milling/sugar']`, KJS_2101)),
    ).toEqual(['create:milling/wheat'])
    expect(
      ids(del(`ctx => ctx.recipe().getOrCreateId() === 'create:milling/wheat' && ctx.recipe().type === 'create:milling' && ctx.recipe().group === 'flour'`, KJS_2101)),
    ).toEqual(['create:crushing/iron_ore', 'pack:milling/sugar'])
    // ctx のほかの項目は数える。関数の中のエラーはイベントの残りを飛ばす
    const other = del(`ctx => { ctx.registries(); return false }`, KJS_2101)
    expect(other.summary.unsupported).toEqual([{ name: 'レシピの条件 ctx.registries', count: 3 }])
    const bad = run({ 'f.js': `ServerEvents.recipes(e => { e.remove(ctx => { throw new Error('x') }); e.remove('*') })` }, { recipes, modVersions: KJS_2101 })
    expect(ids(bad)).toEqual(ALL)
    expect(bad.summary.errors).toEqual([{ path: 'f.js', message: 'x' }])
  })

  it('[TP-KJS-FILTERS] 2101 の関数の条件は、真偽でない値を返すとエラーで、イベントの残りを飛ばす（#346）', () => {
    for (const body of [`ctx => 1`, `ctx => ctx.recipe().getMod()`, `ctx => {}`, `ctx => null`, `ctx => ({})`]) {
      const out = run({ 'f.js': `ServerEvents.recipes(e => { e.remove(${body}); e.remove('*') })` }, { recipes, modVersions: KJS_2101 })
      expect(ids(out)).toEqual(ALL)
      expect(out.summary.errors).toHaveLength(1)
      expect(out.summary.errors[0].message).toContain('Cannot convert to boolean')
    }
    expect(ids(del(`ctx => ctx.recipe().getMod() === 'pack'`, KJS_2101))).toEqual(['create:milling/wheat', 'create:crushing/iron_ore'])
  })

  it('[TP-KJS-FILTERS] customFilter（1802・KubeJS 6）の条件はすべてに合う。KubeJS 6 は関数かオブジェクトだけを受け付ける（#346）', () => {
    for (const modVersions of [KJS_1802, KJS_2001]) {
      expect(ids(del(`e.customFilter(r => false)`, modVersions))).toEqual([])
      expect(ids(del(`e.customFilter({ id: 'create:milling/wheat' })`, modVersions))).toEqual([])
      expect(ids(del(`{ not: e.customFilter(r => true) }`, modVersions))).toEqual(ALL)
      expect(ids(del(`[e.customFilter(r => false)]`, modVersions))).toEqual([])
    }
    // 1802 は何でも条件にする
    expect(ids(del(`e.customFilter('create:milling/wheat')`, KJS_1802))).toEqual([])
    for (const value of [`'create:milling/wheat'`, `null`, `Item.of('minecraft:a')`, `['x']`]) {
      const out = run({ 'f.js': `ServerEvents.recipes(e => { e.remove(e.customFilter(${value})); e.remove('*') })` }, { recipes, modVersions: KJS_2001 })
      expect(ids(out)).toEqual(ALL)
      expect(out.summary.errors).toHaveLength(1)
    }
    // 版の分からないときは数えるだけ
    const unknown = del(`e.customFilter(r => false)`, {})
    expect(ids(unknown)).toEqual(ALL)
    expect(unknown.summary.unsupported.map((u) => u.name)).toContain('レシピのイベントの customFilter')
  })

  it('[TP-KJS-FILTERS] id・type・mod・group の値の配列は、どの版も何にも合わない。input・output の配列はどれかの物（#346）', () => {
    for (const modVersions of [KJS_1802, KJS_2001, KJS_2101, {}]) {
      expect(ids(del(`{ id: ['create:milling/wheat', 'pack:milling/sugar'] }`, modVersions))).toEqual(ALL)
      expect(ids(del(`{ id: ['create:milling/wheat'] }`, modVersions))).toEqual(ALL)
      expect(ids(del(`{ type: ['create:milling'] }`, modVersions))).toEqual(ALL)
      expect(ids(del(`{ mod: ['pack'] }`, modVersions))).toEqual(ALL)
      expect(ids(del(`{ group: ['flour'] }`, modVersions))).toEqual(ALL)
      expect(ids(del(`{ output: ['minecraft:iron_nugget', 'create:wheat_flour'] }`, modVersions))).toEqual(['create:crushing/iron_ore'])
    }
  })

  it('[TP-KJS-FILTERS] 正規表現：Java の書き方を直す。2101 は旗でない文字で止まり、直せないものは数える', () => {
    for (const modVersions of [KJS_2001, KJS_2101]) {
      expect(ids(del(`{ id: '/(?i)MILLING\\\\/W/' }`, modVersions))).toEqual(['create:crushing/iron_ore', 'pack:milling/sugar'])
      expect(ids(del(`{ id: '/^pack:.*+/' }`, modVersions))).toEqual(['create:milling/wheat', 'create:crushing/iron_ore'])
      // 強欲な数の指定は戻らないので、続く文字に合わない
      expect(ids(del(`{ id: '/^pack:.*+r$/' }`, modVersions))).toEqual(ALL)
      expect(ids(del(`{ id: '/^pack:.*r$/' }`, modVersions))).toEqual(['create:milling/wheat', 'create:crushing/iron_ore'])
      expect(ids(del(`/WHEAT/i`, modVersions))).toEqual(['create:crushing/iron_ore', 'pack:milling/sugar'])
      const bad = del(`{ id: '/\\\\p{L}/' }`, modVersions)
      expect(ids(bad)).toEqual(ALL)
      expect(bad.summary.unsupported.map((u) => u.name)).toEqual(['レシピの条件 id', 'レシピの条件 直せない /正規表現/'])
    }
    // 2101 は g で止まり、i を読まない。KubeJS 6 は g を飛ばして i を読む
    expect(ids(del(`'/WHEAT/gi'`, KJS_2101))).toEqual(ALL)
    expect(ids(del(`/WHEAT/gi`, KJS_2101))).toEqual(ALL)
    expect(ids(del(`'/WHEAT/gi'`, KJS_2001))).toEqual(['create:crushing/iron_ore', 'pack:milling/sugar'])
    // 2101 の本体は次の / まで（'/iron/x/' の本体は iron）
    expect(ids(del(`'/iron/x/'`, KJS_2101))).toEqual(['create:milling/wheat', 'pack:milling/sugar'])
  })

  it('[TP-KJS-SETTERS] 版とレシピの種類にない値の関数はエラーで、イベントの残りを飛ばす', () => {
    const fails = (call: string, modVersions: Record<string, string>, legacy = false) => {
      const body = `${call}; e.recipes.${legacy ? 'createMilling' : 'create.milling'}('minecraft:a', 'minecraft:b').id('pack:after')`
      const out = run({ 's.js': legacy ? `onEvent('recipes', e => { ${body} })` : `ServerEvents.recipes(e => { ${body} })` }, { modVersions })
      return out.summary.errors.length === 1 && byId(out, 'pack:after') === undefined
    }
    const seq = `e.recipes.create.sequenced_assembly(['minecraft:a'], 'minecraft:b', [e.recipes.create.pressing('minecraft:t', 'minecraft:t')], 'minecraft:t')`
    for (const modVersions of [KJS_2001, KJS_2101]) {
      expect(fails(`${seq}.ingredients('minecraft:q')`, modVersions)).toBe(true)
      expect(fails(`${seq}.processingTime(5)`, modVersions)).toBe(true)
      expect(fails(`e.recipes.create.milling('minecraft:a', 'minecraft:b').ingredient('minecraft:q')`, modVersions)).toBe(true)
      expect(fails(`e.recipes.create.milling('minecraft:a', 'minecraft:b').keepHeldItem()`, modVersions)).toBe(true)
      expect(fails(`e.recipes.create.milling('minecraft:a', 'minecraft:b').sequence([])`, modVersions)).toBe(true)
      expect(fails(`e.recipes.create.mechanical_crafting('minecraft:a', ['A'], { A: 'minecraft:b' }).results('minecraft:z')`, modVersions)).toBe(true)
      expect(fails(`e.recipes.create.deploying('minecraft:a', ['minecraft:b', 'minecraft:c']).keepHeldItem()`, modVersions)).toBe(false)
      expect(fails(`e.smelting('minecraft:a', 'minecraft:b').results('minecraft:z')`, modVersions)).toBe(false)
    }
    expect(fails(`e.recipes.createSequencedAssembly(['minecraft:a'], 'minecraft:b', [e.recipes.createPressing('minecraft:t', 'minecraft:t')]).processingTime(5)`, KJS_1802, true)).toBe(true)
    expect(fails(`e.recipes.createMilling('minecraft:a', 'minecraft:b').loops(2)`, KJS_1802, true)).toBe(true)
    expect(fails(`e.recipes.createMilling('minecraft:a', 'minecraft:b').heated()`, KJS_1802, true)).toBe(false)
    // 版の分からないときはエラーにしない
    expect(fails(`e.recipes.create.milling('minecraft:a', 'minecraft:b').ingredient('minecraft:q')`, { kubejs_create: '9999.1.0' })).toBe(false)
  })

  it('[TP-KJS-SETTERS] 熱の値は版ごとに読み、1802 の keepHeldItem(false) は減らすに戻す', () => {
    const heatOf = (value: string, modVersions: Record<string, string>, legacy = false) => {
      const body = `e.recipes.${legacy ? 'createMixing' : 'create.mixing'}('minecraft:a', 'minecraft:b').heatRequirement(${value}).id('pack:mix')`
      const out = run({ 's.js': legacy ? `onEvent('recipes', e => { ${body} })` : `ServerEvents.recipes(e => { ${body} })` }, { modVersions })
      return out.summary.errors.length > 0 ? 'error' : (byId(out, 'pack:mix')?.heat ?? 'none')
    }
    expect(heatOf(`'heated'`, KJS_1802, true)).toBe('heated')
    expect(heatOf(`'HEATED'`, KJS_1802, true)).toBe('none')
    // 調べるときは大文字・小文字を見ないが、Create が読むのは小文字だけ（#494）
    expect(heatOf(`'HEATED'`, KJS_2001)).toBe('none')
    expect(heatOf(`'None'`, KJS_2001)).toBe('none')
    expect(heatOf(`'hot'`, KJS_2001)).toBe('error')
    expect(heatOf(`'SuperHeated'`, KJS_2101)).toBe('superheated')
    // 2101 は Rhino が HeatCondition に変える：ほかの文字・番号と引数なしはエラー、数は番号（#346）
    expect(heatOf(`'hot'`, KJS_2101)).toBe('error')
    expect(heatOf(``, KJS_2101)).toBe('error')
    expect(heatOf(`undefined`, KJS_2101)).toBe('error')
    expect(heatOf(`1`, KJS_2101)).toBe('heated')
    expect(heatOf(`2.9`, KJS_2101)).toBe('superheated')
    expect(heatOf(`0`, KJS_2101)).toBe('none')
    expect(heatOf(`-0.5`, KJS_2101)).toBe('none')
    expect(heatOf(`NaN`, KJS_2101)).toBe('none')
    expect(heatOf(`3`, KJS_2101)).toBe('error')
    expect(heatOf(`-1`, KJS_2101)).toBe('error')
    expect(heatOf(`Infinity`, KJS_2101)).toBe('error')
    // null・空の文字・ほかの値は熱なしにして数える
    for (const value of [`null`, `''`, `true`]) {
      const out = run({ 's.js': `ServerEvents.recipes(e => { e.recipes.create.mixing('minecraft:a', 'minecraft:b').heated().heatRequirement(${value}).id('pack:mix') })` }, { modVersions: KJS_2101 })
      expect(out.summary.errors).toEqual([])
      expect(byId(out, 'pack:mix')).not.toHaveProperty('heat')
      expect(out.summary.unsupported.map((u) => u.name)[0]).toMatch(/^熱の条件 /)
    }
    // 版の分からないときは小文字にして読み、読めなければ熱なし
    expect(heatOf(`'Heated'`, { kubejs_create: '9999.1.0' })).toBe('heated')
    expect(heatOf(`'hot'`, { kubejs_create: '9999.1.0' })).toBe('none')
    // KubeJS 6 の4つ目の引数も同じ（熱を使わない種類でもエラー）
    const arg = run({ 's.js': `ServerEvents.recipes(e => { e.recipes.create.milling('minecraft:a', 'minecraft:b', 100, 'hot') })` }, { modVersions: KJS_2001 })
    expect(arg.summary.errors).toHaveLength(1)
    const held = run(
      {
        's.js': `onEvent('recipes', e => {
          e.recipes.createDeploying('minecraft:a', ['minecraft:b', 'minecraft:c']).keepHeldItem().keepHeldItem(false).id('pack:off')
          e.recipes.createDeploying('minecraft:a', ['minecraft:b', 'minecraft:c']).keepHeldItem(true).id('pack:on')
        })`,
      },
      { modVersions: KJS_1802 },
    )
    expect(byId(held, 'pack:off')).not.toHaveProperty('keepHeldItem')
    expect(byId(held, 'pack:on')?.keepHeldItem).toBe(true)
  })

  it('[TP-KJS-SETTERS][TP-KJS-SEQ] .sequence([…]) は段を替え、使えない種類の段ならレシピをなくす。版の分からないときは何もしない', () => {
    const script = `ServerEvents.recipes(e => {
      const seq = () => e.recipes.create.sequenced_assembly(['minecraft:a'], 'minecraft:b', [e.recipes.create.pressing('minecraft:t', 'minecraft:t')], 'minecraft:t')
      seq().sequence([e.recipes.create.cutting('minecraft:t', 'minecraft:t'), e.recipes.create.filling('minecraft:t', ['minecraft:t', Fluid.of('minecraft:water', 10)])]).id('pack:new')
      seq().sequence([e.recipes.create.milling('minecraft:t', 'minecraft:t')]).loops(3).id('pack:bad')
    })`
    for (const modVersions of [KJS_2001, KJS_2101]) {
      const out = run({ 's.js': script }, { modVersions })
      expect(out.summary.errors).toEqual([])
      expect(byId(out, 'pack:new')?.sequence?.map((s) => s.type)).toEqual(['create:cutting', 'create:filling'])
      expect(byId(out, 'pack:bad')).toBeUndefined()
      // 段のレシピの値は足したレシピに残らない
      expect(out.recipes.filter((r) => r.id.startsWith('kubejs:'))).toEqual([])
      expect(out.summary.added).toBe(1)
    }
    const unknown = run({ 's.js': script }, { modVersions: { kubejs_create: '9999.1.0' } })
    expect(byId(unknown, 'pack:new')?.sequence?.map((s) => s.type)).toEqual(['create:pressing'])
  })

  it('[TP-KJS-FOR-EACH][TP-KJS-SETTERS] forEachRecipe で渡した Create のレシピは、版が分かれば値の関数で変える', () => {
    const script = `ServerEvents.recipes(e => {
      e.forEachRecipe({ type: 'create:milling' }, r => r.processingTime(20).results(['minecraft:z']))
      global.n = e.findRecipes({ id: 'create:crushing/iron_ore' }).map(r => r.processingTime(7).getId())
    })`
    for (const modVersions of [KJS_2001, KJS_2101]) {
      const out = run({ 's.js': script }, { recipes, modVersions })
      expect(out.summary.errors).toEqual([])
      expect(byId(out, 'create:milling/wheat')).toMatchObject({ duration: 20, results: [{ item: 'minecraft:z' }] })
      expect(byId(out, 'pack:milling/sugar')?.duration).toBe(20)
      expect(byId(out, 'create:crushing/iron_ore')?.duration).toBe(7)
      expect(out.summary.replaced).toBe(3)
    }
    // 1802 は .results がない
    const old = run(
      { 's.js': `onEvent('recipes', e => { e.forEachRecipe({ type: 'create:milling' }, r => r.processingTime(20)); e.forEachRecipe({}, r => r.results('minecraft:z')) })` },
      { recipes, modVersions: KJS_1802 },
    )
    expect(byId(old, 'create:milling/wheat')?.duration).toBe(20)
    expect(old.summary.errors).toHaveLength(1)
    // 版の分からないときは数えるだけ
    const unknown = run({ 's.js': script }, { recipes, modVersions: { kubejs_create: '9999.1.0' } })
    expect(byId(unknown, 'create:milling/wheat')?.duration).toBe(150)
    expect(unknown.summary.unsupported.map((u) => u.name)).toContain('レシピの processingTime')
    // 組み立て工程を使えない段にすれば消える
    const seq: ProcessingRecipe = { id: 'create:sequenced_assembly/x', type: 'create:sequenced_assembly', items: [], tags: [], duration: 0, results: [], sequence: [] }
    const gone = run(
      { 's.js': `ServerEvents.recipes(e => { e.forEachRecipe({ type: 'create:sequenced_assembly' }, r => r.sequence([e.recipes.create.milling('minecraft:t', 'minecraft:t')]).loops(2)) })` },
      { recipes: [seq], modVersions: KJS_2001 },
    )
    expect(gone.recipes).toEqual([])
    expect(gone.summary.removed).toBe(1)
  })

  it('[TP-KJS-ITEMS] CreateProcessingOutput：.of は抑え、new は抑えない（処理のレシピは 1 を超えればいつも出る、組み立て工程は重み）', () => {
    const out = run(
      {
        's.js': `ServerEvents.recipes(e => {
          e.recipes.create.milling([new CreateProcessingOutput('minecraft:a', 2), CreateProcessingOutput.of('minecraft:b', 0.5), new CreateProcessingOutput('minecraft:c', -1)], 'minecraft:x').id('pack:mill')
          e.recipes.create.sequenced_assembly([new CreateProcessingOutput('minecraft:a', 3), CreateProcessingOutput.of('minecraft:b', 3)], 'minecraft:x', [e.recipes.create.pressing('minecraft:t', 'minecraft:t')]).id('pack:seq')
          global.empty = CreateProcessingOutput.EMPTY.getId()
          e.recipes.create.milling([new CreateProcessingOutput('minecraft:d', '0.25'), CreateItem.of('minecraft:e', '0.5'), CreateItem.of('minecraft:f')], 'minecraft:x').id('pack:str')
        })`,
      },
      { modVersions: KJS_2101 },
    )
    expect(out.summary.errors).toEqual([])
    expect(byId(out, 'pack:mill')?.results).toEqual([
      { item: 'minecraft:a', count: 1, chance: 1 },
      { item: 'minecraft:b', count: 1, chance: 0.5 },
      { item: 'minecraft:c', count: 1, chance: 0 },
    ])
    expect(byId(out, 'pack:seq')?.results.map((r) => r.chance)).toEqual([0.75, 0.25])
    // 確率の文字は Rhino が数に直す（#346）
    expect(byId(out, 'pack:str')?.results.map((r) => r.chance)).toEqual([0.25, 0.5, 1])
  })

  it('[TP-KJS-ITEMS] new CreateProcessingOutput の引数が2つでないとき・数の引数に真偽や null を渡したときはエラー（#346）', () => {
    for (const call of [
      `new CreateProcessingOutput('minecraft:a')`,
      `new CreateProcessingOutput('minecraft:a', 2, 0.5)`,
      `new CreateProcessingOutput('minecraft:a', 2, {}, 0.5)`,
      `new CreateProcessingOutput('minecraft:a', true)`,
      `new CreateProcessingOutput('minecraft:a', null)`,
      `CreateItem.of('minecraft:a', undefined)`,
      `CreateProcessingOutput.of('minecraft:a', false)`,
    ]) {
      const out = run({ 's.js': `ServerEvents.recipes(e => { e.recipes.create.milling([${call}], 'minecraft:x').id('pack:one'); e.recipes.create.milling('minecraft:a', 'minecraft:b').id('pack:after') })` }, { modVersions: KJS_2101 })
      expect(out.summary.errors).toHaveLength(1)
      expect(byId(out, 'pack:one')).toBeUndefined()
      expect(byId(out, 'pack:after')).toBeUndefined()
    }
  })

  it('[TP-KJS-ITEMS] .withChance・.withCount・Item.of の数は Rhino と同じに変える（#346）', () => {
    const out = run(
      {
        's.js': `ServerEvents.recipes(e => {
          e.recipes.create.milling([Item.of('minecraft:a').withChance('0.25'), Item.of('minecraft:b').withCount('3'), Item.of('minecraft:c', 2.7)], 'minecraft:x').id('pack:ok')
        })`,
      },
      { modVersions: KJS_2001 },
    )
    expect(out.summary.errors).toEqual([])
    expect(byId(out, 'pack:ok')?.results).toEqual([
      { item: 'minecraft:a', count: 1, chance: 0.25 },
      { item: 'minecraft:b', count: 3, chance: 1 },
      { item: 'minecraft:c', count: 2, chance: 1 },
    ])
    for (const call of [`Item.of('minecraft:a').withChance()`, `Item.of('minecraft:a').withChance(null)`, `Item.of('minecraft:a').withChance(true)`, `Item.of('minecraft:a', NaN)`, `Item.of('minecraft:a', Infinity)`, `Item.of('minecraft:a').withCount('x')`]) {
      const bad = run({ 's.js': `ServerEvents.recipes(e => { e.recipes.create.milling([${call}], 'minecraft:x').id('pack:bad') })` }, { modVersions: KJS_2001 })
      expect(bad.summary.errors).toHaveLength(1)
      expect(byId(bad, 'pack:bad')).toBeUndefined()
    }
  })

  it('[TP-KJS-TAGS] getObjectIds は namespace のない ID を除き、登録にあるか分からない ID は残して数える', () => {
    const itemTags = {
      'pack:a': { replace: false, values: ['minecraft:x', 'gone:y', 'pack:unknown', '#pack:b'] },
      'pack:b': { replace: false, values: ['pack:sub/item'] },
    }
    const fluidTags = { 'pack:f': { replace: false, values: ['minecraft:water', 'pack:goo'] } }
    const script = {
      't.js': `ServerEvents.tags('item', e => { e.add('pack:out', e.get('pack:a').getObjectIds()) })
        ServerEvents.tags('fluid', e => { e.add('pack:fout', e.get('pack:f').getObjectIds()) })`,
    }
    const registry = { namespaces: ['minecraft', 'pack'], items: ['minecraft:x', 'pack:sub.item'], blocks: [], fluids: ['minecraft:water'] }
    const out = run(script, { itemTags, fluidTags, registry })
    expect(out.itemTags['pack:out'].values).toEqual(['minecraft:x', 'pack:unknown', 'pack:sub/item'])
    expect(out.fluidTags['pack:fout'].values).toEqual(['minecraft:water', 'pack:goo'])
    expect(out.summary.unsupported).toEqual([{ name: 'getObjectIds で登録にあるか分からない ID', count: 2 }])
    // 登録の手がかりがなければ、どれも残して数える
    const none = run(script, { itemTags, fluidTags, registry: null })
    expect(none.itemTags['pack:out'].values).toEqual(['minecraft:x', 'gone:y', 'pack:unknown', 'pack:sub/item'])
    expect(none.summary.unsupported).toEqual([{ name: 'getObjectIds で登録にあるか分からない ID', count: 6 }])
  })
})

describe('runKubeJsScripts の KubeJS 2001 を、Forge 1.20.1 のゲームと比べて分かった決まり（#494）', () => {
  it('[TP-KJS-RECIPE-CALLS] event.recipes.kubejs の shaped・shapeless は、event.shaped・event.shapeless と同じレシピを足す', () => {
    const of = (call: string) => byId(run2001(`${call}.id('pack:x')`), 'pack:x')
    for (const call of [`.shaped('create:wrench', ['A'], { A: 'minecraft:dirt' })`, `.shapeless('2x create:wrench', ['minecraft:dirt'])`]) {
      expect(of(`e.recipes.kubejs${call}`)).toEqual(of(`e${call}`))
      expect(of(`e${call}`)).toBeDefined()
    }
  })

  it('[TP-KJS-RECIPE-CALLS] event.custom の Create のレシピは、できる物を文字で書いてもよい。1.18.2 と 1.21.1 では読まない', () => {
    const script = `ServerEvents.recipes(e => e.custom({ type: 'create:milling', ingredients: [{ item: 'minecraft:a' }], results: ['2x minecraft:b', { item: 'minecraft:c' }] }).id('pack:x'))`
    const results = (kubejs_create: string) => byId(run({ 's.js': script }, { modVersions: { kubejs_create } }), 'pack:x')?.results.map((r) => [r.item, r.count])
    expect(results('2001.3.0-build.8')).toEqual([['minecraft:b', 2], ['minecraft:c', 1]])
    expect(results('2101.3.1')).toEqual([['minecraft:c', 1]])
  })

  const registry = { namespaces: ['create', 'minecraft'], items: ['minecraft:oak_planks', 'minecraft:birch_planks', 'minecraft:dirt', 'create:wrench'], blocks: ['minecraft:water'], fluids: ['create:honey'] }
  const itemTags = { 'minecraft:planks': { replace: false, values: ['minecraft:oak_planks', 'minecraft:birch_planks'] } }
  const run2001 = (body: string) => run({ 's.js': `ServerEvents.recipes(e => { ${body} })` }, { modVersions: KJS_2001, registry, itemTags, loader: 'forge', fluidBucket: 1000 })
  const mixing = (out: string, input: string) => byId(run2001(`e.recipes.create.mixing(${out}, ${input}).id('pack:x')`), 'pack:x')

  it('[TP-KJS-ERRORS] レシピのイベントのエラーは、ほかのファイルの残りも止める。1902・2101 は止めない', () => {
    const scripts = {
      'a.js': `ServerEvents.recipes(e => { e.recipes.create.milling('minecraft:a', 'minecraft:b').id('pack:before'); throw new Error('x') })`,
      'b.js': `ServerEvents.recipes(e => { e.recipes.create.milling('minecraft:a', 'minecraft:b').id('pack:after') })`,
    }
    const out = run(scripts, { modVersions: KJS_2001 })
    expect(byId(out, 'pack:before')).toBeDefined()
    expect(byId(out, 'pack:after')).toBeUndefined()
    expect(out.summary.errors.map((e) => e.path)).toEqual(['a.js'])
    for (const modVersions of [KJS_1902, KJS_2101]) expect(byId(run(scripts, { modVersions }), 'pack:after')).toBeDefined()
  })

  it('[TP-KJS-ERRORS] 再現しない呼び出しのあとのエラーは、ゲームでは起きない見込みなので、ほかのファイルを止めない', () => {
    const out = run(
      {
        'a.js': `ServerEvents.recipes(e => { Java.loadClass('a.B'); throw new Error('x') })`,
        'b.js': `ServerEvents.recipes(e => { e.recipes.create.milling('minecraft:a', 'minecraft:b').id('pack:after') })`,
      },
      { modVersions: KJS_2001 },
    )
    expect(out.summary.errors.map((e) => e.path)).toEqual(['a.js'])
    expect(byId(out, 'pack:after')).toBeDefined()
  })

  it('[TP-KJS-ITEMS] .weakNBT()・.strongNBT() は、その物だけの材料。物の一覧を読める', () => {
    const out = run2001(`
      const weak = Item.of('minecraft:potion', '{Potion:"minecraft:water"}').weakNBT()
      const strong = Item.of('minecraft:bucket').strongNBT()
      e.recipes.create.milling(weak.itemIds[0], strong.getStacks()[0]).id('pack:x')
      e.recipes.create.milling(strong.getItemIds()[0], weak.stacks[0]).id('pack:y')
    `)
    expect(byId(out, 'pack:x')).toMatchObject({ items: ['minecraft:bucket'], results: [{ item: 'minecraft:potion' }] })
    expect(byId(out, 'pack:y')).toMatchObject({ items: ['minecraft:potion'], results: [{ item: 'minecraft:bucket' }] })
  })

  it('[TP-RECIPE-INGREDIENTS] .weakNBT()・.strongNBT() の NBT は、材料の条件になる', () => {
    const out = run2001(`
      const cook = (id, ...ingredients) => e.custom({ type: 'farmersdelight:cooking', ingredients, result: { item: 'pack:tea' } }).id(id)
      const water = '{Potion:"minecraft:water"}'
      cook('pack:weak', Item.of('minecraft:potion', water).weakNBT(), Item.of('minecraft:potion', water))
      cook('pack:strong', Item.of('minecraft:potion', 2, water).strongNBT(), Item.of('minecraft:potion').withNBT({ Potion: 'minecraft:water' }).withCount(1).strongNBT())
      cook('pack:none', Item.of('minecraft:potion').weakNBT())
    `)
    const snbt = '{"Potion":"minecraft:water"}'
    expect(byId(out, 'pack:weak')!.ingredients!.map((i) => i.nbt)).toEqual([{ snbt, partial: true }, undefined])
    expect(byId(out, 'pack:strong')!.ingredients!.map((i) => i.nbt)).toEqual([{ snbt, partial: false }, { snbt, partial: false }])
    expect(byId(out, 'pack:none')!.ingredients!.map((i) => i.nbt)).toEqual([undefined])
  })

  it('[TP-KJS-FLUID-FIRST] 物を先に読む。材料の液体の文字は読めず、できる物の液体の文字は 1 バケツ', () => {
    expect(mixing(`'minecraft:dirt'`, `['minecraft:water', 'minecraft:dirt']`)).toBeUndefined()
    expect(mixing(`'create:honey'`, `'minecraft:dirt'`)).toMatchObject({ results: [], fluidResults: ['create:honey'] })
    expect(mixing(`'250x create:honey'`, `'minecraft:dirt'`)).toBeUndefined()
    expect(mixing(`{ id: 'create:honey', amount: 250 }`, `'minecraft:dirt'`)).toBeUndefined()
    // 物でも液体でもないオブジェクトの材料は、何を入れても合わない
    expect(mixing(`'minecraft:dirt'`, `['minecraft:dirt', { id: 'minecraft:water', amount: 250 }]`)?.ingredients).toEqual([{ items: ['minecraft:dirt'], tags: [] }, { items: [], tags: [] }])
    expect(mixing(`'minecraft:dirt'`, `['minecraft:dirt', { tag: 'minecraft:water', amount: 250 }]`)?.ingredients?.[1]).toEqual({ items: [], tags: ['minecraft:water'] })
    expect(byId(run2001(`e.recipes.create.milling(['minecraft:dirt', Fluid.of('minecraft:lava', 10)], 'minecraft:dirt').id('pack:x')`), 'pack:x')?.fluidResults).toEqual(['minecraft:lava'])
  })

  it('[TP-KJS-ITEMS] 正規表現と @Mod は合う物のどれか。タグのできる物は最初の物', () => {
    const planks = { items: ['minecraft:oak_planks', 'minecraft:birch_planks'], tags: [] }
    expect(mixing(`'minecraft:dirt'`, `['2x /.*_planks/', 'minecraft:dirt']`)?.ingredients).toEqual([planks, planks, { items: ['minecraft:dirt'], tags: [] }])
    expect(mixing(`'minecraft:dirt'`, `/.*_planks/`)?.ingredients).toEqual([planks])
    expect(mixing(`'minecraft:dirt'`, `Ingredient.of(/.*_planks/)`)?.items).toEqual(planks.items)
    expect(mixing(`'minecraft:dirt'`, `'@create'`)?.ingredients).toEqual([{ items: ['create:wrench'], tags: [] }])
    expect(byId(run2001(`e.smelting('minecraft:dirt', '/.*_planks/').id('pack:x')`), 'pack:x')?.items).toEqual(planks.items)
    expect(byId(run2001(`e.shapeless('minecraft:dirt', ['/.*_planks/']).id('pack:x')`), 'pack:x')?.items).toEqual(planks.items)
    expect(mixing(`'3x #minecraft:planks'`, `'minecraft:dirt'`)?.results).toEqual([{ item: 'minecraft:oak_planks', count: 3, chance: 1 }])
    expect(mixing(`'minecraft:dirt'`, `Item.of('#minecraft:planks')`)?.items).toEqual(['minecraft:oak_planks'])
  })

  it('[TP-KJS-SETTERS] 引数のない関数に引数を書くとエラー', () => {
    for (const call of ['heated(true)', 'superheated(1)']) expect(run2001(`e.recipes.create.mixing('minecraft:a', 'minecraft:b').${call}`).summary.errors).toHaveLength(1)
    expect(run2001(`e.recipes.create.deploying('minecraft:a', ['minecraft:b', 'minecraft:c']).keepHeldItem(false)`).summary.errors).toHaveLength(1)
  })

  it('[TP-KJS-FLUIDS] event.custom の中の Fluid.of は、材料なら読めず、できる物なら空になる', () => {
    const custom = (ingredients: string, results: string) => byId(run2001(`e.custom({ type: 'create:mixing', ingredients: ${ingredients}, results: ${results} }).id('pack:x')`), 'pack:x')
    expect(custom(`[Fluid.of('minecraft:water', 250)]`, `[{ item: 'minecraft:dirt' }]`)).toBeUndefined()
    expect(custom(`[Fluid.of('minecraft:water', 250).toJson()]`, `[{ item: 'minecraft:dirt' }]`)?.fluids).toEqual(['minecraft:water'])
    const empty = custom(`[{ item: 'minecraft:dirt' }]`, `[Fluid.of('minecraft:lava', 250)]`)
    expect(empty?.results).toEqual([])
    expect(empty?.fluidResults).toBeUndefined()
  })
})

describe('runKubeJsScripts の液体を先に読む決まり・数の上限・ローダー（#376）', () => {
  const registry = { namespaces: ['create', 'minecraft'], items: [], blocks: [], fluids: ['create:honey'] }
  const run2101 = (body: string, over: Partial<ScriptRunInput> = {}) => run({ 's.js': `ServerEvents.recipes(e => { ${body} })` }, { modVersions: KJS_2101, registry, ...over })
  const run1802 = (body: string, loader: ScriptRunInput['loader']) => run({ 's.js': `onEvent('recipes', e => { ${body} })` }, { modVersions: KJS_1802, loader })

  it('[TP-KJS-FLUID-FIRST] 2101：文字の #タグ・@Mod・正規表現は液体のタグ。登録にある液体の ID も液体。Ingredient.of・{ tag }・ほかの ID は物', () => {
    const out = run2101(`
      const mix = (id, input) => e.recipes.create.mixing('minecraft:diamond', input).id(id)
      mix('pack:tag', ['#minecraft:planks', 'minecraft:dirt'])
      mix('pack:count', '2x #minecraft:planks')
      mix('pack:mod', '@create')
      mix('pack:regex', /minecraft:.*/)
      mix('pack:water', '250x minecraft:water')
      mix('pack:honey', 'create:honey')
      mix('pack:item', [Ingredient.of('#minecraft:planks'), { tag: 'minecraft:logs' }, ['#minecraft:sand', 'minecraft:gravel'], '2x minecraft:dirt'])
      e.recipes.create.mixing('minecraft:lava', 'minecraft:dirt').id('pack:result')`)
    expect(byId(out, 'pack:tag')).toMatchObject({ fluidIngredients: [{ fluids: [], fluidTags: ['minecraft:planks'] }], fluidAmount: 1000, ingredients: [{ items: ['minecraft:dirt'], tags: [] }] })
    expect(byId(out, 'pack:count')).toMatchObject({ fluidTags: ['minecraft:planks'], fluidAmount: 2, ingredients: [] })
    for (const id of ['pack:mod', 'pack:regex']) expect(byId(out, id)).toMatchObject({ fluidAmount: 1000, ingredients: [] })
    expect(byId(out, 'pack:water')).toMatchObject({ fluids: ['minecraft:water'], fluidAmount: 250 })
    expect(byId(out, 'pack:honey')).toMatchObject({ fluids: ['create:honey'], fluidAmount: 1000 })
    expect(byId(out, 'pack:item')).toMatchObject({ fluidIngredients: [] })
    expect(byId(out, 'pack:item')?.ingredients?.slice(0, 3)).toEqual([
      { items: [], tags: ['minecraft:planks'] },
      { items: [], tags: ['minecraft:logs'] },
      { items: ['minecraft:gravel'], tags: ['minecraft:sand'] },
    ])
    expect(byId(out, 'pack:result')).toMatchObject({ results: [], fluidResults: ['minecraft:lava'] })
  })

  it('[TP-KJS-FLUID-FIRST] 2101：液体のオブジェクトを書いたレシピは作られない。イベントの残りは続く', () => {
    const out = run2101(`
      e.recipes.create.mixing('minecraft:diamond', [{ fluid: 'minecraft:water', amount: 250 }]).id('pack:fluid')
      e.recipes.create.mixing('minecraft:diamond', [{ tag: 'minecraft:water', amount: 250 }]).id('pack:tag')
      e.recipes.create.mixing([{ id: 'minecraft:lava', amount: 250 }], 'minecraft:dirt').id('pack:result')
      e.recipes.create.mixing('minecraft:diamond', 'minecraft:dirt').id('pack:after')`)
    expect(out.recipes.filter((r) => r.id.startsWith('pack:')).map((r) => r.id)).toEqual(['pack:after'])
  })

  it('[TP-KJS-LIMITS] 2101：材料・できる物の数が上限を超えるレシピと、使わない処理時間を書いたレシピは残さない。1802 は残す', () => {
    const out = run2101(`
      const c = e.recipes.create
      c.pressing(['minecraft:a', 'minecraft:b', 'minecraft:c'], 'minecraft:dirt').id('pack:results')
      c.pressing(['minecraft:a', 'minecraft:b'], 'minecraft:dirt').id('pack:ok')
      c.pressing('minecraft:a', 'minecraft:dirt').processingTime(50).id('pack:time')
      c.deploying('minecraft:a', ['minecraft:a', 'minecraft:b', 'minecraft:c']).id('pack:items')
      c.milling('minecraft:a', '#minecraft:planks').id('pack:tag')
      c.milling([Fluid.of('minecraft:lava', 10)], 'minecraft:dirt').id('pack:fluid')
      c.sequenced_assembly('minecraft:a', '#minecraft:planks', [c.cutting('minecraft:b', '#minecraft:planks')], 'minecraft:b').id('pack:seq')
      c.sequenced_assembly('minecraft:a', '#minecraft:planks', [c.cutting('minecraft:b', 'minecraft:b')], 'minecraft:b').id('pack:seq_ok')`)
    expect(out.recipes.filter((r) => r.id.startsWith('pack:')).map((r) => r.id)).toEqual(['pack:ok', 'pack:seq_ok'])
    expect(out.summary.added).toBe(2)
    expect(byId(run1802(`e.recipes.createPressing(['minecraft:a', 'minecraft:b', 'minecraft:c'], 'minecraft:dirt').id('pack:results')`, 'fabric'), 'pack:results')).toBeDefined()
  })

  it('[TP-KJS-FLUIDS] 1802 の Fabric：材料の Fluid.of(…) は空の液体になる。{ fluid, amount } とできる液体はそのまま。Forge はそのまま', () => {
    const body = `
      e.recipes.createMixing(Fluid.of('minecraft:lava', 500), [Fluid.of('minecraft:water', 250)]).id('pack:of')
      e.recipes.createMixing('minecraft:a', [{ fluid: 'minecraft:water', amount: 250 }]).id('pack:json')`
    const fabric = run1802(body, 'fabric')
    expect(byId(fabric, 'pack:of')).toMatchObject({ fluids: ['minecraft:empty'], fluidResults: ['minecraft:lava'] })
    expect(byId(fabric, 'pack:json')).toMatchObject({ fluids: ['minecraft:water'], fluidAmount: 250 })
    expect(byId(run1802(body, 'forge'), 'pack:of')).toMatchObject({ fluids: ['minecraft:water'], fluidAmount: 250 })
  })

  it('[TP-KJS-FLUIDS] event.custom に Fluid.of(…) をそのまま書いたレシピは足されない。toJson() なら足される', () => {
    const custom = (fluid: string) => `e.custom({ type: 'create:mixing', ingredients: [${fluid}], results: [{ item: 'minecraft:a' }] }).id('pack:c')`
    expect(byId(run1802(custom(`Fluid.of('minecraft:water', 250)`), 'fabric'), 'pack:c')).toBeUndefined()
    expect(byId(run1802(custom(`Fluid.of('minecraft:water', 250).toJson()`), 'fabric'), 'pack:c')).toMatchObject({ fluids: ['minecraft:water'], fluidAmount: 250 })
    expect(byId(run2101(custom(`Fluid.of('minecraft:water', 250)`)), 'pack:c')).toBeUndefined()
  })

  it('[TP-KJS-ITEMS] 2101：Item.of(タグ) はエラーで、イベントの残りを飛ばす', () => {
    const out = run2101(`e.recipes.create.milling('minecraft:a', Item.of('#minecraft:planks')).id('pack:x')`)
    expect(byId(out, 'pack:x')).toBeUndefined()
    expect(out.summary.errors).toHaveLength(1)
  })

  it('[TP-KJS-GLOBALS] Platform.isFabric・isForge・isNeoForge は、KubeJS の jar のローダーで答える', () => {
    const answers = (loader: ScriptRunInput['loader']) =>
      ['isFabric', 'isForge', 'isNeoForge'].filter((f) => byId(run({ 's.js': `ServerEvents.recipes(e => { if (Platform.${f}()) e.recipes.create.milling('minecraft:a', 'minecraft:b').id('pack:x') })` }, { loader }), 'pack:x'))
    expect(answers('fabric')).toEqual(['isFabric'])
    expect(answers('forge')).toEqual(['isForge'])
    expect(answers('neoforge')).toEqual(['isForge', 'isNeoForge'])
    expect(answers(null)).toEqual([])
  })
})
