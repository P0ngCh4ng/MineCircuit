// Hephaestus の試験台のテストと書き出し（docs/hephaestus.md「ゲームと比べる」）。
// 環境変数 MINECIRCUIT_HEPHAESTUS_OUT（書き出すフォルダ。リポジトリの外）と MINECIRCUIT_MODPACK（Modpack のフォルダ）を渡したときだけ書き出す。
// 比べるのは scripts/gameCheck/astralGenerators.mjs（試験台の形が同じ）。
import { mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { HpRecipes } from '../../src/calc/hephaestus/hpRecipes'
import { loadHpValues } from '../../src/calc/hephaestus/hpValues'
import { inlineScriptRunner } from '../../src/io/modpack/kubejsScripts/runScripts'
import { ModpackLoader } from '../../src/io/modpack/modpackLoader'
import { hephaestusBook } from '../fixtures/hephaestus/hpBook'
import { hephaestusRigs, SNAPSHOTS } from '../fixtures/hephaestus/hpRigs'
import { NodeFileSource } from './nodeFileSource'

const OUT = process.env.MINECIRCUIT_HEPHAESTUS_OUT ?? ''
const MODPACK_DIR = process.env.MINECIRCUIT_MODPACK ?? ''

describe('Hephaestus の試験台', () => {
  it('ID が重ならず、どの試験台にも比べる値がある', async () => {
    const rigs = hephaestusRigs(new HpRecipes(hephaestusBook()), await loadHpValues(null))
    expect(new Set(rigs.map((r) => r.id)).size).toBe(rigs.length)
    for (const r of rigs) {
      expect(r.checks.length, r.id).toBeGreaterThan(0)
      expect(r.build.fx.toBlueprint().regions[0]!.offset, r.id).toEqual([0, 0, 0])
    }
  })
})

describe.skipIf(!OUT || !MODPACK_DIR)('Hephaestus の試験台の書き出し', () => {
  it('.nbt と期待値を書き出す', { timeout: 600_000 }, async () => {
    const pack = await new ModpackLoader(new NodeFileSource(MODPACK_DIR), { scripts: inlineScriptRunner }).load()
    const rigs = hephaestusRigs(new HpRecipes(await pack.recipeBook()), await loadHpValues(pack))
    rmSync(OUT, { recursive: true, force: true })
    mkdirSync(OUT, { recursive: true })
    for (const r of rigs) writeFileSync(join(OUT, `${r.id}.nbt`), await r.build.fx.toNbtBytes())
    const rows = rigs.map((r) => ({ id: r.id, rules: r.rules, size: r.build.fx.toBlueprint().size, checks: r.checks }))
    writeFileSync(join(OUT, 'expected.json'), JSON.stringify({ rigs: rows, snapshots: SNAPSHOTS, worldPaths: ['structure', 'last_fuel_tank'] }), 'utf8')
    console.log(rigs.length)
  })
})
