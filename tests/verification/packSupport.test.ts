// Modpack 全体の対応の進み具合（scripts/versionSupport/packs.mjs）を調べる。
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
// @ts-expect-error 型のない .mjs（scripts/ は Node で直に動かす）
import { answerLicense, explainFile, explainSuite, fingerprint, finish, fromFinished, mergeReport, packPage, recordCriterion, recordUser, remaining, slugOf, sortMod } from '../../scripts/versionSupport/packs.mjs'

interface Task { readonly kind: string; readonly mods: readonly string[] }
const kinds = (pack: unknown) => (remaining(pack) as Task[]).map((t) => t.kind)
const mod = (id: string, more: object) => ({ id, name: id, version: '1', license: 'MIT', openLicense: true, ...more })
const report = (more: object = {}) => ({
  title: 'P 1', minecraft: '1.18.2', loader: 'fabric', notOnModrinth: [], serverError: null,
  compared: [mod('create', { kind: 'changed', suites: ['rigs'] }), mod('ae2', { kind: 'same', suites: [] })],
  others: [mod('deco', { kind: 'new' }), mod('closed', { kind: 'new', openLicense: false }), mod('lib', { kind: 'noBlocks' })],
  results: [{ name: 'rigs', status: 'differ', differ: ['a'] }], skipped: [], suites: { rigs: '試験台' }, ...more,
})
const ok = { results: [{ name: 'rigs', status: 'ok' }] }
const proof = '確かめたことを書く'

describe('Modpack の進み具合', () => {
  it('Mod を分け、ほかの Modpack で「計算しない」と決めた Mod はそのまま使う', () => {
    const p = mergeReport(null, 'P 1', report(), new Map([['deco', '飾り']]))
    expect(Object.fromEntries(Object.entries(p.mods as Record<string, { status: string }>).map(([id, m]) => [id, m.status]))).toEqual({ create: 'update', ae2: 'same', deco: 'excluded', closed: 'unsorted', lib: 'excluded' })
    expect(kinds(p)).toEqual(['sort', 'mod', 'settings'])
  })

  it('全部の基準がそろうまで終われない。利用者の確認は最後に 1 回', () => {
    let p = mergeReport(null, 'P 1', report())
    sortMod(p, 'deco', 'excluded', proof)
    sortMod(p, 'closed', 'new', proof)
    expect(kinds(p)).toContain('ask')
    expect(() => sortMod(p, 'deco', 'unsupported', proof)).toThrow('ソースを読む許可がない')
    answerLicense(p, 'closed', false, '利用者が読まないと答えた')
    expect(p.mods.closed.status).toBe('unsupported')
    for (const c of ['blocks', 'rules', 'factories', 'diff', 'regression']) recordCriterion(p, 'create', c, proof)
    expect(() => recordCriterion(p, 'create', 'game', proof)).toThrow('理由のない違い')
    expect(() => recordUser(p, proof)).toThrow('先に終えること')
    p = mergeReport(p, 'P 1', report(ok))
    recordCriterion(p, 'create', 'game', proof)
    expect(kinds(p)).toEqual(['user'])
    expect(() => finish(p, '2027-01-01')).toThrow('まだ終わっていない')
    recordUser(p, proof)
    finish(p, '2027-01-01')
    expect(packPage(p)).toContain('完了（2027-01-01）')
  })

  it('動かし直しても記録を残す。版が変わった Mod と、違いの中身が変わった理由は消す', () => {
    const p = mergeReport(null, 'P 1', report())
    recordCriterion(p, 'create', 'blocks', proof)
    explainSuite(p, 'rigs', proof)
    const again = mergeReport(p, 'P 1', report({ compared: [mod('create', { kind: 'same', suites: ['rigs'] })] }))
    expect(again.mods.create).toMatchObject({ status: 'update', criteria: { blocks: proof } })
    expect(again.suites.rigs.explained).toBe(proof)
    const changed = mergeReport(p, 'P 1', report({ compared: [mod('create', { kind: 'changed', version: '2', suites: ['rigs'] })], results: [{ name: 'rigs', status: 'differ', differ: ['b'] }] }))
    expect(changed.mods.create.criteria).toBeUndefined()
    expect(changed.suites.rigs.explained).toBeUndefined()
  })

  it('完了した版と、ファイルごとに比べる。packwiz の書き方と jar を同じに扱い、改行と絵の違いは見ない', () => {
    const make = (files: Record<string, string>) => {
      const dir = mkdtempSync(join(tmpdir(), 'pack-'))
      for (const [n, t] of Object.entries(files)) {
        mkdirSync(join(dir, n, '..'), { recursive: true })
        writeFileSync(join(dir, n), t)
      }
      return dir
    }
    // 'x' の sha1
    const toml = 'filename = "a.jar"\n[download]\nhash-format = "sha1"\nhash = "11f6ad8ec52a2984abaafd7c3b516503785c2072"\n'
    const old = { ...mergeReport(null, 'P 1', report()), finished: '2027-01-01', print: fingerprint(make({ 'mods/a.jar': 'x', 'config/a.toml': 'v=1\r\n', 'kubejs/assets/a.png': '1' })) }
    const p = fromFinished(old, 'P 2', fingerprint(make({ 'mods/a.pw.toml': toml, 'mods/b.jar': 'y', 'config/a.toml': 'v=1\n', 'config/b.toml': '', 'kubejs/assets/a.png': '2' })), { minecraft: '1.18.2', loader: 'fabric' })
    expect([p.sameMods, Object.keys(p.mods), Object.keys(p.files)]).toEqual([1, ['b.jar'], ['config/b.toml']])
    sortMod(p, 'b.jar', 'excluded', proof)
    expect(kinds(p)).toEqual(['files'])
    explainFile(p, 'config/b.toml', proof)
    expect(kinds(p)).toEqual([])
    expect(() => fromFinished({ ...old, finished: null }, 'P 2', old.print, {})).toThrow('完了していない')
  })

  it('リポジトリにある進み具合は、一覧と同じで、完了と書いたものに残りがない', () => {
    const dir = 'scripts/versionSupport/packs'
    for (const f of readdirSync(dir)) {
      const p = JSON.parse(readFileSync(join(dir, f), 'utf8')) as { name: string; finished: string | null }
      expect(f).toBe(`${slugOf(p.name)}.json`)
      if (p.finished) expect(remaining(p), f).toEqual([])
      expect(readFileSync(join('docs/modpacks', f.replace('.json', '.md')), 'utf8')).toBe(packPage(p))
    }
  })
})
