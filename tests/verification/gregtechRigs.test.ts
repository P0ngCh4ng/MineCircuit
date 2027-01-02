// GregTech の試験台のテストと書き出し（docs/gregtech.md「ゲームと比べる」）。
// 環境変数 MINECIRCUIT_GREGTECH_OUT（書き出すフォルダ。リポジトリの外）と MINECIRCUIT_MODPACK（サーバーのフォルダ）を渡したときだけ書き出す。
// 比べるのは scripts/gameCheck/astralGenerators.mjs（試験台の形が同じ）。
import { mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { inlineScriptRunner } from '../../src/io/modpack/kubejsScripts/runScripts'
import { ModpackLoader } from '../../src/io/modpack/modpackLoader'
import type { RecipeBook } from '../../src/io/modpack/recipes'
import { ANY_BOOK, ANY_RECIPES, ampRigs, blastRigs, boxRigs, cableRigs, generatorRigs, heatRigs, machineRigs, outputRigs, pipeRigs, plantRigs, proofRigs, randomRigs, recipeRigs, stateRigs, steamRecipeRigs, steamRigs, TEST_BOOK, TEST_RECIPES, wireRigs, type GtRig } from '../fixtures/gregtech/gtRigs'
import { EARLY_SNAPSHOTS, gregtechChecks, RIG_HEIGHT, SNAPSHOTS } from './gregtechExpected'
import { NodeFileSource } from './nodeFileSource'

const OUT = process.env.MINECIRCUIT_GREGTECH_OUT ?? ''
const MODPACK_DIR = process.env.MINECIRCUIT_MODPACK ?? ''
const rules = (): GtRig[] => [...cableRigs(), ...boxRigs(), ...generatorRigs(), ...machineRigs(), ...outputRigs()]
/** 太陽光のボイラーが動くように、晴れた昼のままにする */
const DAY = ['gamerule doDaylightCycle false', 'gamerule doWeatherCycle false', 'weather clear', 'time set 6000'] as const
const early = (): GtRig[] => [...heatRigs(), ...ampRigs(), ...blastRigs()]

describe('GregTech の試験台', () => {
  // 組ごとに分ける。1 つにまとめると、網羅率を調べる CI で時間切れになる
  const groups: Readonly<Record<string, () => readonly GtRig[]>> = {
    cables: cableRigs, boxes: boxRigs, generators: generatorRigs, machines: machineRigs, outputs: outputRigs, heat: heatRigs, amps: ampRigs, blast: blastRigs,
    steam: steamRigs, wires: wireRigs, random: () => randomRigs(5), plants: plantRigs, pipes: pipeRigs, proofs: proofRigs,
  }

  it('ID が重ならない', { timeout: 60_000 }, () => {
    const ids = Object.values(groups).flatMap((g) => g().map((r) => r.id))
    expect(new Set(ids).size).toBe(ids.length)
  })

  it.each(Object.entries(groups))('どの試験台にも比べる値がある（%s）', { timeout: 60_000 }, (_, rigs) => {
    expect(rigs().filter((r) => gregtechChecks(r, TEST_BOOK, r.early ? EARLY_SNAPSHOTS : [20, 60, 100]).length === 0).map((r) => r.id)).toEqual([])
  })
})

describe.skipIf(!OUT || !MODPACK_DIR)('GregTech の試験台の書き出し', () => {
  it('.nbt と期待値を書き出す', { timeout: 900_000 }, async () => {
    const pack = await new ModpackLoader(new NodeFileSource(MODPACK_DIR), { scripts: inlineScriptRunner }).load()
    const full = await pack.recipeBook()
    // dumpRecipes を true にして起動していないと、レシピがない
    expect(full.recipes.filter((r) => r.tiered).length, 'gtceu/dumped にレシピがない').toBeGreaterThan(10_000)
    const many = [5, 60, 300]
    const sets: readonly (readonly [string, readonly GtRig[], (readonly number[])?, RecipeBook?, (readonly object[])?, (readonly string[])?])[] = [
      ['rules', rules()],
      ['early', early(), EARLY_SNAPSHOTS],
      ['wires', wireRigs()],
      ['random', randomRigs(300)],
      ['plants', plantRigs()],
      ['states', stateRigs(), many, ANY_BOOK, [...TEST_RECIPES, ...ANY_RECIPES], DAY],
      ['recipes', recipeRigs(full, 25), [5, 150, 700], full, []],
      ['steam', steamRigs(), SNAPSHOTS, TEST_BOOK, TEST_RECIPES, DAY],
      ['pipes', pipeRigs()],
      ['proofs', proofRigs(), [1260]],
      ['steam-recipes', steamRecipeRigs(full, 25), [5, 150, 700], full, []],
    ]
    for (const [name, rigs, snapshots = SNAPSHOTS, book = TEST_BOOK, recipe = TEST_RECIPES, commands = []] of sets) {
      const dir = join(OUT, name)
      rmSync(dir, { recursive: true, force: true })
      mkdirSync(dir, { recursive: true })
      const rows = []
      for (const r of rigs) {
        const checks = gregtechChecks(r, book, snapshots)
        // 中の物に合うレシピがいくつもある試験台は、比べられないので置かない
        if (checks.length === 0) continue
        writeFileSync(join(dir, `${r.id}.nbt`), await r.fixture.toNbtBytes())
        rows.push({ id: r.id, rules: r.rules, size: r.fixture.toBlueprint().size, checks })
      }
      writeFileSync(join(dir, 'expected.json'), JSON.stringify({ rigs: rows, snapshots, recipe, commands, y: RIG_HEIGHT, reload: true }), 'utf8')
      console.log(name, rows.length, rigs.length - rows.length, rows.reduce((n, r) => n + r.checks.length, 0))
    }
  })
})
