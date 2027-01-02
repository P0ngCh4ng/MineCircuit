// Create の外の Mod を 1 枚にまとめた設計図（tests/fixtures/createastral/modPlant.ts）と、自動で確かめるデータパックの書き出し。
// 環境変数 MINECIRCUIT_MOD_PLANT_OUT（書き出すフォルダ。リポジトリの外）と MINECIRCUIT_MODPACK（Modpack のフォルダ）を渡したときだけ書き出す。
// Modpack にない Mod の区画は入れない。サーバーで動かすのは scripts/gameCheck/plant.mjs
import { mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { AssumptionLog } from '../../src/calc/assumptionLog'
import type { CalcModpack } from '../../src/calc/calcPlugin'
import { loadHardenRules } from '../../src/calc/cobblegen/cgConfig'
import { YT_CONFIG } from '../../src/calc/yttr/ytPlugin'
import { evaluateTr } from '../../src/calc/techreborn/trPower'
import { loadTrValues } from '../../src/calc/techreborn/trValues'
import type { Vec3 } from '../../src/domain/vec3'
import { inlineScriptRunner } from '../../src/io/modpack/kubejsScripts/runScripts'
import type { Modpack } from '../../src/io/modpack/modpack'
import { ModpackLoader } from '../../src/io/modpack/modpackLoader'
import { NbtBlueprintWriter } from '../../src/io/writers/nbtBlueprintWriter'
import type { BlueprintFixture } from '../fixtures/blueprintFixture'
import { cobbleGenRigs, expectedOf } from '../fixtures/cobblegen/cgRigs'
import { buildPlant } from '../fixtures/create/plant'
import { ASTRAL_RECIPE, astralFactory, modFactories, SNAPSHOTS, type FactorySetup } from '../fixtures/createastral/modFactoryRigs'
import { AE2_SNAPSHOTS, ae2Sections, perRule, TR_SNAPSHOTS, trChecks } from '../fixtures/createastral/modPlant'
import { TrBuild } from '../fixtures/techreborn/trBuild'
import { TR_PLANTS } from '../fixtures/techreborn/trPlants'
import type { CheckedRig } from './modStates'
import { bookFor, factorySetup, flat, MOD_SUITES, packOf } from './modSuites'
import { NodeFileSource } from './nodeFileSource'
import { PLANT_AT } from './plantPack'
import { rigPackFiles, type RigCheck, type RigPart } from './rigPack'

const OUT = process.env.MINECIRCUIT_MOD_PLANT_OUT ?? ''
const MODPACK_DIR = process.env.MINECIRCUIT_MODPACK ?? ''
const TITLE = 'Create Astral の Mod を全部試す設計図'
const ROW = 400

/** 規則ごとに選ぶ試験台の数 */
const PER_RULE: Readonly<Record<string, number>> = { yttr: 9, containers: 5, farmersdelight: 9, extractinator: 9 }
const DEFAULT_PER_RULE = 4
/** 溶岩が広がり終えるまでの tick */
const COBBLE_TICKS = 1200

const NAMES: Readonly<Record<string, string>> = {
  astralgenerators: 'Astral Generators',
  hephaestus: 'Hephaestus',
  extractinator: 'Extractinator',
  extendeddrawers: 'Extended Drawers',
  containers: '入れ物',
  farmersdelight: "Farmer's Delight",
  astraladditions: 'Astral Additions',
  yttr: 'Yttr',
  adastra: 'Ad Astra',
  cooking: 'Cooking for Blockheads',
  vinery: 'Vinery',
}

/** 1 回置いただけでは比べられないもの */
const UNSTABLE: readonly RegExp[] = [
  // 明るさの計算が、試験台の多いときに遅れる（docs/ad-astra.md）
  /^adastra-.*solar/,
  // 下向きの dopper は、動くとゲームが異常終了する（YT-DOPPER-DOWN）
  /^yttr-.*dopper-down/,
  // データパックは tick の始めに置くので、Lootr が置き換える前に、下のホッパーがチェストの中身を開ける
  /^containers-lootr-convert-/,
]

/** 鋳造台の冷える時間は、データパックが tick の始めに置くので、試験台より 1 tick 遅れて始まる */
const loose = (c: RigCheck): RigCheck => ('value' in c && typeof c.value === 'number' && c.path === 'timer' && c.value > 0 ? { ...c, value: c.value, within: 1 } : c)

/** 遊ぶ Modpack の設定・レシピ・Lithium で、試験台の期待値と違う動きになるもの。アプリは、どれも画面で知らせる */
function changed(id: string, { lithium, makes }: FactorySetup, off: readonly string[]): boolean {
  if (/^(press-|next-run$)/.test(id)) return !makes('ad_astra:compressing')
  if (/^refine-/.test(id)) return !makes('ad_astra:fuel_conversion')
  if (/^fill-(fire|void)/.test(id)) return off.some((k) => id.startsWith(`fill-${k}`))
  return lithium && /^(pot-sides|(flopper|dopper)-(north|south|east|west))$/.test(id)
}

interface Section extends Omit<RigPart, 'number' | 'origin'> {
  readonly build: BlueprintFixture
}

type Recipe = { readonly id: string; readonly json: { readonly type: string } }

async function sections(pack: Modpack | null): Promise<{ readonly list: readonly Section[]; readonly recipes: readonly Recipe[] }> {
  const has = (...ns: readonly string[]): boolean => pack === null || ns.every((n) => pack.hasNamespace(n))
  const recipes = new Map<string, Recipe>([[ASTRAL_RECIPE.id, ASTRAL_RECIPE]])
  const list: Section[] = []
  const inPack = (fx: BlueprintFixture): boolean => has(...new Set(fx.sortedBlocks().map((b) => b.state.id.namespace).filter((n) => n !== 'minecraft')))

  const setup = pack ? await factorySetup(pack) : null
  for (const f of [...modFactories(setup ?? {}), astralFactory()]) list.push({ id: `mods-${f.id}`, title: f.title, build: f.build, snapshots: SNAPSHOTS, checks: f.checks })
  list.push(...ae2Sections().map((s): Section => ({ ...s, id: `ae2-${s.id}`, snapshots: AE2_SNAPSHOTS })))
  const values = await loadTrValues(pack)
  const book = pack && has('techreborn') ? await pack.recipeBook() : null
  for (const p of TR_PLANTS) {
    const b = new TrBuild()
    p.build(b)
    const build = b.done()
    const { devices, supply, received } = evaluateTr({ bp: build.toBlueprint(), values, book, mode: 'saved', log: new AssumptionLog(), given: new Map() })
    // 蓄電機の電気で足りる機械は、止まらない
    const machines = devices.filter((d) => d.kind === 'machine').map((d) => ({ ...d, reach: supply.get(d) === 'battery' ? d.use : (received.get(d) ?? 0) }))
    list.push({ id: `techreborn-${p.id}`, title: `TechReborn：${p.title}`, build, snapshots: TR_SNAPSHOTS, checks: trChecks(machines) })
  }

  const css = (await pack?.config(YT_CONFIG)) ?? ''
  const off = (['fire', 'void'] as const).filter((k) => new RegExp(`allow-${k}:\\s*off`).test(css))
  for (const s of MOD_SUITES) {
    if (pack && !s.namespaces.some((n) => pack.hasNamespace(n))) continue
    const own = pack ? await bookFor(s, pack) : s.book
    const calcPack: CalcModpack = pack ? { hasNamespace: (ns) => pack.hasNamespace(ns), config: (p) => pack.config(p), recipeBook: () => Promise.resolve(own) } : packOf(own)
    const extra = s.extra as { readonly recipe?: Recipe | readonly Recipe[]; readonly worldPaths?: readonly string[] } | undefined
    for (const r of [extra?.recipe ?? []].flat() as readonly Recipe[]) recipes.set(r.id, r)
    const rigs = flat(await s.rigs(calcPack, own)).filter((r) => !(setup && changed(r.id, setup, off)) && !(r as { entities?: true }).entities && r.checks.some((c) => !('track' in c)))
    for (const r of perRule(rigs as readonly CheckedRig[], PER_RULE[s.name] ?? DEFAULT_PER_RULE)) {
      list.push({
        id: `${s.name}-${r.id}`,
        title: `${NAMES[s.name]}：${r.id}`,
        build: r.fixture,
        snapshots: s.snapshots,
        checks: (r.checks.filter((c) => !('track' in c)) as unknown as readonly RigCheck[]).map(loose),
        ...(extra?.worldPaths ? { worldPaths: extra.worldPaths } : {}),
        ...(r.links ? { links: r.links as unknown as NonNullable<RigPart['links']> } : {}),
        ...(r.after ? { after: r.after } : {}),
      })
    }
  }

  const harden = await loadHardenRules(pack)
  for (const r of cobbleGenRigs(30).filter((x) => x.dimension === 'minecraft:overworld' && !x.copies && !x.id.startsWith('height'))) {
    // 割合で決まるマスは、1 回では比べられない
    const cells = expectedOf({ ...r, y: PLANT_AT[1] }, harden).cells.filter((c) => c.results.length === 1)
    list.push({ id: `cobblegen-${r.id}`, title: `溶岩が固まる所：${r.id}`, build: r.build, snapshots: [COBBLE_TICKS], checks: cells.map((c) => ({ at: 0, pos: c.pos, block: c.results[0]!.id })) })
  }
  const usable = list.filter((s) => inPack(s.build) && s.checks.length > 0 && !UNSTABLE.some((u) => u.test(s.id)))
  return { list: usable, recipes: [...recipes.values()].filter((r) => has(r.json.type.split(':')[0]!) || r.json.type.startsWith('minecraft:')) }
}

/** 区画を並べた設計図と、データパック */
async function plant(pack: Modpack | null) {
  const { list, recipes } = await sections(pack)
  const { bp, parts } = buildPlant(list.map((s) => ({ id: s.id, title: s.title, kind: 'mod' as const, ports: [], source: null, build: () => s.build.toBlueprint() })), ROW)
  const rigs = parts.map((p, i): RigPart => ({ ...list[i]!, number: p.number, origin: p.origin }))
  return { bp, recipes, rigs, ...rigPackFiles(rigs, bp.size, TITLE) }
}

describe('Create Astral の Mod を全部試す設計図', () => {
  it('全部の区画が入り、比べる位置は設計図の中にある', { timeout: 120_000 }, async () => {
    const { bp, rigs, files } = await plant(null)
    expect(new Set(rigs.map((r) => r.id)).size).toBe(rigs.length)
    for (const name of [...Object.keys(NAMES), 'mods', 'ae2', 'cobblegen']) expect(rigs.some((r) => r.id.startsWith(`${name}-`)), name).toBe(true)
    const inside = (p: Vec3): boolean => p.every((v, k) => v >= 0 && v < bp.size[k]!)
    for (const r of rigs) for (const c of r.checks) for (const p of 'total' in c ? c.total : 'onlyOne' in c ? c.onlyOne : 'terms' in c ? c.terms.map((t) => t.pos) : [c.pos]) expect(inside(p), r.id).toBe(true)
    expect(Object.values(files).join('\n')).not.toMatch(/undefined|NaN/)
  })
})

describe.skipIf(!OUT || !MODPACK_DIR)('全部試す設計図の書き出し', () => {
  it('設計図と、自動で確かめるデータパックを書き出す', { timeout: 600_000 }, async () => {
    const pack = await new ModpackLoader(new NodeFileSource(MODPACK_DIR), { scripts: inlineScriptRunner }).load()
    const { bp, recipes, rigs, files, checks } = await plant(pack)
    rmSync(OUT, { recursive: true, force: true })
    const write = (path: string, data: string | Uint8Array): void => {
      mkdirSync(dirname(join(OUT, path)), { recursive: true })
      writeFileSync(join(OUT, path), data)
    }
    const bytes = await new NbtBlueprintWriter().write(bp)
    write('plant.nbt', bytes)
    write('pack/data/minecircuit/structures/plant.nbt', bytes)
    for (const r of recipes) write(`pack/data/${r.id.split(':')[0]}/recipes/${r.id.split(':')[1]}.json`, JSON.stringify(r.json))
    for (const [path, text] of Object.entries(files)) write(`pack/${path}`, text)
    write('plant.json', JSON.stringify(checks, null, 1))
    write('sections.json', JSON.stringify(rigs.map((r) => ({ number: r.number, id: r.id, title: r.title, checks: r.checks.length, origin: r.origin })), null, 1))
    expect(rigs.length).toBeGreaterThan(0)
  })
})
