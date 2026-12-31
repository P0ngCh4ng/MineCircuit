// アドオンの規則の試験台（tests/fixtures/create/addonRuleRigs.ts）を書き出す（docs/create-verification.md「アドオンの規則をゲームと比べる」。#237）。
// 環境変数 MINECIRCUIT_ADDONS_OUT（書き出すフォルダ。リポジトリの外）と MINECIRCUIT_MODPACK（setup.mjs が用意した Create Astral のサーバーのフォルダ）を渡したときだけ動く。
// rules と loader の2つのフォルダに、.nbt・expected.json・レシピ（kubejs/）を置く。計算も、書き出した kubejs/ を読む。
import { existsSync, mkdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { inlineScriptRunner } from '../../src/io/modpack/kubejsScripts/runScripts'
import { ModpackLoader } from '../../src/io/modpack/modpackLoader'
import { ADDON_RULE_RIGS, addonRuleFiles, LOADER_RIGS } from '../fixtures/create/addonRuleRigs'
import { addonRuleExpected } from './addonRuleExpected'
import { NodeFileSource } from './nodeFileSource'

const OUT = process.env.MINECIRCUIT_ADDONS_OUT ?? ''
const MODPACK_DIR = process.env.MINECIRCUIT_MODPACK ?? ''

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
        rows.push(await addonRuleExpected(r, pack))
      }
      writeFileSync(join(dir, 'expected.json'), JSON.stringify(rows, null, 1), 'utf8')
    }
  })
})
