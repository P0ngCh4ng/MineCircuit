// Create Mechanical Extruder の試験台のテストと書き出し（docs/create-mechanical-extruder.md「ゲームとの比べ方」）。
// 環境変数 MINECIRCUIT_EXTRUDER_OUT（書き出すフォルダ。リポジトリの外）と MINECIRCUIT_MODPACK（サーバーのフォルダ）を渡したときだけ書き出す。
// 比べるのは scripts/gameCheck/astralGenerators.mjs（試験台の形が同じ）。
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { loadExtruderConfig } from '../../src/calc/createextruder/extruder'
import { inlineScriptRunner } from '../../src/io/modpack/kubejsScripts/runScripts'
import { ModpackLoader } from '../../src/io/modpack/modpackLoader'
import { readRecipe, type RecipeBook } from '../../src/io/modpack/recipes'
import { extruderRigs, SNAPSHOTS, TEST_RECIPES } from '../fixtures/createextruder/extruderRigs'
import { stateCombinations, type CatalogBlock } from './createBlockCatalog'
import { NodeFileSource } from './nodeFileSource'

const OUT = process.env.MINECIRCUIT_EXTRUDER_OUT ?? ''
const MODPACK_DIR = process.env.MINECIRCUIT_MODPACK ?? ''
const added = TEST_RECIPES.map(({ id, json }) => readRecipe(id, json as Record<string, unknown>)!)

describe('Create Mechanical Extruder の試験台', () => {
  it('ID が重ならず、全部の状態のブロックがある', async () => {
    const book: RecipeBook = { recipes: added, itemTags: {}, scriptsChangeRecipes: false }
    const rigs = extruderRigs(book, await loadExtruderConfig(null))
    expect(new Set(rigs.map((r) => r.id)).size).toBe(rigs.length)
    const { blocks } = JSON.parse(readFileSync(join(process.cwd(), 'tests/verification/blocks/mods/create_mechanical_extruder-1.6.11.json'), 'utf8')) as { blocks: Record<string, CatalogBlock> }
    const placed = new Set(rigs.flatMap((r) => r.build.sortedBlocks().map((b) => b.state.key)))
    expect(Object.entries(blocks).flatMap(([id, b]) => stateCombinations(id, b).map((s) => s.key)).filter((k) => !placed.has(k))).toEqual([])
  })
})

describe.skipIf(!OUT || !MODPACK_DIR)('Create Mechanical Extruder の試験台の書き出し', () => {
  it('.nbt と期待値を書き出す', { timeout: 600_000 }, async () => {
    const pack = await new ModpackLoader(new NodeFileSource(MODPACK_DIR), { scripts: inlineScriptRunner }).load()
    const book = await pack.recipeBook()
    const rigs = extruderRigs({ ...book, recipes: [...book.recipes, ...added] }, await loadExtruderConfig(pack))
    rmSync(OUT, { recursive: true, force: true })
    mkdirSync(OUT, { recursive: true })
    for (const r of rigs) writeFileSync(join(OUT, `${r.id}.nbt`), await r.build.toNbtBytes())
    const rows = rigs.map((r) => ({ id: r.id, rules: r.rules, size: r.build.toBlueprint().size, checks: r.checks }))
    writeFileSync(join(OUT, 'expected.json'), JSON.stringify({ rigs: rows, recipe: TEST_RECIPES, snapshots: SNAPSHOTS }), 'utf8')
  })
})
