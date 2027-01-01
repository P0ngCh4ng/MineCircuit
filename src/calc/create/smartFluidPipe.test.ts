// スマートな液体の管の向きとフィルター（docs/create-throughput.md の TP-SMART-FLUID-PIPE。#322）
import { describe, expect, it } from 'vitest'
import { state } from '../../../tests/fixtures/blueprintFixture'
import { nbt, type NbtCompound, type NbtTag } from '../../domain/nbt'
import type { ProcessingRecipe, RecipeBook } from '../../io/modpack/recipes'
import { bucketFluids } from './fluidIds'
import { potionFluidVariant } from './itemVariant'
import { pipeFaces } from './pipePressure'
import { smartPipeAxis, smartPipeFilter, testFluidFilter } from './smartFluidPipe'

const PASS = { pass: true, unknown: null }
const BLOCK = { pass: false, unknown: null }
const WATER = 'minecraft:water'

/** 0.5.1（1.18）の物1つ */
const stack = (id: string, tag?: Record<string, NbtTag>): NbtCompound =>
  nbt.compound({ id: nbt.string(id), Count: nbt.byte(1), ...(tag ? { tag: nbt.compound(tag) } : {}) })
/** 6.0（1.21）の物1つ */
const stack21 = (id: string, components?: NbtCompound): NbtCompound =>
  nbt.compound({ id: nbt.string(id), count: nbt.int(1), ...(components ? { components } : {}) })
/** 0.5.1 のリストフィルター */
const list18 = (items: NbtCompound[], blacklist = false): NbtCompound =>
  stack('create:filter', {
    Items: nbt.compound({ Items: nbt.list('compound', items) }),
    ...(blacklist ? { Blacklist: nbt.byte(1) } : {}),
  })
/** 6.0 のリストフィルター */
const list21 = (items: NbtCompound[] | null, more: { blacklist?: boolean; respectNbt?: boolean } = {}): NbtCompound =>
  stack21(
    'create:filter',
    nbt.compound({
      ...(items ? { 'create:filter_items': nbt.list('compound', items.map((item) => nbt.compound({ item }))) } : {}),
      ...(more.blacklist ? { 'create:filter_items_blacklist': nbt.byte(1) } : {}),
      ...(more.respectNbt ? { 'create:filter_items_respect_nbt': nbt.byte(1) } : {}),
    }),
  )
const emptying = (id: string, item: string, fluids?: string[]): ProcessingRecipe => ({
  id,
  type: 'create:emptying',
  items: [item],
  tags: [],
  duration: 0,
  results: [],
  ...(fluids ? { fluidResults: fluids } : {}),
})
const book = (recipes: ProcessingRecipe[]): RecipeBook => ({ recipes, scriptsChangeRecipes: false, itemTags: {} })
const EMPTY_BOOK = book([])

describe('スマートな液体の管（#322）', () => {
  it('[TP-SMART-FLUID-PIPE] つながる面は管の軸の2つ。壁に付けると縦（y）、床・天井なら facing の軸。向きがなければつながらない', () => {
    expect(smartPipeAxis(state('create:smart_fluid_pipe', { face: 'wall', facing: 'east' }))).toBe('y')
    expect(smartPipeAxis(state('create:smart_fluid_pipe', { face: 'floor', facing: 'east' }))).toBe('x')
    expect(smartPipeAxis(state('create:smart_fluid_pipe', { face: 'ceiling', facing: 'north' }))).toBe('z')
    expect(smartPipeAxis(state('create:smart_fluid_pipe', {}))).toBeNull()
    expect(pipeFaces(state('create:smart_fluid_pipe', { face: 'wall', facing: 'east' }))).toEqual(['down', 'up'])
    expect(pipeFaces(state('create:smart_fluid_pipe', { face: 'floor', facing: 'south' }))).toEqual(['north', 'south'])
    expect(pipeFaces(state('create:smart_fluid_pipe', { face: 'floor' }))).toEqual([])
  })

  it('[TP-SMART-FLUID-PIPE] フィルターは生データの Filter。空・空気・0個なら何でも通す', () => {
    expect(smartPipeFilter(nbt.compound({ Filter: stack('minecraft:water_bucket') }))).toEqual(stack('minecraft:water_bucket'))
    expect(smartPipeFilter(null)).toBeNull()
    expect(testFluidFilter(null, WATER, undefined, null)).toEqual(PASS)
    expect(testFluidFilter(stack('minecraft:air'), WATER, undefined, null)).toEqual(PASS)
    expect(testFluidFilter(nbt.compound({ id: nbt.string('minecraft:water_bucket'), Count: nbt.byte(0) }), WATER, undefined, null)).toEqual(PASS)
    expect(testFluidFilter(nbt.compound({ Count: nbt.byte(1) }), WATER, undefined, null)).toEqual(PASS)
  })

  it('[TP-SMART-FLUID-PIPE] 物1つのフィルターは、その物から抜く液体だけを通す（流れる液体は水源の液体として比べる）', () => {
    expect(testFluidFilter(stack('minecraft:water_bucket'), WATER, undefined, null)).toEqual(PASS)
    expect(testFluidFilter(stack('minecraft:water_bucket'), 'minecraft:flowing_water', undefined, null)).toEqual(PASS)
    expect(testFluidFilter(stack('minecraft:water_bucket'), 'minecraft:lava', undefined, EMPTY_BOOK)).toEqual(BLOCK)
    // 牛乳のバケツは Forge と Fabric の牛乳のどちらも
    expect(testFluidFilter(stack('minecraft:milk_bucket'), 'milk:still_milk', undefined, null)).toEqual(PASS)
    expect(testFluidFilter(stack('minecraft:milk_bucket'), 'minecraft:milk', undefined, null)).toEqual(PASS)
    // 液体を抜けない物は何も通さない
    expect(testFluidFilter(stack('minecraft:stone'), WATER, undefined, EMPTY_BOOK)).toEqual(BLOCK)
    expect(testFluidFilter(stack('minecraft:bucket'), WATER, undefined, EMPTY_BOOK)).toEqual(BLOCK)
  })

  it('[TP-SMART-FLUID-PIPE] レシピのある物は、液体を抜くレシピ（ID の順の1つ目）のできる液体。レシピがなければ決まらず、通すとする', () => {
    const honey = book([emptying('z:honey', 'x:jar', ['create:honey']), emptying('a:first', 'x:jar', ['create:chocolate'])])
    expect(testFluidFilter(stack('x:jar'), 'create:chocolate', undefined, honey)).toEqual(PASS)
    expect(testFluidFilter(stack('x:jar'), 'create:honey', undefined, honey)).toEqual(BLOCK)
    // 液体を書かないレシピは決まらない
    expect(testFluidFilter(stack('x:jar'), 'create:honey', undefined, book([emptying('a:x', 'x:jar')]))).toEqual({
      pass: true,
      unknown: 'スマートな液体の管のフィルター x:jar から抜く液体が決まらない（Modpack のレシピがない・レシピに液体が書いていない）',
    })
    // Modpack がなければ、ポーション・バケツ以外は決まらない
    expect(testFluidFilter(stack('x:jar'), 'create:honey', undefined, null).unknown).toContain('抜く液体が決まらない')
    // 表にないバケツは、名前から液体を決める（仮定）
    expect(testFluidFilter(stack('pack:oil_bucket'), 'pack:oil', undefined, null)).toEqual({
      pass: true,
      unknown: 'スマートな液体の管のフィルター pack:oil_bucket の液体を pack:oil とした',
    })
    expect(testFluidFilter(stack('pack:oil_bucket'), WATER, undefined, null)).toEqual(BLOCK)
  })

  it('[TP-SMART-FLUID-PIPE] ポーションは薬の液体で、薬と瓶の種類も比べる。水の飲む瓶は水', () => {
    const swift = potionFluidVariant('minecraft:swiftness', 'regular')
    const potion18 = (potion: string, id = 'minecraft:potion') => stack(id, { Potion: nbt.string(potion) })
    expect(testFluidFilter(potion18('minecraft:swiftness'), 'create:potion', swift, null)).toEqual(PASS)
    expect(testFluidFilter(potion18('minecraft:swiftness', 'minecraft:splash_potion'), 'create:potion', swift, null)).toEqual(BLOCK)
    expect(testFluidFilter(potion18('minecraft:healing'), 'create:potion', swift, null)).toEqual(BLOCK)
    expect(testFluidFilter(potion18('minecraft:water'), WATER, undefined, null)).toEqual(PASS)
    expect(testFluidFilter(potion18('minecraft:water', 'minecraft:splash_potion'), 'create:potion', potionFluidVariant('minecraft:water', 'splash'), null)).toEqual(PASS)
    // 1.21 の components（文字列と compound の両方）
    const contents = (v: NbtTag) => stack21('minecraft:potion', nbt.compound({ 'minecraft:potion_contents': v }))
    expect(testFluidFilter(contents(nbt.string('minecraft:swiftness')), 'create:potion', swift, null)).toEqual(PASS)
    expect(testFluidFilter(contents(nbt.compound({ potion: nbt.string('minecraft:swiftness') })), 'create:potion', swift, null)).toEqual(PASS)
    // 中身が分からなければ比べられない（通すとする）
    const unknown = { pass: true, unknown: 'スマートな液体の管のフィルターと、管の薬の液体の中身（薬と瓶の種類）を比べられない' }
    expect(testFluidFilter(stack('minecraft:potion'), 'create:potion', swift, null)).toEqual(unknown)
    expect(testFluidFilter(potion18('minecraft:swiftness'), 'create:potion', undefined, null)).toEqual(unknown)
  })

  it('[TP-SMART-FLUID-PIPE] リストフィルターは中の物のどれかが通せば通す（通さない一覧なら逆）。0.5.1 は区別を比べない', () => {
    const swift = potionFluidVariant('minecraft:swiftness', 'regular')
    const healing = stack('minecraft:potion', { Potion: nbt.string('minecraft:healing') })
    expect(testFluidFilter(list18([stack('minecraft:lava_bucket'), stack('minecraft:water_bucket')]), WATER, undefined, null)).toEqual(PASS)
    expect(testFluidFilter(list18([stack('minecraft:lava_bucket')]), WATER, undefined, null)).toEqual(BLOCK)
    expect(testFluidFilter(list18([stack('minecraft:water_bucket')], true), WATER, undefined, null)).toEqual(BLOCK)
    expect(testFluidFilter(list18([stack('minecraft:lava_bucket')], true), WATER, undefined, null)).toEqual(PASS)
    // 0.5.1 は薬の中身を比べない
    expect(testFluidFilter(list18([healing]), 'create:potion', swift, null)).toEqual(PASS)
    // 中の物が決まらなければ、通すとして理由を返す
    expect(testFluidFilter(list18([stack('x:jar')]), WATER, undefined, null)).toMatchObject({ pass: true, unknown: expect.stringContaining('x:jar') })
    expect(testFluidFilter(list18([stack('x:jar')], true), WATER, undefined, null)).toMatchObject({ pass: true, unknown: expect.stringContaining('x:jar') })
    // 一覧が空・物でないものは通さない一覧にない
    expect(testFluidFilter(stack('create:filter', {}), WATER, undefined, null)).toEqual(BLOCK)
    expect(testFluidFilter(stack('create:filter', { Items: nbt.compound({ Items: nbt.list('string', [nbt.string('minecraft:water_bucket')]) }) }), WATER, undefined, null)).toEqual(BLOCK)
    expect(testFluidFilter(stack('create:filter', { Blacklist: nbt.byte(1) }), WATER, undefined, null)).toEqual(PASS)
    // 一覧の生データのないフィルターは、液体を抜けない物なので何も通さない
    expect(testFluidFilter(stack('create:filter'), WATER, undefined, null)).toEqual(BLOCK)
    // 中のリストフィルターは 4 段まで読む
    let nested = list18([stack('minecraft:water_bucket')])
    for (let i = 0; i < 3; i++) nested = list18([nested])
    expect(testFluidFilter(nested, WATER, undefined, null)).toEqual(PASS)
    expect(testFluidFilter(list18([nested]), WATER, undefined, null)).toEqual(BLOCK)
  })

  it('[TP-SMART-FLUID-PIPE] 1.18.2 のリストフィルターは、RespectNBT を見る版（0.5.1-g から）だけ薬の種類を比べる', () => {
    const swift = potionFluidVariant('minecraft:swiftness', 'regular')
    const list = (potion: string, respect: number) =>
      stack('create:filter', { RespectNBT: nbt.byte(respect), Items: nbt.compound({ Items: nbt.list('compound', [stack('minecraft:potion', { Potion: nbt.string(potion) })]) }) })
    const test = (potion: string, respect: number, listNbt?: boolean) => testFluidFilter(list(potion, respect), 'create:potion', swift, null, listNbt)
    expect([test('minecraft:healing', 1), test('minecraft:healing', 1, true), test('minecraft:healing', 0, true), test('minecraft:swiftness', 1, true)]).toEqual([PASS, BLOCK, PASS, PASS])
    const bare = stack('create:filter', { Items: nbt.compound({ Items: nbt.list('compound', [stack('minecraft:potion', { Potion: nbt.string('minecraft:healing') })]) }) })
    expect(testFluidFilter(bare, 'create:potion', swift, null, true)).toEqual(PASS)
  })

  it('[TP-SMART-FLUID-PIPE] 6.0 のリストフィルターは components。区別を比べるかは filter_items_respect_nbt', () => {
    const swift = potionFluidVariant('minecraft:swiftness', 'regular')
    const healing = stack21('minecraft:potion', nbt.compound({ 'minecraft:potion_contents': nbt.string('minecraft:healing') }))
    expect(testFluidFilter(list21([stack21('minecraft:water_bucket')]), WATER, undefined, null)).toEqual(PASS)
    expect(testFluidFilter(list21([stack21('minecraft:water_bucket')], { blacklist: true }), WATER, undefined, null)).toEqual(BLOCK)
    expect(testFluidFilter(list21([healing]), 'create:potion', swift, null)).toEqual(PASS)
    expect(testFluidFilter(list21([healing], { respectNbt: true }), 'create:potion', swift, null)).toEqual(BLOCK)
    // 一覧のないフィルターは、通さない一覧の印も読まず、何も通さない
    expect(testFluidFilter(list21(null, { blacklist: true }), WATER, undefined, null)).toEqual(BLOCK)
    expect(testFluidFilter(stack21('create:filter', nbt.compound({ 'create:filter_items': nbt.list('string', [nbt.string('x')]) })), WATER, undefined, null)).toEqual(
      BLOCK,
    )
  })

  it('[TP-SMART-FLUID-PIPE] 属性フィルター・パッケージのフィルターは液体を通さない', () => {
    expect(testFluidFilter(stack('create:attribute_filter'), WATER, undefined, null)).toEqual(BLOCK)
    expect(testFluidFilter(stack21('create:package_filter'), WATER, undefined, null)).toEqual(BLOCK)
  })

  it('[TP-SMART-FLUID-PIPE] 液体のバケツから抜く液体。生き物のバケツは水。表にないバケツは名前から（仮定）。空のバケツ・粉雪のバケツは液体のバケツでない', () => {
    expect(bucketFluids('minecraft:water_bucket')).toEqual({ fluids: ['minecraft:water'], assumed: false })
    expect(bucketFluids('minecraft:milk_bucket')).toEqual({ fluids: ['minecraft:milk', 'milk:still_milk'], assumed: false })
    expect(bucketFluids('minecraft:cod_bucket')).toEqual({ fluids: ['minecraft:water'], assumed: false })
    expect(bucketFluids('pack:oil_bucket')).toEqual({ fluids: ['pack:oil'], assumed: true })
    expect(bucketFluids('minecraft:bucket')).toBeNull()
    expect(bucketFluids('minecraft:powder_snow_bucket')).toBeNull()
    expect(bucketFluids('minecraft:stone')).toBeNull()
  })
})
