import { describe, expect, it } from 'vitest'
import { blueprintFixture, state } from '../../../tests/fixtures/blueprintFixture'
import type { Blueprint } from '../../domain/blueprint'
import { nbt, type RawNbt } from '../../domain/nbt'
import type { Vec3 } from '../../domain/vec3'
import type { ProcessingRecipe, RecipeBook } from '../../io/modpack/recipes'
import { createBuiltinRegistry } from '../builtinPlugins'
import type { CalcMode, CalcModpack, CalcResult } from '../calcPlugin'
import { runPlugins } from '../pluginRegistry'
import { runCustomMachinery } from './customMachineryPlugin'
import { readMachineRecipe } from './machineRecipe'
import { matchesIngredient, nbtIncludes, parseIngredient, turnOffset } from './machineStructure'
import { MACHINE_BLOCK, readMachineDefinition, relativeSide, shaftFaces, speedKept, speedReached } from './machines'

type Req = Record<string, unknown>
const item = (id: string, over: Req = {}): Req => ({ type: 'custommachinery:item', mode: 'input', item: id, ...over })
const makes = (id: string, over: Req = {}): Req => item(id, { mode: 'output', ...over })
const structure = (pattern: string[][], keys: Record<string, unknown>): Req => ({ type: 'custommachinery:structure', pattern, keys })
const stress = (mode: string, speed: number, su: number): Req => ({ type: 'custommachinery:contraption', mode, speed, stress: su })

function recipe(id: string, requirements: Req[], over: { time?: number; priority?: number; machine?: string } = {}): ProcessingRecipe {
  return {
    id,
    type: 'custommachinery:custom_machine',
    items: [],
    tags: [],
    duration: over.time ?? 20,
    results: [],
    machine: { id: over.machine ?? 'x:still', priority: over.priority ?? 0, requirements },
  }
}

interface PackOptions {
  files?: Record<string, string>
  dirs?: Record<string, string[]>
  blockTags?: Record<string, string[]>
  minecraft?: string
  mods?: string[]
  vertical?: string[]
}

function pack(recipes: ProcessingRecipe[], { files = {}, dirs = {}, blockTags, minecraft, mods = ['custommachinerycreate'], vertical = [] }: PackOptions = {}): CalcModpack {
  const all: Record<string, string> = { 'kubejs/data/x/machines/still.json': '{}', ...files }
  const book: RecipeBook = { recipes, scriptsChangeRecipes: false, itemTags: {}, ...(blockTags ? { blockTags } : {}), ...(minecraft ? { order: { minecraft, kubejs: false, files: null } } : {}) }
  return {
    hasNamespace: () => true,
    config: async (p) => all[p] ?? null,
    list: async (d) => dirs[d] ?? [],
    recipeBook: async () => book,
    modIds: () => mods,
    facesVertically: (id) => vertical.includes(id),
  }
}

const machineNbt = (id = 'x:still', more: Record<string, ReturnType<typeof nbt.string>> = {}) => nbt.compound({ machineID: nbt.string(id), ...more })

/** 機械を [2, 2, 2] に置いた設計図 */
function around(blocks: [Vec3, string, RawNbt?][] = [], facing = 'south', be: RawNbt | undefined = machineNbt()): Blueprint {
  const fx = blueprintFixture({ size: [5, 5, 5] }).place([2, 2, 2], MACHINE_BLOCK, { facing }, be)
  for (const [pos, s, n] of blocks) fx.place(pos, s, {}, n)
  return fx.toBlueprint()
}

const run = (bp: Blueprint, p: CalcModpack | null): Promise<CalcResult> => runCustomMachinery(bp, { pack: p, ports: [] })
const values = (r: CalcResult) => Object.fromEntries((r.probes ?? []).flatMap((p) => p.values.map((v) => [v.label, v.value.value])))
const messages = (r: CalcResult) => r.issues.map((i) => i.message)
const notes = (r: CalcResult) => r.assumptions.map((a) => a.message)

describe('機械の結果（#363）', () => {
  it('[CM-TIME] 1回の時間と、確率を掛けた毎秒の量を出す。毎 tick のものは時間を掛ける', async () => {
    const r = await run(
      around(),
      pack([
        recipe('x:a', [
          item('x:in', { amount: 2 }),
          { type: 'custommachinery:fluid', mode: 'input', fluid: 'x:oil', amount: 100 },
          { type: 'custommachinery:fluid_per_tick', mode: 'output', fluid: 'x:gas', amount: 2 },
          { type: 'custommachinery:energy_per_tick', mode: 'input', amount: 5 },
          { type: 'custommachinery:energy', mode: 'output', amount: 1000 },
          makes('x:out', { chance: 0.5 }),
        ], { time: 40 }),
      ]),
    )
    expect(values(r)).toEqual({
      機械: 'x:still',
      状態: '材料があれば動く',
      レシピ:
        'x:in 2 個・x:oil 100 mB・電気 200 E → x:gas 80 mB・電気 1,000 E・x:out 1 個（50%）。1 回 2 秒' +
        '（毎秒：使う量 x:in 1 個・x:oil 50 mB・電気 100 E、できる量 x:gas 40 mB・電気 500 E・x:out 0.25 個）',
    })
    expect(r.summary.map((s) => s.label)).toEqual(['機械', 'x:still'])
    expect(r.summary[0]!.value.value).toBe('1 台（周りの条件が合うもの 1）')
    expect(r.issues).toEqual([])
  })

  it('[CM-FLUID-UNIT] Fabric の Modpack では、81 を 1 mB とする', async () => {
    const oil = recipe('x:a', [{ type: 'custommachinery:fluid', mode: 'input', fluid: 'x:oil', amount: 81000 }])
    expect(values(await run(around(), pack([oil], { dirs: { 'config/': ['fabric/'] } })))['レシピ']).toContain('x:oil 1,000 mB → なし')
    const broken: CalcModpack = { ...pack([oil]), list: async () => Promise.reject(new Error('ない')) }
    expect(values(await run(around(), broken))['レシピ']).toContain('x:oil 81,000 mB')
    const { list: _list, ...noList } = pack([oil])
    expect(values(await run(around(), noList))['レシピ']).toContain('x:oil 81,000 mB')
  })

  it('Mod の一覧とブロックの向きを教えない Modpack でも動く。上下に向くブロックはないものとする', async () => {
    const { modIds: _m, facesVertically: _f, ...rest } = pack([recipe('x:a', [structure([['m'], ['a']], { a: 'x:pipe[facing=north]' })])])
    expect(values(await run(around(), rest))['状態']).toBeDefined()
  })

  it('[CM-STRESS-IN] 回転数が分からなければ 0 とみなす。続けるときは要る回転数を切り捨てない', () => {
    const need = { speed: 16.5, stress: 1 }
    expect([speedReached(need, null), speedKept(need, null), speedReached(need, -16), speedKept(need, -16), speedKept(need, 17), speedKept(null, null)]).toEqual([false, false, true, false, true, true])
  })

  it('[CM-RECIPE-ORDER] 優先度の大きい順に並べる。材料とできる物が同じものは1つにし、多ければ件数だけを出す', async () => {
    const many = Array.from({ length: 7 }, (_, i) => recipe(`x:${i}`, [makes(`x:p${i}`)], { priority: i }))
    const r = await run(around(), pack([...many, recipe('x:same', [makes('x:p6')], { priority: -1 })]))
    const v = values(r)
    expect(v['レシピ 1']).toContain('なし → x:p6 1 個')
    expect(v['レシピ 6']).toContain('x:p1')
    expect(v['ほかのレシピ']).toBe('1 件')
    expect(r.summary[1]!.value.value).toBe('材料があれば動く')
  })

  it('[CM-OTHER] 確かめない条件は、満たしているとみなして仮定に載せる', async () => {
    const r = await run(
      around(),
      pack([
        recipe('x:a', [
          { type: 'custommachinery:sky' },
          { type: 'custommachinery:sky' },
          { type: 'other:thing' },
          { type: 'custommachinery:block', action: 'break' },
          { type: 'custommachinery:block', action: 'check', pos: [1, 2] },
          { type: 'custommachinery:block', action: 'check', pos: [0, 0, 'x'] },
          { type: 'custommachinery:block', action: 'check' },
          { type: 'custommachinery:structure', pattern: 'm', keys: {} },
          { type: 'custommachinery:structure', pattern: [['m']] },
          { type: 'custommachinery:structure', pattern: ['m'], keys: {} },
          { type: 'custommachinery:item', mode: 'input' },
          { type: 'custommachinery:fluid', mode: 'input' },
        ]),
      ]),
    )
    expect(notes(r)).toEqual([
      'x:still のレシピの条件のうち、確かめないものは満たしているとみなした：空が見えること、other:thing、周りのブロックを置く・壊す、custommachinery:structure、custommachinery:item、custommachinery:fluid',
    ])
  })

  it('[CM-DEFINITION] 定義は kubejs/data/ と datapacks/ から読む。どちらにもなければ問題に載せる', async () => {
    const a = recipe('x:a', [], { machine: 'x:other' })
    const bp = around([], 'south', machineNbt('x:other'))
    expect(messages(await run(bp, pack([a])))).toEqual(['機械「x:other」の定義が Modpack にありません。この Modpack では動きません'])
    const dirs = { 'datapacks/': ['p/', 'note.txt'] }
    expect(messages(await run(bp, pack([a], { dirs, files: { 'datapacks/p/data/x/machines/other.json': '{}' } })))).toEqual([])
    expect(messages(await run(bp, pack([a], { files: { 'kubejs/data/x/machines/other.json': '{' } })))).toHaveLength(1)
  })

  it('Modpack・レシピ・machineID がなければ、分からないことを仮定に載せる', async () => {
    const none = await run(around(), null)
    expect(notes(none)).toEqual(['Modpack がないので、Custom Machinery の機械の中身は分からない'])
    expect(values(none)).toEqual({ 機械: 'x:still' })
    expect(none.summary).toEqual([])
    const failing: CalcModpack = { ...pack([]), recipeBook: async () => Promise.reject(new Error('読めない')) }
    expect(notes(await run(around(), failing))).toEqual(['Modpack のレシピを読めなかったので、Custom Machinery の機械のレシピは分からない'])
    const { recipeBook: _book, ...noBook } = pack([])
    expect(notes(await run(around(), noBook))).toHaveLength(1)
    for (const be of [nbt.compound({}), machineNbt('still')]) {
      expect(notes(await run(around([], 'south', be), pack([])))).toEqual(['機械の生データに machineID がないので、どの機械か分からない'])
    }
    expect(values(await run(around(), pack([])))).toEqual({ 機械: 'x:still', 状態: 'レシピが見つからない' })
    // 機械のない設計図（同じ namespace のほかのブロックだけ）
    expect(await run(blueprintFixture().place([0, 0, 0], 'custommachinery:other').toBlueprint(), pack([]))).toMatchObject({ summary: [], probes: [], assumptions: [] })
  })
})

describe('周りの形（#363）', () => {
  // 南向きのときの形：機械の東に x:a、機械の北に北向きの炉、機械の下に x:b
  const shape = recipe('x:a', [structure([[' b ', '   '], [' f ', ' ma']].map((l) => (l[0] === ' b ' ? ['   ', ' b '] : l)), { a: 'x:a', b: 'x:b', f: 'minecraft:furnace[facing=north]' })])

  it.each([
    ['south', [3, 2, 2], [2, 2, 1], 'north'],
    ['west', [2, 2, 3], [3, 2, 2], 'east'],
    ['north', [1, 2, 2], [2, 2, 3], 'south'],
    ['east', [2, 2, 1], [1, 2, 2], 'west'],
  ] as [string, Vec3, Vec3, string][])('[CM-STRUCTURE][CM-FACING] 機械が %s を向くと、形とブロックの向きも一緒に回る', async (facing, a, furnace, turned) => {
    const r = await run(around([[a, 'x:a'], [[2, 1, 2], 'x:b'], [furnace, `minecraft:furnace[facing=${turned}]`]], facing), pack([shape]))
    expect(r.issues).toEqual([])
    expect(values(r)['状態']).toBe('材料があれば動く')
  })

  it('[CM-STRUCTURE] 上下にも向くブロックと機械のブロックの向きは、形と一緒に回らない', async () => {
    const ok = async (text: string, placed: string, vertical: string[] = []) => {
      const p = pack([recipe('x:a', [structure([['ma']], { a: `${text}[facing=north]` })])], { vertical })
      return (await run(around([[[2, 2, 3], `${text}[facing=${placed}]`]], 'west'), p)).issues.length === 0
    }
    expect(await ok('x:barrel', 'east')).toBe(true)
    expect(await ok('x:barrel', 'north', ['x:barrel'])).toBe(true)
    expect(await ok('x:barrel', 'east', ['x:barrel'])).toBe(false)
    expect(await ok(MACHINE_BLOCK, 'north')).toBe(true)
  })

  it('[CM-INGREDIENT] 1.18.2 では、# 付きのタグを形に使うとレシピを読まず、ブロックの条件に使うとその項目を飛ばす', async () => {
    const blockTags = { 'c:casing': ['x:a'] }
    const at = around([[[3, 2, 2], 'x:a']])
    const shape = [recipe('x:a', [structure([['ma']], { a: '#c:casing' })])]
    expect(values(await run(at, pack(shape, { blockTags })))['状態']).toBe('材料があれば動く')
    expect(values(await run(at, pack(shape, { blockTags, minecraft: '1.18.2' })))['状態']).toBe('レシピが見つからない')
    const count = [recipe('x:a', [{ type: 'custommachinery:block', action: 'check', pos: [1, 0, 0], filter: ['#c:casing', 'x:b'], whitelist: true }])]
    expect((await run(at, pack(count, { blockTags }))).issues).toEqual([])
    expect((await run(at, pack(count, { blockTags, minecraft: '1.18.2' }))).issues).toHaveLength(1)
  })

  it('[CM-STRUCTURE] 形と違えば動かない。一番近いレシピの違う所を、位置と一緒に出す', async () => {
    const far = recipe('x:far', [structure([['aaaaaaaa'], ['m       ']], { a: 'x:z' })], { priority: 1 })
    const r = await run(around([[[3, 2, 2], 'x:a'], [[2, 1, 2], 'x:c']]), pack([far, shape]))
    expect(messages(r)).toEqual([
      'x:still の周りが、どのレシピの条件にも合わないので動きません。一番近い形と違う所が 2 か所あります。(2, 1, 2) は x:b が要る（今は x:c）、(2, 2, 1) は minecraft:furnace[facing=north] が要る（今は 空き）',
    ])
    expect(r.issues[0]!.positions).toEqual([[2, 2, 2], [2, 1, 2], [2, 2, 1]])
    expect(r.summary[0]!.value.value).toBe('1 台（周りの条件が合うもの 0）')
    const only = await run(around(), pack([far]))
    expect(messages(only)[0]).toContain('違う所が 8 か所あります')
    expect(messages(only)[0]).toContain('(5, 1, 2) は x:z が要る（今は 設計図の外）')
    expect(messages(only)[0]).toContain('、ほか 3 か所')
  })

  it('[CM-STRUCTURE] 同じ形のレシピがいくつあっても、問題は機械ごとに1つ', async () => {
    const same = structure([['ma']], { a: 'x:a' })
    expect(messages(await run(around(), pack([recipe('x:a', [same]), recipe('x:b', [same])])))).toHaveLength(1)
  })

  it('[CM-STRUCTURE] m のない形は調べない。書き方のない文字は合わない', async () => {
    expect((await run(around(), pack([recipe('x:a', [structure([['a']], { a: 'x:a' })])]))).issues).toEqual([])
    expect(messages(await run(around(), pack([recipe('x:a', [structure([['m?']], { '?': 1 })])])))[0]).toContain('(3, 2, 2) は ? が要る')
  })

  it('[CM-INGREDIENT] タグ・プロパティ・生データで比べる', () => {
    const tags = { 'c:casing': ['x:a', 'x:b'], 'minecraft:planks': ['minecraft:oak_planks'] }
    const parse = (text: string) => parseIngredient(text, tags, (id) => id === 'x:a')
    const match = (text: string, s: string | null, be: RawNbt | null = null, turns = 0) => matchesIngredient(parse(text), s === null ? null : state(s), be, turns)
    expect(match('#c:casing', 'x:b')).toBe(true)
    // # がなくても、その ID のブロックがなければタグ
    expect(match('c:casing', 'x:a')).toBe(true)
    expect(match('#c:casing', 'x:c')).toBe(false)
    expect(match('#c:none', 'x:a')).toBe(false)
    expect(match('planks', 'minecraft:oak_planks')).toBe(true)
    expect(match('stone', 'minecraft:stone')).toBe(true)
    expect(match('minecraft:air', null)).toBe(true)
    expect(match('x:a[lit=true, axis=y]', 'x:a[lit=true,axis=y,other=1]')).toBe(true)
    expect(match('x:a[lit=true]', 'x:a')).toBe(false)
    expect(match('minecraft:air[lit=true]', null)).toBe(false)
    expect(match('x:a[facing=up]', 'x:a[facing=up]', null, 1)).toBe(true)
    expect(match('x:a[facing=north]', 'x:a[facing=east]', null, 1)).toBe(true)
    expect(match('x:a{Level:1}', 'x:a', nbt.compound({ Level: nbt.int(1), More: nbt.int(2) }))).toBe(true)
    expect(match('x:a{Level:1}', 'x:a')).toBe(false)
    // 読めない書き方は、書いてあるままの ID とみなす
    expect(parse('[').id).toBe('minecraft:[')
  })

  it('[CM-INGREDIENT] Modpack のブロックのタグを使う', async () => {
    const p = pack([recipe('x:a', [structure([['ma']], { a: 'c:casing' })])], { blockTags: { 'c:casing': ['x:a'] } })
    expect((await run(around([[[3, 2, 2], 'x:a']]), p)).issues).toEqual([])
    expect((await run(around([[[3, 2, 2], 'x:c']]), p)).issues).toHaveLength(1)
  })

  it('[CM-INGREDIENT] 生データは、書いてある項目だけを比べる', () => {
    const list = (...v: number[]) => nbt.list('int', v.map((n) => nbt.int(n)))
    expect(nbtIncludes(nbt.compound({ a: nbt.int(1) }), nbt.compound({ a: nbt.int(2) }))).toBe(false)
    expect(nbtIncludes(nbt.int(1), nbt.string('1'))).toBe(false)
    expect(nbtIncludes(nbt.int(1), undefined)).toBe(false)
    expect(nbtIncludes(list(2), list(1, 2))).toBe(true)
    expect(nbtIncludes(list(3), list(1, 2))).toBe(false)
    expect(nbtIncludes(list(), list())).toBe(true)
  })

  it('[CM-FACING] 位置を上から見て時計回りに回す。向きがない・水平でないときは回さない', async () => {
    expect(turnOffset([1, 2, 0], 1)).toEqual([0, 2, 1])
    expect(turnOffset([1, 2, 3], 2)).toEqual([-1, 2, -3])
    const east = recipe('x:a', [structure([['ma']], { a: 'x:a' })])
    const up = around([[[3, 2, 2], 'x:a']], 'up')
    expect((await run(up, pack([east]))).issues).toEqual([])
    const odd = around([[[1, 2, 2], 'x:a']], 'odd')
    expect((await run(odd, pack([east]))).issues).toEqual([])
    const none = blueprintFixture().place([0, 0, 0], 'x:a').place([1, 0, 0], MACHINE_BLOCK, {}, machineNbt()).toBlueprint()
    expect((await run(none, pack([east]))).issues).toEqual([])
  })
})

describe('ブロックの条件（#363）', () => {
  const check = (over: Req) => recipe('x:a', [{ type: 'custommachinery:block', action: 'check', pos: [1, 0, 0, 1, 0, 1], filter: ['x:a', 'x:b', 3], whitelist: true, ...over }])
  const bp = around([[[3, 2, 2], 'x:a'], [[3, 2, 3], 'x:b']])

  it.each([
    ['>=', 2, true],
    ['>=', 3, false],
    ['>>', 1, true],
    ['>>', 2, false],
    ['==', 2, true],
    ['==', 1, false],
    ['<=', 2, true],
    ['<=', 1, false],
    ['<<', 3, true],
    ['lesser', 2, false],
  ])('[CM-BLOCK] 2 個あるとき、%s %i は %s', async (comparator, amount, ok) => {
    expect((await run(bp, pack([check({ comparator, amount })]))).issues.length === 0).toBe(ok)
  })

  it('[CM-BLOCK] 読めない比べ方は、省略と同じ（以上）', async () => {
    expect((await run(bp, pack([check({ comparator: '?', amount: 2 })]))).issues).toEqual([])
    expect((await run(bp, pack([check({ comparator: '?', amount: 3 })]))).issues).toHaveLength(1)
  })

  it('[CM-BLOCK] 省略は 1 個以上。位置が3つの数なら1マス。whitelist が false なら合わないものを数える。範囲は機械の向きに合わせて回る', async () => {
    expect((await run(bp, pack([check({})]))).issues).toEqual([])
    expect((await run(bp, pack([check({ pos: [1, 0, 0] })]))).issues).toEqual([])
    const r = await run(bp, pack([check({ whitelist: false })]))
    expect(messages(r)).toEqual(['x:still の周りが、どのレシピの条件にも合わないので動きません。「x:a・x:b でないブロック」が 1 個以上要りますが、0 個です'])
    expect(r.issues[0]!.positions).toEqual([[2, 2, 2], [3, 2, 2], [3, 2, 3]])
    expect(messages(await run(bp, pack([check({ filter: 'x:a' })])))[0]).toContain('0 個です')
    expect((await run(around([[[2, 2, 3], 'x:a']], 'west'), pack([check({ pos: [1, 0, 0] })]))).issues).toEqual([])
  })
})

describe('応力（#363）', () => {
  const contraption = (more: Req = {}) => ({ 'kubejs/data/x/machines/still.json': JSON.stringify({ components: [{ type: 'custommachinery:item' }, { type: 'custommachinery:contraption', ...more }] }) })

  async function rotate(bp: Blueprint, p: CalcModpack | null, mode: CalcMode = 'running') {
    const [create, machines] = await runPlugins(createBuiltinRegistry(), bp, p, [], mode)
    if (create?.status !== 'ok' || machines?.status !== 'ok') throw new Error('計算できない')
    const rpm = Object.fromEntries((create.result.rotations ?? []).map((r) => [r.pos.join(','), r.rpm]))
    return { create: create.result, machines: machines.result, rpm, text: create.result.summary.map((s) => s.value.value).join(' ') }
  }
  /** 下からモーターで回す機械 */
  const driven = (rpm: number, be = machineNbt()) =>
    blueprintFixture()
      .place([0, 0, 0], 'create:creative_motor', { facing: 'up' }, nbt.compound({ ScrollValue: nbt.int(rpm) }))
      .place([0, 1, 0], MACHINE_BLOCK, { facing: 'north' }, be)
      .toBlueprint()

  it('[CM-STRESS-IN] 要る回転数（始めるときは整数に切り捨て）に届くレシピで動き、その応力を使う', async () => {
    const p = pack([recipe('x:fast', [stress('input', 128, 16), makes('x:b')], { priority: 1 }), recipe('x:slow', [stress('input', 64.9, 8), makes('x:a')])], { files: contraption({ stress_impact: 2 }) })
    const slow = await rotate(driven(64), p)
    expect(slow.text).toContain('使用 512 SU')
    expect(slow.create.assumptions.map((a) => a.message)).toContain('x:still は、レシピの材料があって動いているとみなした')
    // 64 RPM では始まるが、続けるのに足りないので進まない
    expect(messages(slow.machines)).toEqual(['x:still の回転数が足りないので動きません（今は 64 RPM。64.9 RPM 以上が必要）'])
    const kept = await rotate(driven(65), p)
    expect(kept.text).toContain('使用 520 SU')
    expect(values(kept.machines)['レシピ']).toBe('応力 8 SU/RPM（64.9 RPM 以上） → x:a 1 個。1 回 1 秒（毎秒：できる量 x:a 1 個）')
    expect((await rotate(driven(-128), p)).text).toContain('使用 2,048 SU')
    const idle = await rotate(driven(32), p)
    expect(idle.text).toContain('使用 64 SU')
    expect(messages(idle.machines)).toEqual(['x:still の回転数が足りないので動きません（今は 32 RPM。64.9 RPM 以上が必要）'])
    expect(values(idle.machines)['状態']).toBe('回転数が足りないので動かない')
  })

  it('[CM-STRESS-IN] 過負荷のとき、回っていないときは動かない', async () => {
    const p = pack([recipe('x:a', [stress('input', 16, 1000000), item('x:in'), makes('x:a')])], { files: contraption() })
    expect(messages((await rotate(driven(64), p)).machines)[0]).toContain('今は 0 RPM。16 RPM 以上が必要')
    expect(messages(await run(around(), p))[0]).toContain('今は 0 RPM')
  })

  it('[CM-STRESS-OUT] 応力を作るレシピは、その回転数で回って供給する', async () => {
    const bp = blueprintFixture().place([0, 0, 0], MACHINE_BLOCK, { facing: 'north' }, machineNbt()).place([0, 1, 0], 'create:shaft', { axis: 'y' }).toBlueprint()
    const p = pack([recipe('x:a', [stress('output', 32, 64)]), recipe('x:b', [stress('output', 16, 8), makes('x:c')])], { files: contraption() })
    const r = await rotate(bp, p)
    expect(r.rpm['0,1,0']).toBe(32)
    expect(r.text).toContain('2,048 SU')
    expect(values(r.machines)['レシピ 1']).toBe('なし → 回転 32 RPM・2,048 SU。1 回 1 秒')
    expect(values(r.machines)['レシピ 2']).toContain('回転 16 RPM・128 SU・x:c 1 個')
  })

  it('[CM-RECIPE-ORDER][CM-STRESS-IN] 先に試す、応力を使わないレシピが動けば、止まっているときの応力のまま', async () => {
    const plain = (priority: number) => recipe('x:plain', [], { priority })
    const uses = recipe('x:su', [stress('input', 16, 8)], { priority: 1 })
    const files = contraption({ stress_impact: 2 })
    expect((await rotate(driven(64), pack([plain(2), uses], { files }))).text).toContain('使用 128 SU')
    expect((await rotate(driven(64), pack([plain(0), uses], { files }))).text).toContain('使用 512 SU')
    // 回転が足りなければ、次のレシピへ進む
    expect((await rotate(driven(8), pack([plain(0), uses], { files }))).text).toContain('使用 16 SU')
  })

  it('[CM-STRESS-OUT] 使う条件と作る条件が両方あれば、後に書いたものだけが回転に効く', () => {
    const both = (...r: Req[]) => readMachineRecipe(recipe('x:a', r))!
    expect(both(stress('input', 16, 8), stress('output', 32, 64))).toMatchObject({ requires: { speed: 16 }, produces: { speed: 32 } })
    expect(both(stress('output', 32, 64), stress('input', 16, 8))).toMatchObject({ requires: { speed: 16 }, produces: null })
  })

  it('[CM-SAVED] 保存した状態では、status が running の機械だけを動かす', async () => {
    const p = pack([recipe('x:a', [stress('input', 16, 8)])], { files: contraption() })
    expect((await rotate(driven(64), p, 'saved')).text).toContain('使用 0 SU')
    expect((await rotate(driven(64, machineNbt('x:still', { status: nbt.string('RUNNING') })), p, 'saved')).text).toContain('使用 512 SU')
  })

  it('[CM-STRESS-SIDES] 軸の口と止まっているときの応力は、定義の contraption で決まる', async () => {
    const read = (c: unknown, kinetic = true) => readMachineDefinition(JSON.stringify({ components: [c] }), kinetic)?.contraption
    expect(readMachineDefinition('[]', true)).toBeNull()
    // 回転につなぐ Mod がなければ回らない。あれば、書いていない機械もどの面でもつながる
    expect(readMachineDefinition('{}', false)).toEqual({ contraption: null })
    expect(read({ type: 'contraption', stress_impact: 4 }, false)).toBeNull()
    expect(shaftFaces(readMachineDefinition('{}', true)!.contraption!, 'north')).toHaveLength(6)
    expect(read({ type: 'custommachinerycreate:contraption', stress_impact: 4 })!.baseImpact).toBe(0)
    expect(read({ type: 'contraption', stress_impact: 4 })!.baseImpact).toBe(4)
    expect(shaftFaces(read({ type: 'custommachinery:contraption' })!, 'north')).toHaveLength(6)
    const some = read({ type: 'custommachinery:contraption', stress_impact: 4, config: { default: 'NONE', top: 'both', left: 'input' } })!
    expect(some.baseImpact).toBe(4)
    expect(shaftFaces(some, 'north').sort()).toEqual(['east', 'up'])
    expect(relativeSide('north', 'down')).toBe('bottom')
    expect(relativeSide('north', 'north')).toBe('front')
    expect(relativeSide('north', 'south')).toBe('back')
    expect(relativeSide('north', 'west')).toBe('right')
    expect(relativeSide('north', 'east')).toBe('left')
    // contraption のない機械も、Mod があれば回る
    const plain = [recipe('x:a', [stress('input', 16, 8)])]
    expect((await rotate(driven(64), pack(plain))).text).toContain('使用 512 SU')
    expect((await rotate(driven(64), pack(plain, { mods: [] }))).rpm['0,1,0']).toBeUndefined()
  })
})

it('機械のレシピでなければ読まない。範囲は小さい順に直す', () => {
  const { machine: _machine, ...plain } = recipe('x:a', [])
  expect(readMachineRecipe(plain)).toBeNull()
  const spec = readMachineRecipe(recipe('x:a', [{ type: 'custommachinery:block', action: 'check', pos: [1, 2, 3, -1, -2, -3] }]))!
  expect(spec.blocks[0]).toMatchObject({ min: [-1, -2, -3], max: [1, 2, 3], filter: [], whitelist: false, amount: 1, comparator: '>=' })
})
