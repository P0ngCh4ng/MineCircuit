// 回るブロックごとの期待値。scripts/gameCheck/ がゲームの値と比べる（docs/create-verification.md「画面なしのサーバーで比べる」）。
import type { CalcResult } from '../../src/calc/calcPlugin'
import { BROKEN_BELT_MESSAGE } from '../../src/calc/create/beltChain'
import type { Blueprint } from '../../src/domain/blueprint'
import type { Vec3 } from '../../src/domain/vec3'

export interface ExpectedBlock {
  readonly pos: Vec3
  readonly id: string
  readonly rpm: number
  readonly overloaded: boolean
  /** ネットワーク全体の、使う応力と供給（SU）。画面のプローブに出す数をそのまま使う */
  readonly stress?: number
  readonly capacity?: number
}

export function expectedBlocks(bp: Blueprint, result: CalcResult): ExpectedBlock[] {
  const networks = new Map(
    (result.probes ?? []).flatMap((p) => {
      const text = p.values.find((v) => v.label === 'ネットワーク')?.value.value ?? ''
      const m = /使用 ([\d,.]+) SU \/ 供給 ([\d,.]+) SU/.exec(text)
      const [stress, capacity] = (m?.slice(1) ?? []).map((n) => Number(n.replaceAll(',', '')))
      return m ? [[p.pos.join(), { stress, capacity }] as const] : []
    }),
  )
  // 壊れたベルトの区間で回転数があるのは、シャフトになって残る区間（ST-LINK-BELT-CHAIN）
  const shafts = new Set(result.issues.flatMap((i) => (i.message === BROKEN_BELT_MESSAGE ? (i.positions ?? []).map((p) => p.join()) : [])))
  return (result.rotations ?? []).map((r) => ({
    pos: r.pos,
    id: shafts.has(r.pos.join()) ? 'create:shaft' : String(bp.get(r.pos)?.id),
    rpm: r.rpm,
    overloaded: r.overloaded,
    ...networks.get(r.pos.join()),
  }))
}
