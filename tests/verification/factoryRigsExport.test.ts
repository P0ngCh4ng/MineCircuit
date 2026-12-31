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
import { addVec3, type Vec3 } from '../../src/domain/vec3'
import { EditHistory } from '../../src/edit/editHistory'
import { transformRegion } from '../../src/edit/regionTransform'
import { inlineScriptRunner } from '../../src/io/modpack/kubejsScripts/runScripts'
import { ModpackLoader } from '../../src/io/modpack/modpackLoader'
import { readBlueprint } from '../../src/io/readers/readBlueprint'
import { NbtBlueprintWriter } from '../../src/io/writers/nbtBlueprintWriter'
import { ADDON_FACTORY_RIGS, ADDON_RATE_RIGS, addonFactoryFiles } from '../fixtures/create/addonFactoryRigs'
import { FACTORY_RIGS, mixablePorts } from '../fixtures/create/factoryRigs'
import { JAM_RIGS, RATE_RIGS, SPOUT_RIGS } from '../fixtures/create/rateRigs'
import { RIG_PACK, rigPackFiles } from '../fixtures/create/rigRecipes'
import type { FactoryRig } from '../fixtures/create/lineParts'
import { ADDONS } from './addonCoverage'
import { expectedBlocks } from './expectedBlocks'
import { NodeFileSource } from './nodeFileSource'
import { PACK_WORLD, withSaves, writeDataPack } from './testDataPack'

const OUT = process.env.MINECIRCUIT_FACTORIES_OUT ?? ''
const MODPACK_DIR = process.env.MINECIRCUIT_MODPACK ?? ''
const DATA_VERSION_1_21_1 = 3955

/** 利用者が開いて書き出すのと同じく、.nbt を読み込んだ設計図にする */
async function open(f: FactoryRig, group?: string): Promise<{ bp: Blueprint; ports: readonly VirtualPort[] }> {
  return { bp: await readBlueprint(`${f.id}.nbt`, await f.build(group).toNbtBytes()), ports: f.ports }
}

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

/** チェストに届くと計算した物の、1分あたりの個数。batch は、1回にまとまって届く個数 */
function outputs(bp: Blueprint, result: CalcResult, inputs: readonly VirtualPort[]) {
  const chests: { pos: Vec3; rates: Record<string, number> }[] = []
  for (let y = 0; y < bp.size[1]; y++) {
    bp.forEachInLayer(y, (pos, state) => {
      if (String(state.id) !== 'minecraft:chest' || inputs.some((p) => p.pos.join() === pos.join())) return
      const rates: Record<string, number> = {}
      for (const m of result.itemMoves ?? []) if (m.to.join() === pos.join() && m.from.join() !== m.to.join()) rates[m.item] = (rates[m.item] ?? 0) + m.rate * 60
      chests.push({ pos: [...pos], rates })
    })
  }
  return chests
}

function burners(bp: Blueprint) {
  const out: { pos: Vec3; level: number }[] = []
  for (let y = 0; y < bp.size[1]; y++) {
    bp.forEachInLayer(y, (pos, state) => {
      const blaze = String(state.id) === 'create:blaze_burner' && state.properties.blaze
      if (blaze === 'kindled' || blaze === 'seething') out.push({ pos: [...pos], level: blaze === 'seething' ? 2 : 1 })
    })
  }
  return out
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
    writeDataPack(OUT, RIG_PACK, { ...rigPackFiles(), ...addonFactoryFiles() })
    const source = withSaves(new NodeFileSource(MODPACK_DIR), new NodeFileSource(OUT))
    const pack = await new ModpackLoader(source, { scripts: inlineScriptRunner, world: PACK_WORLD }).load()
    const modern = pack.mods.find((m) => m.modId === 'create')?.version?.startsWith('6.') ?? false
    const recipes = await pack.recipeBook()
    const expected: object[] = []
    for (const f of [...FACTORY_RIGS, ...(modern ? [] : [...ADDON_FACTORY_RIGS, ...ADDON_RATE_RIGS]), ...RATE_RIGS, ...SPOUT_RIGS, ...JAM_RIGS]) {
      for (const [suffix, make] of ![...FACTORY_RIGS, ...ADDON_FACTORY_RIGS].includes(f) ? ([['', open]] as const) : ([['', open], ['-turned', turned]] as const)) {
        const made = await make(f)
        const { bp } = made
        const ports = mixablePorts(made.ports, recipes)
        writeFileSync(join(OUT, `${f.id}${suffix}.nbt`), await new NbtBlueprintWriter().write(bp))
        // サーバーは読み込むときに自分の版の形へ直すので、計算もその版の規則で行う
        const own = modern ? new Blueprint(bp.name, bp.format, DATA_VERSION_1_21_1, bp.regions) : bp
        const result = await calculate(own, pack, ports)
        const ids = new Set<string>()
        for (let y = 0; y < bp.size[1]; y++) bp.forEachInLayer(y, (_, state) => ids.add(String(state.id)))
        expected.push({
          id: `${f.id}${suffix}`,
          title: f.title,
          size: bp.size,
          palette: [...ids].sort(),
          blocks: expectedBlocks(own, result),
          itemRuns: [],
          flow: {
            inputs: ports.map((p) => ({ pos: p.pos, item: p.items!.item! })),
            burners: burners(bp),
            outputs: outputs(own, result, ports).map((o) => ({ ...o, chance: f.chance, batch: f.batch, ...(JAM_RIGS.includes(f) && Object.keys(o.rates).length === 0 ? { none: true } : {}) })),
          },
        })
      }
    }
    writeFileSync(join(OUT, 'expected.json'), JSON.stringify(expected, null, 1))
  })
})
