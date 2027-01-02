// 試験台に落とす物と、届くと計算した物の期待値。scripts/gameCheck/run.mjs が読む形にする。
import type { CalcResult } from '../../src/calc/calcPlugin'
import type { VirtualPort } from '../../src/calc/virtualPort'
import type { Blueprint } from '../../src/domain/blueprint'
import type { Vec3 } from '../../src/domain/vec3'

/** ゲームの生データから中身を読める入れ物 */
const CONTAINERS = new Set(['minecraft:chest', 'minecraft:barrel', 'minecraft:hopper', 'create:depot', 'create:item_vault'])

/** 物を入れる位置と、入れ物ごとに届くと計算した物 */
export function itemRun(bp: Blueprint, result: CalcResult, ports: readonly VirtualPort[], touch: readonly (Vec3 | null)[]) {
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
