// 確かめるスクリプトを当てはめたあとの、アプリのレシピの中身を書き出す（docs/create-verification.md「スクリプトのレシピをゲームと比べる」）。
// 環境変数を渡したときだけ動く。書き出し先はリポジトリの外にする。
//
//   MINECIRCUIT_SCRIPT_RECIPES_OUT  書き出すフォルダ。recipes.json と、サーバーに写す files/ を置く
//   MINECIRCUIT_MODPACK             Modpack のフォルダ。scripts/gameCheck/setup.mjs が用意したサーバーのフォルダ
//   MINECIRCUIT_OWN_SCRIPTS         1 のとき、確かめるスクリプトを使わず、Modpack 自身のスクリプトとデータパックを読む（files/ は書かない）
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { strToU8 } from 'fflate'
import { expect, it } from 'vitest'
import type { FileSource } from '../../src/io/fileSource'
import { inlineScriptRunner } from '../../src/io/modpack/kubejsScripts/runScripts'
import { ModpackLoader } from '../../src/io/modpack/modpackLoader'
import { RECIPE_TYPE_IDS, type CraftingIngredient, type ProcessingRecipe, type RecipeBook } from '../../src/io/modpack/recipes'
import { CHECK_DIRS, CHECK_WORLD, checkDataPacks } from '../fixtures/dataPacks'
import { checkScripts } from '../fixtures/kubejsScripts'
import { NodeFileSource } from './nodeFileSource'

const OUT = process.env.MINECIRCUIT_SCRIPT_RECIPES_OUT ?? ''
const MODPACK_DIR = process.env.MINECIRCUIT_MODPACK ?? ''
const OWN_SCRIPTS = process.env.MINECIRCUIT_OWN_SCRIPTS === '1'

/** スクリプトとデータパックのフォルダだけを、書き出し先から読む */
function withChecks(base: FileSource, checks: FileSource): FileSource {
  const of = (path: string) => (CHECK_DIRS.some((d) => path === d || path.startsWith(`${d}/`)) ? checks : base)
  return {
    list: async (dir) => (dir === '' ? [...new Set([...(await base.list(dir)), ...(await checks.list(dir)).filter((n) => n.endsWith('/'))])] : of(dir).list(dir)),
    read: (path) => of(path).read(path),
    stat: async (path) => (await of(path).stat?.(path)) ?? null,
  }
}

/** 材料1つ分を、受け付ける ID の一覧にする */
const expand = (ids: readonly string[], tags: readonly string[], byTag: Readonly<Record<string, readonly string[]>>) => [
  ...new Set([...ids, ...tags.flatMap((t) => byTag[t] ?? [])]),
]

function contents(r: ProcessingRecipe, book: RecipeBook): Record<string, unknown> {
  const item = (i: CraftingIngredient) => expand(i.items, i.tags, book.itemTags)
  return {
    id: r.id,
    type: r.type,
    ingredients: (r.ingredients ?? r.grid?.ingredients ?? []).map(item),
    time: r.duration,
    results: r.results.map(({ item: id, count, chance }) => ({ id, count, chance })),
    heat: r.heat ?? 'none',
    fluids: r.fluidIngredients?.map((f) => expand(f.fluids, f.fluidTags, book.fluidTags ?? {})),
    fluidAmount: r.fluidAmount,
    fluidResults: r.fluidResults ?? [],
    fluidResultAmount: r.fluidResultAmount,
    keepHeldItem: r.keepHeldItem ?? false,
    loops: r.loops,
    transitionalItem: r.transitionalItem,
    steps: r.sequence?.map((s) => s.type),
  }
}

/** Create のほかの種類（作業台・精錬・石切り・アドオンの機械・Custom Machinery）の中身。空きのマスは空の並び。物のないタグの材料があれば emptyTag */
function otherContents(r: ProcessingRecipe, book: RecipeBook): Record<string, unknown> {
  const item = (i: CraftingIngredient | null) => (i ? expand(i.items, i.tags, book.itemTags) : [])
  const rows = r.grid?.rows
  return {
    id: r.id,
    type: r.type,
    ingredients: rows ? rows.flat().map(item) : (r.grid?.ingredients ?? r.ingredients ?? (r.items.length + r.tags.length > 0 ? [{ items: r.items, tags: r.tags }] : [])).map(item),
    ...(rows ? { size: `${rows[0]!.length}x${rows.length}` } : {}),
    ...((rows?.flat() ?? r.grid?.ingredients ?? r.ingredients ?? []).some((i) => i && item(i).length === 0) ? { emptyTag: true } : {}),
    results: r.results.map(({ item: id, count, chance }) => ({ id, count, chance })),
    time: r.duration,
    fluids: r.fluidIngredients?.map((f) => expand(f.fluids, f.fluidTags, book.fluidTags ?? {})),
    fluidAmount: r.fluidAmount,
    fluidResults: r.fluidResults,
    energy: r.energy,
    ...(r.machine ? { machine: r.machine.id, priority: r.machine.priority, requirements: r.machine.requirements.map((q) => `${String(q.type)}@${String(q.mode ?? '')}`) } : {}),
  }
}

it.runIf(OUT !== '' && MODPACK_DIR !== '')('スクリプトを当てはめたレシピの中身を書き出す', { timeout: 600_000 }, async () => {
  const setup = JSON.parse(readFileSync(join(MODPACK_DIR, 'minecircuit-server.json'), 'utf8')) as { minecraft: string }
  const line = setup.minecraft === '1.18.2' ? '1802' : setup.minecraft === '1.20.1' ? '2001' : '2101'
  const files = join(OUT, 'files')
  rmSync(files, { recursive: true, force: true })
  if (OWN_SCRIPTS) mkdirSync(OUT, { recursive: true })
  const scripts = Object.entries(checkScripts(line)).map(([name, text]) => [`kubejs/server_scripts/${name}`, strToU8(text)] as const)
  for (const [path, bytes] of OWN_SCRIPTS ? [] : [...scripts, ...Object.entries(checkDataPacks(line))]) {
    mkdirSync(dirname(join(files, path)), { recursive: true })
    writeFileSync(join(files, path), bytes)
  }
  const base = new NodeFileSource(MODPACK_DIR)
  const source = OWN_SCRIPTS ? base : withChecks(base, new NodeFileSource(files))
  const pack = await new ModpackLoader(source, { scripts: inlineScriptRunner, ...(OWN_SCRIPTS ? {} : { world: CHECK_WORLD }) }).load()
  const book = await pack.recipeBook()
  expect(book.scripts?.files).toBeDefined()
  const isCreate = (r: ProcessingRecipe) => r.type.startsWith('create:') && r.type !== 'create:mechanical_crafting'
  const recipes = book.recipes.filter(isCreate).map((r) => contents(r, book))
  const others = book.recipes.filter((r) => !isCreate(r)).map((r) => otherContents(r, book))
  writeFileSync(join(OUT, 'recipes.json'), JSON.stringify({ summary: book.scripts, dataPacks: book.dataPacks, problems: pack.problems, mods: pack.namespaces, kinds: book.recipes.map((r) => [r.id, r.type]), readTypes: RECIPE_TYPE_IDS, recipes, others }, null, 1))
})
