// Crafts & Additions の電気の試験台（tests/fixtures/createaddition/electricRigs.ts）を書き出す（docs/create-verification.md「電気をゲームと比べる」。#237）。
// 環境変数 MINECIRCUIT_ELECTRIC_OUT（書き出すフォルダ。リポジトリの外）と MINECIRCUIT_MODPACK（setup.mjs が用意したサーバーのフォルダ）を渡したときだけ動く。
// <版>/default と <版>/limited に分ける。limited には設定ファイル（config/）も置く。
import { mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { createBuiltinRegistry } from '../../src/calc/builtinPlugins'
import type { CalcModpack } from '../../src/calc/calcPlugin'
import { runPlugins } from '../../src/calc/pluginRegistry'
import { ModpackLoader } from '../../src/io/modpack/modpackLoader'
import { ELECTRIC_VERSIONS, electricRigs, LIMITED_CONFIG, type ElectricRig, type ElectricVersion } from '../fixtures/createaddition/electricRigs'
import { expectedBlocks } from './expectedBlocks'
import { NodeFileSource } from './nodeFileSource'

const OUT = process.env.MINECIRCUIT_ELECTRIC_OUT ?? ''
const MODPACK_DIR = process.env.MINECIRCUIT_MODPACK ?? ''
const CONFIG = 'config/createaddition-common.toml'
const versions = Object.keys(ELECTRIC_VERSIONS) as ElectricVersion[]

async function expected(rig: ElectricRig, pack: CalcModpack | null) {
  const bp = rig.fixture.toBlueprint()
  const outcomes = await runPlugins(createBuiltinRegistry(), bp, pack, [], 'running')
  const results = outcomes.map((o) => {
    if (o.status === 'error') throw new Error(`${rig.id}：${o.message}`)
    return o.result
  })
  const create = results.find((r) => r.rotations)!
  // 電気が足りないネットワークのモーター。どれが先に電気を受け取るかはゲームの動く順で変わるので、組で比べる
  const short = new Map(
    results.flatMap((r) =>
      r.issues
        .filter((i) => i.message.includes('回ったり止まったりを繰り返します'))
        .flatMap((i, group) => (i.positions ?? [i.pos!]).map((p) => [String(p), { group, alone: (i.positions ?? []).length < 2 }] as const)),
    ),
  )
  const blocks = expectedBlocks(bp, create)
  // 回ったり止まったりするモーターと、それが回す軸は、1回の読み取りでは比べられない。motors だけで比べる
  const motors = blocks
    .filter((b) => b.id === 'createaddition:electric_motor')
    .map((b) => {
      const s = short.get(String(b.pos))
      if (!s) return { pos: b.pos, want: b.rpm !== 0 ? 'on' : 'off' }
      return s.alone ? { pos: b.pos, want: 'cycle' } : { pos: b.pos, want: 'short', group: s.group }
    })
  const cycles = motors.some((m) => m.want === 'cycle' || m.want === 'short')
  return {
    id: rig.id,
    title: rig.rules.join('・'),
    size: bp.size,
    palette: [...new Set(bp.regions[0]!.palette.map((s) => String(s.id)))],
    orderDependent: false,
    breaks: false,
    blocks: cycles ? [] : blocks,
    motors,
    itemRuns: [],
  }
}

describe('電気の試験台', () => {
  it.each(versions)('%s：ID が重ならず、どの試験台にもモーターがある', (version) => {
    const rigs = electricRigs(version)
    expect(new Set(rigs.map((r) => r.id)).size).toBe(rigs.length)
    for (const r of rigs) expect(r.fixture.palette.some((s) => String(s.id) === 'createaddition:electric_motor'), r.id).toBe(true)
  })
})

describe.skipIf(!OUT || !MODPACK_DIR)('電気の試験台の書き出し', () => {
  it.each(versions)('%s の .nbt と期待値を書き出す', { timeout: 600_000 }, async (version) => {
    const pack = await new ModpackLoader(new NodeFileSource(MODPACK_DIR)).load()
    for (const limited of [false, true]) {
      const dir = join(OUT, version, limited ? 'limited' : 'default')
      rmSync(dir, { recursive: true, force: true })
      mkdirSync(join(dir, 'config'), { recursive: true })
      if (limited) writeFileSync(join(dir, CONFIG), LIMITED_CONFIG)
      const own: CalcModpack = new Proxy(pack, {
        get: (target, key) => {
          if (key === 'config') return async (path: string) => (path.endsWith('createaddition-common.toml') ? (limited ? LIMITED_CONFIG : null) : target.config(path))
          const value: unknown = Reflect.get(target, key)
          return typeof value === 'function' ? value.bind(target) : value
        },
      })
      const rows = []
      for (const rig of electricRigs(version).filter((r) => r.limited === limited)) {
        writeFileSync(join(dir, `${rig.id}.nbt`), await rig.fixture.toNbtBytes())
        rows.push(await expected(rig, own))
      }
      writeFileSync(join(dir, 'expected.json'), JSON.stringify(rows, null, 1), 'utf8')
    }
  })
})
