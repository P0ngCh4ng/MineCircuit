// Vinery の試験台のテストと書き出し（docs/vinery.md「ゲームと比べる」）。
// 環境変数 MINECIRCUIT_VINERY_OUT（書き出すフォルダ。リポジトリの外）を渡したときだけ書き出す。
// 比べるのは scripts/gameCheck/astralGenerators.mjs（試験台の形が同じ）。
import { mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { randomRigs, SNAPSHOTS, TEST_RECIPES, vineryRigs } from '../fixtures/vinery/vnRigs'

const OUT = process.env.MINECIRCUIT_VINERY_OUT ?? ''
const rigs = [...vineryRigs(), ...randomRigs(60)]

describe('Vinery の試験台', () => {
  it('ID が重ならず、どの試験台にも比べる値がある', () => {
    expect(new Set(rigs.map((r) => r.id)).size).toBe(rigs.length)
    expect(rigs.every((r) => r.checks.length > 0)).toBe(true)
  })

  it.skipIf(!OUT)('.nbt と期待値を書き出す', async () => {
    rmSync(OUT, { recursive: true, force: true })
    mkdirSync(OUT, { recursive: true })
    for (const r of rigs) writeFileSync(join(OUT, `${r.id}.nbt`), await r.build.toNbtBytes())
    const rows = rigs.map((r) => ({ id: r.id, rules: r.rules, size: r.build.toBlueprint().size, checks: r.checks }))
    writeFileSync(join(OUT, 'expected.json'), JSON.stringify({ rigs: rows, snapshots: SNAPSHOTS, recipe: TEST_RECIPES }), 'utf8')
  })
})
