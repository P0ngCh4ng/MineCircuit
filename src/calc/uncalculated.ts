// 計算しないブロックを知らせる（docs/verification.md「完了の基準」の条件 1）。
// 動きがあるのに、このアプリが計算しないブロックの表を Mod ごとに持ち、設計図にあれば仮定の一覧に出す。

import type { Blueprint } from '../domain/blueprint'
import { addVec3, type Vec3 } from '../domain/vec3'
import { AssumptionLog } from './assumptionLog'
import type { CalcPlugin } from './calcPlugin'

/** Mod 1 つ分。names は namespace を除いた名前の正規表現、reason は計算しない動き */
export interface UncalculatedTable {
  readonly namespace: string
  readonly blocks: readonly { readonly names: RegExp; readonly reason: string }[]
}

export const UNCALCULATED_PLUGIN_ID = 'uncalculated'

/** そのブロックの、計算しない動き。なければ null */
export function uncalculatedReason(tables: readonly UncalculatedTable[], namespace: string, path: string): string | null {
  return tables.find((t) => t.namespace === namespace)?.blocks.find((b) => b.names.test(path))?.reason ?? null
}

interface Found {
  readonly id: string
  readonly reason: string
  readonly pos: Vec3
  count: number
}

/** ID ごとに、最初の位置と個数 */
function find(tables: readonly UncalculatedTable[], bp: Blueprint): Found[] {
  const found = new Map<string, Found>()
  for (const region of bp.regions) {
    region.forEachBlock((x, y, z, state) => {
      const reason = uncalculatedReason(tables, state.id.namespace, state.id.path)
      const pos = addVec3([x, y, z], region.offset)
      // 重なる位置は、先のリージョンだけを使う
      if (reason === null || bp.locate(pos)?.region !== region) return
      const id = state.id.toString()
      const same = found.get(id)
      if (same) same.count++
      else found.set(id, { id, reason, pos, count: 1 })
    })
  }
  return [...found.values()]
}

export function uncalculatedPlugin(tables: readonly UncalculatedTable[]): CalcPlugin {
  return {
    id: UNCALCULATED_PLUGIN_ID,
    label: '計算しないブロック',
    portKinds: [],
    supports: (bp) => tables.some((t) => bp.namespaces.has(t.namespace)) && find(tables, bp).length > 0,
    run: (bp) => {
      const log = new AssumptionLog()
      for (const f of find(tables, bp)) log.add(`${f.id}（${f.count} 個）は計算していない：${f.reason}`, f.pos)
      return Promise.resolve({ summary: [], issues: [], assumptions: log.list() })
    },
  }
}
