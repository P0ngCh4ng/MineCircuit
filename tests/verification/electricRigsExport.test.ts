// Crafts & Additions の電気の試験台（tests/fixtures/createaddition/electricRigs.ts）を書き出す（docs/create-verification.md「電気をゲームと比べる」。#237）。
// 環境変数 MINECIRCUIT_ELECTRIC_OUT（書き出すフォルダ。リポジトリの外）と MINECIRCUIT_MODPACK（setup.mjs が用意したサーバーのフォルダ）を渡したときだけ動く。
// <版>/default と <版>/limited に分ける。limited には設定ファイル（config/）も置く。
import { mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import type { CalcModpack } from '../../src/calc/calcPlugin'
import { ModpackLoader } from '../../src/io/modpack/modpackLoader'
import { ELECTRIC_VERSIONS, electricRigs, LIMITED_CONFIG, type ElectricVersion } from '../fixtures/createaddition/electricRigs'
import { electricExpected } from './electricExpected'
import { NodeFileSource } from './nodeFileSource'

const OUT = process.env.MINECIRCUIT_ELECTRIC_OUT ?? ''
const MODPACK_DIR = process.env.MINECIRCUIT_MODPACK ?? ''
const CONFIG = 'config/createaddition-common.toml'
const versions = Object.keys(ELECTRIC_VERSIONS) as ElectricVersion[]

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
        rows.push(await electricExpected(rig, own))
      }
      writeFileSync(join(dir, 'expected.json'), JSON.stringify(rows, null, 1), 'utf8')
    }
  })
})
