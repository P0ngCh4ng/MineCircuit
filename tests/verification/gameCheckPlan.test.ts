// プルリクエストで、ゲームと比べる組の選び方と、結果の決め方（docs/create-verification.md「プルリクエストで自動で比べる」）
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
// @ts-expect-error 型のない .mjs（scripts/ は Node で直に動かす）
import { jobsFor, suitesFor } from '../../scripts/gameCheck/ciPlan.mjs'
// @ts-expect-error 型のない .mjs（scripts/ は Node で直に動かす）
import { judge } from '../../scripts/gameCheck/ciRun.mjs'

interface Suite {
  readonly test: string
  readonly runner: string
  readonly needs: readonly string[]
  readonly dirs: Readonly<Record<string, readonly string[]>>
}
const supported = JSON.parse(readFileSync(join(process.cwd(), 'scripts/versionSupport/supported.json'), 'utf8')) as { mods: object; suites: Record<string, Suite> }
const servers = JSON.parse(readFileSync(join(process.cwd(), 'scripts/gameCheck/servers.json'), 'utf8')) as object
interface Planned {
  readonly name: string
  readonly minecraft: string
  readonly dir: string
  readonly onlyNeeded: boolean
}
const all = Object.keys(supported.suites)

describe('比べる組を選ぶ', () => {
  it('Mod の計算が変わると、その Mod の比べ方だけを選ぶ', () => {
    expect(suitesFor(['src/calc/ae2/ae2Plugin.ts'], supported)).toEqual(['ae2'])
    expect(suitesFor(['src/calc/yttr/yttrPlugin.ts'], supported)).toEqual(['yttr'])
  })
  it('画面・書類・単体テストだけなら、何も選ばない', () => {
    expect(suitesFor(['src/view/App.vue', 'docs/spec.md', 'src/calc/create/beltChain.test.ts'], supported)).toEqual([])
  })
  it('サーバーの用意が変わると、全部を選ぶ', () => {
    expect(suitesFor(['scripts/gameCheck/servers.json'], supported)).toEqual(all)
  })
  it('サーバーに入れるスクリプトが変わると、それを使う比べ方を選ぶ', () => {
    expect(suitesFor(['scripts/gameCheck/ae2Nodes.js'], supported)).toEqual(['ae2'])
  })
  it('計算のどのフォルダが変わっても、1つ以上を選ぶ（選ばれないと、比べずに通ってしまう）', () => {
    const root = join(process.cwd(), 'src/calc')
    for (const dir of readdirSync(root, { withFileTypes: true }).filter((d) => d.isDirectory())) {
      for (const file of readdirSync(join(root, dir.name)).filter((f) => f.endsWith('.ts') && !f.endsWith('.test.ts'))) {
        expect(suitesFor([`src/calc/${dir.name}/${file}`], supported), `${dir.name}/${file}`).not.toEqual([])
      }
    }
  }, 120_000)
  it('全部の組が、比べるか、Modrinth にない Mod の名前を出すかのどちらかになる', () => {
    const { jobs, unavailable } = jobsFor(all, supported, servers) as { jobs: Planned[]; unavailable: { name: string; minecraft: string; missing: string[] }[] }
    expect(new Set([...jobs, ...unavailable].map((j) => `${j.name} ${j.minecraft}`)).size).toBe(all.reduce((n, s) => n + Object.keys(supported.suites[s]!.dirs).length, 0))
    expect(jobs.filter((j) => j.name === 'techreborn').map((j) => j.dir)).toEqual(supported.suites.techreborn!.dirs['1.18.2'])
    expect(jobs.find((j) => j.name === 'create-rigs' && j.minecraft === '1.21.1')).toMatchObject({ target: 'create 6.0.10+mc1.21.1', loader: 'neoforge' })
    expect(jobs.filter((j) => j.minecraft !== '1.20.1' && ['machines', 'ae2', 'create-states'].includes(j.name)).every((j) => !j.onlyNeeded)).toBe(true)
    // 1.20.1 のサーバーには AE2 が入っていないので、要る Mod だけを入れる
    expect(jobs.filter((j) => j.minecraft === '1.20.1' && j.name === 'ae2').every((j) => j.onlyNeeded)).toBe(true)
    expect(jobs.find((j) => j.name === 'ad-astra')?.onlyNeeded).toBe(true)
    expect(unavailable.every((u) => u.missing.length > 0)).toBe(true)
  })
})

describe('結果を決める', () => {
  it('理由の分かっている違いの表は、ある組だけに、文と理由の両方を書く', () => {
    const known = JSON.parse(readFileSync(join(process.cwd(), 'scripts/gameCheck/knownDifferences.json'), 'utf8')) as Record<string, Record<string, { match: string; reason: string }[]>>
    for (const [name, versions] of Object.entries(known)) {
      for (const [minecraft, rows] of Object.entries(versions)) {
        expect(supported.suites[name]?.dirs[minecraft], `${name} ${minecraft}`).toBeDefined()
        // 短い文は、ほかの違いまで隠す
        for (const r of rows) expect(r.match.length > 10 && r.reason.length > 0, r.match).toBe(true)
      }
    }
  })
  it('2回とも出た違いだけを失敗にする。ゲームの値だけが変わった違いは、同じ違い', () => {
    expect(judge(['a：ゲーム 795、計算 0', 'b：ゲーム 1、計算 2'], ['a：ゲーム 790、計算 0', 'c：ゲーム 1、計算 2'], [])).toEqual({
      known: [],
      wrong: ['a：ゲーム 795、計算 0'],
      once: ['b：ゲーム 1、計算 2', 'c：ゲーム 1、計算 2'],
    })
  })
  it('理由の分かっている違いは、失敗にしない', () => {
    const r = judge(['rig-1：違う', 'rig-2：違う'], ['rig-1：違う', 'rig-2：違う'], [{ match: 'rig-1', reason: '理由' }])
    expect(r.wrong).toEqual(['rig-2：違う'])
    expect(r.known).toEqual([{ text: 'rig-1：違う', reason: '理由' }])
  })
})
