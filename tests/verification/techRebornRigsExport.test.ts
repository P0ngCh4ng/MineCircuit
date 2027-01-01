// TechReborn の試験台を書き出す（docs/techreborn.md「ゲームと比べる」）。
// 環境変数 MINECIRCUIT_TECHREBORN_OUT（書き出すフォルダ。リポジトリの外）と MINECIRCUIT_MODPACK（サーバーのフォルダ）を渡したときだけ書き出す。
// 比べるのは scripts/gameCheck/techReborn.mjs。
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { loadTrValues, trConfigPath } from '../../src/calc/techreborn/trValues'
import { formatSnbt } from '../../src/io/nbt/snbt'
import { inlineScriptRunner } from '../../src/io/modpack/kubejsScripts/runScripts'
import { ModpackLoader } from '../../src/io/modpack/modpackLoader'
import { fusionRigs, plantRigs, powerRigs, randomRigs, recipeRigs, shapeRigs, sunRigs, type TrRig } from '../fixtures/techreborn/trRigs'
import { UNCALCULATED_TABLES } from '../../src/calc/builtinPlugins'
import { uncalculatedReason } from '../../src/calc/uncalculated'
import type { CatalogBlock } from './createBlockCatalog'
import { PLAIN } from './modBlockReasons'
import { savedStateRigs } from './modStates'
import { NodeFileSource } from './nodeFileSource'
import { techRebornExpected } from './techRebornExpected'

const OUT = process.env.MINECIRCUIT_TECHREBORN_OUT ?? ''
const MODPACK_DIR = process.env.MINECIRCUIT_MODPACK ?? ''

/** 初期値と違う設定。変圧器の向き・発電機・機械・アップグレード */
const CHANGED: Readonly<Record<string, object>> = {
  misc: { general: { IC2TransformersStyle: { value: false } } },
  generators: { generator: { GeneratorEnergyOutput: { value: 14 }, GeneratorMaxOutput: { value: 20 }, GeneratorMaxEnergy: { value: 20_000 } }, solarPanelQuantum: { quantumDayRate: { value: 300 } } },
  machines: { compressor: { CompressorInput: { value: 20 }, CompressorMaxEnergy: { value: 3000 } }, electric_furnace: { ElectricFurnaceInput: { value: 128 } }, lesu: { LesuBaseOutput: { value: 50 } } },
  items: { upgrades: { overclocker_speed: { value: 0.1 }, overclocker_power: { value: 0.5 }, energy_storage: { value: 1000 } } },
}

/** ブロックの一覧（docs/verification.md「条件 1」） */
const BLOCKS = (JSON.parse(readFileSync(join(process.cwd(), 'tests', 'verification', 'blocks', 'techreborn-1.18.2.json'), 'utf8')) as { blocks: Record<string, CatalogBlock> }).blocks

const STATE_SOURCES = (): TrRig[] => [...powerRigs(), ...sunRigs(), ...fusionRigs(), ...shapeRigs()]

describe('TechReborn の試験台', () => {
  it('ID が重ならず、どの試験台にも電気のブロックがある', async () => {
    const values = await loadTrValues(null)
    const rigs = [...powerRigs(), ...randomRigs(3), ...sunRigs(), ...fusionRigs(), ...plantRigs()]
    expect(new Set(rigs.map((r) => r.id)).size).toBe(rigs.length)
    for (const r of rigs) expect(techRebornExpected(r, values, null).devices.length, r.id).toBeGreaterThan(0)
  })

  it('計算するブロックの全部の状態を、規則の試験台から作れる', () => {
    const { noTemplate } = savedStateRigs(STATE_SOURCES(), BLOCKS)
    const left = noTemplate.filter((id) => uncalculatedReason(UNCALCULATED_TABLES, 'techreborn', id.split(':')[1]!) === null && !(PLAIN['techreborn'] ?? []).some(([r]) => r.test(id.split(':')[1]!)))
    expect(left).toEqual([])
  })
})

describe.skipIf(!OUT || !MODPACK_DIR)('TechReborn の試験台の書き出し', () => {
  it('.nbt と期待値を書き出す', { timeout: 600_000 }, async () => {
    const pack = await new ModpackLoader(new NodeFileSource(MODPACK_DIR), { scripts: inlineScriptRunner }).load()
    const book = await pack.recipeBook()
    // 実物の Modpack では、その設定を使う。確かめるためのサーバーでは、初期値が書いてある
    const initial = pack
    const changed = { hasNamespace: () => true, config: async (path: string) => Object.entries(CHANGED).map(([f, v]) => (trConfigPath(f as 'misc') === path ? JSON.stringify(v) : null)).find((v) => v !== null) ?? null }
    const sets: [string, TrRig[], Parameters<typeof loadTrValues>[0]][] = [
      ['power', powerRigs(), initial],
      ['random', randomRigs(80), initial],
      ['changed', powerRigs(), changed],
      ['plants', plantRigs(), initial],
      ['shapes', shapeRigs(), initial],
      ['recipes', recipeRigs(book), initial],
      ['states', savedStateRigs(STATE_SOURCES(), BLOCKS).rigs, initial],
      ['fusion', [...sunRigs(), ...fusionRigs()], initial],
    ]
    for (const [name, rigs, config] of sets) {
      const values = await loadTrValues(config)
      const dir = join(OUT, name)
      rmSync(dir, { recursive: true, force: true })
      mkdirSync(dir, { recursive: true })
      if (name === 'changed') for (const [file, v] of Object.entries(CHANGED)) writeFileSync(join(dir, `${file}.json`), JSON.stringify(v))
      const rows = []
      for (const r of rigs) {
        const row = techRebornExpected(r, values, book)
        // ストラクチャーブロックは、プレイヤー検知器の所でエラーになって止まる。検知器だけは /setblock で置く（docs/techreborn.md「置き方の注意」）
        const bp = r.fixture.toBlueprint()
        const commands = row.devices.filter((d) => d.id === 'player_detector').map((d) => ({ pos: d.pos, block: `${bp.get(d.pos)!.key}${formatSnbt(bp.regions[0]!.blockEntityAt(...d.pos)!)}` }))
        for (const c of commands) r.fixture.remove(c.pos)
        writeFileSync(join(dir, `${r.id}.nbt`), await r.fixture.toNbtBytes())
        rows.push({ ...row, commands })
      }
      writeFileSync(join(dir, 'expected.json'), JSON.stringify(rows), 'utf8')
      console.log(name, rigs.length)
    }
  })
})
