// 版の対応のコマンド（docs/version-support.md）が使う表と、通信のいらない部分を調べる。
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { strToU8, zipSync } from 'fflate'
import { describe, expect, it } from 'vitest'
// @ts-expect-error 型のない .mjs（scripts/ は Node で直に動かす）
import { affectedRules, baselineOf, chooseSuites, diffContents, differences, findMod, incompatibleMods, isOpenLicense, jarContents, modMeta, readModList, splitTarget, versionMatches } from '../../scripts/versionSupport/lib.mjs'

interface Checked {
  readonly version: string
  readonly minecraft: string
  readonly loader: string
  readonly modrinth?: string
}
interface Mod {
  readonly name: string
  readonly modrinth: readonly string[]
  readonly docs: readonly string[]
  readonly rules: readonly string[]
  readonly suites: readonly string[]
  readonly checked: readonly Checked[]
}
interface Suite {
  readonly test: string
  readonly env: string
  readonly runner: string
  readonly needs: readonly string[]
}
const ROOT = process.cwd()
const TABLE = JSON.parse(readFileSync(join(ROOT, 'scripts/versionSupport/supported.json'), 'utf8')) as { mods: Record<string, Mod>; suites: Record<string, Suite> }
const LIST = readModList(readFileSync(join(ROOT, 'docs/create-astral-mods.md'), 'utf8'))

const jar = (files: Record<string, string>) => zipSync(Object.fromEntries(Object.entries(files).map(([n, t]) => [n, strToU8(t)])))

describe('対応済みの Mod と版の表（supported.json）', () => {
  it('docs/create-astral-mods.md の「対応したもの」と、ID と版が同じ（足りなければ supported.json に足す。docs/version-support.md「新しい Mod を足すとき」）', () => {
    const astral = Object.fromEntries(Object.entries(TABLE.mods).flatMap(([id, m]) => m.checked.filter((c) => c.minecraft === '1.18.2').map((c) => [id, c.version])))
    expect(astral).toEqual(Object.fromEntries(LIST.supported))
  })

  it('書類・規則の一覧・比べ方・書き出すテスト・動かすスクリプトが、どれもある', () => {
    for (const [id, m] of Object.entries(TABLE.mods)) {
      for (const d of m.docs) expect(existsSync(join(ROOT, 'docs', d)), `${id} ${d}`).toBe(true)
      for (const r of m.rules) expect(existsSync(join(ROOT, 'tests/verification', r)), `${id} ${r}`).toBe(true)
      for (const s of m.suites) expect(TABLE.suites[s], `${id} ${s}`).toBeDefined()
      expect(m.checked.every((c) => !c.modrinth || m.modrinth.length > 0), id).toBe(true)
    }
    for (const [name, s] of Object.entries(TABLE.suites)) {
      expect(readFileSync(join(ROOT, 'tests/verification', `${s.test}.test.ts`), 'utf8'), name).toContain(s.env)
      expect(existsSync(join(ROOT, 'scripts/gameCheck', s.runner)), name).toBe(true)
      for (const n of s.needs) expect(TABLE.mods[n], `${name} ${n}`).toBeDefined()
      expect(Object.values(TABLE.mods).some((m) => m.suites.includes(name)), `${name} を使う Mod`).toBe(true)
    }
  })

  it('一覧の「これから」と「計算しないもの」も読める', () => {
    expect(LIST.excluded.get('chipped')).toContain('飾り')
    expect(LIST.excluded.get('lithium')).toBe('ブロックを足さない')
    expect([...LIST.todo, ...LIST.excluded.keys()].filter((id) => LIST.supported.has(id))).toEqual([])
  })
})

describe('版の名前を読む', () => {
  it('名前と版に分け、表の Mod を ID・名前・Modrinth の名前で見つける', () => {
    expect(splitTarget('Create Big Cannons 5.5.1')).toEqual({ name: 'Create Big Cannons', version: '5.5.1' })
    expect(splitTarget('Create')).toEqual({ name: 'Create', version: null })
    expect(findMod(TABLE.mods, 'Create')).toBe('create')
    expect(findMod(TABLE.mods, "farmer's delight")).toBe('farmersdelight')
    expect(findMod(TABLE.mods, 'hephaestus')).toBe('tconstruct')
    expect(findMod(TABLE.mods, 'Create Deco')).toBeNull()
  })

  it('版の番号は、区切りどおりに合うものだけ', () => {
    expect(versionMatches('6.0.10+mc1.21.1', '6.0.10')).toBe(true)
    expect(versionMatches('mc1.21.1-6.0.9', '6.0.9')).toBe(true)
    expect(versionMatches('6.0.10+mc1.21.1', '6.0.1')).toBe(false)
    expect(versionMatches('16.0.1', '6.0.1')).toBe(false)
    expect(versionMatches('0.5.1-i-build.1629+mc1.18.2', '0.5.1-i')).toBe(true)
  })

  it('比べる相手は、同じ Minecraft とローダーの版を先に選ぶ', () => {
    expect(baselineOf(TABLE.mods.create!.checked, '1.21.1', 'neoforge').version).toBe('6.0.10')
    expect(baselineOf(TABLE.mods.create!.checked, '1.18.2', 'fabric').version).toContain('0.5.1')
  })
})

describe('jar を比べる', () => {
  const nested = (body: string) => String.fromCharCode(...jar({ 'rc/Power.class': body }))
  const make = (v: string, files: Record<string, string>) => jar({ 'fabric.mod.json': JSON.stringify({ id: 'm', version: v, license: 'MIT' }), ...files })
  const old = make('1', { 'a/Belt.class': 'x', 'a/Press$1.class': 'x', 'a/Same.class': 'x', 'assets/m/blockstates/belt.json': '{"variants":{"facing=north,on=true":{}}}', 'data/m/recipes/a.json': '{"type":"m:press"}' })
  const now = make('2', { 'a/Belt.class': 'x', 'a/Press$1.class': 'y', 'a/Same.class': 'x', 'assets/m/blockstates/belt.json': '{"multipart":[{"when":{"OR":[{"facing":"north|up"}]}}]}', 'assets/m/blockstates/new.json': '{}', 'data/m/recipe/a.json': '{"type":"m:cut"}' })

  it('ブロック・状態・クラス・レシピの種類の違いを出す', () => {
    const d = diffContents(jarContents(old), jarContents(now))
    expect(d.blocks).toEqual({ added: ['m:new'], removed: [], changed: ['m:belt'] })
    expect(d.classes).toEqual({ added: [], removed: [], changed: ['a/Press$1.class'] })
    expect(d.recipeTypes).toEqual({ added: ['m:cut'], removed: ['m:press'] })
  })

  it('変わったクラスを出典に持つ規則を出す。クラスの名前のない規則は、分からないとして分ける', () => {
    const [a, b] = [jarContents(old), jarContents(now)]
    const rules = { P: { source: 'a/Press.java（tick）' }, B: { source: 'a/Belt.java' }, U: { source: 'ゲームで見た' }, A: { source: 'このアプリの決めごと（Press）' } }
    const r = affectedRules(rules, a, b, diffContents(a, b).classes)
    expect(r).toEqual({ check: [{ id: 'P', classes: ['Press'] }], unknown: ['U'], others: [] })
  })

  it('中に入った jar のクラスも見る', () => {
    const bytes = (s: string) => Uint8Array.from(s, (c) => c.charCodeAt(0))
    const outer = (body: string) => zipSync({ 'META-INF/jars/rc.jar': bytes(nested(body)) })
    expect(diffContents(jarContents(outer('x')), jarContents(outer('y'))).classes.changed).toEqual(['rc/Power.class'])
  })

  it('Fabric と NeoForge の jar から、ID と版を読む', () => {
    expect(modMeta(old)).toMatchObject({ id: 'm', version: '1', license: 'MIT', loader: 'fabric', clientOnly: false })
    const neo = jar({ 'META-INF/neoforge.mods.toml': 'license = "MIT"\n[[mods]]\nmodId = "n"\nversion = "${file.jarVersion}"\n', 'META-INF/MANIFEST.MF': 'Implementation-Version: 3.2\r\n' })
    expect(modMeta(neo)).toMatchObject({ id: 'n', version: '3.2', loader: 'neoforge' })
    // 文字列の中に改行のある fabric.mod.json
    expect(modMeta(jar({ 'fabric.mod.json': '{"id":"k","version":"1","description":"a\nb"}' }))).toMatchObject({ id: 'k', version: '1' })
    expect(modMeta(jar({ 'x.txt': '' }))).toBeNull()
  })
})

describe('ゲームとの比較を選ぶ', () => {
  it('試験台のない Minecraft の版・足りない Mod・設定を変えるものは、理由を付けて動かさない', () => {
    const has = new Map(['create', 'ae2', 'kubejs', 'createaddition'].map((id) => [id, {}]))
    const [ae2] = chooseSuites(TABLE.suites, ['ae2'], has, '1.18.2', true)
    expect(ae2).toEqual({ name: 'ae2', dirs: ['default'] })
    const skips = [...chooseSuites(TABLE.suites, ['ae2'], has, '1.21.1', false), ...chooseSuites(TABLE.suites, ['cobblegen'], has, '1.18.2', false), ...chooseSuites(TABLE.suites, ['electric'], has, '1.18.2', true)]
    expect(skips.map((s) => typeof s.skip)).toEqual(['string', 'string', 'string'])
  })

  it('合わない Mod を Fabric のログから読む', () => {
    expect(incompatibleMods("\t - Mod 'Create Big Cannons' (createbigcannons) 5.5.1 requires version 0.5.1-f of mod 'Create' (create), but only the wrong version is present")).toEqual(['createbigcannons'])
  })

  it('形の違う報告から、違いを集める', () => {
    expect(differences({ rigs: [{ id: 'a', differ: ['x', 'y'], compared: 3 }, { id: 'b', differ: [] }], items: [{ id: 'a', differ: ['z'] }] })).toEqual(['a x', 'a y', 'a z'])
    expect(differences([{ id: 'belt', result: 'differ' }, { id: 'cog', result: 'same' }])).toEqual(['belt'])
    expect(differences({ differ: [{ pos: 1 }], compared: 2 })).toEqual(['{"pos":1}'])
    expect(differences({ tags: [], recipes: { list: { onlyApp: ['r'], onlyGame: [] }, count: { differ: 2 } } })).toEqual(['onlyApp r', '数の違い 2'])
  })

  it('公開ライセンスの表示だけを、聞かずに読めるとする', () => {
    expect(['MIT', 'LGPL-3.0-or-later', 'GNU Lesser General Public License v3.0', 'CC0-1.0'].map(isOpenLicense)).toEqual([true, true, true, true])
    expect(['All Rights Reserved', 'ARR', 'CC BY-NC-SA 4.0', 'MIT and CC BY-NC-SA', 'Terrarium Licence', ''].map(isOpenLicense)).toEqual([false, false, false, false, false, false])
  })
})
