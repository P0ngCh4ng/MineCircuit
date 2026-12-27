// 状態ごとの試験台の抜けと、書類の数（docs/create-verification.md「状態ごとにゲームと比べる」）を調べる。
// 環境変数 MINECIRCUIT_STATES_OUT を渡すと、版ごとのフォルダに .nbt と、アプリの期待値（expected.json）を書き出す。
// 書き出し先はリポジトリの外にする。expected.json の形は scripts/gameCheck/ が読む形。
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { runCreateStress } from '../../src/calc/create/createStressPlugin'
import { STATE_COVERAGE, type StateCoverage } from './stateCoverage'

const OUT = process.env.MINECIRCUIT_STATES_OUT ?? ''

function row(c: StateCoverage): string {
  const total = c.kinetic.length
  return `| ${c.catalog.name} | ${total} | ${total - c.missing.size} | ${c.missing.size} | ${c.rigs.length} | ${c.items.length} |`
}

describe('状態ごとの試験台', () => {
  for (const c of STATE_COVERAGE) {
    it(`${c.catalog.name}：回るブロックのすべての状態に、試験台か、ない理由がある`, () => {
      expect([...c.missing].filter(([, reason]) => reason === '').map(([key]) => key)).toEqual([])
      expect(new Set(c.rigs.map((r) => r.id)).size).toBe(c.rigs.length)
    })

    it(`${c.catalog.name}：どの試験台でも、確かめる状態のブロックが計算の上で回る`, { timeout: 120_000 }, async () => {
      const still: string[] = []
      for (const r of c.rigs) {
        const bp = r.build().toBlueprint()
        const result = await runCreateStress(bp, { pack: null, ports: [], mode: 'saved' })
        const turning = new Set((result.rotations ?? []).filter((x) => x.rpm !== 0).map((x) => bp.get(x.pos)!.key))
        if (!r.states.every((s) => turning.has(s))) still.push(r.id)
      }
      expect(still).toEqual([])
    })
  }

  it('書類の表の数が、数えた数と一致する', () => {
    const doc = readFileSync(join(process.cwd(), 'docs', 'create-verification.md'), 'utf8').split('\n')
    expect(STATE_COVERAGE.map((c) => doc.find((l) => l.startsWith(`| ${c.catalog.name} |`)) ?? '行がない')).toEqual(STATE_COVERAGE.map(row))
  })
})

describe.skipIf(!OUT)('状態ごとの試験台の書き出し', () => {
  for (const c of STATE_COVERAGE) {
    it(c.catalog.name, { timeout: 600_000 }, async () => {
      const dir = join(OUT, c.catalog.name)
      mkdirSync(dir, { recursive: true })
      const expected: unknown[] = []
      for (const r of c.rigs) {
        const fx = r.build()
        const bp = fx.toBlueprint()
        const result = await runCreateStress(bp, { pack: null, ports: [], mode: 'saved' })
        writeFileSync(join(dir, `${r.id}.nbt`), await fx.toNbtBytes())
        expected.push({
          id: r.id,
          title: r.title,
          states: r.states,
          size: bp.size,
          breaks: result.issues.some((i) => /ゲームではブロックが壊れます|は壊れます/.test(i.message)),
          orderDependent: result.issues.some((i) => i.message.includes('置く順によって')),
          blocks: (result.rotations ?? []).map((x) => ({ pos: x.pos, id: String(bp.get(x.pos)?.id), rpm: x.rpm, overloaded: x.overloaded })),
          itemRuns: [],
        })
      }
      writeFileSync(join(dir, 'expected.json'), JSON.stringify(expected, null, 1), 'utf8')
      const missing = [...c.missing].map(([state, reason]) => ({ state, reason }))
      writeFileSync(join(dir, 'missing.json'), JSON.stringify(missing, null, 1), 'utf8')
    })
  }
})
