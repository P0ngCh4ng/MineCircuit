// Extractinator の試験台のテストと書き出し（docs/extractinator.md「ゲームと比べる」）。
// 環境変数 MINECIRCUIT_EXTRACTINATOR_OUT（書き出すフォルダ。リポジトリの外）と MINECIRCUIT_MODPACK（Modpack のフォルダ）を渡したときだけ書き出す。
// 比べるのは scripts/gameCheck/astralGenerators.mjs（試験台の形が同じ）。
import { mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { inlineScriptRunner } from '../../src/io/modpack/kubejsScripts/runScripts'
import { ModpackLoader } from '../../src/io/modpack/modpackLoader'
import { extractinatorRigs, SNAPSHOTS, TEST_RECIPE } from '../fixtures/extractinator/exRigs'
import { NodeFileSource } from './nodeFileSource'

const OUT = process.env.MINECIRCUIT_EXTRACTINATOR_OUT ?? ''
const MODPACK_DIR = process.env.MINECIRCUIT_MODPACK ?? ''

describe('Extractinator の試験台', () => {
  it('ID が重ならず、どの試験台にも比べる値がある', () => {
    const rigs = extractinatorRigs({ recipes: [], itemTags: {}, scriptsChangeRecipes: false }, { hasNamespace: () => true })
    expect(new Set(rigs.map((r) => r.id)).size).toBe(rigs.length)
    expect(rigs.every((r) => r.checks.length > 0)).toBe(true)
  })
})

describe.skipIf(!OUT || !MODPACK_DIR)('Extractinator の試験台の書き出し', () => {
  it('.nbt と期待値を書き出す', { timeout: 600_000 }, async () => {
    const pack = await new ModpackLoader(new NodeFileSource(MODPACK_DIR), { scripts: inlineScriptRunner }).load()
    const rigs = extractinatorRigs(await pack.recipeBook(), pack)
    rmSync(OUT, { recursive: true, force: true })
    mkdirSync(OUT, { recursive: true })
    for (const r of rigs) writeFileSync(join(OUT, `${r.id}.nbt`), await r.build.toNbtBytes())
    const rows = rigs.map((r) => ({ id: r.id, rules: r.rules, size: r.build.toBlueprint().size, checks: r.checks }))
    writeFileSync(join(OUT, 'expected.json'), JSON.stringify({ rigs: rows, recipe: TEST_RECIPE, snapshots: SNAPSHOTS }), 'utf8')
  })
})
