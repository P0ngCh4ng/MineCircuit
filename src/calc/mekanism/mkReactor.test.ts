import { describe, expect, it } from 'vitest'
import { MkBuild, type MkOptions } from '../../../tests/fixtures/mekanism/mkBuild'
import { reactorRigs } from '../../../tests/fixtures/mekanism/mkReactorRigs'
import { box } from '../../../tests/fixtures/mekanism/mkShapeRigs'
import { turbineParts } from '../../../tests/fixtures/mekanism/mkTurbineRigs'
import { nbt } from '../../domain/nbt'
import type { Vec3 } from '../../domain/vec3'
import { AssumptionLog } from '../assumptionLog'
import { DEFAULT_HEIGHT, PLAINS } from './mkDevices'
import { MK_RATE_PORT, runMekanism } from './mkPlugin'
import { evaluateMk, type MkEvaluation } from './mkPower'
import { loadMkValues } from './mkValues'

const values = await loadMkValues(null)
const rigs = new Map(reactorRigs().map((r) => [r.id, r]))
const build = (id: string): MkBuild => reactorRigs().find((r) => r.id === id)!.build
const evaluate = (b: MkBuild, rates?: ReadonlyMap<string, number>): MkEvaluation => evaluateMk({ bp: b.fx.toBlueprint(), values, book: null, mode: 'saved', log: new AssumptionLog(), given: new Map(), ...(rates ? { rates } : {}), climate: PLAINS, height: DEFAULT_HEIGHT })
const of = (id: string): MkEvaluation => evaluate(rigs.get(id)!.build, rigs.get(id)!.rates)
const run = (b: MkBuild, rate?: readonly [Vec3, number?]) =>
  runMekanism(b.fx.toBlueprint(), { pack: null, ports: rate ? [{ kind: MK_RATE_PORT, pos: rate[0], params: rate[1] === undefined ? {} : { rate: rate[1] } }] : [], mode: 'saved' } as never)
const messages = async (...args: Parameters<typeof run>) => (await run(...args)).issues.map((i) => i.message).join()
const texts = async (...args: Parameters<typeof run>) => (await run(...args)).probes!.flatMap((p) => p.values.map((v) => `${v.label} ${v.value.value}`))
const problems = (id: string) => of(id).shapes.broken.map((b) => b.problem)

describe('核分裂炉', () => {
  it.each([
    ['no-rod', 'rod'],
    ['no-fuel', 'rod'],
    ['empty', 'fuel'],
    ['two-rods', 'rod'],
    ['rod-high', 'rod'],
    ['rod-below', 'rod'],
    ['fuel-gap', 'rod'],
    ['hole', 'hole'],
    ['other-glass', 'hole'],
    ['inner-stone', 'inner'],
    ['water-open', 'wet'],
    ['lava-open', 'wet'],
  ])('[MK-FISSION-SHAPE] %s は組み上がらない（%s）', (id, problem) => {
    expect(problems(`fission-shape-${id}`)).toEqual([problem])
  })

  it('[MK-FISSION] 燃やす量と燃料集合体の並びで、温度と蒸気が決まる', () => {
    const [first] = of('fission-default').fissions
    expect([first!.rate, Math.round(first!.coolant)]).toEqual([0.1, 1997])
    // 燃料集合体 1 個では、1 mB/t まで
    expect(of('fission-rate-2').fissions[0]!.rate).toBe(1)
    expect(of('fission-hot-20').fissions[0]!.temperature).toBeLessThan(1200)
    expect(of('fission-hot-27').fissions[0]!.temperature).toBeGreaterThan(1200)
  })

  it('沸く温度に届かなければ、蒸気はできない', () => {
    const [cold] = evaluate(build('fission-default'), new Map([['0,0,1', 0]])).fissions
    expect([cold!.temperature, cold!.coolant]).toEqual([300, 0])
  })

  it('速さを仮の入出力から読み、熱すぎれば知らせる', async () => {
    const hot = build('fission-hot-27')
    expect(await messages(hot, [[0, 0, 1], 27])).toMatch(/壊れ始めます。燃やす速さを 23\.\d+ mB/)
    expect(await messages(hot, [[0, 0, 1], 20])).not.toContain('壊れ始めます')
    expect((await texts(hot, [[0, 0, 1]])).join()).toContain('減る水と、できる蒸気 0 mB/t')
    expect((await run(hot)).assumptions.map((a) => a.message).join()).toContain('核分裂炉と核融合炉は動いていて')
  })

  it('口の設定が足りなければ知らせる', async () => {
    const b = new MkBuild()
    box(b, [0, 0, 0], 'fission_reactor_casing', { size: [3, 4, 3], with: { '1,1,1': 'fission_fuel_assembly', '1,2,1': 'control_rod_assembly' } })
    const text = await messages(b)
    expect(text).toContain('燃料と冷却材を入れる')
    expect(text).toContain('熱い冷却材を出す')
    expect(text).toContain('廃棄物を出す')
  })

  it('[MK-SODIUM] ボイラーにつながった炉は、ナトリウムで冷やし、熱をボイラーへ運ぶ', async () => {
    const e = of('fission-boiler')
    expect(e.fissions.map((f) => [f.sodium, Math.round(f.coolant)])).toEqual([[true, 19_968]])
    expect(e.thermal.boilers.map((b) => b.hot)).toEqual([true])
    expect(e.thermal.boilers[0]!.rate).toBeGreaterThan(1900)
    expect(await texts(build('fission-boiler'))).toContainEqual(expect.stringContaining('熱くなるナトリウム'))
    const b = build('fission-boiler')
    b.device([7, 1, 1], 'boiler_valve', { props: { mode: 'input' } })
    expect(await messages(b)).toContain('冷えたナトリウムを出す')
  })

  it('[MK-STEAM] 炉の蒸気でタービンが回る', () => {
    const b = build('fission-default')
    b.pipe([1, 1, 0], 'ultimate_pressurized_tube')
    for (const x of [2, 3, 4]) b.pipe([x, 1, 0], 'ultimate_pressurized_tube')
    box(b, [5, 0, 0], 'turbine_casing', { size: [5, 5, 5], with: turbineParts({ with: { '0,1,1': 'turbine_valve' } }) })
    b.pipe([4, 1, 1], 'ultimate_pressurized_tube')
    const e = evaluate(b)
    expect(e.turbines.map((t) => [t.fed, Math.round(t.used)])).toEqual([[true, 1997]])
  })
})

describe('核融合炉', () => {
  it.each([
    ['no-controller', 'controller'],
    ['controller-aside', 'top'],
    ['two-controllers', 'controller'],
    ['edge-glass', 'edge'],
    ['face-other-glass', 'hole'],
    ['hole', 'hole'],
    ['inner', 'inner'],
  ])('[MK-FUSION-SHAPE] %s は組み上がらない（%s）', (id, problem) => {
    expect(problems(`fusion-shape-${id}`)).toEqual([problem])
  })

  it('[MK-FUSION] 入れる速さと水で、電気と蒸気が決まる', () => {
    const made = (id: string) => of(id).fusions.map((f) => [f.rate, Math.round(f.device.make), f.steam])
    expect(made('fusion-default')).toEqual([[2, 1_000_000, 0]])
    expect(made('fusion-rate-3')).toEqual([[2, 1_000_000, 0]])
    expect(made('fusion-rate-4')).toEqual([[4, 2_000_000, 0]])
    expect(made('fusion-water-6')).toEqual([[6, 750_000, 900_000]])
    // 始めの速さのままでは、水が入らない
    expect(made('fusion-water')).toEqual([[2, 1_000_000, 0]])
  })

  it('動かない理由と値を出す', async () => {
    const water = build('fusion-water')
    expect(await messages(water)).toContain('水が入りません')
    expect(await messages(water, [[0, 2, 3], 0])).toContain('燃え続けません')
    expect(await messages(water, [[0, 2, 3], 6])).not.toContain('水が入りません')
    expect(await texts(water, [[0, 2, 3], 6])).toContain('できる蒸気 900,000 mB/t')
    expect((await run(water)).assumptions.map((a) => a.message).join()).toContain('口に液体の管かタンクがある')
    expect((await run(build('fusion-default'))).assumptions.map((a) => a.message).join()).toContain('水で冷やさない')
    expect(await texts(build('fusion-default'))).toContain('燃料を入れる速さ 2 mB/t')
    const b = build('fusion-port-in')
    b.device([2, 2, 5], 'fusion_reactor_port').device([0, 3, 3], 'fusion_reactor_port').device([2, 0, 3], 'fusion_reactor_frame')
    const text = await messages(b)
    expect(text).toContain('出す設定の口がありません')
    expect(text).toContain('レーザー集束行列がありません')
  })
})

describe('SPS', () => {
  it.each([
    ['loose-coil', 'coilport'],
    ['hole', 'hole'],
    ['edge-glass', 'edge'],
    ['inner', 'inner'],
  ])('[MK-SPS-SHAPE] %s は組み上がらない（%s）', (id, problem) => {
    expect(problems(`sps-shape-${id}`)).toEqual([problem])
  })

  it('[MK-SPS] コイルのある口が受けた電気だけを使う', async () => {
    const power = (id: string) => [...of(id).sps.values()]
    expect(power('sps-coils-0')).toEqual([0])
    expect(power('sps-coils-1')).toEqual([256_000])
    expect(power('sps-coils-2')).toEqual([512_000])
    expect(power('sps-port-only')).toEqual([256_000])
    const shown = await texts(build('sps-coils-2'))
    expect(shown).toContain('受ける電気（多くて） 512,000 J/t')
    expect(shown).toContain('使うポロニウム 10.24 mB/秒')
  })

  it('足りない物を知らせる', async () => {
    expect(await messages(build('sps-coils-0'))).toContain('SPS にコイルがない')
    const out = { data: { activeState: nbt.byte(1) } }
    const one = (port: MkOptions) => {
      const b = build('sps-coils-1')
      for (const pos of [[1, 3, 4], [3, 6, 4], [3, 3, 1]] as Vec3[]) b.device(pos, 'sps_port', port)
      return b
    }
    expect(await messages(one({}))).toContain('反物質を出す設定の口がありません')
    expect(await messages(one(out))).toContain('ポロニウムを入れる設定の口がありません')
  })
})
