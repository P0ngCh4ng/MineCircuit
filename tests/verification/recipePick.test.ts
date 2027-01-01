// 同じ材料のレシピが 2 つ以上あるときに、ゲームが使うレシピを比べる（HP-RECIPE-PICK・EX-PICK）。KubeJS のないサーバーで動かす。
// 環境変数 MINECIRCUIT_PICK_OUT（書き出すフォルダ。リポジトリの外）・MINECIRCUIT_MODPACK（サーバーのフォルダ）・MINECIRCUIT_PICK_KIND（hephaestus か extractinator）を渡したときだけ書き出す。
// 比べるのは scripts/gameCheck/astralGenerators.mjs。
import { mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { HpRecipes } from '../../src/calc/hephaestus/hpRecipes'
import { loadHpValues } from '../../src/calc/hephaestus/hpValues'
import { gameRecipeOrder } from '../../src/calc/recipeOrder'
import { inlineScriptRunner } from '../../src/io/modpack/kubejsScripts/runScripts'
import { ModpackLoader } from '../../src/io/modpack/modpackLoader'
import { blueprintFixture } from '../fixtures/blueprintFixture'
import { extractinator, SNAPSHOTS as EX_SNAPSHOTS } from '../fixtures/extractinator/exRigs'
import { hephaestusRigs, pickRigs, SNAPSHOTS as HP_SNAPSHOTS } from '../fixtures/hephaestus/hpRigs'
import { NodeFileSource } from './nodeFileSource'
import { PACK_WORLD, withSaves, writeDataPack } from './testDataPack'

const OUT = process.env.MINECIRCUIT_PICK_OUT ?? ''
const MODPACK_DIR = process.env.MINECIRCUIT_MODPACK ?? ''
const KIND = process.env.MINECIRCUIT_PICK_KIND ?? ''

const COLORS = ['white', 'orange', 'magenta', 'light_blue', 'yellow', 'lime', 'pink', 'gray', 'light_gray', 'cyan', 'purple', 'blue', 'brown', 'green', 'red', 'black']
const ITEMS = COLORS.flatMap((c) => ['concrete', 'carpet', 'candle'].map((k) => `minecraft:${c}_${k}`))
/** 1 つの材料に、レシピ 3 つ。できる物は、レシピごとに違う */
const FLUIDS = ['iron', 'gold', 'copper'].map((m) => `tconstruct:molten_${m}`)
const GEMS = ['diamond', 'emerald', 'coal'].map((m) => `minecraft:${m}`)
const RECIPES = ITEMS.flatMap((item, i) =>
  [0, 1, 2].map((k) => ({
    id: `rigs:${['b', 'zz', 'm'][k]}_${i * 37}`,
    json:
      KIND === 'hephaestus'
        ? { type: 'tconstruct:melting', ingredient: { item }, result: { fluid: FLUIDS[k], amount: 9000 }, temperature: 500, time: 40 }
        : { type: 'extractinator:extractinating', input: [{ item }], drops: [{ drop: GEMS[k], min_drop_count: 1, max_drop_count: 1 }] },
  })),
)

describe.skipIf(!OUT || !MODPACK_DIR)('同じ材料のレシピの試験台の書き出し', () => {
  it('.nbt と期待値を書き出す', { timeout: 600_000 }, async () => {
    rmSync(OUT, { recursive: true, force: true })
    mkdirSync(OUT, { recursive: true })
    writeDataPack(OUT, 'rigs', { 'pack.mcmeta': { pack: { pack_format: 9, description: 'MineCircuit' } }, ...Object.fromEntries(RECIPES.map((r) => [`data/rigs/recipes/${r.id.split(':')[1]}.json`, r.json])) })
    const source = withSaves(new NodeFileSource(MODPACK_DIR), new NodeFileSource(OUT))
    const pack = await new ModpackLoader(source, { scripts: inlineScriptRunner, world: PACK_WORLD }).load()
    const book = await pack.recipeBook()
    const write = async (rigs: readonly { id: string; rules: readonly string[]; checks: readonly object[]; fx: ReturnType<typeof blueprintFixture> }[], more: object): Promise<void> => {
      for (const r of rigs) writeFileSync(join(OUT, `${r.id}.nbt`), await r.fx.toNbtBytes())
      const rows = rigs.map(({ fx, ...r }) => ({ ...r, size: fx.toBlueprint().size }))
      writeFileSync(join(OUT, 'expected.json'), JSON.stringify({ rigs: rows, recipe: RECIPES, ...more }), 'utf8')
    }
    if (KIND === 'hephaestus') {
      const [recipes, values] = [new HpRecipes(book), await loadHpValues(pack)]
      const rigs = [...pickRigs(recipes, values, ITEMS), ...hephaestusRigs(recipes, values)]
      await write(rigs.map((r) => ({ id: r.id, rules: r.rules, checks: r.checks, fx: r.build.fx })), { snapshots: HP_SNAPSHOTS, worldPaths: ['structure', 'last_fuel_tank'] })
      return
    }
    const rigs = ITEMS.map((item, i) => {
      const order = gameRecipeOrder(book, book.recipes.filter((r) => r.loot?.input.items.includes(item)))
      expect([order.known, order.recipes.length], `${item} ${order.reason}`).toEqual([true, 3])
      return {
        id: `pick-${i}`,
        rules: ['EX-PICK'],
        fx: extractinator(blueprintFixture(), [0, 0, 0], { 0: [item, 64] }).place([0, 1, 0], 'minecraft:glass'),
        checks: [{ at: 1, pos: [0, 0, 0], path: 'Items[1].id', value: order.recipes[0]!.loot!.drops[0]!.items[0]! }],
      }
    })
    await write(rigs, { snapshots: EX_SNAPSHOTS })
  })
})
