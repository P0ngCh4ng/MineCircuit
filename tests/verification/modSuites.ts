// Create の外の Mod の、規則の試験台の組。全部の状態の試験台（modStates.test.ts）と、1 つにまとめた設計図（modPlantExport.test.ts）が使う。
import { loadAgValues } from '../../src/calc/astralgenerators/agValues'
import { loadAsValues } from '../../src/calc/adastra/asValues'
import type { CalcModpack } from '../../src/calc/calcPlugin'
import { loadTableConfig } from '../../src/calc/containers/ctContainers'
import { loadCbConfig } from '../../src/calc/cookingforblockheads/cbBlocks'
import { loadDrawerConfig } from '../../src/calc/extendeddrawers/edNetwork'
import { HpRecipes } from '../../src/calc/hephaestus/hpRecipes'
import { loadHpValues } from '../../src/calc/hephaestus/hpValues'
import type { Modpack } from '../../src/io/modpack/modpack'
import type { RecipeBook } from '../../src/io/modpack/recipes'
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
import type { FactorySetup } from '../fixtures/createastral/modFactoryRigs'
import type { CheckedRig } from './modStates'

/** 試験台が Modpack のレシピを使う */
const EMPTY: RecipeBook = { recipes: [], itemTags: {}, scriptsChangeRecipes: false }
export const packOf = (book: RecipeBook): CalcModpack => ({ hasNamespace: () => true, config: () => Promise.resolve(null), recipeBook: () => Promise.resolve(book) })
export type RawRig = { readonly id: string; readonly rules: readonly string[]; readonly build: unknown; readonly checks: readonly object[]; readonly links?: CheckedRig['links']; readonly after?: CheckedRig['after'] }
export const flat = (rigs: readonly RawRig[]): CheckedRig[] =>
  rigs.map((r) => ({ ...r, fixture: ('toBlueprint' in (r.build as object) ? r.build : (r.build as { fx: unknown }).fx) as CheckedRig['fixture'] }))

export interface ModSuite {
  readonly name: string
  readonly namespaces: readonly string[]
  readonly snapshots: readonly number[]
  readonly book: RecipeBook
  readonly extra?: object
  rigs(pack: CalcModpack, book: RecipeBook): Promise<readonly RawRig[]>
}

export const MOD_SUITES: readonly ModSuite[] = [
  { name: 'astralgenerators', namespaces: ['astralgenerators'], snapshots: ag.SNAPSHOTS, book: EMPTY, extra: { recipe: ag.LOOP_RECIPE }, rigs: async (p, b) => ag.astralRigs(await loadAgValues(p), b) },
  { name: 'hephaestus', namespaces: ['tconstruct'], snapshots: hp.SNAPSHOTS, book: hephaestusBook(), extra: { worldPaths: ['structure', 'last_fuel_tank'] }, rigs: async (p, b) => hp.hephaestusRigs(new HpRecipes(b), await loadHpValues(p)) },
  { name: 'extractinator', namespaces: ['extractinator'], snapshots: ex.SNAPSHOTS, book: EMPTY, extra: { recipe: ex.TEST_RECIPE }, rigs: (p, b) => Promise.resolve(ex.extractinatorRigs(b, p)) },
  { name: 'extendeddrawers', namespaces: ['extended_drawers'], snapshots: ed.SNAPSHOTS, book: EMPTY, rigs: async (p) => ed.extendedDrawersRigs(await loadDrawerConfig(p)) },
  { name: 'containers', namespaces: ['reinfchest', 'packages', 'projecttable', 'trashcans', 'lootr', 'computercraft'], snapshots: ct.SNAPSHOTS, book: EMPTY, rigs: async (p) => ct.containerRigs(await loadTableConfig(p)) },
  { name: 'farmersdelight', namespaces: ['farmersdelight'], snapshots: fd.SNAPSHOTS, book: EMPTY, extra: { recipe: fd.TEST_RECIPES }, rigs: (p, b) => Promise.resolve(fd.farmersDelightRigs(b, p)) },
  { name: 'astraladditions', namespaces: ['astraladditions'], snapshots: aa.SNAPSHOTS, book: aa.TEST_BOOK, extra: { recipe: aa.TEST_RECIPES }, rigs: () => Promise.resolve(aa.astralAdditionsRigs()) },
  { name: 'yttr', namespaces: ['yttr'], snapshots: yt.SNAPSHOTS, book: yt.TEST_BOOK, extra: { recipe: yt.TEST_RECIPES }, rigs: () => Promise.resolve(yt.yttrRigs()) },
  { name: 'adastra', namespaces: ['ad_astra'], snapshots: ad.SNAPSHOTS, book: ad.TEST_BOOK, rigs: async (p) => ad.adAstraRigs((await loadAsValues(p)).get) },
  { name: 'cooking', namespaces: ['cookingforblockheads'], snapshots: cb.SNAPSHOTS, book: cb.TEST_BOOK, rigs: async (p) => cb.cookingRigs(await loadCbConfig(p)) },
  { name: 'vinery', namespaces: ['vinery'], snapshots: vn.SNAPSHOTS, book: vn.TEST_BOOK, extra: { recipe: vn.TEST_RECIPES }, rigs: () => Promise.resolve([...vn.vineryRigs(), ...vn.randomRigs(60)]) },
]

/** 書き出すときのレシピ。試験台が自分のレシピだけを使う組は、それを使う */
export const bookFor = async (s: ModSuite, pack: { recipeBook(): Promise<RecipeBook> }): Promise<RecipeBook> => (s.book === EMPTY || s.name === 'hephaestus' ? pack.recipeBook() : s.book)

/** 実際に使う規模の設計図の、Modpack で変わるもの */
export async function factorySetup(pack: Modpack): Promise<FactorySetup> {
  const types = new Set((await pack.recipeBook()).recipes.map((r) => r.type))
  return { lithium: pack.modIds().includes('lithium'), as: (await loadAsValues(pack)).get, makes: (type) => types.has(type) }
}
