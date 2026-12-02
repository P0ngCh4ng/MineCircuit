import { describe, expect, it } from 'vitest'
import { isTextInputTarget, resolveKeyAction, type KeyInput } from './keymap'
import { TOOL_CATALOG } from './toolCatalog'

function k(key: string, mods: Partial<Omit<KeyInput, 'key'>> = {}): KeyInput {
  return { key, shiftKey: false, ctrlKey: false, metaKey: false, altKey: false, ...mods }
}

describe('resolveKeyAction', () => {
  it('V / M / C / S / P / O / B / E / I でツールを切り替える（大文字・小文字とも）', () => {
    const expected = { v: 'select', m: 'measure', c: 'network', s: 'sameBlock', p: 'probe', o: 'port', b: 'place', e: 'erase', i: 'pick', l: 'belt' }
    for (const [key, id] of Object.entries(expected)) {
      expect(resolveKeyAction(k(key))).toEqual({ type: 'tool', id })
      expect(resolveKeyAction(k(key.toUpperCase()))).toEqual({ type: 'tool', id })
    }
  })

  it('R は水平、Shift+R は縦に回す', () => {
    expect(resolveKeyAction(k('r'))).toEqual({ type: 'rotateBrush', vertical: false, overwrite: false })
    expect(resolveKeyAction(k('R', { shiftKey: true }))).toEqual({ type: 'rotateBrush', vertical: true, overwrite: false })
    // Ctrl+R は、範囲を回すときにほかのブロックを上書きする
    expect(resolveKeyAction(k('r', { ctrlKey: true }))).toEqual({ type: 'rotateBrush', vertical: false, overwrite: true })
  })

  it('Ctrl+Z / Ctrl+Y（Mac は Cmd）で元に戻す・やり直す', () => {
    expect(resolveKeyAction(k('z', { ctrlKey: true }))).toEqual({ type: 'undo' })
    expect(resolveKeyAction(k('y', { ctrlKey: true }))).toEqual({ type: 'redo' })
    expect(resolveKeyAction(k('z', { metaKey: true }))).toEqual({ type: 'undo' })
    // Mac でよく使う Cmd+Shift+Z もやり直す
    expect(resolveKeyAction(k('Z', { metaKey: true, shiftKey: true }))).toEqual({ type: 'redo' })
    expect(resolveKeyAction(k('z', { ctrlKey: true, shiftKey: true }))).toEqual({ type: 'redo' })
  })

  it('そのほかのキー', () => {
    expect(resolveKeyAction(k('Delete'))).toEqual({ type: 'deleteSelection' })
    // Mac の delete キーは Backspace を送る
    expect(resolveKeyAction(k('Backspace'))).toEqual({ type: 'deleteSelection' })
    expect(resolveKeyAction(k('g'))).toEqual({ type: 'toggleGrid' })
    expect(resolveKeyAction(k('PageUp'))).toEqual({ type: 'layerUp' })
    expect(resolveKeyAction(k('PageDown'))).toEqual({ type: 'layerDown' })
    expect(resolveKeyAction(k('Escape'))).toEqual({ type: 'clearSelection' })
  })

  it('矢印キーで範囲を水平に、Shift+PageUp / PageDown で上下に動かす。Ctrl で上書き', () => {
    expect(resolveKeyAction(k('ArrowUp'))).toEqual({ type: 'moveSelection', direction: 'up', overwrite: false })
    expect(resolveKeyAction(k('ArrowLeft', { ctrlKey: true }))).toEqual({ type: 'moveSelection', direction: 'left', overwrite: true })
    expect(resolveKeyAction(k('PageUp', { shiftKey: true }))).toEqual({ type: 'moveSelection', direction: 'raise', overwrite: false })
    expect(resolveKeyAction(k('PageDown', { shiftKey: true, ctrlKey: true }))).toEqual({
      type: 'moveSelection',
      direction: 'lower',
      overwrite: true,
    })
    expect(resolveKeyAction(k('ArrowUp', { shiftKey: true }))).toEqual({ type: 'growSelection', direction: 'up', shrink: false })
    expect(resolveKeyAction(k('ArrowLeft', { shiftKey: true, ctrlKey: true }))).toEqual({ type: 'growSelection', direction: 'left', shrink: true })
    expect(resolveKeyAction(k('ArrowUp', { altKey: true }))).toBeNull()
  })

  it('Ctrl+C / X / V / D でコピー・切り取り・貼り付け・複製（#133）', () => {
    expect(resolveKeyAction(k('c', { ctrlKey: true }))).toEqual({ type: 'copySelection' })
    expect(resolveKeyAction(k('X', { metaKey: true }))).toEqual({ type: 'cutSelection' })
    expect(resolveKeyAction(k('v', { ctrlKey: true }))).toEqual({ type: 'paste' })
    expect(resolveKeyAction(k('d', { ctrlKey: true }))).toEqual({ type: 'duplicateSelection' })
    expect(resolveKeyAction(k('v', { ctrlKey: true, shiftKey: true }))).toBeNull()
  })

  it('Ctrl+S（Mac は Cmd+S）で書き出す（#151）', () => {
    expect(resolveKeyAction(k('s', { ctrlKey: true }))).toEqual({ type: 'export' })
    expect(resolveKeyAction(k('S', { metaKey: true }))).toEqual({ type: 'export' })
    expect(resolveKeyAction(k('s', { ctrlKey: true, shiftKey: true }))).toBeNull()
    expect(resolveKeyAction(k('s', { ctrlKey: true, altKey: true }))).toBeNull()
    // Ctrl なしの S は同じブロックのツール（#163）
    expect(resolveKeyAction(k('s'))).toEqual({ type: 'tool', id: 'sameBlock' })
  })

  it('1〜9 でクイックバーのマスを選ぶ。0 と Shift・Ctrl・Alt つきは選ばない（#197）', () => {
    expect(resolveKeyAction(k('1'))).toEqual({ type: 'quickSlot', index: 0 })
    expect(resolveKeyAction(k('9'))).toEqual({ type: 'quickSlot', index: 8 })
    expect(resolveKeyAction(k('0'))).toBeNull()
    expect(resolveKeyAction(k('1', { ctrlKey: true }))).toBeNull()
    expect(resolveKeyAction(k('1', { altKey: true }))).toBeNull()
    expect(resolveKeyAction(k('!', { shiftKey: true }))).toBeNull()
  })

  it('Ctrl+A（Mac は Cmd+A）で全体を選び、F で範囲を塗る', () => {
    expect(resolveKeyAction(k('a', { ctrlKey: true }))).toEqual({ type: 'selectAll' })
    expect(resolveKeyAction(k('A', { metaKey: true }))).toEqual({ type: 'selectAll' })
    expect(resolveKeyAction(k('a'))).toBeNull()
    expect(resolveKeyAction(k('a', { ctrlKey: true, shiftKey: true }))).toBeNull()
    expect(resolveKeyAction(k('f'))).toEqual({ type: 'fillSelection' })
    expect(resolveKeyAction(k('F'))).toEqual({ type: 'fillSelection' })
    expect(resolveKeyAction(k('f', { ctrlKey: true }))).toBeNull()
    expect(resolveKeyAction(k('F', { shiftKey: true }))).toBeNull()
    expect(resolveKeyAction(k('f', { altKey: true }))).toBeNull()
  })

  it('F と G と R はツールの切り替えのキーと重ならない。ツールのキーどうしも重ならない', () => {
    const toolKeys = TOOL_CATALOG.flatMap((t) => (t.key ? [t.key.toLowerCase()] : []))
    expect(toolKeys).not.toContain('f')
    expect(toolKeys).not.toContain('g')
    expect(toolKeys).not.toContain('r')
    expect(new Set(toolKeys).size).toBe(toolKeys.length)
    // すべてのツールにキーがある（#154）
    expect(toolKeys.length).toBe(TOOL_CATALOG.length)
  })

  it('Ctrl や Alt と一緒のツールキー、割り当てのないキー、IME の変換中は無視する', () => {
    expect(resolveKeyAction(k('b', { ctrlKey: true }))).toBeNull()
    expect(resolveKeyAction(k('b', { altKey: true }))).toBeNull()
    expect(resolveKeyAction(k('B', { shiftKey: true }))).toBeNull()
    expect(resolveKeyAction(k('q'))).toBeNull()
    expect(resolveKeyAction(k('v', { isComposing: true }))).toBeNull()
  })
})

describe('isTextInputTarget', () => {
  it('文字を打つ入力欄なら true', () => {
    const text = document.createElement('input')
    expect(isTextInputTarget(text)).toBe(true)
    expect(isTextInputTarget(document.createElement('textarea'))).toBe(true)
    expect(isTextInputTarget(document.createElement('select'))).toBe(true)
  })

  it('ボタン、チェックボックス、ふつうの要素なら false', () => {
    const check = document.createElement('input')
    check.type = 'checkbox'
    expect(isTextInputTarget(check)).toBe(false)
    expect(isTextInputTarget(document.createElement('button'))).toBe(false)
    expect(isTextInputTarget(document.createElement('div'))).toBe(false)
    expect(isTextInputTarget(null)).toBe(false)
  })
})
