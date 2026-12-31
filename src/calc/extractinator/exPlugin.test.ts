import { describe, expect, it } from 'vitest'
import { extractinator, TEST_RECIPE } from '../../../tests/fixtures/extractinator/exRigs'
import { blueprintFixture, type BlueprintFixture } from '../../../tests/fixtures/blueprintFixture'
import { Blueprint } from '../../domain/blueprint'
import { nbt } from '../../domain/nbt'
import type { Vec3 } from '../../domain/vec3'
import { readRecipe, type RecipeBook } from '../../io/modpack/recipes'
import type { CalcModpack } from '../calcPlugin'
import { extractinatorPlugin, runExtractinator } from './exPlugin'

const loot = (id: string, input: unknown, drops: unknown[]) => readRecipe(id, { type: 'extractinator:extractinating', input, drops })!
const RECIPES = [
  readRecipe(TEST_RECIPE.id, TEST_RECIPE.json)!,
  loot('t:gravel', { tag: 't:gravel' }, [{ drop: '#t:common', drop_chance: 0.1, min_drop_count: 1, max_drop_count: 3 }, { drop: '#t:none', drop_chance: 0.5 }]),
  loot('t:many', { item: 't:many' }, [{ drop: Array.from({ length: 10 }, (_, i) => `minecraft:x${i}`) }]),
  loot('t:nothing', { item: 't:nothing' }, []),
  loot('t:two_a', { item: 't:two' }, []),
  loot('kubejs:script/1', { item: 't:two' }, []),
]
const bookOf = (recipes = RECIPES): RecipeBook => ({ recipes, scriptsChangeRecipes: false, itemTags: { 't:gravel': ['minecraft:gravel'], 't:common': ['minecraft:coal', 't:raw', 'absent:dust'] } })
const packOf = (book = bookOf()): CalcModpack => ({ hasNamespace: (ns) => ns !== 'absent', config: async () => null, recipeBook: async () => book })

const AT: Vec3 = [0, 0, 0]
const UP: Vec3 = [0, 1, 0]
async function run(make: (fx: BlueprintFixture) => void, pack: CalcModpack | null = packOf()) {
  const fx = blueprintFixture()
  make(fx)
  const r = await runExtractinator(fx.toBlueprint(), { pack, ports: [] })
  return { ...r, probe: Object.fromEntries((r.probes![0]?.values ?? []).map((v) => [v.label, v.value.value])), messages: r.issues.map((i) => i.message), text: r.summary.map((s) => `${s.label} ${s.value.value}`) }
}
const one = (id: string, above?: string) => run((fx) => {
  extractinator(fx, AT, { 0: [id, 64] })
  if (above) fx.place(UP, above)
})

describe('Extractinator', () => {
  it('[EX-TICK][EX-DROP] 8 tick に 1 個砕く。確率・個数・種類の平均で、1 分の数を出す', async () => {
    const r = await one('minecraft:bone_block', 'minecraft:glass')
    expect(r.probe).toEqual({ 砕く物: 'minecraft:bone_block', 砕く速さ: '1 分に 150 個', 'できる物（1 分の平均）': 'minecraft:diamond 450 個、minecraft:emerald 0 個', できた物の出方: '中にたまる。ホッパーなどで取り出す' })
    // 150 × 0.1 × 2 個を、入っている Mod の 2 種類で分ける
    expect((await one('minecraft:gravel')).text).toEqual(['Extractinator 1 台でできる物（1 分の平均） minecraft:coal 15 個、t:raw 15 個'])
    expect((await one('t:many')).probe['できる物（1 分の平均）']).toMatch(/minecraft:x7 15 個、ほか 2 種類 30 個$/)
    expect((await one('t:nothing')).probe['できる物（1 分の平均）']).toBe('なし')
  })

  it('[EX-INPUT][EX-OUT] 上が空いていれば、上へ飛び出す。材料にならない物は知らせる', async () => {
    const r = await one('minecraft:dirt')
    expect(r.messages).toEqual(['Extractinator の材料の枠に、材料にならない物（minecraft:dirt）が入っています。砕いても何もできません。'])
    expect([r.probe, r.text]).toEqual([{ 砕く物: '入っていない', できた物の出方: '上へ飛び出す（0.4 秒に 1 種類）' }, []])
  })

  it('[EX-ABOVE] 上のブロックが材料なら、壊して砕く', async () => {
    const r = await run((fx) => void extractinator(fx, AT, { 5: ['minecraft:coal', 1] }).place(UP, 'minecraft:gravel'))
    expect(r.messages[0]).toContain('上のブロック（minecraft:gravel）を材料として壊します')
    expect(r.probe).toMatchObject({ 砕く物: 'minecraft:gravel', できた物の出方: '上へ飛び出す（0.4 秒に 1 種類）' })
  })

  it('[EX-PICK] 合うレシピが 2 つあり、順が分からなければ、仮定に載せる', async () => {
    const picked = async (recipes = RECIPES) => (await run((fx) => void extractinator(fx, AT, { 0: ['t:two', 1] }), packOf(bookOf(recipes)))).assumptions.map((a) => a.message).filter((m) => m.includes('2 つ以上'))
    expect(await picked()).toEqual(['t:two を砕くレシピが 2 つ以上あり、ゲームがどれを使うか分からない。KubeJS のスクリプトのレシピ とみなした'])
    expect((await picked([RECIPES[4]!, { ...RECIPES[4]!, id: 't:two_b' }]))[0]).toContain('t:two_a とみなした')
  })

  it('レシピがなければ計算しない。生データがなくても動く。重なる位置は、先のリージョンだけ', async () => {
    const none = await run((fx) => void extractinator(fx, AT, {}), null)
    expect([none.probes, none.assumptions.map((a) => a.message)]).toEqual([[], ['Modpack のレシピがないので、Extractinator でできる物は計算していない']])
    const bare = () => blueprintFixture().place(AT, 'extractinator:extractinator').toBlueprint().regions[0]!
    const twice = new Blueprint('x', 'litematic', 2975, [bare(), bare()])
    expect((await extractinatorPlugin().run(twice, { pack: packOf(), ports: [] })).probes).toHaveLength(1)
    const odd = await run((fx) => void fx.place(AT, 'extractinator:extractinator', {}, nbt.compound({ Items: nbt.list('int', [nbt.int(1)]) })))
    expect(odd.probe['砕く物']).toBe('入っていない')
    const slotless = await run((fx) => void fx.place(AT, 'extractinator:extractinator', {}, nbt.compound({ Items: nbt.list('compound', [nbt.compound({ id: nbt.string('minecraft:gravel') })]) })))
    expect(slotless.probe['砕く物']).toBe('minecraft:gravel')
    const supports = (id: string) => extractinatorPlugin().supports(blueprintFixture().place(AT, id).toBlueprint(), null)
    expect([supports('extractinator:extractinator'), supports('extractinator:silt'), supports('minecraft:stone')]).toEqual([true, false, false])
  })
})
