// 核分裂炉・核融合炉・SPS の試験台（docs/mekanism.md「組み立てる形」）。動いているかと速さは、ワールドのデータに入れる。
import { nbt, type NbtTag } from '../../../src/domain/nbt'
import type { Vec3 } from '../../../src/domain/vec3'
import type { Direction } from '../../../src/domain/direction'
import type { MkBuild, MkOptions } from './mkBuild'
import { rig, sink, source, type MkRig } from './mkRigs'
import { box, type Blocks } from './mkShapeRigs'

const WATER: MkOptions = { fluid: ['minecraft:water', 2_147_483_647], props: { active: 'true' }, data: { activeState: nbt.byte(1) } }
/** 下か、後ろ（南）へ出すクリエイティブのタンク */
export const gasFrom = (gas: string, side: 'bottom' | 'back'): MkOptions => ({ gas: [`mekanism${/^(deuterium|tritium)$/.test(gas) ? 'generators' : ''}:${gas}`, 2 ** 52], config: { 2: { [side]: 4, front: 1 } } })
export const BALL = ['  f  ', ' fwf ', 'fwwwf', ' fwf ', '  f  ']
const BARREL: Vec3 = [1, 3, 0]
const TANK = 'ultimate_chemical_tank'
export const idOf = (id: number): MkOptions => ({ data: { inventoryID: nbt.intArray([0, 0, 0, id]) } })
export const gases = (list: readonly (readonly [string, number] | null)[]): Record<string, NbtTag> => ({
  GasTanks_stored: nbt.int(list.length),
  GasTanks: nbt.list('compound', list.flatMap((g, i) => (g ? [nbt.compound({ Tank: nbt.byte(i), stored: nbt.compound({ gasName: nbt.string(g[0]), amount: nbt.long(BigInt(g[1])) }) })] : []))),
})

/** 面に使う文字の並びから、真ん中の空いた球に近い形を作る */
export const rounded = (b: MkBuild, at: Vec3, grid: readonly string[], frame: string, wall: string, blocks: Blocks): MkBuild => {
  const last = grid.length - 1
  const own: Record<string, Blocks[string]> = {}
  for (let x = 0; x <= last; x++) for (let y = 0; y <= last; y++) for (let z = 0; z <= last; z++) {
    const axis = [x, y, z].findIndex((v) => v === 0 || v === last)
    if (axis < 0) continue
    const [p, q] = [x, y, z].filter((_, a) => a !== axis) as [number, number]
    own[`${x},${y},${z}`] = { f: frame, w: wall, ' ': '' }[grid[p]![q]!]!
  }
  return box(b, at, frame, { size: [grid.length, grid.length, grid.length], with: { ...own, ...blocks } })
}

interface Core {
  readonly size?: Vec3
  /** 燃料集合体の段の数 */
  readonly fuel?: number
  readonly rate?: number
  readonly sodium?: true
  readonly with?: Blocks
}

export function reactorRigs(): MkRig[] {
  const rigs: MkRig[] = []
  let count = 0

  /** 上から冷却材を入れ、北の口から熱い冷却材と廃棄物を出す */
  const split = (id: string, rules: readonly string[], { size = [3, 5, 3], fuel = 1, rate, sodium, with: blocks = {} }: Core, f: (b: MkBuild) => void = () => {}, more: MkRig['reactor'] = { coolant: [1, 1, 0], waste: BARREL }): void => {
    const n = ++count
    const [x, top] = [(size[0] - 1) >> 1, size[1] - 1]
    const inner: Record<string, string> = {}
    for (let a = 1; a < size[0] - 1; a++) for (let c = 1; c < size[2] - 1; c++) {
      for (let y = 1; y <= fuel; y++) inner[`${a},${y},${c}`] = 'fission_fuel_assembly'
      inner[`${a},${fuel + 1},${c}`] = 'control_rod_assembly'
    }
    const port = (mode: string): readonly [string, MkOptions] => ['fission_reactor_port', { props: { mode } }]
    rigs.push(
      rig(`fission-${id}`, rules, (b) => {
        box(b, [0, 0, 1], 'fission_reactor_casing', { size, with: { '0,0,0': ['fission_reactor_casing', idOf(n)], ...inner, [`${x},${top},${x}`]: port('input'), '1,1,0': port('output_coolant'), '1,2,0': port('output_waste'), ...blocks } })
        if (sodium) b.device([x, top + 1, x + 1], 'creative_chemical_tank', gasFrom('sodium', 'bottom'))
        else b.device([x, top + 1, x + 1], 'creative_fluid_tank', WATER)
        if (more?.coolant) b.device([1, 1, 0], TANK)
        // 放射性の廃棄物は、専用の樽にだけ入る。樽は上と下からだけ受ける
        b.pipe([1, 2, 0], 'ultimate_pressurized_tube', { down: 3 }).device(BARREL, 'radioactive_waste_barrel')
        f(b)
      }, {
        piped: true,
        reactor: more,
        rates: new Map(rate === undefined ? [] : [['0,0,1', rate]]),
        world: { manager: 'fissionreactor', id: n, data: { active: nbt.byte(1), ...(rate === undefined ? {} : { injectionRate: nbt.double(rate) }), ...gases([['mekanism:fissile_fuel', 20_000], null, null, null]) } },
      }),
    )
  }
  const BURN = ['MK-FISSION']
  split('default', BURN, {})
  for (const rate of [0.25, 0.5, 2]) split(`rate-${rate}`, BURN, { rate, size: [3, 6, 3], fuel: rate === 2 ? 1 : 2 }, () => {}, { waste: BARREL, ...(rate < 1 ? { coolant: [1, 1, 0] } : {}) })
  split('dense', BURN, { size: [5, 6, 5], fuel: 3, rate: 0.5 })
  for (const rate of [20, 27]) {
    split(`hot-${rate}`, BURN, { size: [5, 6, 5], fuel: 3, rate, with: { '4,2,2': ['fission_reactor_logic_adapter', { data: { logicType: nbt.int(2) } }] } }, (b) => b.block([5, 2, 3], 'minecraft:redstone_lamp', { lit: 'false' }), { waste: BARREL, lamp: [5, 2, 3] })
  }
  split('glass', BURN, { with: { '0,1,1': 'reactor_glass', '2,2,1': 'reactor_glass' } })
  const SHAPE = ['MK-FISSION-SHAPE']
  const core = (id: string, blocks: Blocks, size: Vec3 = [3, 5, 3], fuel = 1): void => split(`shape-${id}`, SHAPE, { with: blocks, size, fuel })
  core('no-rod', { '1,2,1': '' })
  core('no-fuel', { '1,1,1': '' })
  core('empty', { '1,1,1': '', '1,2,1': '' })
  core('two-rods', { '1,3,1': 'control_rod_assembly' })
  core('rod-high', { '1,2,1': '', '1,3,1': 'control_rod_assembly' })
  core('rod-below', { '1,1,1': 'control_rod_assembly', '1,2,1': 'fission_fuel_assembly' })
  core('fuel-gap', { '1,2,1': '' }, [3, 6, 3], 3)
  core('fuel-high', { '1,1,1': '', '1,2,1': 'fission_fuel_assembly', '1,3,1': 'control_rod_assembly' })
  // 制御棒の上へは流れない。横の空いた所へは流れる
  for (const fluid of ['water', 'lava']) {
    const wet: Blocks[string] = ['fission_fuel_assembly', { props: { fluid_logged: fluid } }]
    core(`${fluid}-closed`, { '1,1,1': wet })
    core(`${fluid}-open`, { '2,1,3': '', '2,2,3': '', '3,1,3': wet }, [5, 5, 5])
  }
  core('hole', { '0,1,1': '' })
  core('other-glass', { '0,1,1': 'structural_glass' })
  core('inner-stone', { '1,3,1': 'minecraft:stone' })
  core('uneven', { '1,1,1': '', '1,2,1': '', '3,2,3': 'fission_fuel_assembly', '3,3,3': 'control_rod_assembly' }, [5, 6, 5])

  // ナトリウムで冷やし、ボイラーで蒸気にする
  split('boiler', ['MK-SODIUM'], { sodium: true }, (b) => {
    for (const x of [1, 2, 3, 4, 5]) b.pipe([x, 1, 0], 'ultimate_pressurized_tube')
    for (const z of [1, 2]) b.pipe([5, 1, z], 'ultimate_pressurized_tube')
    const valve = (mode: string): readonly [string, MkOptions] => ['boiler_valve', { props: { mode } }]
    box(b, [6, 0, 1], 'boiler_casing', { size: [3, 4, 3], with: { '1,1,1': 'superheating_element', '1,2,1': 'pressure_disperser', '1,3,1': 'boiler_valve', '0,1,1': valve('input'), '1,2,0': valve('output_steam'), '1,1,0': valve('output_coolant') } })
    b.device([7, 4, 2], 'creative_fluid_tank', WATER).device([7, 2, 0], TANK).device([7, 1, 0], TANK)
  }, { waste: BARREL, steam: [7, 2, 0] })

  // 核融合炉
  const fuse = (id: string, rules: readonly string[], rate: number | undefined, { water, with: blocks = {} }: { readonly water?: true; readonly with?: Blocks } = {}): void => {
    const n = ++count
    const r = 2 * Math.floor((rate ?? 2) / 2)
    const casing = (1e7 * r) / (water && r > 2 ? 0.4 : 0.1)
    const port = 'fusion_reactor_port'
    const out: readonly [string, MkOptions] = [port, { props: { active: 'true' }, data: { activeState: nbt.byte(1) } }]
    const power: Vec3 = [5, 2, 3]
    const steam: Vec3 = [2, 2, 6]
    rigs.push(
      rig(`fusion-${id}`, rules, (b) => {
        rounded(b, [0, 0, 1], BALL, 'fusion_reactor_frame', 'fusion_reactor_frame', { '2,4,2': 'fusion_reactor_controller', '2,0,2': 'laser_focus_matrix', '0,2,2': ['fusion_reactor_frame', idOf(n)], '2,1,0': port, '2,2,0': port, '4,2,2': out, '2,2,4': out, ...(water ? { '1,4,2': port } : {}), ...blocks })
        b.device([2, 1, 0], 'creative_chemical_tank', gasFrom('deuterium', 'back')).device([2, 2, 0], 'creative_chemical_tank', gasFrom('tritium', 'back')).device(steam, TANK)
        if (water) b.device([1, 5, 3], 'creative_fluid_tank', WATER)
        sink(b, power)
      }, {
        piped: true,
        reactor: { power, ...(water ? { steam } : {}) },
        rates: new Map(rate === undefined ? [] : [['0,2,3', rate]]),
        world: {
          manager: 'fusionreactor', id: n,
          data: {
            plasmaTemp: nbt.double(casing + 5e7 * r), burning: nbt.byte(1), injectionRate: nbt.int(rate ?? 2),
            ...gases([['mekanismgenerators:deuterium', 1000], ['mekanismgenerators:tritium', 1000], ['mekanismgenerators:fusion_fuel', r], null]),
            HeatCapacitors_stored: nbt.int(1), HeatCapacitors: nbt.list('compound', [nbt.compound({ HeatCapacitor: nbt.byte(0), stored: nbt.double(casing), heatCapacity: nbt.double(1) })]),
          },
        },
      }),
    )
  }
  const FUSE = ['MK-FUSION']
  fuse('default', FUSE, undefined)
  for (const rate of [3, 4]) fuse(`rate-${rate}`, FUSE, rate)
  fuse('water', FUSE, 2, { water: true })
  fuse('water-6', FUSE, 6, { water: true })
  fuse('water-first', FUSE, undefined, { water: true })
  fuse('adapter', FUSE, 2, { with: { '3,2,0': 'fusion_reactor_logic_adapter' } })
  fuse('port-data', FUSE, 2, { with: { '4,2,2': ['fusion_reactor_port', { props: { active: 'false' }, data: { activeState: nbt.byte(1) } }] } })
  fuse('port-in', FUSE, 2, { with: { '4,2,2': 'fusion_reactor_port' } })
  const ball = (id: string, blocks: Blocks): void => fuse(`shape-${id}`, ['MK-FUSION-SHAPE'], 2, { with: blocks })
  ball('no-controller', { '2,4,2': 'fusion_reactor_frame' })
  ball('controller-aside', { '2,4,2': 'fusion_reactor_frame', '1,4,2': 'fusion_reactor_controller' })
  ball('two-controllers', { '1,4,2': 'fusion_reactor_controller' })
  ball('corner-stone', { '0,0,0': 'minecraft:stone' })
  ball('corner-frame', { '1,0,1': 'fusion_reactor_frame', '0,1,1': 'fusion_reactor_frame' })
  ball('edge-glass', { '1,1,0': 'reactor_glass' })
  ball('face-glass', { '2,3,0': 'reactor_glass' })
  ball('face-other-glass', { '2,3,0': 'structural_glass' })
  ball('hole', { '2,3,0': '' })
  ball('inner', { '2,2,2': 'minecraft:stone' })

  // SPS。西と東のキューブから電気を受ける
  const SPHERE = ['  fff  ', ' fwwwf ', 'fwwwwwf', 'fwwwwwf', 'fwwwwwf', ' fwwwf ', '  fff  ']
  const shift = (id: string, rules: readonly string[], coils: number, blocks: Blocks = {}): void => {
    const from: Vec3 = [3, 7, 4]
    const to: Vec3 = [3, 3, 0]
    const sides: readonly (readonly [string, string, Vec3, Direction])[] = [['0,3,3', '1,3,3', [0, 3, 4], 'east'], ['6,3,3', '5,3,3', [8, 3, 4], 'west']]
    rigs.push(
      rig(`sps-${id}`, rules, (b) => {
        rounded(b, [1, 0, 1], SPHERE, 'sps_casing', 'sps_casing', { ...Object.fromEntries(sides.slice(0, coils).flatMap(([port, coil]) => [[port, 'sps_port'], [coil, 'supercharged_coil']])), '2,6,3': 'sps_port', '2,3,0': ['sps_port', { props: { active: 'true' }, data: { activeState: nbt.byte(1) } }], ...blocks })
        b.device(from, 'ultimate_chemical_tank', { gas: ['mekanism:polonium', 1_000_000], config: { 2: { bottom: 4, front: 1 } } }).device(to, TANK)
        for (const [, , pos, facing] of sides) source(b, pos, facing)
      }, { piped: true, sps: { from, to } }),
    )
  }
  const PHASE = ['MK-SPS']
  for (const coils of [0, 1, 2]) shift(`coils-${coils}`, PHASE, coils)
  shift('port-only', PHASE, 1, { '6,3,3': 'sps_port' })
  const SPS_SHAPE = ['MK-SPS-SHAPE']
  shift('shape-loose-coil', SPS_SHAPE, 2, { '3,3,3': 'supercharged_coil' })
  shift('shape-hole', SPS_SHAPE, 2, { '3,0,3': '' })
  shift('shape-glass', SPS_SHAPE, 2, { '3,0,3': 'structural_glass', '2,0,3': 'reactor_glass' })
  shift('shape-edge-glass', SPS_SHAPE, 2, { '2,0,0': 'structural_glass' })
  shift('shape-corner', SPS_SHAPE, 2, { '0,0,0': 'minecraft:stone' })
  shift('shape-inner', SPS_SHAPE, 2, { '3,3,3': 'minecraft:stone' })
  return rigs
}
