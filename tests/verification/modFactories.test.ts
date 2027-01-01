// Create Astral の Mod の、実際に使う規模の設計図のテストと書き出し（docs/verification.md「完了の基準」の条件 4）。
// 環境変数 MINECIRCUIT_MOD_FACTORIES_OUT（書き出すフォルダ。リポジトリの外）と MINECIRCUIT_MODPACK（Modpack のフォルダ）を渡したときだけ書き出す。
// MINECIRCUIT_MOD_FACTORIES_ONLY は、設計図の ID の正規表現。比べるのは scripts/gameCheck/astralGenerators.mjs
import { mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { BUILTIN_PLUGINS } from '../../src/calc/builtinPlugins'
import type { Blueprint } from '../../src/domain/blueprint'
import { inlineScriptRunner } from '../../src/io/modpack/kubejsScripts/runScripts'
import type { Modpack } from '../../src/io/modpack/modpack'
import { ModpackLoader } from '../../src/io/modpack/modpackLoader'
import { readRecipe } from '../../src/io/modpack/recipes'
import { ASTRAL_RECIPE, astralFactory, modFactories, SNAPSHOTS } from '../fixtures/createastral/modFactoryRigs'
import { TEST_RECIPE } from '../fixtures/extractinator/exRigs'
import { TEST_RECIPES } from '../fixtures/yttr/ytRigs'
import { TEST_RECIPES as VINERY_RECIPES } from '../fixtures/vinery/vnRigs'
import { factorySetup } from './modSuites'
import { NodeFileSource } from './nodeFileSource'

const OUT = process.env.MINECIRCUIT_MOD_FACTORIES_OUT ?? ''
const MODPACK_DIR = process.env.MINECIRCUIT_MODPACK ?? ''
const ONLY = new RegExp(process.env.MINECIRCUIT_MOD_FACTORIES_ONLY ?? '')
/** 試験台のワールドに足すレシピ */
const RECIPES = [TEST_RECIPE, ...TEST_RECIPES, ...VINERY_RECIPES, ASTRAL_RECIPE]

/** アプリの計算が出す値。位置と項目の名前から引く */
async function shown(bp: Blueprint, pack: Modpack): Promise<Map<string, string>> {
  const all = new Map<string, string>()
  for (const make of BUILTIN_PLUGINS) {
    const p = make()
    if (!p.supports(bp, pack) || p.id === 'create-stress') continue
    for (const q of (await p.run(bp, { pack, ports: [] })).probes ?? []) for (const v of q.values) all.set(`${q.pos.join()} ${v.label}`, String(v.value.value))
  }
  return all
}

/** 試験台だけのレシピを足した Modpack */
async function withRigRecipes(pack: Modpack): Promise<Modpack> {
  const book = await pack.recipeBook()
  const recipes = [...book.recipes, ...RECIPES.map((r) => readRecipe(r.id, r.json)!)]
  return new Proxy(pack, {
    get(target, key) {
      if (key === 'recipeBook') return () => Promise.resolve({ ...book, recipes })
      const value: unknown = Reflect.get(target, key)
      return typeof value === 'function' ? (value.bind(target) as unknown) : value
    },
  })
}

describe('実際に使う規模の設計図', () => {
  it.each([...modFactories(), astralFactory()].map((f) => [f.id, f] as const))('%s：計算がエラーを出さない', async (_id, f) => {
    const bp = f.build.toBlueprint()
    expect(bp.regions[0]!.offset).toEqual([0, 0, 0])
    for (const make of BUILTIN_PLUGINS) {
      const p = make()
      if (!p.supports(bp, null)) continue
      const { issues } = await p.run(bp, { pack: null, ports: [] })
      expect(issues.filter((i) => i.severity === 'error'), p.id).toEqual([])
    }
    for (const c of f.checks) for (const pos of 'total' in c ? c.total : [c.pos]) expect('block' in c || bp.get(pos) !== null, `${pos.join()}`).toBe(true)
  })
})

describe.skipIf(!OUT || !MODPACK_DIR)('実際に使う規模の設計図の書き出し', () => {
  it('アプリの値を確かめ、.nbt と期待値を書き出す', { timeout: 600_000 }, async () => {
    const pack = await withRigRecipes(await new ModpackLoader(new NodeFileSource(MODPACK_DIR), { scripts: inlineScriptRunner }).load())
    const factories = [...modFactories(await factorySetup(pack)), ...(pack.hasNamespace('astralgenerators') ? [astralFactory()] : [])].filter((f) => ONLY.test(f.id))
    rmSync(OUT, { recursive: true, force: true })
    mkdirSync(OUT, { recursive: true })
    for (const f of factories) {
      const values = await shown(f.build.toBlueprint(), pack)
      if (process.env.MINECIRCUIT_MOD_FACTORIES_PRINT) console.log([...values].map(([k, v]) => `${k} = ${v}`).join('\n'))
      // 高さで変わらない設定では、項目の名前に高さが付かない（CG-HEIGHT）
      for (const [pos, label, text] of f.shown) expect.soft(values.get(`${pos.join()} ${label}`) ?? values.get(`${pos.join()} ${label.replace(/（y=.*）$/, '')}`), `${f.id} ${pos.join()} ${label}`).toBe(text)
      writeFileSync(join(OUT, `${f.id}.nbt`), await f.build.toNbtBytes())
    }
    const rigs = factories.map((f) => ({ id: f.id, rules: ['条件 4'], size: f.build.toBlueprint().size, checks: f.checks }))
    writeFileSync(join(OUT, 'expected.json'), JSON.stringify({ rigs, snapshots: SNAPSHOTS, recipe: RECIPES.filter((r) => pack.hasNamespace(r.json.type.split(':')[0]!)) }))
  })
})
