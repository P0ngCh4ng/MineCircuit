// Farmer's Delight の試験台のテストと書き出し（docs/farmers-delight.md「ゲームと比べる」）。
// 環境変数 MINECIRCUIT_FARMERS_DELIGHT_OUT（書き出すフォルダ。リポジトリの外）と MINECIRCUIT_MODPACK（Modpack のフォルダ）を渡したときだけ書き出す。
// 比べるのは scripts/gameCheck/astralGenerators.mjs（試験台の形が同じ）。
import { mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { FD_CONFIGS } from '../../src/calc/farmersdelight/fdBlocks'
import { inlineScriptRunner } from '../../src/io/modpack/kubejsScripts/runScripts'
import { ModpackLoader } from '../../src/io/modpack/modpackLoader'
import { farmersDelightRigs, SNAPSHOTS, TEST_RECIPES } from '../fixtures/farmersdelight/fdRigs'
import { NodeFileSource } from './nodeFileSource'

const OUT = process.env.MINECIRCUIT_FARMERS_DELIGHT_OUT ?? ''
const MODPACK_DIR = process.env.MINECIRCUIT_MODPACK ?? ''

describe("Farmer's Delight の試験台", () => {
  it.each(['1.2', '1.3'] as const)('ID が重ならず、どの試験台にも比べる値がある（%s）', (version) => {
    const rigs = farmersDelightRigs({ recipes: [], itemTags: {}, scriptsChangeRecipes: false }, { hasNamespace: () => true }, version)
    expect(new Set(rigs.map((r) => r.id)).size).toBe(rigs.length)
    expect(rigs.every((r) => r.checks.length > 0)).toBe(true)
  })
})

describe.skipIf(!OUT || !MODPACK_DIR)("Farmer's Delight の試験台の書き出し", () => {
  it('.nbt と期待値を書き出す', { timeout: 600_000 }, async () => {
    const pack = await new ModpackLoader(new NodeFileSource(MODPACK_DIR), { scripts: inlineScriptRunner }).load()
    const book = await pack.recipeBook()
    const version = book.order?.minecraft === '1.20.1' ? '1.3' : '1.2'
    const rigs = farmersDelightRigs(book, pack, version, await pack.config(FD_CONFIGS[version]))
    rmSync(OUT, { recursive: true, force: true })
    mkdirSync(OUT, { recursive: true })
    for (const r of rigs) writeFileSync(join(OUT, `${r.id}.nbt`), await r.build.toNbtBytes())
    const rows = rigs.map((r) => ({ id: r.id, rules: r.rules, size: r.build.toBlueprint().size, checks: r.checks }))
    writeFileSync(join(OUT, 'expected.json'), JSON.stringify({ rigs: rows, recipe: TEST_RECIPES, snapshots: SNAPSHOTS }), 'utf8')
  })
})
