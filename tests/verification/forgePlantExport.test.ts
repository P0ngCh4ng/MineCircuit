// Forge 1.20.1 の Mod（AE2・Mekanism・Powah・Industrial Foregoing）と Create を、1 つのワールドで自動で確かめるデータパックの書き出し
// （docs/verification.md「Forge 1.20.1 の Mod を 1 つのワールドで試す」）。区画は forgePlantParts.ts。
//   MINECIRCUIT_FORGE_PLANT_OUT  書き出すフォルダ。リポジトリの外。渡したときだけ書き出す
//   MINECIRCUIT_MODPACK          サーバーのフォルダ（scripts/gameCheck/forgePlantServer.json で用意したもの）
//   MINECIRCUIT_RIGS_OUT・MINECIRCUIT_FACTORIES_OUT  Create の期待値のフォルダ（plantExport.test.ts と同じ）
// サーバーで動かすのは scripts/gameCheck/plant.mjs
import { mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { addVec3, subVec3, type Vec3 } from '../../src/domain/vec3'
import { inlineScriptRunner } from '../../src/io/modpack/kubejsScripts/runScripts'
import type { Modpack } from '../../src/io/modpack/modpack'
import { ModpackLoader } from '../../src/io/modpack/modpackLoader'
import { NbtBlueprintWriter } from '../../src/io/writers/nbtBlueprintWriter'
import { buildPlant, createItems, type PlantItem } from '../fixtures/create/plant'
import { DATA_VERSION_1_20_1 } from '../fixtures/create/rigHelpers'
import { rigPackFiles as createRecipes } from '../fixtures/create/rigRecipes'
import { FORGE_SUITES, type ForgeSection, type ForgeSuite } from './forgePlantParts'
import { createChecks } from './plantChecks'
import { NodeFileSource } from './nodeFileSource'
import { FORGE_1_20_1_GAME, PLANT_AT, plantPackFiles } from './plantPack'
import { rigStage, type RigPart } from './rigPack'

const OUT = process.env.MINECIRCUIT_FORGE_PLANT_OUT ?? ''
const MODPACK_DIR = process.env.MINECIRCUIT_MODPACK ?? ''
const TITLE = 'Forge 1.20.1 の Mod を全部試す設計図'
/** 設計図は、1 辺 512 まで */
const ROW = 500
/** 高い所は気温が下がり、Mekanism の熱の値が変わる。試験台を比べた高さに置く */
const CORNER: Vec3 = [PLANT_AT[0], 60, PLANT_AT[2]]
const SHIFT = subVec3(CORNER, PLANT_AT)
/** 正午の晴れのまま止める */
const COMMANDS = ['gamerule doDaylightCycle false', 'time set 6000', 'weather clear']

const isVanillaOr = (s: ForgeSection, has: (ns: string) => boolean): boolean => [...new Set(s.build.sortedBlocks().map((b) => b.state.id.namespace))].every((ns) => ns === 'minecraft' || has(ns))

async function plant(pack: Modpack | null) {
  const made: (ForgeSection & { readonly suite: ForgeSuite; readonly depth: number })[] = []
  // 奥行きの近い区画を同じ列に並べて、広さを減らす
  for (const suite of FORGE_SUITES) made.push(...(await suite.sections(pack)).filter((s) => s.checks.length > 0 && isVanillaOr(s, (ns) => pack === null || pack.hasNamespace(ns))).map((s) => ({ ...s, suite, depth: s.build.toBlueprint().size[2] })).sort((a, b) => b.depth - a.depth))
  const create = createItems(DATA_VERSION_1_20_1, { forge: true, ownRecipes: true, namespaces: new Set(['minecraft', 'create']) })
    .map((item) => ({ ...item, group: 'create', depth: item.build().size[2] }))
    .sort((a, b) => b.depth - a.depth)
  const mods = made.map((s): PlantItem => ({ id: s.id, title: s.title, kind: 'mod', group: s.suite.name, ports: [], source: null, build: () => s.build.toBlueprint() }))
  const { bp, parts } = buildPlant([...mods, ...create], ROW, DATA_VERSION_1_20_1)
  const rigs = made.map((s, i): RigPart => ({ ...s, number: parts[i]!.number, origin: addVec3(parts[i]!.origin, SHIFT), size: parts[i]!.size, biome: s.suite.biome }))
  return { bp, made, rigs, parts, create: parts.slice(made.length), stage: rigStage(rigs, { commands: COMMANDS, corner: CORNER }) }
}

describe('Forge 1.20.1 の Mod を全部試す設計図', () => {
  it('全部の Mod の区画が入り、比べる位置は設計図の中にある', { timeout: 120_000 }, async () => {
    const { bp, parts, made, rigs, stage } = await plant(null)
    expect(new Set(parts.map((p) => p.id)).size).toBe(parts.length)
    for (const s of FORGE_SUITES) expect(made.some((m) => m.suite === s), s.name).toBe(true)
    const inside = (p: Vec3): boolean => p.every((v, k) => v >= 0 && v < bp.size[k]!)
    for (const r of rigs) for (const c of r.checks) for (const p of 'terms' in c ? c.terms.map((t) => t.pos) : 'total' in c ? c.total : 'onlyOne' in c ? c.onlyOne : [c.pos]) expect(inside(subVec3(addVec3(p, r.origin), SHIFT)), r.id).toBe(true)
    expect(Object.values(stage.files).join('\n')).not.toMatch(/undefined|NaN|e[+-]\d/)
  })
})

describe.skipIf(!OUT || !MODPACK_DIR)('Forge 1.20.1 の全部試す設計図の書き出し', () => {
  it('設計図と、自動で確かめるデータパックを書き出す', { timeout: 600_000 }, async () => {
    const pack = await new ModpackLoader(new NodeFileSource(MODPACK_DIR), { scripts: inlineScriptRunner }).load()
    const { bp, made, rigs, create, stage } = await plant(pack)
    const checks = createChecks(create.map((p) => ({ ...p, origin: addVec3(p.origin, SHIFT) })), [process.env.MINECIRCUIT_RIGS_OUT!, process.env.MINECIRCUIT_FACTORIES_OUT!], true)
    rmSync(OUT, { recursive: true, force: true })
    const write = (path: string, data: string | Uint8Array): void => {
      mkdirSync(dirname(join(OUT, path)), { recursive: true })
      writeFileSync(join(OUT, path), data)
    }
    const bytes = await new NbtBlueprintWriter().write(bp)
    write('plant.nbt', bytes)
    write('pack/data/minecircuit/structures/plant.nbt', bytes)
    for (const [path, json] of Object.entries(createRecipes(true))) write(`pack/${path}`, JSON.stringify(json))
    for (const s of FORGE_SUITES) {
      // レシピの名前は、Mod ごとに分ける
      for (const r of s.recipes) write(`pack/data/minecircuit/recipes/${s.name}/${r.id.split(':')[1]}.json`, JSON.stringify(r.json))
      for (const [tag, values] of Object.entries(s.tags ?? {})) write(`pack/data/${tag.split(':')[0]}/tags/items/${tag.split(':')[1]}.json`, JSON.stringify({ values }))
      for (const [name, data] of Object.entries((await s.world?.(made.filter((m) => m.suite === s))) ?? {})) write(`world/data/${name}`, Buffer.from(data, 'base64'))
    }
    const files = plantPackFiles(checks, bp.size, (pos) => String(bp.get(subVec3(pos, SHIFT))?.id), TITLE, FORGE_1_20_1_GAME, stage)
    for (const [path, text] of Object.entries(files)) write(`pack/${path}`, text)
    write('plant.json', JSON.stringify([...stage.checks, ...checks], null, 1))
    write('sections.json', JSON.stringify(rigs.map((r, i) => ({ number: r.number, id: r.id, checks: r.checks.length, rules: made[i]!.rules })), null, 1))
    const count = new Map<string, number>()
    for (const m of made) count.set(m.suite.name, (count.get(m.suite.name) ?? 0) + 1)
    write('counts.json', JSON.stringify({ sections: [...count, ['create', checks.length]], values: rigs.reduce((n, r) => n + r.checks.length, 0), size: bp.size }))
    expect(rigs.length).toBeGreaterThan(0)
  })
})
