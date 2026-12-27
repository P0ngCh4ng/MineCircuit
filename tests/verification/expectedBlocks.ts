// 回るブロックごとの期待値。scripts/gameCheck/ がゲームの値と比べる（docs/create-verification.md「画面なしのサーバーで比べる」）。
import type { CalcResult } from '../../src/calc/calcPlugin'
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
  return (result.rotations ?? []).map((r) => ({
    pos: r.pos,
    id: String(bp.get(r.pos)?.id),
    rpm: r.rpm,
    overloaded: r.overloaded,
    ...networks.get(r.pos.join()),
  }))
}
