import { describe, expect, it } from 'vitest'
import { blueprintFixture } from '../../../tests/fixtures/blueprintFixture'
import type { Blueprint } from '../../domain/blueprint'
import { nbt } from '../../domain/nbt'
import type { Vec3 } from '../../domain/vec3'
import type { ProcessingRecipe } from '../../io/modpack/recipes'
import {
  blockedReasonsText,
  canBeFilled,
  drainedAmount,
  drainHasOutlet,
  drainOutlet,
  DROPLETS_PER_MB,
  emptyItem,
  fillItem,
  FLUID_PROCESS_PER_MINUTE,
  fluidAccepts,
  fluidAmountText,
  fluidUnitOf,
  DEFAULT_FLUID_RANGES,
  pipedRate,

  requiredFluidAmount,
  spoutFluid,
  stillFluid,
  tankFluid,
  type SpoutFluid,
} from './spoutDrain'
import type { CauldronRule } from './createVersion'
import { transferPerTick } from './pipePressure'

const filling = (fluids: string[], fluidTags: string[]): ProcessingRecipe => ({
  id: 'x:filling',
  type: 'create:filling',
  items: ['minecraft:glass_bottle'],
  tags: [],
  duration: 0,
  results: [],
  fluids,
  fluidTags,
})

/** 何も見つからないときの結果 */
const NOTHING: SpoutFluid = { fluid: null, from: 'unknown', amount: null, candidates: [], blocked: [], reasons: [], offEdge: false, assumedPumps: [], pumpRange: 16, sources: {}, supply: {}, variants: {}, unknownFilters: [], pipeNotes: [] }
const WEST_PUMP = { facing: 'west', waterlogged: 'false' }
const glassX = { axis: 'x', waterlogged: 'false' }

describe('スパウトの液体（#235）', () => {
  it('[TP-SPOUT-FLUID] 生データのタンク：1.18 の FluidName、1.21 の id、ベイスンの InputTanks。空なら null。流れる液体は水源の ID にする', () => {
    const tanks = (key: string, content: Record<string, ReturnType<typeof nbt.string>>) =>
      nbt.compound({ [key]: nbt.list('compound', [nbt.compound({ TankContent: nbt.compound(content) })]) })
    expect(tankFluid(tanks('Tanks', { FluidName: nbt.string('minecraft:water') }))).toBe('minecraft:water')
    expect(tankFluid(tanks('Tanks', { FluidName: nbt.string('minecraft:empty') }))).toBeNull()
    expect(tankFluid(tanks('Tanks', { id: nbt.string('create:honey') }))).toBe('create:honey')
    expect(tankFluid(tanks('InputTanks', { id: nbt.string('minecraft:flowing_lava') }))).toBe('minecraft:lava')
    expect(tankFluid(nbt.compound({ TankContent: nbt.compound({ FluidName: nbt.string('minecraft:lava') }) }))).toBe('minecraft:lava')
    expect(tankFluid(null)).toBeNull()
    // Fabric（Create Astral で保存した形）：TankContent の Variant.fluid。量は droplet
    const fabric = (fluid: string) =>
      nbt.compound({ Variant: nbt.compound({ fluid: nbt.string(fluid) }), Capacity: nbt.long(81000n), Amount: nbt.long(81000n) })
    expect(tankFluid(nbt.compound({ Tanks: nbt.list('compound', [nbt.compound({ TankContent: fabric('create:honey') })]) }))).toBe('create:honey')
    expect(tankFluid(nbt.compound({ TankContent: fabric('minecraft:water') }))).toBe('minecraft:water')
    expect(tankFluid(nbt.compound({ TankContent: fabric('minecraft:empty') }))).toBeNull()
    expect(tankFluid(nbt.compound({ Tanks: nbt.list('string', [nbt.string('x')]) }))).toBeNull()
    expect(stillFluid('minecraft:flowing_water')).toBe('minecraft:water')
    // Fabric の milk-lib の牛乳は、水源が still_milk（#284）
    expect(stillFluid('milk:flowing_milk')).toBe('milk:still_milk')
    expect(stillFluid('milk:still_milk')).toBe('milk:still_milk')
    expect(stillFluid('create:honey')).toBe('create:honey')
  })

  it('[TP-SPOUT-FLUID] 管の口の先：水浸しのブロック、溶岩入りの大釜、液体タンク（まとめ役が中身を持つ）。口がつながらない管はたどらない', () => {
    const pipeUp = { north: 'false', south: 'false', east: 'false', west: 'false', up: 'true', down: 'true', waterlogged: 'false' }
    // スパウト (0,0,0) ← 下へ押すポンプ (0,1,0) ← 管 (0,2,0) ← 出どころ (0,3,0)
    const fx = blueprintFixture({ size: [3, 4, 1] })
      .place([0, 0, 0], 'create:spout')
      .place([0, 1, 0], 'create:mechanical_pump', { facing: 'down', waterlogged: 'false' })
      .place([0, 2, 0], 'create:fluid_pipe', pipeUp)
      .place([0, 3, 0], 'minecraft:oak_slab', { type: 'bottom', waterlogged: 'true' })
    expect(spoutFluid(fx.toBlueprint(), [0, 0, 0])).toEqual({
      ...NOTHING,
      fluid: 'minecraft:water',
      from: 'pipe',
      candidates: ['minecraft:water'],
      assumedPumps: [[0, 1, 0]],
      sources: { 'minecraft:water': [{ pos: [0, 2, 0], dir: 'up' }] },
      supply: { 'minecraft:water': null },
    })
    fx.place([0, 3, 0], 'minecraft:lava_cauldron')
    expect(spoutFluid(fx.toBlueprint(), [0, 0, 0]).fluid).toBe('minecraft:lava')
    fx.place([0, 3, 0], 'create:fluid_tank', { top: 'true', bottom: 'true', shape: 'window' }, nbt.compound({ Controller: nbt.intArray([1, 3, 0]) }))
      .place([1, 3, 0], 'create:fluid_tank', { top: 'true', bottom: 'true', shape: 'window' }, nbt.compound({ TankContent: nbt.compound({ id: nbt.string('create:chocolate') }) }))
    expect(spoutFluid(fx.toBlueprint(), [0, 0, 0]).fluid).toBe('create:chocolate')
    fx.place([0, 3, 0], 'create:fluid_tank', { top: 'true', bottom: 'true', shape: 'window' }, nbt.compound({ TankContent: nbt.compound({ id: nbt.string('create:tea') }) }))
    expect(spoutFluid(fx.toBlueprint(), [0, 0, 0]).fluid).toBe('create:tea')
    fx.place([0, 3, 0], 'minecraft:water_cauldron', { level: '3' })
    expect(spoutFluid(fx.toBlueprint(), [0, 0, 0]).fluid).toBe('minecraft:water')
    // 満杯でない水の大釜は、0.5.1-f までだけ吸える。蜂の巣は、蜜がたまっているときだけハチミツを出す
    const from = (id: string, props: Record<string, string>, dataVersion: number, cauldrons?: CauldronRule) => {
      const f = blueprintFixture({ size: [1, 4, 1], dataVersion }).place([0, 0, 0], 'create:spout').place([0, 1, 0], 'create:mechanical_pump', { facing: 'down' })
      f.place([0, 2, 0], 'create:fluid_pipe', { up: 'true', down: 'true' }).place([0, 3, 0], id, props)
      return spoutFluid(f.toBlueprint(), [0, 0, 0], undefined, undefined, undefined, undefined, cauldrons && { cauldrons }).fluid
    }
    expect(from('minecraft:water_cauldron', { level: '2' }, 2975, 'full')).toBeNull()
    expect(from('minecraft:water_cauldron', { level: '3' }, 2975, 'full')).toBe('minecraft:water')
    expect(from('minecraft:water_cauldron', { level: '2' }, 3955)).toBeNull()
    expect(from('minecraft:water_cauldron', { level: '3' }, 3955)).toBe('minecraft:water')
    expect(from('minecraft:water_cauldron', { level: '2' }, 2975)).toBe('minecraft:water')
    expect(from('minecraft:beehive', { facing: 'south', honey_level: '5' }, 3955)).toBe('create:honey')
    expect(from('minecraft:beehive', { facing: 'south', honey_level: '4' }, 3955)).toBeNull()
    // 液体のない Create のブロック、鍾乳石のない空の大釜、上に液体のない鍾乳石は、液体の出どころでない
    for (const [id, above] of [
      ['create:shaft', null],
      ['minecraft:cauldron', null],
      ['minecraft:cauldron', 'minecraft:pointed_dripstone'],
    ] as const) {
      const f = blueprintFixture({ size: [1, 5, 1] })
        .place([0, 0, 0], 'create:spout')
        .place([0, 1, 0], 'create:fluid_valve', { facing: 'north', axis_along_first: 'true', enabled: 'true', waterlogged: 'false' })
        .place([0, 2, 0], id, id === 'create:shaft' ? { axis: 'y', waterlogged: 'false' } : {})
      if (above) f.place([0, 3, 0], above, { vertical_direction: 'down', thickness: 'tip', waterlogged: 'false' })
      expect(spoutFluid(f.toBlueprint(), [0, 0, 0]).fluid).toBeNull()
    }
    // 向きのないポンプ、横向きのガラスの管は、上下につながらない
    fx.place([0, 1, 0], 'create:mechanical_pump', {})
    expect(spoutFluid(fx.toBlueprint(), [0, 0, 0]).fluid).toBeNull()
    fx.place([0, 1, 0], 'create:glass_fluid_pipe', glassX)
    expect(spoutFluid(fx.toBlueprint(), [0, 0, 0])).toEqual(NOTHING)
  })

  it('[TP-SPOUT] 液体のタグ：minecraft:water・lava はその液体、ほかはタグの名前の最後が液体の名前と同じなら合う', () => {
    expect(fluidAccepts(filling(['minecraft:water'], []), 'minecraft:flowing_water')).toBe(true)
    expect(fluidAccepts(filling([], ['minecraft:water']), 'minecraft:water')).toBe(true)
    expect(fluidAccepts(filling([], ['minecraft:water']), 'minecraft:lava')).toBe(false)
    expect(fluidAccepts(filling([], ['forge:honey']), 'create:honey')).toBe(true)
    expect(fluidAccepts(filling([], ['c:fluids/tea']), 'create:tea')).toBe(true)
    expect(fluidAccepts(filling([], ['c:honey']), 'create:chocolate')).toBe(false)
    // milk-lib の牛乳（still_milk）は、タグのファイルがなくても c:milk に合う（#284）
    expect(fluidAccepts(filling([], ['c:milk']), 'milk:flowing_milk')).toBe(true)
    // 液体の材料を持たないレシピには合わない
    const { fluids: _f, fluidTags: _t, ...plain } = filling([], [])
    expect(fluidAccepts(plain, 'minecraft:water')).toBe(false)
  })

  it('[TP-SPOUT] 液体のタグ：Modpack の液体のタグのファイルがあれば、その中身で照らす（#284）', () => {
    const book = {
      recipes: [],
      scriptsChangeRecipes: false,
      itemTags: {},
      fluidTags: {
        'c:milk': ['milk:flowing_milk', 'milk:still_milk'],
        'c:honey': ['create:flowing_honey', 'create:honey', 'tconstruct:honey'],
        // Fabric の Create は、ハチミツとチョコレートを minecraft:water のタグに入れる
        'minecraft:water': ['create:flowing_honey', 'create:honey', 'create:chocolate'],
      },
    }
    expect(fluidAccepts(filling([], ['c:milk']), 'milk:still_milk', book)).toBe(true)
    expect(fluidAccepts(filling([], ['c:honey']), 'tconstruct:honey', book)).toBe(true)
    expect(fluidAccepts(filling([], ['c:honey']), 'create:chocolate', book)).toBe(false)
    // 本体の jar がなくても、minecraft:water のタグに水は入る
    expect(fluidAccepts(filling([], ['minecraft:water']), 'minecraft:water', book)).toBe(true)
    expect(fluidAccepts(filling([], ['minecraft:water']), 'create:honey', book)).toBe(true)
    expect(fluidAccepts(filling([], ['minecraft:water']), 'minecraft:lava', book)).toBe(false)
    // ファイルのないタグは、名前の最後で照らす
    expect(fluidAccepts(filling([], ['c:tea']), 'create:tea', book)).toBe(true)
    expect(fluidAccepts(filling([], ['minecraft:lava']), 'minecraft:lava', book)).toBe(true)
  })

  it('[TP-SPOUT-BUCKET] バケツは液体のバケツの表、ガラス瓶は水とお茶（#284）', () => {
    const bucket = (fluid: string) => fillItem('minecraft:bucket', fluid, null)
    expect(bucket('milk:flowing_milk')?.recipe.results[0]?.item).toBe('minecraft:milk_bucket')
    expect(bucket('minecraft:milk')?.recipe.results[0]?.item).toBe('minecraft:milk_bucket')
    expect(bucket('create:honey')).toMatchObject({ recipe: { results: [{ item: 'create:honey_bucket' }] }, assumption: null })
    expect(bucket('create:chocolate')).toMatchObject({ recipe: { results: [{ item: 'create:chocolate_bucket' }] }, assumption: null })
    expect(bucket('minecraft:lava')?.assumption).toBeNull()
    expect(bucket('x:oil')?.assumption).toBe('x:oil のバケツを x:oil_bucket とした')
    const tea = fillItem('minecraft:glass_bottle', 'create:tea', null)
    expect(tea?.recipe).toMatchObject({ id: 'Create の決まり（瓶にお茶を入れる）', results: [{ item: 'create:builders_tea' }] })
    expect(fillItem('minecraft:glass_bottle', 'create:honey', null)).toBeNull()
  })

  it('[TP-SPOUT][TP-ITEM-DRAIN] Create の決まり：バケツ・ガラス瓶に入れる、ポーション・液体のバケツから抜く。粉雪のバケツは抜かない', () => {
    expect(fillItem('minecraft:bucket', 'minecraft:water', null)?.recipe.results[0]?.item).toBe('minecraft:water_bucket')
    expect(fillItem('minecraft:glass_bottle', 'minecraft:lava', null)).toBeNull()
    expect(fillItem('minecraft:stone', 'minecraft:water', null)).toBeNull()
    expect(emptyItem('minecraft:lingering_potion', null)?.recipe.results[0]?.item).toBe('minecraft:glass_bottle')
    expect(emptyItem('minecraft:lava_bucket', null)?.recipe.results[0]?.item).toBe('minecraft:bucket')
    expect(emptyItem('minecraft:powder_snow_bucket', null)).toBeNull()
    expect(emptyItem('minecraft:bucket', null)).toBeNull()
  })

  it('[TP-SPOUT] 合うレシピが2つ以上なら ID の名前順で最初のものを使い、仮定に載せる', () => {
    const book = {
      recipes: [
        { ...filling(['minecraft:water'], []), id: 'b:x', results: [{ item: 'b:out', count: 1, chance: 1 }] },
        { ...filling(['minecraft:water'], []), id: 'a:x', results: [{ item: 'a:out', count: 1, chance: 1 }] },
        { ...filling(['minecraft:water'], []), id: 'c:x', results: [{ item: 'c:out', count: 1, chance: 1 }] },
      ],
      scriptsChangeRecipes: false,
      itemTags: {},
    }
    const p = fillItem('minecraft:glass_bottle', 'minecraft:water', book)
    expect(p?.recipe.id).toBe('a:x')
    expect(p?.assumption).toBe('スパウトの材料 minecraft:glass_bottle に合うレシピが 3 つあるので、ID の名前順で最初の a:x を使った')
  })

  it('[TP-SPOUT][TP-RECIPE-ORDER] Modpack に順を決める値があっても、できる物が違えばスパウトの順は分からない。同じなら、ゲームがレシピを探す順', () => {
    const order = { minecraft: '1.18.2', kubejs: false, files: 10 }
    const make = (id: string, out: string) => ({ ...filling(['minecraft:water'], []), id, results: [{ item: out, count: 1, chance: 1 }] })
    const differ = { recipes: [make('b:x', 'b:out'), make('a:x', 'a:out')], scriptsChangeRecipes: false, itemTags: {}, order }
    expect(fillItem('minecraft:glass_bottle', 'minecraft:water', differ)?.assumption).toBe(
      'スパウトの材料 minecraft:glass_bottle に合うレシピが 2 つあるので、ID の名前順で最初の a:x を使った（ゲームが探す順が分からない：スパウトは、できる物の翻訳キーの順に並べ直して探すが、翻訳キーはブロックか物かで変わるので分からない）',
    )
    // 表の大きさ 16 では b:x（入れ物 6）が a:x（7）より先
    const same = { ...differ, recipes: [make('a:x', 'x:out'), make('b:x', 'x:out')] }
    expect(fillItem('minecraft:glass_bottle', 'minecraft:water', same)?.recipe.id).toBe('b:x')
    const emptying = (id: string) => ({ ...make(id, 'minecraft:bucket'), type: 'create:emptying', items: ['x:full'] })
    const drain = emptyItem('x:full', { ...differ, recipes: [emptying('a:x'), emptying('b:x')] })
    expect(drain?.recipe.id).toBe('b:x')
    expect(drain?.assumption).toBe('アイテムドレインの材料 x:full に合うレシピが 2 つあるので、ゲームがレシピを探す順で最初の b:x を使った')
  })
})

describe('液体のバルブ（#284）', () => {
  it('[TP-SPOUT-VALVE] 管の軸は facing の軸を除いた2つのうち、axis_along_first=false なら1つ目、true なら2つ目', () => {
    /** スパウト (1,1,1) から dir の向きに、スパウトへ押すポンプ、バルブ、水の水源 */
    const line = (dir: 'east' | 'up' | 'south', props: Record<string, string>) => {
      const v: Vec3 = dir === 'east' ? [1, 0, 0] : dir === 'up' ? [0, 1, 0] : [0, 0, 1]
      const at = (n: number): Vec3 => [1 + v[0] * n, 1 + v[1] * n, 1 + v[2] * n]
      const back = dir === 'east' ? 'west' : dir === 'up' ? 'down' : 'north'
      return spoutFluid(
        blueprintFixture({ size: [5, 5, 5] })
          .place([1, 1, 1], 'create:spout')
          .place(at(1), 'create:mechanical_pump', { facing: back, waterlogged: 'false' })
          .place(at(2), 'create:fluid_valve', { waterlogged: 'false', enabled: 'true', ...props })
          .place(at(3), 'minecraft:water', { level: '0' })
          .toBlueprint(),
        [1, 1, 1],
      ).fluid
    }
    // 東へ：facing=north は false で x 軸の管
    expect(line('east', { facing: 'north', axis_along_first: 'false' })).toBe('minecraft:water')
    expect(line('east', { facing: 'north', axis_along_first: 'true' })).toBeNull()
    // 上へ：facing=north は true で y 軸の管
    expect(line('up', { facing: 'north', axis_along_first: 'true' })).toBe('minecraft:water')
    expect(line('up', { facing: 'north', axis_along_first: 'false' })).toBeNull()
    // facing=up（y）：false で x、true で z。facing の軸（y）は管にならない
    expect(line('east', { facing: 'up', axis_along_first: 'false' })).toBe('minecraft:water')
    expect(line('south', { facing: 'up', axis_along_first: 'true' })).toBe('minecraft:water')
    expect(line('up', { facing: 'up', axis_along_first: 'false' })).toBeNull()
    expect(line('up', { facing: 'up', axis_along_first: 'true' })).toBeNull()
    // 向きのないバルブはつながらない
    expect(line('east', { axis_along_first: 'false' })).toBeNull()
  })

  it('[TP-SPOUT-VALVE] 回転数が正なら開き、負なら閉じる。0 と回転数が分からないときは、保存された状態（針の Value、なければ enabled）', () => {
    // スパウト (1,1,1) ← ポンプ (2,1,1) ← バルブ (3,1,1) ← 水の水源 (4,1,1)。ポンプは回転数が 0 でなければ回る
    const bp = (enabled: string, facing = 'north', pointer?: number) =>
      blueprintFixture({ size: [5, 2, 2] })
        .place([1, 1, 1], 'create:spout')
        .place([2, 1, 1], 'create:mechanical_pump', WEST_PUMP)
        .place(
          [3, 1, 1],
          'create:fluid_valve',
          { facing, axis_along_first: 'false', enabled, waterlogged: 'false' },
          pointer === undefined ? undefined : nbt.compound({ Pointer: nbt.compound({ Speed: nbt.float(0), Target: nbt.float(0), Value: nbt.float(pointer) }) }),
        )
        .place([4, 1, 1], 'minecraft:water', { level: '0' })
        .toBlueprint()
    /** バルブ (3,1,1) だけ valve RPM、ポンプは 32 RPM */
    const speeds = (valve: number | null) => (p: Vec3) => (p[0] === 3 ? valve : 32)
    expect(spoutFluid(bp('true'), [1, 1, 1]).fluid).toBe('minecraft:water')
    expect(spoutFluid(bp('false'), [1, 1, 1]).fluid).toBeNull()
    expect(spoutFluid(bp('false'), [1, 1, 1], speeds(16)).fluid).toBe('minecraft:water')
    expect(spoutFluid(bp('true'), [1, 1, 1], speeds(-16)).fluid).toBeNull()
    expect(spoutFluid(bp('false'), [1, 1, 1], speeds(null)).fluid).toBeNull()
    // 0 RPM では針が止まるので、開いていれば開いたまま、閉じていれば閉じたまま（#305）
    expect(spoutFluid(bp('true'), [1, 1, 1], speeds(0)).fluid).toBe('minecraft:water')
    expect(spoutFluid(bp('false'), [1, 1, 1], speeds(0)).fluid).toBeNull()
    // 生データの針（Pointer の Value）が 1 か 0 なら、それに合わせる。途中の値なら enabled
    expect(spoutFluid(bp('false', 'north', 1), [1, 1, 1], speeds(0)).fluid).toBe('minecraft:water')
    expect(spoutFluid(bp('true', 'north', 0), [1, 1, 1], speeds(0)).fluid).toBeNull()
    expect(spoutFluid(bp('true', 'north', 0.5), [1, 1, 1], speeds(null)).fluid).toBe('minecraft:water')
    expect(spoutFluid(bp('false', 'north', 0.5), [1, 1, 1], speeds(0)).fluid).toBeNull()
    // 回転数があれば、針より回転数（正なら開く）
    expect(spoutFluid(bp('false', 'north', 0), [1, 1, 1], speeds(16)).fluid).toBe('minecraft:water')
    // facing が逆（south）でも回転の軸は同じ z なので、符号は逆にならない。正なら開き、負なら閉じる
    expect(spoutFluid(bp('false', 'south'), [1, 1, 1], speeds(16)).fluid).toBe('minecraft:water')
    expect(spoutFluid(bp('true', 'south'), [1, 1, 1], speeds(-16)).fluid).toBeNull()
  })
})

describe('スパウトの液体の抜け', () => {
  it('管の口の先が、液体を持たないふつうのブロックなら、液体は分からない', () => {
    const bp = blueprintFixture({ size: [2, 2, 1] })
      .place([0, 0, 0], 'create:spout')
      .place([1, 0, 0], 'minecraft:stone')
      .place([0, 1, 0], 'minecraft:oak_planks')
      .toBlueprint()
    expect(spoutFluid(bp, [0, 0, 0])).toEqual(NOTHING)
  })

  it('流れている水（level が 0 でない）は、管の口の先でも鍾乳石の上でも液体の出どころでない', () => {
    const flowing = blueprintFixture({ size: [1, 2, 1] })
      .place([0, 0, 0], 'create:spout')
      .place([0, 1, 0], 'minecraft:water', { level: '3' })
      .toBlueprint()
    expect(spoutFluid(flowing, [0, 0, 0]).fluid).toBeNull()
    const drip = (level: string) =>
      blueprintFixture({ size: [1, 7, 1] })
        .place([0, 0, 0], 'create:spout')
        .place([0, 1, 0], 'create:mechanical_pump', { facing: 'down', waterlogged: 'false' })
        .place([0, 2, 0], 'minecraft:cauldron')
        .place([0, 3, 0], 'minecraft:pointed_dripstone', { vertical_direction: 'down', thickness: 'tip', waterlogged: 'false' })
        .place([0, 4, 0], 'minecraft:stone')
        .place([0, 5, 0], 'minecraft:water', { level })
        .toBlueprint()
    expect(spoutFluid(drip('0'), [0, 0, 0]).fluid).toBe('minecraft:water')
    expect(spoutFluid(drip('2'), [0, 0, 0]).fluid).toBeNull()
  })
})

type Piece = readonly [id: string, props?: Record<string, string>, data?: ReturnType<typeof nbt.compound>]
const PUMP_W: Piece = ['create:mechanical_pump', WEST_PUMP]
const PUMP_E: Piece = ['create:mechanical_pump', { facing: 'east', waterlogged: 'false' }]
const GLASS: Piece = ['create:glass_fluid_pipe', glassX]
const WATER: Piece = ['minecraft:water', { level: '0' }]
const pipes = (n: number): Piece[] => Array.from({ length: n }, () => GLASS)
/** 行き先に 1 tick に届く量（TP-PUMP-FLOW） */
const supplied = (perTick: number, reduced = false, shared = false, full = false) => ({ perTick, reduced, split: shared, shared, full })

/** スパウト (0,0,0) から東へ pieces を並べる（設計図の東の端は最後の piece） */
function row(pieces: readonly Piece[]) {
  const fx = blueprintFixture({ size: [pieces.length + 1, 1, 1] }).place([0, 0, 0], 'create:spout')
  pieces.forEach(([id, props, data], i) => fx.place([i + 1, 0, 0], id, props ?? {}, data))
  return fx.toBlueprint()
}

describe('ポンプ（#284）', () => {
  it('[TP-SPOUT-PUMP] ポンプは facing の面へ押す。スパウトへ押すポンプが回っているときだけ、後ろの液体が届く。回る向きは見ない', () => {
    expect(spoutFluid(row([PUMP_W, WATER]), [0, 0, 0], () => 32)).toEqual({
      ...NOTHING,
      fluid: 'minecraft:water',
      from: 'pipe',
      candidates: ['minecraft:water'],
      // ポンプの後ろの面が出どころの口。32 RPM で 1 tick に 16 mB（TP-PUMP-FLOW）
      sources: { 'minecraft:water': [{ pos: [1, 0, 0], dir: 'east' }] },
      supply: { 'minecraft:water': supplied(16) },
    })
    expect(spoutFluid(row([PUMP_W, WATER]), [0, 0, 0], () => -32)).toMatchObject({ fluid: 'minecraft:water', supply: { 'minecraft:water': supplied(16) } })
    // 逆向き・止まったポンプ・ポンプのない管は、液体を送らない
    expect(spoutFluid(row([PUMP_E, WATER]), [0, 0, 0], () => 32)).toEqual({ ...NOTHING, blocked: ['minecraft:water'], reasons: ['reversed'] })
    expect(spoutFluid(row([PUMP_W, WATER]), [0, 0, 0], () => 0)).toEqual({ ...NOTHING, blocked: ['minecraft:water'], reasons: ['stopped'] })
    expect(spoutFluid(row([GLASS, WATER]), [0, 0, 0])).toEqual({ ...NOTHING, blocked: ['minecraft:water'], reasons: ['no-pump'] })
    // 回転数が分からなければ、回っているとして載せる
    expect(spoutFluid(row([PUMP_W, WATER]), [0, 0, 0]).assumedPumps).toEqual([[1, 0, 0]])
    // 軸の違うポンプにはつながらない
    expect(spoutFluid(row([['create:mechanical_pump', { facing: 'up', waterlogged: 'false' }], WATER]), [0, 0, 0], () => 32)).toEqual(NOTHING)
  })

  it('[TP-SPOUT-PUMP] 生データに Reversed=true が残るポンプは、facing の反対へ押す', () => {
    const reversed = nbt.compound({ Reversed: nbt.byte(1) })
    expect(spoutFluid(row([[PUMP_E[0], PUMP_E[1], reversed], WATER]), [0, 0, 0], () => 32).fluid).toBe('minecraft:water')
    expect(spoutFluid(row([[PUMP_W[0], PUMP_W[1], reversed], WATER]), [0, 0, 0], () => 32).reasons).toEqual(['reversed'])
    expect(spoutFluid(row([[PUMP_W[0], PUMP_W[1], nbt.compound({ Reversed: nbt.byte(0) })], WATER]), [0, 0, 0], () => 32).fluid).toBe('minecraft:water')
  })

  it(`[TP-SPOUT-PUMP] 届くのは、ポンプの前と後ろで別々に ${DEFAULT_FLUID_RANGES.pumpRange} ブロックまで（間の管は 15 ブロックまで）`, () => {
    const fluid = (pieces: Piece[]) => spoutFluid(row(pieces), [0, 0, 0], () => 32)
    // ポンプと出どころの間
    expect(fluid([PUMP_W, ...pipes(15), WATER]).fluid).toBe('minecraft:water')
    expect(fluid([PUMP_W, ...pipes(16), WATER])).toEqual({ ...NOTHING, blocked: ['minecraft:water'], reasons: ['too-far'] })
    // スパウトとポンプの間
    expect(fluid([...pipes(15), PUMP_W, WATER]).fluid).toBe('minecraft:water')
    expect(fluid([...pipes(16), PUMP_W, WATER])).toEqual({ ...NOTHING, blocked: ['minecraft:water'], reasons: ['too-far'] })
    // 向きをそろえたポンプをつなげば、次のポンプからまた届く。逆向きのポンプをはさむと届かない
    expect(fluid([PUMP_W, ...pipes(15), PUMP_W, ...pipes(15), WATER]).fluid).toBe('minecraft:water')
    expect(fluid([PUMP_W, ...pipes(15), PUMP_E, GLASS, PUMP_W, WATER])).toEqual({ ...NOTHING, blocked: ['minecraft:water'], reasons: ['reversed'] })
  })

  it('[TP-SPOUT-PUMP] 届く距離は設定の mechanicalPumpRange（Create Astral は 25。#284）', () => {
    const ranges = { pumpRange: 25, hosePulleyRange: 128 }
    const fluid = (pieces: Piece[]) => spoutFluid(row(pieces), [0, 0, 0], () => 32, undefined, ranges)
    expect(fluid([PUMP_W, ...pipes(24), WATER]).fluid).toBe('minecraft:water')
    const far = fluid([PUMP_W, ...pipes(25), WATER])
    expect(far).toEqual({ ...NOTHING, blocked: ['minecraft:water'], reasons: ['too-far'], pumpRange: 25 })
    expect(blockedReasonsText(far)).toBe('ポンプから 25 ブロックより遠い')
    expect(blockedReasonsText({ ...NOTHING, reasons: ['no-pump', 'stopped', 'reversed'] })).toBe('ポンプがない・ポンプが止まっている・ポンプがスパウトと逆の向きに押す')
  })

  it('[TP-SPOUT-PUMP] 管・ポンプの口が設計図の外へ向けば offEdge。スパウトのそばの端は数えない', () => {
    expect(spoutFluid(row([PUMP_W]), [0, 0, 0], () => 32)).toEqual({ ...NOTHING, offEdge: true })
    expect(spoutFluid(row([PUMP_W, GLASS]), [0, 0, 0], () => 32).offEdge).toBe(true)
    expect(spoutFluid(row([]), [0, 0, 0])).toEqual(NOTHING)
  })

  it('[TP-SPOUT-PUMP] 管が輪になってスパウトに戻っても、ほかの道の方がポンプに近ければその距離でたどり直す', () => {
    const p = (open: string[]) => {
      const props: Record<string, string> = { waterlogged: 'false' }
      for (const d of ['north', 'south', 'east', 'west', 'up', 'down']) props[d] = open.includes(d) ? 'true' : 'false'
      return props
    }
    // 輪：スパウト (0,0,0) → 東 (1,0,0) → 上 (1,1,0) → 西 (0,1,0) → 下のスパウト
    const loop = blueprintFixture({ size: [2, 2, 1] })
      .place([0, 0, 0], 'create:spout')
      .place([1, 0, 0], 'create:fluid_pipe', p(['west', 'up']))
      .place([1, 1, 0], 'create:fluid_pipe', p(['down', 'west']))
      .place([0, 1, 0], 'create:fluid_pipe', p(['east', 'down']))
      .toBlueprint()
    expect(spoutFluid(loop, [0, 0, 0])).toEqual(NOTHING)
    // 道 A：スパウト (0,0,2) ← ポンプ (1,0,2) ← 管 (2..5,0,2) ← 管 C (6,0,2) ← 水 (7,0,2)。C はポンプから 5 ブロック
    // 道 B：スパウト → (0,0,3) → (0,0,4) → (1..5,0,4) → (6,0,4) → 北へ押すポンプ (6,0,3) → C。C はポンプから 1 ブロック（あとで届く）
    const fx = blueprintFixture({ size: [8, 1, 5] })
      .place([0, 0, 2], 'create:spout')
      .place([1, 0, 2], 'create:mechanical_pump', WEST_PUMP)
      .place([6, 0, 2], 'create:fluid_pipe', p(['west', 'south', 'east']))
      .place([7, 0, 2], 'minecraft:water', { level: '0' })
      .place([0, 0, 3], 'create:glass_fluid_pipe', { axis: 'z', waterlogged: 'false' })
      .place([0, 0, 4], 'create:fluid_pipe', p(['north', 'east']))
      .place([6, 0, 4], 'create:fluid_pipe', p(['west', 'north']))
      .place([6, 0, 3], 'create:mechanical_pump', { facing: 'south', waterlogged: 'false' })
    for (let x = 2; x <= 5; x++) fx.place([x, 0, 2], 'create:glass_fluid_pipe', glassX)
    for (let x = 1; x <= 5; x++) fx.place([x, 0, 4], 'create:glass_fluid_pipe', glassX)
    expect(spoutFluid(fx.toBlueprint(), [0, 0, 2], () => 32).candidates).toEqual(['minecraft:water'])
  })

  it('[TP-SPOUT-REFILL] タンクに液体があれば、その液体。回っているポンプが送る液体があれば candidates に出る', () => {
    const tank = nbt.compound({ TankContent: nbt.compound({ id: nbt.string('minecraft:lava') }) })
    const bp = blueprintFixture({ size: [3, 1, 1] })
      .place([0, 0, 0], 'create:spout', {}, tank)
      .place([1, 0, 0], 'create:mechanical_pump', WEST_PUMP)
      .place([2, 0, 0], 'minecraft:water', { level: '0' })
      .toBlueprint()
    expect(spoutFluid(bp, [0, 0, 0], () => 32)).toEqual({
      ...NOTHING,
      fluid: 'minecraft:lava',
      from: 'tank',
      candidates: ['minecraft:water'],
      sources: { 'minecraft:water': [{ pos: [1, 0, 0], dir: 'east' }] },
      supply: { 'minecraft:water': supplied(16) },
    })
    expect(spoutFluid(bp, [0, 0, 0], () => 0)).toEqual({ ...NOTHING, fluid: 'minecraft:lava', from: 'tank', blocked: ['minecraft:water'], reasons: ['stopped'] })
  })
})

describe('ホースプーリー（#284）', () => {
  /** スパウト (0,6,0) ← ポンプ (1,6,0) ← ホースプーリー (2,6,0)。真下に below を上から並べる */
  const pulley = (props: Record<string, string>, data?: ReturnType<typeof nbt.compound>, below: Piece[] = [], rpm: number | null = 32) => {
    const fx = blueprintFixture({ size: [3, 7, 1] })
      .place([0, 6, 0], 'create:spout')
      .place([1, 6, 0], 'create:mechanical_pump', WEST_PUMP)
      .place([2, 6, 0], 'create:hose_pulley', props, data)
    below.forEach(([id, p], i) => fx.place([2, 5 - i, 0], id, p ?? {}))
    return spoutFluid(fx.toBlueprint(), [0, 6, 0], (p) => (p[0] === 2 ? rpm : 32), undefined, ranges).fluid
  }
  let ranges = DEFAULT_FLUID_RANGES
  const NORTH = { facing: 'north', waterlogged: 'false' }

  it('[TP-SPOUT-HOSE-PULLEY] 管は facing の反時計回りの面だけにつながる。真下の空気でない最初のブロックが液体の水源なら、その液体', () => {
    // north の反時計回りは west：ポンプから東へ入る管がつながる
    const air: Piece = ['minecraft:air']
    expect(pulley(NORTH, undefined, [air, ['minecraft:cave_air'], WATER])).toBe('minecraft:water')
    expect(pulley({ facing: 'south', waterlogged: 'false' }, undefined, [WATER])).toBeNull()
    expect(pulley({ waterlogged: 'false' }, undefined, [WATER])).toBeNull()
    // 液体の水源でないブロック、何もない、流れる水では吸わない
    expect(pulley(NORTH, undefined, [air, ['minecraft:stone'], WATER])).toBeNull()
    expect(pulley(NORTH)).toBeNull()
    expect(pulley(NORTH, undefined, [['minecraft:water', { level: '2' }]])).toBeNull()
    expect(pulley(NORTH, undefined, [['minecraft:oak_slab', { type: 'bottom', waterlogged: 'true' }]])).toBe('minecraft:water')
  })

  it('[TP-SPOUT-HOSE-PULLEY] ホースは回転が正のとき下り、負なら上がるので吸わない。止まっていれば、保存した長さの先だけ（#376）', () => {
    const air: Piece = ['minecraft:air']
    const offset = (value: number) => nbt.compound({ Offset: nbt.compound({ Value: nbt.float(value) }) })
    expect(pulley(NORTH, undefined, [WATER], -32)).toBeNull()
    expect(pulley(NORTH, undefined, [WATER], null)).toBe('minecraft:water')
    expect(pulley(NORTH, undefined, [WATER], 0)).toBeNull()
    expect(pulley(NORTH, offset(1.5), [air, WATER], 0)).toBe('minecraft:water')
    expect(pulley(NORTH, offset(1), [air, WATER], 0)).toBeNull()
    expect(pulley(NORTH, offset(3), [air, WATER], 0)).toBeNull()
  })

  it('[TP-SPOUT-HOSE-PULLEY] 真下を見る深さは設定の hosePulleyRange（#284）', () => {
    const air: Piece = ['minecraft:air']
    ranges = { pumpRange: 16, hosePulleyRange: 2 }
    expect(pulley(NORTH, undefined, [air, WATER])).toBe('minecraft:water')
    expect(pulley(NORTH, undefined, [air, air, WATER])).toBeNull()
    ranges = DEFAULT_FLUID_RANGES
    expect(pulley(NORTH, undefined, [air, air, WATER])).toBe('minecraft:water')
  })

  it('[TP-SPOUT-HOSE-PULLEY] 生データの Tank に液体があれば、その液体（1.18 の FluidName、1.21 の Fluid.id か id）', () => {
    expect(pulley(NORTH, nbt.compound({ Tank: nbt.compound({ FluidName: nbt.string('minecraft:lava') }) }))).toBe('minecraft:lava')
    expect(pulley(NORTH, nbt.compound({ Tank: nbt.compound({ Fluid: nbt.compound({ id: nbt.string('create:honey') }) }) }))).toBe('create:honey')
    expect(pulley(NORTH, nbt.compound({ Tank: nbt.compound({ id: nbt.string('minecraft:flowing_lava') }) }))).toBe('minecraft:lava')
    expect(pulley(NORTH, nbt.compound({ Tank: nbt.compound({ FluidName: nbt.string('minecraft:empty') }) }), [WATER])).toBe('minecraft:water')
    expect(pulley(NORTH, nbt.compound({ Tank: nbt.compound({ Variant: nbt.compound({ fluid: nbt.string('minecraft:lava') }) }) }))).toBe('minecraft:lava')
  })
})

describe('鍾乳石の上のブロック（#284）', () => {
  it('[TP-SPOUT-FLUID] 鍾乳石の根もとの上の上が、水・溶岩でないブロックなら出どころでない', () => {
    const bp = blueprintFixture({ size: [1, 6, 1] })
      .place([0, 0, 0], 'create:spout')
      .place([0, 1, 0], 'create:mechanical_pump', { facing: 'down', waterlogged: 'false' })
      .place([0, 2, 0], 'minecraft:cauldron')
      .place([0, 3, 0], 'minecraft:pointed_dripstone', { vertical_direction: 'down', thickness: 'tip', waterlogged: 'false' })
      .place([0, 4, 0], 'minecraft:stone')
      .place([0, 5, 0], 'minecraft:oak_slab', { type: 'bottom', waterlogged: 'true' })
      .toBlueprint()
    expect(spoutFluid(bp, [0, 0, 0], () => 32).fluid).toBeNull()
  })
})

describe('物が止まる所の液体（#282）', () => {
  const pipe = (open: string[]) => {
    const props: Record<string, string> = { waterlogged: 'false' }
    for (const d of ['north', 'south', 'east', 'west', 'up', 'down']) props[d] = open.includes(d) ? 'true' : 'false'
    return props
  }

  it('[TP-JAM-SPOUT] タンクの量（1.18 の Amount、1.21 の amount）と、管から液体を足せるか。生データがあって空なら empty', () => {
    const tank = (content: Record<string, ReturnType<typeof nbt.string> | ReturnType<typeof nbt.int>>) =>
      nbt.compound({ Tanks: nbt.list('compound', [nbt.compound({ TankContent: nbt.compound(content) })]) })
    const fx = blueprintFixture({ size: [2, 2, 1] }).place([0, 0, 0], 'create:spout', {}, tank({ FluidName: nbt.string('minecraft:water'), Amount: nbt.int(500) }))
    expect(spoutFluid(fx.toBlueprint(), [0, 0, 0])).toEqual({ ...NOTHING, fluid: 'minecraft:water', from: 'tank', amount: 500 })
    fx.place([0, 0, 0], 'create:spout', {}, tank({ id: nbt.string('minecraft:lava'), amount: nbt.int(250) }))
      .place([1, 0, 0], 'create:fluid_pipe', pipe(['west', 'up']))
      .place([1, 1, 0], 'minecraft:water', { level: '0' })
    expect(spoutFluid(fx.toBlueprint(), [0, 0, 0])).toMatchObject({ fluid: 'minecraft:lava', from: 'tank', amount: 250 })
    fx.place([0, 0, 0], 'create:spout', {}, tank({ id: nbt.string('minecraft:lava') }))
    expect(spoutFluid(fx.toBlueprint(), [0, 0, 0]).amount).toBeNull()
    const empty = blueprintFixture({ size: [1, 1, 1] }).place([0, 0, 0], 'create:spout', {}, nbt.compound({}))
    expect(spoutFluid(empty.toBlueprint(), [0, 0, 0])).toEqual({ ...NOTHING, from: 'empty' })
  })

  it('[TP-JAM-SPOUT] 液体を入れられる物：バケツ・ガラス瓶と、create:filling のレシピの材料。Modpack がなければ分からない。1回の量はレシピの amount', () => {
    const book = { recipes: [{ ...filling(['minecraft:water'], []), items: ['minecraft:dirt'], fluidAmount: 500 }], scriptsChangeRecipes: false, itemTags: {} }
    expect(canBeFilled('minecraft:bucket', null)).toBe(true)
    expect(canBeFilled('minecraft:glass_bottle', null)).toBe(true)
    expect(canBeFilled('minecraft:dirt', null)).toBeNull()
    expect(canBeFilled('minecraft:dirt', book)).toBe(true)
    expect(canBeFilled('minecraft:stone', book)).toBe(false)
    expect(requiredFluidAmount(fillItem('minecraft:dirt', 'minecraft:water', book)!)).toBe(500)
    // Create の決まりで入れるなら、バケツは 1 バケツ、瓶は瓶1本（TP-SPOUT-RATE。#332）
    expect(requiredFluidAmount(fillItem('minecraft:bucket', 'minecraft:water', null)!)).toBe(1000)
    expect(requiredFluidAmount(fillItem('minecraft:bucket', 'minecraft:water', null)!, 'droplet')).toBe(81000)
    expect(requiredFluidAmount(fillItem('minecraft:glass_bottle', 'minecraft:water', null)!)).toBe(250)
    expect(requiredFluidAmount(fillItem('minecraft:glass_bottle', 'create:potion', null)!, 'droplet')).toBe(27000)
  })

  it('[TP-JAM-DRAIN] ドレインの液体を抜く管：上以外の面の隣の、ドレインの側につながる管・ポンプ。上の管と、向きの合わない管は抜かない', () => {
    const fx = blueprintFixture({ size: [3, 3, 1] }).place([1, 1, 0], 'create:item_drain')
    expect(drainHasOutlet(fx.toBlueprint(), [1, 1, 0])).toBe(false)
    fx.place([1, 2, 0], 'create:fluid_pipe', pipe(['down', 'up']))
    expect(drainHasOutlet(fx.toBlueprint(), [1, 1, 0])).toBe(false)
    fx.place([1, 0, 0], 'create:fluid_pipe', pipe(['east', 'west']))
    expect(drainHasOutlet(fx.toBlueprint(), [1, 1, 0])).toBe(false)
    fx.place([0, 1, 0], 'minecraft:stone')
    expect(drainHasOutlet(fx.toBlueprint(), [1, 1, 0])).toBe(false)
    fx.place([1, 0, 0], 'create:fluid_pipe', pipe(['up', 'west']))
    expect(drainHasOutlet(fx.toBlueprint(), [1, 1, 0])).toBe(true)
    const pump = blueprintFixture({ size: [3, 1, 1] }).place([1, 0, 0], 'create:item_drain').place([2, 0, 0], 'create:mechanical_pump', { facing: 'east', waterlogged: 'false' })
    expect(drainHasOutlet(pump.toBlueprint(), [1, 0, 0])).toBe(true)
  })
})

describe('ポンプが送る液体の量（#305・#315）', () => {
  it('[TP-PUMP-FLOW] 1 tick に ⌊max(1, 圧力 / 2)⌋ mB。圧力 0 なら 0。1分の数は 送る量 ÷ 1回の量。Fabric は droplet（81 倍）で同じ数', () => {
    expect([256, 64, 16, 3, 1, 0.5, 0].map(transferPerTick)).toEqual([128, 32, 8, 1, 1, 1, 0])
    expect(pipedRate(32, 250, 'mB')).toEqual({ perMinute: 153.6, mbPerSecond: 640 })
    expect(pipedRate(32, 250 * DROPLETS_PER_MB, 'droplet').perMinute).toBeCloseTo(153.6)
    expect(pipedRate(4, 250, 'mB')).toEqual({ perMinute: 19.2, mbPerSecond: 80 })
    expect(FLUID_PROCESS_PER_MINUTE).toBe(60)
    expect(fluidAmountText(250, 'mB')).toBe('250 mB')
    expect(fluidAmountText(20250, 'droplet')).toBe('20250 droplet')
  })

  it('[TP-PUMP-FLOW] 量の単位：タンクが Fabric の形（Variant）なら droplet、Forge の形（FluidName・id）なら mB。生データがなければ版で決める', () => {
    const bp = (dataVersion: number) => blueprintFixture({ size: [1, 1, 1], dataVersion }).toBlueprint()
    const tanks = (content: ReturnType<typeof nbt.compound>) => nbt.compound({ Tanks: nbt.list('compound', [nbt.compound({ TankContent: content })]) })
    const fabric = nbt.compound({ Variant: nbt.compound({ fluid: nbt.string('minecraft:empty') }), Amount: nbt.long(0n) })
    expect(fluidUnitOf(bp(3700), tanks(fabric))).toBe('droplet')
    expect(fluidUnitOf(bp(2975), tanks(nbt.compound({ FluidName: nbt.string('minecraft:empty'), Amount: nbt.int(0) })))).toBe('mB')
    expect(fluidUnitOf(bp(2975), nbt.compound({ TankContent: nbt.compound({ id: nbt.string('minecraft:water') }) }))).toBe('mB')
    // 形の分からないタンク・生データなしは版で決める（0.5.1 は droplet、6.0 は mB）
    expect(fluidUnitOf(bp(2975), tanks(nbt.compound({ Amount: nbt.int(0) })))).toBe('droplet')
    expect(fluidUnitOf(bp(3953), null)).toBe('mB')
  })

  it('[TP-PUMP-FLOW] 直列のポンプは、出どころに近いポンプの回転数で送る。出どころの口が2つ以上なら、口ごとの量を足す。回転数が分からなければ null', () => {
    const speeds = (map: Record<number, number | null>) => (p: Vec3) => map[p[0]] ?? null
    // 直列：スパウト (0) ← ポンプ (1) ← 管 (2) ← ポンプ (3) ← 水 (4)。出どころの口はポンプ (3) の後ろの面
    const series = row([PUMP_W, GLASS, PUMP_W, WATER])
    expect(spoutFluid(series, [0, 0, 0], speeds({ 1: 64, 3: 16 })).supply).toEqual({ 'minecraft:water': supplied(8) })
    expect(spoutFluid(series, [0, 0, 0], speeds({ 1: 16, 3: 64 })).supply).toEqual({ 'minecraft:water': supplied(32) })
    expect(spoutFluid(series, [0, 0, 0], speeds({ 1: -64, 3: null })).supply).toEqual({ 'minecraft:water': null })
    // 両側の道：水 (0) → 東へ押すポンプ (1) → スパウト (2) ← 西へ押すポンプ (3) ← 水 (4)。出どころの口が2つ
    const both = blueprintFixture({ size: [5, 1, 1] })
      .place([0, 0, 0], WATER[0], WATER[1])
      .place([1, 0, 0], PUMP_E[0], PUMP_E[1])
      .place([2, 0, 0], 'create:spout')
      .place([3, 0, 0], PUMP_W[0], PUMP_W[1])
      .place([4, 0, 0], WATER[0], WATER[1])
      .toBlueprint()
    const sf = spoutFluid(both, [2, 0, 0], speeds({ 1: 16, 3: 64 }))
    expect(sf.sources).toEqual({ 'minecraft:water': [{ pos: [1, 0, 0], dir: 'west' }, { pos: [3, 0, 0], dir: 'east' }] })
    expect(sf.supply).toEqual({ 'minecraft:water': supplied(8 + 32) })
    expect(spoutFluid(both, [2, 0, 0], speeds({ 1: null, 3: 16 })).supply).toEqual({ 'minecraft:water': null })
    expect(spoutFluid(both, [2, 0, 0], speeds({})).supply).toEqual({ 'minecraft:water': null })
  })

  it('[TP-PUMP-PRESSURE] 吸う側の管が分かれると、出どころの口の圧力が割られる（分かれる管の口は3つなので 1/2）', () => {
    // 管 (2) は東・西・上につながる。上は設計図の外（空気の開いた口）
    const tee: Piece = ['create:fluid_pipe', { north: 'false', south: 'false', east: 'true', west: 'true', up: 'true', down: 'false', waterlogged: 'false' }]
    expect(spoutFluid(row([PUMP_W, tee, WATER]), [0, 0, 0], () => 32)).toMatchObject({
      candidates: ['minecraft:water'],
      sources: { 'minecraft:water': [{ pos: [2, 0, 0], dir: 'east' }] },
      supply: { 'minecraft:water': supplied(8, true) },
    })
    expect(spoutFluid(row([PUMP_W, GLASS, WATER]), [0, 0, 0], () => 32).supply).toEqual({ 'minecraft:water': supplied(16) })
  })
})

describe('アイテムドレインの抜く管とポンプ（#305・#315）', () => {
  /** ドレイン (0,0,0) から東へ pieces を並べる */
  const drainRow = (pieces: readonly Piece[]) => {
    const fx = blueprintFixture({ size: [pieces.length + 1, 1, 1] }).place([0, 0, 0], 'create:item_drain')
    pieces.forEach(([id, props, data], i) => fx.place([i + 1, 0, 0], id, props ?? {}, data))
    return fx.toBlueprint()
  }
  const NONE = { connected: false, pumped: false, supply: null, assumedPumps: [], offEdge: false, smartPipes: false, filtered: false, unknownFilters: [], pipeNotes: [] }
  // 抜く管の先は設計図の外なので、行き先は受け取り続けるとする（shared。TP-PUMP-SHARE）
  const outward = (perTick: number, reduced = false) => ({ ...supplied(perTick, reduced), shared: true })

  it('[TP-ITEM-DRAIN-RATE] ドレインから離れる向きに押す回っているポンプが吸う。ドレインへ押す・止まったポンプは吸わない', () => {
    expect(drainOutlet(drainRow([PUMP_E]), [0, 0, 0], () => 64)).toEqual({ ...NONE, connected: true, pumped: true, supply: outward(32) })
    expect(drainOutlet(drainRow([PUMP_E]), [0, 0, 0], () => -16)).toMatchObject({ pumped: true, supply: outward(8) })
    expect(drainOutlet(drainRow([PUMP_E]), [0, 0, 0])).toEqual({ ...NONE, connected: true, pumped: true, assumedPumps: [[1, 0, 0]] })
    expect(drainOutlet(drainRow([PUMP_W]), [0, 0, 0], () => 64)).toEqual({ ...NONE, connected: true })
    expect(drainOutlet(drainRow([PUMP_E]), [0, 0, 0], () => 0)).toEqual({ ...NONE, connected: true })
    // 軸の違うポンプ、ドレインの側につながらない管は、抜く管でない
    expect(drainOutlet(drainRow([['create:mechanical_pump', { facing: 'up', waterlogged: 'false' }]]), [0, 0, 0], () => 64)).toEqual(NONE)
    expect(drainOutlet(drainRow([['create:mechanical_pump', {}]]), [0, 0, 0], () => 64)).toEqual(NONE)
    expect(drainOutlet(drainRow([['create:glass_fluid_pipe', { axis: 'z', waterlogged: 'false' }]]), [0, 0, 0], () => 64)).toEqual(NONE)
    expect(drainOutlet(drainRow([['minecraft:stone']]), [0, 0, 0], () => 64)).toEqual(NONE)
  })

  it(`[TP-ITEM-DRAIN-RATE] 管をたどる。ポンプまでの管は ${DEFAULT_FLUID_RANGES.pumpRange - 1} ブロックまで。管が設計図の外へ続けば offEdge。分かれれば圧力が割られる`, () => {
    expect(drainOutlet(drainRow([...pipes(15), PUMP_E]), [0, 0, 0], () => 64)).toMatchObject({ connected: true, pumped: true, supply: outward(32) })
    expect(drainOutlet(drainRow([...pipes(16), PUMP_E]), [0, 0, 0], () => 64)).toEqual({ ...NONE, connected: true })
    expect(drainOutlet(drainRow([GLASS, GLASS]), [0, 0, 0], () => 64)).toEqual({ ...NONE, connected: true, offEdge: true })
    const tee: Piece = ['create:fluid_pipe', { north: 'false', south: 'false', east: 'true', west: 'true', up: 'true', down: 'false', waterlogged: 'false' }]
    // 分かれる管の口は3つ（入る面・ドレインへの面・上の開いた口）なので、圧力は 64 ÷ 2
    expect(drainOutlet(drainRow([tee, PUMP_E]), [0, 0, 0], () => 64)).toEqual({ ...NONE, connected: true, pumped: true, supply: outward(16, true), offEdge: true })
    // ドレインのそばの設計図の端は数えない
    expect(drainOutlet(drainRow([]), [0, 0, 0], () => 64)).toEqual(NONE)
  })

  it('[TP-ITEM-DRAIN-RATE][TP-PUMP-PRESSURE] 輪になった管：同じ距離の口の数で割り、ドレインの隣の口ごとに取り出す量を足す。両側のポンプも足す', () => {
    const p = (open: string[]): Record<string, string> => {
      const props: Record<string, string> = { waterlogged: 'false' }
      for (const d of ['north', 'south', 'east', 'west', 'up', 'down']) props[d] = open.includes(d) ? 'true' : 'false'
      return props
    }
    // ドレイン (1,0,0) の東 (2,0,0) と西 (0,0,0) から管が南へ回り、(0..2,0,1) でつながる。南の (1,0,2) に南へ押すポンプ
    const loop = blueprintFixture({ size: [3, 1, 3] })
      .place([1, 0, 0], 'create:item_drain')
      .place([0, 0, 0], 'create:fluid_pipe', p(['east', 'south']))
      .place([2, 0, 0], 'create:fluid_pipe', p(['west', 'south']))
      .place([0, 0, 1], 'create:fluid_pipe', p(['north', 'east']))
      .place([1, 0, 1], 'create:fluid_pipe', p(['west', 'east', 'south']))
      .place([2, 0, 1], 'create:fluid_pipe', p(['north', 'west']))
      .place([1, 0, 2], 'create:mechanical_pump', { facing: 'south', waterlogged: 'false' })
      .toBlueprint()
    // ポンプから 3 ブロック目に口が4つ（2本の管の入る面と出る面）並ぶので、ドレインの隣の口は 32 ÷ 3。口ごとに ⌊32 / 3 / 2⌋ = 5 mB
    expect(drainOutlet(loop, [1, 0, 0], () => 32)).toMatchObject({ connected: true, pumped: true, supply: outward(10, true) })
    // 両側のポンプ：西のポンプ 16 RPM で 8、東のポンプ 64 RPM で 32
    const both = blueprintFixture({ size: [3, 1, 1] })
      .place([0, 0, 0], PUMP_W[0], PUMP_W[1])
      .place([1, 0, 0], 'create:item_drain')
      .place([2, 0, 0], PUMP_E[0], PUMP_E[1])
      .toBlueprint()
    expect(drainOutlet(both, [1, 0, 0], (q) => (q[0] === 0 ? 16 : 64)).supply).toEqual(outward(40))
    expect(drainOutlet(both, [1, 0, 0], (q) => (q[0] === 0 ? 64 : null))).toMatchObject({ supply: null, assumedPumps: [[2, 0, 0]] })
  })

  it('[TP-ITEM-DRAIN-RATE][TP-PUMP-SHARE] 抜いた液体の行き先が受け取る分だけ運び出す。2つの口でつながるタンクの組は1つ。抜くポンプの回転数が分からなければ抑えない', () => {
    // ドレイン (0,0,0) ← 東へ押すポンプ (1,0,0) → 分かれる管 (2,0,0)・(2,1,0) → タンクの組 (3,0,0)・(3,1,0)
    // タンクの組の上 (3,2,0) に上へ押すポンプ、その上 (3,3,0) にクリエイティブの液体タンク
    const controller = nbt.compound({ Controller: nbt.intArray([3, 0, 0]) })
    const tank = { bottom: 'true', top: 'true', shape: 'window' }
    const pipeOf = (...open: string[]) => {
      const props: Record<string, string> = { waterlogged: 'false' }
      for (const d of ['north', 'south', 'east', 'west', 'up', 'down']) props[d] = String(open.includes(d))
      return props
    }
    const bp = (outlet: boolean) => {
      const f = blueprintFixture({ size: [4, 4, 1] })
        .place([0, 0, 0], 'create:item_drain')
        .place([1, 0, 0], 'create:mechanical_pump', { facing: 'east', waterlogged: 'false' })
        .place([2, 0, 0], 'create:fluid_pipe', pipeOf('west', 'east', 'up'))
        .place([2, 1, 0], 'create:fluid_pipe', pipeOf('down', 'east'))
        .place([3, 0, 0], 'create:fluid_tank', tank, controller)
        .place([3, 1, 0], 'create:fluid_tank', tank, controller)
      if (outlet) f.place([3, 2, 0], 'create:mechanical_pump', { facing: 'up', waterlogged: 'false' }).place([3, 3, 0], 'create:creative_fluid_tank', tank)
      return f.toBlueprint()
    }
    // 64 RPM は 32 mB/tick。タンクの組から抜くポンプは 16 RPM で 8 mB/tick
    const speed = (top: number | null) => (p: Vec3) => (p[1] === 2 ? top : 64)
    expect(drainOutlet(bp(true), [0, 0, 0], speed(16)).supply).toEqual({ perTick: 8, reduced: false, split: false, shared: false, full: true })
    expect(drainOutlet(bp(false), [0, 0, 0], speed(16)).supply).toEqual({ perTick: 0, reduced: false, split: false, shared: false, full: true })
    expect(drainOutlet(bp(true), [0, 0, 0], speed(null)).supply).toEqual({ perTick: 32, reduced: false, split: false, shared: true, full: false })
    // 押す側のスマートな液体の管も、抜いた液体を通すとする
    const smart = blueprintFixture({ size: [4, 1, 1] })
      .place([0, 0, 0], 'create:item_drain')
      .place([1, 0, 0], 'create:mechanical_pump', { facing: 'east', waterlogged: 'false' })
      .place([2, 0, 0], 'create:smart_fluid_pipe', { face: 'floor', facing: 'east', powered: 'false', waterlogged: 'false' })
      .place([3, 0, 0], 'create:fluid_tank', tank)
      .toBlueprint()
    expect(drainOutlet(smart, [0, 0, 0], () => 64).supply).toEqual({ perTick: 0, reduced: false, split: false, shared: false, full: true })
  })

  it('[TP-SMART-PIPE-DRAIN] 抜いた液体が分かれば、抜く管のスマートな液体の管のフィルターで照らす。通さない管の先はたどらない', () => {
    const filter = (item: string) => nbt.compound({ Filter: nbt.compound({ id: nbt.string(item), Count: nbt.byte(1) }) })
    // ドレイン (0,0,0) → スマートな液体の管 (1,0,0) → 東へ押すポンプ (2,0,0)
    const rig = (item: string | null) =>
      drainRow([['create:smart_fluid_pipe', { face: 'floor', facing: 'east', powered: 'false', waterlogged: 'false' }, item ? filter(item) : undefined], PUMP_E])
    const water = { fluid: 'minecraft:water' }
    // 溶岩だけを通す管は、水を通さない。ポンプへは届かない
    expect(drainOutlet(rig('minecraft:lava_bucket'), [0, 0, 0], () => 64, DEFAULT_FLUID_RANGES, {}, water)).toEqual({ ...NONE, connected: true, filtered: true })
    expect(drainOutlet(rig('minecraft:water_bucket'), [0, 0, 0], () => 64, DEFAULT_FLUID_RANGES, {}, water)).toEqual({ ...NONE, connected: true, pumped: true, supply: outward(32) })
    expect(drainOutlet(rig(null), [0, 0, 0], () => 64, DEFAULT_FLUID_RANGES, {}, water)).toEqual({ ...NONE, connected: true, pumped: true, supply: outward(32) })
    // フィルターの液体が決まらなければ、通すとして仮定の文を返す
    const jar = drainOutlet(rig('x:jar'), [0, 0, 0], () => 64, DEFAULT_FLUID_RANGES, {}, water)
    expect(jar).toMatchObject({ pumped: true, smartPipes: false, filtered: false })
    expect(jar.unknownFilters).toEqual([{ pos: [1, 0, 0], text: 'スマートな液体の管のフィルター x:jar から抜く液体が決まらない（Modpack のレシピがない・レシピに液体が書いていない）' }])
    // 抜いた液体が分からなければ、通すとする（smartPipes）
    expect(drainOutlet(rig('minecraft:lava_bucket'), [0, 0, 0], () => 64)).toMatchObject({ pumped: true, smartPipes: true, filtered: false })
  })

  it('[TP-PUMP-OPEN-SINK][TP-ITEM-DRAIN-RATE] 抜いた液体が形のない液体なら、ポンプの先の開いた口が 1 tick に 1 mB 受け取る', () => {
    // ドレイン (0,0,0) ← 東へ押すポンプ (1,0,0) → 分かれる管 (2,0,0)（上は開いた口）→ 抜く管のない液体タンク (3,0,0)
    const bp = blueprintFixture({ size: [4, 2, 1] })
      .place([0, 0, 0], 'create:item_drain')
      .place([1, 0, 0], 'create:mechanical_pump', { facing: 'east', waterlogged: 'false' })
      .place([2, 0, 0], 'create:fluid_pipe', { north: 'false', south: 'false', east: 'true', west: 'true', up: 'true', down: 'false', waterlogged: 'false' })
      .place([3, 0, 0], 'create:fluid_tank', { bottom: 'true', top: 'true', shape: 'window' })
      .toBlueprint()
    expect(drainOutlet(bp, [0, 0, 0], () => 64, DEFAULT_FLUID_RANGES, {}, { fluid: 'create:potion' }).supply).toEqual({ ...supplied(1), full: true })
    expect(drainOutlet(bp, [0, 0, 0], () => 64, DEFAULT_FLUID_RANGES, {}, { fluid: 'minecraft:lava' }).supply).toEqual({ ...supplied(0), full: true })
  })

  it('[TP-SMART-PIPE-DRAIN][TP-PUMP-SHARE] ポンプの先の行き先も、通さないスマートな液体の管の先は数えない', () => {
    const filter = nbt.compound({ Filter: nbt.compound({ id: nbt.string('minecraft:lava_bucket'), Count: nbt.byte(1) }) })
    // ドレイン (0,0,0) ← 東へ押すポンプ (1,0,0) → 分かれる管 (2,0,0) → 東の液体タンク (3,0,0)（抜く管がない）。
    // 上 (2,1,0) に溶岩だけを通すスマートな液体の管、その上 (2,2,0) にほかの Mod のタンク
    const bp = blueprintFixture({ size: [4, 3, 1] })
      .place([0, 0, 0], 'create:item_drain')
      .place([1, 0, 0], 'create:mechanical_pump', { facing: 'east', waterlogged: 'false' })
      .place([2, 0, 0], 'create:fluid_pipe', { north: 'false', south: 'false', east: 'true', west: 'true', up: 'true', down: 'false', waterlogged: 'false' })
      .place([3, 0, 0], 'create:fluid_tank', { bottom: 'true', top: 'true', shape: 'window' })
      .place([2, 1, 0], 'create:smart_fluid_pipe', { face: 'wall', facing: 'north', powered: 'false', waterlogged: 'false' }, filter)
      .place([2, 2, 0], 'othermod:tank')
      .toBlueprint()
    // 水は東のタンクだけへ行き、満杯になるので運び出されない。溶岩は上のタンクが受け取り続けるので 32
    expect(drainOutlet(bp, [0, 0, 0], () => 64, DEFAULT_FLUID_RANGES, {}, { fluid: 'minecraft:water' }).supply).toEqual({ ...supplied(0), full: true })
    expect(drainOutlet(bp, [0, 0, 0], () => 64, DEFAULT_FLUID_RANGES, {}, { fluid: 'minecraft:lava' }).supply).toEqual(outward(32))
  })

  it('[TP-ITEM-DRAIN-AMOUNT] 1個から抜く量：ポーションは瓶1本（Forge 250 mB、Fabric 27000 droplet）、レシピはできる液体の amount、液体のバケツは 1 バケツ', () => {
    const bucket = emptyItem('minecraft:water_bucket', null)!
    const potion = emptyItem('minecraft:potion', null)!
    expect([drainedAmount(bucket, 'mB'), drainedAmount(bucket, 'droplet')]).toEqual([1000, 81000])
    expect([drainedAmount(potion, 'mB'), drainedAmount(potion, 'droplet')]).toEqual([250, 27000])
    const jar = { id: 'x:empty', type: 'create:emptying', items: ['x:jar'], tags: [], duration: 0, results: [{ item: 'x:empty_jar', count: 1, chance: 1 }] }
    const book = (r: ProcessingRecipe) => ({ recipes: [r], scriptsChangeRecipes: false, itemTags: {} })
    // レシピの量は、レシピの単位のまま（Fabric の Create は droplet で書く）
    expect(drainedAmount(emptyItem('x:jar', book({ ...jar, fluidResultAmount: 20250 }))!, 'droplet')).toBe(20250)
    // 量を書かないレシピ（KubeJS のスクリプトのものなど）は分からない
    expect(drainedAmount(emptyItem('x:jar', book(jar))!, 'mB')).toBeNull()
    expect(fillItem('minecraft:bucket', 'minecraft:water', null)?.drained).toBe('bucket')
    expect(fillItem('minecraft:glass_bottle', 'create:tea', null)?.drained).toBe('bottle')
  })
})

describe('スマートな液体の管を通る液体（TP-SMART-FLUID-PIPE。#322）', () => {
  /** スパウト (0,0,0) ← 下へ押すポンプ (0,1,0) ← 縦のスマートな液体の管 (0,2,0)（フィルター item）← 水 (0,3,0) */
  const rig = (item: string | null) =>
    blueprintFixture({ size: [1, 4, 1] })
      .place([0, 0, 0], 'create:spout')
      .place([0, 1, 0], 'create:mechanical_pump', { facing: 'down', waterlogged: 'false' })
      .place(
        [0, 2, 0],
        'create:smart_fluid_pipe',
        { face: 'wall', facing: 'north', powered: 'false', waterlogged: 'false' },
        item ? nbt.compound({ Filter: nbt.compound({ id: nbt.string(item), Count: nbt.byte(1) }) }) : undefined,
      )
      .place([0, 3, 0], 'minecraft:water', { level: '0' })
      .toBlueprint()

  it('[TP-SMART-FLUID-PIPE] フィルターに合う液体だけが届く。合わなければ filtered', () => {
    expect(spoutFluid(rig(null), [0, 0, 0], () => 64).fluid).toBe('minecraft:water')
    expect(spoutFluid(rig('minecraft:water_bucket'), [0, 0, 0], () => 64)).toMatchObject({ fluid: 'minecraft:water', unknownFilters: [] })
    const lava = spoutFluid(rig('minecraft:lava_bucket'), [0, 0, 0], () => 64)
    expect(lava).toMatchObject({ fluid: null, blocked: ['minecraft:water'], reasons: ['filtered'] })
    expect(blockedReasonsText(lava)).toContain('スマートな液体の管のフィルターが通さない')
  })

  it('[TP-SMART-FLUID-PIPE][TP-PUMP-SHARE] ポンプからスパウトへ押す側のスマートな液体の管も、フィルターに合う液体だけを通す', () => {
    // スパウト (0,0,0) ← 縦のスマートな液体の管 (0,1,0)（フィルター item）← 下へ押すポンプ (0,2,0) ← 水 (0,3,0)
    const pushRig = (item: string) =>
      blueprintFixture({ size: [1, 4, 1] })
        .place([0, 0, 0], 'create:spout')
        .place([0, 1, 0], 'create:smart_fluid_pipe', { face: 'wall', facing: 'north', powered: 'false', waterlogged: 'false' }, nbt.compound({ Filter: nbt.compound({ id: nbt.string(item), Count: nbt.byte(1) }) }))
        .place([0, 2, 0], 'create:mechanical_pump', { facing: 'down', waterlogged: 'false' })
        .place([0, 3, 0], 'minecraft:water', { level: '0' })
        .toBlueprint()
    expect(spoutFluid(pushRig('minecraft:water_bucket'), [0, 0, 0], () => 64).supply).toEqual({ 'minecraft:water': supplied(32) })
    expect(spoutFluid(pushRig('minecraft:lava_bucket'), [0, 0, 0], () => 64)).toMatchObject({ fluid: null, reasons: ['filtered'] })
  })

  it('[TP-SMART-FLUID-PIPE] フィルターの物から抜く液体が決まらなければ、通して unknownFilters に載せる。Modpack のレシピで決まる', () => {
    const unknown = spoutFluid(rig('x:jar'), [0, 0, 0], () => 64)
    expect(unknown.fluid).toBe('minecraft:water')
    expect(unknown.unknownFilters).toEqual([
      { pos: [0, 2, 0], text: 'スマートな液体の管のフィルター x:jar から抜く液体が決まらない（Modpack のレシピがない・レシピに液体が書いていない）' },
    ])
    const jar: ProcessingRecipe = { id: 'x:jar', type: 'create:emptying', items: ['x:jar'], tags: [], duration: 0, results: [], fluidResults: ['create:honey'] }
    const book = { recipes: [jar], scriptsChangeRecipes: false, itemTags: {} }
    expect(spoutFluid(rig('x:jar'), [0, 0, 0], () => 64, undefined, undefined, undefined, { book })).toMatchObject({ fluid: null, reasons: ['filtered'] })
  })

  it('[TP-WATER-PURITY] Thirst Was Taken があると、水源から吸った水は、ただの水入りバケツのフィルターを通らない（#494）', () => {
    const book = (...tagOwners: string[]) => ({ book: { recipes: [], scriptsChangeRecipes: false, itemTags: {}, tagOwners } })
    const run = (bp: Blueprint, ...mods: string[]) => spoutFluid(bp, [0, 0, 0], () => 64, undefined, undefined, undefined, book(...mods))
    expect(run(rig('minecraft:water_bucket'), 'create')).toMatchObject({ fluid: 'minecraft:water', unknownFilters: [] })
    expect(run(rig('minecraft:water_bucket'), 'create', 'thirst')).toMatchObject({ fluid: null, reasons: ['filtered'] })
    expect(run(rig(null), 'thirst').supply).toEqual({ 'minecraft:water': supplied(32) })
    // 水浸しのブロックから吸った水も同じ。大釜の水には付けない
    const from = (id: string, properties: Record<string, string>) =>
      run(blueprintFixture({ size: [1, 4, 1] })
        .place([0, 0, 0], 'create:spout')
        .place([0, 1, 0], 'create:mechanical_pump', { facing: 'down', waterlogged: 'false' })
        .place([0, 2, 0], 'create:smart_fluid_pipe', { face: 'wall', facing: 'north', powered: 'false', waterlogged: 'false' }, nbt.compound({ Filter: nbt.compound({ id: nbt.string('minecraft:water_bucket'), Count: nbt.byte(1) }) }))
        .place([0, 3, 0], id, properties)
        .toBlueprint(), 'thirst').fluid
    expect(from('minecraft:oak_fence', { waterlogged: 'true' })).toBeNull()
    expect(from('minecraft:water_cauldron', { level: '3' })).toBe('minecraft:water')
    // 清潔さを書いたフィルターは、水の清潔さと比べられない
    const purity = nbt.compound({ Filter: nbt.compound({ id: nbt.string('minecraft:water_bucket'), Count: nbt.byte(1), tag: nbt.compound({ Purity: nbt.int(1) }) }) })
    const written = blueprintFixture({ size: [1, 4, 1] })
      .place([0, 0, 0], 'create:spout')
      .place([0, 1, 0], 'create:mechanical_pump', { facing: 'down', waterlogged: 'false' })
      .place([0, 2, 0], 'create:smart_fluid_pipe', { face: 'wall', facing: 'north', powered: 'false', waterlogged: 'false' }, purity)
    const filtered = run(written.place([0, 3, 0], 'minecraft:water', { level: '0' }).toBlueprint(), 'thirst')
    expect(filtered.fluid).toBe('minecraft:water')
    expect(filtered.unknownFilters[0]?.text).toContain('清潔さ')
  })
})
