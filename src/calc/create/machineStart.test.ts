// 機械が処理を始める条件（docs/create-throughput.md「機械が処理を始める条件」。#283）
import { describe, expect, it } from 'vitest'
import { blueprintFixture, state, type BlueprintFixture } from '../../../tests/fixtures/blueprintFixture'
import { nbt, type NbtCompound, type NbtTag } from '../../domain/nbt'
import type { Vec3 } from '../../domain/vec3'
import type { HeatRequirement, ProcessingRecipe, RecipeBook } from '../../io/modpack/recipes'
import { AssumptionLog } from '../assumptionLog'
import type { VirtualPort } from '../virtualPort'
import { burnerHeat, heatBelow, heatSatisfies } from './blazeBurner'
import { createTags } from './createBlockTags'
import { traceItemPaths, type ItemPathResult } from './createItemPath'
import { recipeTypeId, type CreateRecipeKind } from './createRecipeTypes'
import { crushingSetup } from './crushingWheel'
import { fanCatalyst, findFanCurrents } from './fanCurrent'

function recipe(
  id: string,
  type: CreateRecipeKind,
  item: string,
  result: string,
  extra: Partial<Pick<ProcessingRecipe, 'fluids' | 'fluidTags'>> & { heat?: HeatRequirement } = {},
): ProcessingRecipe {
  return { id, type: recipeTypeId(type), items: [item], tags: [], duration: 0, results: [{ item: result, count: 1, chance: 1 }], ...extra }
}

const book = (...recipes: ProcessingRecipe[]): RecipeBook => ({ recipes, scriptsChangeRecipes: false, itemTags: {} })

const burner = (blaze: string, be?: NbtCompound) =>
  [[0, 0, 0] as Vec3, 'create:blaze_burner', { blaze, facing: 'north' }, be] as const

let portCount = 0
const port = (pos: Vec3, item: string): VirtualPort => ({
  id: `p${++portCount}`,
  pos,
  pluginId: 'create-stress',
  kind: 'item-input',
  params: { rate: 0.1 },
  items: { item },
})

/** (0,1,0) のベイスンと、2段上のミキサー。below は真下のブロック */
function basinRig(below: readonly [Vec3, string, Record<string, string>, NbtCompound?] | null, basinBe?: NbtCompound): BlueprintFixture {
  const fx = blueprintFixture({ size: [4, 4, 1] })
    .place([0, 1, 0], 'create:basin', { facing: 'down' }, basinBe)
    .place([0, 3, 0], 'create:mechanical_mixer')
  if (below) fx.place(below[0], below[1], below[2], below[3])
  return fx
}

function trace(fx: BlueprintFixture, ports: VirtualPort[], speeds: Record<string, number>, recipes: RecipeBook | null): { result: ItemPathResult; log: AssumptionLog } {
  const log = new AssumptionLog()
  const result = traceItemPaths(ports, { bp: fx.toBlueprint(), recipes, log, rpmAt: (p) => speeds[p.join(',')] ?? null, bulkPressing: false })
  return { result, log }
}

const at = (r: ItemPathResult, pos: string) => r.records.find((x) => x.pos.join(',') === pos)
const messages = (log: AssumptionLog) => log.list().map((a) => a.message)
const used = (r: ItemPathResult, pos: string) => at(r, pos)?.recipes[0]?.choice.recipe?.id

const fuel = (fuelLevel: number, creative = false) =>
  nbt.compound({ fuelLevel: nbt.int(fuelLevel), burnTimeRemaining: nbt.int(fuelLevel ? 500 : 0), ...(creative ? { isCreative: nbt.byte(1) } : {}) })

describe('ブレイズバーナーの熱の強さ', () => {
  it('[TP-BURNER-HEAT] 燃料のない kindled は smouldering（燃える時間が 0 のふつうの燃料も）。燃料があるか生データがなければ保存した値で、燃料を入れ続けるとみなす。クリエイティブは変わらない', () => {
    const b = (blaze: string) => state('create:blaze_burner', { blaze })
    expect(burnerHeat(b('kindled'), fuel(0))).toEqual({ level: 'smouldering', fuelAssumed: false })
    expect(burnerHeat(b('kindled'), nbt.compound({}))).toEqual({ level: 'smouldering', fuelAssumed: false })
    expect(burnerHeat(b('kindled'), fuel(1))).toEqual({ level: 'kindled', fuelAssumed: true })
    // 燃える時間が 0：ふつうの燃料は次の tick に切れ、ブレイズケーキはふつうの燃料（kindled）に変わる
    const spent = (fuelLevel: number) => nbt.compound({ fuelLevel: nbt.int(fuelLevel), burnTimeRemaining: nbt.int(0) })
    expect(burnerHeat(b('kindled'), spent(1))).toEqual({ level: 'smouldering', fuelAssumed: false })
    expect(burnerHeat(b('seething'), spent(2))).toEqual({ level: 'kindled', fuelAssumed: true })
    expect(burnerHeat(b('kindled'), nbt.compound({ fuelLevel: nbt.int(1) }))).toEqual({ level: 'kindled', fuelAssumed: true })
    expect(burnerHeat(b('kindled'), spent(3))).toEqual({ level: 'kindled', fuelAssumed: true })
    expect(burnerHeat(b('seething'), null)).toEqual({ level: 'seething', fuelAssumed: true })
    expect(burnerHeat(b('seething'), fuel(0, true))).toEqual({ level: 'seething', fuelAssumed: false })
    expect(burnerHeat(b('smouldering'), null)).toEqual({ level: 'smouldering', fuelAssumed: false })
    expect(burnerHeat(b('none'), fuel(1))).toEqual({ level: 'none', fuelAssumed: false })
    expect(burnerHeat(state('create:blaze_burner', {}), null)).toEqual({ level: 'none', fuelAssumed: false })
    expect(burnerHeat(state('minecraft:stone', {}), null)).toBeNull()
    expect(burnerHeat(null, null)).toBeNull()
  })

  it('[TP-BASIN-HEAT] ベイスンの真下：火のついたバーナー・マグマ・溶岩・火・火のついた焚き火は smouldering、ほかは熱なし', () => {
    for (const id of ['create:lit_blaze_burner', 'minecraft:magma_block', 'minecraft:lava', 'minecraft:fire', 'minecraft:soul_fire']) {
      expect(heatBelow(state(id, {}), null).level, id).toBe('smouldering')
    }
    expect(heatBelow(state('minecraft:campfire', { lit: 'true' }), null).level).toBe('smouldering')
    expect(heatBelow(state('minecraft:soul_campfire', { lit: 'false' }), null).level).toBe('none')
    expect(heatBelow(state('minecraft:stone', {}), null).level).toBe('none')
    expect(heatBelow(null, null).level).toBe('none')
    expect(heatBelow(state('create:blaze_burner', { blaze: 'fading' }), fuel(1))).toEqual({ level: 'fading', fuelAssumed: true })
  })

  it('[TP-BASIN-HEAT][TP-TAG-BLOCK] Modpack のタグ create:passive_boiler_heaters のブロックも smouldering。熱の強さ（blaze）を持つブロックはその値（#310）', () => {
    const tags = createTags({
      recipes: [],
      scriptsChangeRecipes: false,
      itemTags: {},
      blockTags: { 'create:passive_boiler_heaters': ['createaddition:liquid_blaze_burner', 'pack:stove'] },
    })
    expect(heatBelow(state('pack:stove', {}), null, tags).level).toBe('smouldering')
    expect(heatBelow(state('pack:stove', {}), null).level).toBe('none')
    expect(heatBelow(state('createaddition:liquid_blaze_burner', { blaze: 'kindled' }), null, tags)).toEqual({ level: 'kindled', fuelAssumed: false })
    expect(heatBelow(state('createaddition:liquid_blaze_burner', {}), null, tags).level).toBe('smouldering')
    expect(heatBelow(state('pack:stove', { lit: 'false' }), null, tags).level).toBe('smouldering')
  })

  it('[TP-BASIN-HEAT] heated は fading 以上、superheated は seething だけ、条件なしはどれでも', () => {
    expect(heatSatisfies(undefined, 'none')).toBe(true)
    expect(['none', 'smouldering', 'fading', 'kindled', 'seething'].map((l) => heatSatisfies('heated', l as never))).toEqual([false, false, true, true, true])
    expect(['none', 'smouldering', 'fading', 'kindled', 'seething'].map((l) => heatSatisfies('superheated', l as never))).toEqual([false, false, false, false, true])
  })

  it('[TP-BURNER-HEAT][TP-FAN-CATALYST] 扇風機：燃料のない kindled は燻す。燃料を入れ続けるとみなしたバーナーは覚えておく', () => {
    const b = (blaze: string) => state('create:blaze_burner', { blaze })
    expect(fanCatalyst(b('kindled'), fuel(0))).toBe('smoking')
    expect(fanCatalyst(b('kindled'))).toBe('blasting')
    expect(fanCatalyst(b('none'))).toBeNull()
    const fx = blueprintFixture()
      .place([0, 0, 0], 'create:encased_fan', { facing: 'east' })
      .place([1, 0, 0], 'create:blaze_burner', { blaze: 'kindled', facing: 'north' })
      .place([2, 0, 0], 'create:blaze_burner', { blaze: 'kindled', facing: 'north' }, fuel(0))
      .place([3, 0, 0], 'create:blaze_burner', { blaze: 'seething', facing: 'north' }, fuel(2, true))
    const fans = findFanCurrents(fx.toBlueprint(), () => 64)
    expect(fans.fuelAssumedBurners).toEqual([[1, 0, 0]])
    expect(fans.cellsAt([2, 0, 0])[0]?.kind).toBe('smoking')
    expect(fans.cellsAt([3, 0, 0])[0]?.kind).toBe('blasting')
    const { log } = trace(fx, [], { '0,0,0': 64 }, null)
    expect(log.list().find((a) => a.message === '扇風機の風が通るブレイズバーナーに、燃料を入れ続けるとした')?.pos).toEqual([1, 0, 0])
  })
})

describe('ベイスンの条件', () => {
  const heated = recipe('create:mixing/heated', 'mixing', 'minecraft:sand', 'minecraft:glass', { heat: 'heated' })
  const superheated = recipe('create:mixing/super', 'mixing', 'minecraft:gravel', 'minecraft:tuff', { heat: 'superheated' })
  const pack = book(heated, superheated)
  const speeds = { '0,3,0': 64 }

  it('[TP-BASIN-HEAT] 熱の条件に合わなければ処理せず止まる。熱があれば処理し、燃料を入れ続けるとして仮定に載せる', () => {
    const none = trace(basinRig(null), [port([0, 1, 0], 'minecraft:sand')], speeds, pack)
    expect(used(none.result, '0,1,0')).toBeUndefined()
    expect(at(none.result, '0,1,0')?.notes).toContain('レシピ create:mixing/heated は熱する（fading 以上）必要があるが、ベイスンの下は熱なしなので、処理せず、物はここで止まる')
    expect(at(none.result, '0,1,0')?.noRecipe).toEqual([])

    const out = trace(basinRig(burner('kindled', fuel(0))), [port([0, 1, 0], 'minecraft:sand')], speeds, pack)
    expect(at(out.result, '0,1,0')?.notes[0]).toContain('ベイスンの下はくすぶり（smouldering）なので')

    const lit = trace(basinRig(burner('kindled')), [port([0, 1, 0], 'minecraft:sand')], speeds, pack)
    expect(used(lit.result, '0,1,0')).toBe('create:mixing/heated')
    expect(messages(lit.log)).toContain('ベイスンの下のブレイズバーナーに、燃料を入れ続けるとした')

    // 合わないレシピが2つなら、ID の名前順で最初の理由を出す
    const both = trace(basinRig(null), [port([0, 1, 0], 'minecraft:sand')], speeds, book({ ...heated, id: 'create:mixing/z' }, heated, { ...heated, id: 'create:mixing/m' }))
    expect(at(both.result, '0,1,0')?.notes[0]).toContain('レシピ create:mixing/heated は')

    const weak = trace(basinRig(burner('kindled', fuel(1))), [port([0, 1, 0], 'minecraft:gravel')], speeds, pack)
    expect(at(weak.result, '0,1,0')?.notes[0]).toContain('強く熱する（seething）必要がある')
    const creative = trace(basinRig(burner('seething', fuel(0, true))), [port([0, 1, 0], 'minecraft:gravel')], speeds, pack)
    expect(used(creative.result, '0,1,0')).toBe('create:mixing/super')
    expect(messages(creative.log)).not.toContain('ベイスンの下のブレイズバーナーに、燃料を入れ続けるとした')
  })

  it('[TP-BASIN-HEAT][TP-RECIPE-TIE] 条件に合わないレシピは候補から外す（熱なしなら、条件のないレシピを使う）', () => {
    const plain = recipe('create:mixing/z_plain', 'mixing', 'minecraft:sand', 'minecraft:sandstone')
    const { result, log } = trace(basinRig(null), [port([0, 1, 0], 'minecraft:sand')], speeds, book(heated, plain))
    expect(used(result, '0,1,0')).toBe('create:mixing/z_plain')
    expect(messages(log).some((m) => m.includes('レシピが 2 つある'))).toBe(false)
  })

  it('[TP-BASIN-FLUID] 液体の材料がベイスンに届かなければ止まる。生データのタンクか、つながった管の先にあれば処理し、入り続けるとして仮定に載せる', () => {
    const water = recipe('create:mixing/clay', 'mixing', 'minecraft:sand', 'minecraft:clay', { fluids: ['minecraft:water'], fluidTags: ['c:milk'] })
    const pack2 = book(water)
    const dry = trace(basinRig(null), [port([0, 1, 0], 'minecraft:sand')], speeds, pack2)
    expect(at(dry.result, '0,1,0')?.notes).toContain(
      'レシピ create:mixing/clay の液体の材料（minecraft:water・#c:milk）がベイスンに届かないので、処理せず、物はここで止まる',
    )

    const tank = (fluid: string) =>
      nbt.compound({
        InputTanks: nbt.list('compound', [
          nbt.compound({ TankContent: nbt.compound({ FluidName: nbt.string('minecraft:empty'), Amount: nbt.int(0) }) }),
          nbt.compound({ TankContent: nbt.compound({ FluidName: nbt.string(fluid), Amount: nbt.int(1000) }) }),
          nbt.compound({ TankContent: nbt.compound({ id: nbt.string('create:honey'), amount: nbt.int(10) }) }),
          nbt.compound({}),
          nbt.int(1),
        ]),
      })
    const filled = trace(basinRig(null, tank('minecraft:flowing_water')), [port([0, 1, 0], 'minecraft:sand')], speeds, pack2)
    expect(used(filled.result, '0,1,0')).toBe('create:mixing/clay')
    expect(messages(filled.log)).toContain('レシピ create:mixing/clay の液体の材料は、ベイスンに入り続けるとした（届く液体：minecraft:water）')
    // タンクが別の液体なら止まる
    const lava = trace(basinRig(null, tank('minecraft:lava')), [port([0, 1, 0], 'minecraft:sand')], speeds, pack2)
    expect(used(lava.result, '0,1,0')).toBeUndefined()
    // Fabric（Variant.fluid）のタンクも読む
    const fabricTank = nbt.compound({
      InputTanks: nbt.list('compound', [
        nbt.compound({ TankContent: nbt.compound({ Variant: nbt.compound({ fluid: nbt.string('minecraft:water') }), Amount: nbt.long(81000n) }) }),
      ]),
    })
    const fabric = trace(basinRig(null, fabricTank), [port([0, 1, 0], 'minecraft:sand')], speeds, pack2)
    expect(used(fabric.result, '0,1,0')).toBe('create:mixing/clay')
    // InputTanks が一覧でなければ空
    const broken = trace(basinRig(null, nbt.compound({ InputTanks: nbt.int(1) })), [port([0, 1, 0], 'minecraft:sand')], speeds, pack2)
    expect(used(broken.result, '0,1,0')).toBeUndefined()

    // 東の開いたバルブ（管の軸は X）と、西へ押すポンプの先の水源。液体の ID だけのレシピ・タグだけのレシピのどちらも
    const piped = (pumpFacing: string) =>
      basinRig(null)
        .place([1, 1, 0], 'create:fluid_valve', { facing: 'up', axis_along_first: 'false', enabled: 'false' })
        .place([2, 1, 0], 'create:mechanical_pump', { facing: pumpFacing, waterlogged: 'false' })
        .place([3, 1, 0], 'minecraft:water', { level: '0' })
    const run = { ...speeds, '1,1,0': 16, '2,1,0': 16 }
    const idOnly = recipe('create:mixing/clay', 'mixing', 'minecraft:sand', 'minecraft:clay', { fluids: ['minecraft:water'] })
    const viaPipe = trace(piped('west'), [port([0, 1, 0], 'minecraft:sand')], run, book(idOnly))
    expect(used(viaPipe.result, '0,1,0')).toBe('create:mixing/clay')
    const closed = trace(piped('west'), [port([0, 1, 0], 'minecraft:sand')], { ...run, '1,1,0': 0 }, book(idOnly))
    expect(at(closed.result, '0,1,0')?.notes[0]).toContain('液体の材料（minecraft:water）がベイスンに届かないので')
    const reversed = trace(piped('east'), [port([0, 1, 0], 'minecraft:sand')], run, book(idOnly))
    expect(at(reversed.result, '0,1,0')?.notes[0]).toContain('届かない（管の先にはあるが、ポンプがスパウトと逆の向きに押す）ので')
    const tagOnly = recipe('create:mixing/mud', 'mixing', 'minecraft:sand', 'minecraft:mud', { fluidTags: ['c:milk'] })
    const noMilk = trace(piped('west'), [port([0, 1, 0], 'minecraft:sand')], run, book(tagOnly))
    expect(at(noMilk.result, '0,1,0')?.notes[0]).toContain('液体の材料（#c:milk）')

    // 管が設計図の外へ続くなら、外から入るとみなす
    const edge = basinRig(null).place([1, 1, 0], 'create:fluid_pipe', {
      west: 'true',
      east: 'false',
      north: 'true',
      south: 'false',
      up: 'false',
      down: 'false',
    })
    const outside = trace(edge, [port([0, 1, 0], 'minecraft:sand')], speeds, book(idOnly))
    expect(used(outside.result, '0,1,0')).toBe('create:mixing/clay')
    expect(messages(outside.log)).toContain('ベイスンの管が設計図の外へ続くので、レシピ create:mixing/clay の液体の材料は、外から入り続けるとした')
  })

  it('[TP-BURNER-FED] デプロイヤーが手に持つ燃料と、デプロイヤーに届く燃料で、くすぶるバーナーが熱くなる', () => {
    const heated = { ...recipe('create:mixing/glass', 'mixing', 'minecraft:sand', 'minecraft:glass'), heat: 'heated' as const }
    const cake = { ...heated, id: 'create:mixing/cake', heat: 'superheated' as const }
    const hand = (item: string, more: Record<string, NbtTag> = {}) =>
      nbt.compound({ Mode: nbt.string('USE'), Powered: nbt.byte(0), HeldItem: nbt.compound({ id: nbt.string(item), Count: nbt.byte(1) }), ...more })
    // 東から西を向いたデプロイヤー (2,0,0) が、バーナー (0,0,0) に手の物を使う
    const run = (be: NbtCompound, r: ProcessingRecipe, o: { blaze?: string; burnerBe?: NbtCompound; rpm?: number; ports?: VirtualPort[]; facing?: string; tags?: Record<string, string[]> } = {}) => {
      const fx = basinRig(burner(o.blaze ?? 'smouldering', o.burnerBe)).place([2, 0, 0], 'create:deployer', { facing: o.facing ?? 'west', axis_along_first: 'false' }, be)
      return trace(fx, [port([0, 1, 0], 'minecraft:sand'), ...(o.ports ?? [])], { ...speeds, '2,0,0': o.rpm ?? 16 }, { ...book(r), itemTags: o.tags ?? {} })
    }
    const coal = run(hand('minecraft:coal'), heated)
    expect(used(coal.result, '0,1,0')).toBe(heated.id)
    expect(messages(coal.log)).toContain('デプロイヤーの手の minecraft:coal は燃料になり、なくならないとした')
    expect(messages(coal.log)).toContain('ベイスンの下のブレイズバーナーに、燃料を入れ続けるとした')
    expect(used(run(hand('minecraft:coal'), cake).result, '0,1,0')).toBeUndefined()
    expect(used(run(hand('create:blaze_cake'), cake).result, '0,1,0')).toBe(cake.id)
    expect(used(run(hand('a:fuel'), cake, { tags: { 'create:blaze_burner_fuel/special': ['a:fuel'] } }).result, '0,1,0')).toBe(cake.id)
    // 止まっている・叩く設定・信号・手が空・向きが違う・ブレイズがいない・燃料の切れないバーナー
    expect(used(run(hand('minecraft:coal'), heated, { rpm: 0 }).result, '0,1,0')).toBeUndefined()
    expect(used(run(hand('minecraft:coal', { Mode: nbt.string('PUNCH') }), heated).result, '0,1,0')).toBeUndefined()
    expect(used(run(hand('minecraft:coal', { Powered: nbt.byte(1) }), heated).result, '0,1,0')).toBeUndefined()
    expect(used(run(hand('minecraft:air'), heated).result, '0,1,0')).toBeUndefined()
    expect(used(run(hand('minecraft:coal'), heated, { facing: 'east' }).result, '0,1,0')).toBeUndefined()
    expect(used(run(hand('minecraft:coal'), heated, { blaze: 'none' }).result, '0,1,0')).toBeUndefined()
    expect(used(run(hand('create:blaze_cake'), cake, { blaze: 'kindled', burnerBe: fuel(0, true) }).result, '0,1,0')).toBeUndefined()
    // 保存した燃料の方が強ければ、そのまま
    expect(used(run(hand('minecraft:coal'), cake, { blaze: 'seething', burnerBe: fuel(2) }).result, '0,1,0')).toBe(cake.id)
    // 手は空で、物の入口から届く。強い燃料が1つでも届けば、強く熱する
    const empty = hand('minecraft:air')
    expect(used(run(empty, heated, { ports: [port([2, 0, 0], 'minecraft:coal')] }).result, '0,1,0')).toBe(heated.id)
    for (const items of [
      ['minecraft:coal', 'create:blaze_cake'],
      ['create:blaze_cake', 'minecraft:coal'],
    ]) {
      expect(used(run(empty, cake, { ports: items.map((i) => port([2, 0, 0], i)) }).result, '0,1,0')).toBe(cake.id)
    }
    // 扇風機の風は、燃料の入るバーナーで焼く風になる
    const fan = blueprintFixture({ size: [4, 1, 3] }).place([0, 0, 0], 'create:encased_fan', { facing: 'east' }).place([1, 0, 0], 'create:blaze_burner', { blaze: 'smouldering', facing: 'north' })
    const kinds = (fed: 'kindled' | null) => [...findFanCurrents(fan.toBlueprint(), () => 64, undefined, () => fed).fuelAssumedBurners]
    expect(kinds('kindled')).toEqual([[1, 0, 0]])
    expect(kinds(null)).toEqual([])
  })

  it('[TP-BASIN-FILTER] ベイスンのフィルターに、できる物が合わなければ止まる', () => {
    const glass = recipe('create:mixing/glass', 'mixing', 'minecraft:sand', 'minecraft:glass')
    const filter = (id: string) => nbt.compound({ Filter: nbt.compound({ id: nbt.string(id), Count: nbt.byte(1) }) })
    const wrong = trace(basinRig(null, filter('minecraft:dirt')), [port([0, 1, 0], 'minecraft:sand')], speeds, book(glass))
    expect(at(wrong.result, '0,1,0')?.notes).toContain(
      'レシピ create:mixing/glass のできる物 minecraft:glass がベイスンのフィルターに合わないので、処理せず、物はここで止まる',
    )
    const right = trace(basinRig(null, filter('minecraft:glass')), [port([0, 1, 0], 'minecraft:sand')], speeds, book(glass))
    expect(used(right.result, '0,1,0')).toBe('create:mixing/glass')
    // できる物がないレシピは、フィルターを見ない（できる物がないので止まる）
    const empty = { ...glass, results: [] }
    const nothing = trace(basinRig(null, filter('minecraft:dirt')), [port([0, 1, 0], 'minecraft:sand')], speeds, book(empty))
    expect(at(nothing.result, '0,1,0')?.notes).toContain('レシピ create:mixing/glass にできる物がないので、物はここで止まる')
  })
})

describe('粉砕ホイールの組と向き', () => {
  /** (1,1,0) の中心の東西のホイール（軸 Z）と、真下のチェスト */
  function crusherRig(axisA = 'z', axisB = 'z', facing = 'down'): BlueprintFixture {
    return blueprintFixture({ size: [3, 3, 1] })
      .place([0, 1, 0], 'create:crushing_wheel', { axis: axisA })
      .place([1, 1, 0], 'create:crushing_wheel_controller', { facing, valid: 'true' })
      .place([2, 1, 0], 'create:crushing_wheel', { axis: axisB })
      .place([1, 0, 0], 'minecraft:chest', {}, nbt.compound({ Items: nbt.list('compound') }))
  }
  const ore = recipe('create:crushing/ore', 'crushing', 'minecraft:iron_ore', 'create:crushed_raw_iron')
  const wheat = recipe('create:milling/wheat', 'milling', 'minecraft:wheat', 'create:wheat_flour')

  it('[TP-CRUSHING-PAIR] 2つの軸が同じで、どちらも回り、逆向きのときだけ処理する', () => {
    const bp = crusherRig().toBlueprint()
    const rpm = (a: number, b: number) => (p: Vec3) => (p[0] === 0 ? a : p[0] === 2 ? b : 0)
    expect(crushingSetup(bp, [1, 1, 0], rpm(-64, 32))).toEqual({ valid: true, facing: 'down', rpm: 32, pairs: 1 })
    expect(crushingSetup(bp, [1, 1, 0], rpm(64, 64))).toEqual({
      valid: false,
      reason: '2つの粉砕ホイールが同じ向きに回っていて処理しないので、物はここで止まる（逆向きに回す）',
    })
    expect(crushingSetup(bp, [1, 1, 0], rpm(0, 64))).toEqual({ valid: false, reason: '粉砕ホイールが止まっているので、物はここで止まる' })
    expect(crushingSetup(crusherRig('z', 'y').toBlueprint(), [1, 1, 0], rpm(-64, 64))).toMatchObject({ valid: false, reason: expect.stringContaining('軸がそろっていなくて') })
    // ホイールの軸が並ぶ向きと同じなら組にならない
    expect(crushingSetup(crusherRig('x', 'x').toBlueprint(), [1, 1, 0], rpm(-64, 64))).toMatchObject({ valid: false, reason: expect.stringContaining('軸がそろっていなくて') })
    // 軸の読めないホイールはないものとする
    expect(crushingSetup(crusherRig('?', 'z').toBlueprint(), [1, 1, 0], rpm(-64, 64))).toEqual({
      valid: false,
      reason: '両側に粉砕ホイールがなくて処理しないので、物はここで止まる',
    })
  })

  it('[TP-CRUSHING-FACING] 向きは回る向きから決める：軸 Z で西のホイールが負なら下、正なら上。軸 X で北のホイールが正なら下', () => {
    const z = crusherRig().toBlueprint()
    expect(crushingSetup(z, [1, 1, 0], (p) => (p[0] === 0 ? -16 : 16))).toMatchObject({ facing: 'down' })
    expect(crushingSetup(z, [1, 1, 0], (p) => (p[0] === 0 ? 16 : -16))).toMatchObject({ facing: 'up' })
    const x = blueprintFixture()
      .place([0, 0, 0], 'create:crushing_wheel', { axis: 'x' })
      .place([0, 0, 2], 'create:crushing_wheel', { axis: 'x' })
      .toBlueprint()
    expect(crushingSetup(x, [0, 0, 1], (p) => (p[2] === 0 ? 16 : -16))).toMatchObject({ facing: 'down' })
    // 上下に重ねたホイール（軸 X）は横向き
    const stacked = blueprintFixture()
      .place([0, 0, 0], 'create:crushing_wheel', { axis: 'x' })
      .place([0, 2, 0], 'create:crushing_wheel', { axis: 'x' })
      .toBlueprint()
    expect(crushingSetup(stacked, [0, 1, 0], (p) => (p[1] === 0 ? 16 : -16))).toMatchObject({ facing: 'south' })
    expect(crushingSetup(stacked, [0, 1, 0], (p) => (p[1] === 0 ? -16 : 16))).toMatchObject({ facing: 'north' })
  })

  it('[TP-CRUSHING-FACING][TP-CRUSHING-PAIR] 物の通り道：外向きに回すと上へはじき返して止まり、同じ向きなら止まる。保存した向きと違えば決めた向きを使う', () => {
    const outward = trace(crusherRig(), [port([1, 1, 0], 'minecraft:iron_ore')], { '0,1,0': 64, '2,1,0': -64 }, book(ore))
    expect(at(outward.result, '1,1,0')?.notes).toContain('粉砕ホイールが外向きに回っていて、物を上へはじき返すので、物はここで止まる（内向きに回す）')
    expect(at(outward.result, '1,0,0')).toBeUndefined()
    const same = trace(crusherRig(), [port([1, 1, 0], 'minecraft:iron_ore')], { '0,1,0': 64, '2,1,0': 64 }, book(ore))
    expect(at(same.result, '1,1,0')?.notes[0]).toContain('同じ向きに回っていて')
    const saved = trace(crusherRig('z', 'z', 'up'), [port([1, 1, 0], 'minecraft:iron_ore')], { '0,1,0': -64, '2,1,0': 64 }, book(ore))
    expect(at(saved.result, '1,1,0')?.notes).toContain('保存した向き（up）ではなく、ホイールの回る向きから決めた向き（down）を使った')
    expect(used(saved.result, '1,1,0')).toBe('create:crushing/ore')
  })

  it('[TP-CRUSHING-PAIR] 組が2つあれば、最初の組で向きを決めて仮定に載せる', () => {
    // 東西と南北の両方に、軸 Y の組がある（どちらの組も横向き）
    const two = blueprintFixture({ size: [3, 3, 3] })
      .place([0, 1, 1], 'create:crushing_wheel', { axis: 'y' })
      .place([2, 1, 1], 'create:crushing_wheel', { axis: 'y' })
      .place([1, 1, 0], 'create:crushing_wheel', { axis: 'y' })
      .place([1, 1, 2], 'create:crushing_wheel', { axis: 'y' })
      .place([1, 1, 1], 'create:crushing_wheel_controller', { facing: 'north' })
    const { log } = trace(two, [port([1, 1, 1], 'minecraft:iron_ore')], { '0,1,1': 16, '2,1,1': -16, '1,1,0': 16, '1,1,2': -16 }, book(ore))
    expect(messages(log)).toContain('粉砕ホイールの組が 2 つあるので、最初の組で向きを決めた')
    expect(messages(log)).toContain('横向きの粉砕ホイール（ベルトの上の粉砕）は扱わないので、物はここで止まるとした')
  })

  it('[TP-CRUSHING-MILLING] 粉砕のレシピがなければ石臼のレシピを使う', () => {
    const { result } = trace(crusherRig(), [port([1, 1, 0], 'minecraft:wheat')], { '0,1,0': -64, '2,1,0': 64 }, book(ore, wheat))
    expect(used(result, '1,1,0')).toBe('create:milling/wheat')
    expect(at(result, '1,1,0')?.recipes[0]?.type).toBe('milling')
    const crushing = trace(crusherRig(), [port([1, 1, 0], 'minecraft:iron_ore')], { '0,1,0': -64, '2,1,0': 64 }, book(ore, wheat))
    expect(used(crushing.result, '1,1,0')).toBe('create:crushing/ore')
    // どちらもなければ粉砕のレシピがないとする
    const none = trace(crusherRig(), [port([1, 1, 0], 'minecraft:stone')], { '0,1,0': -64, '2,1,0': 64 }, book(ore, wheat))
    expect(at(none.result, '1,1,0')?.machine).toBe('crushing')
  })
})
