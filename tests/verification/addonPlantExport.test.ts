// アドオンの全部を試せる1つの設計図（tests/fixtures/create/addonPlant.ts）を確かめ、データパックにして書き出す
// （docs/create-verification.md「1つの設計図で全部を試す」）。
//
//   MINECIRCUIT_ADDON_PLANT_OUT  書き出すフォルダ。渡したときだけ動く。リポジトリの外にする。pack/ の中身を zip にすると、データパックになる
//   MINECIRCUIT_MODPACK          渡す相手の Modpack（実物の Create Astral）のフォルダ。期待値をその設定とレシピで計算する
import { mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { describe, expect, it } from 'vitest'
// @ts-expect-error 型のない .mjs
import { prepareCommands } from '../../scripts/gameCheck/prepare.mjs'
import { runCreateStress } from '../../src/calc/create/createStressPlugin'
import { addVec3, subVec3, type Vec3 } from '../../src/domain/vec3'
import { inlineScriptRunner } from '../../src/io/modpack/kubejsScripts/runScripts'
import { ModpackLoader } from '../../src/io/modpack/modpackLoader'
import { readBlueprint } from '../../src/io/readers/readBlueprint'
import { NbtBlueprintWriter } from '../../src/io/writers/nbtBlueprintWriter'
import { ADDON_FACTORY_RIGS, ADDON_RATE_RIGS } from '../fixtures/create/addonFactoryRigs'
import { addonPlantFiles, buildAddonPlant, PLANT_ELECTRIC_RIGS, PLANT_MACHINE_RIGS, PLANT_RULE_RIGS } from '../fixtures/create/addonPlant'
import { ADDONS } from './addonCoverage'
import { addonRuleExpected } from './addonRuleExpected'
import { electricExpected } from './electricExpected'
import { factoryExpected } from './factoryExpected'
import { machineExpected } from './machineExpected'
import { NodeFileSource } from './nodeFileSource'
import { alone, describePart } from './plantParts'
import { PLANT_AT, plantPackFiles, type PlantCheck } from './plantPack'
import { PACK_WORLD, withSaves, writeDataPack } from './testDataPack'

const OUT = process.env.MINECIRCUIT_ADDON_PLANT_OUT ?? ''
const MODPACK_DIR = process.env.MINECIRCUIT_MODPACK ?? ''

/** 期待値のうち、データパックが使うもの。位置は区画の中 */
type Expected = Pick<PlantCheck, 'breaks' | 'blocks' | 'flow' | 'machine'> & { readonly itemRuns: readonly Pick<PlantCheck, 'drops' | 'containers'>[]; readonly orderDependent?: boolean }

describe('アドオンの全部を試せる設計図', () => {
  it('1枚に並べて一度に計算しても、区画ごとに計算したときと同じ', { timeout: 120_000 }, async () => {
    const { bp, parts } = buildAddonPlant()
    expect(new Set(parts.map((p) => p.id)).size).toBe(parts.length)
    const whole = await runCreateStress(bp, { pack: null, ports: parts.flatMap((p) => [...p.ports]), mode: 'running' }, ADDONS)
    for (const p of parts) {
      const own = await runCreateStress(alone(bp, p), { pack: null, ports: p.ports.map((q) => ({ ...q, pos: subVec3(q.pos, p.origin) })), mode: 'running' }, ADDONS)
      expect(describePart(whole, p, p.origin), p.id).toEqual(describePart(own, p, [0, 0, 0]))
    }
  })

  it.skipIf(!OUT || !MODPACK_DIR)('データパックを書き出す', { timeout: 600_000 }, async () => {
    rmSync(OUT, { recursive: true, force: true })
    const files = addonPlantFiles()
    writeDataPack(OUT, 'minecircuit', files)
    const write = (path: string, data: string | Uint8Array): void => {
      mkdirSync(dirname(join(OUT, path)), { recursive: true })
      writeFileSync(join(OUT, path), data)
    }
    // 機械の定義は、アプリはワールドのデータパックから読まない（CM-DEFINITION）。計算のときだけ kubejs/ にあることにする
    const machines = Object.keys(files).filter((path) => path.includes('/machines/'))
    for (const path of machines) write(`kubejs/${path}`, JSON.stringify(files[path]))
    const source = withSaves(new NodeFileSource(MODPACK_DIR), new NodeFileSource(OUT), machines.map((path) => `kubejs/${path}`))
    const pack = await new ModpackLoader(source, { scripts: inlineScriptRunner, world: PACK_WORLD }).load()
    const expected = new Map<string, Expected>()
    for (const f of [...ADDON_FACTORY_RIGS, ...ADDON_RATE_RIGS]) {
      const bp = f.build().toBlueprint()
      expected.set(f.id, factoryExpected(f, f.id, bp, await runCreateStress(bp, { pack, ports: [...f.ports], mode: 'running' }, ADDONS), f.ports))
    }
    for (const r of PLANT_RULE_RIGS) expected.set(r.id, await addonRuleExpected(r, pack))
    // 回ったり止まったりするモーターは、1回の読み取りでは比べられない
    for (const r of PLANT_ELECTRIC_RIGS) {
      const e = await electricExpected(r, pack)
      if (e.motors.every((m) => m.want === 'on' || m.want === 'off')) expected.set(r.id, e)
    }
    for (const r of PLANT_MACHINE_RIGS) expected.set(r.id, await machineExpected(r, pack))
    // 置く順で結果が変わるものも、1回では比べられない
    for (const [id, e] of expected) if (e.orderDependent) expected.delete(id)

    const { bp, parts } = buildAddonPlant((id) => expected.has(id))
    const checks = parts.map((p): PlantCheck => {
      const e = expected.get(p.id)!
      const move = <T extends { readonly pos: Vec3 }>(list: readonly T[] = []): T[] => list.map((x) => ({ ...x, pos: addVec3(x.pos, p.origin) }))
      return {
        number: p.number,
        id: p.id,
        title: p.title,
        origin: p.origin,
        breaks: e.breaks,
        blocks: move(e.blocks),
        drops: move(e.itemRuns[0]?.drops),
        containers: move(e.itemRuns[0]?.containers),
        prepare: prepareCommands(p.id, addVec3(p.origin, PLANT_AT), false) as string[],
        ...(e.machine ? { machine: move([e.machine])[0]! } : {}),
        ...(e.flow ? { flow: { inputs: move(e.flow.inputs), burners: move(e.flow.burners), outputs: move(e.flow.outputs) } } : {}),
      }
    })
    const bytes = await new NbtBlueprintWriter().write(bp)
    expect((await readBlueprint('plant.nbt', bytes)).size).toEqual(bp.size)
    write('plant.nbt', bytes)
    write('pack/data/minecircuit/structures/plant.nbt', bytes)
    for (const [path, json] of Object.entries(files)) write(`pack/${path}`, JSON.stringify(json))
    for (const [path, text] of Object.entries(plantPackFiles(checks, bp.size, (pos) => String(bp.get(pos)?.id), 'アドオンの全部を試す設計図'))) write(`pack/${path}`, text)
    write('plant.json', JSON.stringify(checks, null, 1))
  })
})
