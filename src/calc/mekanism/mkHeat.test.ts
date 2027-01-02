import { describe, expect, it } from 'vitest'
import { MkBuild, NONE, type MkOptions } from '../../../tests/fixtures/mekanism/mkBuild'
import { nbt } from '../../domain/nbt'
import type { Vec3 } from '../../domain/vec3'
import { AssumptionLog } from '../assumptionLog'
import type { CalcMode } from '../calcPlugin'
import { DEFAULT_HEIGHT, PLAINS, type DeviceContext } from './mkDevices'
import { evaluateHeat } from './mkHeat'
import { runMekanism } from './mkPlugin'
import { evaluateMk } from './mkPower'
import { loadMkValues } from './mkValues'

type Make = (b: MkBuild) => void
const build = (make: Make) => {
  const b = new MkBuild()
  make(b)
  return b.fx.toBlueprint()
}
const context = async (make: Make, mode: CalcMode = 'saved'): Promise<DeviceContext> => ({ bp: build(make), values: await loadMkValues(null), book: null, mode, log: new AssumptionLog(), given: new Map(), climate: PLAINS, height: DEFAULT_HEIGHT })
const heat = async (make: Make, mode?: CalcMode) => evaluateHeat(await context(make, mode))
const run = (make: Make) => runMekanism(build(make), { pack: null, ports: [] } as never)
const messages = async (make: Make) => (await run(make)).issues.map((i) => i.message).join('\n')

const FIRE: MkOptions = { data: { burnTime: nbt.int(100) } }
const WIRE = 'basic_thermodynamic_conductor'
const A: Vec3 = [0, 0, 0]

describe('熱', () => {
  it('[MK-HEATER] 薪の加熱器は 400、抵抗加熱器は使う電気の 0.6 倍の熱を作る', async () => {
    const input = async (id: string, o: MkOptions = {}, mode?: CalcMode) => (await heat((b) => b.device(A, id, o), mode)).at.get('0,0,0')!.input
    expect(await input('fuelwood_heater', FIRE)).toBe(400)
    expect(await input('fuelwood_heater', { items: { 0: ['minecraft:coal', 1] } })).toBe(400)
    expect(await input('fuelwood_heater')).toBe(0)
    expect(await input('fuelwood_heater', {}, 'running')).toBe(400)
    expect(await input('resistive_heater')).toBe(60)
    expect(await input('resistive_heater', { control: 1 })).toBe(0)
  })

  it('[MK-HEAT-FLOW] 出入りの等しくなる温度を出す。隣へ送る量は、隣の温度で変わらない', async () => {
    const alone = (await heat((b) => b.device(A, 'fuelwood_heater', FIRE))).at.get('0,0,0')!
    // 空気へ逃げる量：差 × 100 × 6 ÷ 10,015
    expect((alone.over * 100 * 6) / 10_015).toBeCloseTo(400)
    const { at } = await heat((b) => b.device(A, 'fuelwood_heater', FIRE).pipe([1, 0, 0], WIRE).pipe([2, 0, 0], 'ultimate_thermodynamic_conductor'))
    const [a, c, d] = ['0,0,0', '1,0,0', '2,0,0'].map((k) => at.get(k)!.over * at.get(k)!.capacity) as [number, number, number]
    expect((a * 6) / 10_015 + a / 10 - c / 10).toBeCloseTo(400)
    expect((c * 6) / 10_015 + (2 * c) / 10 - a / 10 - d / 10).toBeCloseTo(0)
    expect((d * 6) / 110_005 + d / 10 - c / 10).toBeCloseTo(0)
    // 輪につながった導体も解ける
    const ring = await heat((b) => ([[1, 0, 0], [2, 0, 0], [2, 0, 1], [1, 0, 1]] as Vec3[]).reduce((x, p) => x.pipe(p, WIRE), b.device(A, 'fuelwood_heater', FIRE)))
    const sum = [...ring.at.values()].reduce((s, n) => s + (n.over * n.capacity * 6) / 10_015, 0)
    expect(sum).toBeCloseTo(400)
  })

  it('[MK-HEAT-NET] つながない面と、赤石で切れた導体には流れない', async () => {
    const line = (sides = {}, redstone = false, f: Make = () => {}): Make => (b) => { b.device(A, 'fuelwood_heater', FIRE).pipe([1, 0, 0], WIRE, sides, redstone); f(b) }
    expect((await heat(line())).groups).toHaveLength(1)
    expect((await heat(line({ west: NONE }))).groups).toHaveLength(2)
    expect((await heat(line({}, true))).groups).toHaveLength(1)
    expect((await heat(line({}, true, (b) => b.block([1, 1, 0], 'minecraft:redstone_block')))).groups).toHaveLength(2)
  })

  it('[MK-HEAT-FLOW] 熱の発電機は、もらった熱でも電気を作る。上限がある', async () => {
    const make = async (f: Make) => evaluateMk(await context(f)).devices.find((d) => d.id === 'heat_generator')!.make
    const both = await make((b) => b.device(A, 'fuelwood_heater', FIRE).device([0, 1, 0], 'heat_generator'))
    expect(both).toBeGreaterThan(50)
    expect(await make((b) => b.device([0, 1, 0], 'heat_generator'))).toBe(0)
    const hot = nbt.list('compound', [nbt.compound({ energyUsage: nbt.string('100000') })])
    expect(await make((b) => b.device(A, 'resistive_heater', { data: { EnergyContainers: hot } }).device([0, 1, 0], 'heat_generator'))).toBe(510)
  })

  it('燃料がない、使う先がない、計算しない先を知らせる', async () => {
    expect(await messages((b) => b.device(A, 'fuelwood_heater'))).toBe('燃料がないので、熱を作りません。燃料を入れてください。')
    expect(await messages((b) => b.device(A, 'fuelwood_heater', FIRE))).toContain('使うブロックがつながっていません')
    const used: Make = (b) => b.device(A, 'fuelwood_heater', FIRE).device([0, 1, 0], 'heat_generator', { facing: 'west' })
    expect(await messages(used)).toBe('')
    const r = await run((b) => { b.device(A, 'fuelwood_heater', FIRE).pipe([1, 0, 0], WIRE); b.fx.place([2, 0, 0], 'mekanism:quantum_entangloporter', {}) })
    expect(r.issues).toEqual([])
    expect(r.assumptions.map((a) => a.message).join()).toContain('まだ計算していない')
    expect(r.summary.at(-1)!.label).toBe('Mekanism の熱 1')
    expect(r.probes!.find((p) => p.pos.join() === '0,0,0')!.values.map((v) => v.label)).toEqual(['1 tick に受ける熱', 'つり合ったあとの温度'])
    // 溶岩だけで動く発電機は、熱の一覧に出さない
    expect((await run((b) => b.device(A, 'heat_generator', { fluid: ['minecraft:lava', 9000] }))).summary.some((s) => s.label.startsWith('Mekanism の熱'))).toBe(false)
  })
})
