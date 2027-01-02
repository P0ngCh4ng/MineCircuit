// Create: Connected の試験台（tests/fixtures/createconnected/ccRigs.ts）を書き出す（docs/create-connected.md「ゲームとの比べ方」）。
// 環境変数 MINECIRCUIT_CONNECTED_OUT（書き出すフォルダ。リポジトリの外）と MINECIRCUIT_MODPACK（サーバーのフォルダ）を渡したときだけ書き出す。
import { mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { createBuiltinRegistry } from '../../src/calc/builtinPlugins'
import type { CalcModpack } from '../../src/calc/calcPlugin'
import { runPlugins } from '../../src/calc/pluginRegistry'
import { ModpackLoader } from '../../src/io/modpack/modpackLoader'
import { forgeFluids } from '../fixtures/create/forgeFluids'
import type { FactoryRig } from '../fixtures/create/lineParts'
import { CONNECTED_RIGS, type ConnectedRig } from '../fixtures/createconnected/ccRigs'
import { expectedBlocks } from './expectedBlocks'
import { factoryExpected } from './factoryExpected'
import { itemRun } from './itemRun'
import { NodeFileSource } from './nodeFileSource'

const OUT = process.env.MINECIRCUIT_CONNECTED_OUT ?? ''
const MODPACK_DIR = process.env.MINECIRCUIT_MODPACK ?? ''

const KEEPS_NETWORK = new Set(['create_connected:kinetic_battery', 'create_connected:centrifugal_clutch', 'create_connected:freewheel_clutch'])

/**
 * 止まっている電池の応力の値は、前に入っていたネットワークの値が残るだけなので比べない。
 * 切れている遠心クラッチとフリーホイールも、切れた側のネットワークの値が残る
 */
function comparable(b: ReturnType<typeof expectedBlocks>[number]): Partial<typeof b> {
  if (!KEEPS_NETWORK.has(b.id) || b.rpm !== 0) return b
  const { stress: _stress, capacity: _capacity, ...rest } = b
  return rest
}

async function expected(r: ConnectedRig, pack: CalcModpack | null) {
  const bp = r.build().mapNbt(forgeFluids).toBlueprint()
  const ports = [...(r.ports ?? [])]
  const [create] = await runPlugins(createBuiltinRegistry(), bp, pack, ports, 'running')
  if (create?.status !== 'ok') throw new Error(`Create の計算に失敗した：${r.id}`)
  const { result } = create
  const broken = new Set(result.assumptions.flatMap((a) => (a.pos && a.message.includes('シアピンが壊れる') ? [a.pos.join()] : [])))
  const blocks = expectedBlocks(bp, result)
  const palette = new Set<string>()
  bp.forEachBlock((_, state) => palette.add(String(state.id)))
  return {
    id: r.id,
    title: r.title,
    size: bp.size,
    palette: [...palette].sort(),
    orderDependent: [...result.issues, ...result.assumptions].some((i) => i.message.includes('置く順によって')),
    breaks: result.issues.some((i) => i.message.includes('ゲームではブロックが壊れます')),
    blocks: blocks.filter((b) => !broken.has(b.pos.join())).map(comparable),
    gone: blocks.filter((b) => broken.has(b.pos.join())).map(({ pos, id }) => ({ pos, id })),
    ...(r.actions ? { actions: r.actions } : {}),
    itemRuns: ports.length > 0 && !r.flow ? [itemRun(bp, result, ports, [])] : [],
    ...(r.flow ? { flow: factoryExpected({ title: r.title } as FactoryRig, r.id, bp, result, ports).flow } : {}),
  }
}

describe('Create: Connected の試験台', () => {
  it('名前が重ならず、どれも回るブロックがあり、比べられる', async () => {
    expect(new Set(CONNECTED_RIGS.map((r) => r.id)).size).toBe(CONNECTED_RIGS.length)
    for (const r of CONNECTED_RIGS) {
      const e = await expected(r, null)
      expect(e.blocks.some((b) => b.rpm !== 0) || e.itemRuns.length > 0 || 'flow' in e, r.id).toBe(true)
      expect([e.orderDependent, e.breaks], r.id).toEqual([false, false])
    }
  })

  it.skipIf(!OUT || !MODPACK_DIR)('.nbt と期待値を書き出す', { timeout: 600_000 }, async () => {
    rmSync(OUT, { recursive: true, force: true })
    mkdirSync(OUT, { recursive: true })
    const pack = await new ModpackLoader(new NodeFileSource(MODPACK_DIR)).load()
    const rows = []
    for (const r of CONNECTED_RIGS) {
      writeFileSync(join(OUT, `${r.id}.nbt`), await r.build().mapNbt(forgeFluids).toNbtBytes())
      rows.push(await expected(r, pack))
    }
    writeFileSync(join(OUT, 'expected.json'), JSON.stringify(rows, null, 1), 'utf8')
  })
})
