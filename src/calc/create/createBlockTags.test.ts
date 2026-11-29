import { describe, expect, it } from 'vitest'
import type { RecipeBook } from '../../io/modpack/recipes'
import { BUILTIN_CREATE_TAGS, createTags } from './createBlockTags'

const book = (blockTags?: RecipeBook['blockTags'], fluidTags?: RecipeBook['fluidTags']): RecipeBook => ({
  recipes: [],
  scriptsChangeRecipes: false,
  itemTags: {},
  ...(blockTags ? { blockTags } : {}),
  ...(fluidTags ? { fluidTags } : {}),
})

describe('Create の計算が使うタグ（#310）', () => {
  it('[TP-TAG-BLOCK] Modpack がなければ内蔵の表（Create の jar と本体のタグの中身）で答える', () => {
    for (const tags of [BUILTIN_CREATE_TAGS, createTags(null), createTags(book())]) {
      expect(tags.block('create:fan_transparent', 'create:sail_frame')).toBe(true)
      expect(tags.block('create:fan_transparent', 'minecraft:oak_fence')).toBe(true)
      expect(tags.block('create:fan_transparent', 'minecraft:azalea_leaves')).toBe(true)
      expect(tags.block('create:fan_transparent', 'minecraft:waxed_oxidized_copper_grate')).toBe(true)
      expect(tags.block('create:fan_transparent', 'minecraft:campfire')).toBe(true)
      // 本体の柵・葉の名前の決まりは minecraft: だけ。ほかの Mod の柵は Modpack のタグで決める
      expect(tags.block('create:fan_transparent', 'createdeco:brass_fence')).toBe(false)
      expect(tags.block('create:fan_transparent', 'minecraft:stone')).toBe(false)
      expect(tags.block('create:passive_boiler_heaters', 'minecraft:soul_fire')).toBe(true)
      expect(tags.block('create:passive_boiler_heaters', 'createaddition:liquid_blaze_burner')).toBe(false)
      expect(tags.fluid('create:fan_processing_catalysts/splashing', 'minecraft:flowing_water')).toBe(true)
      expect(tags.fluid('create:fan_processing_catalysts/blasting', 'minecraft:lava')).toBe(true)
      expect(tags.fluid('create:fan_processing_catalysts/haunting', 'minecraft:lava')).toBe(false)
    }
  })

  it('[TP-TAG-BLOCK] Modpack のタグ（jar・kubejs/data・スクリプトで足したもの）にあるものも入る。持ち主の jar が分からなければ、内蔵の表にあるものは外さない', () => {
    const tags = createTags(
      book(
        {
          'create:fan_transparent': ['createdeco:brass_bars', 'deco:fence'],
          'create:passive_boiler_heaters': ['createaddition:liquid_blaze_burner'],
          'minecraft:campfires': ['pack:campfire'],
        },
        { 'create:fan_processing_catalysts/splashing': ['pack:brine'] },
      ),
    )
    expect(tags.block('create:fan_transparent', 'createdeco:brass_bars')).toBe(true)
    expect(tags.block('create:fan_transparent', 'deco:fence')).toBe(true)
    expect(tags.block('create:fan_transparent', 'minecraft:iron_bars')).toBe(true)
    expect(tags.block('create:fan_transparent', 'minecraft:stone')).toBe(false)
    expect(tags.block('create:passive_boiler_heaters', 'createaddition:liquid_blaze_burner')).toBe(true)
    expect(tags.block('minecraft:campfires', 'pack:campfire')).toBe(true)
    // タグがないものは内蔵の表だけ
    expect(tags.block('create:fan_processing_catalysts/smoking', 'pack:campfire')).toBe(false)
    expect(tags.fluid('create:fan_processing_catalysts/splashing', 'pack:brine')).toBe(true)
    expect(tags.fluid('create:fan_processing_catalysts/splashing', 'pack:brine')).toBe(true)
    expect(tags.fluid('create:fan_processing_catalysts/blasting', 'pack:brine')).toBe(false)
  })
})

describe('Modpack がタグから外したもの（#316）', () => {
  const owned = (tagOwners: string[], blockTags: RecipeBook['blockTags'], fluidTags: RecipeBook['fluidTags'] = {}): RecipeBook => ({
    ...book(blockTags, fluidTags),
    tagOwners,
  })

  it('[TP-TAG-BLOCK] 持ち主の jar を読めたら Modpack のタグだけで決め、外したものは内蔵の表にあっても入らない', () => {
    // Create と本体の jar を読めた。Modpack は鉄格子・焚き火・柵を fan_transparent から外し、溶岩を passive_boiler_heaters から外した
    const tags = createTags(
      owned(
        ['create', 'minecraft'],
        {
          'create:fan_transparent': ['create:sail_frame', 'deco:fence'],
          'create:passive_boiler_heaters': ['minecraft:magma_block'],
          'minecraft:campfires': ['minecraft:campfire'],
        },
        { 'create:fan_processing_catalysts/splashing': ['pack:brine'] },
      ),
    )
    expect(tags.block('create:fan_transparent', 'create:sail_frame')).toBe(true)
    expect(tags.block('create:fan_transparent', 'deco:fence')).toBe(true)
    expect(tags.block('create:fan_transparent', 'minecraft:iron_bars')).toBe(false)
    expect(tags.block('create:fan_transparent', 'minecraft:oak_fence')).toBe(false)
    expect(tags.block('create:fan_transparent', 'minecraft:campfire')).toBe(false)
    expect(tags.block('create:passive_boiler_heaters', 'minecraft:lava')).toBe(false)
    expect(tags.block('create:passive_boiler_heaters', 'minecraft:magma_block')).toBe(true)
    expect(tags.block('minecraft:campfires', 'minecraft:soul_campfire')).toBe(false)
    // 持ち主の jar にあるはずのタグがない（中身が空になった）なら、何も入らない
    expect(tags.block('create:fan_processing_catalysts/blasting', 'create:blaze_burner')).toBe(false)
    expect(tags.fluid('create:fan_processing_catalysts/splashing', 'minecraft:water')).toBe(false)
    expect(tags.fluid('create:fan_processing_catalysts/splashing', 'pack:brine')).toBe(true)
  })

  it('[TP-TAG-BLOCK] 本体の jar を読めなければ、入れ子の本体のタグの中身だけ内蔵の表で補う', () => {
    const tags = createTags(owned(['create'], { 'create:fan_transparent': ['create:sail_frame'], 'create:passive_boiler_heaters': [] }))
    // Create の jar の直の値は Modpack のタグで決める
    expect(tags.block('create:fan_transparent', 'minecraft:iron_bars')).toBe(false)
    // #minecraft:fences・#minecraft:leaves・#minecraft:campfires・#minecraft:fire は補う
    expect(tags.block('create:fan_transparent', 'minecraft:oak_fence')).toBe(true)
    expect(tags.block('create:fan_transparent', 'minecraft:oak_leaves')).toBe(true)
    expect(tags.block('create:fan_transparent', 'minecraft:soul_campfire')).toBe(true)
    expect(tags.block('create:passive_boiler_heaters', 'minecraft:fire')).toBe(true)
    expect(tags.block('create:passive_boiler_heaters', 'minecraft:lava')).toBe(false)
    // 本体のタグは持ち主（本体）の jar がないので、内蔵の表と Modpack のタグのどちらか
    expect(tags.block('minecraft:campfires', 'minecraft:campfire')).toBe(true)
  })

  it('[TP-TAG-BLOCK] 持ち主の jar を読めなければ、内蔵の表と Modpack のタグのどちらかにあれば入る', () => {
    const tags = createTags(owned(['minecraft'], { 'create:fan_transparent': ['deco:bars'] }))
    expect(tags.block('create:fan_transparent', 'deco:bars')).toBe(true)
    expect(tags.block('create:fan_transparent', 'minecraft:iron_bars')).toBe(true)
    expect(tags.block('create:fan_transparent', 'minecraft:oak_fence')).toBe(true)
  })

  it('[TP-FILTER-ATTRIBUTE] アイテムのタグ：Modpack がない・本体のタグで本体の jar を読めていなければ決まらない', () => {
    expect(BUILTIN_CREATE_TAGS.item('c:ingots', 'minecraft:iron_ingot')).toBeNull()
    const items = (tagOwners?: string[]): RecipeBook => ({ ...book(), itemTags: { 'c:ingots': ['minecraft:iron_ingot'] }, ...(tagOwners ? { tagOwners } : {}) })
    const full = createTags(items(['minecraft', 'create']))
    expect(full.item('c:ingots', 'minecraft:iron_ingot')).toBe(true)
    expect(full.item('c:ingots', 'minecraft:stone')).toBe(false)
    expect(full.item('minecraft:logs', 'minecraft:oak_log')).toBe(false)
    expect(full.item('c:gems', 'minecraft:diamond')).toBe(false)
    const noVanilla = createTags(items(['create']))
    expect(noVanilla.item('minecraft:logs', 'minecraft:oak_log')).toBeNull()
    expect(noVanilla.item('c:gems', 'minecraft:diamond')).toBe(false)
    // 読んだ jar が分からない RecipeBook では、Modpack のタグで決める
    expect(createTags(items()).item('minecraft:logs', 'minecraft:oak_log')).toBe(false)
  })
})
