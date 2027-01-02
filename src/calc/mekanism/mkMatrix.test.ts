import { describe, expect, it } from 'vitest'
import { MkBuild } from '../../../tests/fixtures/mekanism/mkBuild'
import { TEST_BOOK } from '../../../tests/fixtures/mekanism/mkRigs'
import { box, shapeRigs } from '../../../tests/fixtures/mekanism/mkShapeRigs'
import { AssumptionLog } from '../assumptionLog'
import { DEFAULT_HEIGHT, PLAINS } from './mkDevices'
import { mekanismPlugin, runMekanism } from './mkPlugin'
import { evaluateMk } from './mkPower'
import { loadMkValues } from './mkValues'

const values = await loadMkValues(null)
const build = (make: (b: MkBuild) => void): MkBuild => {
  const b = new MkBuild()
  make(b)
  return b
}
const evaluateBuild = (b: MkBuild) => evaluateMk({ bp: b.fx.toBlueprint(), values, book: TEST_BOOK, mode: 'saved', log: new AssumptionLog(), given: new Map(), climate: PLAINS, height: DEFAULT_HEIGHT })
const rigs = new Map(shapeRigs().map((r) => [r.id, r]))
const shapes = (id: string) => evaluateBuild(rigs.get(`shape-${id}`)!.build).shapes
const run = (b: MkBuild) => runMekanism(b.fx.toBlueprint(), { pack: { hasNamespace: () => true, config: async () => null, recipeBook: async () => TEST_BOOK }, ports: [], mode: 'saved' } as never)
const messages = async (b: MkBuild) => (await run(b)).issues.map((i) => i.message)

describe('組み立てる形', () => {
  it.each(['glass', 'long-18', 'tall', 'out-glass', 'out-stone', 'out-tank', 'apart', 'beside-tank'])('[MK-SHAPE] %s は組み上がる', (id) => {
    expect(shapes(id).matrices.length).toBeGreaterThan(0)
  })

  it.each([
    ['long-19', 'size'],
    ['hole-face', 'hole'],
    ['hole-corner', 'hole'],
    ['out-casing', 'hole'],
    ['bridge', 'hole'],
    ['edge-glass', 'edge'],
    ['edge-port', 'edge'],
    ['inner-stone', 'inner'],
    ['inner-casing', 'inner'],
    ['tank-inner', 'inner'],
  ])('%s は組み上がらない（%s）', (id, problem) => {
    const s = shapes(id)
    expect([s.matrices.length, s.tanks.length, s.broken.map((b) => b.problem)]).toEqual([0, 0, [problem]])
  })

  it('空気のブロックは、中にあってもよい', () => {
    const b = build((x) => box(x, [0, 0, 0], 'dynamic_tank', { size: [3, 3, 3], with: { '1,1,1': 'minecraft:air' } }))
    expect(evaluateBuild(b).shapes.tanks).toHaveLength(1)
  })
})

describe('誘導マトリクス', () => {
  it('[MK-MATRIX] ためる量はセルの合計、出し入れの上限はプロバイダーの合計', () => {
    const [m] = shapes('providers-two').matrices
    expect([m!.cells, m!.providers, m!.device.capacity, m!.device.ejectRate]).toEqual([1, 2, 8e9, 512_000])
  })

  it('引き出すケーブルも、プロバイダーの上限を受ける', () => {
    const { graph, devices } = evaluateBuild(rigs.get('shape-give-pull')!.build)
    const matrix = devices.findIndex((d) => d.id === 'induction_matrix')
    expect(graph.edges.filter((e) => e.from === matrix).map((e) => e.cap)).toEqual([256_000])
  })

  it('ためた電気で機械が動く。出す設定の口だけが出す', async () => {
    const text = async (id: string) => (await messages(rigs.get(id)!.build)).join()
    expect(await text('shape-machine-true')).toContain('秒で足りなくなります')
    expect(await text('shape-machine-false')).toContain('誘導マトリクスの口の設定')
  })

  it('生データがない口は、ブロック状態の active で決まる', () => {
    const b = build((x) => {
      box(x, [0, 0, 0], 'induction_casing', { with: { '1,1,1': 'basic_induction_cell', '2,1,1': 'basic_induction_provider' } })
      x.block([3, 1, 1], 'mekanism:induction_port', { active: 'true' }).block([0, 1, 1], 'mekanism:induction_port', { active: 'false' })
    })
    const doors = evaluateBuild(b).shapes.matrices[0]!.device.doors!
    expect(doors.map((d) => [d.pos[0], d.input, d.eject])).toEqual([[0, ['west'], []], [3, [], ['east']]])
  })

  it('満ちていないマトリクスが機械と電気を分け合うと、足りなくなることを知らせる', async () => {
    const b = build((x) => {
      box(x, [3, 0, 0], 'induction_casing', { with: { '1,1,1': 'basic_induction_cell', '2,1,1': 'basic_induction_provider', '0,1,1': 'induction_port' } })
      x.device([0, 1, 1], 'bio_generator', { facing: 'east', fluid: ['mekanismgenerators:bioethanol', 1000] }).cable([1, 1, 1]).cable([2, 1, 1]).device([1, 1, 2], 'crusher', { items: { 0: ['minecraft:echo_shard'] }, upgrades: { speed: 3 } })
    })
    expect([...evaluateBuild(b).supply.values()]).toEqual(['filling'])
    expect((await run(b)).probes!.find((p) => p.pos.join() === '3,0,0')!.values.map((v) => v.label)).toEqual(expect.arrayContaining(['大きさ', 'セルとプロバイダー', 'ためた電気']))
  })

  it('足りないものと、組み上がらない理由を知らせる', async () => {
    const empty = build((x) => box(x, [0, 0, 0], 'induction_casing', { size: [3, 3, 3] }))
    expect(await messages(empty)).toEqual([expect.stringContaining('セルがない'), expect.stringContaining('プロバイダーがない'), expect.stringContaining('口がない')])
    expect(await messages(rigs.get('shape-tank-hole')!.build)).toEqual([expect.stringContaining('ダイナミックタンクが組み上がりません')])
  })
})

describe('ダイナミックタンク', () => {
  it('[MK-DYNAMIC] 入る量は、壁も入れた大きさで決まる', async () => {
    const b = rigs.get('shape-tank-big')!.build
    const [t] = evaluateBuild(b).shapes.tanks
    expect([t!.fluid, t!.chemical]).toEqual([36 * 350_000, 36 * 16_000_000])
    expect((await run(b)).probes!.find((p) => p.pos.join() === '0,0,0')!.values.map((v) => v.label)).toContain('液体の入る量')
    expect(mekanismPlugin().supports(b.fx.toBlueprint(), null)).toBe(true)
  })
})

