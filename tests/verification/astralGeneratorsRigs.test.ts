// Astral Generators の試験台と、ゲームの値との比べ方のテスト。試験台の書き出しもする（docs/astral-generators.md「ゲームと比べる」）。
// 環境変数 MINECIRCUIT_ASTRAL_OUT（書き出すフォルダ。リポジトリの外）と MINECIRCUIT_MODPACK（Modpack のフォルダ）を渡したときだけ書き出す。
// 比べるのは scripts/gameCheck/astralGenerators.mjs。
import { mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
// @ts-expect-error 型のない .mjs（scripts/ は Node で直に動かす）
import { compareCheck, readValue, wanted } from '../../scripts/gameCheck/astralGeneratorsCompare.mjs'
import { loadAgValues } from '../../src/calc/astralgenerators/agValues'
import { inlineScriptRunner } from '../../src/io/modpack/kubejsScripts/runScripts'
import { ModpackLoader } from '../../src/io/modpack/modpackLoader'
import { readRecipe, type RecipeBook } from '../../src/io/modpack/recipes'
import { astralRigs, LOOP_RECIPE, SNAPSHOTS } from '../fixtures/astralgenerators/agRigs'
import { NodeFileSource } from './nodeFileSource'

const OUT = process.env.MINECIRCUIT_ASTRAL_OUT ?? ''
const MODPACK_DIR = process.env.MINECIRCUIT_MODPACK ?? ''

describe('Astral Generators の試験台', () => {
  it('ID が重ならず、どの試験台にも比べる値があり、位置に負の数がない', async () => {
    const book = { recipes: [readRecipe(LOOP_RECIPE.id, LOOP_RECIPE.json)!], itemTags: {} } as unknown as RecipeBook
    const rigs = astralRigs(await loadAgValues(null), book)
    expect(new Set(rigs.map((r) => r.id)).size).toBe(rigs.length)
    for (const r of rigs) {
      expect(r.checks.length, r.id).toBeGreaterThan(0)
      expect(r.build.fx.toBlueprint().regions[0]!.offset, r.id).toEqual([0, 0, 0])
    }
  })

  it('値を読み、変化・その時点の値・並び・1 か所だけの 4 つの比べ方で、違いを見つける', () => {
    expect(['600', '8L', '1b', '"a:b"'].map(readValue)).toEqual([600, 8, 1, 'a:b'])
    const pos = [0, 0, 0]
    const get = (values: Record<string, number>) => (t: number, p: number[], path: string) => values[`${t}${path}${p[0]}`] ?? null
    const run = (check: object, values: Record<string, number>): boolean => compareCheck(check, get(values), [3, 8]) === null
    const change = { from: 0, to: 1, pos, path: 'x', change: -5 }
    expect(wanted(change)).toEqual([[0, pos, 'x'], [1, pos, 'x']])
    expect([run(change, { '0x0': 9, '1x0': 4 }), run(change, { '0x0': 9, '1x0': 5 }), run({ ...change, within: 1 }, { '0x0': 9, '1x0': 5 }), run(change, {})]).toEqual([true, false, true, false])
    const at = { at: 1, pos, path: 'x', value: 4 }
    expect([run(at, { '1x0': 4 }), run(at, {}), run({ ...at, value: null }, {})]).toEqual([true, false, true])
    const track = { from: 0, to: 1, track: [0, 1, 2, 3, 4, 5, 6].map((n) => [n]), cells: [[pos, 'x']] }
    expect([run(track, { '0x0': 1, '1x0': 6 }), run(track, { '0x0': 1, '1x0': 5 }), run(track, { '0x0': 9, '1x0': 9 })]).toEqual([true, false, false])
    const one = { at: 0, onlyOne: [pos, [1, 0, 0]], path: 'x' }
    expect(wanted(one)).toHaveLength(2)
    expect([run(one, { '0x0': 1, '0x1': 0 }), run(one, { '0x0': 1, '0x1': 1 })]).toEqual([true, false])
  })
})

describe.skipIf(!OUT || !MODPACK_DIR)('Astral Generators の試験台の書き出し', () => {
  it('.nbt と期待値を書き出す', { timeout: 600_000 }, async () => {
    const pack = await new ModpackLoader(new NodeFileSource(MODPACK_DIR), { scripts: inlineScriptRunner }).load()
    const rigs = astralRigs(await loadAgValues(pack), await pack.recipeBook())
    rmSync(OUT, { recursive: true, force: true })
    mkdirSync(OUT, { recursive: true })
    for (const r of rigs) writeFileSync(join(OUT, `${r.id}.nbt`), await r.build.fx.toNbtBytes())
    const rows = rigs.map((r) => ({ id: r.id, rules: r.rules, size: r.build.fx.toBlueprint().size, links: r.links ?? [], checks: r.checks }))
    writeFileSync(join(OUT, 'expected.json'), JSON.stringify({ rigs: rows, recipe: LOOP_RECIPE, snapshots: SNAPSHOTS }), 'utf8')
    console.log(rigs.length)
  })
})
