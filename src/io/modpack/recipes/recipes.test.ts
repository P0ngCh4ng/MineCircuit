import { describe, expect, it } from 'vitest'
import { CREATE_RECIPE_TYPES } from './createRecipes'
import { mergeRecipes, otherRecipe, RECIPE_PATH, RECIPE_TYPE_IDS, readRecipe, type ProcessingRecipe } from './index'

describe('readRecipe', () => {
  it('[TP-RECIPE-STONECUTTING] 石切台のレシピ：材料は ingredient、できる物は result と count（1.18）、{ id, count }（1.21）', () => {
    expect(readRecipe('minecraft:stone_slab_from_stonecutting', { type: 'minecraft:stonecutting', ingredient: { item: 'minecraft:stone' }, result: 'minecraft:stone_slab', count: 2 })).toEqual({
      id: 'minecraft:stone_slab_from_stonecutting',
      type: 'minecraft:stonecutting',
      items: ['minecraft:stone'],
      tags: [],
      duration: 0,
      results: [{ item: 'minecraft:stone_slab', count: 2, chance: 1 }],
    })
    expect(readRecipe('minecraft:x', { type: 'minecraft:stonecutting', ingredient: { tag: 'c:stones' }, result: 'minecraft:stone_bricks' })?.results).toEqual([
      { item: 'minecraft:stone_bricks', count: 1, chance: 1 },
    ])
    expect(readRecipe('minecraft:y', { type: 'minecraft:stonecutting', ingredient: 'minecraft:stone', result: { id: 'minecraft:stone_stairs', count: 1 } })?.results).toEqual([
      { item: 'minecraft:stone_stairs', count: 1, chance: 1 },
    ])
  })

  it('[TP-KJS-FILTERS] レシピの group は、空でない文字を書いてあるものだけが持つ（KubeJS の条件の group。#342）', () => {
    const json = { type: 'minecraft:stonecutting', ingredient: { item: 'minecraft:stone' }, result: 'minecraft:stone_slab' }
    expect(readRecipe('minecraft:a', { ...json, group: 'slabs' })?.group).toBe('slabs')
    expect(readRecipe('minecraft:b', { ...json, group: '' })).not.toHaveProperty('group')
    expect(readRecipe('minecraft:c', { ...json, group: 3 })).not.toHaveProperty('group')
    expect(readRecipe('minecraft:d', json)).not.toHaveProperty('group')
  })

  it('[TP-RECIPE-INGREDIENT-LIST] Create の処理のレシピの材料の並び（同じ物は2つ、配列はどれか1つ）、液体の材料の並び、できる液体（1.18・1.21）', () => {
    const r = readRecipe('create:mixing/x', {
      type: 'create:mixing',
      ingredients: [
        { item: 'minecraft:iron_nugget' },
        { item: 'minecraft:iron_nugget' },
        [{ item: 'minecraft:sand' }, { tag: 'c:sand' }],
        { fluid: 'minecraft:water', amount: 250 },
        { fluidTag: 'c:milk', amount: 250 },
        { type: 'neoforge:tag', tag: 'c:tea', amount: 250 },
        { unknown: 1 },
        { amount: 10 },
      ],
      results: [{ fluid: 'create:chocolate', amount: 250 }, { id: 'create:honey', amount: 100 }, { amount: 5 }],
    })
    const nugget = { items: ['minecraft:iron_nugget'], tags: [] }
    expect(r).toMatchObject({
      items: ['minecraft:iron_nugget', 'minecraft:sand'],
      ingredients: [nugget, nugget, { items: ['minecraft:sand'], tags: ['c:sand'] }],
      fluidIngredients: [
        { fluids: ['minecraft:water'], fluidTags: [] },
        { fluids: [], fluidTags: ['c:milk'] },
        { fluids: [], fluidTags: ['c:tea'] },
      ],
      results: [],
      fluidResults: ['create:chocolate', 'create:honey'],
    })
    // 材料が配列でないとき・できる物が配列でないとき
    expect(readRecipe('create:compacting/y', { type: 'create:compacting', ingredients: { item: 'minecraft:stone' }, results: { item: 'minecraft:x' } })).toMatchObject({
      ingredients: [{ items: ['minecraft:stone'], tags: [] }],
      fluidIngredients: [],
      results: [],
    })
    expect(readRecipe('create:compacting/y', { type: 'create:compacting', ingredients: [] })).not.toHaveProperty('fluidResults')
  })

  it('[TP-RECIPE-TYPES] 石臼・粉砕・ソー・ミキサー・プレス・圧縮・洗う・憑依のレシピを読む。種類は種類の ID', () => {
    for (const type of CREATE_RECIPE_TYPES) {
      if (type === 'mechanical_crafting' || type === 'sequenced_assembly') continue
      const r = readRecipe(`create:${type}/x`, { type: `create:${type}`, ingredients: [{ item: 'minecraft:wheat' }] })
      const fluids = ['filling', 'mixing', 'compacting'].includes(type) ? { fluids: [], fluidTags: [], fluidIngredients: [] } : {}
      const ingredients = [{ items: ['minecraft:wheat'], tags: [] }]
      expect(r).toEqual({ id: `create:${type}/x`, type: `create:${type}`, items: ['minecraft:wheat'], tags: [], duration: 0, results: [], ingredients, ...fluids })
    }
    expect(RECIPE_TYPE_IDS).toEqual([
      'minecraft:smelting',
      'minecraft:blasting',
      'minecraft:smoking',
      'minecraft:crafting_shaped',
      'minecraft:crafting_shapeless',
      'minecraft:stonecutting',
      'create:milling',
      'create:crushing',
      'create:cutting',
      'create:mixing',
      'create:pressing',
      'create:compacting',
      'create:splashing',
      'create:haunting',
      'create:filling',
      'create:emptying',
      'create:mechanical_crafting',
      'create:deploying',
      'create:item_application',
      'create:sandpaper_polishing',
      'create:sequenced_assembly',
      'custommachinery:custom_machine',
      'createaddition:rolling',
      'createaddition:charging',
      'createaddition:liquid_burning',
      'estrogen:centrifuging',
      'createbigcannons:melting',
      'create_mechanical_extruder:extruding',
      'techreborn:alloy_smelter',
      'techreborn:assembling_machine',
      'techreborn:blast_furnace',
      'techreborn:centrifuge',
      'techreborn:chemical_reactor',
      'techreborn:compressor',
      'techreborn:distillation_tower',
      'techreborn:extractor',
      'techreborn:fluid_replicator',
      'techreborn:fusion_reactor',
      'techreborn:grinder',
      'techreborn:implosion_compressor',
      'techreborn:industrial_electrolyzer',
      'techreborn:industrial_grinder',
      'techreborn:industrial_sawmill',
      'techreborn:recycler',
      'techreborn:rolling_machine',
      'techreborn:scrapbox',
      'techreborn:solid_canning_machine',
      'techreborn:vacuum_freezer',
      'techreborn:wire_mill',
      'astralgenerators:assembler',
      'tconstruct:melting',
      'tconstruct:ore_melting',
      'tconstruct:damagable_melting',
      'tconstruct:alloy',
      'tconstruct:melting_fuel',
      'tconstruct:casting_table',
      'tconstruct:casting_basin',
      'extractinator:extractinating',
      'farmersdelight:cooking',
      'farmersdelight:cutting',
      'astraladditions:shimmer_transmute',
      'astraladditions:desizer',
      'yttr:centrifuging',
      'ad_astra:compressing',
      'ad_astra:fuel_conversion',
      'ad_astra:oxygen_conversion',
      'ad_astra:cryo_fuel_conversion',
      'vinery:wood_fired_oven_cooking',
      'vinery:pot_cooking',
      'vinery:wine_fermentation',
      'mekanism:enriching',
      'mekanism:crushing',
      'mekanism:sawing',
      'mekanism:combining',
      'mekanism:metallurgic_infusing',
      'mekanism:compressing',
      'mekanism:purifying',
      'mekanism:injecting',
      'mekanism:infusion_conversion',
      'mekanism:gas_conversion',
      'mekanism:separating',
      'mekanism:chemical_infusing',
      'mekanism:pigment_mixing',
      'mekanism:washing',
      'mekanism:centrifuging',
      'mekanism:evaporating', 'mekanism:activating',
      'mekanism:oxidizing',
      'mekanism:pigment_extracting',
      'mekanism:dissolution',
      'mekanism:crystallizing',
      'mekanism:painting',
      'mekanism:reaction',
      'mekanism:nucleosynthesizing',
      'mekanism:rotary',
      'powah:energizing',
      'industrialforegoing:dissolution_chamber',
      'industrialforegoing:fluid_extractor',
      'industrialforegoing:laser_drill_ore',
      'industrialforegoing:laser_drill_fluid',
      'industrialforegoing:stonework_generate',
      'industrialforegoing:crusher',
      ...`air_scrubber alloy_smelter arc_furnace assembler autoclave bender brewery canner centrifuge chemical_bath chemical_reactor circuit_assembler combustion_generator compressor cutter distillery electrolyzer electromagnetic_separator extractor extruder fermenter fluid_heater fluid_solidifier forge_hammer forming_press gas_collector gas_turbine laser_engraver lathe macerator mixer ore_washer packer polarizer rock_breaker scanner sifter steam_boiler steam_turbine thermal_centrifuge wiremill`.split(' ').map((n) => `gtceu:${n}`),
    ])
  })

  it('[TP-SEQ-READ] 組み立て工程（1.18・1.21）：材料・途中の物・段のレシピ・重みを確率にしたできる物・繰り返し', () => {
    const steps = [
      { type: 'create:deploying', ingredients: [{ item: 'create:incomplete_pm' }, { item: 'create:cogwheel' }], results: [{ item: 'create:incomplete_pm' }], keepHeldItem: true },
      { type: 'create:pressing', ingredients: [{ item: 'create:incomplete_pm' }], results: [{ item: 'create:incomplete_pm' }] },
      { type: 'create:filling', ingredients: [{ item: 'create:incomplete_pm' }, { fluid: 'minecraft:lava', amount: 100 }], results: [{ item: 'create:incomplete_pm' }] },
      { type: 'create:cutting', ingredients: [{ item: 'create:incomplete_pm' }], results: [{ item: 'create:incomplete_pm' }], processingTime: 50 },
    ]
    const old = readRecipe('create:sequenced_assembly/pm', {
      type: 'create:sequenced_assembly',
      ingredient: { tag: 'c:plates/gold' },
      transitionalItem: { item: 'create:incomplete_pm' },
      sequence: steps,
      results: [{ item: 'create:precision_mechanism', chance: 120 }, { item: 'create:golden_sheet', count: 2, chance: 30 }],
      loops: 5,
    })
    expect(old).toMatchObject({
      type: 'create:sequenced_assembly',
      tags: ['c:plates/gold'],
      ingredients: [{ items: [], tags: ['c:plates/gold'] }],
      transitionalItem: 'create:incomplete_pm',
      results: [
        { item: 'create:precision_mechanism', count: 1, chance: 0.8 },
        { item: 'create:golden_sheet', count: 2, chance: 0.2 },
      ],
      loops: 5,
    })
    expect(old?.sequence?.map((s) => [s.id, s.type])).toEqual([
      ['create:sequenced_assembly/pm_step_0', 'create:deploying'],
      ['create:sequenced_assembly/pm_step_1', 'create:pressing'],
      ['create:sequenced_assembly/pm_step_2', 'create:filling'],
      ['create:sequenced_assembly/pm_step_3', 'create:cutting'],
    ])
    expect(old?.sequence?.[0]?.keepHeldItem).toBe(true)
    expect(old?.sequence?.[2]).toMatchObject({ fluids: ['minecraft:lava'], fluidAmount: 100 })
    expect(old?.sequence?.[3]?.duration).toBe(50)
    // 1.21：transitional_item と { id }。loops がなければ持たない（版で決まる）。重みがすべて 0 なら確率も 0
    const now = readRecipe('create:sequenced_assembly/x', {
      type: 'create:sequenced_assembly',
      ingredient: { item: 'create:golden_sheet' },
      transitional_item: { id: 'create:incomplete_pm' },
      sequence: [steps[1]],
      results: [{ id: 'create:precision_mechanism', chance: 0 }],
    })
    expect(now).toMatchObject({ items: ['create:golden_sheet'], transitionalItem: 'create:incomplete_pm', results: [{ item: 'create:precision_mechanism', chance: 0 }] })
    expect(now).not.toHaveProperty('loops')
    // 段に使えない種類・途中の物がない・段がないものは読まない（ゲームは読み込みで失敗する）
    const base = { type: 'create:sequenced_assembly', ingredient: { item: 'a:b' }, transitionalItem: { item: 'a:c' }, results: [] }
    expect(readRecipe('create:s/1', { ...base, sequence: [{ type: 'create:milling', ingredients: [] }] })).toBeNull()
    expect(readRecipe('create:s/2', { ...base, sequence: [{ type: 'other:pressing' }] })).toBeNull()
    expect(readRecipe('create:s/3', { ...base, sequence: ['create:pressing'] })).toBeNull()
    expect(readRecipe('create:s/4', { ...base, sequence: [] })).toBeNull()
    expect(readRecipe('create:s/5', { ...base, sequence: {} })).toBeNull()
    expect(readRecipe('create:s/6', { ...base, transitionalItem: {}, sequence: [steps[1]] })).toBeNull()
    expect(readRecipe('create:s/7', { ...base, sequence: [steps[1]], loops: 1.5 })).not.toHaveProperty('loops')
  })

  it('[TP-DEPLOYER-HELD] デプロイヤーのレシピの、手の物を減らさない設定（1.18 は keepHeldItem、1.21 は keep_held_item）', () => {
    const json = (type: string, extra: Record<string, unknown>) => ({
      type,
      ingredients: [{ item: 'create:andesite_alloy' }, { tag: 'c:stripped_logs' }],
      results: [{ item: 'create:andesite_casing' }],
      ...extra,
    })
    expect(readRecipe('create:item_application/a', json('create:item_application', { keepHeldItem: true }))).toMatchObject({
      keepHeldItem: true,
      ingredients: [{ items: ['create:andesite_alloy'] }, { tags: ['c:stripped_logs'] }],
    })
    expect(readRecipe('create:deploying/a', json('create:deploying', { keep_held_item: true }))?.keepHeldItem).toBe(true)
    expect(readRecipe('create:deploying/a', json('create:deploying', { keepHeldItem: false }))).not.toHaveProperty('keepHeldItem')
    expect(readRecipe('create:sandpaper_polishing/a', json('create:sandpaper_polishing', { keepHeldItem: true }))).not.toHaveProperty('keepHeldItem')
  })

  it('[TP-RECIPE-TYPES] できる物を result に書いた Create の処理のレシピは、ゲームが読めないので読まない', () => {
    expect(readRecipe('x:y', { type: 'create:mixing', ingredients: [{ item: 'a:b' }], result: { item: 'a:c' } })).toBeNull()
  })

  it('[TP-KJS-FOR-EACH] 表にない種類は、中身を読まずに JSON のまま持つ', () => {
    const cooking = { type: 'other:cooking', result: { item: 'a:b' } }
    expect(otherRecipe('x:y', cooking)).toEqual({ id: 'x:y', type: 'other:cooking', json: JSON.stringify(cooking) })
    expect(otherRecipe('x:y', { type: 'create:milling' })).toBeNull()
    expect(otherRecipe('x:y', { type: 'forge:conditional' })).toBeNull()
    expect(otherRecipe('x:y', {})).toBeNull()
  })

  it('[TP-RECIPE-CRAFTING] 作業台・メカニカルクラフターのレシピ（#235）：パターンとキー、形のない材料、左右の入れ替え', () => {
    // 1.18 の形のあるレシピ（材料の配列はそのどれか）
    expect(
      readRecipe('minecraft:torch', {
        type: 'minecraft:crafting_shaped',
        pattern: ['X', '#'],
        key: { '#': { item: 'minecraft:stick' }, X: [{ item: 'minecraft:coal' }, { item: 'minecraft:charcoal' }] },
        result: { item: 'minecraft:torch', count: 4 },
      }),
    ).toEqual({
      id: 'minecraft:torch',
      type: 'minecraft:crafting_shaped',
      items: ['minecraft:coal', 'minecraft:charcoal', 'minecraft:stick'],
      tags: [],
      duration: 0,
      results: [{ item: 'minecraft:torch', count: 4, chance: 1 }],
      grid: {
        rows: [[{ items: ['minecraft:coal', 'minecraft:charcoal'], tags: [] }], [{ items: ['minecraft:stick'], tags: [] }]],
        ingredients: [],
        mirrored: true,
      },
    })
    // 1.21 の形のないレシピ（文字列の材料、{ id, count } のできる物）
    expect(
      readRecipe('minecraft:bone_meal', {
        type: 'minecraft:crafting_shapeless',
        ingredients: ['minecraft:bone', '#c:dyes/white'],
        result: { id: 'minecraft:bone_meal', count: 3 },
      }),
    ).toMatchObject({
      tags: ['c:dyes/white'],
      results: [{ item: 'minecraft:bone_meal', count: 3 }],
      grid: { rows: null, ingredients: [{ items: ['minecraft:bone'], tags: [] }, { items: [], tags: ['c:dyes/white'] }], mirrored: true },
    })
    // メカニカルクラフター：空きのマス、左右の入れ替え（6.0 は accept_mirrored、1.18 は acceptMirrored）
    const mech = (mirror: Record<string, unknown>) =>
      readRecipe('create:mechanical_crafting/x', {
        type: 'create:mechanical_crafting',
        pattern: ['A ', 'AA'],
        key: { A: { tag: 'c:plates/iron' } },
        result: { item: 'create:x' },
        ...mirror,
      })?.grid
    expect(mech({ accept_mirrored: false })).toEqual({
      rows: [
        [{ items: [], tags: ['c:plates/iron'] }, null],
        [{ items: [], tags: ['c:plates/iron'] }, { items: [], tags: ['c:plates/iron'] }],
      ],
      ingredients: [],
      mirrored: false,
    })
    expect(mech({ acceptMirrored: false })?.mirrored).toBe(false)
    expect(mech({})?.mirrored).toBe(true)
    // 並びの読めないレシピは読まない
    for (const bad of [
      { type: 'minecraft:crafting_shaped', pattern: ['A'], key: { A: { item: 'x:a' } } },
      { type: 'minecraft:crafting_shaped', pattern: ['B'], key: { A: { item: 'x:a' } }, result: { item: 'x:b' } },
      { type: 'minecraft:crafting_shaped', pattern: 'A', key: {}, result: { item: 'x:b' } },
      { type: 'minecraft:crafting_shaped', pattern: [], key: {}, result: { item: 'x:b' } },
      { type: 'minecraft:crafting_shapeless', ingredients: [{ fluid: 'x' }], result: { item: 'x:b' } },
      { type: 'minecraft:crafting_shapeless', ingredients: 'x:a', result: { item: 'x:b' } },
      { type: 'minecraft:crafting_shapeless', ingredients: [], result: { item: 'x:b' } },
    ]) {
      expect(readRecipe('x:bad', bad)).toBeNull()
    }
  })

  it('[TP-RECIPE-INGREDIENTS] スパウトのレシピ（#235）は液体の材料を別に持つ。1.18 の fluid・fluidTag と 1.21 の neoforge:single・neoforge:tag', () => {
    expect(
      readRecipe('create:filling/honey_bottle', {
        type: 'create:filling',
        ingredients: [{ item: 'minecraft:glass_bottle' }, { fluidTag: 'forge:honey', amount: 250 }],
        results: [{ item: 'minecraft:honey_bottle' }],
      }),
    ).toMatchObject({ items: ['minecraft:glass_bottle'], tags: [], fluids: [], fluidTags: ['forge:honey'], fluidAmount: 250, results: [{ item: 'minecraft:honey_bottle' }] })
    expect(
      readRecipe('create:filling/grass_block', {
        type: 'create:filling',
        ingredients: [
          { item: 'minecraft:dirt' },
          { type: 'neoforge:single', amount: 500, fluid: 'minecraft:water' },
          { type: 'neoforge:tag', amount: 250, tag: 'c:tea' },
        ],
        results: [{ id: 'minecraft:grass_block' }],
      }),
    ).toMatchObject({ items: ['minecraft:dirt'], tags: [], fluids: ['minecraft:water'], fluidTags: ['c:tea'], fluidAmount: 500 })
    // 液体の量のない材料（#282）：量を持たない
    const noAmount = readRecipe('create:filling/x', { type: 'create:filling', ingredients: [{ tag: 'c:dirt' }, { fluid: 'minecraft:water' }] })
    expect(noAmount && 'fluidAmount' in noAmount).toBe(false)
    // 液体を抜くレシピは、できる物のうち液体を見ない
    expect(
      readRecipe('create:emptying/honey_bottle', {
        type: 'create:emptying',
        ingredients: [{ item: 'minecraft:honey_bottle' }],
        results: [{ item: 'minecraft:glass_bottle' }, { fluid: 'create:honey', amount: 250 }],
      }),
    ).toEqual({
      id: 'create:emptying/honey_bottle',
      type: 'create:emptying',
      items: ['minecraft:honey_bottle'],
      tags: [],
      duration: 0,
      results: [{ item: 'minecraft:glass_bottle', count: 1, chance: 1 }],
      ingredients: [{ items: ['minecraft:honey_bottle'], tags: [] }],
      fluidResults: ['create:honey'],
      fluidResultAmount: 250,
    })
  })

  it('[TP-ITEM-DRAIN-AMOUNT] 液体を抜くレシピ（#315）は、できる液体の量を持つ。1.18 の { fluid, amount } と 1.21 の { id, amount }。量がなければ持たない', () => {
    const emptying = (results: unknown[]) => readRecipe('x:emptying/jar', { type: 'create:emptying', ingredients: [{ item: 'x:jar' }], results })
    expect(emptying([{ item: 'x:empty_jar' }, { fluid: 'x:jam', amount: 20250 }])?.fluidResultAmount).toBe(20250)
    expect(emptying([{ id: 'x:empty_jar' }, { id: 'x:jam', amount: 500 }])?.fluidResultAmount).toBe(500)
    for (const results of [[{ item: 'x:empty_jar' }, { fluid: 'x:jam' }], [{ fluid: 'x:jam', amount: 0 }], [{ item: 'x:empty_jar' }]]) {
      const r = emptying(results)
      expect(r && 'fluidResultAmount' in r).toBe(false)
    }
    expect(readRecipe('x:emptying/odd', { type: 'create:emptying', ingredients: [{ item: 'x:jar' }], results: 'x:jam' })).not.toHaveProperty('fluidResultAmount')
    // 液体を抜くレシピのほかは、できる液体の量を読まない
    expect(readRecipe('x:mixing/jam', { type: 'create:mixing', ingredients: [{ item: 'x:berry' }], results: [{ fluid: 'x:jam', amount: 250 }] })).not.toHaveProperty('fluidResultAmount')
  })

  it('[TP-RECIPE-FLUID-AMOUNT] 液体の量は端数を切り捨てる。1 より小さい値と数でない値は、量がないものとして扱う（#376）', () => {
    const amounts = (amount: unknown) => [
      readRecipe('x:filling', { type: 'create:filling', ingredients: [{ item: 'x:jar' }, { fluid: 'x:jam', amount }], results: [{ item: 'x:full' }] })?.fluidAmount,
      readRecipe('x:emptying', { type: 'create:emptying', ingredients: [{ item: 'x:full' }], results: [{ item: 'x:jar' }, { fluid: 'x:jam', amount }] })?.fluidResultAmount,
    ]
    expect(amounts(250)).toEqual([250, 250])
    expect(amounts(20250.9)).toEqual([20250, 20250])
    expect(amounts(1)).toEqual([1, 1])
    for (const amount of [0.9, 0, -5, '250', null]) expect(amounts(amount)).toEqual([undefined, undefined])
    // 量を読めなくても、レシピと液体は残る
    expect(readRecipe('x:mixing', { type: 'create:mixing', ingredients: [{ fluid: 'x:jam', amount: 0.5 }], results: [{ item: 'x:a' }] })).toMatchObject({ fluids: ['x:jam'], results: [{ item: 'x:a' }] })
  })

  it('[TP-RECIPE-TYPES] 料理のレシピ（#235）：材料は ingredient、できる物は result（1.18 は文字列、1.21 は { id, count }）。時間は cookingtime、なければかまどごとの既定', () => {
    expect(
      readRecipe('minecraft:copper_ingot_from_smelting_raw_copper', {
        type: 'minecraft:smelting',
        ingredient: { item: 'minecraft:raw_copper' },
        result: 'minecraft:copper_ingot',
        experience: 0.7,
        cookingtime: 200,
      }),
    ).toEqual({
      id: 'minecraft:copper_ingot_from_smelting_raw_copper',
      type: 'minecraft:smelting',
      items: ['minecraft:raw_copper'],
      tags: [],
      duration: 200,
      results: [{ item: 'minecraft:copper_ingot', count: 1, chance: 1 }],
    })
    const blasting = readRecipe('minecraft:b', {
      type: 'minecraft:blasting',
      ingredient: [{ tag: 'c:raw_materials/iron' }, { item: 'minecraft:iron_ore' }],
      result: { id: 'minecraft:iron_ingot', count: 2 },
    })
    expect(blasting).toMatchObject({ duration: 100, type: 'minecraft:blasting', items: ['minecraft:iron_ore'], tags: ['c:raw_materials/iron'] })
    expect(blasting?.results).toEqual([{ item: 'minecraft:iron_ingot', count: 2, chance: 1 }])
    // 1.21.2 からの文字列の材料と、{ item } の形のできる物
    const smoking = readRecipe('minecraft:s', { type: 'minecraft:smoking', ingredient: 'minecraft:beef', result: { item: 'minecraft:cooked_beef' } })
    expect(smoking).toMatchObject({ type: 'minecraft:smoking', items: ['minecraft:beef'], results: [{ item: 'minecraft:cooked_beef', count: 1, chance: 1 }] })
    // 焚き火の料理は扇風機で使わないので読まない
    expect(readRecipe('minecraft:c', { type: 'minecraft:campfire_cooking', ingredient: 'a:b', result: 'a:c' })).toBeNull()
  })

  it('[TP-RECIPE-TYPES] ほかの種類・type がない・オブジェクトでないものは null', () => {
    expect(readRecipe('create:d', { type: 'create:conversion', ingredients: [] })).toBeNull()
    expect(readRecipe('create:p', { type: 'create:pressing_extra', ingredients: [] })).toBeNull()
    expect(readRecipe('minecraft:s', { type: 'minecraft:crafting_shaped', key: {} })).toBeNull()
    expect(readRecipe('minecraft:s', { type: 'create:smelting', ingredients: [] })).toBeNull()
    expect(readRecipe('minecraft:s', { type: 'minecraft:milling', ingredients: [] })).toBeNull()
    expect(readRecipe('x:milling', { type: 'other:milling' })).toBeNull()
    expect(readRecipe('x:y', { ingredients: [] })).toBeNull()
    expect(readRecipe('x:y', { type: 1 })).toBeNull()
    expect(readRecipe('x:y', null)).toBeNull()
    expect(readRecipe('x:y', [{ type: 'create:milling' }])).toBeNull()
    expect(readRecipe('x:y', 'create:milling')).toBeNull()
  })

  it('[TP-RECIPE-INGREDIENTS] 材料は1つのオブジェクトでも、配列でも、入れ子の配列でも読む。同じものは1つにまとめる', () => {
    expect(readRecipe('a:1', { type: 'create:milling', ingredients: { item: 'minecraft:wheat' } })?.items).toEqual([
      'minecraft:wheat',
    ])
    const r = readRecipe('a:2', {
      type: 'create:mixing',
      ingredients: [
        [{ item: 'minecraft:iron_ingot' }, { tag: 'forge:ingots/iron' }],
        { item: 'minecraft:iron_ingot' },
        [[{ item: 'minecraft:copper_ingot' }]],
      ],
    })
    expect(r?.items).toEqual(['minecraft:iron_ingot', 'minecraft:copper_ingot'])
    expect(r?.tags).toEqual(['forge:ingots/iron'])
  })

  it('[TP-RECIPE-INGREDIENTS] ブロックのタグの材料（NeoForge と、1.20.1 の Create）は、アイテムのタグと区別する。液体の fluids と、薬の種類を読む（#376）', () => {
    const mud = { type: 'create:mixing', ingredients: [{ type: 'neoforge:block_tag', tag: 'minecraft:convertable_to_mud' }, { type: 'neoforge:single', amount: 250, fluid: 'minecraft:water' }], results: [{ id: 'minecraft:mud' }] }
    expect(readRecipe('create:mixing/mud_by_mixing', mud)).toMatchObject({ items: [], tags: ['block_tag/minecraft:convertable_to_mud'], fluids: ['minecraft:water'] })
    // 1.20.1 の Create 6.0 の書き方（Forge 1.20.1 のサーバーで比べて見つけた。#494）
    const old = { ...mud, ingredients: [{ type: 'create:block_tag_ingredient', tag: 'minecraft:convertable_to_mud' }, { amount: 250, fluid: 'minecraft:water', nbt: {} }] }
    expect(readRecipe('create:mixing/mud_by_mixing', old)).toMatchObject({ items: [], tags: ['block_tag/minecraft:convertable_to_mud'], fluids: ['minecraft:water'] })
    const potion = (ingredient: Record<string, unknown>) => readRecipe('create:filling/glowstone', { type: 'create:filling', ingredients: [{ item: 'create:cinder_flour' }, { amount: 25, ...ingredient }], results: [{ id: 'minecraft:glowstone_dust' }] })?.fluidIngredients
    expect(potion({ type: 'neoforge:components', fluids: 'create:potion', components: { 'minecraft:potion_contents': { potion: 'minecraft:night_vision' } } })).toEqual([
      { fluids: ['create:potion'], fluidTags: [], nbt: { key: 'components', snbt: expect.stringContaining('minecraft:night_vision') as string } },
    ])
    expect(potion({ fluid: 'create:potion', nbt: { Potion: 'minecraft:night_vision', Bottle: 'REGULAR' } })?.[0]?.nbt?.key).toBe('tag')
    expect(potion({ type: 'neoforge:components', fluids: ['create:tea', '#c:honey'] })).toEqual([{ fluids: ['create:tea'], fluidTags: ['c:honey'] }])
  })

  it('[TP-RECIPE-INGREDIENTS] item と tag を両方持つ材料は両方を集める。液体と、文字列でない値は見ない', () => {
    const r = readRecipe('a:3', {
      type: 'create:mixing',
      ingredients: [
        { item: 'a:item', tag: 'a:tag' },
        { fluid: 'minecraft:water', amount: 250 },
        { fluidTag: 'forge:milk', amount: 250 },
        { item: 5, tag: null },
        null,
      ],
    })
    expect(r).toMatchObject({ items: ['a:item'], tags: ['a:tag'] })
  })

  it('[TP-RECIPE-INGREDIENTS][TP-RECIPE-HEAT] ベイスンのレシピ（#283）は液体の材料と熱の条件を持つ。1.18 は heatRequirement、1.21 は heat_requirement', () => {
    expect(
      readRecipe('create:mixing/chocolate', {
        type: 'create:mixing',
        ingredients: [{ item: 'minecraft:sugar' }, { fluidTag: 'forge:milk', amount: 250 }],
        heatRequirement: 'heated',
        results: [{ fluid: 'create:chocolate', amount: 250 }],
      }),
    ).toMatchObject({ items: ['minecraft:sugar'], fluids: [], fluidTags: ['forge:milk'], heat: 'heated' })
    expect(
      readRecipe('create:compacting/blaze_cake', {
        type: 'create:compacting',
        ingredients: [{ item: 'minecraft:egg' }, { type: 'neoforge:single', fluid: 'minecraft:lava', amount: 100 }],
        heat_requirement: 'superheated',
        results: [{ id: 'create:blaze_cake_base' }],
      }),
    ).toMatchObject({ fluids: ['minecraft:lava'], heat: 'superheated' })
    // none・読めない値・ほかの種類の熱の条件は持たない
    for (const [type, heat] of [
      ['create:mixing', 'none'],
      ['create:mixing', 5],
      ['create:milling', 'heated'],
    ] as const) {
      expect(readRecipe('a:x', { type, ingredients: [{ item: 'a:b' }], heatRequirement: heat })).not.toHaveProperty('heat')
    }
  })

  it('[TP-RECIPE-INGREDIENTS] NeoForge のいずれかの材料（neoforge:compound）の中を読む。Create 6.0 の Mod 連携のレシピの形（#139）', () => {
    const r = readRecipe('create:milling/compat/ae2/fluix_crystal', {
      'neoforge:conditions': [{ type: 'neoforge:mod_loaded', modid: 'ae2' }],
      type: 'create:milling',
      ingredients: [{ type: 'neoforge:compound', ingredients: [{ item: 'ae2:fluix_crystal' }, { tag: 'c:gems/fluix' }] }],
      processing_time: 200,
      results: [{ id: 'ae2:fluix_dust' }],
    })
    expect(r).toMatchObject({ items: ['ae2:fluix_crystal'], tags: ['c:gems/fluix'], duration: 200 })
  })

  it("[TP-RECIPE-INGREDIENTS] Tinkers' Construct の中身のない入れ物の材料は、match の物を読む。物を直に書いたものも読む（#494）", () => {
    const of = (ingredient: Record<string, unknown>) => readRecipe('a:6', { type: 'crafting_shapeless', ingredients: [{ type: 'tconstruct:no_container', ...ingredient }], result: { item: 'a:b' } })
    expect(of({ match: [{ item: 'a:can' }, { tag: 'a:cans' }] })).toMatchObject({ items: ['a:can'], tags: ['a:cans'] })
    expect(of({ item: 'a:can' })).toMatchObject({ items: ['a:can'], tags: [] })
  })

  it('[TP-RECIPE-INGREDIENTS] PneumaticCraft の液体の入った入れ物の材料は、その液体のバケツとタンク（#494）', () => {
    const r = readRecipe('a:7', { type: 'crafting_shapeless', ingredients: [{ type: 'pneumaticcraft:fluid', amount: 1000, fluid: 'minecraft:water' }, { item: 'a:flour' }], result: { item: 'a:b' } })
    const tanks = ['small', 'medium', 'large', 'huge'].map((s) => `pneumaticcraft:${s}_tank`)
    expect(r?.grid?.ingredients).toEqual([{ items: ['minecraft:water_bucket', ...tanks], tags: [] }, { items: ['a:flour'], tags: [] }])
  })

  it('[TP-RECIPE-INGREDIENTS] 文字列の材料（1.21.2 からの形）は、# で始まればタグ、そうでなければアイテム', () => {
    const r = readRecipe('a:5', { type: 'create:milling', ingredients: ['minecraft:wheat', '#c:crops/wheat', 'oops'] })
    expect(r).toMatchObject({ items: ['minecraft:wheat'], tags: ['c:crops/wheat'] })
  })

  it('材料がなければ空', () => {
    expect(readRecipe('a:4', { type: 'create:cutting' })).toMatchObject({ items: [], tags: [] })
  })

  it('[TP-RECIPE-TIME-FIELD] 処理時間：書いていなければ 0、0 や負の数は 0、小数は切り捨て、数でなければ 0', () => {
    const duration = (processingTime: unknown): number | undefined =>
      readRecipe('a:t', { type: 'create:milling', processingTime })?.duration
    expect(readRecipe('a:t', { type: 'create:milling' })?.duration).toBe(0)
    expect(duration(0)).toBe(0)
    expect(duration(-5)).toBe(0)
    expect(duration(150)).toBe(150)
    expect(duration(99.7)).toBe(99)
    expect(duration('100')).toBe(0)
    expect(duration(Number.POSITIVE_INFINITY)).toBe(0)
    expect(duration(Number.NaN)).toBe(0)
  })
})

describe('RECIPE_PATH', () => {
  it('[TP-RECIPE-SOURCES] data/<namespace>/recipes/ と 1.21 の recipe/ の下の .json に合い、namespace と下のパスを取り出す', () => {
    const id = (path: string): string | null => {
      const m = RECIPE_PATH.exec(path)
      return m ? `${m[1]}:${m[2]}` : null
    }
    expect(id('data/create/recipes/milling/wheat.json')).toBe('create:milling/wheat')
    expect(id('data/create/recipe/crushing/ores/iron.json')).toBe('create:crushing/ores/iron')
    expect(id('data/create/recipes/x.txt')).toBeNull()
    expect(id('data/create/tags/items/x.json')).toBeNull()
    expect(id('data/create/recipes_extra/x.json')).toBeNull()
    expect(id('assets/create/recipes/x.json')).toBeNull()
    expect(id('kubejs/data/create/recipes/x.json')).toBeNull()
  })
})

describe('mergeRecipes', () => {
  const recipe = (id: string, duration: number): ProcessingRecipe => ({
    id,
    type: 'create:milling',
    items: [],
    tags: [],
    duration,
    results: [],
  })

  it('[TP-RECIPE-SOURCES] 同じ ID なら後のものを使う。違う ID はすべて残す', () => {
    const merged = mergeRecipes([recipe('a:1', 10), recipe('a:2', 20)], [recipe('a:1', 99)], [recipe('a:3', 30)])
    expect(merged).toHaveLength(3)
    expect(merged.find((r) => r.id === 'a:1')?.duration).toBe(99)
    expect(merged.map((r) => r.id).sort()).toEqual(['a:1', 'a:2', 'a:3'])
  })

  it('何もなければ空', () => {
    expect(mergeRecipes()).toEqual([])
    expect(mergeRecipes([], [])).toEqual([])
  })
})

describe('readRecipe（1.21 の形）', () => {
  it('[TP-RECIPE-TIME-FIELD] processing_time を処理時間として読み、量のある液体の材料は見ない', () => {
    const r = readRecipe('create:mixing/chocolate', {
      type: 'create:mixing',
      ingredients: [{ item: 'minecraft:sugar' }, { type: 'neoforge:tag', amount: 250, tag: 'c:milk' }],
      processing_time: 120,
    })
    expect(r).toMatchObject({ items: ['minecraft:sugar'], tags: [], duration: 120 })
  })
})

describe('readRecipe（できる物）', () => {
  it('1.18 の形（item・count・chance）を読む。count は書いていなければ 1、chance は 1', () => {
    // Create（Fabric 版、1.18）の milling/wheat.json と同じ形
    const r = readRecipe('create:milling/wheat', {
      type: 'create:milling',
      ingredients: [{ item: 'minecraft:wheat' }],
      results: [
        { item: 'create:wheat_flour' },
        { item: 'create:wheat_flour', count: 2, chance: 0.25 },
        { item: 'minecraft:wheat_seeds', chance: 0.25 },
      ],
      processingTime: 150,
    })
    expect(r?.results).toEqual([
      { item: 'create:wheat_flour', count: 1, chance: 1 },
      { item: 'create:wheat_flour', count: 2, chance: 0.25 },
      { item: 'minecraft:wheat_seeds', count: 1, chance: 0.25 },
    ])
  })

  it('1.21（Create 6.0）の形（id・count・chance）を読む。確率つきの結果がいくつあってもすべて残す', () => {
    // Create 6.0 の crushing/iron_ore.json と同じ形
    const r = readRecipe('create:crushing/iron_ore', {
      type: 'create:crushing',
      ingredients: [{ item: 'minecraft:iron_ore' }],
      processing_time: 250,
      results: [
        { id: 'create:crushed_raw_iron' },
        { chance: 0.75, id: 'create:crushed_raw_iron' },
        { chance: 0.75, id: 'create:experience_nugget' },
        { chance: 0.125, id: 'minecraft:cobblestone' },
      ],
    })
    expect(r).toMatchObject({ duration: 250 })
    expect(r?.results).toEqual([
      { item: 'create:crushed_raw_iron', count: 1, chance: 1 },
      { item: 'create:crushed_raw_iron', count: 1, chance: 0.75 },
      { item: 'create:experience_nugget', count: 1, chance: 0.75 },
      { item: 'minecraft:cobblestone', count: 1, chance: 0.125 },
    ])
  })

  it('プレス・圧縮のレシピは処理時間がなければ 0 で、できる物を読む', () => {
    const pressing = readRecipe('create:pressing/iron_ingot', {
      type: 'create:pressing',
      ingredients: [{ tag: 'c:ingots/iron' }],
      results: [{ id: 'create:iron_sheet' }],
    })
    expect(pressing).toEqual({
      id: 'create:pressing/iron_ingot',
      type: 'create:pressing',
      items: [],
      tags: ['c:ingots/iron'],
      duration: 0,
      results: [{ item: 'create:iron_sheet', count: 1, chance: 1 }],
      ingredients: [{ items: [], tags: ['c:ingots/iron'] }],
    })
    const compacting = readRecipe('create:compacting/blaze_cake', {
      type: 'create:compacting',
      ingredients: [{ tag: 'c:eggs' }, { item: 'minecraft:sugar' }, { item: 'create:cinder_flour' }],
      results: [{ id: 'create:blaze_cake_base' }],
    })
    expect(compacting).toMatchObject({
      type: 'create:compacting',
      duration: 0,
      results: [{ item: 'create:blaze_cake_base', count: 1, chance: 1 }],
    })
  })

  it('液体の結果（1.18 の fluid・amount、1.21 の id・amount）は入れない', () => {
    const r118 = readRecipe('create:mixing/a', {
      type: 'create:mixing',
      results: [{ fluid: 'create:chocolate', amount: 81000 }, { item: 'minecraft:bowl' }],
    })
    expect(r118?.results).toEqual([{ item: 'minecraft:bowl', count: 1, chance: 1 }])
    const r121 = readRecipe('create:mixing/chocolate', {
      type: 'create:mixing',
      results: [{ amount: 250, id: 'create:chocolate' }],
    })
    expect(r121?.results).toEqual([])
  })

  it('results がない・配列でない・ID が文字列でない結果は空か読み飛ばす。おかしな count と chance は既定の値にする', () => {
    expect(readRecipe('a:1', { type: 'create:milling' })?.results).toEqual([])
    expect(readRecipe('a:2', { type: 'create:milling', results: { item: 'a:b' } })?.results).toEqual([])
    const r = readRecipe('a:3', {
      type: 'create:milling',
      results: [
        null,
        'a:b',
        { item: 5 },
        { count: 2 },
        { item: 'a:count0', count: 0 },
        { item: 'a:frac', count: 2.7 },
        { item: 'a:strcount', count: '3', chance: '0.5' },
        { item: 'a:neg', chance: -0.5 },
        { item: 'a:over', chance: 1.5 },
        { item: 'a:zero', chance: 0 },
      ],
    })
    expect(r?.results).toEqual([
      { item: 'a:count0', count: 1, chance: 1 },
      { item: 'a:frac', count: 2, chance: 1 },
      { item: 'a:strcount', count: 1, chance: 1 },
      { item: 'a:neg', count: 1, chance: 1 },
      { item: 'a:over', count: 1, chance: 1 },
      { item: 'a:zero', count: 1, chance: 0 },
    ])
  })

  it('[TP-FILTER-ATTRIBUTE] できる物の NBT：Create の nbt（JSON の値か SNBT）と、1.21 の components。読めなければ持たない（#328）', () => {
    const r = readRecipe('create:milling/n', {
      type: 'create:milling',
      ingredients: [{ item: 'minecraft:wheat' }],
      results: [
        { item: 'a:obj', nbt: { display: { Name: '"x"' }, Damage: 3 } },
        { item: 'a:str', nbt: "{Damage:3s,display:{Name:'\"x\"'}}" },
        { id: 'a:comp', components: { 'minecraft:damage': 3 } },
        { item: 'a:bad', nbt: '{Damage:' },
        { item: 'a:num', nbt: 5 },
        { item: 'a:none' },
      ],
    })
    expect(r?.results).toEqual([
      { item: 'a:obj', count: 1, chance: 1, nbt: { key: 'tag', snbt: '{"Damage":3,"display":{"Name":"\\"x\\""}}' } },
      { item: 'a:str', count: 1, chance: 1, nbt: { key: 'tag', snbt: '{"Damage":3s,"display":{"Name":"\\"x\\""}}' } },
      { item: 'a:comp', count: 1, chance: 1, nbt: { key: 'components', snbt: '{"minecraft:damage":3}' } },
      { item: 'a:bad', count: 1, chance: 1 },
      { item: 'a:num', count: 1, chance: 1 },
      { item: 'a:none', count: 1, chance: 1 },
    ])
    // 組み立て工程のできる物も読む
    const seq = readRecipe('create:sequenced_assembly/n', {
      type: 'create:sequenced_assembly',
      ingredient: { item: 'a:b' },
      transitionalItem: { item: 'a:c' },
      sequence: [{ type: 'create:pressing', ingredients: [{ item: 'a:c' }], results: [{ item: 'a:c' }] }],
      results: [{ item: 'a:d', nbt: { Damage: 1 } }],
    })
    expect(seq?.results[0]?.nbt).toEqual({ key: 'tag', snbt: '{"Damage":1}' })
    // 1.18 の本体のレシピ（Fabric）は nbt を読まない。1.21 の components は読む
    const shaped = (result: Record<string, unknown>) =>
      readRecipe('minecraft:s', { type: 'minecraft:crafting_shaped', pattern: ['a'], key: { a: { item: 'minecraft:stick' } }, result })?.results[0]
    expect(shaped({ item: 'minecraft:torch', nbt: { Damage: 1 } })).toEqual({ item: 'minecraft:torch', count: 1, chance: 1 })
    expect(shaped({ id: 'minecraft:torch', components: { 'minecraft:custom_name': '"x"' } })?.nbt).toEqual({
      key: 'components',
      snbt: '{"minecraft:custom_name":"\\"x\\""}',
    })
  })
})
