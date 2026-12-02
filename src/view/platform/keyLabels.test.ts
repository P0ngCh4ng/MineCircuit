import { describe, expect, it } from 'vitest'
import { isMacPlatform, keyLabel, withMacKeys } from './keyLabels'

describe('keyLabels', () => {
  it('Mac かどうかを navigator から決める', () => {
    expect(isMacPlatform({ userAgentData: { platform: 'macOS' } })).toBe(true)
    expect(isMacPlatform({ platform: 'MacIntel' })).toBe(true)
    expect(isMacPlatform({ platform: 'Win32' })).toBe(false)
    // platform が空なら userAgent を見る
    expect(isMacPlatform({ platform: '', userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)' })).toBe(true)
    expect(isMacPlatform({ userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)' })).toBe(false)
    expect(isMacPlatform({})).toBe(false)
    expect(isMacPlatform(undefined)).toBe(false)
  })

  it('Mac では Ctrl を ⌘、Alt を ⌥ と出す', () => {
    expect(keyLabel('Ctrl', true)).toBe('⌘')
    expect(keyLabel('Alt', true)).toBe('⌥')
    expect(keyLabel('Ctrl', false)).toBe('Ctrl')
    expect(withMacKeys('元に戻す（Ctrl+Z）', true)).toBe('元に戻す（⌘+Z）')
    expect(withMacKeys('Alt を押して離すと写す、Ctrl を押して離すと上書き', true)).toBe('⌥ を押して離すと写す、⌘ を押して離すと上書き')
  })

  it('Mac でなければ、文言をそのまま返す。単語の一部は置き換えない', () => {
    expect(withMacKeys('元に戻す（Ctrl+Z）', false)).toBe('元に戻す（Ctrl+Z）')
    expect(withMacKeys('Control と Alternate', true)).toBe('Control と Alternate')
  })

  it('引数を省くと、テストを動かしている環境で決める', () => {
    expect(keyLabel('Ctrl')).toBe(isMacPlatform() ? '⌘' : 'Ctrl')
    expect(withMacKeys('Ctrl+S')).toBe(isMacPlatform() ? '⌘+S' : 'Ctrl+S')
  })
})
