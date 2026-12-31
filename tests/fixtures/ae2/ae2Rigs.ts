// AE2 の試験台（docs/ae2.md「ゲームと比べる」）。チャンネル・つながり・待機の消費を、ゲームの値と比べる。
// 電力が要る試験台には、クリエイティブのエネルギーセルを置く。外の電気は試験台に入れない。
import { DIRECTIONS, directionVector, type Direction } from '../../../src/domain/direction'
import { nbt } from '../../../src/domain/nbt'
import { addVec3, type Vec3 } from '../../../src/domain/vec3'
import { BLOCK_DEVICES, PART_DEVICES } from '../../../src/calc/ae2/ae2Blocks'
import type { BlueprintFixture } from '../blueprintFixture'
import { AE2_PLANTS } from './ae2Plants'
import { Ae2Build, inventory, item, meTunnel, type Parts } from './ae2Build'

export interface Ae2Rig {
  readonly id: string
  readonly rules: readonly string[]
  readonly fixture: BlueprintFixture
}

export const COLORS = ['white', 'orange', 'magenta', 'light_blue', 'yellow', 'lime', 'pink', 'gray', 'light_gray', 'cyan', 'purple', 'blue', 'brown', 'green', 'red', 'black', 'fluix'] as const
export const CABLE_KINDS = ['glass', 'covered', 'smart', 'covered_dense', 'smart_dense'] as const

const at = (pos: Vec3, d: Direction): Vec3 => addVec3(pos, directionVector(d))
const upFor = (forward: Direction): Direction => (forward === 'up' || forward === 'down' ? 'north' : 'up')

/** 0 以上 1 未満の数を順に返す。種が同じなら同じ並び */
export function sequence(seed: number): () => number {
  let s = seed >>> 0
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0
    return s / 2 ** 32
  }
}

export function ae2Rigs(): Ae2Rig[] {
  const rigs: Ae2Rig[] = []
  const rig = (id: string, rules: string[], build: (b: Ae2Build) => void): void => {
    const b = new Ae2Build()
    build(b)
    rigs.push({ id, rules, fixture: b.fx })
  }

  // どの面でつながるか。まわりの6面に別々のケーブルを置く
  const C: Vec3 = [1, 1, 1]
  const around = (b: Ae2Build): void => DIRECTIONS.forEach((d) => b.bus(at(C, d), 'fluix_glass'))
  for (const id of Object.keys(BLOCK_DEVICES)) {
    rig(`face_${id}`, ['AE-NET-FACES', 'AE-PW-IDLE'], (b) => (around(b), b.block(C, id)))
  }
  for (const id of ['charger', 'inscriber', 'drive', 'wireless_access_point', 'quartz_growth_accelerator', 'pattern_provider', 'interface', 'chest', 'crafting_monitor']) {
    for (const forward of DIRECTIONS) {
      const turned = id === 'pattern_provider'
      rig(`turn_${id}_${forward}`, ['AE-NET-FACES'], (b) => {
        around(b)
        b.block(C, id, { forward: nbt.string(forward.toUpperCase()), up: nbt.string(upFor(forward).toUpperCase()), ...(turned ? { omniDirectional: nbt.byte(0) } : {}) }, turned ? { omnidirectional: 'false' } : {})
      })
    }
  }

  rig('face_pattern_provider_all', ['AE-NET-FACES'], (b) => (around(b), b.block(C, 'pattern_provider', { omniDirectional: nbt.byte(1) })))
  rig('anchor_on', ['AE-ANCHOR'], (b) => b.block([0, 0, 0], 'creative_energy_cell').block([1, 0, 0], 'spatial_anchor').line([2, 0, 0], 0, 20))

  // 色と太さ
  COLORS.forEach((c, i) =>
    rig(`color_${c}`, ['AE-NET-COLOR'], (b) => {
      CABLE_KINDS.forEach((k, n) => {
        b.bus([0, n * 2, 0], `${c}_${k}`).bus([1, n * 2, 0], `${c}_glass`)
        b.bus([3, n * 2, 0], `${c}_${k}`).bus([4, n * 2, 0], `${COLORS[(i + 1) % 16]!}_${k}`)
        b.bus([6, n * 2, 0], `${c}_${k}`).bus([7, n * 2, 0], 'fluix_smart')
      })
    }),
  )

  // 部品：待機の消費と、部品の付いた面がふさがること
  for (const id of [...Object.keys(PART_DEVICES), 'cable_anchor']) {
    rig(`part_${id}`, ['AE-NET-PART', 'AE-PW-IDLE'], (b) => {
      b.block([1, 0, 0], 'creative_energy_cell').bus([1, 1, 0], 'fluix_glass', { east: id }).bus([2, 1, 0], 'fluix_glass')
      // ケーブルのない部品だけ
      b.bus([5, 1, 0], null, { east: id }).bus([6, 1, 0], 'fluix_glass')
    })
  }
  for (const [name, toggled] of [['toggle_bus', 'toggle'], ['inverted_toggle_bus', 'inverted']] as const) {
    rig(`signal_${toggled}`, ['AE-NET-TOGGLE'], (b) => {
      b.block([0, 1, 0], 'creative_energy_cell').bus([1, 1, 0], 'fluix_glass', { east: name }).bus([2, 1, 0], 'fluix_glass')
      b.fx.place([1, 0, 0], 'minecraft:redstone_block')
      b.bus([1, 1, 3], 'fluix_glass', { east: name }).bus([2, 1, 3], 'fluix_glass')
    })
  }
  rig('fiber_power', ['AE-NET-FIBER'], (b) => {
    b.block([0, 0, 0], 'creative_energy_cell').bus([1, 0, 0], 'fluix_glass', { east: 'quartz_fiber' }).bus([2, 0, 0], 'fluix_glass', { up: 'terminal' })
    b.bus([3, 0, 0], 'fluix_glass', { east: 'quartz_fiber', up: 'terminal' }).bus([4, 0, 0], 'fluix_glass', { west: 'quartz_fiber', up: 'terminal' })
  })
  rig('no_power', ['AE-PW-NONE'], (b) => b.line([0, 0, 0], 0, 3, 'fluix_glass', { up: 'terminal' }).block([3, 0, 0], 'interface'))

  // コントローラーなし：8 まで
  for (const n of [1, 7, 8, 9, 12]) {
    rig(`adhoc_${n}`, ['AE-AH-LIMIT', 'AE-PW-CHANNEL'], (b) => {
      b.block([0, 0, 0], 'creative_energy_cell').line([1, 0, 0], 0, n, 'fluix_glass', { up: 'storage_bus' })
    })
  }
  rig('adhoc_multiblock', ['AE-AH-LIMIT', 'AE-CH-MULTI'], (b) => {
    b.block([0, 0, 0], 'creative_energy_cell').line([1, 0, 0], 0, 7, 'fluix_glass', { down: 'storage_bus' })
    for (const x of [1, 2]) for (const y of [1, 2]) b.block([x, y, 0], x === 1 ? '1k_crafting_storage' : 'crafting_accelerator')
  })

  // 上限：普通のケーブルは 8、dense は 32
  for (const [name, cable, count] of [['glass_8', 'fluix_glass', 8], ['glass_9', 'fluix_glass', 9], ['smart_11', 'red_smart', 11], ['covered_20', 'fluix_covered', 20]] as const) {
    rig(`line_${name}`, ['AE-CH-CAPACITY', 'AE-CH-NEAR', 'AE-PW-CHANNEL'], (b) => {
      b.block([0, 0, 0], 'controller').block([0, 1, 0], 'creative_energy_cell').line([1, 0, 0], 0, count, cable, { up: 'import_bus' })
    })
  }
  for (const [name, count] of [['32', 32], ['34', 34]] as const) {
    for (const apart of [false, true]) {
      rig(`dense_${name}${apart ? '_apart' : ''}`, ['AE-CH-CAPACITY'], (b) => {
        b.block([0, 1, 0], 'controller').block([0, 2, 0], 'creative_energy_cell')
        for (let i = 0; i < count / 2; i++) {
          // apart は、枝どうしがつながらないように色を変える
          const own = !apart ? 'fluix_glass' : i % 2 ? 'red_glass' : 'blue_glass'
          b.bus([1 + i, 1, 0], 'fluix_smart_dense').bus([1 + i, 0, 0], own, { down: 'export_bus' }).bus([1 + i, 2, 0], own, { up: 'export_bus' })
        }
      })
    }
  }
  rig('dense_to_glass', ['AE-CH-CAPACITY'], (b) => {
    b.block([0, 0, 0], 'controller').block([0, 1, 0], 'creative_energy_cell').bus([1, 0, 0], 'fluix_covered_dense').line([2, 0, 0], 0, 10, 'fluix_covered', { up: 'terminal' })
  })
  rig('through_devices', ['AE-CH-CAPACITY'], (b) => {
    // 装置も 8 までチャンネルを通す
    b.block([0, 0, 0], 'controller').block([0, 1, 0], 'creative_energy_cell')
    for (let i = 1; i <= 10; i++) b.block([i, 0, 0], i % 2 ? 'interface' : 'io_port')
  })
  rig('controller_faces', ['AE-CH-CAPACITY'], (b) => {
    // コントローラーの面ごとに別の線になる
    b.block([1, 1, 1], 'controller').block([1, 0, 1], 'creative_energy_cell').line([2, 1, 1], 0, 8, 'fluix_glass', { up: 'import_bus' }).line([1, 1, 2], 2, 8, 'fluix_glass', { up: 'import_bus' })
  })
  rig('order_dependent', ['AE-CH-ORDER'], (b) => {
    b.block([0, 1, 1], 'controller').block([0, 2, 1], 'creative_energy_cell').line([1, 1, 1], 0, 4)
    for (let x = 1; x <= 4; x++) b.block([x, 0, 1], 'interface').block([x, 2, 1], 'interface').block([x, 1, 0], 'interface')
  })

  // コントローラーの置き方
  const controllers = (id: string, rule: string, cells: Vec3[]): void =>
    rig(`controller_${id}`, [rule], (b) => {
      for (const c of cells) b.block(c, 'controller')
      const x = Math.max(...cells.map((c) => c[0])) + 1
      const end = cells.find((c) => c[0] === x - 1)!
      b.bus([x, end[1], end[2]], 'fluix_glass', { up: 'terminal' }).block([x + 1, end[1], end[2]], 'creative_energy_cell')
    })
  const row = (n: number, axis = 0): Vec3[] => Array.from({ length: n }, (_, i) => [0, 1, 2].map((a) => (a === axis ? i : 0)) as unknown as Vec3)
  controllers('seven', 'AE-CT-SIZE', row(7))
  controllers('eight', 'AE-CT-SIZE', row(8))
  controllers('plus', 'AE-CT-CROSS', [[0, 0, 1], [1, 0, 1], [2, 0, 1], [1, 0, 0], [1, 0, 2]])
  controllers('tee', 'AE-CT-CROSS', [[0, 0, 0], [1, 0, 0], [2, 0, 0], [1, 0, 1]])
  controllers('square', 'AE-CT-CROSS', [[0, 0, 0], [1, 0, 0], [0, 0, 1], [1, 0, 1]])
  controllers('cube3', 'AE-CT-CROSS', [0, 1, 2].flatMap((x) => [0, 1, 2].flatMap((y) => [0, 1, 2].map((z): Vec3 => [x, y, z]))))
  controllers('frame3', 'AE-CT-CROSS', [0, 1, 2].flatMap((x) => [0, 1, 2].flatMap((y) => [0, 1, 2].map((z): Vec3 => [x, y, z]))).filter((p) => p.filter((v) => v === 1).length < 2))
  rig('controller_split', ['AE-CT-JOINED'], (b) => {
    b.block([0, 0, 0], 'controller').line([1, 0, 0], 0, 3, 'fluix_glass', { up: 'terminal' }).block([4, 0, 0], 'controller').block([0, 1, 0], 'creative_energy_cell')
  })

  // クラフト用 CPU
  const cpu = (id: string, cells: readonly (readonly [Vec3, string])[]): void =>
    rig(`cpu_${id}`, ['AE-MB-CPU', 'AE-CH-MULTI'], (b) => {
      b.block([0, 0, 0], 'creative_energy_cell').block([0, 0, 1], 'controller').line([1, 0, 0], 0, 5)
      for (const [p, block] of cells) b.block([p[0] + 1, p[1] + 1, p[2]], block)
    })
  const S = '1k_crafting_storage'
  const U = 'crafting_unit'
  cpu('single', [[[0, 0, 0], S]])
  cpu('unit_only', [[[0, 0, 0], U], [[1, 0, 0], U]])
  cpu('box', [[[0, 0, 0], S], [[1, 0, 0], U], [[0, 1, 0], 'crafting_accelerator'], [[1, 1, 0], 'crafting_monitor']])
  cpu('corner', [[[0, 0, 0], S], [[1, 0, 0], U], [[0, 1, 0], U]])
  cpu('two', [[[0, 0, 0], S], [[2, 0, 0], '4k_crafting_storage'], [[2, 1, 0], U]])
  cpu('diagonal', [[[0, 0, 0], S], [[1, 1, 0], S]])
  for (const s of ['4k', '16k', '64k', '256k']) cpu(`storage_${s}`, [[[0, 0, 0], `${s}_crafting_storage`], [[1, 0, 0], U]])
  for (const n of [17, 18]) {
    rig(`cpu_long_${n}`, ['AE-MB-CPU'], (b) => {
      b.block([0, 0, 0], 'creative_energy_cell')
      for (let i = 0; i < n; i++) b.block([1 + i, 0, 0], i ? U : S)
    })
  }

  // 空間パイロン
  const pylon = (id: string, cells: Vec3[]): void =>
    rig(`pylon_${id}`, ['AE-MB-PYLON', 'AE-CH-MULTI'], (b) => {
      b.block([0, 0, 0], 'creative_energy_cell').line([1, 0, 0], 0, 5)
      for (const p of cells) b.block([p[0] + 1, p[1] + 1, p[2]], 'spatial_pylon')
    })
  pylon('one', [[0, 0, 0]])
  pylon('two', [[0, 0, 0], [1, 0, 0]])
  pylon('tall', [[0, 0, 0], [0, 1, 0], [0, 2, 0]])
  pylon('bent', [[0, 0, 0], [1, 0, 0], [1, 1, 0]])
  pylon('beside', [[0, 0, 0], [1, 0, 0], [0, 0, 1], [1, 0, 1]])

  // 量子リング
  const ring = (b: Ae2Build, o: Vec3, freq: number | null, normal: 0 | 1 | 2 = 2): void => {
    for (let u = 0; u < 3; u++) {
      for (let v = 0; v < 3; v++) {
        const rest = [u, v]
        const p = [0, 1, 2].map((a) => o[a]! + (a === normal ? 0 : rest.shift()!)) as unknown as Vec3
        const center = u === 1 && v === 1
        const singular = center && freq !== null ? inventory(item('ae2:quantum_entangled_singularity', 1, { freq: nbt.long(BigInt(freq)) })) : {}
        b.block(p, center ? 'quantum_link' : 'quantum_ring', singular)
      }
    }
  }
  for (const normal of [0, 1, 2] as const) {
    rig(`quantum_faces_${normal}`, ['AE-QN-SHAPE'], (b) => {
      const o: Vec3 = [1, 1, 1]
      ring(b, o, null, normal)
      // まわりの全部の面に、別々のケーブルを1つおきに置く
      const [u, v] = [0, 1, 2].filter((a) => a !== normal) as [number, number]
      const put = (du: number, dv: number, dn: number): void => {
        const p = [...o] as [number, number, number]
        p[u] = p[u]! + du
        p[v] = p[v]! + dv
        p[normal] = p[normal]! + dn
        b.bus(p, 'fluix_glass')
      }
      for (const [du, dv, dn] of [[-1, 0, 0], [3, 0, 0], [-1, 2, 0], [3, 2, 0], [1, 1, -1], [0, 0, -1], [1, 1, 1], [2, 2, 1]] as const) put(du, dv, dn)
      put(1, -1, 0)
      put(1, 3, 0)
    })
  }
  rig('quantum_pair', ['AE-QN-PAIR'], (b) => {
    ring(b, [0, 0, 0], 7)
    ring(b, [6, 0, 0], 7)
    ring(b, [12, 0, 0], 8)
    b.block([3, 1, 0], 'creative_energy_cell').block([9, 1, 0], 'creative_energy_cell').block([15, 1, 0], 'creative_energy_cell')
    b.block([1, 3, 0], 'controller').bus([7, 3, 0], 'fluix_glass', { up: 'terminal' }).bus([13, 3, 0], 'fluix_glass', { up: 'terminal' })
  })
  rig('quantum_one_side_power', ['AE-QN-PAIR'], (b) => {
    ring(b, [0, 0, 0], 17)
    ring(b, [6, 0, 0], 17)
    b.block([3, 1, 0], 'creative_energy_cell').bus([7, 3, 0], 'fluix_glass', { up: 'terminal' })
  })
  rig('quantum_broken', ['AE-QN-SHAPE'], (b) => {
    ring(b, [0, 0, 0], null)
    b.block([3, 0, 0], 'quantum_ring').block([1, 3, 0], 'creative_energy_cell')
  })

  // ME の P2P
  const tunnels = (id: string, rules: string[], build: (b: Ae2Build) => void): void =>
    rig(`p2p_${id}`, rules, (b) => {
      b.block([0, 0, 0], 'controller').block([0, 1, 0], 'creative_energy_cell')
      build(b)
    })
  /** 内側の網（z=0 の線）の両端に P2P。入口は別のコントローラーに向ける */
  const carrier = (b: Ae2Build, outputs: number, freqs: number[] = []): void => {
    b.line([1, 0, 0], 0, 2 + outputs * 2)
    b.bus([2, 0, 0], 'fluix_glass', { south: meTunnel(5, false) }).block([2, 0, 1], 'controller').block([2, 1, 1], 'creative_energy_cell')
    for (let i = 0; i < outputs; i++) {
      const x = 4 + i * 2
      b.bus([x, 0, 0], 'fluix_glass', { south: meTunnel(freqs[i] ?? 5, true) }).line([x, 0, 1], 2, 10, 'fluix_covered_dense')
      for (let z = 1; z <= 10; z++) b.bus([x, 1, z], z % 2 ? 'red_glass' : 'blue_glass', { up: 'import_bus' })
    }
  }
  tunnels('one', ['AE-P2P-LINK', 'AE-P2P-CARRY'], (b) => carrier(b, 1))
  tunnels('two_outputs', ['AE-P2P-LINK', 'AE-P2P-CARRY'], (b) => carrier(b, 2))
  tunnels('wrong_frequency', ['AE-P2P-LINK'], (b) => carrier(b, 2, [5, 6]))
  rig('p2p_nested_adhoc', ['AE-AH-NESTED'], (b) => {
    // 同じ網に、P2P の内側と外側の両方がある
    b.block([0, 0, 0], 'creative_energy_cell').line([1, 0, 0], 0, 2).bus([3, 0, 0], 'fluix_glass', { south: meTunnel(9, false) })
    b.bus([3, 0, 1], 'fluix_glass').bus([2, 0, 1], 'fluix_glass')
  })
  rig('p2p_unpowered', ['AE-P2P-LINK'], (b) => {
    b.line([0, 0, 0], 0, 3).bus([0, 0, 0], 'fluix_glass', { south: meTunnel(5, false) }).bus([2, 0, 0], 'fluix_glass', { south: meTunnel(5, true) })
    b.bus([0, 0, 1], 'fluix_glass').bus([2, 0, 1], 'fluix_glass').block([0, 0, 2], 'creative_energy_cell')
  })

  // 中身で変わる待機の消費
  const cells = ['1k', '4k', '16k', '64k', '256k'].flatMap((s) => [`item_storage_cell_${s}`, `fluid_storage_cell_${s}`, `portable_item_cell_${s}`, `portable_fluid_cell_${s}`]).concat('creative_item_cell', 'creative_fluid_cell', 'color_applicator', 'matter_cannon')
  for (const c of cells) {
    rig(`cell_${c}`, ['AE-PW-CELL'], (b) => {
      b.block([0, 0, 0], 'creative_energy_cell').block([1, 0, 0], 'drive', inventory(item(`ae2:${c}`), item(`ae2:${c}`)))
      b.block([0, 0, 1], 'chest', { inv: nbt.compound({ item0: nbt.compound({}), item1: item(`ae2:${c}`) }) })
    })
  }
  for (const n of [1, 16, 64]) {
    rig(`wireless_${n}`, ['AE-PW-IDLE'], (b) => {
      b.bus([1, 0, 0], 'fluix_glass').block([0, 0, 0], 'creative_energy_cell').block([1, 0, 1], 'wireless_access_point', { ...inventory(item('ae2:wireless_booster', n)), forward: nbt.string('SOUTH') })
    })
  }
  for (const n of [4, 10]) {
    rig(`chamber_${n}`, ['AE-PW-CHAMBER'], (b) => {
      b.block([0, 0, 0], 'vibration_chamber', inventory(item('minecraft:coal_block', 64))).line([1, 0, 0], 0, n)
      for (let x = 1; x <= n; x++) b.block([x, 1, 0], 'quartz_growth_accelerator')
    })
  }
  for (const id of ['energy_cell', 'dense_energy_cell']) {
    rig(`stored_${id}`, ['AE-PW-STORE'], (b) => {
      b.block([0, 0, 0], id, { internalCurrentPower: nbt.double(100_000) }).line([1, 0, 0], 0, 2, 'fluix_glass', { up: 'terminal' })
      b.block([0, 0, 2], id).line([1, 0, 2], 0, 2, 'fluix_glass', { up: 'terminal' })
    })
  }

  for (const p of AE2_PLANTS) rig(p.id, [p.title], p.build)
  for (let seed = 1; seed <= RANDOM_RIGS; seed++) rig(`random_${seed}`, ['AE-CH-NEAR', 'AE-CH-CAPACITY', 'AE-NET-FACES'], (b) => randomNetwork(b, seed))
  return rigs
}

export const RANDOM_RIGS = 60

/** ケーブル・部品・装置を、でたらめに置く。決めた形だけでは気づかない組み合わせを見る */
function randomNetwork(b: Ae2Build, seed: number): void {
  const next = sequence(seed * 7919)
  const pick = <T,>(list: readonly T[]): T => list[Math.floor(next() * list.length)]!
  const size: Vec3 = [4 + (seed % 4), 2 + (seed % 3), 4 + (seed % 3)]
  const blocks = ['interface', 'drive', 'chest', 'io_port', 'pattern_provider', 'molecular_assembler', 'charger', 'inscriber', 'energy_cell', 'security_station', S_BLOCK, 'crafting_unit', 'spatial_pylon', 'quartz_growth_accelerator', 'wireless_access_point']
  // 破壊プレーンは前のブロックを壊し、レベルエミッターは中身の数でトグルバスに信号を出すので使わない
  const parts = Object.keys(PART_DEVICES).filter((p) => !['me_p2p_tunnel', 'annihilation_plane', 'identity_annihilation_plane', 'level_emitter', 'energy_level_emitter'].includes(p))
  const colors = ['fluix', 'fluix', 'fluix', 'red', 'blue']
  const kinds = ['glass', 'covered', 'smart', 'covered_dense']
  const controllers = seed % 4 === 0 ? 0 : 1 + (seed % 3)
  for (let x = 0; x < size[0]; x++) {
    for (let y = 0; y < size[1]; y++) {
      for (let z = 0; z < size[2]; z++) {
        const pos: Vec3 = [x, y, z]
        if (y === 0 && z === 1 && x > 0 && x <= controllers) {
          b.block(pos, 'controller')
          continue
        }
        if (x === 0 && y === 0 && z === 1) {
          b.block(pos, 'creative_energy_cell')
          continue
        }
        const r = next()
        if (r < 0.15) continue
        if (r < 0.4) {
          const forward = pick(DIRECTIONS)
          b.block(pos, pick(blocks), { forward: nbt.string(forward.toUpperCase()), up: nbt.string(upFor(forward).toUpperCase()) })
          continue
        }
        const kind = pick(kinds)
        const own: Parts = {}
        // dense のケーブルには、部品を付けられない
        if (!kind.endsWith('dense')) for (const d of DIRECTIONS) if (next() < 0.18) own[d] = pick(parts)
        b.bus(pos, `${pick(colors)}_${kind}`, own)
      }
    }
  }
}
const S_BLOCK = '1k_crafting_storage'
