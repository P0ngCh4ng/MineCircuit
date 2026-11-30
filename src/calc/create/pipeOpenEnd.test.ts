// 液体の管の開いた口（docs/create-throughput.md の TP-PUMP-OPEN-END。#322）
import { describe, expect, it } from 'vitest'
import { blueprintFixture, state } from '../../../tests/fixtures/blueprintFixture'
import type { RecipeBook } from '../../io/modpack/recipes'
import { BUILTIN_CREATE_TAGS, createTags } from './createBlockTags'
import { isOpenEndBlock, solidFaces } from './pipeOpenEnd'
import { PipePressure } from './pipePressure'
import { drainOutlet } from './spoutDrain'

const open = (s: string, side: Parameters<typeof isOpenEndBlock>[1] = 'down', version: '0.5.1' | '6.0' = '6.0') =>
  isOpenEndBlock(state(s), side, version, BUILTIN_CREATE_TAGS)

describe('液体の管の開いた口（#322）', () => {
  it('[TP-PUMP-OPEN-END] 固い面：ハーフ・階段・トラップドア・はしご・雪・焚き火など。表にないものは固くない', () => {
    expect(solidFaces(state('minecraft:stone_slab[type=bottom]'))).toEqual(['down'])
    expect(solidFaces(state('minecraft:stone_slab[type=top]'))).toEqual(['up'])
    expect(solidFaces(state('minecraft:stone_slab[type=double]'))).toHaveLength(6)
    expect(solidFaces(state('minecraft:oak_stairs[facing=north,half=bottom,shape=straight]'))).toEqual(['down', 'north'])
    expect(solidFaces(state('minecraft:oak_stairs[facing=north,half=top,shape=inner_left]'))).toEqual(['up', 'north', 'west'])
    expect(solidFaces(state('minecraft:oak_stairs[facing=north,half=bottom,shape=inner_right]'))).toEqual(['down', 'north', 'east'])
    expect(solidFaces(state('minecraft:oak_stairs[facing=north,half=bottom,shape=outer_left]'))).toEqual(['down'])
    expect(solidFaces(state('minecraft:oak_stairs[facing=north]'))).toEqual(['down', 'north'])
    expect(solidFaces(state('minecraft:oak_stairs[half=top]'))).toEqual(['up'])
    expect(solidFaces(state('minecraft:oak_trapdoor[facing=north,half=top,open=false]'))).toEqual(['up'])
    expect(solidFaces(state('minecraft:oak_trapdoor[facing=north,half=bottom,open=false]'))).toEqual(['down'])
    expect(solidFaces(state('minecraft:oak_trapdoor[facing=north,half=bottom,open=true]'))).toEqual(['south'])
    expect(solidFaces(state('minecraft:oak_trapdoor[open=true]'))).toEqual([])
    expect(solidFaces(state('minecraft:ladder[facing=east]'))).toEqual(['west'])
    expect(solidFaces(state('minecraft:ladder'))).toEqual([])
    expect(solidFaces(state('minecraft:snow[layers=1]'))).toEqual([])
    expect(solidFaces(state('minecraft:snow[layers=2]'))).toEqual(['down'])
    expect(solidFaces(state('minecraft:snow'))).toEqual([])
    expect(solidFaces(state('minecraft:campfire'))).toEqual(['down'])
    expect(solidFaces(state('minecraft:mangrove_roots'))).toHaveLength(6)
    expect(solidFaces(state('minecraft:waxed_weathered_copper_grate'))).toHaveLength(6)
    expect(solidFaces(state('minecraft:oak_fence'))).toEqual([])
  })

  it('[TP-PUMP-OPEN-END] 置き換えられるブロック・水浸しにできるブロックは開いた口。固い面に向けば開いた口でない（扇風機を通すブロックは除く）', () => {
    expect(open('minecraft:air')).toBe(true)
    expect(open('minecraft:water[level=0]')).toBe(true)
    expect(open('minecraft:short_grass')).toBe(true)
    expect(open('minecraft:snow[layers=1]')).toBe(true)
    // 2 層以上の雪は、下の面が固い
    expect(open('minecraft:snow[layers=2]', 'down')).toBe(false)
    expect(open('minecraft:snow[layers=2]', 'up')).toBe(true)
    expect(open('minecraft:stone_slab[type=bottom,waterlogged=false]', 'up')).toBe(true)
    expect(open('minecraft:stone_slab[type=bottom,waterlogged=false]', 'down')).toBe(false)
    expect(open('minecraft:stone_slab[type=double,waterlogged=false]', 'up')).toBe(false)
    expect(open('minecraft:oak_fence[waterlogged=false]', 'north')).toBe(true)
    // 銅の格子は固いが、扇風機を通すブロック
    expect(open('minecraft:copper_grate[waterlogged=false]', 'north')).toBe(true)
    expect(isOpenEndBlock(state('minecraft:copper_grate[waterlogged=false]'), 'north', '6.0', createTags(book({ 'create:fan_transparent': [] })))).toBe(true)
    // マングローブの根も扇風機を通すブロック。バリアは通さない
    expect(open('minecraft:mangrove_roots[waterlogged=false]', 'north')).toBe(true)
    expect(open('minecraft:barrier[waterlogged=false]', 'north')).toBe(false)
    expect(open('minecraft:stone')).toBe(false)
    expect(open('minecraft:light[level=15]')).toBe(false)
    expect(open('pack:pipe_like')).toBe(false)
  })

  it('[TP-PUMP-OPEN-END] 蜂の巣と大釜は開いた口。粉雪の大釜は 0.5.1 だけ', () => {
    expect(open('minecraft:beehive[honey_level=0,facing=north]')).toBe(true)
    expect(open('pack:hive[honey_level=5]')).toBe(true)
    expect(open('minecraft:water_cauldron[level=3]')).toBe(true)
    expect(open('minecraft:powder_snow_cauldron[level=1]', 'down', '0.5.1')).toBe(true)
    expect(open('minecraft:powder_snow_cauldron[level=1]', 'down', '6.0')).toBe(false)
  })

  it('[TP-PUMP-OPEN-END][TP-PUMP-PRESSURE] 開いた口は道の端になり、圧力を割る。開いた口でも管でもない行き止まりは割らない', () => {
    // ドレイン (0) ← 分かれる管 (1)（上に other）← ドレインから離れる向き（東）へ押すポンプ (2)
    const tee = (other: string) =>
      blueprintFixture({ size: [3, 2, 1] })
        .place([0, 0, 0], 'create:item_drain')
        .place([1, 0, 0], 'create:fluid_pipe', { west: 'true', east: 'true', up: 'true', north: 'false', south: 'false', down: 'false', waterlogged: 'false' })
        .place([2, 0, 0], 'create:mechanical_pump', { facing: 'east', waterlogged: 'false' })
        .place([1, 1, 0], other)
        .toBlueprint()
    const supply = (other: string) => drainOutlet(tee(other), [0, 0, 0], () => 64).supply
    // 口は3つ（入る面・ドレインへの面・上の開いた口）なので、圧力は 64 ÷ 2
    expect(supply('minecraft:short_grass')).toMatchObject({ perTick: 16, reduced: true })
    // 上のハーフは、管に向いた下の面が開いている
    expect(supply('minecraft:stone_slab[type=top,waterlogged=false]')).toMatchObject({ perTick: 16, reduced: true })
    // 石・下のハーフ（管に向いた下の面が固い）は開いた口でない
    expect(supply('minecraft:stone')).toMatchObject({ perTick: 32, reduced: false })
    expect(supply('minecraft:stone_slab[type=bottom,waterlogged=false]')).toMatchObject({ perTick: 32, reduced: false })
    expect(supply('minecraft:stone_slab[type=double,waterlogged=false]')).toMatchObject({ perTick: 32, reduced: false })
    // 版とタグを渡せる
    const pp = new PipePressure(tee('minecraft:powder_snow_cauldron[level=1]'), () => 64, 16, { version: '0.5.1', tags: BUILTIN_CREATE_TAGS })
    expect(pp.transfer({ pos: [1, 0, 0], dir: 'west' })).toBe(16)
    expect(new PipePressure(tee('minecraft:powder_snow_cauldron[level=1]'), () => 64, 16, { version: '6.0' }).transfer({ pos: [1, 0, 0], dir: 'west' })).toBe(32)
  })
})

function book(blockTags: RecipeBook['blockTags']): RecipeBook {
  return { recipes: [], scriptsChangeRecipes: false, itemTags: {}, blockTags }
}
