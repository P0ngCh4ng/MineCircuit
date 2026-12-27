// スクリプトのレシピの読み方を、ゲームの KubeJS と比べるためのスクリプト（docs/create-verification.md「スクリプトのレシピをゲームと比べる」。#376）。
// どれもこのファイルで作る。Modpack のスクリプトは写さない。
// エラーはイベントの残りを飛ばすので、1つの場合を1つのファイルにする。エラーになる場合は、後ろに AFTER を置き、飛ばされたことを見る。

/** KubeJS の版の系統（TP-KJS-CREATE-VERSION） */
export type ScriptLine = '1802' | '2101'

/** 同じイベントの後ろに置くレシピ。前でエラーになれば足されない */
const after = (line: ScriptLine, name: string) =>
  line === '1802' ? `e.recipes.createMilling('minecraft:stick', 'minecraft:stone').id('check:${name}/after')` : `e.recipes.create.milling('minecraft:stick', 'minecraft:stone').id('check:${name}/after')`

/** kubejs-create 1802 の書き方。名前 → イベントの中身 */
const CASES_1802: Readonly<Record<string, string>> = {
  // 組み立て工程（TP-KJS-SEQ）
  'seq/defaults': `
    let t = 'create:incomplete_precision_mechanism'
    e.recipes.createSequencedAssembly(['minecraft:diamond'], 'minecraft:gold_ingot', [
      e.recipes.createDeploying(t, [t, 'create:cogwheel']),
      e.recipes.createPressing(t, t),
      e.recipes.createCutting(t, t),
      e.recipes.createFilling(t, [t, Fluid.of('minecraft:water', 1000)]),
    ]).id('check:seq/defaults')`,
  'seq/set': `e.recipes.createSequencedAssembly([Item.of('minecraft:diamond').withChance(3), Item.of('minecraft:emerald').withChance(1)], '#minecraft:planks',
    [e.recipes.createPressing('minecraft:clay', 'minecraft:clay')]).transitionalItem('minecraft:clay').loops(2).id('check:seq/set')`,
  'seq/bad_type': `e.recipes.createSequencedAssembly(['minecraft:diamond'], 'minecraft:gold_ingot', [
      e.recipes.createDeploying('minecraft:clay', ['minecraft:clay', 'minecraft:stick']).id('check:seq/bad_type/1'),
      e.recipes.createMilling('minecraft:clay', 'minecraft:clay').id('check:seq/bad_type/2'),
      e.recipes.createPressing('minecraft:clay', 'minecraft:clay').id('check:seq/bad_type/3'),
    ]).id('check:seq/bad_type')`,
  'seq/json_step': `e.recipes.createSequencedAssembly(['minecraft:diamond'], 'minecraft:gold_ingot', [
      e.recipes.createDeploying('minecraft:clay', ['minecraft:clay', 'minecraft:stick']).id('check:seq/json_step/1'),
      { type: 'create:cutting', ingredients: [{ item: 'minecraft:clay' }], results: [{ item: 'minecraft:clay' }] },
      e.recipes.createPressing('minecraft:clay', 'minecraft:clay').id('check:seq/json_step/3'),
    ]).id('check:seq/json_step')`,
  'seq/custom_step': `e.recipes.createSequencedAssembly(['minecraft:diamond'], 'minecraft:gold_ingot', [
      e.custom({ type: 'create:cutting', ingredients: [{ item: 'minecraft:clay' }], results: [{ item: 'minecraft:clay' }] }).id('check:seq/custom_step/1'),
    ]).transitionalItem('minecraft:clay').id('check:seq/custom_step')`,
  'seq/empty': `e.recipes.createSequencedAssembly(['minecraft:diamond'], 'minecraft:gold_ingot', []).id('check:seq/empty')`,
  // 値の関数（TP-KJS-SETTERS）
  'set/heat': `
    e.recipes.createMixing('minecraft:diamond', 'minecraft:dirt').heated().id('check:set/heated')
    e.recipes.createMixing('minecraft:diamond', 'minecraft:gravel').superheated().processingTime(40).id('check:set/superheated')
    e.recipes.createMixing('minecraft:diamond', 'minecraft:sand').heatRequirement('heated').id('check:set/heat_word')
    e.recipes.createMixing('minecraft:diamond', 'minecraft:clay').heatRequirement('none').id('check:set/heat_none')`,
  'set/heat_upper': `e.recipes.createMixing('minecraft:diamond', 'minecraft:cobblestone').heatRequirement('HEATED').id('check:set/heat_upper')`,
  'set/heat_unknown': `e.recipes.createMixing('minecraft:diamond', 'minecraft:granite').heatRequirement('hot').id('check:set/heat_unknown')`,
  'set/held': `
    e.recipes.createDeploying('minecraft:diamond', ['minecraft:dirt', 'minecraft:stick']).keepHeldItem().id('check:set/held')
    e.recipes.createDeploying('minecraft:diamond', ['minecraft:sand', 'minecraft:stick']).keepHeldItem().keepHeldItem(false).id('check:set/held_off')
    e.recipes.createDeploying('minecraft:diamond', ['minecraft:clay', 'minecraft:stick']).keepHeldItem(true).id('check:set/held_on')`,
  'set/results': `e.recipes.createMilling('minecraft:diamond', 'minecraft:dirt').results('minecraft:emerald').id('check:set/results')`,
  'set/ingredients': `e.recipes.createMilling('minecraft:diamond', 'minecraft:dirt').ingredients('minecraft:sand').id('check:set/ingredients')`,
  'set/sequence': `e.recipes.createSequencedAssembly(['minecraft:diamond'], 'minecraft:gold_ingot', [e.recipes.createPressing('minecraft:clay', 'minecraft:clay')])
    .sequence([]).id('check:set/sequence')`,
  'set/seq_time': `e.recipes.createSequencedAssembly(['minecraft:diamond'], 'minecraft:gold_ingot', [e.recipes.createPressing('minecraft:clay', 'minecraft:clay')])
    .processingTime(5).id('check:set/seq_time')`,
  'set/mill_loops': `e.recipes.createMilling('minecraft:diamond', 'minecraft:dirt').loops(2).id('check:set/mill_loops')`,
  'set/mill_held': `e.recipes.createMilling('minecraft:diamond', 'minecraft:dirt').keepHeldItem().id('check:set/mill_held')`,
  'set/mill_heated': `e.recipes.createMilling('minecraft:diamond', 'minecraft:dirt').heated().id('check:set/mill_heated')`,
  'set/crafting_time': `e.recipes.createMechanicalCrafting('minecraft:diamond', ['A'], { A: 'minecraft:dirt' }).processingTime(5).id('check:set/crafting_time')`,
  // jar のレシピを変える（TP-KJS-FOR-EACH）
  'each/time': `e.forEachRecipe({ type: 'create:milling' }, r => r.processingTime(20))`,
  // 液体の材料の書き方（TP-KJS-FLUIDS）
  'fluid/forms': `
    e.recipes.createMixing('minecraft:diamond', ['minecraft:dirt', Fluid.of('minecraft:water', 1000)]).id('check:fluid/of')
    e.recipes.createMixing('minecraft:diamond', ['minecraft:dirt', Fluid.water(1000)]).id('check:fluid/water')
    e.recipes.createMixing('minecraft:diamond', ['minecraft:dirt', { fluid: 'minecraft:water', amount: 1000 }]).id('check:fluid/object')
    e.recipes.createMixing('minecraft:diamond', ['minecraft:dirt', { fluidTag: 'minecraft:water', amount: 1000 }]).id('check:fluid/tag')
    e.recipes.createFilling('minecraft:diamond', ['minecraft:dirt', Fluid.of('minecraft:water', 1000)]).id('check:fluid/filling')
    e.recipes.createFilling('minecraft:diamond', [Fluid.of('minecraft:lava'), 'minecraft:dirt']).id('check:fluid/filling_bucket')
    e.custom({ type: 'create:mixing', ingredients: [{ item: 'minecraft:dirt' }, Fluid.of('minecraft:water', 1000)], results: [{ item: 'minecraft:diamond' }] }).id('check:fluid/custom')
    e.custom({ type: 'create:mixing', ingredients: [{ item: 'minecraft:dirt' }, Fluid.of('minecraft:water', 1000).toJson()], results: [{ item: 'minecraft:diamond' }] }).id('check:fluid/custom_json')`,
  // 材料のタグの書き方（TP-KJS-ITEMS）
  'tag/forms': `
    e.recipes.createMilling('minecraft:diamond', '#minecraft:planks').id('check:tag/plain')
    e.recipes.createMilling('minecraft:diamond', Ingredient.of('#minecraft:planks')).id('check:tag/ingredient')
    e.recipes.createMilling('minecraft:diamond', { tag: 'minecraft:planks' }).id('check:tag/object')
    e.recipes.createMilling('minecraft:diamond', [['#minecraft:planks', 'minecraft:dirt']]).id('check:tag/any')
    e.recipes.createMixing('minecraft:diamond', ['2x #minecraft:planks', 'minecraft:dirt']).id('check:tag/count')`,
  // Platform（TP-KJS-GLOBALS）
  'platform/loader': `
    if (Platform.isFabric()) e.recipes.createMilling('minecraft:diamond', 'minecraft:dirt').id('check:platform/fabric')
    if (Platform.isForge()) e.recipes.createMilling('minecraft:diamond', 'minecraft:dirt').id('check:platform/forge')
    if (Platform.isLoaded('create')) e.recipes.createMilling('minecraft:diamond', 'minecraft:dirt').id('check:platform/create')`,
  // 作り方の基本（TP-KJS-RECIPE-CALLS・TP-KJS-ITEMS・TP-KJS-PROCESSING-TIME）
  'call/basic': `
    e.recipes.createCrushing(['2x minecraft:diamond', Item.of('minecraft:emerald', 3).withChance(0.25)], '#minecraft:planks').id('check:call/crushing')
    e.recipes.createMixing('minecraft:diamond', ['2x minecraft:dirt', 'minecraft:sand']).id('check:call/mixing')
    e.recipes.createCompacting(Fluid.of('minecraft:lava', 500), ['minecraft:dirt', Fluid.of('minecraft:water', 1000)]).id('check:call/compacting')
    e.recipes.createEmptying(['minecraft:glass_bottle', Fluid.of('minecraft:water', 250)], 'minecraft:honey_bottle').id('check:call/emptying')
    e.recipes.createSplashing('minecraft:diamond', 'minecraft:dirt').id('check:call/splashing')
    e.recipes.createHaunting('minecraft:diamond', 'minecraft:dirt').id('check:call/haunting')
    e.recipes.createSandpaperPolishing('minecraft:diamond', 'minecraft:dirt').id('check:call/sandpaper')
    e.smelting('minecraft:diamond', 'minecraft:dirt').id('check:call/smelting')
    e.custom({ type: 'create:milling', ingredients: [{ item: 'minecraft:dirt' }], results: [{ item: 'minecraft:diamond' }] }).id('check:call/custom')`,
}

/** kubejs-create 2101 の書き方 */
const CASES_2101: Readonly<Record<string, string>> = {
  'seq/positional': `
    let t = 'create:incomplete_precision_mechanism'
    e.recipes.create.sequenced_assembly([CreateItem.of('minecraft:diamond', 120), CreateItem.of('minecraft:emerald', 0.25)], 'minecraft:gold_ingot', [
      e.recipes.create.deploying(t, [t, 'create:cogwheel']).id('check:seq/positional/1'),
      e.recipes.create.pressing(t, t),
      e.recipes.create.filling(t, [t, Fluid.of('minecraft:water', 250)]),
      e.custom({ type: 'create:cutting', ingredients: [{ item: t }], results: [{ id: t }] }),
    ], t, 3).id('check:seq/positional')`,
  'seq/no_transitional': `e.recipes.create.sequenced_assembly(['minecraft:diamond'], 'minecraft:gold_ingot', [e.recipes.create.pressing('minecraft:clay', 'minecraft:clay')]).id('check:seq/no_transitional')`,
  'seq/set': `e.recipes.create.sequenced_assembly(['minecraft:diamond'], '#minecraft:planks', [e.recipes.create.pressing('minecraft:clay', 'minecraft:clay')])
    .transitionalItem('minecraft:clay').loops(2).id('check:seq/set')`,
  'seq/no_loops': `e.recipes.create.sequenced_assembly(['minecraft:diamond'], 'minecraft:gold_ingot', [e.recipes.create.pressing('minecraft:clay', 'minecraft:clay')], 'minecraft:clay').id('check:seq/no_loops')`,
  'seq/single_step': `e.recipes.create.sequenced_assembly(['minecraft:diamond'], 'minecraft:gold_ingot', e.recipes.create.pressing('minecraft:clay', 'minecraft:clay'), 'minecraft:clay').id('check:seq/single_step')`,
  'seq/json_step': `e.recipes.create.sequenced_assembly(['minecraft:diamond'], 'minecraft:gold_ingot', [
      e.recipes.create.deploying('minecraft:clay', ['minecraft:clay', 'minecraft:stick']).id('check:seq/json_step/1'),
      { type: 'create:cutting', ingredients: [{ item: 'minecraft:clay' }], results: [{ id: 'minecraft:clay' }] },
      e.recipes.create.pressing('minecraft:clay', 'minecraft:clay').id('check:seq/json_step/3'),
    ], 'minecraft:clay').id('check:seq/json_step')`,
  'seq/bad_type': `e.recipes.create.sequenced_assembly(['minecraft:diamond'], 'minecraft:gold_ingot', [
      e.recipes.create.deploying('minecraft:clay', ['minecraft:clay', 'minecraft:stick']).id('check:seq/bad_type/1'),
      e.recipes.create.milling('minecraft:clay', 'minecraft:clay').id('check:seq/bad_type/2'),
      e.recipes.create.pressing('minecraft:clay', 'minecraft:clay').id('check:seq/bad_type/3'),
    ], 'minecraft:clay').id('check:seq/bad_type')`,
  'seq/empty': `e.recipes.create.sequenced_assembly(['minecraft:diamond'], 'minecraft:gold_ingot', [], 'minecraft:clay').id('check:seq/empty')`,
  'set/heat': `
    e.recipes.create.mixing('minecraft:diamond', 'minecraft:dirt').heated().id('check:set/heated')
    e.recipes.create.mixing('minecraft:diamond', 'minecraft:gravel').superheated().processingTime(40).id('check:set/superheated')
    e.recipes.create.mixing('minecraft:diamond', 'minecraft:sand').heatRequirement('SuperHeated').id('check:set/heat_case')
    e.recipes.create.mixing('minecraft:diamond', 'minecraft:clay').heatRequirement(1).id('check:set/heat_number')
    e.recipes.create.mixing('minecraft:diamond', 'minecraft:granite').heatRequirement(2.9).id('check:set/heat_fraction')
    e.recipes.create.mixing('minecraft:diamond', 'minecraft:diorite').heated().heatRequirement(0).id('check:set/heat_zero')`,
  'set/heat_unknown': `e.recipes.create.mixing('minecraft:diamond', 'minecraft:dirt').heatRequirement('hot').id('check:set/heat_unknown')`,
  'set/heat_3': `e.recipes.create.mixing('minecraft:diamond', 'minecraft:dirt').heatRequirement(3).id('check:set/heat_3')`,
  'set/heat_missing': `e.recipes.create.mixing('minecraft:diamond', 'minecraft:dirt').heatRequirement().id('check:set/heat_missing')`,
  // null と空の文字は入れない。KubeJS が「Value not set」で止まり、サーバーが起動しない（TP-KJS-SETTERS）
  'set/heat_true': `e.recipes.create.mixing('minecraft:diamond', 'minecraft:dirt').heated().heatRequirement(true).id('check:set/heat_true')`,
  'set/held': `e.recipes.create.deploying('minecraft:diamond', ['minecraft:dirt', 'minecraft:stick']).keepHeldItem().id('check:set/held')`,
  'set/held_false': `e.recipes.create.deploying('minecraft:diamond', ['minecraft:dirt', 'minecraft:stick']).keepHeldItem(false).id('check:set/held_false')`,
  'set/values': `
    e.recipes.create.mixing('minecraft:diamond', 'minecraft:dirt', 50).heated().results(['minecraft:emerald', Fluid.of('minecraft:lava', 10)]).ingredients(['minecraft:sand', Fluid.of('minecraft:water', 100)]).id('check:set/values')
    e.recipes.create.emptying(['minecraft:bucket', Fluid.of('minecraft:water', 1000)], 'minecraft:water_bucket').results([Fluid.of('minecraft:lava', 500)]).id('check:set/values_drain')`,
  'set/seq_values': `e.recipes.create.sequenced_assembly(['minecraft:diamond'], 'minecraft:gold_ingot', [e.recipes.create.pressing('minecraft:clay', 'minecraft:clay')], 'minecraft:clay')
    .results(['minecraft:emerald']).ingredient('#minecraft:planks').id('check:set/seq_values')`,
  'set/sequence': `e.recipes.create.sequenced_assembly(['minecraft:diamond'], 'minecraft:gold_ingot', [e.recipes.create.pressing('minecraft:clay', 'minecraft:clay')], 'minecraft:clay')
    .sequence([e.recipes.create.cutting('minecraft:clay', 'minecraft:clay'), e.recipes.create.filling('minecraft:clay', ['minecraft:clay', Fluid.of('minecraft:water', 10)])]).id('check:set/sequence')`,
  'set/sequence_bad': `e.recipes.create.sequenced_assembly(['minecraft:diamond'], 'minecraft:gold_ingot', [e.recipes.create.pressing('minecraft:clay', 'minecraft:clay')], 'minecraft:clay')
    .sequence([e.recipes.create.milling('minecraft:clay', 'minecraft:clay')]).id('check:set/sequence_bad')`,
  'set/seq_ingredients': `e.recipes.create.sequenced_assembly(['minecraft:diamond'], 'minecraft:gold_ingot', [e.recipes.create.pressing('minecraft:clay', 'minecraft:clay')], 'minecraft:clay')
    .ingredients('minecraft:sand').id('check:set/seq_ingredients')`,
  'set/seq_time': `e.recipes.create.sequenced_assembly(['minecraft:diamond'], 'minecraft:gold_ingot', [e.recipes.create.pressing('minecraft:clay', 'minecraft:clay')], 'minecraft:clay')
    .processingTime(5).id('check:set/seq_time')`,
  'set/mill_ingredient': `e.recipes.create.milling('minecraft:diamond', 'minecraft:dirt').ingredient('minecraft:sand').id('check:set/mill_ingredient')`,
  'set/mill_loops': `e.recipes.create.milling('minecraft:diamond', 'minecraft:dirt').loops(2).id('check:set/mill_loops')`,
  'set/mill_held': `e.recipes.create.milling('minecraft:diamond', 'minecraft:dirt').keepHeldItem().id('check:set/mill_held')`,
  'set/mill_sequence': `e.recipes.create.milling('minecraft:diamond', 'minecraft:dirt').sequence([]).id('check:set/mill_sequence')`,
  'set/crafting_results': `e.recipes.create.mechanical_crafting('minecraft:diamond', ['A'], { A: 'minecraft:dirt' }).results('minecraft:emerald').id('check:set/crafting_results')`,
  'each/time': `e.forEachRecipe({ type: 'create:milling' }, r => r.processingTime(20))`,
  'each/results': `e.forEachRecipe({ id: 'create:crushing/gravel' }, r => r.results(['minecraft:diamond']))`,
  // 数の上限と処理時間（TP-KJS-LIMITS）
  'limit/results': `e.recipes.create.pressing(['minecraft:diamond', 'minecraft:emerald', 'minecraft:stick'], 'minecraft:dirt').id('check:limit/results')`,
  'limit/results_ok': `e.recipes.create.pressing(['minecraft:diamond', 'minecraft:emerald'], 'minecraft:dirt').id('check:limit/results_ok')`,
  'limit/duration': `e.recipes.create.pressing('minecraft:diamond', 'minecraft:dirt').processingTime(50).id('check:limit/duration')`,
  'limit/deploying': `e.recipes.create.deploying('minecraft:diamond', ['minecraft:dirt', 'minecraft:stick', 'minecraft:sand']).id('check:limit/deploying')`,
  'limit/basin_fluids': `e.recipes.create.mixing('minecraft:diamond', [Fluid.of('minecraft:water', 10), Fluid.of('minecraft:lava', 10), Fluid.of('minecraft:water', 20)]).id('check:limit/basin_fluids')`,
  'limit/fluid_result': `e.recipes.create.milling(['minecraft:diamond', Fluid.of('minecraft:lava', 10)], 'minecraft:dirt').id('check:limit/fluid_result')`,
  // Platform（TP-KJS-GLOBALS）
  'platform/loader': `
    if (Platform.isFabric()) e.recipes.create.milling('minecraft:diamond', 'minecraft:dirt').id('check:platform/fabric')
    if (Platform.isForge()) e.recipes.create.milling('minecraft:diamond', 'minecraft:dirt').id('check:platform/forge')
    if (Platform.isLoaded('create')) e.recipes.create.milling('minecraft:diamond', 'minecraft:dirt').id('check:platform/create')`,
  // 材料のタグの書き方（TP-KJS-ITEMS）
  'tag/regex_text': `e.recipes.create.milling('minecraft:diamond', '/minecraft:.*_planks/').id('check:tag/regex_text')`,
  'tag/regex': `e.recipes.create.milling('minecraft:diamond', /minecraft:.*_planks/).id('check:tag/regex')`,
  'tag/regex_mixing': `e.recipes.create.mixing('minecraft:diamond', ['/minecraft:.*_planks/', 'minecraft:dirt']).id('check:tag/regex_mixing')`,
  'tag/count_dirt': `e.recipes.create.mixing('minecraft:diamond', ['3x minecraft:dirt', '250x minecraft:water']).id('check:tag/count_dirt')`,
  'tag/ingredient_count': `e.recipes.create.mixing('minecraft:diamond', [Ingredient.of('#minecraft:planks').withCount(2)]).id('check:tag/ingredient_count')`,
  'tag/ingredient_any': `e.recipes.create.mixing('minecraft:diamond', [Ingredient.of(['#minecraft:planks', 'minecraft:dirt'])]).id('check:tag/ingredient_any')`,
  'tag/custom_fluid': `e.custom({ type: 'create:mixing', ingredients: [{ item: 'minecraft:dirt' }, Fluid.of('minecraft:water', 250)], results: [{ id: 'minecraft:diamond' }] }).id('check:tag/custom_fluid')`,
  'tag/custom_item': `e.custom({ type: 'create:mixing', ingredients: [Ingredient.of('#minecraft:planks')], results: [Item.of('minecraft:diamond', 2)] }).id('check:tag/custom_item')`,
  'tag/mill_two': `e.recipes.create.milling('minecraft:diamond', ['minecraft:dirt', 'minecraft:sand']).id('check:tag/mill_two')`,
  'tag/seq_step': `e.recipes.create.sequenced_assembly('minecraft:diamond', '#minecraft:planks', [e.recipes.create.deploying('minecraft:clay', ['minecraft:clay', '#minecraft:logs'])], 'minecraft:clay', 2).id('check:tag/seq_step')`,
  'tag/fluid_id_object': `e.recipes.create.mixing('minecraft:diamond', ['minecraft:dirt', { id: 'minecraft:water', amount: 250 }]).id('check:tag/fluid_id_object')`,
  'tag/fluid_tag_object': `e.recipes.create.mixing('minecraft:diamond', ['minecraft:dirt', { tag: 'minecraft:water', amount: 250 }]).id('check:tag/fluid_tag_object')`,
  'tag/fluid_result_object': `e.recipes.create.mixing([{ id: 'minecraft:lava', amount: 250 }], 'minecraft:dirt').id('check:tag/fluid_result_object')`,
  'tag/fluid_object': `e.recipes.create.mixing('minecraft:diamond', ['minecraft:dirt', { fluid: 'minecraft:water', amount: 250 }]).id('check:tag/fluid_object')`,
  'tag/result_count': `e.recipes.create.mixing(['250x minecraft:lava', 'minecraft:diamond'], 'minecraft:dirt').id('check:tag/result_count')`,
  'tag/plain': `e.recipes.create.milling('minecraft:diamond', '#minecraft:planks').id('check:tag/plain')`,
  'tag/list': `e.recipes.create.milling('minecraft:diamond', ['#minecraft:planks']).id('check:tag/list')`,
  'tag/ingredient': `e.recipes.create.milling('minecraft:diamond', Ingredient.of('#minecraft:planks')).id('check:tag/ingredient')`,
  'tag/object': `e.recipes.create.milling('minecraft:diamond', { tag: 'minecraft:planks' }).id('check:tag/object')`,
  'tag/item': `e.recipes.create.milling('minecraft:diamond', Item.of('#minecraft:planks')).id('check:tag/item')`,
  'tag/any': `e.recipes.create.milling('minecraft:diamond', [['#minecraft:planks', 'minecraft:dirt']]).id('check:tag/any')`,
  'tag/count': `e.recipes.create.mixing('minecraft:diamond', ['2x #minecraft:planks']).id('check:tag/count')`,
  'tag/mixing': `e.recipes.create.mixing('minecraft:diamond', ['#minecraft:planks', 'minecraft:dirt']).id('check:tag/mixing')`,
  'tag/mixing_fluid': `e.recipes.create.mixing('minecraft:diamond', ['#c:milk', 'minecraft:dirt']).id('check:tag/mixing_fluid')`,
  'tag/deploying': `e.recipes.create.deploying('minecraft:diamond', ['#minecraft:planks', '#minecraft:logs']).id('check:tag/deploying')`,
  'tag/filling': `e.recipes.create.filling('minecraft:diamond', ['#minecraft:planks', Fluid.of('minecraft:water', 100)]).id('check:tag/filling')`,
  'tag/setter': `e.recipes.create.milling('minecraft:diamond', 'minecraft:dirt').ingredients('#minecraft:planks').id('check:tag/setter')`,
  'tag/mod': `e.recipes.create.milling('minecraft:diamond', '@minecraft').id('check:tag/mod')`,
  'tag/water_item': `e.recipes.create.milling('minecraft:diamond', 'minecraft:water').id('check:tag/water_item')`,
  'tag/water_mixing': `e.recipes.create.mixing('minecraft:diamond', ['minecraft:water', 'minecraft:dirt']).id('check:tag/water_mixing')`,
  'tag/lava_result': `e.recipes.create.mixing('minecraft:lava', ['minecraft:dirt']).id('check:tag/lava_result')`,
  'tag/crafting': `e.recipes.create.mechanical_crafting('minecraft:diamond', ['A'], { A: '#minecraft:planks' }).id('check:tag/crafting')`,
  'tag/smelting': `e.smelting('minecraft:diamond', '#minecraft:planks').id('check:tag/smelting')`,
  'call/basic': `
    e.recipes.create.crushing([CreateItem.of('2x minecraft:diamond', 5), CreateItem.of('minecraft:emerald', 0.25), { output: 'minecraft:stick', chance: 0.5 }], '#minecraft:planks').id('check:call/crushing')
    e.recipes.create.mixing('minecraft:diamond', ['2x minecraft:dirt', 'minecraft:sand']).id('check:call/mixing')
    e.recipes.create.compacting(Fluid.of('minecraft:lava', 500), ['minecraft:dirt', Fluid.of('minecraft:water', 1000)]).id('check:call/compacting')
    e.recipes.create.splashing('minecraft:diamond', 'minecraft:dirt').id('check:call/splashing')
    e.recipes.create.haunting('minecraft:diamond', 'minecraft:dirt').id('check:call/haunting')
    e.recipes.create.sandpaper_polishing('minecraft:diamond', 'minecraft:dirt').id('check:call/sandpaper')
    e.smelting('minecraft:diamond', 'minecraft:dirt').id('check:call/smelting')
    e.custom({ type: 'create:milling', ingredients: [{ item: 'minecraft:dirt' }], results: [{ id: 'minecraft:diamond' }] }).id('check:call/custom')`,
}

/** 試すスクリプト。server_scripts/ の下のパス → 文 */
export function checkScripts(line: ScriptLine): Record<string, string> {
  const event = line === '1802' ? `onEvent('recipes', e => {` : `ServerEvents.recipes(e => {`
  return Object.fromEntries(
    Object.entries(line === '1802' ? CASES_1802 : CASES_2101).map(([name, body]) => [`${name.replace('/', '_')}.js`, `${event}\n${body}\n${after(line, name)}\n})\n`]),
  )
}
