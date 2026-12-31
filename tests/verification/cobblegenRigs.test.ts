// 溶岩が固まる所の試験台のテストと書き出し（docs/cobblegen.md「ゲームと比べる」）。
// 環境変数 MINECIRCUIT_COBBLEGEN_OUT（書き出すフォルダ。リポジトリの外）と MINECIRCUIT_MODPACK（Modpack のフォルダ）を渡したときだけ書き出す。
// CobbleGen を入れていないサーバーと比べるときは、MINECIRCUIT_COBBLEGEN_VANILLA=1 も渡す。
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { loadHardenRules } from '../../src/calc/cobblegen/cgConfig'
import { cobbleGenRigs, expectedOf } from '../fixtures/cobblegen/cgRigs'

const OUT = process.env.MINECIRCUIT_COBBLEGEN_OUT ?? ''
const MODPACK_DIR = process.env.MINECIRCUIT_MODPACK ?? ''
const MODDED = !process.env.MINECIRCUIT_COBBLEGEN_VANILLA

describe('溶岩が固まる所の試験台', () => {
  it('ID が重ならず、壊す試験台には、また固まるマスがある', async () => {
    const rigs = cobbleGenRigs(5)
    expect(new Set(rigs.map((r) => r.id)).size).toBe(rigs.length)
    const rules = await loadHardenRules(null)
    for (const r of rigs) expect(expectedOf(r, rules).again.length > 0, r.id).toBe(r.copies !== undefined)
  })
})

describe.skipIf(!OUT || !MODPACK_DIR)('溶岩が固まる所の試験台の書き出し', () => {
  it('.nbt と期待値を書き出す', async () => {
    const config = (path: string) => Promise.resolve(existsSync(join(MODPACK_DIR, path)) ? readFileSync(join(MODPACK_DIR, path), 'utf8') : null)
    const rules = await loadHardenRules(MODDED ? { hasNamespace: () => true, config } : null)
    rmSync(OUT, { recursive: true, force: true })
    mkdirSync(OUT, { recursive: true })
    const rows = []
    for (const r of cobbleGenRigs()) {
      writeFileSync(join(OUT, `${r.id}.nbt`), await r.build.toNbtBytes())
      rows.push({ id: r.id, rules: r.rules, size: r.build.toBlueprint().size, dimension: r.dimension, y: r.y, copies: r.copies ?? 1, ...expectedOf(r, rules) })
    }
    writeFileSync(join(OUT, 'expected.json'), JSON.stringify({ rigs: rows }), 'utf8')
  })
})
