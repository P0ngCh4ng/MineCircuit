import { describe, expect, it } from 'vitest'
import { resolved } from './provenance'
import { markUnverified } from './unverified'

const item = { label: '処理時間', value: resolved('30 tick', 'builtin') }

describe('markUnverified', () => {
  it('使った規則のどれかが未確認なら印を付ける', () => {
    expect(markUnverified(item, ['A', 'B'], new Set(['B']))).toEqual({ ...item, unverified: true })
  })

  it('使った規則がどれも確認済みなら、印を付けない', () => {
    expect(markUnverified(item, ['A'], new Set(['B']))).toEqual(item)
  })
})
