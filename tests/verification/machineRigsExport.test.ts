// Custom Machinery の機械の試験台（tests/fixtures/custommachinery/machineRigs.ts）を書き出す（docs/create-verification.md「Custom Machinery の機械をゲームと比べる」。#237）。
// 環境変数 MINECIRCUIT_MACHINES_OUT（書き出すフォルダ。リポジトリの外）と MINECIRCUIT_MODPACK（setup.mjs が用意したサーバーのフォルダ）を渡したときだけ動く。
// .nbt・expected.json と、機械の定義・レシピ・スクリプト（kubejs/）を置く。計算も、書き出した kubejs/ を読む。
import { existsSync, mkdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { describe, it } from 'vitest'
import { createBuiltinRegistry } from '../../src/calc/builtinPlugins'
import type { CalcModpack } from '../../src/calc/calcPlugin'
import { loadMachines, speedKept, speedReached } from '../../src/calc/custommachinery/machines'
import { runPlugins } from '../../src/calc/pluginRegistry'
import { inlineScriptRunner } from '../../src/io/modpack/kubejsScripts/runScripts'
import { ModpackLoader } from '../../src/io/modpack/modpackLoader'
import { MACHINE_RIGS, machineRigFiles, type MachineRig } from '../fixtures/custommachinery/machineRigs'
import { expectedBlocks } from './expectedBlocks'
import { NodeFileSource } from './nodeFileSource'

const OUT = process.env.MINECIRCUIT_MACHINES_OUT ?? ''
const MODPACK_DIR = process.env.MINECIRCUIT_MODPACK ?? ''

async function expected(rig: MachineRig, pack: CalcModpack) {
  const bp = rig.build().toBlueprint()
  const [create] = await runPlugins(createBuiltinRegistry(), bp, pack, [], 'running')
  const result = create?.status === 'ok' ? create.result : null
  const set = await loadMachines(bp, pack)
  const machine = set.machines.find((m) => m.pos.join() === rig.machine.join())!
  const rotation = result?.rotations?.find((r) => r.pos.join() === rig.machine.join())
  const rpm = !rotation || rotation.overloaded ? 0 : rotation.rpm
  const started = machine.definition ? set.check(machine).usable.find((r) => speedReached(r.requires, rpm)) : undefined
  const recipe = started && speedKept(started.requires, rpm) ? started : undefined
  const id = String(bp.get(rig.machine)!.id)
  return {
    id: rig.id,
    title: rig.rules.join('・'),
    size: bp.size,
    palette: [id, 'create:shaft'],
    orderDependent: [...(result?.issues ?? []), ...(result?.assumptions ?? [])].some((i) => i.message.includes('置く順によって')),
    breaks: result?.issues.some((i) => i.message.includes('ゲームではブロックが壊れます')) ?? false,
    blocks: result ? expectedBlocks(bp, result).filter((b) => b.pos.join() !== rig.machine.join()) : [],
    machine: { pos: rig.machine, id, recipe: recipe?.id ?? null },
    itemRuns: [],
  }
}

describe.skipIf(!OUT || !MODPACK_DIR)('Custom Machinery の試験台の書き出し', () => {
  it('.nbt・期待値・機械の定義とレシピを書き出す', { timeout: 600_000 }, async () => {
    rmSync(OUT, { recursive: true, force: true })
    mkdirSync(OUT, { recursive: true })
    // 計算は、サーバーと同じ Mod と、書き出した kubejs/ を読む
    for (const dir of ['mods', 'versions', 'libraries']) {
      if (existsSync(join(MODPACK_DIR, dir))) symlinkSync(resolve(MODPACK_DIR, dir), join(OUT, dir))
    }
    for (const [path, text] of machineRigFiles()) {
      mkdirSync(dirname(join(OUT, path)), { recursive: true })
      writeFileSync(join(OUT, path), text)
    }
    const pack = await new ModpackLoader(new NodeFileSource(OUT), { scripts: inlineScriptRunner }).load()
    const rows = []
    for (const rig of MACHINE_RIGS) {
      writeFileSync(join(OUT, `${rig.id}.nbt`), await rig.build().toNbtBytes())
      rows.push(await expected(rig, pack))
    }
    writeFileSync(join(OUT, 'expected.json'), JSON.stringify(rows, null, 1), 'utf8')
  })
})
