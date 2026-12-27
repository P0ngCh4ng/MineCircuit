import { describe, expect, it } from 'vitest'
import { reachable, solveFlow } from './energyFlow'

describe('[CA-FLOW] 電気の流れ', () => {
  it('道の向きにだけ届く', () => {
    const edges = [{ from: 0, to: 1, cap: 1 }, { from: 2, to: 1, cap: 1 }, { from: 1, to: 3, cap: 1 }]
    expect([...reachable(4, edges, [0])]).toEqual([0, 1, 3])
  })

  it('上限を守って届く量を求める。足りないときは、分け合う相手も足りないとする', () => {
    // 0 → 1（上限 10）→ 2・3。4 は 0 から直に受け取るので、分け合わない
    const edges = [{ from: 0, to: 1, cap: 10 }, { from: 1, to: 2, cap: Infinity }, { from: 1, to: 3, cap: Infinity }, { from: 0, to: 4, cap: 5 }]
    const r = solveFlow(edges, [Infinity, 0, 0, 0, 0], [0, 0, 6, 6, 5])
    expect(r.met[2]! + r.met[3]!).toBe(10)
    expect(r.met[4]).toBe(5)
    expect([...r.short].sort()).toEqual([2, 3])
    expect(solveFlow(edges, [Infinity, 0, 0, 0, 0], [0, 0, 6, 4, 5]).short.size).toBe(0)
  })

  it('先に選んだ道を変えて、全部に届ける', () => {
    // 0 は 2 と 3 へ、1 は 2 へだけ出せる。0 が 2 に出すと 3 が足りないので、付け替える
    const edges = [{ from: 0, to: 2, cap: 5 }, { from: 0, to: 3, cap: 5 }, { from: 1, to: 2, cap: 5 }]
    expect(solveFlow(edges, [5, 5, 0, 0], [0, 0, 5, 5])).toEqual({ met: [0, 0, 5, 5], short: new Set() })
  })
})
