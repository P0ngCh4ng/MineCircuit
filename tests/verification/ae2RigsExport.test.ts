// AE2 の試験台（tests/fixtures/ae2/ae2Rigs.ts）を書き出す（docs/ae2.md「ゲームと比べる」）。
// 環境変数 MINECIRCUIT_AE2_OUT（書き出すフォルダ。リポジトリの外）を渡したときだけ書き出す。<フォルダ>/default は初期の設定、<フォルダ>/changed は設定を変えた組。
// 比べるのは scripts/gameCheck/ae2.mjs。
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { loadAe2Values } from '../../src/calc/ae2/ae2Values'
import { ae2Rigs } from '../fixtures/ae2/ae2Rigs'
import { UNCALCULATED_TABLES } from '../../src/calc/builtinPlugins'
import { uncalculatedReason } from '../../src/calc/uncalculated'
import type { CatalogBlock } from './createBlockCatalog'
import { PLAIN } from './modBlockReasons'
import { savedStateRigs } from './modStates'
import { ae2Expected } from './ae2Expected'

/** 初期値と違う設定。チャンネルの倍率と、無線の消費 */
const CHANGED_CONFIG = JSON.stringify({ general: { channels: 'x2' }, wireless: { wirelessBaseCost: 5, wirelessCostMultiplier: 2 } })
const OUT = process.env.MINECIRCUIT_AE2_OUT ?? ''

/** ブロックの一覧（docs/verification.md「条件 1」） */
const BLOCKS = (JSON.parse(readFileSync(join(process.cwd(), 'tests', 'verification', 'blocks', 'ae2-fabric-1.18.2.json'), 'utf8')) as { blocks: Record<string, CatalogBlock> }).blocks

describe('AE2 の試験台', () => {
  it('ID が重ならず、どの試験台にも節がある', async () => {
    const values = await loadAe2Values(null)
    const rigs = ae2Rigs()
    expect(new Set(rigs.map((r) => r.id)).size).toBe(rigs.length)
    for (const r of rigs) expect(ae2Expected(r, values).nodes.length, r.id).toBeGreaterThan(0)
  })

  it('計算するブロックの全部の状態を、規則の試験台から作れる', () => {
    const { noTemplate } = savedStateRigs(ae2Rigs(), BLOCKS)
    const left = noTemplate.filter((id) => uncalculatedReason(UNCALCULATED_TABLES, 'ae2', id.split(':')[1]!) === null && !(PLAIN['ae2'] ?? []).some(([r]) => r.test(id.split(':')[1]!)))
    expect(left).toEqual([])
  })
})

describe.skipIf(!OUT)('AE2 の試験台の書き出し', () => {
  it.each([['default', null], ['changed', CHANGED_CONFIG], ['states', null]])('%s の .nbt と期待値を書き出す', { timeout: 120_000 }, async (name, config) => {
    const values = await loadAe2Values({ hasNamespace: () => true, config: async () => config })
    const dir = join(OUT, name)
    rmSync(dir, { recursive: true, force: true })
    mkdirSync(dir, { recursive: true })
    if (config) writeFileSync(join(dir, 'common.json'), config)
    const rows = []
    for (const rig of name === 'states' ? savedStateRigs(ae2Rigs(), BLOCKS).rigs : ae2Rigs()) {
      writeFileSync(join(dir, `${rig.id}.nbt`), await rig.fixture.toNbtBytes())
      rows.push(ae2Expected(rig, values))
    }
    writeFileSync(join(dir, 'expected.json'), JSON.stringify(rows), 'utf8')
  })
})
