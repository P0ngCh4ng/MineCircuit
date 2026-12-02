import type { ToolId } from './tool'
import { TOOL_CATALOG } from './toolCatalog'

/**
 * キー操作の結果。docs/ui.md「キー操作」。
 * 解釈だけをここで行い、実際の処理は受け取る側（useKeyboardShortcuts の handlers）が行う。
 */
export type KeyAction =
  | { readonly type: 'tool'; readonly id: ToolId }
  /** R / Shift+R。範囲を選んでいれば範囲を回す（Shift は左回り）。overwrite は Ctrl を押しているとき */
  | { readonly type: 'rotateBrush'; readonly vertical: boolean; readonly overwrite: boolean }
  | { readonly type: 'undo' }
  | { readonly type: 'redo' }
  | { readonly type: 'deleteSelection' }
  | { readonly type: 'toggleGrid' }
  | { readonly type: 'layerUp' }
  | { readonly type: 'layerDown' }
  | { readonly type: 'clearSelection' }
  /** 設計図全体を選ぶ（Ctrl+A） */
  | { readonly type: 'selectAll' }
  /** 範囲を置くブロックで塗る（F） */
  | { readonly type: 'fillSelection' }
  /** 範囲を1マス動かす（矢印キー、Shift+PageUp / PageDown）。overwrite は Ctrl を押しているとき */
  | { readonly type: 'moveSelection'; readonly direction: MoveDirection; readonly overwrite: boolean }
  /** 範囲を矢印の向きに1マス広げる（Shift+矢印）。shrink なら縮める（Ctrl+Shift+矢印。#205） */
  | { readonly type: 'growSelection'; readonly direction: MoveDirection; readonly shrink: boolean }
  /** 範囲のコピー・切り取り・貼り付け・複製（Ctrl+C / X / V / D。#133） */
  | { readonly type: 'copySelection' }
  | { readonly type: 'cutSelection' }
  | { readonly type: 'paste' }
  | { readonly type: 'duplicateSelection' }
  /** 書き出し（.nbt）を始める（Ctrl+S。#151） */
  | { readonly type: 'export' }
  /** クイックバーのマスを選ぶ（1〜9。#197）。index は 0 始まり */
  | { readonly type: 'quickSlot'; readonly index: number }

/** 範囲を動かす向き。up〜right は画面の上下左右、raise / lower は1段上・下 */
export type MoveDirection = 'up' | 'down' | 'left' | 'right' | 'raise' | 'lower'

const ARROW_KEYS: ReadonlyMap<string, MoveDirection> = new Map([
  ['arrowup', 'up'],
  ['arrowdown', 'down'],
  ['arrowleft', 'left'],
  ['arrowright', 'right'],
])

/** KeyboardEvent のうち使う部分。テストで偽物を渡せるようにする */
export interface KeyInput {
  readonly key: string
  readonly shiftKey: boolean
  readonly ctrlKey: boolean
  readonly metaKey: boolean
  readonly altKey: boolean
  /** IME で変換中なら true */
  readonly isComposing?: boolean
}

const TOOL_KEYS: ReadonlyMap<string, ToolId> = new Map(
  TOOL_CATALOG.flatMap((t) => (t.key ? [[t.key.toLowerCase(), t.id] as const] : [])),
)

/** キー入力を操作に変える。割り当てがなければ null */
export function resolveKeyAction(e: KeyInput): KeyAction | null {
  if (e.isComposing) return null
  const key = e.key.toLowerCase()
  // Mac の Cmd も Ctrl と同じに扱う
  const ctrl = e.ctrlKey || e.metaKey

  if (!e.altKey) {
    const arrow = ARROW_KEYS.get(key)
    if (arrow && !e.shiftKey) return { type: 'moveSelection', direction: arrow, overwrite: ctrl }
    if (arrow) return { type: 'growSelection', direction: arrow, shrink: ctrl }
    if (e.shiftKey && (key === 'pageup' || key === 'pagedown')) {
      return { type: 'moveSelection', direction: key === 'pageup' ? 'raise' : 'lower', overwrite: ctrl }
    }
  }

  if (ctrl && !e.altKey) {
    if (key === 'z' && !e.shiftKey) return { type: 'undo' }
    if (key === 'y' && !e.shiftKey) return { type: 'redo' }
    // Mac のアプリでよく使う Cmd+Shift+Z もやり直しにする（#348）
    if (key === 'z' && e.shiftKey) return { type: 'redo' }
    if (key === 'a' && !e.shiftKey) return { type: 'selectAll' }
    if (key === 'c' && !e.shiftKey) return { type: 'copySelection' }
    if (key === 'x' && !e.shiftKey) return { type: 'cutSelection' }
    if (key === 'v' && !e.shiftKey) return { type: 'paste' }
    if (key === 'd' && !e.shiftKey) return { type: 'duplicateSelection' }
    if (key === 's' && !e.shiftKey) return { type: 'export' }
    if (key === 'r') return { type: 'rotateBrush', vertical: e.shiftKey, overwrite: true }
    return null
  }
  if (e.altKey) return null

  switch (key) {
    case 'r':
      return { type: 'rotateBrush', vertical: e.shiftKey, overwrite: false }
    // Mac のキーボードの delete キーは Backspace を送る（#348）
    case 'delete':
    case 'backspace':
      return { type: 'deleteSelection' }
    case 'escape':
      return { type: 'clearSelection' }
    case 'pageup':
      return { type: 'layerUp' }
    case 'pagedown':
      return { type: 'layerDown' }
  }
  if (e.shiftKey) return null
  if (key === 'g') return { type: 'toggleGrid' }
  if (key === 'f') return { type: 'fillSelection' }
  if (/^[1-9]$/.test(key)) return { type: 'quickSlot', index: Number(key) - 1 }
  const tool = TOOL_KEYS.get(key)
  return tool ? { type: 'tool', id: tool } : null
}

/**
 * 入力欄で打っても行う操作。文字の操作と重ならず、ブラウザの既定の動き（ページの保存）を止めたいもの
 */
export function worksInTextInput(action: KeyAction): boolean {
  return action.type === 'export'
}

/**
 * 入力欄で打っている文字はキー操作にしない。
 * イベントの target が入力欄・選択肢・編集できる要素なら true。
 */
export function isTextInputTarget(target: EventTarget | null): boolean {
  if (!target || typeof (target as { tagName?: unknown }).tagName !== 'string') return false
  const el = target as HTMLElement
  const tag = el.tagName.toLowerCase()
  if (tag === 'textarea' || tag === 'select') return true
  if (tag === 'input') {
    const type = (el as HTMLInputElement).type
    // ボタンやチェックボックスは文字を打たないので、キー操作を通す
    return !['button', 'checkbox', 'radio', 'range', 'color', 'submit', 'reset'].includes(type)
  }
  return el.isContentEditable === true
}
