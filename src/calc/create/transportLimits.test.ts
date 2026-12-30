// 運ぶブロックが送れる数と、続けて動かしたときの機械の間隔の規則（docs/create-throughput.md）。
// ゲームで測った数との比べ方は tests/fixtures/create/rateRigs.ts・factoryRigs.ts。
import { describe, expect, it } from 'vitest'
import { nbt, type NbtCompound } from '../../domain/nbt'
import type { Vec3 } from '../../domain/vec3'
import type { ProcessingRecipe, RecipeBook } from '../../io/modpack/recipes'
import { blueprintFixture, type BlueprintFixture } from '../../../tests/fixtures/blueprintFixture'
import { AssumptionLog } from '../assumptionLog'
import type { VirtualPort } from '../virtualPort'
import { traceItemPaths, type ItemPathResult } from './createItemPath'
import { beltEntryTicks, beltGapTicks, crushingTicks, machineCapacityPerMinute, mixerRefillTicks } from './createThroughput'

const recipe = (id: string, type: string, item: string, results: ProcessingRecipe['results'], duration = 0): ProcessingRecipe => ({ id, type: `create:${type}`, items: [item], tags: [], duration, results })
const out = (item: string, count = 1, chance = 1) => ({ item, count, chance })
const BOOK: RecipeBook = {
  recipes: [
    recipe('x:sheet', 'pressing', 'minecraft:iron_ingot', [out('create:iron_sheet')]),
    recipe('x:crush', 'crushing', 'minecraft:raw_iron', [out('create:crushed_raw_iron'), out('create:experience_nugget', 1, 0.75)], 100),
    recipe('x:mill', 'milling', 'minecraft:wheat', [out('create:wheat_flour')], 100),
  ],
  scriptsChangeRecipes: false,
  itemTags: {},
}
const chest = nbt.compound({ Items: nbt.list('compound') })
const brass = (amount: number, upTo = 1): NbtCompound => nbt.compound({ FilterAmount: nbt.int(amount), UpTo: nbt.byte(upTo) })
const port = (pos: Vec3, item: string, rate: number): VirtualPort => ({ id: `p${pos.join()}`, pos, pluginId: 'create-stress', kind: 'item-input', params: { rate }, items: { item } })

/** x = 1..4 の東向きのベルト（回転数は負で東へ）、端の先のデポ (5,0,1)、(1,1,1) に南から載せるファンネルとチェスト */
function line(funnel: string, data?: NbtCompound): BlueprintFixture {
  const fx = blueprintFixture({ size: [7, 5, 4] })
  ;[1, 2, 3, 4].forEach((x, i) => fx.place([x, 0, 1], 'create:belt', { facing: 'east', slope: 'horizontal', part: i === 0 ? 'start' : i === 3 ? 'end' : 'middle', casing: 'false' }))
  return fx
    .place([5, 0, 1], 'create:depot')
    .place([1, 1, 0], 'minecraft:chest', {}, chest)
    .place([1, 1, 1], `create:${funnel}_belt_funnel`, { facing: 'south', shape: 'pushing', powered: 'false' }, data)
}
const beltSpeeds = (rpm: number) => ({ '1,0,1': -rpm, '2,0,1': -rpm, '3,0,1': -rpm, '4,0,1': -rpm })

function trace(fx: BlueprintFixture, ports: VirtualPort[], speeds: Record<string, number>, over: { extractionTimer?: number; bulkPressing?: boolean; recipes?: RecipeBook } = {}) {
  const log = new AssumptionLog()
  const result = traceItemPaths(ports, { bp: fx.toBlueprint(), recipes: BOOK, log, rpmAt: (p) => speeds[p.join()] ?? null, bulkPressing: false, bulkCutting: false, ...over })
  return { result, messages: log.list().map((a) => a.message) }
}
const at = (r: ItemPathResult, pos: string) => r.records.find((x) => x.pos.join() === pos)
const sink = (r: ItemPathResult, pos: string, item: string) => (at(r, pos)?.sinks ?? []).filter((s) => s.item === item).reduce((n, s) => n + s.rate, 0) * 60
const issues = (r: ItemPathResult) => r.issues.map((i) => i.message)

describe('運ぶブロックが送れる数', () => {
  it('[TP-BELT-ENTRY][TP-LUMP][TP-TRANSPORT-LIMIT] ベルトへは 前の物が1ブロック進むごとに1つの山を載せられ、超えた分は運ばれない', () => {
    expect([16, 32, 128, 256].map((rpm) => beltEntryTicks(rpm))).toEqual([32, 16, 4, 2])
    expect([28, 32].map((rpm) => beltEntryTicks(rpm, 'behind'))).toEqual([18, 16])
    expect([28, 32, 64].map((rpm) => beltEntryTicks(rpm, 'belt6'))).toEqual([22, 19, 10])
    const { result } = trace(line('andesite'), [port([1, 1, 0], 'minecraft:stone', 2)], beltSpeeds(16))
    expect(sink(result, '5,0,1', 'minecraft:stone')).toBeCloseTo(37.5)
    expect(issues(result)).toEqual([
      'ベルトで運びきれません。届く数は 120 個/分、運べるのは 38 個/分です。入る数を減らすか、ベルトの回転数を上げるか、まとめて載せてください。',
    ])
    // シュートから載せるときは、ベルトが空いてから 2 tick 遅れる。速いベルトでも、シュートは 7 tick に1つまで
    const chuted = (rpm: number) => {
      const fx = line('andesite').place([1, 1, 1], 'create:chute', { facing: 'down' }).place([1, 2, 1], 'create:millstone')
      return at(trace(fx, [port([1, 2, 1], 'minecraft:wheat', 1)], { ...beltSpeeds(rpm), '1,2,1': 256 }).result, '1,0,1')!.capacityPerMinute
    }
    expect(chuted(16)).toBeCloseTo((1200 / 34) * 16)
    expect(chuted(256)).toBeCloseTo((1200 / 7) * 16)
    // 4 個ずつ載せれば 4 倍
    const lumps = trace(line('brass', brass(4)), [port([1, 1, 0], 'minecraft:stone', 8)], beltSpeeds(16)).result
    expect(sink(lumps, '5,0,1', 'minecraft:stone')).toBeCloseTo(150)
  })

  it('[TP-TRANSPORT-LIMIT][TP-FUNNEL-RATE] 安山岩のファンネルは 8 tick 数えた次の tick に1個取り出す。間隔は設定で変わる', () => {
    const run = (extractionTimer?: number) => trace(line('andesite'), [port([1, 1, 0], 'minecraft:stone', 10)], beltSpeeds(256), extractionTimer === undefined ? {} : { extractionTimer }).result
    expect(sink(run(), '5,0,1', 'minecraft:stone')).toBeCloseTo(1200 / 9)
    expect(issues(run())[0]).toContain('ファンネルで運びきれません。届く数は 600 個/分、運べるのは 133 個/分です。')
    expect(sink(run(16), '5,0,1', 'minecraft:stone')).toBeCloseTo(1200 / 17)
  })

  it('[TP-TRANSPORT-SHARE] 運びきれないベルトに2つの流れが来たら、どちらも同じ割合で減らす', () => {
    const { result } = trace(line('andesite'), [port([1, 1, 0], 'minecraft:stone', 0.75), port([1, 1, 0], 'minecraft:dirt', 0.5)], beltSpeeds(16))
    expect(sink(result, '5,0,1', 'minecraft:stone')).toBeCloseTo(22.5)
    expect(sink(result, '5,0,1', 'minecraft:dirt')).toBeCloseTo(15)
    // ファンネルでも同じ
    const funnel = trace(line('andesite'), [port([1, 1, 0], 'minecraft:stone', 10), port([1, 1, 0], 'minecraft:dirt', 5)], beltSpeeds(256)).result
    expect(sink(funnel, '5,0,1', 'minecraft:stone')).toBeCloseTo(800 / 9)
    expect(sink(funnel, '5,0,1', 'minecraft:dirt')).toBeCloseTo(400 / 9)
  })

  it('[TP-TRANSPORT-SHARE][TP-BELT-RATE] 途中から載せても、ベルトを流れる物の合計は、ベルトが送れる数までになる', () => {
    const fx = line('andesite')
    for (const x of [2, 3]) {
      fx.place([x, 1, 0], 'minecraft:chest', {}, chest).place([x, 1, 1], 'create:andesite_belt_funnel', { facing: 'south', shape: 'pushing', powered: 'false' })
    }
    const ports = [port([1, 1, 0], 'minecraft:stone', 2), port([3, 1, 0], 'minecraft:dirt', 2), port([2, 1, 0], 'minecraft:sand', 2)]
    const { result } = trace(fx, ports, beltSpeeds(16))
    const each = ['stone', 'dirt', 'sand'].map((n) => sink(result, '5,0,1', `minecraft:${n}`))
    expect(Math.min(...each)).toBeGreaterThan(0)
    expect(each.reduce((a, b) => a + b, 0)).toBeLessThanOrEqual(40 + 1e-6)
  })

  it('[TP-EXACT-AMOUNT][TP-LUMP] 「ちょうど N 個」のベルトのファンネルは、N 個より少ない山を取り込まない', () => {
    const fx = (facing: string, upTo: number, amount = 1) =>
      line('brass', brass(amount))
        .place([3, 1, 1], 'create:brass_belt_funnel', { facing, shape: 'pulling', powered: 'false' }, brass(8, upTo))
        .place(facing === 'north' ? [3, 1, 2] : [4, 1, 1], 'minecraft:barrel', {}, chest)
    const run = (f: BlueprintFixture, pos: Vec3 = [1, 1, 0]) => trace(f, [port(pos, 'minecraft:stone', 1)], beltSpeeds(128))
    // 横を向いたファンネルは通り過ぎさせ、前を向いたファンネルは止める
    expect(sink(run(fx('north', 0)).result, '5,0,1', 'minecraft:stone')).toBeCloseTo(60)
    const blocked = run(fx('west', 0)).result
    expect(sink(blocked, '4,1,1', 'minecraft:stone')).toBe(0)
    expect(issues(blocked)[0]).toContain('「ちょうど 8 個」で、minecraft:stone は 1 個ずつ来るので、ベルトのファンネルは取り込まない')
    // 「8 個まで」なら取り込む。まとまりが足りるか、分からなければ「ちょうど」でも取り込む
    expect(sink(run(fx('north', 1)).result, '3,1,2', 'minecraft:stone')).toBeCloseTo(60)
    expect(sink(run(fx('north', 0, 8)).result, '3,1,2', 'minecraft:stone')).toBeCloseTo(60)
    const unknown = run(fx('north', 0), [1, 0, 1])
    expect(sink(unknown.result, '3,1,2', 'minecraft:stone')).toBeCloseTo(60)
    expect(unknown.messages).toContain('フィルターの数が「ちょうど 8 個」のベルトのファンネルへ、minecraft:stone が 8 個以上のまとまりで来るとした。少ないと取り込まない')
  })
})

describe('続けて動かしたときの機械', () => {
  it('[TP-BELT-MACHINE-GAP] ベルトの上のプレスとデプロイヤーは、次の物が1ブロック進む間も待つ', () => {
    expect(beltGapTicks(16)).toBe(30)
    // 128 RPM のプレスは 1 回 18 tick。16 RPM のベルトなら、次の物が来るまでの 29 tick を足す
    expect(machineCapacityPerMinute('mechanical_press', 128, 0, false, false, 1, 30)).toBeCloseTo(1200 / 47)
    expect(machineCapacityPerMinute('mechanical_press', 128, 0, false, false, 1)).toBeCloseTo(1200 / 18)
    // 128 RPM のデプロイヤーは片道 5 tick。縮む間に次の物が来る
    expect(machineCapacityPerMinute('deployer', 128, 0, false, false, 1, 30)).toBeCloseTo(1200 / 35)
    const fx = line('andesite').place([3, 2, 1], 'create:mechanical_press', { facing: 'north' })
    const { result } = trace(fx, [port([1, 1, 0], 'minecraft:iron_ingot', 0.6)], { ...beltSpeeds(16), '3,2,1': 128 })
    expect(sink(result, '5,0,1', 'create:iron_sheet')).toBeCloseTo(1200 / 47)
    // bulkPressing なら、届いた山のまま押して先へ送る
    const bulk = line('brass', brass(4)).place([3, 2, 1], 'create:mechanical_press', { facing: 'north' })
    const pressed = trace(bulk, [port([1, 1, 0], 'minecraft:iron_ingot', 2)], { ...beltSpeeds(16), '3,2,1': 128 }, { bulkPressing: true }).result
    expect(sink(pressed, '5,0,1', 'create:iron_sheet')).toBeCloseTo(120)
  })

  it('[TP-CRUSHING-OUTLET] 粉砕ホイールは、2種類目からの物を、下のシュートかベルトが空くまで待つ', () => {
    const wheels = (below: string, props: Record<string, string> = {}) =>
      line('andesite')
        .place([4, 1, 1], 'create:crushing_wheel', { axis: 'z' })
        .place([5, 1, 1], 'create:crushing_wheel_controller', { facing: 'down' })
        .place([6, 1, 1], 'create:crushing_wheel', { axis: 'z' })
        .place([5, 0, 1], below, props)
        .place([5, 2, 1], 'create:andesite_funnel', { facing: 'down', extracting: 'true', powered: 'false' })
        .place([5, 3, 1], 'minecraft:chest', {}, chest)
    const cap = (fx: BlueprintFixture, speeds = {}) =>
      at(trace(fx, [port([5, 3, 1], 'minecraft:raw_iron', 2)], { '4,1,1': -64, '6,1,1': 64, ...speeds }).result, '5,1,1')!.capacityPerMinute
    const once = crushingTicks(64, 100, 1)! + 1
    expect(cap(wheels('create:chute', { facing: 'down' }))).toBeCloseTo(1200 / (once + 0.75 * 6))
    // 上がシュートなら、真ん中で待っていた物が落ちるのに 2 tick。下がシュート2つなら、1種類に 8 tick は要る
    const fed = (chutes: number) => {
      const fx = blueprintFixture({ size: [9, 9, 3] })
        .place([4, 3, 1], 'create:crushing_wheel', { axis: 'z' })
        .place([5, 3, 1], 'create:crushing_wheel_controller', { facing: 'down' })
        .place([6, 3, 1], 'create:crushing_wheel', { axis: 'z' })
        .place([5, 4, 1], 'create:chute', { facing: 'down' })
        .place([5, 5, 1], 'create:andesite_funnel', { facing: 'down', extracting: 'true', powered: 'false' })
        .place([5, 6, 1], 'minecraft:chest', {}, chest)
        .place([5, 2, 1], 'create:chute', { facing: 'down' })
      if (chutes === 2) fx.place([5, 1, 1], 'create:chute', { facing: 'down' })
      return at(trace(fx, [port([5, 6, 1], 'minecraft:raw_iron', 2)], { '4,3,1': -64, '6,3,1': 64 }).result, '5,3,1')!.capacityPerMinute
    }
    expect(fed(1)).toBeCloseTo(1200 / (once + 1 + 0.75 * 6))
    expect(fed(2)).toBeCloseTo(1200 / Math.max(once + 1 + 0.75 * 6, 1.75 * 8))
    const belt = { facing: 'east', slope: 'horizontal', part: 'start', casing: 'false' }
    expect(cap(wheels('create:belt', belt), { '5,0,1': -16 })).toBeCloseTo(1200 / (1.75 * 32))
    expect(cap(wheels('create:belt', belt), { '5,0,1': 0 })).toBeCloseTo(1200 / once)
    expect(cap(wheels('minecraft:chest'))).toBeCloseTo(1200 / once)
  })

  it('[TP-CHUTE-PASS] シュートは、1つの山を渡し終えるまで次を受け取らない', () => {
    // 256 RPM のベルトに、ファンネル2つで載せて、端からシュートに落とす
    const drop = (chutes: number) => {
      const fx = blueprintFixture({ size: [5, 6, 3] }).place([4, 0, 1], 'minecraft:chest', {}, chest)
      for (let i = 0; i < chutes; i++) fx.place([4, 1 + i, 1], 'create:chute', { facing: 'down' })
      ;[1, 2, 3].forEach((x, i) => fx.place([x, chutes, 1], 'create:belt', { facing: 'east', slope: 'horizontal', part: ['start', 'middle', 'end'][i]!, casing: 'false' }))
      const ports = [1, 2].map((x) => {
        fx.place([x, chutes + 1, 0], 'minecraft:chest', {}, chest).place([x, chutes + 1, 1], 'create:andesite_belt_funnel', { facing: 'south', shape: 'pushing', powered: 'false' })
        return port([x, chutes + 1, 0], 'minecraft:cobblestone', 10)
      })
      const speeds = Object.fromEntries([1, 2, 3].map((x) => [`${x},${chutes},1`, -256]))
      return sink(trace(fx, ports, speeds).result, '4,0,1', 'minecraft:cobblestone')
    }
    expect(drop(1)).toBeCloseTo(1200 / 6)
    expect(drop(2)).toBeCloseTo(1200 / 8)
    // 真上の入れ物からは 16 個ずつ、7 tick ごとに取り出す
    const pull = blueprintFixture({ size: [1, 3, 1] }).place([0, 0, 0], 'minecraft:chest', {}, chest).place([0, 1, 0], 'create:chute', { facing: 'down' }).place([0, 2, 0], 'minecraft:chest', {}, chest)
    expect(sink(trace(pull, [port([0, 2, 0], 'minecraft:cobblestone', 100)], {}).result, '0,0,0', 'minecraft:cobblestone')).toBeCloseTo((16 * 1200) / 7)
  })

  it('[TP-MIXER-REFILL] 液体が1回分しか入らないミキサーは、毎回上げ下ろしし、溜まるのも待つ', () => {
    // 128 RPM は 31 tick 混ぜる
    expect(mixerRefillTicks(128, 100, 16)).toBe(71)
    expect(mixerRefillTicks(128, 100, 50)).toBe(101)
    expect(mixerRefillTicks(0, 100, 0)).toBeNull()
  })
})

describe('落ちる物と風', () => {
  it('[TP-FALL-WIND] 落ちる途中に扇風機の横向きの風があれば、流されると問題に出す', () => {
    const fx = (fanY: number) =>
      blueprintFixture({ size: [6, 6, 3] })
        .place([2, 4, 1], 'create:millstone')
        .place([3, 4, 1], 'create:andesite_funnel', { facing: 'east', extracting: 'true', powered: 'false' })
        .place([3, 1, 1], 'create:belt', { facing: 'south', slope: 'horizontal', part: 'start', casing: 'false' })
        .place([0, fanY, 1], 'create:encased_fan', { facing: 'east' })
    const run = (y: number) => issues(trace(fx(y), [port([2, 4, 1], 'minecraft:wheat', 0.1)], { '2,4,1': 64, [`0,${y},1`]: 256, '3,1,1': 16 }).result).filter((m) => m.includes('風'))
    expect(run(2)).toEqual([
      '落ちる物が扇風機の風で流されます。(3, 2, 1) を、扇風機 (0, 2, 1) の風が通っています。風の当たらない所へ移すか、間を空けずにベルトやシュートで受けてください。',
    ])
    expect(run(5)).toEqual([])
  })

  describe('[TP-JAM-BYPRODUCT] 2種類できる石臼の、片方の物の先が追いつかないとき', () => {
    const RED = 'minecraft:red_dye'
    const GREEN = 'minecraft:green_dye'
    const filter = (item: string) => nbt.compound({ Filter: nbt.compound({ id: nbt.string(item), Count: nbt.byte(1) }), FilterAmount: nbt.int(1), UpTo: nbt.byte(1) })
    /** 石臼 (0,1,1) → ベルト x = 1..4 → (3,1,1) で sorted をチェスト (3,1,0) へ → next (5,0,1)。next がなければデポ */
    function mill(sorted: string): BlueprintFixture {
      return line('andesite')
        .place([0, 1, 1], 'create:millstone')
        .place([1, 1, 1], 'create:andesite_belt_funnel', { facing: 'east', shape: 'retracted', powered: 'false' })
        .place([3, 1, 1], 'create:brass_belt_funnel', { facing: 'south', shape: 'pulling', powered: 'false' }, filter(sorted))
        .place([3, 1, 0], 'minecraft:chest', {}, chest)
    }
    const slowBelt = (fx: BlueprintFixture) => ['start', 'end'].reduce((f, part, i) => f.place([5 + i, 0, 1], 'create:belt', { facing: 'east', slope: 'horizontal', part, casing: 'false' }), fx)
    const speeds = { ...beltSpeeds(256), '0,1,1': 256 }
    const slowSpeeds = { ...speeds, '5,0,1': -16, '6,0,1': -16 }
    const mixed = (...more: ProcessingRecipe[]) => ({ ...BOOK, recipes: [recipe('x:two', 'milling', 'minecraft:conduit', [out(RED), out(GREEN)], 50), ...more] })
    const feed = (rate: number) => [port([0, 1, 1], 'minecraft:conduit', rate)]
    const notes = (r: ItemPathResult) => at(r, '0,1,1')!.notes

    it('追いつけば減らさない', () => {
      const { result } = trace(mill(GREEN), feed(0.2), speeds, { recipes: mixed() })
      expect(sink(result, '3,1,0', GREEN)).toBeCloseTo(12)
      expect(sink(result, '5,0,1', RED)).toBeCloseTo(12)
      expect(notes(result)).toEqual([])
    })

    it.each([[RED, GREEN], [GREEN, RED]])('先のベルトが遅ければ、もう一方の物も、そのベルトが運べる数になる（%s が詰まる）', (slow, sorted) => {
      const { result } = trace(slowBelt(mill(sorted)), feed(1), slowSpeeds, { recipes: mixed() })
      const carried = at(result, '5,0,1')!.capacityPerMinute!
      expect(carried).toBeLessThan(40)
      expect(at(result, '5,0,1')!.arrivals.map((a) => a.item)).toEqual([slow])
      expect(sink(result, '3,1,0', sorted)).toBeCloseTo(carried, 4)
      expect(notes(result).join()).toMatch(new RegExp(`^一緒にできる物の先が追いつかず、たまって機械が遅くなる。${sorted} のできる数は \\S+% に減る$`))
      expect(issues(result).some((m) => m.startsWith('ベルトで運びきれません'))).toBe(true)
    })

    it('同じファンネルで2つとも減ったときは、二重に減らさない', () => {
      const { result } = trace(mill(GREEN), feed(2), speeds, { recipes: mixed() })
      expect(sink(result, '3,1,0', GREEN)).toBeCloseTo(1200 / 9 / 2)
      expect(sink(result, '5,0,1', RED)).toBeCloseTo(1200 / 9 / 2)
      expect(notes(result)).toEqual([])
    })

    it('先の機械が追いつかないときも減らす', () => {
      const dry = recipe('x:dry', 'milling', RED, [out('minecraft:brick')], 1000)
      const { result } = trace(mill(GREEN).place([5, 0, 1], 'create:millstone'), feed(1), { ...speeds, '5,0,1': 16 }, { recipes: mixed(dry) })
      expect(sink(result, '3,1,0', GREEN)).toBeCloseTo(at(result, '5,0,1')!.capacityPerMinute!, 4)
      expect(issues(result).some((m) => m.includes('追いつきません'))).toBe(true)
    })

    it('1種類だけ作る機械の先が追いつかないときは、材料の数に直して減らす', () => {
      const quick = recipe('x:quick', 'pressing', RED, [out('minecraft:brick', 2)])
      const { result } = trace(slowBelt(mill(GREEN)).place([2, 2, 1], 'create:mechanical_press', { facing: 'north' }), feed(0.7), { ...slowSpeeds, '2,2,1': 256 }, { recipes: mixed(quick) })
      const bricks = at(result, '5,0,1')!.capacityPerMinute!
      expect(bricks / 2).toBeLessThan(42)
      expect(sink(result, '3,1,0', GREEN)).toBeCloseTo(bricks / 2, 4)
    })

    describe('1.21.1 の石臼は、できた物があふれても止まらず、先の枠の物から取り出される', () => {
      const modern = (fx: BlueprintFixture) => fx.dataVersion(3955)

      it('1つ目の物が詰まれば、同じファンネルで取り出す2つ目の物は出てこない', () => {
        const { result } = trace(modern(slowBelt(mill(GREEN))), feed(1), slowSpeeds, { recipes: mixed() })
        expect(sink(result, '3,1,0', GREEN)).toBe(0)
        expect(notes(result)).toEqual([`石臼からは、先の枠の物が先に取り出される。先の枠の物がたまるので、${GREEN} は、できる数の 0% しか出てこない。中にあふれた物は消える`])
      })

      it('2つ目の物が詰まっても、1つ目の物は減らない', () => {
        const { result } = trace(modern(slowBelt(mill(RED))), feed(1), slowSpeeds, { recipes: mixed() })
        expect(sink(result, '3,1,0', RED)).toBeCloseTo(60)
      })

      it('ファンネルが運びきれなければ、2つ目の物は、1つ目の物の余りだけ出る', () => {
        const ran = (rate: number) => trace(modern(mill(GREEN)), feed(rate), speeds, { recipes: mixed() }).result
        const some = ran(1.5)
        expect(sink(some, '5,0,1', RED)).toBeCloseTo(90)
        expect(sink(some, '3,1,0', GREEN)).toBeCloseTo(1200 / 9 - 90)
        const none = ran(2.5)
        expect(sink(none, '5,0,1', RED)).toBeCloseTo(1200 / 9)
        expect(sink(none, '3,1,0', GREEN)).toBe(0)
      })

      it('別のファンネルで取り出す物は減らない', () => {
        const apart = modern(
          slowBelt(mill(GREEN))
            .place([1, 1, 1], 'create:brass_belt_funnel', { facing: 'east', shape: 'retracted', powered: 'false' }, filter(RED))
            .place([0, 1, 0], 'create:brass_funnel', { facing: 'north', extracting: 'true', powered: 'false' }, filter(GREEN)),
        )
        const { result } = trace(apart, feed(1), slowSpeeds, { recipes: mixed() })
        expect(notes(result)).toEqual([])
      })

      it('レシピの1つ目が確率でできる物なら、枠の順が決まらないので減らさない', () => {
        const { result } = trace(modern(slowBelt(mill(GREEN))), feed(1), slowSpeeds, { recipes: { ...BOOK, recipes: [recipe('x:maybe', 'milling', 'minecraft:conduit', [out(RED, 1, 0.9), out(GREEN)], 50)] } })
        expect(sink(result, '3,1,0', GREEN)).toBeCloseTo(60)
        expect(notes(result)).toEqual([])
      })
    })
  })
})
