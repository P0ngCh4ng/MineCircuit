// Create Astral の Mod の、ブロックの全部の状態の試験台（modStates.ts）のテストと書き出し。
// 環境変数 MINECIRCUIT_MOD_STATES_OUT（書き出すフォルダ。リポジトリの外）・MINECIRCUIT_MODPACK（検証用のサーバー）・
// MINECIRCUIT_MOD_STATES_ONLY（Mod の名前の正規表現）を渡すと書き出す。比べるのは scripts/gameCheck/astralGenerators.mjs。
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { loadAgValues } from '../../src/calc/astralgenerators/agValues'
import { BUILTIN_PLUGINS, UNCALCULATED_TABLES } from '../../src/calc/builtinPlugins'
import type { CalcModpack } from '../../src/calc/calcPlugin'
import { loadTableConfig } from '../../src/calc/containers/ctContainers'
import { loadCbConfig } from '../../src/calc/cookingforblockheads/cbBlocks'
import { loadDrawerConfig } from '../../src/calc/extendeddrawers/edNetwork'
import { HpRecipes } from '../../src/calc/hephaestus/hpRecipes'
import { loadHpValues } from '../../src/calc/hephaestus/hpValues'
import { UNCALCULATED_PLUGIN_ID, uncalculatedReason } from '../../src/calc/uncalculated'
import type { BlockState } from '../../src/domain/blockState'
import { directionVector, HORIZONTAL_DIRECTIONS } from '../../src/domain/direction'
import { addVec3, type Vec3 } from '../../src/domain/vec3'
import { ModpackLoader } from '../../src/io/modpack/modpackLoader'
import type { RecipeBook } from '../../src/io/modpack/recipes'
import { inlineScriptRunner } from '../../src/io/modpack/kubejsScripts/runScripts'
import * as ad from '../fixtures/adastra/asRigs'
import * as aa from '../fixtures/astraladditions/aaRigs'
import * as ag from '../fixtures/astralgenerators/agRigs'
import * as ct from '../fixtures/containers/ctRigs'
import * as cb from '../fixtures/cookingforblockheads/cbRigs'
import * as ed from '../fixtures/extendeddrawers/edRigs'
import * as ex from '../fixtures/extractinator/exRigs'
import * as fd from '../fixtures/farmersdelight/fdRigs'
import { hephaestusBook } from '../fixtures/hephaestus/hpBook'
import * as hp from '../fixtures/hephaestus/hpRigs'
import * as vn from '../fixtures/vinery/vnRigs'
import * as yt from '../fixtures/yttr/ytRigs'
import type { BlueprintFixture } from '../fixtures/blueprintFixture'
import type { CatalogBlock } from './createBlockCatalog'
import { PLAIN } from './modBlockReasons'
import { stateVariants, type CheckedRig } from './modStates'
import { NodeFileSource } from './nodeFileSource'

const OUT = process.env.MINECIRCUIT_MOD_STATES_OUT ?? ''
const MODPACK_DIR = process.env.MINECIRCUIT_MODPACK ?? ''
const ONLY = new RegExp(process.env.MINECIRCUIT_MOD_STATES_ONLY ?? '')
/** 試験台の ID の正規表現。1 つのサーバーに全部の Mod がないときに、分けて書き出す */
const RIGS = new RegExp(process.env.MINECIRCUIT_MOD_STATES_RIGS ?? '')

const EMPTY: RecipeBook = { recipes: [], itemTags: {}, scriptsChangeRecipes: false }
const packOf = (book: RecipeBook): CalcModpack => ({ hasNamespace: () => true, config: () => Promise.resolve(null), recipeBook: () => Promise.resolve(book) })
type Raw = { readonly id: string; readonly rules: readonly string[]; readonly build: unknown; readonly checks: readonly object[]; readonly links?: CheckedRig['links']; readonly after?: CheckedRig['after'] }
const flat = (rigs: readonly Raw[]): CheckedRig[] =>
  rigs.map((r) => ({ ...r, fixture: ('toBlueprint' in (r.build as object) ? r.build : (r.build as { fx: unknown }).fx) as CheckedRig['fixture'] }))

interface Suite {
  readonly name: string
  readonly namespaces: readonly string[]
  readonly snapshots: readonly number[]
  readonly book: RecipeBook
  readonly extra?: object
  rigs(pack: CalcModpack, book: RecipeBook): Promise<readonly Raw[]>
}

const SUITES: readonly Suite[] = [
  { name: 'astralgenerators', namespaces: ['astralgenerators'], snapshots: ag.SNAPSHOTS, book: EMPTY, extra: { recipe: ag.LOOP_RECIPE }, rigs: async (p, b) => ag.astralRigs(await loadAgValues(p), b) },
  { name: 'hephaestus', namespaces: ['tconstruct'], snapshots: hp.SNAPSHOTS, book: hephaestusBook(), extra: { worldPaths: ['structure', 'last_fuel_tank'] }, rigs: async (p, b) => hp.hephaestusRigs(new HpRecipes(b), await loadHpValues(p)) },
  { name: 'extractinator', namespaces: ['extractinator'], snapshots: ex.SNAPSHOTS, book: EMPTY, extra: { recipe: ex.TEST_RECIPE }, rigs: (p, b) => Promise.resolve(ex.extractinatorRigs(b, p)) },
  { name: 'extendeddrawers', namespaces: ['extended_drawers'], snapshots: ed.SNAPSHOTS, book: EMPTY, rigs: async (p) => ed.extendedDrawersRigs(await loadDrawerConfig(p)) },
  { name: 'containers', namespaces: ['reinfchest', 'packages', 'projecttable', 'trashcans', 'lootr', 'computercraft'], snapshots: ct.SNAPSHOTS, book: EMPTY, rigs: async (p) => ct.containerRigs(await loadTableConfig(p)) },
  { name: 'farmersdelight', namespaces: ['farmersdelight'], snapshots: fd.SNAPSHOTS, book: EMPTY, extra: { recipe: fd.TEST_RECIPES }, rigs: (p, b) => Promise.resolve(fd.farmersDelightRigs(b, p)) },
  { name: 'astraladditions', namespaces: ['astraladditions'], snapshots: aa.SNAPSHOTS, book: aa.TEST_BOOK, extra: { recipe: aa.TEST_RECIPES }, rigs: () => Promise.resolve(aa.astralAdditionsRigs()) },
  { name: 'yttr', namespaces: ['yttr'], snapshots: yt.SNAPSHOTS, book: yt.TEST_BOOK, extra: { recipe: yt.TEST_RECIPES }, rigs: () => Promise.resolve(yt.yttrRigs()) },
  { name: 'adastra', namespaces: ['ad_astra'], snapshots: ad.SNAPSHOTS, book: ad.TEST_BOOK, rigs: () => Promise.resolve(ad.adAstraRigs()) },
  { name: 'cooking', namespaces: ['cookingforblockheads'], snapshots: cb.SNAPSHOTS, book: cb.TEST_BOOK, rigs: async (p) => cb.cookingRigs(await loadCbConfig(p)) },
  { name: 'vinery', namespaces: ['vinery'], snapshots: vn.SNAPSHOTS, book: vn.TEST_BOOK, extra: { recipe: vn.TEST_RECIPES }, rigs: () => Promise.resolve([...vn.vineryRigs(), ...vn.randomRigs(60)]) },
]

const catalog = (namespace: string): Record<string, CatalogBlock> =>
  (JSON.parse(readFileSync(join(process.cwd(), 'tests', 'verification', 'blocks', 'mods', `${namespace}-1.18.2.json`), 'utf8')) as { blocks: Record<string, CatalogBlock> }).blocks

/** 生データを持たず、値を読めないブロック。つながりだけを cookingForBlockheadsRigs.test.ts の「台所」で、状態を変えながら比べる */
const KITCHEN = new Set(['cookingforblockheads:cooking_table', 'cookingforblockheads:sink'])

/** 比べないブロック：計算しないと画面に出るものと、計算が要らないもの（modBlockReasons.ts）、生データも口もないもの */
function skip(id: string, b: CatalogBlock, rigs: ReadonlySet<string>): boolean {
  const [namespace, name] = id.split(':') as [string, string]
  if (KITCHEN.has(id)) return true
  if (rigs.has(id)) return false
  return !(b.blockEntityId || b.ports) || uncalculatedReason(UNCALCULATED_TABLES, namespace, name) !== null || (PLAIN[namespace] ?? []).some(([r]) => r.test(name))
}

/** 水路の powered は、届く信号に合わせて変わる（HP-CHANNEL-SIGNAL）。流れない側の空きに、赤石のブロックを置く */
function keepSignal(fx: BlueprintFixture, pos: Vec3, state: BlockState): boolean {
  if (!/_channel$/.test(state.id.path) || state.properties.powered !== 'true') return true
  const used = new Set(fx.sortedBlocks().map((b) => b.pos.join()))
  const free = HORIZONTAL_DIRECTIONS.find((d) => state.properties[d] !== 'out' && !used.has(addVec3(pos, directionVector(d)).join()) && addVec3(pos, directionVector(d)).every((n) => n >= 0))
  if (free) fx.place(addVec3(pos, directionVector(free)), 'minecraft:redstone_block')
  return free !== undefined
}

/** 何も動かないのが、規則どおりの状態。ほかに、何も動かない試験台からしか作れない状態があってはいけない */
const STAYS: readonly RegExp[] = [
  // 赤石の信号で止まる
  /^farmersdelight:basket\[enabled=false.* ← basket-up-powered$/,
  /^ad_astra:oxygen_distributor\[.*powered=true\] ← air-redstone$/,
  // 手でだけ出し入れする
  /^cookingforblockheads:milk_jar\[.* ← milk-jar$/,
  /^vinery:(shelf|wine_\w+)\[.* ← shelf-/,
  // 火がついていない
  /^vinery:stove\[.*lit=false\] ← pot-time-kept$/,
  // 詰まっている。void_filter は、この版では動かない（YT-VOID-FILTER）
  /^yttr:chute\[mode=(levitate_)?clogged.* ← chute-up$/,
  /^yttr:void_filter\[.* ← void-filter$/,
]
/** テスト用の少ないレシピのときだけ、何も動かないもの。書き出すときは Modpack のレシピを使うので、動く */
const FEW_RECIPES: readonly RegExp[] = [/← (alloyer0|cast-none-needs|cut-hoe)$/]
const unexplained = (idle: readonly string[], ok: readonly RegExp[]): string[] => idle.filter((i) => !ok.some((r) => r.test(i)))

async function variantsOf(s: Suite, pack: CalcModpack, book: RecipeBook) {
  const rigs = flat(await s.rigs(pack, book))
  const used = new Set(rigs.flatMap((r) => r.fixture.sortedBlocks().map((x) => x.state.id.toString())))
  const blocks = Object.assign({}, ...s.namespaces.map(catalog)) as Record<string, CatalogBlock>
  const plugins = BUILTIN_PLUGINS.map((make) => make()).filter((p) => p.id !== UNCALCULATED_PLUGIN_ID && p.id !== 'create-stress')
  return { ...(await stateVariants(rigs, blocks, (id) => skip(id, blocks[id]!, used), plugins, pack, keepSignal)), sources: rigs }
}

describe('Create Astral の Mod の、全部の状態の試験台', () => {
  for (const s of SUITES) {
    it.skipIf(Boolean(OUT))(`${s.name}：計算の結果を変える状態は、規則の試験台にある`, { timeout: 120_000 }, async () => {
      const v = await variantsOf(s, packOf(s.book), s.book)
      expect({ noTemplate: v.noTemplate, changes: v.changes, idle: unexplained(v.idle, [...STAYS, ...FEW_RECIPES]) }).toEqual({ noTemplate: [], changes: [], idle: [] })
    })
  }
})

describe.skipIf(!OUT || !MODPACK_DIR)('全部の状態の試験台の書き出し', () => {
  for (const s of SUITES.filter((x) => ONLY.test(x.name))) {
    it(s.name, { timeout: 600_000 }, async () => {
      const pack = await new ModpackLoader(new NodeFileSource(MODPACK_DIR), { scripts: inlineScriptRunner }).load()
      const book = s.book === EMPTY || s.name === 'hephaestus' ? await pack.recipeBook() : s.book
      const calcPack: CalcModpack = { hasNamespace: (ns) => pack.hasNamespace(ns), config: (p) => pack.config(p), recipeBook: () => Promise.resolve(book) }
      const made = await variantsOf(s, calcPack, book)
      const rigs = made.rigs.filter((r) => RIGS.test(r.id))
      const dir = join(OUT, s.name)
      rmSync(dir, { recursive: true, force: true })
      mkdirSync(dir, { recursive: true })
      expect(unexplained(made.idle, STAYS)).toEqual([])
      for (const r of rigs) writeFileSync(join(dir, `${r.id}.nbt`), await r.fixture.toNbtBytes())
      const rows = rigs.map(({ fixture, ...r }) => ({ ...r, build: undefined, size: fixture.toBlueprint().size }))
      writeFileSync(join(dir, 'expected.json'), JSON.stringify({ rigs: rows, snapshots: s.snapshots, ...s.extra }), 'utf8')
    })
  }
})
