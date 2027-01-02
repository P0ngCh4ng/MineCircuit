// Crafts & Additions の圧延機・テスラコイル・液体のバーナーの試験台（Forge 1.20.1）を書き出す（docs/create-addons.md「Crafts & Additions の機械」。#494）。
// 環境変数 MINECIRCUIT_CRAFTS_OUT（書き出すフォルダ。リポジトリの外）と MINECIRCUIT_MODPACK（サーバーのフォルダ）を渡したときだけ書き出す。
import { existsSync, mkdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { inlineScriptRunner } from '../../src/io/modpack/kubejsScripts/runScripts'
import { ModpackLoader } from '../../src/io/modpack/modpackLoader'
import { CRAFTS_RULE_RIGS, craftsRuleFiles, type AddonRuleRig } from '../fixtures/create/addonRuleRigs'
import { forgeFluids } from '../fixtures/create/forgeFluids'
import { DATA_VERSION_1_20_1 } from '../fixtures/create/rigHelpers'
import { addonRuleExpected } from './addonRuleExpected'
import { NodeFileSource } from './nodeFileSource'

const OUT = process.env.MINECIRCUIT_CRAFTS_OUT ?? ''
const MODPACK_DIR = process.env.MINECIRCUIT_MODPACK ?? ''

/** 試験台を Forge 1.20.1 の設計図にする */
const onForge = (r: AddonRuleRig): AddonRuleRig => ({ ...r, build: () => r.build().dataVersion(DATA_VERSION_1_20_1).mapNbt(forgeFluids) })

describe('Crafts & Additions の機械の試験台', () => {
  it('名前が重ならない', () => {
    expect(new Set(CRAFTS_RULE_RIGS.map((r) => r.id)).size).toBe(CRAFTS_RULE_RIGS.length)
  })

  it.skipIf(!OUT || !MODPACK_DIR)('.nbt・期待値・レシピを書き出す', { timeout: 600_000 }, async () => {
    const dir = join(OUT, 'rules')
    rmSync(OUT, { recursive: true, force: true })
    mkdirSync(dir, { recursive: true })
    for (const name of ['mods', 'versions', 'libraries']) {
      if (existsSync(join(MODPACK_DIR, name))) symlinkSync(resolve(MODPACK_DIR, name), join(OUT, name))
    }
    for (const [path, text] of craftsRuleFiles()) {
      for (const root of [OUT, dir]) {
        mkdirSync(dirname(join(root, path)), { recursive: true })
        writeFileSync(join(root, path), text)
      }
    }
    const pack = await new ModpackLoader(new NodeFileSource(OUT), { scripts: inlineScriptRunner }).load()
    const rows = []
    for (const r of CRAFTS_RULE_RIGS.map(onForge)) {
      writeFileSync(join(dir, `${r.id}.nbt`), await r.build().toNbtBytes())
      rows.push(await addonRuleExpected(r, pack))
    }
    writeFileSync(join(dir, 'expected.json'), JSON.stringify(rows, null, 1), 'utf8')
  })
})
