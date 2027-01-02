// Mekanism の熱の試験台（docs/mekanism.md「ゲームと比べる」）。計算したつり合いの熱を入れて置き、ゲームで変わらないことを見る。
import { DIRECTIONS, directionVector } from '../../../src/domain/direction'
import { nbt } from '../../../src/domain/nbt'
import { addVec3, type Vec3 } from '../../../src/domain/vec3'
import type { HeatEvaluation } from '../../../src/calc/mekanism/mkHeat'
import { MkBuild, NONE, PULL, PUSH, type Connections, type MkOptions } from './mkBuild'
import type { MkRig } from './mkRigs'

const TIERS = ['basic', 'advanced', 'elite', 'ultimate'] as const
const COAL: MkOptions = { data: { burnTime: nbt.int(1_000_000) } }
const LAVA: MkOptions = { fluid: ['minecraft:lava', 24_000] }
const C = (tier: string): string => `${tier}_thermodynamic_conductor`

export function heatRigs(): MkRig[] {
  const rigs: MkRig[] = []
  const add = (id: string, rules: readonly string[], f: (b: MkBuild) => void, more: Partial<MkRig> = {}): void => {
    const b = new MkBuild()
    f(b)
    rigs.push({ id: `heat-${id}`, rules, build: b, fixture: b.fx, heat: true, ...more })
  }
  const [FLOW, NET, HEATER] = ['MK-HEAT-FLOW', 'MK-HEAT-NET', 'MK-HEATER']
  const middle: Vec3 = [2, 2, 2]
  add('fuelwood', [HEATER!], (b) => b.device(middle, 'fuelwood_heater', COAL))
  add('fuelwood-item', [HEATER!], (b) => b.device(middle, 'fuelwood_heater', { items: { 0: ['minecraft:coal', 64] } }))
  add('fuelwood-cold', [HEATER!], (b) => b.device(middle, 'fuelwood_heater').pipe([3, 2, 2], C('basic')))
  /** 電気を切らさない抵抗加熱器。東から受ける */
  const resistive = (b: MkBuild, pos: Vec3, usage: number, o: MkOptions = {}): MkBuild =>
    b
      .device(pos, 'resistive_heater', { facing: 'south', ...o, data: { EnergyContainers: nbt.list('compound', [nbt.compound({ Container: nbt.byte(0), stored: nbt.string(String(usage * 400)), energyUsage: nbt.string(String(usage)) })]) } })
      .device(addVec3(pos, [1, 0, 0]), 'ultimate_energy_cube', { facing: 'west', energy: 256_000_000 })
  for (const usage of [100, 5000]) add(`resistive-${usage}`, [HEATER!], (b) => resistive(b, middle, usage))
  for (const control of [1, 2]) add(`resistive-redstone-${control}`, [HEATER!], (b) => resistive(b, middle, 100, { control }))

  const line = (id: string, n: number, tier: string, rules: readonly string[], sides: readonly Connections[] = [], redstone = false, f: (b: MkBuild) => void = () => {}): void =>
    add(id, rules, (b) => {
      b.device([0, 1, 1], 'fuelwood_heater', COAL)
      for (let i = 0; i < n; i++) b.pipe([1 + i, 1, 1], C(tier), sides[i], redstone)
      f(b)
    })
  for (const tier of TIERS) for (const n of [1, 4]) line(`line-${tier}-${n}`, n, tier, [FLOW!])
  for (const [name, side] of [['push', PUSH], ['pull', PULL], ['none', NONE]] as const) {
    line(`side-heater-${name}`, 2, 'basic', [NET!], [{ west: side }])
    line(`side-east-${name}`, 2, 'basic', [NET!], [{ east: side }])
    line(`side-west-${name}`, 2, 'basic', [NET!], [{}, { west: side }])
  }
  for (const on of [false, true]) line(`redstone-${on}`, 2, 'basic', [NET!], [], true, (b) => on && b.block([1, 2, 1], 'minecraft:redstone_block'))
  add('mixed', [FLOW!, NET!], (b) => TIERS.reduce((x, t, i) => x.pipe([1 + i, 1, 1], C(t)), b.device([0, 1, 1], 'fuelwood_heater', COAL)).pipe([2, 1, 2], C('elite')).pipe([3, 1, 2], C('elite')))
  add('two-heaters', [FLOW!], (b) => b.device([0, 1, 1], 'fuelwood_heater', COAL).device([1, 1, 1], 'fuelwood_heater'))
  add('two-kinds', [FLOW!], (b) => resistive(b.device([1, 1, 1], 'fuelwood_heater', COAL), [2, 1, 1], 700))

  // 熱の発電機。下だけで熱を送り、どの面でも受ける。作った電気は前（西）のキューブで受ける
  const sink: Vec3 = [0, 2, 2]
  const generator = (id: string, o: MkOptions, f: (b: MkBuild) => void): void =>
    add(`generator-${id}`, [FLOW!, 'MK-HEAT'], (b) => {
      b.device(sink, 'ultimate_energy_cube', { facing: 'north', ejects: false }).device([1, 2, 2], 'heat_generator', { facing: 'west', ...o })
      f(b)
    }, { sink })
  const at: Vec3 = [1, 2, 2]
  for (const d of DIRECTIONS) {
    if (d === 'west') continue
    const next = addVec3(at, directionVector(d))
    generator(`heater-${d}`, {}, (b) => b.device(next, 'fuelwood_heater', COAL))
    generator(`conductor-${d}`, LAVA, (b) => b.pipe(next, C('advanced')))
  }
  generator('line', {}, (b) => b.device([1, 0, 2], 'fuelwood_heater', COAL).pipe([1, 1, 2], C('elite')))
  generator('most', LAVA, (b) => resistive(b, [1, 1, 2], 20_000))
  return rigs
}

/** 計算したつり合いの熱を、つながったあとに入れる命令。置いた直後はつながっておらず、熱が失われる */
export const preheat = (heat: HeatEvaluation): { readonly pos: Vec3; readonly data: string }[] =>
  [...heat.at.values()].map(({ pos, temperature, capacity }) => ({ pos, data: `{HeatCapacitors:[{Container:0b,stored:${temperature * capacity}d,heatCapacity:${capacity}d}]}` }))
