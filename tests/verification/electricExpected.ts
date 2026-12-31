// Crafts & Additions の電気の試験台（tests/fixtures/createaddition/electricRigs.ts）の期待値。書き出し（electricRigsExport.test.ts・addonPlantExport.test.ts）が使う。
import { createBuiltinRegistry } from '../../src/calc/builtinPlugins'
import type { CalcModpack } from '../../src/calc/calcPlugin'
import { runPlugins } from '../../src/calc/pluginRegistry'
import type { ElectricRig } from '../fixtures/createaddition/electricRigs'
import { expectedBlocks } from './expectedBlocks'

export async function electricExpected(rig: ElectricRig, pack: CalcModpack | null) {
  const bp = rig.fixture.toBlueprint()
  const outcomes = await runPlugins(createBuiltinRegistry(), bp, pack, [], 'running')
  const results = outcomes.map((o) => {
    if (o.status === 'error') throw new Error(`${rig.id}：${o.message}`)
    return o.result
  })
  const create = results.find((r) => r.rotations)!
  // 電気が足りないネットワークのモーター。どれが先に電気を受け取るかはゲームの動く順で変わるので、組で比べる
  const short = new Map(
    results.flatMap((r) =>
      r.issues
        .filter((i) => i.message.includes('回ったり止まったりを繰り返します'))
        .flatMap((i, group) => (i.positions ?? [i.pos!]).map((p) => [String(p), { group, alone: (i.positions ?? []).length < 2 }] as const)),
    ),
  )
  const blocks = expectedBlocks(bp, create)
  // 回ったり止まったりするモーターと、それが回す軸は、1回の読み取りでは比べられない。motors だけで比べる
  const motors = blocks
    .filter((b) => b.id === 'createaddition:electric_motor')
    .map((b) => {
      const s = short.get(String(b.pos))
      if (!s) return { pos: b.pos, want: b.rpm !== 0 ? 'on' : 'off' }
      return s.alone ? { pos: b.pos, want: 'cycle' } : { pos: b.pos, want: 'short', group: s.group }
    })
  const cycles = motors.some((m) => m.want === 'cycle' || m.want === 'short')
  return {
    id: rig.id,
    title: rig.rules.join('・'),
    size: bp.size,
    palette: [...new Set(bp.regions[0]!.palette.map((s) => String(s.id)))],
    orderDependent: false,
    breaks: false,
    blocks: cycles ? [] : blocks,
    motors,
    itemRuns: [],
  }
}
