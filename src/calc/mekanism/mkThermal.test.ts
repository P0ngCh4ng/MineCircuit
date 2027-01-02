import { describe, expect, it } from 'vitest'
import { MkBuild } from '../../../tests/fixtures/mekanism/mkBuild'
import { thermalRigs } from '../../../tests/fixtures/mekanism/mkThermalRigs'
import { box } from '../../../tests/fixtures/mekanism/mkShapeRigs'
import { AssumptionLog } from '../assumptionLog'
import { DEFAULT_HEIGHT, PLAINS } from './mkDevices'
import { runMekanism } from './mkPlugin'
import { evaluateMk } from './mkPower'
import { thermalIssues, towerRuns } from './mkThermal'
import { loadMkValues } from './mkValues'

const values = await loadMkValues(null)
const rigs = new Map(thermalRigs().map((r) => [r.id, r]))
const evaluate = (id: string) => evaluateMk({ bp: rigs.get(id)!.fixture.toBlueprint(), values, book: null, mode: 'saved', log: new AssumptionLog(), given: new Map(), climate: PLAINS, height: DEFAULT_HEIGHT })
const run = (b: MkBuild, book: unknown = null) => runMekanism(b.fx.toBlueprint(), { pack: book ? { hasNamespace: () => true, config: async () => null, recipeBook: async () => book } : null, ports: [], mode: 'saved' } as never)
const messages = async (id: string) => (await run(rigs.get(id)!.build)).issues.map((i) => i.message).join()

describe('蒸発塔', () => {
  it('[MK-TOWER] 太陽光の発電機 4 台で、周りより 1,600 K 高くなる。高い塔ほど速い', () => {
    const [low] = evaluate('tower-sun-4').thermal.towers
    expect([low!.solars, Math.round(low!.temperature), low!.runs]).toEqual([4, 1900, 142])
    expect(evaluate('tower-height-18').thermal.towers[0]!.runs).toBe(640)
  })

  it('1 より遅いと、何 tick かに 1 回になる', () => {
    expect([-1, 0, 0.4, 0.5, 1.9, 12.3].map(towerRuns)).toEqual([0, 0, 1 / 3, 0.5, 1, 12])
  })

  it('[MK-HEAT-SHAPE] 熱は口だけが受ける。温まらなければ知らせる', async () => {
    expect(evaluate('tower-heater-2000').thermal.towers[0]!.heat).toBeGreaterThan(1000)
    expect(evaluate('tower-heater-wall').thermal.towers[0]!.heat).toBe(0)
    expect(await messages('tower-heater-wall')).toContain('蒸発塔が温まらない')
    expect(await messages('tower-heater-2000')).not.toContain('使うブロックがつながっていません')
  })

  it.each([
    ['tower-shape-no-controller', 'controller'],
    ['tower-shape-two-controllers', 'controller'],
    ['tower-shape-roof', 'inner'],
    ['tower-shape-top-edge-hole', 'hole'],
    ['tower-shape-bottom-edge-valve', 'edge'],
  ])('%s は組み上がらない（%s）', (id, problem) => {
    expect(evaluate(id).shapes.broken.map((b) => b.problem)).toEqual([problem])
  })

  it('横の大きさは 4 × 4 だけ', () => {
    const b = new MkBuild()
    box(b, [0, 0, 0], 'thermal_evaporation_block', { size: [5, 4, 4] })
    expect(evaluateMk({ bp: b.fx.toBlueprint(), values, book: null, mode: 'saved', log: new AssumptionLog(), given: new Map(), climate: PLAINS, height: DEFAULT_HEIGHT }).shapes.broken[0]!.problem).toBe('size')
  })

  it('レシピがあれば、できる量を出す', async () => {
    const recipe = { id: 'x:brine', type: 'mekanism:evaporating', items: [], tags: [], duration: 0, results: [], flux: { inputs: [{ kind: 'fluid', id: 'minecraft:water', tag: true, amount: 10 }], outputs: [{ kind: 'fluid', id: 'mekanism:brine', amount: 1 }] } }
    const r = await run(rigs.get('tower-sun-4')!.build, { recipes: [recipe] })
    expect(r.probes!.find((p) => p.pos.join() === '0,0,2')!.values.map((v) => v.value.value)).toContain('minecraft:water 28,400 mB/秒 → mekanism:brine 2,840 mB/秒')
  })
})

describe('ボイラー', () => {
  it('[MK-BOIL] 受けた熱 50 につき、1 mB の蒸気になる', () => {
    const [b] = evaluate('boiler-heater-20000').thermal.boilers
    expect(b!.rate).toBe(Math.floor((b!.heat - ((b!.temperature - 300) * 50 * 34) / 110_001) / 50))
    expect([b!.temperature > 373, b!.temperature < 400, b!.capped]).toEqual([true, true, false])
  })

  it('[MK-BOILER] 水は分散器より下、蒸気は上。過熱器の所には水が入らない', () => {
    const [b] = evaluate('boiler-heater-20000').shapes.boilers
    expect([b!.elements, b!.water, b!.steam]).toEqual([1, 17 * 16_000, 9 * 160_000])
  })

  it.each([
    ['no-disperser', 'disperser'],
    ['disperser-hole', 'disperser'],
    ['disperser-extra', 'disperser'],
    ['no-element', 'element'],
    ['element-above', 'element'],
    ['elements-apart', 'element'],
    ['hole', 'hole'],
  ])('%s は組み上がらない（%s）', (id, problem) => {
    expect(evaluate(`boiler-shape-${id}`).shapes.broken.map((b) => b.problem)).toEqual([problem])
  })

  it('過熱器の上限に届くと、熱が余る', async () => {
    const slow = { ...values, get: (k: Parameters<typeof values.get>[0]) => (k === 'general.superheatingHeatTransfer' ? 3000 : values.get(k)) }
    const e = evaluateMk({ bp: rigs.get('boiler-heater-20000')!.fixture.toBlueprint(), values: slow, book: null, mode: 'saved', log: new AssumptionLog(), given: new Map(), climate: PLAINS, height: DEFAULT_HEIGHT })
    expect(e.thermal.boilers.map((b) => [b.capped, b.rate])).toEqual([[true, 60]])
    expect(thermalIssues(e.thermal).map((i) => i.message).join()).toContain('過熱器が足りない')
  })

  it('沸かないことと、蒸気の口がないことを知らせる', async () => {
    expect(await messages('boiler-cold')).toContain('水が沸きません')
    expect(await messages('boiler-shape-no-outlet')).toContain('蒸気を出す設定の口がありません')
    expect((await run(rigs.get('boiler-heater-20000')!.build)).probes!.find((p) => p.pos.join() === '0,0,1')!.values.map((v) => v.label)).toContain('できる蒸気')
  })
})
