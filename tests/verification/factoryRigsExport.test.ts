// 実際に使う規模の設計図（tests/fixtures/create/factoryRigs.ts）を、アプリの読み込みと書き出しを通して .nbt にし、期待値を作る
// （docs/create-verification.md「実際に使う規模の設計図をゲームと比べる」）。
// そのままのものと、アプリで 90° 回したものの2つを書く。比べるのは scripts/gameCheck/run.mjs。
//
//   MINECIRCUIT_FACTORIES_OUT  書き出すフォルダ。渡したときだけ動く。リポジトリの外にする
//   MINECIRCUIT_MODPACK        サーバーのフォルダ。期待値をその設定とレシピで計算する
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { createBuiltinRegistry } from '../../src/calc/builtinPlugins'
import type { CalcModpack, CalcResult } from '../../src/calc/calcPlugin'
import { runCreateStress } from '../../src/calc/create/createStressPlugin'
import type { VirtualPort } from '../../src/calc/virtualPort'
import { transformPos, type BlockTransform } from '../../src/domain/blockTransform'
import { Blueprint } from '../../src/domain/blueprint'
import { addVec3 } from '../../src/domain/vec3'
import { EditHistory } from '../../src/edit/editHistory'
import { transformRegion } from '../../src/edit/regionTransform'
import { inlineScriptRunner } from '../../src/io/modpack/kubejsScripts/runScripts'
import { packLoader } from '../../src/io/modpack/loaderJar'
import { ModpackLoader } from '../../src/io/modpack/modpackLoader'
import { readBlueprint } from '../../src/io/readers/readBlueprint'
import { NbtBlueprintWriter } from '../../src/io/writers/nbtBlueprintWriter'
import type { BlueprintFixture } from '../fixtures/blueprintFixture'
import { forgeFluids } from '../fixtures/create/forgeFluids'
import { ADDON_FACTORY_RIGS, ADDON_RATE_RIGS, addonFactoryFiles } from '../fixtures/create/addonFactoryRigs'
import { FACTORY_RIGS, mixablePorts } from '../fixtures/create/factoryRigs'
import { JAM_RIGS, RATE_RIGS, SPOUT_RIGS } from '../fixtures/create/rateRigs'
import { RIG_PACK, rigPackFiles } from '../fixtures/create/rigRecipes'
import type { FactoryRig } from '../fixtures/create/lineParts'
import { ADDONS } from './addonCoverage'
import { factoryExpected } from './factoryExpected'
import { NodeFileSource } from './nodeFileSource'
import { isForgeServer, PACK_WORLD, withSaves, writeDataPack } from './testDataPack'

const OUT = process.env.MINECIRCUIT_FACTORIES_OUT ?? ''
const MODPACK_DIR = process.env.MINECIRCUIT_MODPACK ?? ''
const DATA_VERSION_1_21_1 = 3955
const DATA_VERSION_1_20_1 = 3465

/** 利用者が開いて書き出すのと同じく、.nbt を読み込んだ設計図にする */
async function open(f: FactoryRig, group?: string): Promise<{ bp: Blueprint; ports: readonly VirtualPort[] }> {
  return { bp: await readBlueprint(`${f.id}.nbt`, await shape(f.build(group)).toNbtBytes()), ports: f.ports }
}

/** 書き出す先のゲームの、生データの形にする。.nbt を書き出すときに決まる */
let shape = (fx: BlueprintFixture): BlueprintFixture => fx

/** 設計図の全部を、アプリの操作で 90° 回す */
async function turned(f: FactoryRig): Promise<{ bp: Blueprint; ports: readonly VirtualPort[] }> {
  const { bp, ports } = await open(f, '-turned')
  const t: BlockTransform = { translate: [0, 0, 0], quarterTurns: 1, mirror: 'none', pivot: [0, 0, 0] }
  const r = transformRegion(bp, { min: [0, 0, 0], max: [bp.size[0] - 1, bp.size[1] - 1, bp.size[2] - 1] }, t, {
    overwrite: false,
    states: (s, tr) => registry.transformState(s, tr),
    blockEntity: (...args) => registry.transformBlockEntity(...args),
  })
  if (!r.ok) throw new Error(r.reason)
  new EditHistory(bp).apply(r.command)
  const shift = r.command.relocation!.shift
  return { bp, ports: ports.map((p) => ({ ...p, pos: addVec3(transformPos(t, p.pos), shift) })) }
}

/** アプリが範囲を回すときと同じ規則（アドオンの規則つき） */
const registry = createBuiltinRegistry()

const calculate = (bp: Blueprint, pack: CalcModpack | null, ports: readonly VirtualPort[]) => runCreateStress(bp, { pack, ports: [...ports], mode: 'running' }, ADDONS)

describe('実際に使う規模の設計図', () => {
  it.each([...FACTORY_RIGS, ...ADDON_FACTORY_RIGS, ...ADDON_RATE_RIGS, ...RATE_RIGS, ...SPOUT_RIGS, ...JAM_RIGS])('$id：全部の機械が回る。90° 回しても、結果は同じ', async (f) => {
    const [plain, rotated] = [await open(f), await turned(f)]
    const [a, b] = [await calculate(plain.bp, null, plain.ports), await calculate(rotated.bp, null, rotated.ports)]
    expect(a.rotations!.filter((r) => r.rpm === 0 || r.overloaded).map((r) => r.pos)).toEqual([])
    const speeds = (r: CalcResult) => r.rotations!.map((x) => Math.abs(x.rpm)).sort((x, y) => x - y)
    expect(speeds(b)).toEqual(speeds(a))
    const lineOf = (r: CalcResult) => r.summary.find((s) => s.label === '生産ライン')?.value.value
    expect(lineOf(a)).toBeDefined()
    expect(lineOf(b)).toBe(lineOf(a))
  })

  it.skipIf(!OUT)('.nbt と期待値を書き出す', { timeout: 600_000 }, async () => {
    mkdirSync(OUT, { recursive: true })
    writeDataPack(OUT, RIG_PACK, { ...rigPackFiles(isForgeServer(MODPACK_DIR)), ...addonFactoryFiles() })
    const source = withSaves(new NodeFileSource(MODPACK_DIR), new NodeFileSource(OUT))
    const pack = await new ModpackLoader(source, { scripts: inlineScriptRunner, world: PACK_WORLD }).load()
    const modern = pack.mods.find((m) => m.modId === 'create')?.version?.startsWith('6.') ?? false
    // Create 6.0 の 1.20.1 は Forge だけ。NeoForge は 1.21.1
    const forge = packLoader(pack.mods) === 'forge'
    if (forge) shape = (fx) => fx.mapNbt(forgeFluids)
    const recipes = await pack.recipeBook()
    const expected: object[] = []
    for (const f of [...FACTORY_RIGS, ...(modern ? [] : [...ADDON_FACTORY_RIGS, ...ADDON_RATE_RIGS]), ...RATE_RIGS, ...SPOUT_RIGS, ...JAM_RIGS]) {
      for (const [suffix, make] of ![...FACTORY_RIGS, ...ADDON_FACTORY_RIGS].includes(f) ? ([['', open]] as const) : ([['', open], ['-turned', turned]] as const)) {
        const made = await make(f)
        const { bp } = made
        const ports = mixablePorts(made.ports, recipes)
        writeFileSync(join(OUT, `${f.id}${suffix}.nbt`), await new NbtBlueprintWriter().write(bp))
        // サーバーは読み込むときに自分の版の形へ直すので、計算もその版の規則で行う
        const own = modern ? new Blueprint(bp.name, bp.format, forge ? DATA_VERSION_1_20_1 : DATA_VERSION_1_21_1, bp.regions) : bp
        const result = await calculate(own, pack, ports)
        expected.push(factoryExpected(f, `${f.id}${suffix}`, own, result, ports, JAM_RIGS.includes(f)))
      }
    }
    writeFileSync(join(OUT, 'expected.json'), JSON.stringify(expected, null, 1))
  })
})
