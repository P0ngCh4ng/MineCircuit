// 入れ物の Mod の試験台のテストと書き出し（docs/containers.md「ゲームと比べる」）。
// 環境変数 MINECIRCUIT_CONTAINERS_OUT（書き出すフォルダ。リポジトリの外）と MINECIRCUIT_MODPACK（Modpack のフォルダ）を渡したときだけ書き出す。
// MINECIRCUIT_CONTAINERS_ONLY（正規表現）を渡すと、ID の合う試験台だけを書き出す（入れていない Mod を除く）。
// 比べるのは scripts/gameCheck/astralGenerators.mjs（試験台の形が同じ）。
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { loadTableConfig } from '../../src/calc/containers/ctContainers'
import { containerRigs, SNAPSHOTS } from '../fixtures/containers/ctRigs'

const OUT = process.env.MINECIRCUIT_CONTAINERS_OUT ?? ''
const ONLY = new RegExp(process.env.MINECIRCUIT_CONTAINERS_ONLY ?? '')
const MODPACK_DIR = process.env.MINECIRCUIT_MODPACK ?? ''

describe('入れ物の Mod の試験台', () => {
  it('ID が重ならず、どの試験台にも比べる値がある', async () => {
    const rigs = containerRigs(await loadTableConfig(null))
    expect(new Set(rigs.map((r) => r.id)).size).toBe(rigs.length)
    expect(rigs.every((r) => r.checks.length > 0)).toBe(true)
  })
})

describe.skipIf(!OUT || !MODPACK_DIR)('入れ物の Mod の試験台の書き出し', () => {
  it('.nbt と期待値を書き出す', async () => {
    const config = (path: string) => Promise.resolve(existsSync(join(MODPACK_DIR, path)) ? readFileSync(join(MODPACK_DIR, path), 'utf8') : null)
    const rigs = containerRigs(await loadTableConfig({ hasNamespace: () => true, config })).filter((r) => ONLY.test(r.id))
    rmSync(OUT, { recursive: true, force: true })
    mkdirSync(OUT, { recursive: true })
    for (const r of rigs) writeFileSync(join(OUT, `${r.id}.nbt`), await r.build.toNbtBytes())
    const rows = rigs.map((r) => ({ id: r.id, rules: r.rules, size: r.build.toBlueprint().size, checks: r.checks }))
    writeFileSync(join(OUT, 'expected.json'), JSON.stringify({ rigs: rows, snapshots: SNAPSHOTS }), 'utf8')
  })
})
