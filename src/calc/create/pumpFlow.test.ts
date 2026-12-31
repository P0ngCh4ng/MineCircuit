// ポンプが送る液体の量で決まる、スパウト・アイテムドレイン・ベイスンの処理できる数（docs/create-throughput.md「スパウト」の
// TP-PUMP-FLOW・TP-SPOUT-RATE、「アイテムドレイン」の TP-ITEM-DRAIN-RATE、「機械が処理を始める条件」の TP-BASIN-FLUID-RATE。#305）
import { describe, expect, it } from 'vitest'
import { blueprintFixture, type BlueprintFixture } from '../../../tests/fixtures/blueprintFixture'
import { nbt, type NbtCompound } from '../../domain/nbt'
import type { Vec3 } from '../../domain/vec3'
import type { ProcessingRecipe, RecipeBook } from '../../io/modpack/recipes'
import { AssumptionLog } from '../assumptionLog'
import type { VirtualPort } from '../virtualPort'
import { traceItemPaths, type ItemPathEnv, type ItemPathResult } from './createItemPath'
import { spoutCycleTicks, spoutRefillTicks } from './spoutDrain'
import { recipeTypeId, type CreateRecipeKind } from './createRecipeTypes'

/** 1.21.1 の DataVersion（6.0。生データのないタンクの量は mB） */
const DATA_VERSION_6 = 3953

function recipe(id: string, type: CreateRecipeKind, item: string, result: string, extra: Partial<ProcessingRecipe> = {}): ProcessingRecipe {
  return { id, type: recipeTypeId(type), items: [item], tags: [], duration: 0, results: [{ item: result, count: 1, chance: 1 }], ...extra }
}

const book = (...recipes: ProcessingRecipe[]): RecipeBook => ({ recipes, scriptsChangeRecipes: false, itemTags: {} })

let portCount = 0
const port = (pos: Vec3, item: string, rate = 1): VirtualPort => ({
  id: `p${++portCount}`,
  pos,
  pluginId: 'create-stress',
  kind: 'item-input',
  params: { rate },
  items: { item },
})

function trace(fx: BlueprintFixture, ports: VirtualPort[], speeds: Record<string, number>, recipes: RecipeBook | null): { result: ItemPathResult; log: AssumptionLog } {
  const log = new AssumptionLog()
  const result = traceItemPaths(ports, { bp: fx.toBlueprint(), recipes, log, rpmAt: (p) => speeds[p.join(',')] ?? null, bulkPressing: false })
  return { result, log }
}

const at = (r: ItemPathResult, pos: string) => r.records.find((x) => x.pos.join(',') === pos)
const sinkOf = (r: ItemPathResult, pos: string, item: string) => at(r, pos)?.sinks.find((s) => s.item === item)?.rate ?? 0
const messages = (log: AssumptionLog) => log.list().map((a) => a.message)

const WEST_PUMP = { facing: 'west', waterlogged: 'false' }
const TEE = { north: 'false', south: 'false', east: 'true', west: 'true', up: 'true', down: 'false', waterlogged: 'false' }

describe('スパウト（TP-SPOUT-RATE）', () => {
  /** デポ (0,0,0) の2段上にスパウト (0,2,0)。スパウトの東に西へ押すポンプ (1,2,0)、その東に middle、水の水源 */
  const rig = (spoutData: NbtCompound, middle: Record<string, string> | null = null, dataVersion?: number) => {
    const fx = blueprintFixture({ size: [4, 4, 1], dataVersion })
      .place([0, 0, 0], 'create:depot')
      .place([0, 2, 0], 'create:spout', {}, spoutData)
      .place([1, 2, 0], 'create:mechanical_pump', WEST_PUMP)
    if (middle) fx.place([2, 2, 0], 'create:fluid_pipe', middle).place([3, 2, 0], 'minecraft:water', { level: '0' })
    else fx.place([2, 2, 0], 'minecraft:water', { level: '0' })
    return fx
  }
  /** Forge の形の空のタンク（量は mB） */
  const forgeEmpty = nbt.compound({
    Tanks: nbt.list('compound', [nbt.compound({ TankContent: nbt.compound({ FluidName: nbt.string('minecraft:empty'), Amount: nbt.int(0) }) })]),
  })
  const grass = (amount: number) => book(recipe('create:filling/grass_block', 'filling', 'minecraft:dirt', 'minecraft:grass_block', { fluids: ['minecraft:water'], fluidTags: [], fluidAmount: amount }))

  it('[TP-SPOUT-RATE][TP-PUMP-FLOW] 送る量が足りなければ、1分に 送る量 ÷ 1回の量 まで。律速の機械に入る', () => {
    // 8 RPM のポンプは 1 tick に 4 mB。250 mB ずつなら 4 × 1200 ÷ 250 = 19.2 個/分
    const { result, log } = trace(rig(forgeEmpty), [port([0, 0, 0], 'minecraft:dirt')], { '1,2,0': 8 }, grass(250))
    const spout = at(result, '0,2,0')
    expect(spout?.capacityPerMinute).toBeCloseTo(19.2)
    expect(spout?.capacitySource).toBe('builtin')
    expect(spout?.notes).toEqual(['ポンプが送る液体は 80 mB/秒。1回に 250 mB 使うので、1分に 19 回まで'])
    expect(sinkOf(result, '0,0,0', 'minecraft:grass_block')).toBeCloseTo(0.32)
    expect(messages(log)).toEqual([
      'スパウトのタンクが空なので、回っているポンプが管で送る minecraft:water が入るとした',
      'スパウトへ送る液体の出どころは尽きないとした',
    ])
    expect(result.line?.bottleneck).toMatchObject({ machine: 'スパウト', capacityPerMinute: expect.closeTo(19.2) as unknown as number })
    expect(result.issues.map((i) => i.message)[0]).toContain('処理が追いつきません')
  })

  it('[TP-SPOUT-RATE] 送る量が足りれば 21 tick に1個。それより多く届いた分は処理されない', () => {
    const { result, log } = trace(rig(forgeEmpty), [port([0, 0, 0], 'minecraft:dirt', 2)], { '1,2,0': 64 }, grass(250))
    expect(at(result, '0,2,0')?.capacityPerMinute).toBeCloseTo(1200 / 21)
    expect(at(result, '0,2,0')?.notes).toEqual([])
    expect(sinkOf(result, '0,0,0', 'minecraft:grass_block')).toBeCloseTo(20 / 21)
    expect(messages(log)).not.toContain('スパウトへ送る液体の出どころは尽きないとした')
    // 2つ目の物の入口の分は、もう処理できない
    const twice = trace(rig(forgeEmpty), [port([0, 0, 0], 'minecraft:dirt'), port([0, 0, 0], 'minecraft:dirt')], { '1,2,0': 64 }, grass(250))
    expect(sinkOf(twice.result, '0,0,0', 'minecraft:grass_block')).toBeCloseTo(20 / 21)
  })

  it('[TP-SPOUT-RATE] 液体を使うまでの間に溜められない分だけ、次の物が遅れる（ゲームで測った値）', () => {
    // 1回の量・1 tick に届く量・ベルトが物の間を詰める tick・ゲームの 個/分
    const measured = [
      [1000, 16, 4, 15.4],
      [1000, 32, 15, 25.6],
      [1000, 128, 15, 38.7],
      [1000, 128, 4, 52.1],
      [800, 32, 8, 35.3],
      [250, 32, 15, 38.7],
      [250, 128, 4, 57.1],
    ] as const
    for (const [need, perTick, gap, rate] of measured) {
      const mine = 1200 / Math.max(spoutCycleTicks(gap), spoutRefillTicks(need, perTick))
      expect(Math.abs(mine - rate) / rate, `${need} mB・${perTick} mB/tick`).toBeLessThan(0.01)
    }
    // バケツ1杯：入れるまでの 15 tick は溜められないので、15 + 1000 ÷ 32
    const { result } = trace(rig(forgeEmpty), [port([0, 0, 0], 'minecraft:dirt')], { '1,2,0': 64 }, grass(1000))
    expect(at(result, '0,2,0')?.capacityPerMinute).toBeCloseTo(1200 / (15 + 32))
    expect(at(result, '0,2,0')?.notes).toEqual(['スパウトのタンクは、液体を入れるまで次の分を溜められないので、1分に 26 回まで'])
  })

  it('[TP-SPOUT-RATE][TP-PUMP-FLOW] Fabric（0.5.1）は量を droplet で数える。タンクの生データがなければ版で決める', () => {
    // 1回 20250 droplet（250 mB）。8 RPM なら 4 × 81 × 1200 ÷ 20250 = 19.2 個/分
    const fabric = trace(rig(nbt.compound({})), [port([0, 0, 0], 'minecraft:dirt')], { '1,2,0': 8 }, grass(20250))
    expect(at(fabric.result, '0,2,0')?.capacityPerMinute).toBeCloseTo(19.2)
    expect(at(fabric.result, '0,2,0')?.notes[0]).toContain('1回に 20250 droplet 使う')
    // 6.0 の設計図は mB
    const neo = trace(rig(nbt.compound({}), null, DATA_VERSION_6), [port([0, 0, 0], 'minecraft:dirt')], { '1,2,0': 8 }, grass(250))
    expect(at(neo.result, '0,2,0')?.capacityPerMinute).toBeCloseTo(19.2)
  })

  it('[TP-PUMP-PRESSURE][TP-PUMP-FLOW] 吸う側の管が分かれれば圧力が割られ、送る量が減る。回転数の分からないポンプでは抑えない。タンクの中身だけなら抑えない', () => {
    // 分かれる管の口は3つなので、8 RPM の圧力は 4。1 tick に 2 mB、250 mB ずつなら 9.6 個/分
    const tee = trace(rig(forgeEmpty, TEE), [port([0, 0, 0], 'minecraft:dirt')], { '1,2,0': 8 }, grass(250))
    expect(at(tee.result, '0,2,0')?.capacityPerMinute).toBeCloseTo(9.6)
    expect(at(tee.result, '0,2,0')?.capacitySource).toBe('builtin')
    expect(at(tee.result, '0,2,0')?.notes).toEqual(['ポンプが送る液体は 40 mB/秒（管の分かれ目で圧力が分かれた量）。1回に 250 mB 使うので、1分に 9.6 回まで'])
    const unknown = trace(rig(forgeEmpty), [port([0, 0, 0], 'minecraft:dirt')], {}, grass(250))
    expect(at(unknown.result, '0,2,0')?.capacityPerMinute).toBeCloseTo(1200 / 21)
    expect(messages(unknown.log)).toContain('ポンプの回転数が分からないので、回っているとした')
    // ポンプが止まっていて、タンクの水だけで入れる
    const tank = nbt.compound({
      Tanks: nbt.list('compound', [nbt.compound({ TankContent: nbt.compound({ FluidName: nbt.string('minecraft:water'), Amount: nbt.int(1000) }) })]),
    })
    const own = trace(rig(tank), [port([0, 0, 0], 'minecraft:dirt')], { '1,2,0': 0 }, grass(250))
    expect(at(own.result, '0,2,0')?.capacityPerMinute).toBeCloseTo(1200 / 21)
    // 1回の量の分からないレシピも抑えない
    const noAmount = trace(rig(forgeEmpty), [port([0, 0, 0], 'minecraft:dirt')], { '1,2,0': 8 }, book(recipe('x:fill', 'filling', 'minecraft:dirt', 'minecraft:grass_block', { fluids: ['minecraft:water'], fluidTags: [] })))
    expect(at(noAmount.result, '0,2,0')?.capacityPerMinute).toBeCloseTo(1200 / 21)
  })

  it('[TP-PUMP-FLOW][TP-PUMP-SHARE] 押す側の行き先が2つ以上なら、受け取り続ける行き先とは等しく分けて仮定に載せる。満杯になるタンクの分はスパウトへ回る', () => {
    // スパウト (0,2,0) ← 分かれる管 (1,2,0)（上に other）← 西へ押すポンプ (2,2,0) ← 水。8 RPM は 4 mB/tick
    const rig = (other: string) =>
      blueprintFixture({ size: [4, 4, 1] })
        .place([0, 0, 0], 'create:depot')
        .place([0, 2, 0], 'create:spout', {}, forgeEmpty)
        .place([1, 2, 0], 'create:fluid_pipe', TEE)
        .place([1, 3, 0], other, other === 'create:fluid_tank' ? { bottom: 'true', top: 'true', shape: 'window' } : {})
        .place([2, 2, 0], 'create:mechanical_pump', WEST_PUMP)
        .place([3, 2, 0], 'minecraft:water', { level: '0' })
    // 上がほかの Mod のブロック（受け取り続けるとする）なら、2つで分けて 2 mB
    const basin = trace(rig('othermod:tank'), [port([0, 0, 0], 'minecraft:dirt')], { '2,2,0': 8 }, grass(250))
    expect(at(basin.result, '0,2,0')?.capacityPerMinute).toBeCloseTo(9.6)
    expect(at(basin.result, '0,2,0')?.capacitySource).toBe('assumed')
    expect(at(basin.result, '0,2,0')?.notes).toEqual(['ポンプが送る液体は 40 mB/秒（ほかの行き先と分けた量）。1回に 250 mB 使うので、1分に 9.6 回まで'])
    expect(messages(basin.log)).toContain('液体の管の行き先が2つ以上あり、使う量が決まらない行き先（ほかの Mod のブロック・ホースプーリーなど）は受け取り続けるとして、送る量を分けた')
    // 上が液体を抜くポンプのないタンクなら、満杯になったあとは 4 mB 全部がスパウトへ（仮定にしない）
    const tank = trace(rig('create:fluid_tank'), [port([0, 0, 0], 'minecraft:dirt')], { '2,2,0': 8 }, grass(250))
    expect(at(tank.result, '0,2,0')?.capacityPerMinute).toBeCloseTo(19.2)
    expect(at(tank.result, '0,2,0')?.capacitySource).toBe('builtin')
    expect(at(tank.result, '0,2,0')?.notes).toEqual([
      'ポンプが送る液体は 80 mB/秒（ほかの行き先と分けた・満杯になる行き先の分が回ってきた量）。1回に 250 mB 使うので、1分に 19 回まで',
    ])
  })

  it('[TP-SMART-FLUID-PIPE] スパウトへの管のスマートな液体の管のフィルターで液体が決まらなければ、通すとして仮定に載せる', () => {
    // スパウト (0,2,0) ← 西へ押すポンプ (1,2,0) ← 横のスマートな液体の管 (2,2,0) ← 水
    const fx = blueprintFixture({ size: [4, 4, 1] })
      .place([0, 0, 0], 'create:depot')
      .place([0, 2, 0], 'create:spout', {}, forgeEmpty)
      .place([1, 2, 0], 'create:mechanical_pump', WEST_PUMP)
      .place([2, 2, 0], 'create:smart_fluid_pipe', { face: 'floor', facing: 'east', powered: 'false', waterlogged: 'false' }, nbt.compound({ Filter: nbt.compound({ id: nbt.string('x:jar'), Count: nbt.byte(1) }) }))
      .place([3, 2, 0], 'minecraft:water', { level: '0' })
    const jar = recipe('x:empty_jar', 'emptying', 'x:jar', 'x:empty')
    const { result, log } = trace(fx, [port([0, 0, 0], 'minecraft:dirt')], { '1,2,0': 256 }, book(jar, ...grass(250).recipes))
    expect(at(result, '0,2,0')?.capacityPerMinute).toBeCloseTo(1200 / 21)
    expect(messages(log)).toContain('スマートな液体の管のフィルター x:jar から抜く液体が決まらない（Modpack のレシピがない・レシピに液体が書いていない）ので、液体を通すとした')
  })
})

describe('アイテムドレイン（TP-ITEM-DRAIN-RATE）', () => {
  /** ドレイン (0,0,0) と、その南の、南へ押す（ドレインから吸う）ポンプ (0,0,1) */
  const rig = (dataVersion?: number) =>
    blueprintFixture({ size: [1, 1, 2], dataVersion })
      .place([0, 0, 0], 'create:item_drain')
      .place([0, 0, 1], 'create:mechanical_pump', { facing: 'south', waterlogged: 'false' })

  it('[TP-ITEM-DRAIN-RATE] 吸うポンプが送る量 ÷ 1個から抜く量 まで。液体のバケツは 1 バケツ、ポーションは瓶1本', () => {
    // 16 RPM は 1 tick に 8 mB。バケツは 8 × 1200 ÷ 1000 = 9.6 個/分
    const bucket = trace(rig(), [port([0, 0, 0], 'minecraft:water_bucket')], { '0,0,1': 16 }, null)
    expect(at(bucket.result, '0,0,0')?.capacityPerMinute).toBeCloseTo(9.6)
    expect(sinkOf(bucket.result, '0,0,0', 'minecraft:bucket')).toBeCloseTo(0.16)
    expect(at(bucket.result, '0,0,0')?.notes).toContain('ポンプが送る液体は 160 mB/秒。1回に 81000 droplet 使うので、1分に 9.6 回まで')
    // ポンプの先は設計図の外なので、行き先は受け取り続けるとする
    expect(messages(bucket.log)).toEqual([
      'アイテムドレインで抜いた液体は、つながった管から抜けるとした',
      '抜いた液体の行き先（ほかの Mod のブロック・ホースプーリー・設計図の外・使う量が決まらない機械など）は、受け取り続けるとした',
    ])
    expect(bucket.result.line?.bottleneck?.machine).toBe('アイテムドレイン')
    // Fabric の瓶1本は 27000 droplet：8 × 81 × 1200 ÷ 27000 = 28.8 個/分。6.0 は 250 mB：38.4 個/分
    const potion = trace(rig(), [port([0, 0, 0], 'minecraft:potion')], { '0,0,1': 16 }, null)
    expect(at(potion.result, '0,0,0')?.capacityPerMinute).toBeCloseTo(28.8)
    const neo = trace(rig(DATA_VERSION_6), [port([0, 0, 0], 'minecraft:potion')], { '0,0,1': 16 }, null)
    expect(at(neo.result, '0,0,0')?.capacityPerMinute).toBeCloseTo(38.4)
    // 速いポンプなら 60 個/分
    const fast = trace(rig(), [port([0, 0, 0], 'minecraft:water_bucket')], { '0,0,1': 256 }, null)
    expect(at(fast.result, '0,0,0')?.capacityPerMinute).toBeCloseTo(60)
  })

  it('[TP-ITEM-DRAIN-RATE][TP-PUMP-SHARE] 抜いた液体は、行き先が受け取る分だけ運び出す。液体を抜くポンプのないタンクへ送れば、ドレインは止まる', () => {
    // ドレイン (0,0,0) ← 南へ押すポンプ (0,0,1) → タンク (0,0,2) → 南へ押すポンプ (0,0,3) → クリエイティブの液体タンク (0,0,4)
    const tank = { bottom: 'true', top: 'true', shape: 'window' }
    const chain = (outlet: boolean) => {
      const fx = blueprintFixture({ size: [1, 1, 5] })
        .place([0, 0, 0], 'create:item_drain')
        .place([0, 0, 1], 'create:mechanical_pump', { facing: 'south', waterlogged: 'false' })
        .place([0, 0, 2], 'create:fluid_tank', tank)
      if (outlet) fx.place([0, 0, 3], 'create:mechanical_pump', { facing: 'south', waterlogged: 'false' }).place([0, 0, 4], 'create:creative_fluid_tank', tank)
      return fx
    }
    // 64 RPM のポンプは 32 mB/tick 取り出すが、タンクからは 16 RPM のポンプが 8 mB/tick しか抜かないので、8 mB/tick（バケツは 9.6 個/分）
    const limited = trace(chain(true), [port([0, 0, 0], 'minecraft:water_bucket')], { '0,0,1': 64, '0,0,3': 16 }, null)
    expect(at(limited.result, '0,0,0')?.capacityPerMinute).toBeCloseTo(9.6)
    expect(at(limited.result, '0,0,0')?.capacitySource).toBe('builtin')
    expect(at(limited.result, '0,0,0')?.notes).toContain('ポンプが送る液体は 160 mB/秒（行き先が受け取る分だけ運び出す量）。1回に 81000 droplet 使うので、1分に 9.6 回まで')
    expect(messages(limited.log)).toEqual(['アイテムドレインで抜いた液体は、つながった管から抜けるとした'])
    // 液体を抜くポンプのないタンクは満杯になるので、運び出されない
    const jammed = trace(chain(false), [port([0, 0, 0], 'minecraft:water_bucket')], { '0,0,1': 64 }, null)
    expect(jammed.result.issues.map((i) => i.message)).toContain(
      '物がここで止まり、ベルトが詰まります。アイテムドレインから吸うポンプの先の行き先が、どれも液体を受け取らない（液体を抜くポンプのないタンク・開いた口など）ので、抜いた液体は運び出されず、タンク（1500 mB）が満杯になると、物はドレインの真ん中で止まる（タンクが空なら、先に 1 個を処理する）',
    )
  })

  it('[TP-SMART-PIPE-DRAIN] ドレインから液体を抜く管のスマートな液体の管は、抜いた液体が決まらなければ、通すとして仮定に載せる', () => {
    const fx = blueprintFixture({ size: [1, 1, 3] })
      .place([0, 0, 0], 'create:item_drain')
      .place([0, 0, 1], 'create:smart_fluid_pipe', { face: 'floor', facing: 'south', powered: 'false', waterlogged: 'false' })
      .place([0, 0, 2], 'create:mechanical_pump', { facing: 'south', waterlogged: 'false' })
    const smart = 'アイテムドレインから液体を抜く管のスマートな液体の管は、抜いた液体を通すとした'
    // 表にないバケツは、抜く液体が決まらない
    expect(messages(trace(fx, [port([0, 0, 0], 'pack:goo_bucket')], { '0,0,2': 16 }, null).log)).toContain(smart)
    // 水のバケツは水。フィルターのない管は水を通すので、仮定にしない
    expect(messages(trace(fx, [port([0, 0, 0], 'minecraft:water_bucket')], { '0,0,2': 16 }, null).log)).not.toContain(smart)
  })

  it('[TP-SMART-PIPE-DRAIN] 抜いた液体を通さないスマートな液体の管の先は数えず、物はドレインで止まる。フィルターが決まらなければ通すとして仮定に載せる', () => {
    const filter = (item: string) => nbt.compound({ Filter: nbt.compound({ id: nbt.string(item), Count: nbt.byte(1) }) })
    const fx = (item: string) =>
      blueprintFixture({ size: [1, 1, 3] })
        .place([0, 0, 0], 'create:item_drain')
        .place([0, 0, 1], 'create:smart_fluid_pipe', { face: 'floor', facing: 'south', powered: 'false', waterlogged: 'false' }, filter(item))
        .place([0, 0, 2], 'create:mechanical_pump', { facing: 'south', waterlogged: 'false' })
    const lava = trace(fx('minecraft:lava_bucket'), [port([0, 0, 0], 'minecraft:water_bucket')], { '0,0,2': 16 }, null)
    expect(lava.result.issues.map((i) => i.message)).toContain(
      '物がここで止まり、ベルトが詰まります。アイテムドレインの管に、ドレインから吸う回っているポンプがない（ポンプがない・止まっている・向きが逆・遠すぎる）（抜いた液体を通さないスマートな液体の管の先は数えない）ので、抜いた液体は運び出されず、タンク（1500 mB）が満杯になると、物はドレインの真ん中で止まる（タンクが空なら、先に 1 個を処理する）',
    )
    // 薬の液体（ポーション）を、水のバケツのフィルターは通さない
    expect(trace(fx('minecraft:water_bucket'), [port([0, 0, 0], 'minecraft:potion')], { '0,0,2': 16 }, null).result.issues).toHaveLength(1)
    const jar = trace(fx('x:jar'), [port([0, 0, 0], 'minecraft:water_bucket')], { '0,0,2': 16 }, null)
    expect(messages(jar.log)).toContain('スマートな液体の管のフィルター x:jar から抜く液体が決まらない（Modpack のレシピがない・レシピに液体が書いていない）ので、抜いた液体を通すとした')
    // 液体を書かない抜くレシピも、抜く液体が決まらない
    const jarBook = book(recipe('x:empty_jar', 'emptying', 'x:jar', 'x:empty_jar'))
    expect(messages(trace(fx('minecraft:lava_bucket'), [port([0, 0, 0], 'x:jar')], { '0,0,2': 16 }, jarBook).log)).toContain(
      'アイテムドレインから液体を抜く管のスマートな液体の管は、抜いた液体を通すとした',
    )
    // 抜くレシピのできる液体（流れる液体は水源にする）で照らす。溶岩だけを通す管は、水を通さない
    const wetJar = book(recipe('x:empty_wet_jar', 'emptying', 'x:wet_jar', 'x:empty_jar', { fluidResults: ['minecraft:flowing_water'] }))
    expect(trace(fx('minecraft:lava_bucket'), [port([0, 0, 0], 'x:wet_jar')], { '0,0,2': 16 }, wetJar).result.issues[0]?.message).toContain('抜いた液体を通さないスマートな液体の管の先は数えない')
    // 牛乳のバケツから抜く液体は、版で決まる。溶岩だけを通す管は、牛乳を通さない
    for (const v of [2975, 3955]) {
      expect(trace(fx('minecraft:lava_bucket').dataVersion(v), [port([0, 0, 0], 'minecraft:milk_bucket')], { '0,0,2': 16 }, null).result.issues[0]?.message, String(v)).toContain('抜いた液体を通さないスマートな液体の管の先は数えない')
      expect(trace(fx('minecraft:milk_bucket').dataVersion(v), [port([0, 0, 0], 'minecraft:milk_bucket')], { '0,0,2': 16 }, null).result.issues.filter((i) => i.message.includes('物がここで止まり')), String(v)).toEqual([])
    }
    // 表にない Mod のバケツから抜く液体は決まらないので、通すとする
    expect(messages(trace(fx('minecraft:lava_bucket'), [port([0, 0, 0], 'x:oil_bucket')], { '0,0,2': 16 }, null).log)).toContain(
      'アイテムドレインから液体を抜く管のスマートな液体の管は、抜いた液体を通すとした',
    )
  })

  it('[TP-ITEM-DRAIN-RATE] 回転数の分からないポンプでは抑えず、回っているとして仮定に載せる', () => {
    const { result, log } = trace(rig(), [port([0, 0, 0], 'minecraft:water_bucket')], {}, null)
    expect(at(result, '0,0,0')?.capacityPerMinute).toBeCloseTo(60)
    expect(messages(log)).toEqual(['ポンプの回転数が分からないので、回っているとした', 'アイテムドレインで抜いた液体は、つながった管から抜けるとした'])
  })
})

describe('行き先のスパウト・ベイスンが使う量（TP-PUMP-DEMAND。#332）', () => {
  const grass = book(recipe('create:filling/grass_block', 'filling', 'minecraft:dirt', 'minecraft:grass_block', { fluids: ['minecraft:water'], fluidTags: [], fluidAmount: 250 }))
  /**
   * 水 (3,2,1) → 西へ押すポンプ (2,2,1) → 分かれる管 (1,2,1)（東・西・北）→ 西のスパウト A (0,2,1)（下にデポ）。
   * 管の北 (1,2,0) に other（スパウトなら下にデポ (1,0,0)、ベイスンなら2段上にミキサー (1,4,0)）。6.0 なので量は mB
   */
  const rig = (other: 'spout' | 'basin' | null, basinBe?: NbtCompound) => {
    const fx = blueprintFixture({ size: [4, 5, 2], dataVersion: DATA_VERSION_6 })
      .place([0, 0, 1], 'create:depot')
      .place([0, 2, 1], 'create:spout')
      .place([1, 2, 1], 'create:fluid_pipe', { north: 'true', south: 'false', east: 'true', west: 'true', up: 'false', down: 'false', waterlogged: 'false' })
      .place([2, 2, 1], 'create:mechanical_pump', WEST_PUMP)
      .place([3, 2, 1], 'minecraft:water', { level: '0' })
    if (other === 'spout') fx.place([1, 2, 0], 'create:spout').place([1, 0, 0], 'create:depot')
    if (other === 'basin') fx.place([1, 2, 0], 'create:basin', { facing: 'down' }, basinBe).place([1, 4, 0], 'create:mechanical_mixer')
    return fx
  }
  /** 8 RPM のポンプは 4 mB/tick */
  const SPEEDS = { '2,2,1': 8, '1,4,0': 64 }
  const traceWith = (fx: BlueprintFixture, ports: VirtualPort[], recipes: RecipeBook | null, extra: Partial<ItemPathEnv> = {}) => {
    const log = new AssumptionLog()
    const speeds: Record<string, number> = SPEEDS
    const result = traceItemPaths(ports, { bp: fx.toBlueprint(), recipes, log, rpmAt: (p) => speeds[p.join(',')] ?? null, bulkPressing: false, ...extra })
    return { result, log: messages(log) }
  }
  const SHARED = '液体の管の行き先が2つ以上あり、使う量が決まらない行き先（ほかの Mod のブロック・ホースプーリーなど）は受け取り続けるとして、送る量を分けた'
  const A = port([0, 0, 1], 'minecraft:dirt')

  it('[TP-PUMP-DEMAND] 物の届かないスパウトは液体を使わないので、送る量は全部ほかのスパウトへ回る', () => {
    const { result, log } = traceWith(rig('spout'), [A], grass)
    // 4 mB/tick × 1200 ÷ 250 = 19.2 個/分
    expect(at(result, '0,2,1')?.capacityPerMinute).toBeCloseTo(19.2)
    expect(at(result, '0,2,1')?.capacitySource).toBe('builtin')
    expect(log).not.toContain(SHARED)
    expect(log.some((m) => m.includes('回計算しても'))).toBe(false)
  })

  it('[TP-PUMP-DEMAND] 物の届くスパウトは、届く数 × 1回の量だけ受け取り、残りがほかへ回る', () => {
    // B に 0.1 個/秒届くので、B は 0.1 × 250 ÷ 20 = 1.25 mB/tick。A には 2.75 mB/tick（13.2 個/分）
    const { result, log } = traceWith(rig('spout'), [A, port([1, 0, 0], 'minecraft:dirt', 0.1)], grass)
    expect(at(result, '0,2,1')?.capacityPerMinute).toBeCloseTo(13.2)
    expect(at(result, '0,2,1')?.capacitySource).toBe('builtin')
    // A は 12.5 mB/tick 使うので、B には等しく分けた 2 mB/tick（9.6 個/分）
    expect(at(result, '1,2,0')?.capacityPerMinute).toBeCloseTo(9.6)
    expect(log).not.toContain(SHARED)
  })

  it('[TP-PUMP-DEMAND] 計算する回数の上限で決まらなければ、最後の量で分けて仮定に載せる', () => {
    const { result, log } = traceWith(rig('spout'), [A], grass, { maxFluidPasses: 1 })
    // 1回目は、ほかのスパウトが受け取り続けるとして分ける
    expect(at(result, '0,2,1')?.capacityPerMinute).toBeCloseTo(9.6)
    expect(log).toContain(SHARED)
    expect(log).toContain('行き先のスパウト・ベイスンが使う液体の量が、1 回計算しても決まらないので、最後に計算した量で分けた（決まらなかったものは受け取り続けるとした）')
  })

  it('[TP-PUMP-DEMAND] Modpack のレシピがなく、スパウトで入れられるか分からなければ、受け取り続けるとする', () => {
    // 液体を入れられるか分からない物（土）。A も B も液体を使う量が決まらない
    const { log } = traceWith(rig('spout'), [A, port([1, 0, 0], 'minecraft:dirt', 0.1)], null)
    expect(log.some((m) => m.includes('回計算しても'))).toBe(false)
    expect(log).toContain('Modpack のレシピがないので、スパウトで minecraft:dirt に液体を入れられるか分からず、物は変わらないとした')
  })

  it('[TP-PUMP-DEMAND] ベイスンは、処理する回数 × 1つ目の液体の材料の量を受け取る。量のないレシピ・2つ目からの液体の材料に合う液体は決まらない', () => {
    const clay = (extra: Partial<ProcessingRecipe>) => recipe('x:clay', 'mixing', 'minecraft:sand', 'minecraft:clay', { fluids: ['minecraft:water'], fluidTags: [], ...extra })
    const both = (r: ProcessingRecipe) => ({ ...grass, recipes: [...grass.recipes, r] })
    const basin = port([1, 2, 0], 'minecraft:sand', 0.1)
    // 0.1 × 1000 ÷ 20 = 5 mB/tick 使うので、等しく分けた 2 mB/tick は受け取りきる。A にも 2 mB/tick（9.6 個/分）、仮定にしない
    const known = traceWith(rig('basin'), [A, basin], both(clay({ fluidAmount: 1000 })))
    expect(at(known.result, '0,2,1')?.capacityPerMinute).toBeCloseTo(9.6)
    expect(at(known.result, '0,2,1')?.capacitySource).toBe('builtin')
    expect(known.log).not.toContain(SHARED)
    // 0.01 個/秒なら 0.5 mB/tick。A には 3.5 mB/tick（16.8 個/分）
    const few = traceWith(rig('basin'), [A, port([1, 2, 0], 'minecraft:sand', 0.01)], both(clay({ fluidAmount: 1000 })))
    expect(at(few.result, '0,2,1')?.capacityPerMinute).toBeCloseTo(16.8)
    // 量のないレシピは決まらない
    const noAmount = traceWith(rig('basin'), [A, basin], both(clay({})))
    expect(at(noAmount.result, '0,2,1')?.capacitySource).toBe('assumed')
    expect(noAmount.log).toContain(SHARED)
    // 1つ目が溶岩（ベイスンのタンクにある）、2つ目が水のレシピ：管の水は2つ目の材料なので決まらない
    const second = clay({ fluids: [], fluidIngredients: [{ fluids: ['minecraft:lava'], fluidTags: [] }, { fluids: ['minecraft:water'], fluidTags: [] }], fluidAmount: 1000 })
    const lava = nbt.compound({
      InputTanks: nbt.list('compound', [nbt.compound({ TankContent: nbt.compound({ FluidName: nbt.string('minecraft:lava'), Amount: nbt.int(1000) }) })]),
    })
    const two = traceWith(rig('basin', lava), [A, basin], both(second))
    expect(two.log).toContain(SHARED)
    // 液体を使わないレシピなら 0
    const dry = traceWith(rig('basin'), [A, basin], both(recipe('x:dry', 'mixing', 'minecraft:sand', 'minecraft:clay')))
    expect(at(dry.result, '0,2,1')?.capacityPerMinute).toBeCloseTo(19.2)
  })

  it('[TP-PUMP-OPEN-SINK] 開いた口は、設定で水源を置かないなら行き先になる。水のタグの液体は暑い次元でないとして仮定に載せる', () => {
    const open = traceWith(rig(null), [A], grass)
    expect(at(open.result, '0,2,1')?.capacityPerMinute).toBeCloseTo(19.2)
    expect(open.log).toContain('暑い次元（ネザーなど）ではないとした。暑い次元では、水のタグの液体は開いた口で置かれずに消え続ける')
    const voided = traceWith(rig(null), [A], grass, { pipesPlaceFluidSources: false })
    expect(at(voided.result, '0,2,1')?.capacityPerMinute).toBeCloseTo(9.6)
    expect(at(voided.result, '0,2,1')?.capacitySource).toBe('builtin')
  })
})

describe('ベイスン（TP-BASIN-FLUID-RATE）', () => {
  const clay = recipe('create:mixing/clay', 'mixing', 'minecraft:sand', 'minecraft:clay', { fluids: ['minecraft:water'], fluidTags: [], fluidAmount: 1000 })
  /** (0,1,0) のベイスン、2段上のミキサー、東に西へ押すポンプ (1,1,0) と水の水源 (2,1,0)。6.0 なので量は mB */
  const rig = (basinBe?: NbtCompound) =>
    blueprintFixture({ size: [3, 4, 1], dataVersion: DATA_VERSION_6 })
      .place([0, 1, 0], 'create:basin', { facing: 'down' }, basinBe)
      .place([0, 3, 0], 'create:mechanical_mixer')
      .place([1, 1, 0], 'create:mechanical_pump', WEST_PUMP)
      .place([2, 1, 0], 'minecraft:water', { level: '0' })

  it('[TP-BASIN-FLUID-RATE][TP-MIXER-REFILL] 液体の材料が管からだけ届くなら、1分の回数を 送る量 ÷ 1回の液体の量 までにする。タンクに1回分しか入らなければ、溜まるのも待つ', () => {
    // 16 RPM は 1 tick に 8 mB。1000 mB なら 125 tick かかり、下ろす 20 tick と混ぜる 46 tick を足して1回
    const { result, log } = trace(rig(), [port([0, 1, 0], 'minecraft:sand', 0.1)], { '0,3,0': 64, '1,1,0': 16 }, book(clay))
    expect(at(result, '0,1,0')?.capacityPerMinute).toBeCloseTo(1200 / (20 + 46 + 125))
    expect(at(result, '0,1,0')?.capacitySource).toBe('builtin')
    expect(at(result, '0,1,0')?.notes).toContain('ポンプが送る液体は 160 mB/秒。1回に 1000 mB 使うので、1分に 9.6 回まで')
    expect(messages(log)).toContain('ベイスンへ送る液体の出どころは尽きないとした')
    // 500 mB ずつならタンクに2回分入り、混ぜる間も溜まるので、送る量だけで決まる
    const half = trace(rig(), [port([0, 1, 0], 'minecraft:sand', 0.1)], { '0,3,0': 64, '1,1,0': 16 }, book({ ...clay, fluidAmount: 500 }))
    expect(at(half.result, '0,1,0')?.capacityPerMinute).toBeCloseTo(19.2)
    // 速いポンプなら、ミキサーの速さで決まる（毎回の上げ下ろしの 40 tick を含む）
    const fast = trace(rig(), [port([0, 1, 0], 'minecraft:sand', 0.1)], { '0,3,0': 64, '1,1,0': 256 }, book(clay))
    expect(at(fast.result, '0,1,0')?.capacityPerMinute).toBeCloseTo(1200 / (20 + 46 + 20))
    expect(messages(fast.log)).not.toContain('ベイスンへ送る液体の出どころは尽きないとした')
  })

  it('[TP-BASIN-FLUID-RATE] 材料に合う液体が2つ以上届くなら、一番多く届くもので抑える', () => {
    // 西から溶岩を 16 RPM（8 mB/tick）、東から水を 32 RPM（16 mB/tick）。500 mB ずつなら 16 × 1200 ÷ 500 = 38.4 回/分（256 RPM のミキサーは 70 回/分）
    const either = recipe('x:mixing/either', 'mixing', 'minecraft:sand', 'minecraft:clay', { fluids: ['minecraft:lava', 'minecraft:water'], fluidTags: [], fluidAmount: 500 })
    const fx = blueprintFixture({ size: [5, 4, 1], dataVersion: DATA_VERSION_6 })
      .place([2, 1, 0], 'create:basin', { facing: 'down' })
      .place([2, 3, 0], 'create:mechanical_mixer')
      .place([0, 1, 0], 'minecraft:lava', { level: '0' })
      .place([1, 1, 0], 'create:mechanical_pump', { facing: 'east', waterlogged: 'false' })
      .place([3, 1, 0], 'create:mechanical_pump', WEST_PUMP)
      .place([4, 1, 0], 'minecraft:water', { level: '0' })
    const { result } = trace(fx, [port([2, 1, 0], 'minecraft:sand', 0.1)], { '2,3,0': 256, '1,1,0': 16, '3,1,0': 32 }, book(either))
    expect(at(result, '2,1,0')?.capacityPerMinute).toBeCloseTo(38.4)
  })

  it('[TP-BASIN-FLUID-RATE] 生データのタンクの液体で処理するとき、回転数の分からないポンプのときは抑えない', () => {
    const slow = { '0,3,0': 64, '1,1,0': 2 }
    const tank = nbt.compound({
      InputTanks: nbt.list('compound', [nbt.compound({ TankContent: nbt.compound({ FluidName: nbt.string('minecraft:water'), Amount: nbt.int(1000) }) })]),
    })
    const own = trace(rig(tank), [port([0, 1, 0], 'minecraft:sand', 0.1)], slow, book(clay))
    const free = trace(rig(), [port([0, 1, 0], 'minecraft:sand', 0.1)], { '0,3,0': 64, '1,1,0': 256 }, book(clay))
    expect(at(own.result, '0,1,0')?.capacityPerMinute).toBe(at(free.result, '0,1,0')?.capacityPerMinute)
    const unknown = trace(rig(), [port([0, 1, 0], 'minecraft:sand', 0.1)], { '0,3,0': 64 }, book(clay))
    expect(at(unknown.result, '0,1,0')?.capacityPerMinute).toBe(at(free.result, '0,1,0')?.capacityPerMinute)
  })
})
