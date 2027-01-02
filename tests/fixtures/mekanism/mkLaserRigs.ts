// レーザーの試験台（docs/mekanism.md「レーザー」）。最後の増幅器は、ためるだけにする。
import type { Direction } from '../../../src/domain/direction'
import { nbt } from '../../../src/domain/nbt'
import type { Vec3 } from '../../../src/domain/vec3'
import type { MkBuild, MkOptions } from './mkBuild'
import { BALL, gases, gasFrom, idOf, rounded } from './mkReactorRigs'
import { rig, type MkRig } from './mkRigs'

const ALL = 5_000_000_000
const amplifier = (facing: Direction, { min = 0, max = ALL, delay = 0, control = 0 } = {}): MkOptions => ({ facing, control, data: { min: nbt.string(String(min)), max: nbt.string(String(max)), time: nbt.int(delay), outputMode: nbt.int(0) } })
/** 比べる間、電気が足りるように、満ちたキューブを後ろに置く */
const laser = (b: MkBuild, pos: Vec3): MkBuild => b.device(pos, 'laser', { facing: 'east', energy: 2_000_000 }).device([pos[0] - 1, pos[1], pos[2]], 'ultimate_energy_cube', { facing: 'east', energy: 256_000_000 })

export function laserRigs(): MkRig[] {
  const rigs: MkRig[] = []
  const add = (id: string, rule: 'MK-LASER' | 'MK-AMPLIFIER', marks: NonNullable<MkRig['laser']>, f: (b: MkBuild) => void): void => void rigs.push(rig(`laser-${id}`, [rule], f, { laser: marks }))
  const hold = (b: MkBuild, pos: Vec3): MkBuild => b.device(pos, 'laser_amplifier', amplifier('south', { min: ALL }))

  for (const gap of [1, 4, 5, 6]) add(`gap-${gap}`, 'MK-LASER', { held: [1 + gap, 0, 0] }, (b) => hold(laser(b, [1, 0, 0]), [1 + gap, 0, 0]))
  // 1 tick に 4,000 J しか来ない
  add('weak', 'MK-LASER', { held: [3, 0, 0] }, (b) => hold(b.device([1, 0, 0], 'laser', { facing: 'east' }).device([0, 0, 0], 'basic_energy_cube', { facing: 'east', energy: 4_000_000 }), [3, 0, 0]))
  add('through-water', 'MK-LASER', { held: [3, 1, 1] }, (b) => {
    for (const p of [[2, 0, 1], [2, 1, 0], [2, 1, 2]] as Vec3[]) b.block(p, 'minecraft:glass')
    hold(laser(b, [1, 1, 1]).block([2, 1, 1], 'minecraft:water', { level: '0' }), [3, 1, 1])
  })
  for (const [name, id] of [['stone', 'minecraft:stone'], ['glass', 'minecraft:glass'], ['bedrock', 'minecraft:bedrock']] as const) {
    add(`dig-${name}`, 'MK-LASER', { block: [3, 0, 0] }, (b) => laser(b, [1, 0, 0]).block([3, 0, 0], id))
  }
  add('no-power', 'MK-LASER', { block: [2, 0, 0] }, (b) => b.device([0, 0, 0], 'laser_amplifier', amplifier('east')).block([2, 0, 0], 'minecraft:stone'))

  /** レーザー → 増幅器 → ためる増幅器 */
  const chain = (id: string, o: Parameters<typeof amplifier>[1], middle = 'laser_amplifier', f: (b: MkBuild) => void = () => {}): void =>
    add(id, 'MK-AMPLIFIER', { held: [5, 0, 1] }, (b) => {
      laser(b, [1, 0, 1])
      b.device([3, 0, 1], middle, middle === 'laser_amplifier' ? amplifier('east', o) : { facing: 'east' })
      hold(b, [5, 0, 1])
      f(b)
    })
  chain('plain', {})
  chain('tractor', {}, 'laser_tractor_beam')
  chain('limit', { max: 4000 })
  chain('limit-delay', { max: 15_000, delay: 4 })
  chain('delay', { delay: 9 })
  chain('least', { min: 95_000 })
  chain('least-delay', { min: 95_000, delay: 3 })
  chain('control', { control: 1 })
  chain('powered', { control: 1 }, 'laser_amplifier', (b) => b.block([3, 1, 1], 'minecraft:redstone_block'))
  chain('inverted', { control: 2 })
  add('two', 'MK-AMPLIFIER', { held: [3, 0, 1] }, (b) => hold(laser(laser(b, [1, 0, 1]), [1, 1, 1]).device([3, 1, 1], 'laser_amplifier', amplifier('down')), [3, 0, 1]))

  // 火のついていない核融合炉へ撃つ。ホーラムは満ちている
  const ignite = (name: string, shot: number, o: Parameters<typeof amplifier>[1], plasma = 300): void => {
    const n = 900 + rigs.length
    const port = 'fusion_reactor_port'
    const tank: Vec3 = [2, 1, 0]
    rigs.push(rig(`laser-ignite-${name}`, ['MK-IGNITE'], (b) => {
      rounded(b, [0, 0, 1], BALL, 'fusion_reactor_frame', 'fusion_reactor_frame', { '2,4,2': 'fusion_reactor_controller', '4,2,1': 'laser_focus_matrix', '0,2,2': ['fusion_reactor_frame', idOf(n)], '2,1,0': port, '2,2,0': port })
      b.device(tank, 'ultimate_chemical_tank', { ...gasFrom('deuterium', 'back'), gas: ['mekanismgenerators:deuterium', 1_000_000] }).device([2, 2, 0], 'creative_chemical_tank', gasFrom('tritium', 'back'))
      const set = amplifier('west', o)
      b.device([5, 2, 2], 'laser_amplifier', { ...set, energy: o?.max ? ALL : shot })
    }, {
      laser: { fuel: { tank, shot, period: o?.max ? 1 : Infinity } },
      rates: new Map([['0,2,3', 10]]),
      world: {
        manager: 'fusionreactor', id: n,
        data: {
          plasmaTemp: nbt.double(plasma), burning: nbt.byte(0), injectionRate: nbt.int(10),
          ...gases([['mekanismgenerators:deuterium', 1000], ['mekanismgenerators:tritium', 1000], null, null]),
          HeatCapacitors_stored: nbt.int(1), HeatCapacitors: nbt.list('compound', [nbt.compound({ HeatCapacitor: nbt.byte(0), stored: nbt.double((plasma * 2) / 3), heatCapacity: nbt.double(1) })]),
          Items_stored: nbt.int(1),
          Items: nbt.list('compound', [nbt.compound({ Slot: nbt.byte(0), Item: nbt.compound({ id: nbt.string('mekanismgenerators:hohlraum'), Count: nbt.byte(1), tag: nbt.compound({ mekData: nbt.compound({ GasTanks: nbt.list('compound', [nbt.compound({ Tank: nbt.byte(0), stored: nbt.compound({ gasName: nbt.string('mekanismgenerators:fusion_fuel'), amount: nbt.long(10n) }) })]) }) }) }) })]),
        },
      },
    }))
  }
  // 炉が組み上がってから、1 回だけ撃つ
  ignite('enough', 1_010_000_000, { delay: 30 })
  ignite('short', 990_000_000, { delay: 30 })
  // 撃ち続けて、つり合う温度が 1 億 K を超えるか
  ignite('steady', 750_000, { max: 750_000 }, 99_000_000)
  ignite('steady-short', 600_000, { max: 600_000 }, 99_000_000)
  return rigs
}
