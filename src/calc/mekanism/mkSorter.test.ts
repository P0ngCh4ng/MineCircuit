import { describe, expect, it } from 'vitest'
import { MkBuild } from '../../../tests/fixtures/mekanism/mkBuild'
import { chest, filter, sorter, sorterRigs, tube, type SorterOptions } from '../../../tests/fixtures/mekanism/mkItemRigs'
import { TEST_BOOK } from '../../../tests/fixtures/mekanism/mkRigs'
import { nbt } from '../../domain/nbt'
import type { RecipeBook } from '../../io/modpack/recipes'
import { AssumptionLog } from '../assumptionLog'
import { DEFAULT_HEIGHT, PLAINS } from './mkDevices'
import { runMekanism } from './mkPlugin'
import { evaluateMk } from './mkPower'
import { matchesWild } from './mkSorter'
import { loadMkValues } from './mkValues'

const pack = { hasNamespace: () => true, config: async () => null, recipeBook: async () => TEST_BOOK }
const values = await loadMkValues(pack)
const evaluateBuild = (b: MkBuild, book: RecipeBook | null = TEST_BOOK) => {
  const log = new AssumptionLog()
  return { log, items: evaluateMk({ bp: b.fx.toBlueprint(), values, book, mode: 'saved', log, given: new Map(), climate: PLAINS, height: DEFAULT_HEIGHT }).items }
}
const rigs = new Map(sorterRigs().map((r) => [r.id, r.build]))
/** 石炭・石・オスミウムの塊の、始めの行き先の z */
const ends = (id: string): Record<string, string[]> =>
  Object.fromEntries(evaluateBuild(rigs.get(`sorter-${id}`)!).items.flows.filter((f) => f.kind === 'sort').flatMap((f) => f.items.map((i) => [i.id.split(':')[1]!, i.ends.map((e) => e.pos.join())])))
const [RED, BLUE, PLAIN] = ['2,1,0', '2,1,4', '5,1,2']
const run = (b: MkBuild) => runMekanism(b.fx.toBlueprint(), { pack, ports: [], mode: 'saved' } as never)
const STONE = 'minecraft:stone'
const line = (o: SorterOptions): MkBuild => chest(sorter(chest(new MkBuild(), [0, 0, 0], { 0: [STONE, 9], 1: ['minecraft:coal', 9] }), [1, 0, 0], o), [2, 0, 0])

describe('仕分け機', () => {
  it('[MK-SORTER] 決まりに合う物を、決めた色で送る', () => {
    expect(ends('nothing')).toEqual({})
    expect(ends('item')).toEqual({ coal: [RED, PLAIN] })
    expect(ends('tag-wild')).toEqual({ coal: [BLUE, PLAIN] })
    expect(ends('tag-none')).toEqual({})
    expect(ends('mod-same')).toEqual({ ingot_osmium: [RED, PLAIN] })
    expect(Object.values(ends('rest')).every((e) => e.includes(PLAIN))).toBe(true)
    expect(ends('item-rest')).toMatchObject({ coal: [RED, PLAIN], ingot_osmium: [BLUE, PLAIN] })
    expect(ends('off-only')).toEqual({})
  })

  it('[MK-SORTER] 先の決まりの行き先がなければ、次の決まりへ。止まる設定と、管の色とつなぎ方', () => {
    expect(ends('order').coal).toEqual([RED, PLAIN, BLUE])
    expect(ends('next').coal).toEqual([BLUE])
    expect(ends('blocked-false').coal).toEqual([])
    expect(ends('blocked-true').coal).toEqual([RED])
    expect(ends('control-1')).toEqual({})
    expect(Object.keys(ends('powered'))).toHaveLength(3)
    expect(Object.values(ends('start-3')).flat()).toEqual([])
    expect(Object.values(ends('start-color-5')).flat()).toEqual([])
    expect(ends('beside-air')).toEqual({})
  })

  it('[MK-SORTER] 10 tick に 1 回、64 個か、決めた数まで送る', () => {
    const flow = (o: SorterOptions) => evaluateBuild(line(o)).items.flows[0]!
    expect(flow({ eject: true })).toMatchObject({ kind: 'sort', period: 10, items: [{ amount: 64, least: 1 }, { amount: 64 }] })
    expect(flow({ eject: true, single: true }).items[0]).toMatchObject({ amount: 1 })
    expect(flow({ filters: [filter({ id: STONE }, { size: [3, 7] })] }).items).toMatchObject([{ amount: 7, least: 3 }])
    expect(flow({ single: true, filters: [filter({ id: STONE }, { size: [3, 7] })] }).items).toMatchObject([{ amount: 1, least: 1 }])
    // 送る数が 0 の決まりは使わない
    expect(flow({ filters: [filter({ id: STONE }, { size: [0, 0] })] }).items).toEqual([])
  })

  it('[MK-SORTER] 「*」「?」「#」で名前に合わせる', () => {
    for (const [pattern, text, ok] of [['*', '', true], ['a*c', 'abbc', true], ['a*b', 'abcb', false], ['?b', 'ab', true], ['#', '7', true], ['#', 'x', false], ['AB', 'ab', true], ['a', 'ab', false], ['*z', 'ab', false]] as const) expect([pattern, text, matchesWild(pattern, text)]).toEqual([pattern, text, ok])
  })

  it('欠けた生データと、データの付いた物、Modpack のないときの仮定', () => {
    const bare = (...filters: Record<string, number | string>[]) => filters.map((f) => nbt.compound(Object.fromEntries(Object.entries(f).map(([k, v]) => [k, typeof v === 'string' ? nbt.string(v) : nbt.int(v)]))))
    const noted = nbt.compound({ type: nbt.int(3), id: nbt.string(STONE), tag: nbt.compound({}) })
    const b = (list: SorterOptions['filters']) => line({ filters: list })
    expect(evaluateBuild(b(bare({ type: 4 }, { type: 5 }, { type: 9 }, {}))).items.flows[0]!.items).toEqual([])
    expect(evaluateBuild(b(bare({ type: 3, id: STONE, sizeMode: 1 }))).items.flows[0]!.items).toEqual([])
    expect(evaluateBuild(b(bare({ type: 3, id: STONE, sizeMode: 1, max: 5 }))).items.flows[0]!.items).toMatchObject([{ amount: 5, least: 1 }])
    expect(evaluateBuild(b([noted])).log.list().map((a) => a.message).join()).toContain('ID だけで比べた')
    const { items, log } = evaluateBuild(b([filter({ tagName: '*' })]), null)
    expect(items.flows[0]!.items).toEqual([])
    expect(log.list().map((a) => a.message).join()).toContain('タグがない')
    const raw = chest(chest(new MkBuild(), [0, 0, 1], { 0: [STONE, 1] }).block([0, 0, 0], 'minecraft:stone'), [0, 0, 2])
    raw.block([0, 0, 1], 'mekanism:logistical_sorter')
    // 色の書かれていない生データ
    raw.fx.place([5, 0, 0], 'mekanism:logistical_sorter', { facing: 'east' }, nbt.compound({ eject: nbt.byte(1) }))
    chest(chest(raw, [4, 0, 0], { 0: [STONE, 1] }), [6, 0, 0])
    expect(evaluateBuild(raw).items.flows).toMatchObject([{ kind: 'sort', items: [{ amount: 64 }] }])
    expect(evaluateBuild(raw).items.sorters).toContainEqual(expect.objectContaining({ facing: 'north', filters: 0, rest: false }))
  })

  it('画面に、決まり・速さ・行き先を出す。何も送らない仕分け機を知らせる', async () => {
    const r = await run(line({ filters: [filter({ id: STONE }, { size: [3, 7] })] }))
    const text = JSON.stringify(r.probes!.find((p) => p.pos.join() === '1,0,0'))
    for (const s of ['1 個', '14 個/秒まで', '(2, 0, 0)', '3 個そろうまで送らない']) expect(text).toContain(s)
    const pair = line({ eject: true })
    chest(sorter(chest(pair, [0, 0, 2], { 0: [STONE, 9] }), [1, 0, 2], { eject: true }), [2, 0, 2])
    expect((await run(pair)).probes!.filter((p) => p.values.some((v) => v.label === '仕分けの決まり')).map((p) => p.values.filter((v) => v.label === '送る速さ').length)).toEqual([1, 1])
    const idle = await run(line({}))
    expect(idle.issues).toMatchObject([{ pos: [1, 0, 0], message: expect.stringContaining('何も送りません') }])
    const turns = new MkBuild()
    chest(chest(tube(sorter(chest(turns, [0, 0, 1], { 0: [STONE, 9] }), [1, 0, 1], { eject: true, turns: true }), [2, 0, 1], 'ultimate'), [2, 0, 0]), [3, 0, 1])
    const both = JSON.stringify((await run(turns)).probes!.find((p) => p.pos.join() === '1,0,1'))
    for (const s of ['ほかの物も送る', '順番に 1 回ずつ送る']) expect(both).toContain(s)
    const lost = await run(sorter(chest(new MkBuild(), [0, 0, 0], { 0: [STONE, 9] }), [1, 0, 0], { eject: true }).device([2, 0, 0], 'enrichment_chamber', { facing: 'south' }))
    expect(lost.issues.some((i) => i.pos?.join() === '1,0,0' && i.message.includes('受け取らない'))).toBe(true)
  })
})
