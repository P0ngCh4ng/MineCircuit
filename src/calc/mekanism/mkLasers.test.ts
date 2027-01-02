import { describe, expect, it } from 'vitest'
import { MkBuild, type MkOptions } from '../../../tests/fixtures/mekanism/mkBuild'
import { laserRigs } from '../../../tests/fixtures/mekanism/mkLaserRigs'
import { BALL, rounded } from '../../../tests/fixtures/mekanism/mkReactorRigs'
import { nbt } from '../../domain/nbt'
import type { Vec3 } from '../../domain/vec3'
import { runMekanism } from './mkPlugin'

const STONE = 'minecraft:stone'
const pack = { hasNamespace: () => true, config: async () => null, recipeBook: async () => null }
const run = (b: MkBuild, p: object | null = pack) => runMekanism(b.fx.toBlueprint(), { pack: p, ports: [], mode: 'saved' } as never)
const rigs = new Map(laserRigs().map((r) => [r.id, r]))
/** そのブロックの画面の値 */
const at = async (b: MkBuild, pos: Vec3): Promise<string> => (await run(b)).probes!.filter((p) => p.pos.join() === pos.join()).flatMap((p) => p.values.map((v) => `${v.label}=${v.value.value}`)).join(' / ')
const rig = (id: string, pos: Vec3): Promise<string> => at(rigs.get(`laser-${id}`)!.build, pos)
const amplifier = (data: Record<string, string>, facing: MkOptions['facing'] = 'east'): MkOptions => ({ facing, data: Object.fromEntries(Object.entries(data).map(([k, v]) => [k, nbt.string(v)])) })
const line = (): MkBuild => new MkBuild().device([0, 0, 0], 'ultimate_energy_cube', { facing: 'east', energy: 256_000_000 }).device([1, 0, 0], 'laser', { facing: 'east' })

describe('レーザー', () => {
  it('[MK-LASER] 届いた電気を、1 tick に 10,000 J まで、始めに当たるブロックへ撃つ', async () => {
    expect(await rig('gap-6', [1, 0, 0])).toContain('出すレーザー=10,000 J/t / 当たる所=(7, 0, 0) の mekanism:laser_amplifier が受け取る')
    expect(await rig('weak', [3, 0, 0])).toContain('受けるレーザー=4,000 J/t')
    expect(await rig('through-water', [3, 1, 1])).toContain('受けるレーザー=10,000 J/t')
    expect(await rig('dig-bedrock', [1, 0, 0])).toContain('minecraft:bedrock で止まる')
    expect(await at(line(), [1, 0, 0])).toContain('何にも当たらない')
    // 届くのは、設定の距離まで
    const near = { ...pack, config: async (p: string) => (p.endsWith('general.toml') ? '[general]\n\t[general.laser]\n\t\trange = 2\n' : null) }
    const far = await run(line().block([4, 0, 0], STONE), near)
    expect(far.issues.filter((i) => i.message.includes('壊します'))).toEqual([])
  })

  it('[MK-LASER] ブロックを壊すことを知らせる。電気がなければ知らせない', async () => {
    const r = await run(rigs.get('laser-dig-stone')!.build)
    expect(r.issues.map((i) => i.message).join()).toContain('(3, 0, 0) の minecraft:stone を壊します')
    expect(r.assumptions.map((a) => a.message).join()).toContain('形の欠けたブロック')
    expect((await run(rigs.get('laser-no-power')!.build)).issues.filter((i) => i.message.includes('壊します'))).toEqual([])
  })

  it('[MK-AMPLIFIER] たまる量・待つ tick・上限・赤石の設定で、撃つ量が決まる', async () => {
    const out = async (id: string): Promise<string> => (await rig(id, [3, 0, 1])).split(' / ')[1]!
    expect(await out('plain')).toBe('出すレーザー=10,000 J/t')
    expect(await out('tractor')).toBe('出すレーザー=10,000 J/t')
    expect(await out('limit')).toBe('出すレーザー=4,000 J/t')
    expect(await out('limit-delay')).toBe('出すレーザー=5 tick に 1 回、15,000 J')
    expect(await out('least')).toBe('出すレーザー=10 tick に 1 回、100,000 J')
    expect(await out('least-delay')).toBe('出すレーザー=12 tick に 1 回、120,000 J')
    expect(await out('control')).toBe('出すレーザー=0 J/t')
    expect(await rig('two', [3, 0, 1])).toContain('受けるレーザー=20,000 J/t')
  })

  it('光が回って自分に戻ると知らせる', async () => {
    const r = await run(line().device([2, 0, 0], 'laser_amplifier', { facing: 'east' }).device([3, 0, 0], 'laser_amplifier', { facing: 'west' }))
    expect(r.issues.filter((i) => i.message.includes('自分に戻って')).map((i) => i.pos)).toEqual([[2, 0, 0], [3, 0, 0]])
  })

  it('[MK-IGNITE] 核融合炉の点火に足りるか', async () => {
    const reactor = (set: Record<string, string>): MkBuild => {
      const b = new MkBuild().device([0, 2, 1], 'ultimate_energy_cube', { facing: 'east', energy: 256_000_000 }).device([1, 2, 1], 'laser', { facing: 'east' }).device([2, 2, 1], 'laser_amplifier', amplifier(set))
      return rounded(b, [3, 0, 0], BALL, 'fusion_reactor_frame', 'fusion_reactor_frame', { '2,4,2': 'fusion_reactor_controller', '2,2,0': 'fusion_reactor_port', '0,2,1': 'laser_focus_matrix' })
    }
    // 1 tick に 10,000 J では、150 万 K まで
    const weak = await run(reactor({ min: '0' }))
    expect(weak.issues.filter((i) => i.message.includes('点火'))).toMatchObject([{ pos: [3, 2, 1], message: expect.stringContaining('約 1,500,000 K まで') }])
    const enough = await run(reactor({ min: '1000000000' }))
    expect(enough.issues.filter((i) => i.message.includes('点火'))).toEqual([])
    expect(JSON.stringify(enough.probes)).toContain('核融合炉へ渡す')
  })
})
