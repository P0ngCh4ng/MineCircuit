// 蒸気タービンの試験台（docs/mekanism.md「組み立てる形」）。
import { nbt } from '../../../src/domain/nbt'
import type { Vec3 } from '../../../src/domain/vec3'
import { PULL, type Connections, type MkBuild, type MkOptions } from './mkBuild'
import { resistive } from './mkThermalRigs'
import { rig, sink, type MkRig } from './mkRigs'
import { box, type Blocks } from './mkShapeRigs'

const steam = (amount: number): MkOptions => ({ gas: ['mekanism:steam', amount], config: { 2: { bottom: 4, front: 1 } } })
const WATER_TANK = 'ultimate_fluid_tank'

interface Spec {
  readonly size?: Vec3
  /** 回転機構の段 */
  readonly level?: number
  readonly blades?: number
  readonly vents?: number
  readonly coils?: number
  readonly with?: Blocks
}

/** 壁の中と、真ん中の柱。口は東と上。通気口は、回転機構の段の北の壁から並べる */
export function turbineParts({ size = [5, 5, 5], level = 2, blades = 2, vents = 1, coils = 1, with: blocks = {} }: Spec): Blocks {
  const [x, z] = [(size[0] - 1) / 2, (size[2] - 1) / 2]
  const radius = Math.min(x, z) - 1
  const made: Record<string, Blocks[string]> = {}
  for (let y = 1; y < level; y++) {
    const n = Math.min(2, Math.max(0, blades - (y - 1) * 2))
    made[`${x},${y},${z}`] = ['turbine_rotor', { data: { blades: nbt.int(n), position: nbt.int(y - 1) } }]
  }
  for (let a = -radius; a <= radius; a++) for (let c = -radius; c <= radius; c++) made[`${x + a},${level},${z + c}`] = a === 0 && c === 0 ? 'rotational_complex' : 'pressure_disperser'
  for (let i = 0; i < coils; i++) made[`${x + i},${level + 1},${z}`] = 'electromagnetic_coil'
  const walls = [0, size[2] - 1].flatMap((side) => Array.from({ length: size[0] - 2 }, (_, i) => `${i + 1},${level},${side}`))
  for (const at of walls.slice(0, vents)) made[at] = 'turbine_vent'
  return { ...made, [`${size[0] - 1},1,${z}`]: 'turbine_valve', [`${x},${size[1] - 1},${z}`]: 'turbine_valve', ...blocks }
}

export function turbineRigs(): MkRig[] {
  const rigs: MkRig[] = []
  /** 上の口から蒸気を入れ、東の口から電気を出す */
  const spin = (id: string, rules: readonly string[], o: Spec = {}, f: (b: MkBuild) => void = () => {}): void => {
    const size = o.size ?? [5, 5, 5]
    const [x, z] = [(size[0] - 1) >> 1, (size[2] - 1) >> 1]
    const to: Vec3 = [size[0], 1, z + 1]
    rigs.push(
      rig(`turbine-${id}`, rules, (b) => {
        box(b, [0, 0, 1], 'turbine_casing', { size, with: turbineParts(o) })
        f(sink(b.device([x, size[1], z + 1], 'creative_chemical_tank', steam(2 ** 52)), to))
      }, { sink: to, piped: true }),
    )
  }
  const RUN = ['MK-TURBINE']
  for (const vents of [0, 1, 3, 6]) spin(`vents-${vents}`, RUN, { vents })
  spin('dispersers', RUN, { blades: 1, vents: 6, with: { '0,2,1': 'turbine_vent', '0,2,2': 'turbine_vent', '0,2,3': 'turbine_vent', '1,3,0': 'turbine_vent', '4,2,2': 'turbine_vent' } })
  spin('vent-roof', RUN, { with: { '1,4,1': 'turbine_vent', '3,3,4': 'turbine_vent' } })
  for (const blades of [0, 1]) spin(`blades-${blades}`, RUN, { blades })
  for (const coils of [1, 2]) spin(`coils-${coils}`, RUN, { size: [5, 8, 5], level: 5, blades: 8, coils })
  spin('tall', RUN, { size: [5, 9, 5], level: 6, blades: 10, coils: 2 })
  spin('wide', RUN, { size: [7, 7, 7], level: 4, blades: 6, coils: 2 })
  spin('oblong', RUN, { size: [7, 5, 5] })
  spin('long-17', RUN, { size: [17, 5, 5] })
  spin('least', RUN, { size: [3, 5, 3] })
  spin('no-rotor', RUN, { size: [5, 4, 5], level: 1 })
  spin('glass', RUN, { with: { '0,2,2': 'structural_glass', '1,1,0': 'structural_glass' } })

  const SHAPE = ['MK-TURBINE-SHAPE']
  const shape = (id: string, blocks: Blocks, o: Spec = {}): void => spin(`shape-${id}`, SHAPE, { ...o, with: blocks })
  shape('long-19', {}, { size: [19, 5, 5] })
  shape('narrow', {}, { size: [5, 10, 5], level: 7, blades: 12 })
  shape('even', { '3,1,2': '' }, { size: [6, 5, 5], level: 2 })
  shape('hole', { '0,2,2': '' })
  shape('edge-vent', { '0,2,0': 'turbine_vent' })
  shape('inner-stone', { '1,1,1': 'minecraft:stone' })
  shape('no-complex', { '2,2,2': '' })
  shape('two-complexes', { '1,1,1': 'rotational_complex' })
  shape('rotor-gap', { '2,1,2': '' })
  shape('rotor-aside', { '1,1,2': 'turbine_rotor' })
  shape('rotor-above', { '2,4,2': 'turbine_rotor' }, { size: [5, 6, 5] })
  shape('no-coil', {}, { coils: 0 })
  shape('coil-aside', { '1,3,1': 'electromagnetic_coil' }, { coils: 0 })
  shape('coil-apart', { '1,3,1': 'electromagnetic_coil' })
  shape('coil-below', { '1,1,1': 'electromagnetic_coil' })
  shape('ring-hole', { '1,2,1': '' })
  shape('ring-extra', { '1,3,1': 'pressure_disperser' })
  shape('ring-outside', { '1,2,2': 'pressure_disperser' }, { size: [7, 5, 5] })
  shape('condenser-above', { '1,3,1': 'saturating_condenser' })
  shape('condenser-below', { '1,1,1': 'saturating_condenser' })
  shape('vent-below', { '0,1,2': 'turbine_vent' })

  // 使った蒸気が水に戻る
  const AROUND: Blocks = { '0,2,1': 'turbine_vent', '0,2,2': 'turbine_vent', '0,2,3': 'turbine_vent' }
  const drip = (id: string, amount: number, condensers: number): void => {
    const water: readonly Vec3[] = [[1, 2, 0], [3, 2, 0]]
    const extra: Blocks = Object.fromEntries(['1,3,1', '1,3,2', '1,3,3'].slice(0, condensers).map((c) => [c, 'saturating_condenser']))
    rigs.push(
      rig(`turbine-water-${id}`, ['MK-CONDENSE'], (b) => {
        box(b, [0, 0, 1], 'turbine_casing', { size: [5, 5, 5], with: turbineParts({ vents: 6, with: { ...AROUND, ...extra } }) })
        b.device([2, 5, 3], 'ultimate_chemical_tank', steam(amount))
        for (const at of water) b.device(at, WATER_TANK)
      }, { water, piped: true }),
    )
  }
  // ボイラーの蒸気で回る。水は上から、熱は西から
  const boil = (id: string, f: (b: MkBuild) => void, more: Blocks = {}): void => {
    const to: Vec3 = [13, 1, 2]
    rigs.push(
      rig(`turbine-steam-${id}`, ['MK-STEAM'], (b) => {
        box(b, [0, 0, 1], 'boiler_casing', { size: [3, 4, 3], with: { '1,1,1': 'superheating_element', '1,2,1': 'pressure_disperser', '1,3,1': 'boiler_valve', '2,2,1': ['boiler_valve', { props: { mode: 'output_steam' } }] } })
        b.device([1, 4, 2], 'creative_fluid_tank', { fluid: ['minecraft:water', 2_147_483_647], props: { active: 'true' }, data: { activeState: nbt.byte(1) } })
        resistive(b, [3, 0, 2], 200_000)
        box(b, [8, 0, 0], 'turbine_casing', { size: [5, 5, 5], with: turbineParts({ with: { '0,2,2': 'turbine_valve', ...more } }) })
        f(sink(b, to))
      }, { sink: to, boils: true, piped: true }),
    )
  }
  const tubes = (b: MkBuild, last: Connections = {}): MkBuild => [3, 4, 5, 6, 7].reduce((m, x) => m.pipe([x, 2, 2], 'ultimate_pressurized_tube', x === 7 ? last : {}), b)
  boil('tube', (b) => void tubes(b))
  boil('blades', (b) => void tubes(b), { '2,1,2': ['turbine_rotor', { data: { blades: nbt.int(1), position: nbt.int(0) } }] })
  boil('pull', (b) => void tubes(b, { east: PULL }))
  drip('none', 100_000, 0)
  drip('one', 100_000, 1)
  drip('limit', 400_000, 1)
  drip('three', 400_000, 3)
  return rigs
}
