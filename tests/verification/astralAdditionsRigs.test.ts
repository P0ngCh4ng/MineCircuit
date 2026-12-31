// Astral Additions の試験台のテストと書き出し（docs/astral-additions.md「ゲームと比べる」）。
// 環境変数 MINECIRCUIT_ASTRAL_ADDITIONS_OUT（書き出すフォルダ。リポジトリの外）と MINECIRCUIT_MODPACK（Modpack のフォルダ）を渡したときだけ書き出す。
// 比べるのは scripts/gameCheck/astralGenerators.mjs（試験台の形が同じ）。
import { mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { astralAdditionsRigs, SNAPSHOTS, TEST_RECIPES } from '../fixtures/astraladditions/aaRigs'

const OUT = process.env.MINECIRCUIT_ASTRAL_ADDITIONS_OUT ?? ''

describe("Astral Additions の試験台", () => {
  it('ID が重ならず、どの試験台にも比べる値がある', () => {
    const rigs = astralAdditionsRigs()
    expect(new Set(rigs.map((r) => r.id)).size).toBe(rigs.length)
    expect(rigs.every((r) => r.checks.length > 0)).toBe(true)
  })
})

describe.skipIf(!OUT)("Astral Additions の試験台の書き出し", () => {
  it('.nbt と期待値を書き出す', { timeout: 600_000 }, async () => {
    const rigs = astralAdditionsRigs()
    rmSync(OUT, { recursive: true, force: true })
    mkdirSync(OUT, { recursive: true })
    for (const r of rigs) writeFileSync(join(OUT, `${r.id}.nbt`), await r.build.toNbtBytes())
    const rows = rigs.map((r) => ({ id: r.id, rules: r.rules, size: r.build.toBlueprint().size, checks: r.checks }))
    writeFileSync(join(OUT, 'expected.json'), JSON.stringify({ rigs: rows, recipe: TEST_RECIPES, snapshots: SNAPSHOTS }), 'utf8')
  })
})
