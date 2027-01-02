import { describe, expect, it } from 'vitest'
import { MkBuild, NONE, PULL, type MkOptions } from '../../../tests/fixtures/mekanism/mkBuild'
import { chest, itemRandomRigs, itemRigs, itemSideRigs, tube } from '../../../tests/fixtures/mekanism/mkItemRigs'
import { TEST_BOOK, type MkRig } from '../../../tests/fixtures/mekanism/mkRigs'
import { nbt } from '../../domain/nbt'
import type { Vec3 } from '../../domain/vec3'
import type { RecipeBook } from '../../io/modpack/recipes'
import { AssumptionLog } from '../assumptionLog'
import { DEFAULT_HEIGHT, PLAINS, type GivenItems } from './mkDevices'
import { MK_ITEMS_PORT, mekanismPlugin, runMekanism } from './mkPlugin'
import { evaluateMk } from './mkPower'
import { loadMkValues } from './mkValues'

type Make = (b: MkBuild) => void
const build = (make: Make) => {
  const b = new MkBuild()
  make(b)
  return b
}
const pack = { hasNamespace: () => true, config: async () => null, recipeBook: async () => TEST_BOOK }
const values = await loadMkValues(pack)
const evaluateBuild = (b: MkBuild, book: RecipeBook | null = TEST_BOOK, given: ReadonlyMap<string, GivenItems> = new Map()) =>
  evaluateMk({ bp: b.fx.toBlueprint(), values, book, mode: 'saved', log: new AssumptionLog(), given, climate: PLAINS, height: DEFAULT_HEIGHT })
const evaluate = (make: Make, book: RecipeBook | null = TEST_BOOK) => evaluateBuild(build(make), book)
const rigs = new Map<string, MkRig>([...itemRigs(), ...itemSideRigs()].map((r) => [r.id, r]))
const flowsOf = (id: string) => evaluateBuild(rigs.get(id)!.build).items.flows
/** 試験台の物の行き先。近い順 */
const endsOf = (id: string): string[][] => flowsOf(id).flatMap((f) => f.items.map((i) => i.ends.map((e) => e.pos.join())))
const run = (make: Make, ports: readonly object[] = []) => runMekanism(build(make).fx.toBlueprint(), { pack, ports, mode: 'saved' } as never)

const ECHO = 'minecraft:echo_shard'
const STONE = 'minecraft:stone'
const M: Vec3 = [3, 3, 3]
/** チェストから管 1 本で、機械の西（初期の設定では材料の面）へ */
const into = (id: string, o: MkOptions, item: string): Make => (b) => chest(tube(b.device(M, id, { facing: 'south', ...o }), [2, 3, 3], 'ultimate', { west: PULL }), [1, 3, 3], { 0: [item, 2] })
const taken = (id: string, o: MkOptions, item: string, book: RecipeBook | null = TEST_BOOK): boolean => evaluate(into(id, o, item), book).items.flows[0]!.items[0]!.ends.length > 0

describe('物の輸送管', () => {
  it('[MK-ITEM-PULL] 11 tick に 1 回引き出す。最後に調べる面の物に行き先がないと、間隔が延びる', () => {
    expect(flowsOf('item-rate-basic')).toMatchObject([{ kind: 'pull', amount: 1, period: 11, items: [{ id: STONE, ends: [{ pos: [2, 1, 1], side: 'west', length: 1, ticks: 20 }] }] }])
    expect(flowsOf('item-speed-elite-6')).toMatchObject([{ amount: 32, items: [{ ends: [{ length: 6, ticks: 30 }] }] }])
    expect(flowsOf('item-backoff-last').map((f) => f.period)).toEqual([41, 41])
    expect(flowsOf('item-backoff-first').map((f) => f.period)).toEqual([11, 11])
  })

  it('[MK-ITEM-NET] つながない面・送る面・引き出す面', () => {
    for (const id of ['none', 'none-end', 'pull-end']) expect([id, endsOf(`item-${id}`)]).toEqual([id, [[]]])
    for (const id of ['plain', 'push-end', 'between', 'mixed']) expect([id, endsOf(`item-${id}`)[0]!.length]).toEqual([id, 1])
    for (const id of ['push-start', 'normal-start']) expect(flowsOf(`item-${id}`)).toEqual([])
    // 引き出したチェストのもう片方に戻る
    expect(endsOf('item-double')[0]).toEqual(['0,0,3'])
    expect(evaluateBuild(rigs.get('item-none')!.build).items.nets.map((n) => n.cells.length)).toEqual([2, 1])
  })

  it('[MK-ITEM-COLOR] 色の違う管は通れない。色なしの管は何色でも通す', () => {
    const open = Object.fromEntries(['same', 'other', 'plain', 'inside', 'split', 'first'].map((n) => [n, endsOf(`item-color-${n}`)[0]!.length]))
    expect(open).toEqual({ same: 1, other: 0, plain: 0, inside: 1, split: 0, first: 1 })
    expect(Object.fromEntries(['on', 'other', 'off', 'none'].map((n) => [n, endsOf(`item-strict-${n}`)[0]!.length]))).toEqual({ on: 1, other: 0, off: 1, none: 1 })
    // 受け取る色を書いていない生データ
    expect(taken('enrichment_chamber', { data: { componentEjector: nbt.compound({ strictInput: nbt.byte(1) }) } }, ECHO)).toBe(true)
  })

  it('[MK-ITEM-GATE] 信号で面を通す・通さない', () => {
    const open = [0, 1, 2].map((m) => [false, true].map((on) => endsOf(`item-gate-${m}-${on}`)[0]!.length))
    expect(open).toEqual([[1, 1], [0, 1], [1, 0]])
    expect(flowsOf('item-gate-start')).toEqual([])
  })

  it('[MK-ITEM-PATH] 重さの合計が小さい道の先へ行く。いっぱいなら次', () => {
    const first = (id: string): string | undefined => endsOf(`item-path-${id}`)[0]![0]
    expect([first('short'), first('fast'), first('slow'), first('elite'), first('elite-3'), first('restrictive')]).toEqual(['1,0,0', '1,0,6', '1,0,0', '1,0,5', '1,0,0', '1,0,8'])
    expect(endsOf('item-path-short')).toEqual([['1,0,0', '1,0,5']])
    for (const id of ['full', 'bin', 'bin-lock']) expect(endsOf(`item-path-${id}`)).toEqual([['1,0,5']])
    for (const id of ['part', 'bin-same', 'bin-lock-same', 'bin-empty']) expect(endsOf(`item-path-${id}`)[0]).toHaveLength(2)
    // 探す範囲は、始めの管から行き先までの距離の 2 倍（4 より小さければ 4）まで
    expect([3, 4, 5, 6].map((n) => endsOf(`item-path-detour-${n}`)[0]!.length)).toEqual([1, 1, 0, 0])
    // 近い道が範囲の外を通るときは、範囲の中の遠い道を使う
    const both = evaluate((b) => {
      chest(b, [0, 0, 0], { 0: [STONE, 3] })
      for (let x = 1; x <= 6; x++) for (const z of [0, 2]) tube(b, [x, 0, z], 'ultimate', x === 1 && z === 0 ? { west: PULL } : {})
      tube(b, [6, 0, 1], 'ultimate')
      tube(b, [1, 0, 1], 'restrictive')
      chest(b, [0, 0, 2])
    })
    expect(both.items.flows[0]!.items[0]!.ends).toMatchObject([{ length: 3, cost: 1001 }])
    // 同じ行き先に 2 つの道。近い方だけを数える
    const twice = evaluate((b) => chest(tube(tube(tube(chest(b, [0, 0, 0], { 0: [STONE, 3] }), [1, 0, 0], 'ultimate', { west: PULL }), [1, 0, 1], 'ultimate'), [2, 0, 1], 'ultimate'), [2, 0, 0]))
    expect(twice.items.flows[0]!.items[0]!.ends).toMatchObject([{ pos: [2, 0, 0], length: 1 }])
  })

  it('[MK-ITEM-SIDES] 機械の面と枠。もう入っている物と合わない物は入らない', () => {
    const side = (kind: string, id: string, name: string): boolean => (endsOf(`iside-${kind}-${id}-${name}`)[0] ?? []).length > 0
    expect(['front', 'left', 'right', 'back', 'top', 'bottom'].map((s) => side('in0', 'crusher', s))).toEqual([true, true, false, false, true, true])
    expect(['front', 'right', 'type4', 'type7'].map((s) => side('pull', 'crusher', s))).toEqual([false, true, true, true])
    expect(['front', 'right', 'type4', 'type7'].map((s) => side('eject', 'crusher', s))).toEqual([false, true, true, true])
    expect(side('in0', 'painting_machine', 'bottom')).toBe(false)
    expect([ECHO, STONE].map((i) => taken('enrichment_chamber', {}, i))).toEqual([true, false])
    // 栄養の値が分からない物は、入るとみなす
    expect(['minecraft:bread', 'minecraft:stone', 'farmersdelight:hamburger'].map((i) => taken('nutritional_liquifier', {}, i))).toEqual([true, false, true])
    expect([['coal', 1], ['echo_shard', 64], ['echo_shard', 5]].map(([id, n]) => taken('enrichment_chamber', { items: { 0: [`minecraft:${id}`, n as number] } }, ECHO))).toEqual([false, false, true])
    // 結合機は、もう片方の枠の物と合うものだけ
    const EXTRA = { config: { 6: { left: 9 } } }
    const [A, B] = [ECHO, 'minecraft:nether_star']
    expect([taken('combiner', { items: { 1: [B, 1] } }, A), taken('combiner', { items: { 1: ['minecraft:dirt', 1] } }, A)]).toEqual([true, false])
    expect([taken('combiner', EXTRA, B), taken('combiner', { ...EXTRA, items: { 0: [A, 1] } }, B), taken('combiner', { ...EXTRA, items: { 0: ['minecraft:dirt', 1] } }, B), taken('basic_combining_factory', EXTRA, B)]).toEqual([true, true, false, true])
    // 気体の入った機械は、その気体のレシピの材料だけ
    expect([taken('purification_chamber', { gas: ['mekanism:oxygen', 5] }, A), taken('purification_chamber', { gas: ['mekanism:hydrogen', 5] }, A)]).toEqual([true, false])
    const CONV = 'minecraft:dragon_breath'
    expect([taken('purification_chamber', EXTRA, CONV), taken('purification_chamber', { ...EXTRA, gas: ['mekanism:oxygen', 5] }, CONV), taken('purification_chamber', { ...EXTRA, gas: ['mekanism:hydrogen', 5] }, CONV), taken('crusher', EXTRA, CONV)]).toEqual([true, true, false, false])
    // レシピがなければ、何でも入るとみなす
    expect([taken('crusher', {}, STONE, null), taken('combiner', EXTRA, STONE, null)]).toEqual([true, true])
    // 気体と液体の機械
    expect([side('in0', 'chemical_oxidizer', 'front'), side('in0', 'chemical_oxidizer', 'right'), side('pull', 'chemical_crystallizer', 'right')]).toEqual([true, false, true])
    expect([CONV, STONE].map((i) => taken('chemical_dissolution_chamber', EXTRA, i))).toEqual([TEST_BOOK.recipes.some((r) => r.type === 'mekanism:dissolution'), false])
    // 読めない中身は、ないとみなす。向きの決まったかまどからは、引き出す物を計算しない
    const odd = evaluate((b) => {
      tube(b, [1, 0, 0], 'ultimate', { west: PULL, east: PULL, south: PULL, up: PULL })
      b.fx.place([0, 0, 0], 'minecraft:barrel', { facing: 'up', open: 'false' }, nbt.compound({ Items: nbt.list('compound', [nbt.compound({}), nbt.compound({ Slot: nbt.byte(1), id: nbt.string(STONE) }), nbt.compound({ Slot: nbt.byte(2) })]) }))
      b.fx.place([2, 0, 0], 'minecraft:furnace', { facing: 'north', lit: 'false' }, nbt.compound({}))
      b.device([1, 0, 1], 'personal_barrel', { items: { 3: [ECHO, 1], 5: [STONE, 1] } })
      b.fx.place([1, 1, 0], 'mekanism:basic_bin', { active: 'false', facing: 'north' }, nbt.compound({}))
    })
    expect(odd.items.flows.map((f) => f.items.map((i) => i.id))).toEqual([[STONE, ECHO]])
    // 生データのない管
    const raw = evaluate((b) => chest(b.block([0, 0, 0], 'mekanism:basic_logistical_transporter', { fluid_logged: 'empty' }), [1, 0, 0], { 0: [STONE, 1] }))
    expect(raw.items.nets).toHaveLength(1)
    // 生データのない機械と箱
    const bare = evaluate((b) => {
      chest(b, [0, 0, 0], { 0: [ECHO, 1] })
      tube(b, [1, 0, 0], 'ultimate', { west: PULL })
      b.block([1, 0, 1], 'mekanism:crusher', { active: 'false' }).block([2, 0, 0], 'mekanism:basic_bin', { active: 'true', facing: 'north' }).block([1, 1, 0], 'minecraft:chest')
    })
    expect(bare.items.flows[0]!.items[0]!.ends).toHaveLength(3)
  })

  it('[MK-ITEM-EJECT] 機械と箱が自分から出す。箱は 6 tick に 1 回', () => {
    expect(flowsOf('item-eject-chest-false')).toEqual([])
    expect(flowsOf('item-eject-chest-true')).toMatchObject([{ kind: 'eject', tube: null, amount: 64, period: 11, items: [{ id: 'minecraft:coal', ends: [{ length: 0 }] }] }])
    expect(endsOf('item-eject-tube-true')[0]).toHaveLength(1)
    expect([3, 5].map((c) => endsOf(`item-eject-color-${c}`)[0]!.length)).toEqual([1, 0])
    expect([1, 2, 3].map((t) => flowsOf(`item-eject-tube-side-${t}`).length)).toEqual([0, 2, 0])
    expect(endsOf('item-eject-machine')).toEqual([[]])
    expect(flowsOf('item-bin-chest-false')).toEqual([])
    expect(flowsOf('item-bin-chest-true')).toMatchObject([{ kind: 'eject', period: 6, items: [{ id: STONE, ends: [{ pos: [0, 0, 0] }] }] }])
    expect(endsOf('item-bin-tube-true')[0]).toHaveLength(1)
    // 色の違う管には出せない
    expect(evaluate((b) => tube(b.device([1, 0, 0], 'crusher', { items: { 1: [STONE, 1] }, pumps: { 6: true } }), [0, 0, 0], 'ultimate', {}, { color: 2 })).items.flows).toEqual([])
    expect(evaluate((b) => b.device([0, 1, 0], 'basic_bin', { items: { 0: [STONE, 1] }, props: { active: 'true' }, data: { activeState: nbt.byte(1) } })).items.flows).toEqual([])
  })

  it('[MK-ITEM-FEED] 届く物で機械が動くかを調べ、できた物の行き先もたどる。仮の物と、入っている物を先に使う', () => {
    const r = evaluateBuild(rigs.get('item-feed')!.build)
    expect(r.devices.find((d) => d.process)!.process!.found.jobs).toHaveLength(1)
    expect(r.items.flows.map((f) => f.items.map((i) => [i.id, i.ends.length]))).toEqual([[[ECHO, 1]], [['minecraft:coal', 1]]])
    const given = evaluateBuild(rigs.get('item-feed')!.build, TEST_BOOK, new Map([['2,1,1', { input: STONE }]]))
    expect(given.devices.find((d) => d.process)!.process!.found.problems).toEqual(['noRecipe'])
    // 2 つの枠に、別のチェストから
    const two = evaluate((b) => {
      into('combiner', {}, ECHO)(b)
      chest(tube(b, [3, 2, 3], 'ultimate', { down: PULL, west: NONE }), [3, 1, 3], { 0: ['minecraft:nether_star', 9], 1: ['minecraft:dirt', 1] })
    })
    expect(two.devices[0]!.process!.found.jobs).toHaveLength(1)
  })
})

describe('物の輸送管の画面', () => {
  const both: Make = (b) => {
    chest(b, [0, 0, 0], { 0: [STONE, 1], 1: [ECHO, 1] })
    tube(b, [1, 0, 0], 'basic', { west: PULL })
    tube(b, [1, 0, 1], 'basic')
    chest(b, [1, 0, 2])
    b.device([2, 0, 0], 'crusher', { facing: 'north', config: { 6: { left: 4, right: 1 } } })
  }

  it('行き先・速さ・網をまとめる', async () => {
    const r = await run(both)
    const text = JSON.stringify(r.probes!.find((p) => p.pos.join() === '1,0,0')!.values)
    expect(text).toContain('1.82 個/秒まで')
    expect(text).toContain('(2, 0, 0) 1 秒 → (1, 0, 2) 2 秒')
    expect(JSON.stringify(r.probes!.find((p) => p.pos.join() === '1,0,1')!.values)).toContain('なし')
    expect(r.summary.at(-1)).toMatchObject({ label: 'Mekanism の物の輸送管 1', value: { value: '物の入口 1 / 行き先 2' } })
    expect(r.assumptions.map((a) => a.message).join()).toContain('足りるだけ届く')
    expect(r.issues.map((i) => i.message).join()).not.toContain('受け取る')
    expect(mekanismPlugin().supports(build((b) => tube(b, [0, 0, 0], 'diversion')).fx.toBlueprint(), {} as never)).toBe(true)
  })

  it('行き先のない物と、計算しない入れ物を知らせる', async () => {
    const four: Make = (b) => tube(chest(b, [0, 0, 0], Object.fromEntries(['stone', 'dirt', 'sand', 'clay'].map((n, i) => [i, [`minecraft:${n}`, 1] as const]))), [1, 0, 0], 'basic', { west: PULL })
    const r = await run(four)
    expect(r.issues[0]).toMatchObject({ pos: [1, 0, 0], severity: 'warning' })
    expect(r.issues[0]!.message).toMatch(/など 4 種類/)
    expect(JSON.stringify(r.probes)).toContain('"なし"')
    const beside = await run((b) => b.device([1, 0, 0], 'crusher', { items: { 1: [STONE, 1] }, pumps: { 6: true } }).device([0, 0, 0], 'crusher'))
    expect(beside.issues.map((i) => i.message).join()).toContain(`隣の入れ物が ${STONE} を受け取らない`)
    expect(JSON.stringify(beside.probes)).toContain('自分から出す速さ')
    const furnace = await run((b) => { four(b); b.fx.place([2, 0, 0], 'minecraft:furnace', { facing: 'north', lit: 'false' }, nbt.compound({})) })
    expect(furnace.assumptions).toContainEqual({ pos: [2, 0, 0], message: 'この入れ物が受け取る物は、計算していない。何でも受け取るとみなした' })
    // 隣へ直接出す先が、ほかの Mod の入れ物
    const other = await run((b) => { b.device([1, 1, 0], 'basic_bin', { items: { 0: [STONE, 1] }, data: { activeState: nbt.byte(1) } }); b.fx.place([1, 0, 0], 'othermod:box', {}, nbt.compound({})) })
    expect(other.assumptions.map((a) => a.pos)).toContainEqual([1, 0, 0])
    expect(JSON.stringify(other.probes!.find((p) => p.pos.join() === '1,1,0'))).toContain('213.33 個/秒まで')
  })

  it('空のクリエイティブの箱に入った物は消える', async () => {
    const r = await run((b) => tube(chest(b, [0, 0, 0], { 0: [STONE, 1] }), [1, 0, 0], 'basic', { west: PULL }).device([2, 0, 0], 'creative_bin'))
    expect(r.issues.map((i) => [i.pos.join(), i.message])).toEqual([['2,0,0', expect.stringContaining('消えます')]])
  })

  it('仮の物がある機械では、仮の物で計算する', async () => {
    const r = await run(both, [{ kind: MK_ITEMS_PORT, pos: [2, 0, 0], items: { input: ECHO } }])
    expect(JSON.stringify(r.probes)).toContain('できる物')
  })

  it('でたらめの試験台を、条件に合うものだけ作る', () => {
    expect(itemRandomRigs(3, () => true)).toHaveLength(3)
    expect(itemRandomRigs(3, () => false)).toHaveLength(0)
  })
})
