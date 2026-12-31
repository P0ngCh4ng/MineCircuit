import { describe, expect, it } from 'vitest'
import { astralAdditionsRigs, desizer, shimmerFan, TEST_BOOK } from '../../../tests/fixtures/astraladditions/aaRigs'
import { blueprintFixture, type BlueprintFixture } from '../../../tests/fixtures/blueprintFixture'
import { Blueprint } from '../../domain/blueprint'
import type { Vec3 } from '../../domain/vec3'
import type { ProcessingRecipe, RecipeBook } from '../../io/modpack/recipes'
import { batchTimes } from '../create/addonRecipes'
import { createBuiltinRegistry } from '../builtinPlugins'
import type { CalcModpack } from '../calcPlugin'
import { runPlugins } from '../pluginRegistry'
import type { VirtualPort } from '../virtualPort'
import { astralAdditionsPlugin, runAstralAdditions } from './aaPlugin'

const C: Vec3 = [6, 2, 6]
const STONE = 'minecraft:stone'
const packOf = (book: RecipeBook): CalcModpack => ({ hasNamespace: () => true, config: async () => null, list: async () => [], recipeBook: async () => book })

async function run(fx: BlueprintFixture, pack: CalcModpack | null = packOf(TEST_BOOK)) {
  const r = await runAstralAdditions(fx.toBlueprint(), { pack, ports: [] })
  const values = Object.fromEntries((r.probes![0]?.values ?? []).map((v) => [v.label, v.value.value]))
  return { values, issues: r.issues.map((i) => i.message), notes: r.assumptions.map((a) => a.message), summary: r.summary[0]!.value.value }
}

/** Create の計算を動かす。物の届いた所と、注意と、仮定 */
async function flow(fx: BlueprintFixture, ports: readonly { pos: Vec3; item: string; rate: number }[], book: RecipeBook = TEST_BOOK) {
  const list = ports.map((p, i): VirtualPort => ({ id: `p${i}`, pos: p.pos, pluginId: 'create-stress', kind: 'item-input', params: { rate: p.rate }, items: { item: p.item } }))
  const all = await runPlugins(createBuiltinRegistry(), fx.toBlueprint(), packOf(book), list, 'running')
  const create = all.find((s) => s.pluginId === 'create-stress')
  if (create?.status !== 'ok') throw new Error('計算できない')
  return JSON.stringify([create.result.probes, create.result.issues, create.result.assumptions])
}

describe('圧縮装置', () => {
  it('[AA-DESIZER-FRAME][AA-DESIZER-CELL][AA-DESIZER-MATCH][AA-DESIZER-RESULT] 4 つの向きで、並びが合えば 1 個できる', async () => {
    for (const rig of astralAdditionsRigs().filter((r) => /^desizer-(north|east|south|west)$/.test(r.id))) {
      const r = await run(rig.build)
      expect(r.values).toEqual({ 圧縮装置: '組み上がっている', 正面のブロック: '26 / 27', できる物: 'minecraft:nether_star 1 個（信号を送るたびに 1 回）' })
      expect([r.issues, r.notes, r.summary]).toEqual([[], [], '1 / 1 台が組み上がっている'])
    }
  })

  it('[AA-DESIZER-FRAME] 枠の形が合わないか、枠がなければ動かない', async () => {
    const r = await run(astralAdditionsRigs().find((x) => x.id === 'desizer-east-frame-3')!.build)
    expect([r.values, r.summary]).toEqual([{ 圧縮装置: '組み上がっていない' }, '0 / 1 台が組み上がっている'])
    expect(r.issues[0]).toContain('8 つの枠のうち 1 つ')
    expect((await run(blueprintFixture().place([1, 1, 1], 'astraladditions:desizer_controller', { facing: 'north' }))).issues[0]).toContain('8 つの枠のうち 8 つ')
  })

  it('[AA-DESIZER-MISS] 合うレシピがなければ、壊れて落ちることを知らせる。空なら知らせない', async () => {
    const miss = await run(desizer(blueprintFixture(), C, 'north', [STONE]))
    expect(miss.values['できる物']).toBe('なし（合うレシピがない）')
    expect(miss.issues[0]).toContain('壊れて落ちます')
    const empty = await run(desizer(blueprintFixture(), C, 'north', ['minecraft:air']))
    expect([empty.values['正面のブロック'], empty.issues]).toEqual(['0 / 27', []])
    const none = await run(desizer(blueprintFixture(), C, 'north', [STONE]), null)
    expect([none.issues, none.notes]).toEqual([[], ['Modpack のレシピがないので、圧縮装置でできる物は計算していない']])
  })

  it('[AA-DESIZER-MATCH] タグの材料。書いてある材料が 27 より少なければ合わない。合うレシピが 2 つなら仮定に載せる', async () => {
    const cell = { items: [], tags: ['c:any'] }
    const recipe = (id: string, n: number) => ({ id, type: 'astraladditions:desizer', items: [], tags: ['c:any'], duration: 0, results: [{ item: `t:${id}`, count: 1, chance: 1 }], ingredients: Array.from({ length: n }, () => cell) })
    const book = (...recipes: ReturnType<typeof recipe>[]): RecipeBook => ({ recipes, itemTags: { 'c:any': [STONE] }, scriptsChangeRecipes: false })
    const full = () => desizer(blueprintFixture(), C, 'south', Array.from({ length: 27 }, () => STONE))
    expect((await run(full(), packOf(book(recipe('a', 27))))).values['できる物']).toContain('t:a 1 個')
    expect((await run(full(), packOf(book(recipe('a', 26))))).values['できる物']).toContain('なし')
    expect((await run(full(), packOf(book(recipe('a', 27), recipe('b', 27))))).notes[0]).toContain('合うレシピが 2 つ')
    expect((await run(full(), packOf({ ...book(recipe('a', 27)), itemTags: {} }))).values['できる物']).toContain('なし')
  })

  it('制御装置があるときだけ動き、重なるリージョンでは先のものだけを使う', () => {
    const plugin = astralAdditionsPlugin()
    const fx = desizer(blueprintFixture(), C, 'north', [])
    expect(plugin.supports(fx.toBlueprint(), null)).toBe(true)
    expect(plugin.supports(blueprintFixture().place([0, 0, 0], 'astraladditions:jar').toBlueprint(), null)).toBe(false)
    const [a, b] = [fx.toBlueprint(), desizer(blueprintFixture(), C, 'north', []).toBlueprint()]
    const both = new Blueprint(a.name, a.format, a.dataVersion, [...a.regions, ...b.regions], a.meta)
    return runAstralAdditions(both, { pack: null, ports: [] }).then((r) => expect(r.probes).toHaveLength(1))
  })
})

describe('ホッパー', () => {
  const chest = { facing: 'north', type: 'single', waterlogged: 'false' }
  const line = (kind: string, target: string, above: string | null = null) => {
    const fx = blueprintFixture().place([1, 0, 0], `astraladditions:${kind}`, { facing: 'east', enabled: 'false' }).place([2, 0, 0], target, chest)
    // Create の計算を動かすための、回るブロック
    fx.place([5, 0, 0], 'create:creative_motor', { facing: 'north' })
    return above ? fx.place([1, 1, 0], above, chest) : fx
  }
  it('[AA-HOPPER][AA-HOPPER-SIGNAL] 信号があっても送る。送れる数は、上から吸うときと、届いたときで違う', async () => {
    const pushed = (kind: string, rate: number) => flow(line(kind, 'minecraft:chest'), [{ pos: [1, 0, 0], item: STONE, rate }])
    expect(await pushed('andesite_hopper', 2)).toContain('ホッパーが送れるのは 1.25 個/秒まで')
    expect(await pushed('desh_hopper', 2)).not.toContain('ホッパーが送れるのは')
    expect(await pushed('desh_hopper', 2)).not.toContain('止まっている')
    expect(await flow(line('desh_hopper', 'minecraft:chest', 'minecraft:chest'), [{ pos: [1, 1, 0], item: STONE, rate: 2 }])).toContain('ホッパーが送れるのは 1.25 個/秒まで')
  })

  it('[AA-HOPPER-INVENTORY] Create の入れ物には入れられず、吸い込めない', async () => {
    const message = 'create:depot と物をやり取りできない'
    expect(await flow(line('andesite_hopper', 'create:depot'), [{ pos: [1, 0, 0], item: STONE, rate: 1 }])).toContain(message)
    expect(await flow(line('andesite_hopper', 'minecraft:chest', 'create:depot'), [{ pos: [1, 1, 0], item: STONE, rate: 1 }])).toContain(message)
    expect(await flow(line('andesite_hopper', 'minecraft:chest', 'minecraft:chest'), [{ pos: [1, 1, 0], item: STONE, rate: 1 }])).not.toContain('やり取りできない')
  })
})

describe('きらめく液体の風', () => {
  const fan = (item: string) => {
    // 扇風機と関係のない、同じ namespace のブロックがあってもよい
    const fx = shimmerFan(STONE, 1).place([0, 0, 0], 'kubejs:other').place([0, 0, 1], 'astraladditions:jar')
    return flow(fx, [{ pos: [3, 0, 1], item, rate: 0.1 }])
  }
  it('[AA-FAN][AA-FAN-COUNT] 山の個数が分からなければ、レシピの個数ずつ来るとする', async () => {
    const some = await fan('minecraft:brick')
    expect(some).toContain('rigs:brick')
    expect(some).toContain('minecraft:brick は、8 個ずつの山で来るとした')
    expect(await fan('minecraft:feather')).toContain('minecraft:feather は、3 個ずつの山で来るとした')
    expect(await fan('minecraft:stick')).toContain('minecraft:stick をきらめきで変えるレシピがないので')
  })

  it('[AA-FAN-COUNT] ちょうどの個数、個数ごと、何個でも、の 3 通り', () => {
    const [flint, brick, feather] = TEST_BOOK.recipes.slice(1) as [ProcessingRecipe, ProcessingRecipe, ProcessingRecipe]
    expect([5, 4, 10, undefined].map((n) => batchTimes(flint, n) * (n ?? 5))).toEqual([1, 0, 0, 1])
    expect([16, 15, 7, undefined].map((n) => batchTimes(brick, n) * (n ?? 8))).toEqual([2, 1, 0, 1])
    expect([10, 1, undefined].map((n) => batchTimes(feather, n) * (n ?? 3))).toEqual([1, 1, 1])
    expect(batchTimes({ ...flint, batch: undefined }, 9)).toBe(1)
  })
})
