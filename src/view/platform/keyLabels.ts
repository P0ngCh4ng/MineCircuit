// 画面の文言に出すキーの名前を、OS に合わせる（#348）。
// キー操作そのものは、Mac の ⌘ を Ctrl と同じに扱っている（view/tools/keymap.ts）。
// ここでは見せる名前だけを変える。Mac では Ctrl → ⌘、Alt → ⌥。
// どの OS かを調べるのはこのファイルだけにする（docs/design.md「デスクトップ版（Tauri）」）。

/** 名前を変えるキー */
export type ModifierKey = 'Ctrl' | 'Alt'

const MAC_NAMES: Record<ModifierKey, string> = { Ctrl: '⌘', Alt: '⌥' }

type NavigatorLike = {
  readonly platform?: string
  readonly userAgent?: string
  readonly userAgentData?: { readonly platform?: string }
}

/** Mac で動いていれば true。ブラウザ版・デスクトップ版のどちらでも、WebView の navigator を見る */
export function isMacPlatform(nav: NavigatorLike | undefined = globalThis.navigator): boolean {
  if (!nav) return false
  const platform = nav.userAgentData?.platform ?? nav.platform ?? ''
  if (platform !== '') return /mac/i.test(platform)
  return /Macintosh|Mac OS X/.test(nav.userAgent ?? '')
}

/** 起動したときに1回だけ決める。文言はモジュールを読んだときに作るものがあるため */
const onMac = isMacPlatform()

/** キーの名前。Mac なら Mac の名前 */
export function keyLabel(key: ModifierKey, mac: boolean = onMac): string {
  return mac ? MAC_NAMES[key] : key
}

/**
 * 文言の中の「Ctrl」「Alt」を、Mac なら Mac の名前に置き換える。
 * 単語の一部（Control など）は置き換えない。Mac でなければそのまま返す。
 */
export function withMacKeys(text: string, mac: boolean = onMac): string {
  if (!mac) return text
  return text.replace(/\b(Ctrl|Alt)\b/g, (key) => MAC_NAMES[key as ModifierKey])
}
