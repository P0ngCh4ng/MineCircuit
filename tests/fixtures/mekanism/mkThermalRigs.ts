// 蒸発塔とボイラーの試験台（docs/mekanism.md「組み立てる形」）。
import { nbt } from '../../../src/domain/nbt'
import type { Vec3 } from '../../../src/domain/vec3'
import { PULL, type MkBuild, type MkOptions } from './mkBuild'
import { rig, type MkRig } from './mkRigs'
import { box, type Blocks } from './mkShapeRigs'

const COAL: MkOptions = { data: { burnTime: nbt.int(1_000_000) } }
/** 西の隣へ熱を送る抵抗加熱器と、そのキューブ */
export const resistive = (b: MkBuild, [x, y, z]: Vec3, usage: number): MkBuild =>
  b
    .device([x, y, z], 'resistive_heater', { facing: 'south', data: { EnergyContainers: nbt.list('compound', [nbt.compound({ Container: nbt.byte(0), stored: nbt.string(String(usage * 400)), energyUsage: nbt.string(String(usage)) })]) } })
    .device([x + 1, y, z], 'ultimate_energy_cube', { facing: 'west', energy: 256_000_000 })
const WATER: MkOptions = { fluid: ['minecraft:water', 2_147_483_647], props: { active: 'true' }, data: { activeState: nbt.byte(1) } }

export function thermalRigs(): MkRig[] {
  const rigs: MkRig[] = []
  const add = (id: string, rules: readonly string[], collects: Vec3, f: (b: MkBuild) => void): void => void rigs.push(rig(id, rules, f, { collects, piped: true }))

  /** 南北 2 の位置から建てる塔。上の縁から水を入れ、北の口から塩水を取り出す */
  const tower = (id: string, rules: readonly string[], height: number, f: (b: MkBuild) => void, blocks: Blocks = {}, size: Vec3 = [4, height, 4]): void =>
    add(`tower-${id}`, rules, [1, 1, 0], (b) => {
      const top = height - 1
      box(b, [0, 0, 2], 'thermal_evaporation_block', {
        size,
        with: {
          ...Object.fromEntries([[1, 1], [1, 2], [2, 1], [2, 2]].map(([x, z]) => [`${x},${top},${z}`, ''])),
          ...Object.fromEntries([[0, 0], [3, 0], [0, 3], [3, 3]].map(([x, z]) => [`${x},${top},${z}`, ''])),
          '2,1,0': 'thermal_evaporation_controller',
          '1,1,0': 'thermal_evaporation_valve',
          [`1,${top},0`]: 'thermal_evaporation_valve',
          '3,1,1': 'thermal_evaporation_valve',
          ...blocks,
        },
      })
      b.device([1, height, 2], 'creative_fluid_tank', WATER).pipe([1, 1, 1], 'ultimate_mechanical_pipe', { south: PULL }).device([1, 1, 0], 'ultimate_fluid_tank')
      f(b)
    })
  const SOLAR = 'advanced_solar_generator'
  const suns = (height: number, n: number): Blocks => Object.fromEntries(['0,0', '3,3', '3,0', '0,3'].slice(0, n).map((c) => [c.replace(',', `,${height - 1},`), SOLAR]))
  for (const n of [0, 1, 2, 4]) tower(`sun-${n}`, ['MK-TOWER'], 4, () => {}, suns(4, n))
  for (const h of [3, 9, 18]) tower(`height-${h}`, ['MK-TOWER'], h, () => {}, suns(h, 4))
  for (const usage of [100, 400, 2000]) tower(`heater-${usage}`, ['MK-TOWER', 'MK-HEAT-SHAPE'], 4, (b) => resistive(b, [4, 1, 3], usage))
  tower('coal', ['MK-TOWER', 'MK-HEAT-SHAPE'], 6, (b) => b.device([4, 1, 3], 'fuelwood_heater', COAL), suns(6, 2))
  tower('conductor', ['MK-TOWER', 'MK-HEAT-SHAPE'], 4, (b) => resistive(b.pipe([4, 1, 3], 'ultimate_thermodynamic_conductor'), [5, 1, 3], 2000))
  tower('heater-wall', ['MK-TOWER', 'MK-HEAT-SHAPE'], 4, (b) => resistive(b, [4, 1, 3], 2000), { '3,1,1': 'thermal_evaporation_block' })
  const SHAPE = ['MK-SHAPE', 'MK-TOWER']
  const heated = (id: string, blocks: Blocks, size?: Vec3): void => tower(`shape-${id}`, SHAPE, 4, (b) => resistive(b, [size ? size[0] : 4, 1, 3], 2000), blocks, size)
  heated('no-controller', { '2,1,0': 'thermal_evaporation_block' })
  heated('two-controllers', { '2,2,0': 'thermal_evaporation_controller' })
  heated('corner-wall', { '0,3,0': 'thermal_evaporation_block' })
  heated('corner-stone', { '0,3,0': 'minecraft:stone' })
  heated('top-edge-hole', { '2,3,0': '' })
  heated('top-edge-glass', { '2,3,0': 'structural_glass' })
  heated('roof', { '1,3,1': 'minecraft:stone' })
  heated('roof-wall', { '1,3,1': 'thermal_evaporation_block' })
  heated('glass', { '1,2,0': 'structural_glass', '2,2,0': 'structural_glass' })
  heated('bottom-hole', { '1,0,1': '' })
  heated('bottom-edge-valve', { '1,0,0': 'thermal_evaporation_valve' })
  heated('inner', { '1,1,1': 'minecraft:stone' })

  /** 上の口から水を入れ、北の口から蒸気を出す */
  const boiler = (id: string, rules: readonly string[], f: (b: MkBuild) => void, blocks: Blocks = {}, size: Vec3 = [3, 4, 3]): void =>
    add(`boiler-${id}`, rules, [1, size[1] - 2, 0], (b) => {
      const low = size[1] - 2
      const inner = { ...Object.fromEntries(Array.from({ length: (size[0] - 2) * (size[2] - 2) }, (_, i) => [`${1 + (i % (size[0] - 2))},${low},${1 + Math.floor(i / (size[0] - 2))}`, 'pressure_disperser'])), '1,1,1': 'superheating_element' }
      box(b, [0, 0, 1], 'boiler_casing', { size, with: { ...inner, [`1,${size[1] - 1},1`]: 'boiler_valve', [`1,${low},0`]: ['boiler_valve', { props: { mode: 'output_steam' } }], ...blocks } })
      b.device([1, size[1], 2], 'creative_fluid_tank', WATER).device([1, low, 0], 'ultimate_chemical_tank')
      f(b)
    })
  for (const usage of [300, 2000, 20_000, 200_000]) boiler(`heater-${usage}`, ['MK-BOIL', 'MK-HEAT-SHAPE'], (b) => resistive(b, [3, 1, 2], usage))
  boiler('cold', ['MK-BOIL'], () => {})
  boiler('coal', ['MK-BOIL', 'MK-HEAT-SHAPE'], (b) => b.device([3, 1, 2], 'fuelwood_heater', COAL).device([1, 1, 4], 'fuelwood_heater', COAL))
  boiler('conductor', ['MK-BOIL', 'MK-HEAT-SHAPE'], (b) => resistive(b.pipe([3, 1, 2], 'elite_thermodynamic_conductor'), [4, 1, 2], 20_000))
  boiler('big', ['MK-BOIL', 'MK-BOILER'], (b) => resistive(b, [5, 1, 2], 100_000), { '2,1,1': 'superheating_element', '2,1,2': 'superheating_element', '2,2,2': 'superheating_element' }, [5, 6, 4])
  const hot = (id: string, blocks: Blocks, size?: Vec3): void => boiler(`shape-${id}`, ['MK-BOILER'], (b) => resistive(b, [(size ?? [3])[0], 1, 2], 20_000), blocks, size)
  hot('no-element', { '1,1,1': '' })
  hot('no-disperser', { '1,2,1': '' })
  hot('disperser-hole', { '2,2,1': '' }, [4, 4, 3])
  hot('disperser-two', { '1,3,1': 'pressure_disperser' }, [3, 5, 3])
  hot('disperser-extra', { '1,2,1': 'pressure_disperser' }, [3, 5, 3])
  hot('element-above', { '1,2,1': 'superheating_element', '1,1,1': 'pressure_disperser' })
  hot('elements-apart', { '3,1,1': 'superheating_element' }, [5, 4, 3])
  hot('elements-two', { '2,1,1': 'superheating_element' }, [5, 4, 3])
  hot('hole', { '0,0,0': '' })
  hot('glass', { '0,1,1': 'structural_glass' })
  hot('heater-glass', { '2,1,1': 'structural_glass' })
  hot('no-outlet', { '1,2,0': 'boiler_valve' })
  hot('coolant-outlet', { '1,2,0': ['boiler_valve', { props: { mode: 'output_coolant' } }] })
  return rigs
}
