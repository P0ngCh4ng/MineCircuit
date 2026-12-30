import { describe, expect, it } from 'vitest'
import { madeShares, type MadePass, type MadeRecord } from './byproduct'

const made = (rate: number, passes: Record<string, MadePass>, takers: string[] = ['funnel']): MadeRecord => ({
  rate,
  passes: new Map(Object.entries(passes)),
  takers: new Set(takers),
})
const shares = (spills: boolean, main: MadeRecord, second: MadeRecord) => {
  const r = madeShares({ spills, items: new Map(Object.entries({ main, second })) })
  return [r.get('main'), r.get('second')]
}

describe('一緒にできた物が詰まったときの割合（TP-JAM-BYPRODUCT）', () => {
  it('[TP-JAM-BYPRODUCT] 止まる機械：別の場所で半分残る物があれば、もう片方も半分になる', () => {
    const main = made(2, { chest: { want: 2, left: 0, capacity: 10 } })
    const second = made(1, { belt: { want: 1, left: 0.5, capacity: 0.5 } })
    expect(shares(false, main, second)).toEqual([0.5, 1])
  })

  it('[TP-JAM-BYPRODUCT] 止まる機械：両方が通る場所で全部残る物は、もう片方をさらに減らさない', () => {
    const main = made(2, { belt: { want: 2, left: 0, capacity: 0 } })
    const second = made(1, { belt: { want: 1, left: 1, capacity: 0 } })
    expect(shares(false, main, second)).toEqual([1, 1])
  })

  it('[TP-JAM-BYPRODUCT] 止まらない石臼：先の枠の物が残れば、後の枠の物は出てこない', () => {
    const main = made(2, { belt: { want: 2, left: 1, capacity: 1 } })
    const second = made(1, { chest: { want: 1, left: 0, capacity: 10 } })
    expect(shares(true, main, second)).toEqual([1, 0])
  })

  it('[TP-JAM-BYPRODUCT] 止まらない石臼：同じ場所を通るなら、先の枠の物が使った余りだけ出てくる', () => {
    const main = made(2, { belt: { want: 2, left: 0, capacity: 2.5 } })
    const second = made(1, { belt: { want: 1, left: 0.5, capacity: 2.5 } })
    expect(shares(true, main, second)).toEqual([1, 0.5])
  })

  it('[TP-JAM-BYPRODUCT] 止まらない石臼：先の枠の物が残らず、通る場所も違えば、減らない', () => {
    const main = made(2, { chest: { want: 2, left: 0, capacity: 10 } })
    const second = made(1, { belt: { want: 1, left: 0, capacity: 10 } })
    expect(shares(true, main, second)).toEqual([1, 1])
  })
})
