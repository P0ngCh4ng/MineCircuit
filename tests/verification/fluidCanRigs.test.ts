// 液体の缶の試験台のテストと書き出し（docs/create-throughput.md の TP-FLUID-CAN。#462）。
// 環境変数 MINECIRCUIT_FLUID_CANS_OUT（書き出すフォルダ。リポジトリの外）を渡したときだけ書き出す。
// 比べるのは scripts/gameCheck/astralGenerators.mjs（試験台の形が同じ）。
import { mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { CAN_SNAPSHOTS, fluidCanRigs } from '../fixtures/create/fluidCanRigs'

const OUT = process.env.MINECIRCUIT_FLUID_CANS_OUT ?? ''

describe('液体の缶の試験台', () => {
  it('ID が重ならず、どの試験台にも比べる値がある', () => {
    const rigs = fluidCanRigs()
    expect(new Set(rigs.map((r) => r.id)).size).toBe(rigs.length)
    expect(rigs.every((r) => r.checks.length > 0)).toBe(true)
  })

  it.skipIf(!OUT)('.nbt と期待値を書き出す', { timeout: 600_000 }, async () => {
    const rigs = fluidCanRigs()
    rmSync(OUT, { recursive: true, force: true })
    mkdirSync(OUT, { recursive: true })
    for (const r of rigs) writeFileSync(join(OUT, `${r.id}.nbt`), await r.build.toNbtBytes())
    const rows = rigs.map((r) => ({ id: r.id, rules: r.rules, size: r.build.toBlueprint().size, checks: r.checks }))
    writeFileSync(join(OUT, 'expected.json'), JSON.stringify({ rigs: rows, snapshots: CAN_SNAPSHOTS }), 'utf8')
  })
})
