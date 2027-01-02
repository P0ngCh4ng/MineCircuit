import { describe, expect, it } from 'vitest'
import { MkBuild, NONE, PULL, PUSH, type Connections } from '../../../tests/fixtures/mekanism/mkBuild'
import { thermalRigs } from '../../../tests/fixtures/mekanism/mkThermalRigs'
import { turbineParts, turbineRigs } from '../../../tests/fixtures/mekanism/mkTurbineRigs'
import { box } from '../../../tests/fixtures/mekanism/mkShapeRigs'
import { AssumptionLog } from '../assumptionLog'
import { DEFAULT_HEIGHT, PLAINS } from './mkDevices'
import { runMekanism } from './mkPlugin'
import { evaluateMk, type MkEvaluation } from './mkPower'
import { loadMkValues } from './mkValues'

const values = await loadMkValues(null)
const rigs = new Map(turbineRigs().map((r) => [r.id.slice('turbine-'.length), r.build]))
const evaluate = (b: MkBuild): MkEvaluation => evaluateMk({ bp: b.fx.toBlueprint(), values, book: null, mode: 'saved', log: new AssumptionLog(), given: new Map(), climate: PLAINS, height: DEFAULT_HEIGHT })
const run = (b: MkBuild) => runMekanism(b.fx.toBlueprint(), { pack: null, ports: [], mode: 'saved' } as never)
const messages = async (b: MkBuild) => (await run(b)).issues.map((i) => i.message).join()

describe('蒸気タービン', () => {
  it('[MK-TURBINE] 通気口、圧力分散器の段の広さ、羽根とコイルの数で、作る電気が決まる', () => {
    const of = (id: string) => evaluate(rigs.get(id)!).turbines.map((t) => [t.most, Math.round(t.perSteam * 10_000), Math.round(t.device.make)])
    expect(of('vents-1')).toEqual([[32_000, 7142, 22_854]])
    expect(of('dispersers')).toEqual([[256_000, 3571, 91_418]])
    expect(of('coils-1')).toEqual([[32_000, 14_284, 45_709]])
    expect(of('coils-2')).toEqual([[32_000, 28_568, 91_418]])
  })

  it('[MK-CONDENSE] 復水器の数だけ、蒸気が水に戻る', () => {
    expect(evaluate(rigs.get('water-one')!).turbines[0]!.condensed).toBe(64_000)
    expect(evaluate(rigs.get('water-none')!).turbines[0]!.condensed).toBe(0)
  })

  it.each([
    ['long-19', 'size'],
    ['even', 'even'],
    ['no-complex', 'complex'],
    ['two-complexes', 'complex'],
    ['rotor-gap', 'rotor'],
    ['rotor-aside', 'rotor'],
    ['rotor-above', 'rotor'],
    ['narrow', 'narrow'],
    ['no-coil', 'coil'],
    ['coil-aside', 'coil'],
    ['coil-apart', 'coil'],
    ['ring-hole', 'ring'],
    ['ring-extra', 'ring'],
    ['condenser-below', 'condenser'],
    ['vent-below', 'vent'],
    ['edge-vent', 'edge'],
  ])('[MK-TURBINE-SHAPE] %s は組み上がらない（%s）', (id, problem) => {
    expect(evaluate(rigs.get(`shape-${id}`)!).shapes.broken.map((b) => b.problem)).toEqual([problem])
  })

  it('動かない理由を知らせる', async () => {
    expect(await messages(rigs.get('blades-0')!)).toContain('羽根がない')
    expect(await messages(rigs.get('vents-0')!)).toContain('通気口がない')
    expect(await messages(rigs.get('no-rotor')!)).toContain('ローターがない')
    expect(await messages(rigs.get('least')!)).toContain('5 × 5')
    const b = new MkBuild()
    box(b, [0, 0, 0], 'turbine_casing', { size: [5, 5, 5], with: turbineParts({ with: { '4,1,2': 'turbine_casing', '2,4,2': 'turbine_casing', '2,1,2': 'turbine_rotor' } }) })
    expect(await messages(b)).toContain('口がありません')
    expect(await messages(b)).toContain('羽根がない')
  })

  it('使う蒸気と、戻る水を出す', async () => {
    const r = await run(rigs.get('shape-condenser-above')!)
    const texts = r.probes!.flatMap((p) => p.values.map((v) => `${v.label} ${v.value.value}`))
    expect(texts).toContain('使う蒸気 32,000 mB/t（上限 32,000 mB/t）')
    expect(texts).toContain('水に戻る量 32,000 mB/t')
    expect(r.assumptions.map((a) => a.message).join()).toContain('足りるだけ来る')
  })
})

describe('[MK-STEAM] ボイラーの蒸気', () => {
  const TUBE = 'ultimate_pressurized_tube'
  /** 西の面に口のあるタービン */
  const turbine = (b: MkBuild, z: number, blocks = {}): void => void box(b, [7, 0, z], 'turbine_casing', { size: [5, 5, 5], with: turbineParts({ with: { '0,2,2': 'turbine_valve', ...blocks } }) })
  /** 1,2,0 の管に蒸気を出すボイラーと、管の先（6,2,2）のタービン */
  const plant = ({ first = {}, last = {}, redstone = false, blocks = {} }: { first?: Connections; last?: Connections; redstone?: boolean; blocks?: object } = {}): MkBuild => {
    const b = thermalRigs().find((r) => r.id === 'boiler-heater-20000')!.build
    b.pipe([1, 2, 0], TUBE, first, redstone)
    for (const x of [3, 4, 5, 6]) b.pipe([x, 2, 0], TUBE)
    b.block([2, 2, 0], `mekanism:${TUBE}`)
    turbine(b.pipe([6, 2, 1], TUBE).pipe([6, 2, 2], TUBE, last), 0, blocks)
    return b
  }

  it('つながったボイラーの蒸気だけで動く', async () => {
    const e = evaluate(plant())
    const { rate } = e.thermal.boilers[0]!
    expect(rate).toBeGreaterThan(100)
    expect(e.turbines.map((t) => [t.fed, t.used])).toEqual([[true, rate]])
    const r = await run(plant())
    expect(r.issues.map((i) => i.message).join()).toContain('ボイラーの蒸気が足りない')
    expect(r.assumptions.map((a) => a.message).join()).toContain('ボイラーの蒸気だけで動く')
  })

  it('2 つのタービンで分ける。通気口のないタービンは使わない', () => {
    const b = plant()
    for (const z of [3, 4, 5, 6, 7, 8]) b.pipe([6, 2, z], TUBE)
    turbine(b, 6)
    const two = evaluate(b)
    const { rate } = two.thermal.boilers[0]!
    expect(two.turbines.map((t) => t.used)).toEqual([rate / 2, rate / 2])
    expect(evaluate(plant({ blocks: { '1,2,0': 'turbine_casing' } })).turbines.map((t) => [t.fed, t.used])).toEqual([[true, 0]])
  })

  it.each([
    ['つながない面', { first: { south: NONE } }],
    ['送る面', { first: { south: PUSH } }],
    ['つながない先', { first: { east: NONE } }],
    ['引き出す面', { last: { east: PULL } }],
    ['赤石で切った管', { redstone: true }],
  ])('%s では届かない', (_name, o) => {
    const b = plant(o)
    b.block([0, 2, 0], 'minecraft:redstone_block')
    expect(evaluate(b).turbines.map((t) => t.fed)).toEqual([false])
  })
})
