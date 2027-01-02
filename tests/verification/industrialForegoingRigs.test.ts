// Industrial Foregoing の試験台のテストと書き出し（docs/industrial-foregoing.md「ゲームと比べる」）。
// 環境変数 MINECIRCUIT_IF_OUT（書き出すフォルダ。リポジトリの外）と MINECIRCUIT_MODPACK（サーバーのフォルダ）を渡したときだけ書き出す。
// 比べるのは scripts/gameCheck/astralGenerators.mjs（試験台の形が同じ）。
import { mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import type { CalcModpack } from '../../src/calc/calcPlugin'
import { ifBlock } from '../../src/calc/industrialforegoing/ifBlocks'
import { IF_CONFIGS, loadIfValues } from '../../src/calc/industrialforegoing/ifValues'
import type { RecipeBook } from '../../src/io/modpack/recipes'
import { inlineScriptRunner } from '../../src/io/modpack/kubejsScripts/runScripts'
import { ModpackLoader } from '../../src/io/modpack/modpackLoader'
import { state } from '../fixtures/blueprintFixture'
import { IF_CATALOG } from '../fixtures/industrialforegoing/ifBuild'
import { addonRigs, machineRigs, oreBaseRigs, plantRigs, powerRigs, randomRigs, recipeRigs, ruleRigs, stoneworkRigs, TEST_BOOK, TEST_RECIPES, TEST_TAGS, type IfRig } from '../fixtures/industrialforegoing/ifRigs'
import type { CatalogBlock } from './createBlockCatalog'
import { ifChecks, SNAPSHOTS } from './industrialForegoingExpected'
import { MkBuild } from '../fixtures/mekanism/mkBuild'
import { placeable, savedStateRigs } from './modStates'
import { NodeFileSource } from './nodeFileSource'

const OUT = process.env.MINECIRCUIT_IF_OUT ?? ''
const MODPACK_DIR = process.env.MINECIRCUIT_MODPACK ?? ''
/** 計算するブロックだけ */
const BLOCKS = Object.fromEntries(Object.entries(IF_CATALOG as Record<string, CatalogBlock>).filter(([id]) => ifBlock(state(id)) !== null))
/** 止まっている試験台を、状態を替える元にしない。向きで仕事の相手が変わる機械は、規則の試験台に全部の向きがある */
const states = () => savedStateRigs(ruleRigs().filter((r) => !/^(off|red|reactor-lack|reactor-other|share-up)/.test(r.id)), BLOCKS)

/** 設定の数を変えた組。電気と時間と容量を、初期値と違う数にする */
const change = (text: string): string =>
  text.replace(/^(\s*)(\w+) = (\d+)$/gm, (_all, space: string, key: string, v: string) => {
    const by = key === 'maxProgress' || key.startsWith('ticksFor') ? 0.63 : /^(powerPer|extraction)/.test(key) ? 1.3 : key === 'catalystModifier' ? 2 : 1.5
    return `${space}${key} = ${Math.round(Number(v) * by)}`
  })

/** Powah がない Modpack では、電気の元を Mekanism のクリエイティブのキューブに替える。どちらも、機械が受け取れるだけ出す。期待値は元の試験台から作る */
function cubePowered(r: IfRig): IfRig {
  const fixture = r.fixture.clone()
  const [cube] = new MkBuild().device([0, 0, 0], 'creative_energy_cube', { energy: 1e15, ejects: true, sides: { front: 4, left: 4, right: 4, back: 4, top: 4, bottom: 4 } }).fx.sortedBlocks()
  for (const { pos, state: s } of r.fixture.sortedBlocks()) if (s.id.toString() === 'powah:energy_cell_creative') fixture.place(pos, cube!.state, cube!.nbt!)
  return { ...r, fixture }
}

describe('Industrial Foregoing の試験台', () => {
  it('ID が重ならず、どの試験台にも比べる値がある', async () => {
    const values = await loadIfValues(null)
    const rigs = [...ruleRigs(), ...addonRigs(), ...plantRigs()]
    expect(new Set(rigs.map((r) => r.id)).size).toBe(rigs.length)
    expect(rigs.filter((r) => ifChecks(r, values, TEST_BOOK).length === 0).map((r) => r.id)).toEqual([])
  })

  it('計算するブロックの全部の状態を、規則の試験台から作れる', () => {
    expect(states().noTemplate).toEqual([])
  })
})

describe.skipIf(!OUT || !MODPACK_DIR)('Industrial Foregoing の試験台の書き出し', () => {
  it('.nbt と期待値を書き出す', { timeout: 600_000 }, async () => {
    const pack = await new ModpackLoader(new NodeFileSource(MODPACK_DIR), { scripts: inlineScriptRunner }).load()
    const full = await pack.recipeBook()
    const files = new Map(await Promise.all(Object.values(IF_CONFIGS).map(async (path) => [path, change((await pack.config(path))!)] as const)))
    const changed: CalcModpack = { hasNamespace: () => true, config: (path) => Promise.resolve(files.get(path) ?? null) }
    const sets: readonly (readonly [string, readonly IfRig[], CalcModpack, RecipeBook])[] = [
      ['rules', ruleRigs(), pack, TEST_BOOK],
      ['addons', addonRigs(), pack, TEST_BOOK],
      ['states', states().rigs, pack, TEST_BOOK],
      ['recipes', [...recipeRigs(full), ...stoneworkRigs(), ...oreBaseRigs()], pack, full],
      ['plants', [...plantRigs(), ...randomRigs(120)], pack, full],
      ['changed', [...machineRigs(), ...powerRigs().filter((r) => r.gains && !r.id.startsWith('gen-full'))], changed, TEST_BOOK],
    ]
    for (const [name, all, config, book] of sets) {
      const fits = new Map(placeable(pack.hasNamespace('powah') || !pack.hasNamespace('mekanism') ? all : all.map(cubePowered), pack).map((r) => [r.id, r.fixture]))
      const rigs = all.filter((r) => fits.has(r.id))
      const values = await loadIfValues(config)
      const dir = join(OUT, name)
      rmSync(dir, { recursive: true, force: true })
      mkdirSync(dir, { recursive: true })
      if (name === 'changed') for (const [path, text] of files) writeFileSync(join(dir, path.split('/').at(-1)!), text)
      const rows = []
      for (const r of rigs) {
        writeFileSync(join(dir, `${r.id}.nbt`), await fits.get(r.id)!.toNbtBytes())
        rows.push({ id: r.id, rules: r.rules, size: r.fixture.toBlueprint().size, checks: ifChecks(r, values, book), ...(r.entities ? { entities: true } : {}) })
      }
      writeFileSync(join(dir, 'expected.json'), JSON.stringify({ rigs: rows, snapshots: SNAPSHOTS, recipe: TEST_RECIPES, tags: TEST_TAGS, biome: 'minecraft:plains' }), 'utf8')
      console.log(name, rigs.length, rows.reduce((n, r) => n + r.checks.length, 0))
    }
  })
})
