// アドオンの規則の試験台（tests/fixtures/create/addonRuleRigs.ts）の期待値。書き出し（addonRuleRigsExport.test.ts・addonPlantExport.test.ts）が使う。
import { createBuiltinRegistry } from '../../src/calc/builtinPlugins'
import type { CalcModpack, CalcResult } from '../../src/calc/calcPlugin'
import { runPlugins } from '../../src/calc/pluginRegistry'
import type { VirtualPort } from '../../src/calc/virtualPort'
import type { Blueprint } from '../../src/domain/blueprint'
import type { Vec3 } from '../../src/domain/vec3'
import type { AddonRuleRig } from '../fixtures/create/addonRuleRigs'
import { expectedBlocks } from './expectedBlocks'
import { madeFluids, madeInPlace } from './madeInPlace'

/** ゲームの生データから中身を読める入れ物 */
const CONTAINERS = new Set(['minecraft:chest', 'minecraft:hopper', 'create:depot', 'create:basin'])

async function calc(bp: Blueprint, pack: CalcModpack, ports: readonly VirtualPort[]): Promise<CalcResult> {
  const [create] = await runPlugins(createBuiltinRegistry(), bp, pack, [...ports], 'running')
  if (create?.status !== 'ok') throw new Error('Create の計算に失敗した')
  return create.result
}

function itemRun(bp: Blueprint, result: CalcResult, ports: readonly VirtualPort[]) {
  const drops = ports.map((p) => ({ pos: p.pos, item: p.items!.item! }))
  const items = drops.map((d) => d.item)
  const moves = result.itemMoves ?? []
  const containers: { pos: Vec3; id: string; items: string[]; dropped?: string[]; passes?: true }[] = []
  for (let y = 0; y < bp.size[1]; y++) {
    bp.forEachInLayer(y, (pos, state) => {
      const at = pos.join()
      const id = String(state.id)
      if (!CONTAINERS.has(id)) return
      const isDrop = drops.some((d) => d.pos.join() === at)
      // ベイスンは、入れた物が残っているか、液体に変わったかを見る
      if (id === 'create:basin') containers.push({ pos: [...pos], id, items: madeFluids(result, pos), dropped: items })
      else if (isDrop && id === 'create:depot') containers.push({ pos: [...pos], id, items: madeInPlace(result, pos, items), dropped: items })
      else if (!isDrop) {
        const passes = moves.some((m) => m.from.join() === at && m.to.join() !== at)
        const got = moves.filter((m) => m.to.join() === at && m.from.join() !== at).map((m) => m.item)
        containers.push({ pos: [...pos], id, items: [...new Set(got)].sort(), ...(passes ? { passes: true as const } : {}) })
      }
    })
  }
  return { drops, containers }
}

export async function addonRuleExpected(r: AddonRuleRig, pack: CalcModpack) {
  const bp = (r.saved ?? r.build)().toBlueprint()
  const ports = r.ports ?? []
  const result = await calc(bp, pack, ports)
  const palette = new Set<string>()
  for (let y = 0; y < bp.size[1]; y++) bp.forEachInLayer(y, (_, state) => palette.add(String(state.id)))
  return {
    id: r.id,
    title: r.title,
    size: bp.size,
    palette: [...palette].sort(),
    orderDependent: [...result.issues, ...result.assumptions].some((i) => i.message.includes('置く順によって')),
    breaks: result.issues.some((i) => i.message.includes('ゲームではブロックが壊れます')),
    ...(r.actions ? { actions: r.actions } : {}),
    ...(r.loader ? { loader: r.loader } : {}),
    blocks: expectedBlocks(bp, result),
    itemRuns: ports.length > 0 ? [itemRun(bp, result, ports)] : [],
  }
}
