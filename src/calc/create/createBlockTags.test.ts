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

  it('[TP-TAG-BLOCK] Modpack のタグ（jar・kubejs/data・スクリプトで足したもの）にあるものも入る。内蔵の表にあるものは外さない', () => {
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
