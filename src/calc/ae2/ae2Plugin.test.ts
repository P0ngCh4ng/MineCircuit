import { describe, expect, it } from 'vitest'
import { Ae2Build, inventory, item, meTunnel } from '../../../tests/fixtures/ae2/ae2Build'
import { Blueprint } from '../../domain/blueprint'
import type { BlockTransform } from '../../domain/blockTransform'
import { DIRECTIONS, directionVector, type Direction } from '../../domain/direction'
import { nbt, type RawNbt } from '../../domain/nbt'
import { addVec3, type Vec3 } from '../../domain/vec3'
import { state } from '../../../tests/fixtures/blueprintFixture'
import { AssumptionLog } from '../assumptionLog'
import { createBuiltinRegistry } from '../builtinPlugins'
import type { CalcModpack } from '../calcPlugin'
import { ae2Plugin, CANNON_MESSAGE, runAe2, transformAe2BlockEntity } from './ae2Plugin'
import { cellDrain, parseCable } from './ae2Blocks'
import { controllerProblem } from './ae2Channels'
import { evaluateAe2, type NodeState } from './ae2Network'
import { AE2_CONFIG_PATH, capacity, loadAe2Values } from './ae2Values'

const build = (make: (b: Ae2Build) => void) => {
  const b = new Ae2Build()
  make(b)
  return b.fx.toBlueprint()
}
const packOf = (config: string | null): CalcModpack => ({ hasNamespace: () => true, config: async (path) => (path === AE2_CONFIG_PATH['11'] ? config : null) })

async function evaluate(make: (b: Ae2Build) => void, config: string | null = null) {
  const log = new AssumptionLog()
  const values = await loadAe2Values(packOf(config), '11')
  const result = evaluateAe2(build(make), values, log)
  /** 位置と面で、節の動きを引く */
  const stateAt = (pos: Vec3, place: Direction | 'cable' | null = null): NodeState | undefined => {
    for (const net of result.networks) for (const n of net.nodes) if (String(n.pos) === String(pos) && n.place === place && !n.outer) return net.states.get(n.index)
    return undefined
  }
  const networkAt = (pos: Vec3, place: Direction | 'cable' | null = null, outer = false) => result.networks.find((net) => net.nodes.some((n) => String(n.pos) === String(pos) && n.place === place && n.outer === outer))!
  const joined = (a: Vec3, b: Vec3): boolean => result.networks.some((net) => [a, b].every((p) => net.nodes.some((n) => String(n.pos) === String(p) && (n.place === null || n.place === 'cable'))))
  return { ...result, stateAt, networkAt, joined, assumptions: log.list().map((a) => a.message) }
}
const runAll = (make: (b: Ae2Build) => void, config: string | null = null) => runAe2(build(make), { pack: packOf(config), ports: [] })
/** ケーブルがあれば必ず出る、スキーマティキャノンの知らせを除いた結果 */
const run = async (make: (b: Ae2Build) => void, config: string | null = null) => {
  const r = await runAll(make, config)
  return { ...r, issues: r.issues.filter((i) => i.message !== CANNON_MESSAGE['11']) }
}
const cell = (b: Ae2Build, pos: Vec3 = [0, 0, 0]) => b.block(pos, 'creative_energy_cell')

describe('AE2 の設定', () => {
  it('[AE-CONFIG] common.json のチャンネルの倍率と電力の比を読む。ないとき・読めないときは内蔵の初期値', async () => {
    const own = await loadAe2Values(packOf('{"general":{"channels":"X3"},"PowerRatios":{"TechReborn":4,"UsageMultiplier":"x"},"wireless":{"wirelessBaseCost":5,"wirelessCostMultiplier":2}}'), '11')
    expect([own.channelMode, own.aePerE, own.usageMultiplier.source, own.notes]).toEqual([{ value: 'x3', source: 'modpack' }, { value: 4, source: 'modpack' }, 'builtin', []])
    expect([own.wirelessBase.value, own.wirelessPerBooster.value]).toEqual([5, 2])
    expect((await loadAe2Values(packOf('{"wireless":[]}'), '11')).wirelessBase).toEqual({ value: 8, source: 'builtin' })
    expect((await loadAe2Values(null, '11')).notes[0]).toContain('Modpack がない')
    expect((await loadAe2Values(packOf(null), '11')).notes[0]).toContain('がないので')
    const broken = await loadAe2Values(packOf('{'), '11')
    expect([broken.notes[0], broken.channelMode.value]).toEqual([expect.stringContaining('読めない'), 'default'])
    expect((await loadAe2Values(packOf('{"general":{"channels":"many"}}'), '11')).channelMode.source).toBe('builtin')
  })

  it.each([['default', 8, 32], ['x2', 16, 64], ['x3', 24, 96], ['x4', 32, 128], ['infinite', Infinity, Infinity]] as const)('[AE-CONFIG] %s の上限', (mode, normal, dense) => {
    expect([capacity(mode, 'normal'), capacity(mode, 'dense')]).toEqual([normal, dense])
  })
})

describe('AE2 のつながり', () => {
  const C: Vec3 = [1, 1, 1]
  const faces = async (id: string, data: Record<string, ReturnType<typeof nbt.string> | ReturnType<typeof nbt.byte>> = {}): Promise<string> => {
    const r = await evaluate((b) => {
      b.block(C, id, data)
      for (const d of DIRECTIONS) b.bus(addVec3(C, directionVector(d)), 'fluix_glass')
    })
    return DIRECTIONS.filter((d) => r.joined(C, addVec3(C, directionVector(d)))).join()
  }

  it.each([
    ['charger', { forward: 'EAST' }, 'down,up,north,south,west'],
    ['inscriber', {}, 'down,up,south,west,east'],
    ['wireless_access_point', { forward: 'UP' }, 'down'],
    ['quartz_growth_accelerator', { forward: 'UP', up: 'SOUTH' }, 'north,south'],
    ['pattern_provider', { forward: 'WEST' }, 'down,up,north,south,east'],
    ['drive', { forward: 'WEST' }, 'down,up,north,south,west,east'],
    ['interface', { forward: 'こわれた値' }, 'down,up,north,south,west,east'],
  ])('[AE-NET-FACES] %s %o', async (id, data, expected) => {
    expect(await faces(id, Object.fromEntries(Object.entries(data).map(([k, v]) => [k, nbt.string(v!)])))).toBe(expected)
  })

  it('[AE-NET-FACES] パターンプロバイダーは、omniDirectional が 1 か、生データがなければ6面すべて', async () => {
    expect(await faces('pattern_provider', { omniDirectional: nbt.byte(1) })).toBe(DIRECTIONS.join())
    const bp = build((b) => {
      b.fx.place([0, 0, 0], 'ae2:pattern_provider', { omnidirectional: 'true' })
      b.bus([0, 0, 1], 'fluix_glass').bus([1, 0, 0], 'fluix_glass')
    })
    expect(evaluateAe2(bp, await loadAe2Values(null, '11'), new AssumptionLog()).networks).toHaveLength(1)
  })

  it('[AE-NET-COLOR] 色の違うケーブルはつながらず、fluix はどれともつながる', async () => {
    const r = await evaluate((b) => b.bus([0, 0, 0], 'red_glass').bus([1, 0, 0], 'blue_smart').bus([2, 0, 0], 'fluix_covered_dense').bus([0, 0, 1], 'red_smart_dense'))
    expect([r.joined([0, 0, 0], [1, 0, 0]), r.joined([1, 0, 0], [2, 0, 0]), r.joined([0, 0, 0], [0, 0, 1])]).toEqual([false, true, true])
    expect(parseCable('ae2:light_blue_covered_dense_cable')).toEqual({ color: 'light_blue', carry: 'dense' })
  })

  it('[AE-NET-PART] 部品の付いた面はふさがる。ケーブルのない部品は1つだけになる', async () => {
    const r = await evaluate((b) => b.bus([0, 0, 0], 'fluix_glass', { east: 'cable_anchor' }).bus([1, 0, 0], 'fluix_glass', { up: 'terminal' }).bus([1, 0, 1], null, { north: 'terminal' }))
    expect(r.joined([0, 0, 0], [1, 0, 0])).toBe(false)
    expect(r.networkAt([1, 0, 0], 'up').nodes).toHaveLength(2)
    expect(r.networkAt([1, 0, 1], 'north').nodes).toHaveLength(1)
  })

  it('知らないケーブルと部品は、ないものとして仮定に載せる', async () => {
    const r = await evaluate((b) => b.bus([0, 0, 0], 'strange', { up: 'terminal' }).bus([1, 0, 0], 'fluix_glass', { up: { id: 'nothing', data: {} } }))
    expect(r.assumptions.filter((a) => a.includes('知らない'))).toHaveLength(2)
    const other = build((b) => b.fx.place([0, 0, 0], 'ae2:cable_bus', {}, nbt.compound({ up: nbt.compound({ id: nbt.string('other:part') }), down: nbt.compound({}) })))
    const log = new AssumptionLog()
    evaluateAe2(other, await loadAe2Values(null, '11'), log)
    expect(log.list()[0]!.message).toContain('other:part')
  })

  it.each([
    ['toggle_bus', true, true],
    ['toggle_bus', false, false],
    ['inverted_toggle_bus', true, false],
    ['inverted_toggle_bus', false, true],
  ])('[AE-NET-TOGGLE] %s：信号 %s ならつながるか %s', async (id, signal, expected) => {
    const r = await evaluate((b) => {
      b.bus([0, 1, 0], 'fluix_glass', { east: id }).bus([1, 1, 0], 'fluix_glass')
      if (signal) b.fx.place([0, 0, 0], 'minecraft:redstone_block')
    })
    expect(r.joined([0, 1, 0], [1, 1, 0])).toBe(expected)
  })

  it('[AE-NET-TOGGLE] 保存されたときに信号が届いていれば、あるとみなす', async () => {
    const r = await evaluate((b) => b.bus([0, 0, 0], 'fluix_glass', { east: 'toggle_bus' }, { hasRedstone: nbt.int(0) }).bus([1, 0, 0], 'fluix_glass'))
    expect(r.joined([0, 0, 0], [1, 0, 0])).toBe(true)
    expect(r.assumptions.join()).toContain('届いているとみなした')
  })

  it('[AE-NET-FIBER] 石英の繊維は、電力だけを分け合う', async () => {
    const r = await evaluate((b) => cell(b).bus([1, 0, 0], 'fluix_glass', { east: 'quartz_fiber' }).bus([2, 0, 0], 'fluix_glass', { up: 'terminal' }))
    expect(r.joined([1, 0, 0], [2, 0, 0])).toBe(false)
    expect(r.stateAt([2, 0, 0], 'up')).toBe('ok')
  })
})

describe('AE2 のチャンネル', () => {
  const line = (count: number, cable = 'fluix_glass') => (b: Ae2Build) => cell(b.block([0, 0, 0], 'controller').line([1, 0, 0], 0, count, cable, { up: 'import_bus' }), [0, 1, 0])

  it('[AE-CH-CAPACITY][AE-CH-NEAR] 普通のケーブルは近い方から 8 個まで', async () => {
    const r = await evaluate(line(10))
    expect(Array.from({ length: 10 }, (_, i) => r.stateAt([i + 1, 0, 0], 'up'))).toEqual([...Array<string>(8).fill('ok'), 'noChannel', 'noChannel'])
  })

  it('[AE-CH-CAPACITY] infinite なら制限がない', async () => {
    const r = await run(line(10), '{"general":{"channels":"infinite"}}')
    expect(r.issues).toEqual([])
    expect(r.probes?.find((p) => String(p.pos) === '1,0,0')?.values[0]!.value.value).toBe('10 / 制限なし')
  })

  it('[AE-CH-CAPACITY] dense のケーブルは 32 個まで', async () => {
    const r = await evaluate((b) => {
      cell(b.block([0, 1, 0], 'controller'), [0, 2, 0])
      for (let i = 1; i <= 17; i++) {
        const own = i % 2 ? 'red_glass' : 'blue_glass'
        b.bus([i, 1, 0], 'fluix_smart_dense').bus([i, 0, 0], own, { down: 'export_bus' }).bus([i, 2, 0], own, { up: 'export_bus' })
      }
    })
    expect(r.networks[0]!.channels.total).toBe(32)
    expect([r.stateAt([16, 0, 0], 'down'), r.stateAt([17, 0, 0], 'down')]).toEqual(['ok', 'noChannel'])
  })

  it('[AE-CH-CAPACITY] コントローラーの面ごとに別の線になる。2つに触れる装置は1つの線だけを使う', async () => {
    const r = await evaluate((b) => {
      cell(b.block([0, 0, 0], 'controller').block([1, 0, 0], 'controller'), [0, 1, 0]).block([1, 1, 0], 'charger', { forward: nbt.string('UP') })
      b.line([0, 0, 1], 2, 8, 'red_glass', { west: 'import_bus' }).line([1, 0, 1], 2, 8, 'blue_glass', { east: 'import_bus' })
    })
    expect(r.networks[0]!.channels.total).toBe(16)
    const both = await evaluate((b) => cell(b.block([0, 0, 0], 'controller').block([1, 0, 0], 'controller').block([0, 0, 1], 'controller'), [0, 1, 0]).block([1, 0, 1], 'interface'))
    expect([both.networks[0]!.channels.total, both.networks[0]!.channels.steps]).toEqual([1, 2])
  })

  it('[AE-CH-CABLE-FIRST] 同じ近さなら、先にケーブルを通る', async () => {
    // コントローラーから (1,1) まで、装置を通る道とケーブルを通る道がある
    const r = await evaluate((b) => cell(b.block([0, 0, 0], 'controller'), [0, 0, 1]).block([1, 0, 0], 'charger', { forward: nbt.string('NORTH') }).bus([0, 1, 0], 'fluix_glass').block([1, 1, 0], 'interface'))
    const used = r.networks[0]!.channels.used
    const node = (id: string) => used.get(r.graph.nodes.find((n) => n.id === id)!.index)
    expect([node('fluix_glass_cable'), node('charger')]).toEqual([1, 0])
  })

  it('[AE-CH-MULTI] クラフト用 CPU は全体で1チャンネル', async () => {
    const r = await evaluate((b) => cell(b.block([0, 0, 0], 'controller'), [0, 1, 0]).bus([1, 0, 0], 'fluix_glass').block([2, 0, 0], '1k_crafting_storage').block([3, 0, 0], 'crafting_unit'))
    expect([r.networks[0]!.channels.total, r.stateAt([3, 0, 0])]).toEqual([1, 'ok'])
  })

  it('[AE-CH-ORDER] 同じ条件の装置が多すぎれば、置いた順で止まるものが変わると出す', async () => {
    const make = (b: Ae2Build): void => {
      cell(b.block([0, 1, 1], 'controller'), [0, 2, 1]).line([1, 1, 1], 0, 4)
      for (let x = 1; x <= 4; x++) b.block([x, 0, 1], 'interface').block([x, 2, 1], 'interface').block([x, 1, 0], 'interface')
    }
    const r = await evaluate(make)
    expect(r.networks[0]!.channels.total).toBe(8)
    expect(r.stateAt([1, 0, 1])).toBe('ok')
    const issue = (await run(make)).issues.find((i) => i.message.includes('置いた順'))
    expect(issue?.positions!.length).toBeGreaterThan(1)
  })

  it('[AE-AH-LIMIT] コントローラーがなければ 8 個まで。超えたら全部止まる', async () => {
    const adhoc = (n: number) => (b: Ae2Build) => cell(b).line([1, 0, 0], 0, n, 'fluix_glass', { up: 'storage_bus' })
    expect((await run(adhoc(8))).issues).toEqual([])
    expect((await run(adhoc(9))).issues.map((i) => i.message)).toEqual([expect.stringContaining('9 必要なので')])
    expect((await evaluate(adhoc(9))).stateAt([1, 0, 0], 'up')).toBe('noChannel')
  })

  it('[AE-AH-NESTED] コントローラーなしで、ME の P2P の内側と外側が同じネットワークにあれば止まる', async () => {
    const r = await run((b) => cell(b).bus([1, 0, 0], 'fluix_glass').bus([2, 0, 0], 'fluix_glass', { south: meTunnel(9, false) }).bus([1, 0, 1], 'fluix_glass').bus([2, 0, 1], 'fluix_glass'))
    expect(r.issues.map((i) => i.message)).toEqual([expect.stringContaining('P2P トンネルの内側と外側')])
  })
})

describe('AE2 のコントローラー', () => {
  const row = (n: number): Vec3[] => Array.from({ length: n }, (_, i): Vec3 => [i, 0, 0])

  it('[AE-CT-SIZE][AE-CT-CROSS][AE-CT-JOINED] 置き方の誤り', () => {
    expect(controllerProblem(row(7))).toBeNull()
    expect(controllerProblem(row(8))).toBe('large')
    expect(controllerProblem([[0, 0, 1], [1, 0, 1], [2, 0, 1], [1, 0, 0], [1, 0, 2]])).toBe('cross')
    expect(controllerProblem([[0, 0, 0], [1, 0, 0], [2, 0, 0], [1, 0, 1]])).toBeNull()
    expect(controllerProblem([[0, 0, 0], [2, 0, 0]])).toBe('split')
  })

  it.each([
    ['AE-CT-SIZE', row(8), '7×7×7'],
    ['AE-CT-CROSS', [[1, 0, 0], [0, 0, 1], [1, 0, 1], [2, 0, 1], [1, 0, 2]], '両隣'],
  ] as [string, Vec3[], string][])('[%s] 問題に出し、装置は全部止まる', async (_rule, cells, text) => {
    const r = await run((b) => {
      for (const c of cells) b.block(c, 'controller')
      b.bus([1, 1, 0], 'fluix_glass', { up: 'terminal' })
    })
    expect(r.issues.map((i) => i.message)).toEqual([expect.stringContaining(text)])
  })

  it('[AE-CT-JOINED] 離れたコントローラー', async () => {
    const r = await run((b) => b.block([0, 0, 0], 'controller').bus([1, 0, 0], 'fluix_glass').block([2, 0, 0], 'controller'))
    expect(r.issues.map((i) => i.message)).toEqual([expect.stringContaining('離れたコントローラー')])
  })
})

describe('AE2 の組み立てるブロック', () => {
  const problems = async (id: string, cells: readonly (readonly [Vec3, string?])[]) =>
    (await run((b) => {
      cell(b)
      for (const [p, own] of cells) b.block(addVec3(p, [1, 0, 0]), own ?? id)
    })).issues.map((i) => i.message)

  it('[AE-MB-CPU] すき間のない直方体で、17 以下で、ストレージがある', async () => {
    const S = '1k_crafting_storage'
    expect(await problems(S, [[[0, 0, 0]]])).toEqual([])
    expect(await problems(S, [[[0, 0, 0]], [[1, 0, 0]], [[0, 1, 0]]])).toEqual([expect.stringContaining('直方体')])
    expect(await problems('crafting_unit', [[[0, 0, 0]]])).toContainEqual(expect.stringContaining('クラフトストレージがありません'))
    expect(await problems(S, Array.from({ length: 18 }, (_, i) => [[i, 0, 0]] as const))).toContainEqual(expect.stringContaining('17 ブロックを超えて'))
  })

  it('[AE-MB-PYLON] 1列でなければ知らせる。それでも隣とつながり、1つずつチャンネルを使う', async () => {
    expect(await problems('spatial_pylon', [[[0, 0, 0]], [[1, 0, 0]]])).toEqual([])
    expect(await problems('spatial_pylon', [[[0, 0, 0]]])).toEqual([expect.stringContaining('1列')])
    const bent = await evaluate((b) => cell(b).block([1, 0, 0], 'spatial_pylon').block([2, 0, 0], 'spatial_pylon').block([2, 1, 0], 'spatial_pylon'))
    expect(bent.networks.map((n) => n.channels.total)).toEqual([3])
  })

  const ring = (b: Ae2Build, x: number, freq: number | null, skip?: string): void => {
    for (let u = 0; u < 3; u++) {
      for (let v = 0; v < 3; v++) {
        if (`${u},${v}` === skip) continue
        const center = u === 1 && v === 1
        b.block([x + u, v, 0], center ? 'quantum_link' : 'quantum_ring', center && freq !== null ? inventory(item('ae2:quantum_entangled_singularity', 1, { freq: nbt.long(BigInt(freq)) })) : {})
      }
    }
  }

  it('[AE-QN-SHAPE] 3×3 の形でなければ知らせる。外とつながるのは辺の中央だけ', async () => {
    expect((await run((b) => ring(b, 0, null, '0,0'))).issues.map((i) => i.message)).toContainEqual(expect.stringContaining('3×3'))
    const r = await evaluate((b) => {
      ring(b, 0, null)
      b.bus([0, 3, 0], 'fluix_glass').bus([1, 3, 0], null, { up: 'terminal' }).bus([3, 1, 0], 'fluix_glass').bus([1, 1, 1], 'fluix_glass')
    })
    expect([r.joined([0, 0, 0], [0, 3, 0]), r.joined([0, 0, 0], [3, 1, 0]), r.joined([0, 0, 0], [1, 1, 1])]).toEqual([false, true, false])
  })

  it('[AE-QN-PAIR] 同じ特異点の2つは、両方に電力があればつながる。相手がなければ仮定に載せる', async () => {
    const two = (power: boolean) => (b: Ae2Build): void => {
      ring(b, 0, 7)
      ring(b, 5, 7)
      cell(b, [3, 1, 0])
      if (power) cell(b, [8, 1, 0])
    }
    expect((await evaluate(two(true))).joined([0, 0, 0], [5, 0, 0])).toBe(true)
    expect((await evaluate(two(false))).joined([0, 0, 0], [5, 0, 0])).toBe(false)
    const one = await run((b) => ring(b, 0, 7))
    expect(one.assumptions.map((a) => a.message).join()).toContain('量子リンクが設計図の中にない')
  })
})

describe('AE2 の P2P', () => {
  const carrier = (freq: number, inner = 5) => (b: Ae2Build): void => {
    cell(b.block([0, 0, 0], 'controller'), [0, 1, 0]).line([1, 0, 0], 0, 4)
    b.bus([2, 0, 0], 'fluix_glass', { south: meTunnel(inner, false) }).block([2, 0, 1], 'controller')
    cell(b, [2, 1, 1]).bus([4, 0, 0], 'fluix_glass', { south: meTunnel(freq, true) }).line([4, 0, 1], 2, 10, 'fluix_covered_dense')
    for (let z = 1; z <= 10; z++) b.bus([4, 1, z], z % 2 ? 'red_glass' : 'blue_glass', { up: 'import_bus' })
  }

  it('[AE-P2P-LINK][AE-P2P-CARRY] 同じ番号の入口と出口がつながり、外側は 8 を超えて通す', async () => {
    const r = await evaluate(carrier(5))
    expect(r.joined([2, 0, 1], [4, 0, 10])).toBe(true)
    expect(r.stateAt([4, 1, 10], 'up')).toBe('ok')
  })

  it('[AE-P2P-LINK] 番号が違うか 0 ならつながらない', async () => {
    expect((await evaluate(carrier(6))).joined([2, 0, 1], [4, 0, 10])).toBe(false)
    expect((await evaluate(carrier(0, 0))).joined([2, 0, 1], [4, 0, 10])).toBe(false)
    // 番号も向きもない生データは、入口で番号 0
    const bare = await evaluate((b) => cell(b).bus([1, 0, 0], 'fluix_glass', { up: 'me_p2p_tunnel' }))
    expect([bare.graph.tunnels[0]!.frequency, bare.graph.tunnels[0]!.output]).toEqual([0, false])
  })

  it('[AE-P2P-CARRY] ほかの P2P の外側を通る道では、内側のチャンネルを取れない', async () => {
    const r = await evaluate((b) => {
      carrier(5)(b)
      b.bus([5, 0, 1], 'fluix_glass', { up: meTunnel(3, false) })
    })
    expect(r.stateAt([5, 0, 1], 'up')).toBe('noChannel')
  })

  it('つながると止まる P2P は、途中の状態で計算して仮定に載せる', async () => {
    // つながると、2つのコントローラーが1つのネットワークに入って全部止まり、止まるとまた離れる
    const r = await evaluate((b) => {
      cell(b.block([0, 0, 0], 'controller'), [0, 1, 0]).line([1, 0, 0], 0, 4)
      b.bus([2, 0, 0], 'red_glass', { south: meTunnel(5, false) }).block([2, 0, 1], 'controller')
      b.bus([4, 0, 0], 'fluix_glass', { south: meTunnel(5, true) }).bus([4, 0, 1], 'fluix_glass').bus([5, 0, 1], 'fluix_glass').bus([5, 0, 0], 'fluix_glass')
    })
    expect(r.assumptions).toContain('ME の P2P のつながりが決まらないので、途中の状態で計算した')
  })
})

describe('AE2 の電力', () => {
  const idleOf = async (make: (b: Ae2Build) => void) => (await evaluate(make)).networks[0]!

  it.each([
    ['drive', inventory(item('ae2:item_storage_cell_4k'), item('ae2:fluid_storage_cell_256k')), 5.5],
    ['chest', { inv: nbt.compound({ item0: item('ae2:item_storage_cell_64k'), item1: item('ae2:item_storage_cell_1k') }) }, 1.5],
    ['wireless_access_point', inventory(item('ae2:wireless_booster', 64)), 8 + 64 ** 2],
    ['wireless_access_point', inventory(nbt.compound({}), nbt.int(0), nbt.compound({ id: nbt.string('ae2:wireless_booster') })), 9],
    ['quartz_growth_accelerator', {}, 8],
    ['spatial_anchor', {}, 80],
  ] as const)('[AE-PW-IDLE] %s の待機の消費', async (id, data, expected) => {
    const r = await evaluate((b) => b.block([0, 0, 0], id, data))
    expect(r.idle.get(0)).toBe(expected)
  })

  it.each([
    ['ae2:item_storage_cell_1k', 0.5], ['ae2:fluid_storage_cell_4k', 1], ['ae2:item_storage_cell_16k', 1.5], ['ae2:item_storage_cell_64k', 2], ['ae2:item_storage_cell_256k', 2.5],
    ['ae2:portable_item_cell_64k', 0.5], ['ae2:color_applicator', 0.5], ['ae2:matter_cannon', 0.5], ['ae2:creative_item_cell', 0], ['ae2:creative_fluid_cell', 0], ['ae2:item_storage_cell_3k', null], ['other:cell', null],
  ])('[AE-PW-CELL] %s は %s AE/t', (id, expected) => expect(cellDrain(id)).toBe(expected))

  it('[AE-PW-CELL] 知らないセルは 0 とし、仮定に載せる', async () => {
    const r = await evaluate((b) => b.block([0, 0, 0], 'drive', inventory(item('other:cell'))))
    expect([r.idle.get(0), r.assumptions.join()]).toEqual([2, expect.stringContaining('other:cell')])
  })

  it('[AE-PW-CHANNEL] 通った節と線の数 ÷ 128 を足し、設定の倍率を掛ける', async () => {
    // コントローラー 3、部品 1、線は コントローラー→ケーブル→部品 の 2 本と節 2 つ
    const make = (b: Ae2Build) => cell(b.block([0, 0, 0], 'controller').bus([1, 0, 0], 'fluix_glass', { up: 'import_bus' }), [0, 1, 0])
    expect((await idleOf(make)).drain).toBe(4 + 4 / 128)
    expect((await evaluate(make, '{"PowerRatios":{"UsageMultiplier":2}}')).networks[0]!.drain).toBe(2 * (4 + 4 / 128))
    // コントローラーなしは、節の数 3 × チャンネル 1
    expect((await idleOf((b) => cell(b).bus([1, 0, 0], 'fluix_glass', { up: 'import_bus' }))).drain).toBe(1 + 3 / 128)
  })

  const chamber = (n: number, data = inventory(item('minecraft:coal', 1))) => (b: Ae2Build): void => {
    b.block([0, 0, 0], 'vibration_chamber', data).line([1, 0, 0], 0, n)
    for (let x = 1; x <= n; x++) b.block([x, 1, 0], 'quartz_growth_accelerator')
  }
  it('[AE-PW-CHAMBER] 振動チャンバー1つは 40 AE/t まで', async () => {
    expect((await run(chamber(5))).issues).toEqual([])
    expect((await run(chamber(5, { burnTime: nbt.double(10) } as never))).issues).toEqual([])
    expect((await run(chamber(6))).issues.map((i) => i.message)).toEqual([expect.stringContaining('48 AE/t 要りますが、振動チャンバーが作るのは最大 40 AE/t')])
    expect((await evaluate(chamber(6))).stateAt([1, 1, 0])).toBe('noPower')
  })

  it('[AE-PW-STORE] ためた分だけなら、止まるまでの秒数を出す', async () => {
    const r = await run((b) => b.block([0, 0, 0], 'energy_cell', { internalCurrentPower: nbt.double(1600) }).block([1, 0, 0], 'quartz_growth_accelerator', { forward: nbt.string('UP'), up: nbt.string('EAST') }))
    expect(r.issues.map((i) => [i.severity, i.message])).toEqual([['warning', expect.stringContaining('約 10 秒')]])
  })

  it('[AE-PW-NONE] 電力の出どころがなければ知らせる。チャンネルの割り当ては残る', async () => {
    const make = (b: Ae2Build) => b.bus([0, 0, 0], 'fluix_glass', { up: 'terminal' })
    const r = await run(make)
    expect(r.issues.map((i) => i.severity)).toEqual(['warning'])
    expect(r.summary.at(-1)!.value.value).toContain('電力なし')
    const e = await evaluate(make)
    expect([e.stateAt([0, 0, 0], 'up'), e.networks[0]!.channels.total]).toEqual(['noPower', 1])
    expect((await run((b) => b.block([0, 0, 0], 'charger'))).issues).toEqual([])
  })

  it('[AE-PW-INLET] 口があれば、外から足りるだけ来るとみなす', async () => {
    const r = await run((b) => b.block([0, 0, 0], 'energy_acceptor').block([1, 0, 0], 'interface'))
    expect(r.issues).toEqual([])
    expect(r.assumptions.map((a) => a.message).join()).toContain('外から足りるだけの電気')
  })

  it('[AE-ANCHOR] 空間アンカーがチャンクを読み込まないことを知らせる', async () => {
    const r = await run((b) => cell(b).block([1, 0, 0], 'spatial_anchor'))
    expect(r.issues.map((i) => [i.severity, i.message])).toEqual([['info', expect.stringContaining('チャンクは読み込まれません')]])
  })
})

describe('AE2 のプラグイン', () => {
  it('[AE-CANNON] ケーブルか部品があれば、スキーマティキャノンで置けないことを1つだけ知らせる', async () => {
    const r = await runAll((b) => cell(b).line([1, 0, 0], 0, 3))
    expect(r.issues).toEqual([{ pos: [1, 0, 0], message: CANNON_MESSAGE['11'], severity: 'info' }])
    expect((await runAll((b) => cell(b))).issues).toEqual([])
  })

  it('ネットワークに関わるブロックがあるときだけ計算する', () => {
    const plugin = ae2Plugin()
    expect(plugin.supports(build((b) => cell(b)), null)).toBe(true)
    expect(plugin.supports(build((b) => b.fx.place([0, 0, 0], 'ae2:sky_stone_block')), null)).toBe(false)
    expect(plugin.supports(build((b) => b.fx.place([0, 0, 0], 'minecraft:stone')), null)).toBe(false)
    expect(createBuiltinRegistry().transformBlockEntity(state('ae2:drive'), nbt.compound({}), TURN, [0, 0, 0], [0, 0, 0], { min: [0, 0, 0], max: [0, 0, 0] })).not.toBeNull()
  })

  it('重なったリージョンは、先のものだけを使う', async () => {
    const [first] = build((b) => cell(b)).regions
    const [second] = build((b) => b.block([0, 0, 0], 'controller')).regions
    const log = new AssumptionLog()
    const { graph } = evaluateAe2(new Blueprint('x', 'litematic', 2975, [first!, second!]), await loadAe2Values(null, '11'), log)
    expect(graph.nodes.map((n) => n.id)).toEqual(['creative_energy_cell'])
  })

  it('一覧・プローブ・問題をまとめる', async () => {
    const r = await run((b) => cell(b.block([0, 0, 0], 'controller'), [0, 1, 0]).line([1, 0, 0], 0, 9, 'fluix_glass', { up: 'import_bus' }).bus([5, 5, 5], 'red_glass').bus([7, 5, 5], 'fluix_glass', { up: 'me_p2p_tunnel' }))
    expect(r.summary.map((s) => [s.label, s.value.value]).slice(1, 3)).toEqual([['チャンネルのない装置', '1 個'], ['AE2 1', expect.stringMatching(/^チャンネル 8 \/ 必要 9 \/ 12\./)]])
    expect(r.summary[0]!.value.value).toMatch(/AE\/t（.* E\/t）$/)
    expect(r.issues[0]).toMatchObject({ pos: [9, 0, 0], message: expect.stringContaining('装置 1 個が止まります') })
    expect(r.probes?.find((p) => String(p.pos) === '9,0,0')?.values.map((v) => `${v.label}=${v.value.value}`)).toEqual(['チャンネル=0 / 8', '部品（上）=チャンネルがなく止まる', '消費（待機）=1 AE/t'])
    // ケーブルだけのものは一覧に出さない
    expect(r.probes?.some((p) => String(p.pos) === '5,5,5')).toBe(false)
    expect((await run((b) => b.bus([0, 0, 0], 'red_glass'))).summary).toEqual([])
  })

  const TURN: BlockTransform = { translate: [0, 0, 0], quarterTurns: 1, mirror: 'none', pivot: [0, 0, 0] }
  const FLIP: BlockTransform = { ...TURN, quarterTurns: 0, mirror: 'x' }
  const keys = (data: RawNbt) => Object.fromEntries([...data.value].map(([k, v]) => [k, v.type === 'string' ? v.value : v.type]))

  it('[AE-NBT-TURN] ケーブルの部品と外装は面を移し、ほかのブロックは forward と up を回す', () => {
    const part = nbt.compound({ id: nbt.string('ae2:terminal') })
    const bus = nbt.compound({ cable: part, north: nbt.string('北'), east: nbt.string('東'), up: nbt.string('上'), facadeWest: nbt.string('外装') })
    expect(keys(transformAe2BlockEntity(state('ae2:cable_bus'), bus, TURN)!.nbt)).toEqual({ cable: 'compound', up: '上', east: '北', south: '東', facadeNorth: '外装' })
    expect(keys(transformAe2BlockEntity(state('ae2:cable_bus'), bus, FLIP)!.nbt)).toEqual({ cable: 'compound', up: '上', north: '北', west: '東', facadeEast: '外装' })
    const drive = nbt.compound({ forward: nbt.string('WEST'), up: nbt.string('UP'), other: nbt.int(1) })
    expect(keys(transformAe2BlockEntity(state('ae2:drive'), drive, TURN)!.nbt)).toEqual({ forward: 'NORTH', up: 'UP', other: 'int' })
    expect(keys(transformAe2BlockEntity(state('ae2:drive'), nbt.compound({ forward: nbt.string('?') }), TURN)!.nbt)).toEqual({ forward: '?' })
    expect(transformAe2BlockEntity(state('create:shaft'), drive, TURN)).toBeNull()
  })
})
