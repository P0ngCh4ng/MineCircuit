import { describe, expect, it } from 'vitest'
import { scriptTicks } from './scriptTime'

describe('scriptTicks（TP-KJS-TIME。#342）', () => {
  it('数は小数を切り捨てた tick。負の数・数でないものは null。文字は読み方がなければ null', () => {
    expect(scriptTicks(40.9, 'kubejs6')).toBe(40)
    expect(scriptTicks(40, null)).toBe(40)
    expect(scriptTicks(-1, '2101')).toBeNull()
    expect(scriptTicks(Number.NaN, '2101')).toBeNull()
    expect(scriptTicks(undefined, 'kubejs6')).toBeNull()
    expect(scriptTicks({}, '2101')).toBeNull()
    expect(scriptTicks('10s', null)).toBeNull()
  })

  it('KubeJS 6：数と単位を前から探して足す。t があれば tick とミリ秒 ÷ 50、なければミリ秒 ÷ 50', () => {
    const t = (s: string) => scriptTicks(s, 'kubejs6')
    expect(t('5t')).toBe(5)
    expect(t('1t 1t')).toBe(2)
    expect(t('1s')).toBe(20)
    expect(t('1h')).toBe(72000)
    expect(t('1d')).toBe(1728000)
    expect(t('1w')).toBe(12096000)
    expect(t('1M')).toBe((31556952 / 12) * 20)
    expect(t('1y')).toBe(31556952 * 20)
    // ns はミリ秒に切り捨ててから足す
    expect(t('99999999ns')).toBe(1)
    // m を ms より先に試す
    expect(t('1ms')).toBe(1200)
    expect(t('nothing')).toBe(0)
  })

  it('KubeJS 2101：前から <数><単位> を読む。t があれば tick とナノ秒 ÷ 50000000、なければミリ秒 ÷ 50。読めなければ投げる', () => {
    const t = (s: string) => scriptTicks(s, '2101')
    expect(t(' 1.5 t ')).toBe(1)
    expect(t('1t 50ms')).toBe(2)
    expect(t('100ns 1ms')).toBe(0)
    expect(t('1m 1h')).toBe(1200 + 72000)
    expect(t('1d')).toBe(1728000)
    expect(t('1w')).toBe(12096000)
    expect(t('1M')).toBe(2629746 * 20)
    expect(t('1y')).toBe(31556952 * 20)
    expect(t('-1s')).toBeNull()
    for (const bad of ['', '   ', 's', '10', '10 seconds', '-s', '1.2.3s']) expect(() => t(bad)).toThrow(/処理時間/)
  })
})
