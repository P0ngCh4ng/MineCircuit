// 回らない・物を運ばない・液体を通さないブロックの試験台の抜けと、書類の数（docs/create-verification.md「状態ごとにゲームと比べる」）を調べる。
// 環境変数 MINECIRCUIT_INERT_OUT を渡すと、版ごとのフォルダに、INERT_FOLDER 個ずつのフォルダに分けて書き出す（1回でサーバーに置ける数に限りがあるため）。
// MINECIRCUIT_INERT_ONLY（正規表現）で、書き出す試験台を名前で選べる。MINECIRCUIT_INERT_SHIFT（整数）で、水とモーターを付ける面をずらせる。
// MINECIRCUIT_CATALOG（正規表現）で、書き出す版を選べる。
// MINECIRCUIT_INERT_SWAP=1 で、期待値はそのままに、確かめるブロックだけを、回る・物を持つ・液体を通すブロックに替える（比べ方が働くことを確かめる）。
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import type { CalcModpack } from '../../src/calc/calcPlugin'
import { inlineScriptRunner } from '../../src/io/modpack/kubejsScripts/runScripts'
import { ModpackLoader } from '../../src/io/modpack/modpackLoader'
import { swapInert, type InertStateRig } from '../fixtures/create/inertStateRigs'
import { addonInertCoverage } from './addonCoverage'
import { CATALOGS, FORGE_1_20_1 } from './createBlockCatalog'
import { calcInert, inertExpected } from './inertExpected'
import { NodeFileSource } from './nodeFileSource'
import { FORGE_STATE_COVERAGE, forGameOf, inertCoverage, STATE_COVERAGE, statesToCompare } from './stateCoverage'

const OUT = process.env.MINECIRCUIT_INERT_OUT ?? ''
const MODPACK_DIR = process.env.MINECIRCUIT_MODPACK ?? ''
const ONLY = new RegExp(process.env.MINECIRCUIT_INERT_ONLY ?? '')
const SWAP = process.env.MINECIRCUIT_INERT_SWAP === '1'
/** 1つのフォルダに入れる試験台の数 */
const INERT_FOLDER = 800

const SHIFT = Number(process.env.MINECIRCUIT_INERT_SHIFT ?? 0)
/** 書き出す版を名前で選ぶ（正規表現） */
const CATALOG = new RegExp(process.env.MINECIRCUIT_CATALOG ?? '')
/** 回らないが、シャフトを通すので、外すと回転が変わるブロック（AD-CN-CROSS） */
const PASSES_SHAFTS = /^create_connected:(.+_)?cross_connector$/
const INERT = [...[...CATALOGS, FORGE_1_20_1].map((c) => inertCoverage(c, SHIFT)), ...(await Promise.all([...CATALOGS, FORGE_1_20_1].map((c) => addonInertCoverage(c.name, SHIFT))))]

describe('回らない・物を運ばない・液体を通さないブロックの、状態ごとの試験台', () => {
  for (const c of INERT) {
    it.skipIf(c.catalog.name.endsWith('-addons'))(`${c.catalog.name}：すべての状態が、上の3種類か、この種類に入る`, () => {
      const compared = [...STATE_COVERAGE, FORGE_STATE_COVERAGE].find((s) => s.catalog.name === c.catalog.name)!
      const before = new Set([...compared.kinetic, ...compared.items, ...compared.fluids].map((s) => s.key))
      const all = Object.keys(c.catalog.blocks).flatMap((id) => statesToCompare(c.catalog, id))
      const rest = new Set(c.states.map((s) => s.key))
      expect(all.filter((s) => before.has(s.key) === rest.has(s.key)).map((s) => s.key)).toEqual([])
      expect(before.size + rest.size).toBe(all.length)
    })

    it(`${c.catalog.name}：すべての状態に、試験台か、ない理由がある`, () => {
      expect([...c.missing].filter(([, reason]) => reason === '')).toEqual([])
      expect(new Set(c.rigs.map((r) => r.id)).size).toBe(c.rigs.length)
      expect(c.rigs.length + c.missing.size).toBe(c.states.length)
    })

    it.runIf(!OUT && c.catalog !== FORGE_1_20_1)(`${c.catalog.name}：確かめるブロックを外しても、計算の回転数と応力は変わらない`, { timeout: 600_000 }, async () => {
      const wrong: string[] = []
      // 計算は ID で扱いを決めるので、ID ごとに、最初と最後の状態で見る。全部の状態は、書き出してゲームと比べる
      const byId = new Map<string, InertStateRig[]>()
      for (const r of c.rigs) {
        const id = r.state.split('[')[0]!
        if (PASSES_SHAFTS.test(id)) continue
        byId.set(id, [...(byId.get(id) ?? []), r])
      }
      const some = [...byId.values()].flatMap((rigs) => [...new Set([rigs[0]!, rigs.at(-1)!])])
      for (const r of some) {
        const fx = r.build()
        const { blocks } = await inertExpected(r, fx.toBlueprint(), null)
        for (const p of [r.turn, r.item, r.water]) fx.remove(p)
        const without = await calcInert(r, fx.toBlueprint())
        const same = without.rotations!.map((x) => [x.pos.join(), x.rpm, x.overloaded].join()).join(' ')
        if (blocks.map((b) => [b.pos.join(), b.rpm, b.overloaded].join()).join(' ') !== same || !blocks.some((b) => b.rpm !== 0)) wrong.push(r.id)
      }
      expect(wrong).toEqual([])
    })
  }

  it('書類の表の数が、数えた数と一致する', () => {
    const doc = readFileSync(join(process.cwd(), 'docs', 'create-verification.md'), 'utf8').split('\n')
    for (const c of INERT) {
      const name = `| ${c.catalog.name} の残り |`
      expect(doc.find((l) => l.startsWith(name))).toBe(`${name} ${[c.states.length, c.rigs.length, c.missing.size, c.rigs.length].join(' | ')} |`)
    }
  })
})

describe.skipIf(!OUT)('回らない・物を運ばない・液体を通さないブロックの試験台の書き出し', () => {
  for (const c of INERT.filter((x) => CATALOG.test(x.catalog.name))) {
    it(c.catalog.name, { timeout: 1_200_000 }, async () => {
      const pack: CalcModpack | null = MODPACK_DIR ? await new ModpackLoader(new NodeFileSource(MODPACK_DIR), { scripts: inlineScriptRunner }).load() : null
      const rigs = c.rigs.filter((r) => ONLY.test(r.id))
      for (let n = 0; n < rigs.length; n += INERT_FOLDER) {
        const dir = join(OUT, c.catalog.name, String(n / INERT_FOLDER + 1).padStart(2, '0'))
        mkdirSync(dir, { recursive: true })
        const expected: unknown[] = []
        for (const r of rigs.slice(n, n + INERT_FOLDER)) {
          const fx = forGameOf(c.catalog, r.build())
          expected.push(await inertExpected(r, fx.toBlueprint(), pack))
          if (SWAP) swapInert(r, fx)
          writeFileSync(join(dir, `${r.id}.nbt`), await fx.toNbtBytes())
        }
        writeFileSync(join(dir, 'expected.json'), JSON.stringify(expected), 'utf8')
      }
      const missing = [...c.missing].map(([state, reason]) => ({ state, reason }))
      writeFileSync(join(OUT, `${c.catalog.name}-missing.json`), JSON.stringify(missing, null, 1), 'utf8')
    })
  }
})
