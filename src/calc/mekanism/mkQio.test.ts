import { describe, expect, it } from 'vitest'
import { MkBuild } from '../../../tests/fixtures/mekanism/mkBuild'
import { chest } from '../../../tests/fixtures/mekanism/mkItemRigs'
import { qio, qioFilter, qioRigs, type QioOptions } from '../../../tests/fixtures/mekanism/mkQioRigs'
import { TEST_BOOK } from '../../../tests/fixtures/mekanism/mkRigs'
import { nbt } from '../../domain/nbt'
import type { Vec3 } from '../../domain/vec3'
import { runMekanism } from './mkPlugin'

const pack = { hasNamespace: () => true, config: async () => null, recipeBook: async () => TEST_BOOK }
const run = (b: MkBuild) => runMekanism(b.fx.toBlueprint(), { pack, ports: [], mode: 'saved' } as never)
const rigs = new Map(qioRigs().map((r) => [r.id, r.build]))
const text = (r: Awaited<ReturnType<typeof run>>, pos: Vec3): string[] => r.probes!.filter((p) => p.pos.join() === pos.join()).flatMap((p) => p.values.map((v) => `${v.label}=${v.value.value}`))
const IN: Vec3 = [1, 0, 0]
/** 搬入機の画面の、物の行き先 */
const sent = async (id: string): Promise<string[]> => text(await run(rigs.get(`qio-${id}`)!), IN).filter((t) => t.includes('の行き先'))
const STONE = 'minecraft:stone'
const line = (o: QioOptions, out: QioOptions = { auto: true }): MkBuild =>
  qio(chest(qio(chest(new MkBuild(), [0, 0, 0], { 0: [STONE, 9] }), IN, 'importer', { facing: 'east', ...o }), [4, 0, 0]), [3, 0, 0], 'exporter', { facing: 'west', ...out })

describe('QIO', () => {
  it('[MK-QIO] 同じ周波数の搬出機から、決まりに合う物が出る', async () => {
    expect(await sent('plain')).toEqual(['mekanism:ingot_osmium の行き先=(4, 0, 0)', 'minecraft:coal の行き先=(4, 0, 0)', 'minecraft:stone の行き先=(4, 0, 0)'])
    expect(await sent('import-filter')).toEqual(['minecraft:coal の行き先=(4, 0, 0)'])
    expect(await sent('mod')).toEqual(['mekanism:ingot_osmium の行き先=(4, 0, 0)'])
    expect((await sent('tag')).filter((t) => t.includes('(4, 0, 0)'))).toEqual(['minecraft:coal の行き先=(4, 0, 0)'])
    for (const id of ['export-off', 'out-control', 'other', 'owners']) expect([id, (await sent(id)).every((t) => t.endsWith('QIO の中に残る'))]).toEqual([id, true])
    for (const id of ['import-off', 'import-filter-off', 'control-1', 'none', 'turned']) expect([id, await sent(id)]).toEqual([id, []])
    for (const id of ['powered', 'control-2', 'secret', 'public-owners']) expect([id, (await sent(id)).length]).toEqual([id, 3])
    expect(text(await run(rigs.get('qio-machine')!), IN)).toContain('minecraft:echo_shard の行き先=(4, 0, 0)')
  })

  it('[MK-QIO] 速さの強化で、数と種類が増える', async () => {
    expect(text(await run(rigs.get('qio-rate-0')!), IN)).toEqual(expect.arrayContaining(['吸い込む速さ=116.36 個/秒まで', '1 回に動かす種類=1 種類まで']))
    expect(text(await run(rigs.get('qio-rate-8')!), IN)).toEqual(expect.arrayContaining(['吸い込む速さ=581.82 個/秒まで', '1 回に動かす種類=5 種類まで']))
    expect(text(await run(line({})), [3, 0, 0])).toContain('出す速さ=116.36 個/秒まで')
  })

  it('[MK-QIO-DRIVE] 入る数と種類は、記憶装置の合計', async () => {
    expect(text(await run(rigs.get('qio-count-two')!), [2, 0, 0])).toContain('QIO に入る数=32,000 個、256 種類')
    const full = (count: number) => {
      const item = nbt.compound({ id: nbt.string('mekanism:qio_drive_base'), Count: nbt.byte(1), tag: nbt.compound({ mekData: nbt.compound({ qioMetaCount: nbt.long(BigInt(count)), qioMetaTypes: nbt.int(3) }) }) })
      const other = nbt.compound({ Slot: nbt.byte(1) })
      return qio(line({}), [2, 0, 0], 'drive_array', { data: { Items: nbt.list('compound', [nbt.compound({ Slot: nbt.byte(0), Item: item }), other]) } })
    }
    const r = await run(full(16_000))
    expect(text(r, [2, 0, 0])).toContain('QIO に入っている数=16,000 個、3 種類')
    expect(r.issues).toMatchObject([{ pos: IN, message: expect.stringContaining('いっぱい') }])
    expect((await run(full(15_999))).issues).toEqual([])
  })

  it('[MK-QIO-SIGNAL] 信号を出す条件', async () => {
    expect(text(await run(rigs.get('qio-signal-20')!), [3, 0, 0])).toContain('信号を出す条件=minecraft:stone が 20 個以上')
    expect(text(await run(qio(new MkBuild(), IN, 'redstone_adapter')), IN)).toContain('信号を出す条件=なし')
    expect(text(await run(qio(new MkBuild(), IN, 'redstone_adapter', { data: { singleItem: nbt.compound({ id: nbt.string(STONE) }) } })), IN)).toContain('信号を出す条件=minecraft:stone が 1 個以上')
  })

  it('選んでいない周波数と、何も動かさない設定を知らせる。分からない物は仮定に載せる', async () => {
    expect((await run(line({ name: null }))).issues).toMatchObject([{ pos: IN, message: expect.stringContaining('周波数が選ばれていない') }])
    expect((await run(line({ auto: false }, {}))).issues.map((i) => i.message)).toEqual([expect.stringContaining('搬入機に決まりがなく'), expect.stringContaining('搬出機に決まりがなく')])
    const notes = (await run(line({}))).assumptions.map((a) => a.message).join()
    for (const s of ['始めから入っている物', '記憶装置が設計図にない']) expect(notes).toContain(s)
    const two = qio(chest(line({}), [4, 0, 2]), [3, 0, 2], 'exporter', { facing: 'west', auto: true })
    expect(JSON.stringify((await run(two)).probes)).toContain('どの搬出機から出るかは決まっていない')
    const filtered = await run(line({ filters: [qioFilter({ id: STONE })] }))
    expect(text(filtered, IN)).toContain('決まり=1 個')
    expect(filtered.issues).toEqual([])
    // 生データの欠けたブロック。持ち主のない周波数
    const bare = new MkBuild().block([0, 0, 0], 'mekanism:qio_dashboard')
    bare.fx.place([1, 0, 0], 'mekanism:qio_dashboard', {}, nbt.compound({ componentFrequency: nbt.compound({ QIO: nbt.compound({ name: nbt.string('a') }) }) }))
    expect(text(await run(bare), [0, 0, 0])).toEqual(['QIO の周波数=なし'])
    expect(text(await run(bare), [1, 0, 0])).toEqual(['QIO の周波数=a'])
  })
})
