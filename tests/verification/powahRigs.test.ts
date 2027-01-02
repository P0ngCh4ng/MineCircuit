// Powah の試験台のテストと書き出し（docs/powah.md「ゲームと比べる」）。
// 環境変数 MINECIRCUIT_POWAH_OUT（書き出すフォルダ。リポジトリの外）と MINECIRCUIT_MODPACK（サーバーのフォルダ）を渡したときだけ書き出す。
// 比べるのは scripts/gameCheck/astralGenerators.mjs（試験台の形が同じ）。
import { mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import type { CalcModpack } from '../../src/calc/calcPlugin'
import { PW_TIERS } from '../../src/calc/powah/pwBlocks'
import { loadPwValues, PW_CONFIG } from '../../src/calc/powah/pwValues'
import { inlineScriptRunner } from '../../src/io/modpack/kubejsScripts/runScripts'
import { ModpackLoader } from '../../src/io/modpack/modpackLoader'
import { PW_CATALOG } from '../fixtures/powah/pwBuild'
import { flowRigs, generatorRigs, orbRigs, plantRigs, randomRigs, recipeRigs, TEST_BOOK, TEST_RECIPES, type PwRig } from '../fixtures/powah/pwRigs'
import type { CatalogBlock } from './createBlockCatalog'
import { savedStateRigs } from './modStates'
import { NodeFileSource } from './nodeFileSource'
import { COMMANDS, powahChecks, SNAPSHOTS } from './powahExpected'

const OUT = process.env.MINECIRCUIT_POWAH_OUT ?? ''
const MODPACK_DIR = process.env.MINECIRCUIT_MODPACK ?? ''
const BLOCKS = PW_CATALOG as Record<string, CatalogBlock>
const rules = (): PwRig[] => [...generatorRigs(), ...flowRigs(), ...orbRigs()]
/** 何も動かない試験台を、状態を替える元にしない */
const IDLE = /^(fall|link|red|side|orb-empty|orb-few)|-(off|empty|wrong|nobody)/
const states = () => savedStateRigs(rules().filter((r) => !IDLE.test(r.id)), BLOCKS)

/** 初期値と違う設定。段の数は全部書く（足りないと、ゲームは全部を初期値に戻す） */
const row = (first: number): string => JSON.stringify(Object.fromEntries(PW_TIERS.map((t, i) => [t, Math.round(first * 2.3 ** i)])))
/** チャンネルは 1〜12 */
const CHANNELS = JSON.stringify(Object.fromEntries(PW_TIERS.map((t, i) => [t, i + 2])))
const rows = (fields: Readonly<Record<string, number>>): string => `{ ${Object.entries(fields).map(([k, v]) => `"${k}": ${row(v)}`).join(', ')} }`
const CHANGED = `{
  // 比べるための設定
  "general": { "energy_per_fuel_tick": 11, "energizing_range": 3, "energizing_energy_ratio": 2.5,
    "magmatic_fluids": { "minecraft:lava": 7000, "minecraft:water": 900 }, "coolant_fluids": { "minecraft:water": 4, "minecraft:lava": 2 },
    "heat_blocks": { "minecraft:magma_block": 1500, "minecraft:stone": 300 } },
  "generators": {
    "furnators": ${rows({ capacities: 50_000, transfer_rates: 90, generation_rates: 30 })},
    "magmators": ${rows({ capacities: 40_000, transfer_rates: 70, generation_rates: 25 })},
    "solar_panels": ${rows({ capacities: 30_000, transfer_rates: 60, generation_rates: 3 })},
    "thermo_generators": ${rows({ capacities: 35_000, transfer_rates: 99, generation_rates: 7 })},
    "reactors": ${rows({ capacities: 400_000, transfer_rates: 900, generation_rates: 333 })} },
  "devices": {
    "batteries": ${rows({ capacities: 2_000_000, transfer_rates: 3000 })},
    "cables": ${rows({ transfer_rates: 70 })},
    "energy_cells": ${rows({ capacities: 1_500_000, transfer_rates: 450 })},
    "ender_cells": ${rows({ transfer_rates: 150 }).replace(' }', `, "channels": ${CHANNELS} }`)},
    "ender_gates": ${rows({ transfer_rates: 77 }).replace(' }', `, "channels": ${CHANNELS} }`)},
    "hoppers": ${rows({ capacities: 1_200_000, transfer_rates: 800, charging_rates: 222 })},
    "player_transmitters": ${rows({ capacities: 1_300_000, transfer_rates: 700, charging_rates: 333 })},
    "dischargers": ${rows({ capacities: 1_400_000, transfer_rates: 600 })},
    "energizing_rods": ${rows({ capacities: 12_000, transfer_rates: 33 })} } }
`

describe('Powah の試験台', () => {
  it('ID が重ならず、どの試験台にも比べる値がある', async () => {
    const values = await loadPwValues(null)
    const rigs = [...rules(), ...randomRigs(10), ...plantRigs()]
    expect(new Set(rigs.map((r) => r.id)).size).toBe(rigs.length)
    expect(rigs.filter((r) => powahChecks(r, values, TEST_BOOK).length === 0).map((r) => r.id)).toEqual([])
  })

  it('計算するブロックの全部の状態を、規則の試験台から作れる', () => {
    expect(states().noTemplate).toEqual([])
  })
})

describe.skipIf(!OUT || !MODPACK_DIR)('Powah の試験台の書き出し', () => {
  it('.nbt と期待値を書き出す', { timeout: 600_000 }, async () => {
    const pack = await new ModpackLoader(new NodeFileSource(MODPACK_DIR), { scripts: inlineScriptRunner }).load()
    const full = await pack.recipeBook()
    const changed: CalcModpack = { hasNamespace: () => true, config: (path) => Promise.resolve(path === PW_CONFIG ? CHANGED : null) }
    const sets: readonly (readonly [string, readonly PwRig[], CalcModpack])[] = [
      ['rules', rules(), pack],
      ['random', randomRigs(200), pack],
      ['states', states().rigs, pack],
      ['recipes', recipeRigs(full), pack],
      ['plants', plantRigs(), pack],
      ['changed', [...rules().filter((r) => !r.crafts), ...randomRigs(40)], changed],
    ]
    for (const [name, rigs, config] of sets) {
      const values = await loadPwValues(config)
      const dir = join(OUT, name)
      rmSync(dir, { recursive: true, force: true })
      mkdirSync(dir, { recursive: true })
      if (name === 'changed') writeFileSync(join(dir, 'powah.json5'), CHANGED)
      const rows = []
      for (const r of rigs) {
        writeFileSync(join(dir, `${r.id}.nbt`), await r.fixture.toNbtBytes())
        const after = (r.replace ?? []).flatMap((pos) => [{ pos, block: 'minecraft:air' }, { pos, block: r.fixture.sortedBlocks().find((b) => b.pos.join() === pos.join())!.state.key }])
        rows.push({ id: r.id, rules: r.rules, size: r.fixture.toBlueprint().size, checks: powahChecks(r, values, name === 'recipes' ? full : TEST_BOOK), ...(after.length > 0 ? { after } : {}) })
      }
      writeFileSync(join(dir, 'expected.json'), JSON.stringify({ rigs: rows, snapshots: SNAPSHOTS, recipe: name === 'recipes' ? [] : TEST_RECIPES, commands: COMMANDS }), 'utf8')
      console.log(name, rigs.length, rows.reduce((n, r) => n + r.checks.length, 0), rows.filter((r) => r.checks.every((c) => 'change' in c && c.change === 0)).length)
    }
  })
})
