// アドオンの規則の試験台（tests/fixtures/create/addonRuleRigs.ts）を書き出す（docs/create-verification.md「アドオンの規則をゲームと比べる」。#237）。
// 環境変数 MINECIRCUIT_ADDONS_OUT（書き出すフォルダ。リポジトリの外）と MINECIRCUIT_MODPACK（setup.mjs が用意した Create Astral のサーバーのフォルダ）を渡したときだけ動く。
// rules と loader の2つのフォルダに、.nbt・expected.json・レシピ（kubejs/）を置く。計算も、書き出した kubejs/ を読む。
import { existsSync, mkdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { createBuiltinRegistry } from '../../src/calc/builtinPlugins'
import type { CalcModpack, CalcResult } from '../../src/calc/calcPlugin'
import { runPlugins } from '../../src/calc/pluginRegistry'
import type { VirtualPort } from '../../src/calc/virtualPort'
import type { Blueprint } from '../../src/domain/blueprint'
import type { Vec3 } from '../../src/domain/vec3'
import { inlineScriptRunner } from '../../src/io/modpack/kubejsScripts/runScripts'
import { ModpackLoader } from '../../src/io/modpack/modpackLoader'
import { ADDON_RULE_RIGS, addonRuleFiles, LOADER_RIGS, type AddonRuleRig } from '../fixtures/create/addonRuleRigs'
import { expectedBlocks } from './expectedBlocks'
import { madeFluids, madeInPlace } from './madeInPlace'
import { NodeFileSource } from './nodeFileSource'

const OUT = process.env.MINECIRCUIT_ADDONS_OUT ?? ''
const MODPACK_DIR = process.env.MINECIRCUIT_MODPACK ?? ''

/** ゲームの生データから中身を読める入れ物 */
const CONTAINERS = new Set(['minecraft:chest', 'minecraft:hopper', 'create:depot', 'create:basin'])

async function calc(bp: Blueprint, pack: CalcModpack, ports: readonly VirtualPort[]): Promise<CalcResult> {
  const [create] = await runPlugins(createBuiltinRegistry(), bp, pack, [...ports], 'running')
  if (create?.status !== 'ok') throw new Error('Create の計算に失敗した')
  return create.result
}

function itemRun(bp: Blueprint, result: CalcResult, ports: readonly VirtualPort[]) {
  const drops = ports.map((p) => ({ pos: p.pos, item: p.items!.item! }))
  const items = drops.map((d) => d.item)
  const moves = result.itemMoves ?? []
  const containers: { pos: Vec3; id: string; items: string[]; dropped?: string[]; passes?: true }[] = []
  for (let y = 0; y < bp.size[1]; y++) {
    bp.forEachInLayer(y, (pos, state) => {
      const at = pos.join()
      const id = String(state.id)
      if (!CONTAINERS.has(id)) return
      const isDrop = drops.some((d) => d.pos.join() === at)
      // ベイスンは、入れた物が残っているか、液体に変わったかを見る
      if (id === 'create:basin') containers.push({ pos: [...pos], id, items: madeFluids(result, pos), dropped: items })
      else if (isDrop && id === 'create:depot') containers.push({ pos: [...pos], id, items: madeInPlace(result, pos, items), dropped: items })
      else if (!isDrop) {
        const passes = moves.some((m) => m.from.join() === at && m.to.join() !== at)
        const got = moves.filter((m) => m.to.join() === at && m.from.join() !== at).map((m) => m.item)
        containers.push({ pos: [...pos], id, items: [...new Set(got)].sort(), ...(passes ? { passes: true as const } : {}) })
      }
    })
  }
  return { drops, containers }
}

async function expected(r: AddonRuleRig, pack: CalcModpack) {
  const bp = (r.saved ?? r.build)().toBlueprint()
  const ports = r.ports ?? []
  const result = await calc(bp, pack, ports)
  const palette = new Set<string>()
  for (let y = 0; y < bp.size[1]; y++) bp.forEachInLayer(y, (_, state) => palette.add(String(state.id)))
  return {
    id: r.id,
    title: r.title,
    size: bp.size,
    palette: [...palette].sort(),
    orderDependent: [...result.issues, ...result.assumptions].some((i) => i.message.includes('置く順によって')),
    breaks: result.issues.some((i) => i.message.includes('ゲームではブロックが壊れます')),
    ...(r.actions ? { actions: r.actions } : {}),
    ...(r.loader ? { loader: r.loader } : {}),
    blocks: expectedBlocks(bp, result),
    itemRuns: ports.length > 0 ? [itemRun(bp, result, ports)] : [],
  }
}

describe('アドオンの規則の試験台', () => {
  it('名前が重ならない', () => {
    const ids = [...ADDON_RULE_RIGS, ...LOADER_RIGS].map((r) => r.id)
    expect(new Set(ids).size).toBe(ids.length)
  })

  it.skipIf(!OUT || !MODPACK_DIR)('.nbt・期待値・レシピを書き出す', { timeout: 600_000 }, async () => {
    rmSync(OUT, { recursive: true, force: true })
    mkdirSync(OUT, { recursive: true })
    // 計算は、サーバーと同じ Mod と、書き出した kubejs/ を読む
    for (const dir of ['mods', 'versions', 'libraries']) {
      if (existsSync(join(MODPACK_DIR, dir))) symlinkSync(resolve(MODPACK_DIR, dir), join(OUT, dir))
    }
    const dirs = { rules: ADDON_RULE_RIGS, loader: LOADER_RIGS }
    for (const [path, text] of addonRuleFiles()) {
      for (const root of ['.', 'rules']) {
        mkdirSync(dirname(join(OUT, root, path)), { recursive: true })
        writeFileSync(join(OUT, root, path), text)
      }
    }
    const pack = await new ModpackLoader(new NodeFileSource(OUT), { scripts: inlineScriptRunner }).load()
    for (const [name, rigs] of Object.entries(dirs)) {
      const dir = join(OUT, name)
      mkdirSync(dir, { recursive: true })
      const rows = []
      for (const r of rigs) {
        writeFileSync(join(dir, `${r.id}.nbt`), await r.build().toNbtBytes())
        rows.push(await expected(r, pack))
      }
      writeFileSync(join(dir, 'expected.json'), JSON.stringify(rows, null, 1), 'utf8')
    }
  })
})
