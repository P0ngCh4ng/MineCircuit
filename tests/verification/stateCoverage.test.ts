// 状態ごとの試験台の抜けと、書類の数（docs/create-verification.md「状態ごとにゲームと比べる」）を調べる。
// 環境変数 MINECIRCUIT_STATES_OUT を渡すと、版ごとのフォルダに .nbt と、アプリの期待値（expected.json）を書き出す。
// MINECIRCUIT_MODPACK（Modpack かサーバーのフォルダ）も渡すと、期待値をそのレシピで計算する。渡さないと、加工する試験台の期待値は「加工しない」になる。
// MINECIRCUIT_CATALOG（正規表現）で、書き出す版を選べる。Modpack は1つしか渡せないので、ふつうは選んで動かす。
// 書き出し先はリポジトリの外にする。expected.json の形は scripts/gameCheck/ が読む形。
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import type { CalcMode, CalcModpack, CalcResult } from '../../src/calc/calcPlugin'
import { createBuiltinRegistry } from '../../src/calc/builtinPlugins'
import { runCreateStress } from '../../src/calc/create/createStressPlugin'
import { runPlugins } from '../../src/calc/pluginRegistry'
import type { VirtualPort } from '../../src/calc/virtualPort'
import type { Blueprint } from '../../src/domain/blueprint'
import type { Vec3 } from '../../src/domain/vec3'
import { inlineScriptRunner } from '../../src/io/modpack/kubejsScripts/runScripts'
import { ModpackLoader } from '../../src/io/modpack/modpackLoader'
import { expectedBlocks } from './expectedBlocks'
import { NodeFileSource } from './nodeFileSource'
import { addonCoverage } from './addonCoverage'
import { FORGE_STATE_COVERAGE, forGameOf, STATE_COVERAGE, type StateCoverage } from './stateCoverage'

const OUT = process.env.MINECIRCUIT_STATES_OUT ?? ''
/** 書き出す版を名前で選ぶ（正規表現） */
const CATALOG = new RegExp(process.env.MINECIRCUIT_CATALOG ?? '')
const ALL = [...STATE_COVERAGE, FORGE_STATE_COVERAGE]
const MODPACK_DIR = process.env.MINECIRCUIT_MODPACK ?? ''

function row(c: StateCoverage): string {
  const part = (total: number, missing: number, rigs: number) => `${total} | ${total - missing} | ${missing} | ${rigs}`
  return `| ${c.catalog.name} | ${part(c.kinetic.length, c.missing.size, c.rigs.length)} | ${part(c.items.length, c.itemMissing.size, c.itemRigs.length)} | ${part(c.fluids.length, c.fluidMissing.size, c.fluidRigs.length)} |`
}

/** ゲームの生データから中身を読める入れ物 */
const CONTAINERS = new Set(['minecraft:chest', 'minecraft:barrel', 'minecraft:hopper', 'create:depot', 'create:item_vault'])

const calc = (bp: Blueprint, ports: readonly VirtualPort[] = [], pack: CalcModpack | null = null, mode: CalcMode = 'saved') =>
  runCreateStress(bp, { pack, ports: [...ports], mode })

/** アプリと同じ組（アドオンの表つき）で計算する */
async function calcWithAddons(bp: Blueprint, pack: CalcModpack | null = null): Promise<CalcResult> {
  const [create] = await runPlugins(createBuiltinRegistry(), bp, pack, [], 'saved')
  if (create?.status !== 'ok') throw new Error('Create の計算に失敗した')
  return create.result
}

/** 物を入れる位置と、入れ物ごとに届くと計算した物 */
function itemRun(bp: Blueprint, result: CalcResult, ports: readonly VirtualPort[], touch: readonly (Vec3 | null)[]) {
  const moves = result.itemMoves ?? []
  const drops = ports.map((p, i) => {
    const id = String(bp.get(p.pos)?.id)
    // 処理しない粉砕ホイールの中心は、物を中に入れない。物は中心の上に残るか、はじかれる。下のデポに届かないことを比べる
    const refused = id === 'create:crushing_wheel_controller' && !moves.some((m) => m.from.join() === p.pos.join())
    return { pos: p.pos, item: p.items!.item!, id, ...(refused ? { refused } : {}), ...(touch[i] ? { touch: touch[i] } : {}) }
  })
  const containers: { pos: Vec3; id: string; items: string[]; passes?: true }[] = []
  for (let y = 0; y < bp.size[1]; y++) {
    bp.forEachInLayer(y, (pos, state) => {
      const at = pos.join()
      if (!CONTAINERS.has(String(state.id)) || drops.some((d) => d.pos.join() === at)) return
      const got = moves.filter((m) => m.to.join() === at && m.from.join() !== at).map((m) => m.item)
      // すぐ先へ出す入れ物は、中を読んだときに空のことがある。余分な物が届いていないかだけを比べる
      const passes = moves.some((m) => m.from.join() === at && m.to.join() !== at)
      containers.push({ pos: [...pos], id: String(state.id), items: [...new Set(got)].sort(), ...(passes ? { passes: true as const } : {}) })
    })
  }
  return { drops, containers }
}

describe('状態ごとの試験台', () => {
  for (const c of ALL) {
    it(`${c.catalog.name}：回るブロックのすべての状態に、試験台か、ない理由がある`, () => {
      expect([...c.missing].filter(([, reason]) => reason === '').map(([key]) => key)).toEqual([])
      expect(new Set(c.rigs.map((r) => r.id)).size).toBe(c.rigs.length)
    })

    it(`${c.catalog.name}：物を運ぶブロックのすべての状態に、試験台か、ない理由がある`, () => {
      expect([...c.itemMissing].filter(([, reason]) => reason === '' || reason === '置き方がない').map(([key]) => key)).toEqual([])
      expect(new Set(c.itemRigs.map((r) => r.id)).size).toBe(c.itemRigs.length)
    })
  }

  // Forge 1.20.1 の置き方は 6.0.10 と同じなので、計算で見るのは 6.0.10 だけにする
  for (const c of STATE_COVERAGE) {
    it(`${c.catalog.name}：物の試験台は、モーターの向きや回転数がぶつからず、確かめる状態のブロックを含む`, { timeout: 120_000 }, async () => {
      const wrong: string[] = []
      for (const r of [...c.itemRigs, ...c.nbtRigs, ...c.fanRigs]) {
        const bp = r.build().toBlueprint()
        const result = await calc(bp, r.ports)
        if (result.issues.some((i) => /壊れ|衝突|逆向き/.test(i.message)) || (result.rotations ?? []).some((x) => x.rpm === 0)) wrong.push(r.id)
        const placed = new Set(bp.regions[0]!.palette.map((s) => s.key))
        if (!r.states.every((s) => placed.has(s))) wrong.push(r.id)
      }
      expect(wrong).toEqual([])
    })

    it(`${c.catalog.name}：どの試験台でも、確かめる状態のブロックが計算の上で回る`, { timeout: 120_000 }, async () => {
      const still: string[] = []
      for (const r of c.rigs) {
        const bp = r.build().toBlueprint()
        const result = await calc(bp, [], null, r.mode)
        const turning = new Set((result.rotations ?? []).filter((x) => x.rpm !== 0).map((x) => bp.get(x.pos)!.key))
        if (!r.states.every((s) => turning.has(s))) still.push(r.id)
      }
      expect(still).toEqual([])
    })
  }

  it('アドオンの回るブロックのすべての状態に、試験台か、ない理由がある。どの試験台でも、確かめるブロックが計算の上で回る', { timeout: 120_000 }, async () => {
    for (const c of STATE_COVERAGE) {
      const addons = await addonCoverage(c.catalog.name)
      expect([...addons.missing].filter(([, reason]) => reason === '')).toEqual([])
      expect(new Set(addons.rigs.map((r) => r.id)).size).toBe(addons.rigs.length)
      const still: string[] = []
      for (const r of addons.rigs) {
        const bp = r.build().toBlueprint()
        const turning = new Set(((await calcWithAddons(bp)).rotations ?? []).filter((x) => x.rpm !== 0).map((x) => bp.get(x.pos)!.key))
        if (!r.states.every((s) => turning.has(s))) still.push(r.id)
      }
      expect(still).toEqual([])
      const doc = readFileSync(join(process.cwd(), 'docs', 'create-verification.md'), 'utf8').split('\n')
      const { length } = addons.states
      const cells = [length, length - addons.missing.size, addons.missing.size, addons.rigs.length]
      expect(doc.find((l) => l.startsWith(`| ${c.catalog.name} のアドオン |`))).toBe(`| ${c.catalog.name} のアドオン | ${cells.join(' | ')} |`)
    }
  })

  it('液体を通すブロックのすべての状態に、試験台か、ない理由がある', () => {
    for (const c of ALL) {
      expect([...c.fluidMissing].filter(([, reason]) => reason === '')).toEqual([])
      expect(new Set(c.fluidRigs.map((r) => r.id)).size).toBe(c.fluidRigs.length)
    }
  })

  it('書類の表の数が、数えた数と一致する', () => {
    const doc = readFileSync(join(process.cwd(), 'docs', 'create-verification.md'), 'utf8').split('\n')
    expect(ALL.map((c) => doc.find((l) => l.startsWith(`| ${c.catalog.name} |`)) ?? '行がない')).toEqual(ALL.map(row))
  })
})

describe.skipIf(!OUT)('状態ごとの試験台の書き出し', () => {
  for (const c of ALL.filter((x) => CATALOG.test(x.catalog.name))) {
    it(c.catalog.name, { timeout: 600_000 }, async () => {
      const dir = join(OUT, c.catalog.name)
      mkdirSync(dir, { recursive: true })
      const pack: CalcModpack | null = MODPACK_DIR ? await new ModpackLoader(new NodeFileSource(MODPACK_DIR), { scripts: inlineScriptRunner }).load() : null
      const expected: unknown[] = []
      const addons = (c === FORGE_STATE_COVERAGE ? [] : (await addonCoverage(c.catalog.name)).rigs).map((x) => ({ ...x, ports: [], touch: [], addon: true }))
      for (const r of [...addons, ...c.rigs.map((x) => ({ ...x, ports: [], touch: [], addon: false })), ...[...c.itemRigs, ...c.fluidRigs, ...c.nbtRigs, ...c.fanRigs].map((x) => ({ ...x, actions: undefined, mode: undefined, addon: false }))]) {
        const fx = forGameOf(c.catalog, r.build())
        const bp = fx.toBlueprint()
        const result = r.addon ? await calcWithAddons(bp, pack) : await calc(bp, r.ports, pack, r.mode)
        writeFileSync(join(dir, `${r.id}.nbt`), await fx.toNbtBytes())
        expected.push({
          id: r.id,
          ...(r.actions ? { actions: r.actions } : {}),
          title: r.title,
          states: r.states,
          statePositions: r.states.map((key) => fx.sortedBlocks().find((b) => b.state.key === key)!.pos),
          size: bp.size,
          breaks: result.issues.some((i) => /ゲームではブロックが壊れます|は壊れます/.test(i.message)),
          orderDependent: result.issues.some((i) => i.message.includes('置く順によって')),
          blocks: expectedBlocks(bp, result),
          itemRuns: r.ports.length ? [itemRun(bp, result, r.ports, r.touch)] : [],
        })
      }
      writeFileSync(join(dir, 'expected.json'), JSON.stringify(expected, null, 1), 'utf8')
      const missing = [...c.missing, ...c.itemMissing, ...c.fluidMissing].map(([state, reason]) => ({ state, reason }))
      writeFileSync(join(dir, 'missing.json'), JSON.stringify(missing, null, 1), 'utf8')
    })
  }
})
