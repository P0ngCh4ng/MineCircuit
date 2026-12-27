// scripts/gameCheck/compare.mjs（ゲームの値と期待値の比べ方）のテスト。サーバーは使わない。
import { describe, expect, it } from 'vitest'
// @ts-expect-error 型のない .mjs（scripts/ は Node で直に動かす）
import { compareRig, parseBlockData, rigOrigin, skipReason } from '../../scripts/gameCheck/compare.mjs'

const line = (pos: string, tag: string) => `[12:00:00] [Server thread/INFO]: ${pos} has the following block data: ${tag}`
const rig = (blocks: { rpm: number; overloaded?: boolean }[]) => ({
  id: 'r',
  title: 'r',
  blocks: blocks.map((b, i) => ({ pos: [i, 1, 0], id: 'create:shaft', overloaded: false, ...b })),
})

describe('ゲームの値との比較', () => {
  it('試験台どうしは離れた位置に置く', () => {
    const at = Array.from({ length: 60 }, (_, i) => String(rigOrigin(i)))
    expect(new Set(at).size).toBe(60)
  })

  it('回転数と過負荷を読む。Speed がなければ 0', () => {
    const got = parseBlockData(
      [
        line('64, 101, 0', '{Speed: -16.0f, Network: {AddedCapacity: 0.0f, Stress: 300.0f, Id: 5L, Capacity: 256.0f, Size: 2}, id: "create:shaft"}'),
        line('65, 101, 0', '{id: "create:shaft", NeedsSpeedUpdate: 1b}'),
        '[12:00:00] [Server thread/INFO]: No entity was found',
      ],
      [64, 100, 0],
    )
    expect(got.get('0,1,0')).toEqual({ speed: -16, overloaded: true })
    expect(got.get('1,1,0')).toEqual({ speed: 0, overloaded: false })
    expect(got.size).toBe(2)
  })

  it('同じなら違いはなく、回転数・過負荷・なくなったブロックの違いを出す', () => {
    const measured = new Map([
      ['0,1,0', { speed: 16, overloaded: false }],
      ['1,1,0', { speed: 32, overloaded: true }],
    ])
    expect(compareRig(rig([{ rpm: 16 }]), measured).differ).toEqual([])
    expect(compareRig(rig([{ rpm: -16 }, { rpm: 32 }, { rpm: 8 }]), measured).differ).toHaveLength(3)
  })

  it('壊れると計算した試験台は、壊れたかだけを比べる', () => {
    const r = { ...rig([{ rpm: 0 }]), breaks: true }
    expect(compareRig(r, new Map()).differ).toEqual([])
    expect(compareRig(r, new Map([['0,1,0', { speed: 16, overloaded: false }]])).differ).toHaveLength(1)
  })

  it('Mod がない試験台と、人の操作が要る試験台は比べない', () => {
    const mods = new Set(['minecraft', 'create'])
    expect(skipReason(rig([{ rpm: 0 }]), mods)).toBeNull()
    expect(skipReason(rig([{ rpm: 0 }]), new Set(['minecraft']))).toContain('create')
    expect(skipReason({ ...rig([{ rpm: 0 }]), id: 'power-5-windmill-working' }, mods)).toContain('組み立て')
  })
})
