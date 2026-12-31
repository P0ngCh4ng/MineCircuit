// Extended Drawers の試験台のテストと書き出し（docs/extended-drawers.md「ゲームと比べる」）。
// 環境変数 MINECIRCUIT_EXTENDED_DRAWERS_OUT（書き出すフォルダ。リポジトリの外）と MINECIRCUIT_MODPACK（Modpack のフォルダ）を渡したときだけ書き出す。
// 比べるのは scripts/gameCheck/astralGenerators.mjs（試験台の形が同じ）。
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { loadDrawerConfig } from '../../src/calc/extendeddrawers/edNetwork'
import { extendedDrawersRigs, SNAPSHOTS } from '../fixtures/extendeddrawers/edRigs'

const OUT = process.env.MINECIRCUIT_EXTENDED_DRAWERS_OUT ?? ''
const MODPACK_DIR = process.env.MINECIRCUIT_MODPACK ?? ''

describe('Extended Drawers の試験台', () => {
  it('ID が重ならず、どの試験台にも比べる値がある', async () => {
    const rigs = extendedDrawersRigs(await loadDrawerConfig(null))
    expect(new Set(rigs.map((r) => r.id)).size).toBe(rigs.length)
    expect(rigs.every((r) => r.checks.length > 0)).toBe(true)
  })
})

describe.skipIf(!OUT || !MODPACK_DIR)('Extended Drawers の試験台の書き出し', () => {
  it('.nbt と期待値を書き出す', async () => {
    const config = (path: string) => Promise.resolve(existsSync(join(MODPACK_DIR, path)) ? readFileSync(join(MODPACK_DIR, path), 'utf8') : null)
    const rigs = extendedDrawersRigs(await loadDrawerConfig({ hasNamespace: () => true, config }))
    rmSync(OUT, { recursive: true, force: true })
    mkdirSync(OUT, { recursive: true })
    for (const r of rigs) writeFileSync(join(OUT, `${r.id}.nbt`), await r.build.toNbtBytes())
    const rows = rigs.map((r) => ({ id: r.id, rules: r.rules, size: r.build.toBlueprint().size, checks: r.checks }))
    writeFileSync(join(OUT, 'expected.json'), JSON.stringify({ rigs: rows, snapshots: SNAPSHOTS }), 'utf8')
  })
})
