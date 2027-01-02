// AE2 15（Forge 1.20.1 の 15.4.12）で変わった規則（docs/ae2.md「版の違い」）。1.18.2 の規則は ae2Plugin.test.ts。
import { describe, expect, it } from 'vitest'
import { state } from '../../../tests/fixtures/blueprintFixture'
import { Ae2Build, inventory, item, upgradeCards } from '../../../tests/fixtures/ae2/ae2Build'
import type { BlockTransform } from '../../domain/blockTransform'
import { DIRECTIONS, directionVector, type Direction } from '../../domain/direction'
import { nbt } from '../../domain/nbt'
import { addVec3, type Vec3 } from '../../domain/vec3'
import { AssumptionLog } from '../assumptionLog'
import { createBuiltinRegistry } from '../builtinPlugins'
import type { CalcModpack } from '../calcPlugin'
import { evaluateAe2 } from './ae2Network'
import { CANNON_MESSAGE, runAe2 } from './ae2Plugin'
import { transformAe2State } from './ae2Turn'
import { AE2_CONFIG_PATH, loadAe2Values } from './ae2Values'
import { ae2VersionOf } from './ae2Version'

const build = (make: (b: Ae2Build) => void) => {
  const b = new Ae2Build('15')
  make(b)
  return b.fx.toBlueprint()
}
const packOf = (config: object): CalcModpack => ({ hasNamespace: () => true, config: async (path) => (path === AE2_CONFIG_PATH['15'] ? JSON.stringify(config) : null) })

async function evaluate(make: (b: Ae2Build) => void) {
  const log = new AssumptionLog()
  const result = evaluateAe2(build(make), await loadAe2Values(null, '15'), log)
  const find = (pos: Vec3, place: Direction | 'cable' | null = null) => result.networks.find((net) => net.nodes.some((n) => String(n.pos) === String(pos) && n.place === place))!
  const stateAt = (pos: Vec3, place: Direction | 'cable' | null = null) => {
    const net = find(pos, place)
    return net.states.get(net.nodes.find((n) => String(n.pos) === String(pos) && n.place === place && !n.outer)!.index)
  }
  return { ...result, find, stateAt, assumptions: log.list().map((a) => a.message) }
}
const messages = async (make: (b: Ae2Build) => void, config: object = {}) => {
  const r = await runAe2(build(make), { pack: packOf(config), ports: [] })
  return { ...r, text: r.issues.map((i) => i.message).filter((m) => m !== CANNON_MESSAGE['15']) }
}

describe('AE2 15 の設定と版', () => {
  it('[AE-VERSION] 1.20 より前の設計図は 11、1.20 からは 15 の規則', () => {
    expect(ae2VersionOf(new Ae2Build('11').block([0, 0, 0], 'interface').fx.toBlueprint())).toBe('11')
    expect(ae2VersionOf(build((b) => b.block([0, 0, 0], 'interface')))).toBe('15')
  })

  it('[AE-CONFIG] 設定は config/ae2/common.json。電気の比は ForgeEnergy', async () => {
    const own = await loadAe2Values(packOf({ general: { channels: 'X2' }, PowerRatios: { ForgeEnergy: 0.25, TechReborn: 9 } }), '15')
    expect([own.channelMode.value, own.aePerE, own.unit]).toEqual(['x2', { value: 0.25, source: 'modpack' }, 'FE'])
    const r = await messages((b) => b.block([0, 0, 0], 'creative_energy_cell').block([1, 0, 0], 'controller'))
    expect(r.summary[0]!.value.value).toBe('3 AE/t（6 FE/t）')
  })
})

describe('AE2 15 のつながり', () => {
  const C: Vec3 = [1, 1, 1]
  const faces = async (id: string, front: Direction): Promise<string> => {
    const r = await evaluate((b) => {
      b.turned(C, id, front)
      for (const d of DIRECTIONS) b.bus(addVec3(C, directionVector(d)), 'fluix_glass')
    })
    const net = r.find(C)
    return DIRECTIONS.filter((d) => net.nodes.some((n) => String(n.pos) === String(addVec3(C, directionVector(d))))).sort().join()
  }

  it.each([
    ['drive', 'up', 'down,east,north,south,west'],
    ['charger', 'east', 'down,north,south,up,west'],
    ['inscriber', 'south', 'down,east,north,up,west'],
    ['pattern_provider', 'west', 'down,east,north,south,up'],
    ['wireless_access_point', 'up', 'down'],
    ['crystal_resonance_generator', 'east', 'west'],
    ['growth_accelerator', 'east', 'east,west'],
    ['chest', 'east', 'down,east,north,south,up,west'],
  ] as const)('[AE-NET-FACES] %s を %s に向けると、つながる面は %s', async (id, front, open) => {
    expect(await faces(id, front)).toBe(open)
  })

  it('[AE-NET-FACES] 向きの分からないブロックは、北向きとみなす', async () => {
    const r = await evaluate((b) => b.block([0, 0, 1], 'drive', {}, { facing: '' }).bus([0, 0, 0], 'fluix_glass').bus([0, 0, 2], 'fluix_glass'))
    expect([r.find([0, 0, 1]) === r.find([0, 0, 0], 'cable'), r.find([0, 0, 1]) === r.find([0, 0, 2], 'cable')]).toEqual([false, true])
    const bare = await evaluate((b) => (b.fx.place([0, 0, 1], 'ae2:drive', {}), b.bus([0, 0, 0], 'fluix_glass')))
    expect(bare.networks).toHaveLength(2)
  })

  it('[AE-MB-PYLON] 1列でない空間パイロンは、何ともつながらない', async () => {
    const r = await evaluate((b) => b.block([0, 0, 0], 'creative_energy_cell').block([1, 0, 0], 'spatial_pylon').block([0, 2, 0], 'creative_energy_cell').block([1, 2, 0], 'spatial_pylon').block([2, 2, 0], 'spatial_pylon'))
    expect([r.stateAt([1, 0, 0]), r.stateAt([1, 2, 0])]).toEqual(['noPower', 'ok'])
  })

  it('[AE-MB-CPU-SAVED] 形ができていない CPU も、formed=true のまま置くとつながる', async () => {
    const r = await evaluate((b) => b.block([0, 0, 0], 'creative_energy_cell').block([1, 0, 0], 'crafting_unit', {}, { formed: 'true' }).block([0, 2, 0], 'creative_energy_cell').block([1, 2, 0], 'crafting_unit'))
    expect([r.stateAt([1, 0, 0]), r.stateAt([1, 2, 0])]).toEqual(['ok', 'noPower'])
  })

  it('[AE-QN-PAIR] 量子リングは、電力がなくてもつながる', async () => {
    const r = await evaluate((b) => {
      for (const x of [0, 6]) {
        for (let u = 0; u < 3; u++) for (let v = 0; v < 3; v++) b.block([x + u, v, 0], u === 1 && v === 1 ? 'quantum_link' : 'quantum_ring', u === 1 && v === 1 ? inventory(item('ae2:quantum_entangled_singularity', 1, { freq: nbt.long(4n) })) : {})
      }
    })
    expect(r.find([0, 0, 0])).toBe(r.find([6, 0, 0]))
  })
})

describe('AE2 15 のチャンネル', () => {
  it('[AE-CH-DENSE-FIRST] dense だけで届く装置が、近くの細いケーブルの先の装置より先', async () => {
    const r = await evaluate((b) => {
      b.block([0, 1, 1], 'controller').block([0, 2, 1], 'creative_energy_cell').line([1, 1, 1], 0, 9, 'fluix_smart_dense')
      for (let x = 2; x <= 9; x++) b.block([x, 2, 1], 'interface').block([x, 0, 1], 'interface').block([x, 1, 2], 'interface').block([x, 1, 0], 'interface')
      b.bus([1, 2, 1], 'red_glass').bus([1, 3, 1], 'red_glass', { west: 'terminal' })
    })
    expect([r.stateAt([1, 3, 1], 'west'), r.stateAt([9, 2, 1]), r.find([0, 1, 1]).channels.total]).toEqual(['noChannel', 'ok', 32])
  })

  it('[AE-CH-MULTI] CPU の残りの節に足すチャンネルは、通せる数に入れない', async () => {
    const r = await evaluate((b) => {
      b.block([0, 0, 0], 'controller').block([0, 1, 0], 'creative_energy_cell').block([1, 0, 0], '1k_crafting_storage').block([2, 0, 0], 'crafting_unit').line([3, 0, 0], 0, 9, 'fluix_glass', { up: 'terminal' })
    })
    expect(r.find([0, 0, 0]).channels.total).toBe(8)
    expect(r.find([0, 0, 0]).channels.used.get(r.graph.nodes.find((n) => n.id === 'crafting_unit')!.index)).toBe(8)
  })

  it('[AE-NET-FIBER] コントローラーがないとき、石英の繊維にはチャンネルが通らない', async () => {
    const r = await evaluate((b) => b.block([0, 0, 0], 'creative_energy_cell').bus([1, 0, 0], 'fluix_glass', { up: 'terminal', east: 'quartz_fiber' }))
    const { channels, nodes } = r.find([1, 0, 0], 'cable')
    expect(nodes.map((n) => [n.id, channels.used.get(n.index)])).toEqual([['creative_energy_cell', 1], ['fluix_glass_cable', 1], ['terminal', 1], ['quartz_fiber', 0]])
  })
})

describe('AE2 15 の電力', () => {
  const coal = inventory(item('minecraft:coal_block', 64))
  /** 振動チャンバーと、8 AE/t を使う成長加速器 users 台。spare は、ためる量を増やすためのケーブル */
  const chamber = (users: number, cards: string[], spare = 0) => (b: Ae2Build): void => {
    b.block([0, 0, 0], 'vibration_chamber', { ...coal, upgrades: upgradeCards(...cards) }).line([1, 0, 0], 0, users + spare)
    for (let x = 1; x <= users; x++) b.turned([x, 1, 0], 'growth_accelerator', 'up')
  }
  const resonance = (makers: number, users: number) => (b: Ae2Build): void => {
    b.line([0, 1, 0], 0, 4)
    for (let x = 0; x < makers; x++) b.turned([x, 0, 0], 'crystal_resonance_generator', 'down')
    for (let x = 0; x < users; x++) b.turned([x, 2, 0], 'growth_accelerator', 'up')
  }

  it('[AE-PW-RESONANCE] クリスタル共振発電機は、何台あっても 20 AE/t', async () => {
    expect((await messages(resonance(1, 2))).text).toEqual([])
    expect((await messages(resonance(2, 3))).text).toEqual([expect.stringContaining('クリスタル共振発電機（何台あっても1台分）が作るのは最大 20 AE/t')])
    expect((await messages(resonance(1, 3), { PowerRatios: { CrystalResonanceGeneratorRate: 30 } })).text).toEqual([])
  })

  it('[AE-PW-CHAMBER-CARD] 加速カード1枚につき、最大が半分ずつ増える。エネルギーカードは最大を変えない', async () => {
    expect((await messages(chamber(6, [], 30))).text).toEqual([expect.stringContaining('最大 40 AE/t')])
    expect((await messages(chamber(6, ['energy_card', 'energy_card'], 30))).text).toEqual([expect.stringContaining('最大 40 AE/t')])
    expect((await messages(chamber(6, ['speed_card'], 30))).text).toEqual([])
    expect((await messages(chamber(13, ['speed_card', 'speed_card', 'speed_card'], 40))).text).toEqual([expect.stringContaining('最大 100 AE/t')])
  })

  it('[AE-PW-CHAMBER-BUFFER] ためられる量が少ないと、作る量が足りても途切れる', async () => {
    expect((await messages(chamber(4, []))).text).toEqual([expect.stringContaining('ためられるのは 225 AE だけです')])
    expect((await messages(chamber(4, [], 8))).text).toEqual([])
    // ためられる量を増やしていくと、動かない、動いたり止まったりする、止まらない、の順に変わる
    const runs = new Set<string>()
    for (let spare = 0; spare <= 8; spare++) runs.add((await messages(chamber(4, [], spare))).text.join().split('。')[0]!)
    expect([...runs]).toEqual(['電力が途切れて、このネットワークは動きません', '電力が途切れて、止まることをくり返します', ''])
    expect((await messages((b) => (chamber(4, [])(b), b.block([0, 1, 0], 'energy_cell')))).text).toEqual([])
    expect((await messages(chamber(4, []), { PowerRatios: { GridEnergyStoragePerNode: 100 } })).text).toEqual([])
  })

  it('[AE-ANCHOR] 空間アンカーは、ネットワークのあるチャンクの数に応じて消費が増える', async () => {
    const r = await messages((b) => b.block([0, 0, 0], 'creative_energy_cell').block([1, 0, 0], 'spatial_anchor').line([2, 0, 0], 0, 31))
    expect(r.text).toEqual([])
    // 0〜32 の 33 マスは、3 チャンク
    expect(r.probes?.find((p) => String(p.pos) === '1,0,0')?.values.at(-1)?.value.value).toBe('86 AE/t')
    expect(r.assumptions.map((a) => a.message).join()).toContain('チャンクの角に合わせて数えた（3 個）')
  })
})

describe('AE2 15 の設計図', () => {
  it('[AE-CANNON] キャノンでは、ケーブルは置かれず、中身が消える。向きは残る', async () => {
    const r = await runAe2(build((b) => b.block([0, 0, 0], 'creative_energy_cell').bus([1, 0, 0], 'fluix_glass')), { pack: null, ports: [] })
    expect(r.issues.map((i) => i.message)).toEqual([expect.stringContaining('ブロックは、中身が消えます')])
  })

  const TURN: BlockTransform = { translate: [0, 0, 0], quarterTurns: 1, mirror: 'none', pivot: [0, 0, 0] }
  const FLIP: BlockTransform = { ...TURN, quarterTurns: 0, mirror: 'x' }
  it.each([
    ['ae2:drive[facing=north,spin=1]', TURN, 'ae2:drive[facing=east,spin=1]'],
    ['ae2:drive[facing=up,spin=0]', TURN, 'ae2:drive[facing=up,spin=1]'],
    ['ae2:drive[facing=down,spin=0]', TURN, 'ae2:drive[facing=down,spin=3]'],
    ['ae2:drive[facing=north,spin=1]', FLIP, 'ae2:drive[facing=north,spin=3]'],
    ['ae2:drive[facing=east,spin=0]', FLIP, 'ae2:drive[facing=west,spin=0]'],
    ['ae2:pattern_provider[push_direction=north]', TURN, 'ae2:pattern_provider[push_direction=east]'],
    ['ae2:pattern_provider[push_direction=all]', TURN, 'ae2:pattern_provider[push_direction=all]'],
  ])('[AE-STATE-TURN] %s の回転・反転', (from, t, to) => {
    expect(transformAe2State(state(from), t)?.key).toBe(to)
  })

  it('[AE-STATE-TURN] spin のないブロックと、ほかの Mod のブロックは、共通の規則に任せる', () => {
    for (const s of ['ae2:growth_accelerator[facing=north]', 'ae2:interface', 'ae2:drive[facing=?,spin=0]', 'ae2:drive[facing=north,spin=9]', 'create:shaft[axis=x]']) expect(transformAe2State(state(s), TURN)).toBeNull()
    expect(createBuiltinRegistry().transformState(state('ae2:drive[facing=up,spin=0]'), TURN)?.key).toBe('ae2:drive[facing=up,spin=1]')
  })
})
