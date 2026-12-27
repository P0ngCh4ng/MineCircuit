// ミキサーの醸造と薬の液体（docs/create-throughput.md「醸造」。#308）
import { describe, expect, it } from 'vitest'
import { blueprintFixture, type BlueprintFixture } from '../../../tests/fixtures/blueprintFixture'
import { nbt, type NbtCompound } from '../../domain/nbt'
import type { Vec3 } from '../../domain/vec3'
import type { ProcessingRecipe, RecipeBook } from '../../io/modpack/recipes'
import { AssumptionLog } from '../assumptionLog'
import type { VirtualPort } from '../virtualPort'
import { traceItemPaths, type ItemPathResult } from './createItemPath'
import { DEFAULT_RECIPE_SETTINGS } from './machineRecipes'
import { brewingMix, potionFluid } from './potionBrewing'
import { fillItem, inputTankFluidVariants, savedPotionVariant } from './spoutDrain'

const book = (...recipes: ProcessingRecipe[]): RecipeBook => ({ recipes, scriptsChangeRecipes: false, itemTags: {} })

let portCount = 0
const port = (pos: Vec3, item: string): VirtualPort => ({
  id: `p${++portCount}`,
  pos,
  pluginId: 'create-stress',
  kind: 'item-input',
  params: { rate: 0.1 },
  items: { item },
})

/** 6.0 の液体の生データ（`components` に薬と瓶の種類） */
const potion60 = (potion: string | NbtCompound, bottle?: string): NbtCompound =>
  nbt.compound({
    id: nbt.string('create:potion'),
    amount: nbt.int(1000),
    components: nbt.compound({
      'minecraft:potion_contents': typeof potion === 'string' ? nbt.string(potion) : potion,
      ...(bottle ? { 'create:potion_fluid_bottle_type': nbt.string(bottle) } : {}),
    }),
  })

const water = nbt.compound({ FluidName: nbt.string('minecraft:water'), Amount: nbt.int(1000) })

/** ベイスンの入るタンク */
const inputTanks = (...contents: NbtCompound[]) =>
  nbt.compound({ InputTanks: nbt.list('compound', contents.map((c) => nbt.compound({ TankContent: c }))) })

/** (0,1,0) のベイスン、真下 (0,0,0) のブレイズバーナー、2段上 (0,3,0) のミキサー */
function basinRig(basinBe: NbtCompound, blaze = 'kindled'): BlueprintFixture {
  return blueprintFixture({ size: [3, 4, 1] })
    .place([0, 0, 0], 'create:blaze_burner', { blaze, facing: 'north' })
    .place([0, 1, 0], 'create:basin', { facing: 'down' }, basinBe)
    .place([0, 3, 0], 'create:mechanical_mixer')
}

function trace(
  fx: BlueprintFixture,
  item: string,
  recipes: RecipeBook | null,
  options: { at?: Vec3; allowBrewing?: boolean; speeds?: Record<string, number> } = {},
): { result: ItemPathResult; log: AssumptionLog } {
  const log = new AssumptionLog()
  const speeds: Record<string, number> = { '0,3,0': 64, ...options.speeds }
  const result = traceItemPaths([port(options.at ?? [0, 1, 0], item)], {
    bp: fx.toBlueprint(),
    recipes,
    log,
    rpmAt: (p) => speeds[p.join(',')] ?? null,
    bulkPressing: false,
    recipeSettings: { ...DEFAULT_RECIPE_SETTINGS, allowBrewingInMixer: options.allowBrewing ?? true },
  })
  return { result, log }
}

const at = (r: ItemPathResult, pos: string) => r.records.find((x) => x.pos.join(',') === pos)
const messages = (log: AssumptionLog) => log.list().map((a) => a.message)

describe('醸造の組み合わせ', () => {
  it('[TP-BREWING-MIX] 薬の組み合わせは瓶の種類ごと、入れ物を変える組み合わせは薬ごと。水の飲む瓶は水の液体', () => {
    expect(brewingMix({ fluid: 'minecraft:water' }, 'minecraft:nether_wart', '6.0')).toEqual({
      from: { fluid: 'minecraft:water' },
      ingredient: 'minecraft:nether_wart',
      to: { fluid: 'create:potion', variant: 'potion:minecraft:awkward:regular' },
    })
    const awkwardSplash = potionFluid('minecraft:awkward', 'splash')
    expect(brewingMix(awkwardSplash, 'minecraft:sugar', '0.5.1')?.to).toEqual(potionFluid('minecraft:swiftness', 'splash'))
    expect(brewingMix(potionFluid('minecraft:swiftness', 'regular'), 'minecraft:gunpowder', '6.0')?.to).toEqual(potionFluid('minecraft:swiftness', 'splash'))
    expect(brewingMix(potionFluid('minecraft:swiftness', 'splash'), 'minecraft:dragon_breath', '6.0')?.to).toEqual(
      potionFluid('minecraft:swiftness', 'lingering'),
    )
    // 1.18.2 の延長はレッドストーンの粉（本体の表ではレッドストーンの線のブロック）
    expect(brewingMix(potionFluid('minecraft:swiftness', 'regular'), 'minecraft:redstone', '0.5.1')?.to).toEqual(
      potionFluid('minecraft:long_swiftness', 'regular'),
    )
    // 1.21.1 にだけある組み合わせ
    expect(brewingMix(potionFluid('minecraft:awkward', 'regular'), 'minecraft:breeze_rod', '6.0')?.to).toEqual(
      potionFluid('minecraft:wind_charged', 'regular'),
    )
    expect(brewingMix(potionFluid('minecraft:awkward', 'regular'), 'minecraft:breeze_rod', '0.5.1')).toBeNull()
    expect(brewingMix({ fluid: 'minecraft:lava' }, 'minecraft:nether_wart', '6.0')).toBeNull()
  })
})

describe('薬の液体の生データ', () => {
  it('[TP-BREWING-FLUID] 0.5.1 は Tag（Forge）か Variant の tag（Fabric）の Potion・Bottle、6.0 は components。薬がなければ区別なし', () => {
    const forge = nbt.compound({ FluidName: nbt.string('create:potion'), Tag: nbt.compound({ Potion: nbt.string('minecraft:swiftness'), Bottle: nbt.string('SPLASH') }) })
    expect(savedPotionVariant(forge)).toBe('potion:minecraft:swiftness:splash')
    const fabric = nbt.compound({
      Variant: nbt.compound({ fluid: nbt.string('create:potion'), tag: nbt.compound({ Potion: nbt.string('minecraft:healing') }) }),
    })
    expect(savedPotionVariant(fabric)).toBe('potion:minecraft:healing:regular')
    expect(savedPotionVariant(potion60('minecraft:regeneration', 'lingering'))).toBe('potion:minecraft:regeneration:lingering')
    expect(savedPotionVariant(potion60(nbt.compound({ potion: nbt.string('minecraft:poison') })))).toBe('potion:minecraft:poison:regular')
    expect(savedPotionVariant(potion60('minecraft:poison', 'unknown'))).toBe('potion:minecraft:poison:regular')
    expect(savedPotionVariant(potion60(nbt.compound({})))).toBeUndefined()
    expect(savedPotionVariant(potion60('minecraft:empty'))).toBeUndefined()
    expect(savedPotionVariant(null)).toBeUndefined()
    // ベイスンの入るタンク：薬の液体だけが区別を持ち、空のタンクは除く
    const empty = nbt.compound({ FluidName: nbt.string('minecraft:empty'), Amount: nbt.int(0) })
    expect(inputTankFluidVariants(inputTanks(water, potion60('minecraft:awkward'), empty))).toEqual([
      { fluid: 'minecraft:water' },
      { fluid: 'create:potion', variant: 'potion:minecraft:awkward:regular' },
    ])
    expect(inputTankFluidVariants(nbt.compound({ InputTanks: nbt.list('compound', [nbt.compound({})]) }))).toEqual([])
    expect(inputTankFluidVariants(null)).toEqual([])
  })

  it('[TP-BREWING-FLUID] ガラス瓶に薬の液体を入れると、瓶の種類の薬になる。中身が分からなければ飲む瓶として仮定に載せる', () => {
    const splash = fillItem('minecraft:glass_bottle', 'create:potion', null, 'potion:minecraft:swiftness:splash')
    expect(splash?.recipe.results[0]?.item).toBe('minecraft:splash_potion')
    expect(splash?.resultVariant).toBe('potion:minecraft:swiftness')
    const unknown = fillItem('minecraft:glass_bottle', 'create:potion', null)
    expect(unknown?.recipe.results[0]?.item).toBe('minecraft:potion')
    expect(unknown?.resultVariant).toBeUndefined()
    expect(unknown?.assumption).toContain('薬の液体の中身')
    expect(fillItem('minecraft:stone', 'create:potion', null, 'potion:minecraft:swiftness:splash')).toBeNull()
  })

  it('[TP-SPOUT] 薬の種類を書いた create:filling のレシピは、その薬の液体だけに合う。種類が分からなければ合うとする（#376）', () => {
    const recipe = (name: string, potion: string, nbtOf: (p: string) => { key: 'tag' | 'components'; snbt: string }): ProcessingRecipe => ({
      id: `create:filling/${name}`,
      type: 'create:filling',
      items: ['create:cinder_flour'],
      tags: [],
      duration: 0,
      results: [{ item: `minecraft:${name}`, count: 1, chance: 1 }],
      fluids: ['create:potion'],
      fluidTags: [],
      fluidIngredients: [{ fluids: ['create:potion'], fluidTags: [], nbt: nbtOf(potion) }],
    })
    const old = (p: string) => ({ key: 'tag' as const, snbt: `{Potion:"${p}",Bottle:"REGULAR"}` })
    const now = (p: string) => ({ key: 'components' as const, snbt: `{"minecraft:potion_contents":{potion:"${p}"},"create:potion_fluid_bottle_type":"regular"}` })
    for (const nbtOf of [old, now]) {
      const recipes = [recipe('glowstone_dust', 'minecraft:night_vision', nbtOf), recipe('gunpowder', 'minecraft:harming', nbtOf)]
      const made = (variant?: string) => fillItem('create:cinder_flour', 'create:potion', { recipes, scriptsChangeRecipes: false, itemTags: {} }, variant)?.recipe.results[0]?.item
      expect(made('potion:minecraft:harming:regular')).toBe('minecraft:gunpowder')
      expect(made('potion:minecraft:night_vision:regular')).toBe('minecraft:glowstone_dust')
      expect(made('potion:minecraft:swiftness:regular')).toBeUndefined()
      expect(made()).toBeDefined()
    }
    // 薬の種類として読めない生データは、見ない
    const odd = [recipe('gunpowder', 'x', () => ({ key: 'tag', snbt: '{}' })), recipe('gunpowder', 'x', () => ({ key: 'tag', snbt: 'x' }))]
    for (const r of odd) expect(fillItem('create:cinder_flour', 'create:potion', { recipes: [r], scriptsChangeRecipes: false, itemTags: {} }, 'potion:minecraft:harming:regular')).not.toBeNull()
  })

  it('[TP-BREWING-FLUID] 管で送る薬の液体の区別が2つ以上なら、名前順で最初のものとして仮定に載せる', () => {
    const pipe = (open: string[]) => {
      const props: Record<string, string> = { waterlogged: 'false' }
      for (const d of ['north', 'south', 'east', 'west', 'up', 'down']) props[d] = open.includes(d) ? 'true' : 'false'
      return props
    }
    const tank = (potion: string) => nbt.compound({ TankContent: potion60(potion) })
    const shape = { bottom: 'true', top: 'true', shape: 'window' }
    // スパウト (0,2,0) ← 西へ押すポンプ (1,2,0) ← 管 (2,2,0)（西・東・上）← 液体タンク (3,2,0)・(2,3,0)
    const fx = blueprintFixture({ size: [4, 4, 1] })
      .place([0, 0, 0], 'create:depot')
      .place([0, 2, 0], 'create:spout')
      .place([1, 2, 0], 'create:mechanical_pump', { facing: 'west', waterlogged: 'false' })
      .place([2, 2, 0], 'create:fluid_pipe', pipe(['west', 'east', 'up']))
      .place([3, 2, 0], 'create:fluid_tank', shape, tank('minecraft:swiftness'))
      .place([2, 3, 0], 'create:fluid_tank', shape, tank('minecraft:healing'))
    const { result, log } = trace(fx, 'minecraft:glass_bottle', book(), { at: [0, 0, 0], speeds: { '1,2,0': 32 } })
    expect(messages(log)).toContain('管で送る create:potion の中身が 2 種類あるので、名前順で最初の create:potion（minecraft:healing・飲む瓶） が入るとした')
    expect(at(result, '0,2,0')?.recipes[0]?.outputs[0]).toMatchObject({ item: 'minecraft:potion', variant: 'potion:minecraft:healing' })
  })

  it('[TP-BREWING-FLUID] スパウトは、タンクの薬の液体の区別で、薬の物を作る', () => {
    const tank = nbt.compound({ Tanks: nbt.list('compound', [nbt.compound({ TankContent: potion60('minecraft:swiftness', 'splash') })]) })
    const fx = blueprintFixture({ size: [2, 4, 1] }).place([0, 0, 0], 'create:depot').place([0, 2, 0], 'create:spout', {}, tank)
    const { result } = trace(fx, 'minecraft:glass_bottle', book(), { at: [0, 0, 0] })
    expect(at(result, '0,2,0')?.recipes[0]?.outputs).toEqual([
      { item: 'minecraft:splash_potion', variant: 'potion:minecraft:swiftness', rate: 0.1, source: 'virtual' },
    ])
  })
})

describe('ミキサーの醸造', () => {
  it('[TP-BREWING-MIX] ふつうのレシピがなければ、ベイスンの液体と物で醸造し、できる液体を出口のタンクに入れる', () => {
    const { result, log } = trace(basinRig(inputTanks(water)), 'minecraft:nether_wart', book())
    const rec = at(result, '0,1,0')
    const id = 'Create の決まり（醸造：minecraft:water と minecraft:nether_wart → create:potion（minecraft:awkward・飲む瓶））'
    expect(rec?.recipes[0]?.choice.recipe?.id).toBe(id)
    expect(rec?.recipes[0]?.choice.duration).toEqual({ value: 100, source: 'builtin', note: '醸造（PotionMixingRecipes）' })
    expect(rec?.notes).toContain(`レシピ ${id} は液体（create:potion（minecraft:awkward・飲む瓶））を作り、ベイスンの出口のタンクに入れる。液体の行き先はたどらない`)
    expect(messages(log)).toContain('ベイスンの下のブレイズバーナーに、燃料を入れ続けるとした')
  })

  it('[TP-BREWING-MIX] 薬の液体の区別で組み合わせを選ぶ。2つ以上の液体で醸造できれば、PotionMixingRecipes の並びで最初のもの（仮定にしない）', () => {
    const awkward = trace(basinRig(inputTanks(potion60('minecraft:awkward'))), 'minecraft:sugar', book())
    expect(at(awkward.result, '0,1,0')?.recipes[0]?.choice.recipe?.fluidResults).toEqual(['create:potion（minecraft:swiftness・飲む瓶）'])
    // 火薬は入れ物を変える組み合わせ。薬の並び（登録の順）で、水が奇妙なポーションより先
    for (const tanks of [inputTanks(water, potion60('minecraft:awkward')), inputTanks(potion60('minecraft:awkward'), water)]) {
      const both = trace(basinRig(tanks), 'minecraft:gunpowder', book())
      const choice = at(both.result, '0,1,0')?.recipes[0]?.choice
      expect(choice?.recipe?.fluidResults).toEqual(['create:potion（minecraft:water・スプラッシュ）'])
      expect(choice?.assumption).toBeNull()
    }
  })

  it('[TP-BREWING-MODDED] ベイスンに水か薬の液体があるのに、Minecraft の組み合わせに合わなければ、Mod が足した組み合わせは読めないことを仮定に載せる', () => {
    const { log } = trace(basinRig(inputTanks(potion60('minecraft:awkward'))), 'minecraft:dirt', book())
    expect(messages(log)).toContain(
      'ベイスンの液体と minecraft:dirt は Minecraft の醸造の組み合わせに合わないので、醸造しないとした（ほかの Mod や KubeJS の startup スクリプトが足した組み合わせは読めない）',
    )
    const lava = trace(basinRig(inputTanks(nbt.compound({ FluidName: nbt.string('minecraft:lava'), Amount: nbt.int(1000) }))), 'minecraft:dirt', book())
    expect(messages(lava.log).some((m) => m.includes('醸造の組み合わせに合わない'))).toBe(false)
  })

  it('[TP-BREWING-FLUID][TP-BREWING-MIX] ポンプが管で送る液体タンクの薬の液体も、区別を見て醸造に使う', () => {
    // ベイスン (0,1,0) ← 西へ押すポンプ (1,1,0) ← 液体タンク (2,1,0)（奇妙なポーションの液体）
    const fx = basinRig(nbt.compound({}))
      .place([1, 1, 0], 'create:mechanical_pump', { facing: 'west', waterlogged: 'false' })
      .place([2, 1, 0], 'create:fluid_tank', { bottom: 'true', top: 'true', shape: 'window' }, nbt.compound({ TankContent: potion60('minecraft:awkward') }))
    const { result } = trace(fx, 'minecraft:sugar', book(), { speeds: { '1,1,0': 32 } })
    expect(at(result, '0,1,0')?.recipes[0]?.choice.recipe?.fluidResults).toEqual(['create:potion（minecraft:swiftness・飲む瓶）'])
  })

  it('[TP-BREWING-MIX] 熱していなければ止まる。ふつうのレシピが先。設定で切れる。Modpack がなければ、ふつうのレシピはないとして仮定に載せる', () => {
    const cold = trace(basinRig(inputTanks(water), 'smouldering'), 'minecraft:nether_wart', book())
    expect(at(cold.result, '0,1,0')?.notes[0]).toContain('熱する（fading 以上）必要がある')
    const regular: ProcessingRecipe = {
      id: 'a:mixing/wart',
      type: 'create:mixing',
      items: ['minecraft:nether_wart'],
      tags: [],
      duration: 0,
      results: [{ item: 'minecraft:red_dye', count: 1, chance: 1 }],
    }
    const first = trace(basinRig(inputTanks(water)), 'minecraft:nether_wart', book(regular))
    expect(at(first.result, '0,1,0')?.recipes[0]?.choice.recipe?.id).toBe('a:mixing/wart')
    // 届いた物だけではそろわないふつうのレシピより、醸造が先。熱が足りず醸造できなければ、ほかの材料があるものとして、ふつうのレシピを選ぶ
    const pair: ProcessingRecipe = {
      ...regular,
      id: 'a:mixing/pair',
      items: ['minecraft:nether_wart', 'minecraft:sand'],
      ingredients: [
        { items: ['minecraft:nether_wart'], tags: [] },
        { items: ['minecraft:sand'], tags: [] },
      ],
    }
    const brewed = trace(basinRig(inputTanks(water)), 'minecraft:nether_wart', book(pair))
    expect(at(brewed.result, '0,1,0')?.recipes[0]?.choice.recipe?.fluidResults).toEqual(['create:potion（minecraft:awkward・飲む瓶）'])
    const unheated = trace(basinRig(inputTanks(water), 'smouldering'), 'minecraft:nether_wart', book(pair))
    expect(at(unheated.result, '0,1,0')?.recipes[0]?.choice.recipe?.id).toBe('a:mixing/pair')
    const off = trace(basinRig(inputTanks(water)), 'minecraft:nether_wart', book(), { allowBrewing: false })
    expect(at(off.result, '0,1,0')?.noRecipe).toEqual(['minecraft:nether_wart'])
    const noMix = trace(basinRig(inputTanks(water)), 'minecraft:stone', book())
    expect(at(noMix.result, '0,1,0')?.noRecipe).toEqual(['minecraft:stone'])
    const noBook = trace(basinRig(inputTanks(water)), 'minecraft:nether_wart', null)
    expect(messages(noBook.log)).toContain('Modpack のレシピがないので、ミキサーのふつうのレシピで minecraft:nether_wart を使うものはないとして、醸造した')
  })
})
