import { describe, expect, it } from 'vitest'
import { blockGenerator, cobbleGenRigs, expectedOf, LAVA, SPOT, topGenerator, WATER, waterGenerator } from '../../../tests/fixtures/cobblegen/cgRigs'
import { blueprintFixture, type BlueprintFixture } from '../../../tests/fixtures/blueprintFixture'
import type { CalcModpack } from '../calcPlugin'
import { FluidField } from '../fluidFlow'
import { CONFIG_PATH, loadHardenRules, META_PATH } from './cgConfig'
import { cobbleGenPlugin, runCobbleGen } from './cgPlugin'

const BLUE_ICE = 'minecraft:blue_ice'
const SOUL_SOIL = 'minecraft:soul_soil'
const BEDROCK = 'minecraft:bedrock'
const packOf = (text: string | null, meta: string | null = null): CalcModpack => ({ hasNamespace: (n) => n === 'cobblegen', config: async (path) => (path === CONFIG_PATH ? text : path === META_PATH ? meta : null) })
const list = (...ids: string[]): string => JSON.stringify(ids.map((id) => ({ id, weight: 1 })))

async function run(fx: BlueprintFixture, pack: CalcModpack | null = null) {
  const r = await runCobbleGen(fx.toBlueprint(), { pack, ports: [] })
  const at = (pos: readonly number[]) => Object.fromEntries((r.probes!.find((p) => p.pos.join() === pos.join())?.values ?? []).map((v) => [v.label, v.value.value]))
  return { ...r, at, messages: r.issues.map((i) => i.message), notes: r.assumptions.map((a) => a.message) }
}

describe('溶岩が固まる所', () => {
  it('溶岩のある設計図だけで動く', () => {
    const plugin = cobbleGenPlugin()
    expect(plugin.supports(waterGenerator().toBlueprint(), null)).toBe(true)
    expect(plugin.supports(blueprintFixture().place([0, 0, 0], WATER).toBlueprint(), null)).toBe(false)
  })

  it('[CG-MEET][CG-VANILLA] Mod がなければ Minecraft の決まり', async () => {
    const water = await run(waterGenerator())
    expect(water.at(SPOT)).toEqual({ 溶岩が固まる: '空いているので固まる', できるブロック: 'minecraft:cobblestone' })
    expect(water.summary.map((s) => [s.label, s.value.value])).toEqual([['溶岩が固まる所', '1 か所']])
    expect((await run(topGenerator())).at([1, 2, 1])['できるブロック']).toBe('minecraft:stone')
    expect((await run(blockGenerator(BLUE_ICE, SOUL_SOIL))).at(SPOT)['できるブロック']).toBe('minecraft:basalt')
    expect((await run(blockGenerator(BLUE_ICE, SOUL_SOIL, null, true))).at(SPOT)['できるブロック']).toBe('minecraft:basalt')
    const none = await run(blockGenerator(BLUE_ICE, 'minecraft:glass'))
    expect([none.summary, none.probes, none.assumptions]).toEqual([[], [], []])
  })

  it('[CG-SOURCE] 溶岩の水源は黒曜石になり、警告を出す', async () => {
    const fx = blueprintFixture().place([0, 0, 0], LAVA).place([1, 0, 0], WATER)
    for (const pack of [null, packOf(null)]) {
      const r = await run(fx, pack)
      expect(r.at([0, 0, 0])).toEqual({ 溶岩が固まる: '1 回だけ', できるブロック: 'minecraft:obsidian' })
      expect(r.messages).toEqual([expect.stringContaining('溶岩の水源が水に触れて固まり')])
      expect(r.summary).toEqual([])
    }
    const ice = await run(blueprintFixture().place([0, 0, 0], SOUL_SOIL).place([0, 1, 0], LAVA).place([1, 1, 0], BLUE_ICE))
    expect([ice.at([0, 1, 0])['できるブロック'], ice.messages]).toEqual(['minecraft:basalt', [expect.stringContaining('溶岩の水源がminecraft:blue_iceに触れて')]])
  })

  it('[CG-AGAIN] 固まったブロックを壊すと、また固まるかを調べる', async () => {
    expect((await run(waterGenerator('minecraft:glass', 'minecraft:cobblestone'))).at(SPOT)).toEqual({ 溶岩が固まる: '壊すと、また固まる', できるブロック: 'minecraft:cobblestone' })
    // 水が先に入る所は、溶岩が来ない
    const wet = await run(blueprintFixture({ size: [3, 1, 1] }).place([0, 0, 0], WATER).place([1, 0, 0], 'minecraft:cobblestone').place([2, 0, 0], LAVA))
    expect(wet.at([1, 0, 0])).toEqual({})
    // 溶岩だけ、水だけのとなりは調べない
    const far = await run(blueprintFixture({ size: [2, 1, 1] }).place([0, 0, 0], LAVA).place([1, 0, 0], 'minecraft:stone'))
    expect(far.probes).toEqual([])
    const apart = await run(blueprintFixture({ size: [3, 1, 1] }).place([0, 0, 0], LAVA).place([1, 0, 0], 'minecraft:glass').place([2, 0, 0], 'minecraft:stone'))
    expect(apart.probes).toEqual([])
  })

  it('[CG-MEET] 水浸しのブロックと、流れている溶岩から始まる設計図', async () => {
    const r = await run(blueprintFixture({ size: [2, 1, 1] }).place([0, 0, 0], 'minecraft:oak_slab[type=bottom,waterlogged=true]').place([1, 0, 0], 'minecraft:lava[level=2]'))
    expect(r.at([1, 0, 0])).toEqual({ 溶岩が固まる: '空いているので固まる', できるブロック: 'minecraft:cobblestone' })
  })

  it('調べる数が多いと、途中で止めて仮定に載せる', async () => {
    let many = blueprintFixture()
    for (let i = 0; i < 101; i++) {
      for (const [x, s] of [[0, 'minecraft:water'], [1, 'minecraft:stone'], [2, LAVA]] as const) many = many.place([x, i * 3, 0], s)
    }
    expect((await run(many)).notes).toContain('溶岩と水が多いので、固まる所を全部は調べていない')
    const rules = await loadHardenRules(null)
    expect(new FluidField(waterGenerator().toBlueprint(), 3, null, { nether: false, hardens: () => rules.modded }).settled).toBe(false)
  })

  it('[CG-CONFIG][CG-HEIGHT][CG-WEIGHT][CG-BELOW] 設定ファイルがなければ、Mod の初期値', async () => {
    const plain = await run(waterGenerator(), packOf(null))
    expect(plain.at(SPOT)).toEqual({ 溶岩が固まる: '空いているので固まる', 'できるブロック（y=-1 以下）': 'minecraft:cobbled_deepslate', 'できるブロック（y=0 以上）': 'minecraft:cobblestone' })
    expect(plain.notes).toEqual(expect.arrayContaining([expect.stringContaining('設定ファイルがない'), expect.stringContaining('置いた高さで変わる')]))
    expect((await run(waterGenerator(BEDROCK), packOf(null))).at(SPOT)['できるブロック']).toMatch(/^minecraft:cobblestone 57\.1%、minecraft:coal_ore 14\.3%、.*minecraft:emerald_ore 1\.4%$/)
    expect((await run(waterGenerator(), packOf('{'))).notes).toContainEqual(expect.stringContaining('設定ファイルを読めない'))
  })

  it('[CG-DIMENSION] ディメンションで変わる', async () => {
    const r = await run(blockGenerator(BLUE_ICE, BEDROCK), packOf(null))
    expect(r.at(SPOT)).toEqual({ 溶岩が固まる: '空いているので固まる', 'できるブロック（オーバーワールド）': '固まらない', 'できるブロック（エンド）': 'minecraft:end_stone 50%、minecraft:blackstone 50%', 'できるブロック（ネザー）': 'minecraft:blackstone' })
  })

  it('[CG-CONFIG][CG-ADVANCED] 設定ファイルを読む', async () => {
    const text = `{
      cobbleGen: [
        { id: 'a:low', weight: 0, maxY: 5 }, { id: 'a:one', weight: 0, minY: 5, maxY: 7 }, { id: 'a:one', weight: 0, minY: 5, maxY: 7 },
        { id: 'a:far', dimensions: ['x:moon'] }, { weight: 1 }, 3,
      ],
      stoneGen: 1, basaltGen: ${list('a:ignored')},
      customGen: { cobbleGen: { '${SOUL_SOIL}': ${list('a:soul')}, 'b:none': 1 }, basaltGen: { '${BEDROCK}': ${list('a:basalt')} } },
      advanced: {
        'minecraft:lava': {
          'b:minecraft:packed_ice': { results: { '*': ${list('a:packed')} } },
          'minecraft:water': { results: { 'minecraft:sand': ${list('a:sand')} }, resultsFromTop: { 'minecraft:sand': ${list('a:top')} } },
          'minecraft:milk': { results: { '*': ${list('a:milk')} } },
        },
        'minecraft:water': { 'b:minecraft:sponge': { results: { '*': ${list('a:wet')} } } },
        'minecraft:honey': 1,
      },
    }`
    const pack = packOf(text, '{ enableExperimentalFeatures: true }')
    const r = await run(waterGenerator(), pack)
    expect(r.notes).toEqual(expect.arrayContaining([expect.stringContaining('enableExperimentalFeatures'), expect.stringContaining('minecraft:lava と minecraft:milk'), expect.stringContaining('minecraft:water と b:minecraft:sponge')]))
    expect(r.at(SPOT)).toEqual({
      溶岩が固まる: '空いているので固まる',
      'できるブロック（オーバーワールド・ネザー・エンド、y=4 以下）': 'a:low',
      'できるブロック（オーバーワールド・ネザー・エンド、y=5）': 'minecraft:cobblestone',
      'できるブロック（オーバーワールド・ネザー・エンド、y=6）': 'a:one',
      'できるブロック（オーバーワールド・ネザー・エンド、y=7 以上）': 'minecraft:cobblestone',
      'できるブロック（x:moon、y=4 以下）': 'a:low',
      'できるブロック（x:moon、y=5）': 'a:far',
      'できるブロック（x:moon、y=6）': 'a:one',
      'できるブロック（x:moon、y=7 以上）': 'a:far',
    })
    const made = async (fx: BlueprintFixture, pos: readonly number[] = SPOT) => (await run(fx, pack)).at(pos)['できるブロック']
    expect(await made(waterGenerator(SOUL_SOIL))).toBe('a:soul')
    expect(await made(waterGenerator('minecraft:sand'))).toBe('a:sand')
    expect(await made(topGenerator('minecraft:sand'), [1, 2, 1])).toBe('a:top')
    expect(await made(topGenerator(), [1, 2, 1])).toBe('minecraft:stone')
    expect(await made(blockGenerator('minecraft:packed_ice', 'minecraft:glass'))).toBe('a:packed')
    expect(await made(blockGenerator(BLUE_ICE, BEDROCK))).toBe('a:basalt')
    expect(await made(blockGenerator(BLUE_ICE, SOUL_SOIL))).toBe('minecraft:basalt')
  })

  it('範囲の間は y=a〜b と書き、Mod の一覧で CobbleGen を見分ける', async () => {
    const r = await run(waterGenerator(), packOf(`{ cobbleGen: [{ id: 'a:a', weight: 1, maxY: 10, minY: 0 }] }`))
    expect(Object.keys(r.at(SPOT))).toContain('できるブロック（y=1〜9）')
    const top = await run(topGenerator(), packOf(`{ advanced: { 'minecraft:lava': { 'minecraft:water': { resultsFromTop: { '*': ${list('a:top')} } } } } }`))
    expect(top.at([1, 2, 1])['できるブロック']).toBe('a:top')
    const none: CalcModpack = { hasNamespace: () => true, config: async () => null, modIds: () => ['create'] }
    expect((await loadHardenRules(none)).modded).toBe(false)
  })

  it('[CG-DIMENSION] Ad Astra が入っていれば、水が消えるディメンションがあることを仮定に載せる', async () => {
    const pack = (names: readonly string[]): CalcModpack => ({ hasNamespace: (n) => names.includes(n), config: async () => null })
    const noted = async (names: readonly string[]) => (await run(waterGenerator(), pack(names))).notes.some((n) => n.includes('Ad Astra'))
    expect([await noted(['ad_astra']), await noted([])]).toEqual([true, false])
  })

  it('Doodads の portable_nether があれば、溶岩の流れ方が変わることを仮定に載せる', async () => {
    const noted = (r: { notes: readonly string[] }) => r.notes.some((n) => n.includes('portable_nether'))
    expect(noted(await run(waterGenerator().place([0, 0, 0], 'doodads:portable_nether')))).toBe(true)
    expect(noted(await run(waterGenerator()))).toBe(false)
  })

  it('[CG-ORDER] でたらめに並べた形も、ゲームで比べた結果と同じ', async () => {
    const rules = await loadHardenRules(null)
    const letters: Readonly<Record<string, string>> = { 'minecraft:lava': 'L', 'minecraft:water': 'w', 'minecraft:stone': 'S', 'minecraft:cobblestone': 'C', 'minecraft:obsidian': 'O', 'minecraft:basalt': 'B' }
    const seen = cobbleGenRigs(300).filter((r) => ['random-3', 'random-8', 'random-91', 'random-251', 'random-nether-34'].includes(r.id)).map((r) => `${r.id} ${expectedOf(r, rules).cells.map((c) => letters[c.results[0]!.id] ?? '.').join('').replace(/\.+/g, '.')}`)
    expect(seen).toMatchInlineSnapshot(`
      [
        "random-3 .wwOww.wwww.w.w.L.LL.ww.O.Owwww.C.L.L.L.wwww.C.L.O.L.w.LL.LLL.",
        "random-8 .w.ww.w.www.w.w.ww.w.w.ww.w.w.w.Owww.w.w.wwO.ww.w.w.L.",
        "random-91 .S.SO.w.wSS.wwwww.ww.ww.LL.LL.LL.wO.w.LL.L.",
        "random-251 .Swwww.ww.w.S.S.O.www.L.SO.S.LL.LB.Cw.L.L.L.L.L.w.LLL.LLL.L.w.",
        "random-nether-34 .wwO.ww.ww.LC.C.C.LL.ww.wwCL.CS.S.Bww.O.LLL.LL.OL.w.w.",
      ]
    `)
  })
})
