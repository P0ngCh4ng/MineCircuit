// KubeJS のスクリプトを動かして、レシピとタグを集めるときの入れ物（docs/design.md「KubeJS のスクリプトを動かす」）。
// Worker とやりとりするので、どれもただのデータだけにする。

import type { UnifyInput } from '../almostUnified'
import type { ItemTagFiles } from '../itemTags'
import type { ModLoader } from '../modMetadata'
import type { OtherRecipe, ProcessingRecipe } from '../recipes'

/** kubejs/server_scripts/ のスクリプト1つ */
export interface KubeJsScriptFile {
  /** server_scripts/ からのパス（`recipes/create/milling.js`） */
  readonly path: string
  readonly text: string
}

/** スクリプトを動かすのに渡すもの */
export interface ScriptRunInput {
  /** 動かす順に並べたスクリプト（scriptFiles.ts の orderScripts） */
  readonly files: readonly KubeJsScriptFile[]
  /**
   * `global` に書く kubejs/startup_scripts/ のスクリプト（動かす順）。server_scripts/ より先に動かし、`global` に入れた値だけを使う
   * （TP-KJS-STARTUP。#363）。省略は空と同じ
   */
  readonly startupFiles?: readonly KubeJsScriptFile[]
  /** jar と kubejs/data のレシピ（スクリプトが消す・置き換える相手） */
  readonly recipes: readonly ProcessingRecipe[]
  /**
   * 読み方の表にない種類の、jar と kubejs/data のレシピ（`forEachRecipe` などに渡す。TP-KJS-FOR-EACH。#376）。省略は空と同じ
   */
  readonly otherRecipes?: readonly OtherRecipe[]
  /** jar と kubejs/data のアイテムのタグ（入れ子はたどっていないもの） */
  readonly itemTags: ItemTagFiles
  /** jar と kubejs/data のブロックのタグ（入れ子はたどっていないもの。#310） */
  readonly blockTags: ItemTagFiles
  /** jar と kubejs/data の液体のタグ（入れ子はたどっていないもの。#310） */
  readonly fluidTags: ItemTagFiles
  /** Modpack の Mod の ID（`Platform.isLoaded` の答え） */
  readonly modIds: readonly string[]
  /**
   * 量を書かない `Fluid.of(id)`・`Fluid.water()` の量（1 バケツ。TP-KJS-FLUIDS。#334）。
   * 分からない版なら null（量が分からないとする）。省略は null と同じ
   */
  readonly fluidBucket?: number | null
  /** KubeJS の jar のローダー（`Platform.isFabric()` の答えと、Fabric の kubejs-create 1802 の液体の材料。TP-KJS-FLUIDS。#376）。省略は null */
  readonly loader?: ModLoader | null
  /**
   * Modpack の Mod の版（Mod の ID → jar に書いた版。`kubejs` → `2101.7.2-build.381`）。版の分からない Mod は入れない。
   * KubeJS と、Mod の KubeJS の連携（kubejs-create など）の版ごとの決まりを選ぶのに使う（TP-KJS-CREATE-VERSION。#338）。省略は空と同じ
   */
  readonly modVersions?: Readonly<Record<string, string>>
  /**
   * タグの `getObjectIds()` に使う、登録にある ID の手がかり（TP-KJS-TAGS。#344）。読めない jar があるときと省略は null
   * （どの ID も除かずに、分からないものとして数える）
   */
  readonly registry?: ScriptRegistry | null
  /** タグのイベントのあと、レシピのイベントの前に素材をまとめる設定（Almost Unified。docs/almost-unified.md）。省略は、まとめない */
  readonly unify?: UnifyInput
  /** 条件に合わずに登録しないレシピ。まとめるときに、重なりを比べる相手になる。省略は空と同じ */
  readonly unregistered?: readonly OtherRecipe[]
}

/**
 * Modpack から分かる、登録にある ID（TP-KJS-TAGS。#344）。ID の path の `/` は `.` にしてある（翻訳のキーと同じ形。registryKey）
 * - namespaces：Mod の ID、jar の `assets/` の namespace、KubeJS の startup のスクリプトの namespace、`minecraft`
 * - items：翻訳のキー `item.<ns>.<path>` とアイテムのモデル `assets/<ns>/models/item/<path>.json` から
 * - blocks：ブロックの状態の定義と、KubeJS の startup のスクリプトのブロックから
 * - fluids：翻訳のキー `fluid.<ns>.<path>` と、本体の jar を読めたときの本体の液体から
 */
export interface ScriptRegistry {
  readonly namespaces: readonly string[]
  readonly items: readonly string[]
  readonly blocks: readonly string[]
  readonly fluids: readonly string[]
}

/** 登録の手がかりと比べる形（`ns:a/b` → `ns:a.b`） */
export function registryKey(id: string): string {
  return id.replace(/\//g, '.')
}

/**
 * KubeJS と、その連携の Mod の版の系統（`2101.7.2-build.381` → `2101`、`1802.2.4-build.23` → `1802`）。
 * 版の頭の4桁の数（Minecraft の版を表す）。読めなければ null（TP-KJS-CREATE-VERSION）
 */
export function kubejsVersionLine(version: string | null | undefined): string | null {
  return /^(\d{4})\./.exec(version ?? '')?.[1] ?? null
}

/**
 * KubeJS 6（レシピのスキーマを持つ 1.19.2・1.20.1 の KubeJS）か。1902 は 1902.6 から（1902.5 までは書き方が違う）、2001 はすべて。
 * 1902.6.2・2001.6.5 のソースで決まりを確かめた（TP-KJS-CREATE-VERSION。#340）
 */
export function isKubeJs6(version: string | null | undefined): boolean {
  const m = /^(\d{4})\.(\d+)\./.exec(version ?? '')
  if (!m) return false
  return m[1] === '2001' || (m[1] === '1902' && Number(m[2]) >= 6)
}

/** Architectury の `FluidStack.bucketAmount()` を使う KubeJS（1802・6）の Minecraft の版 */
const ARCHITECTURY_BUCKET_VERSIONS: readonly string[] = ['1.18.2', '1.19.2', '1.20.1']

/**
 * KubeJS が量を書かない液体に使う 1 バケツの量（TP-KJS-FLUIDS。#334・#342）。loader は KubeJS の jar のローダー。
 * - 1.18.2・1.19.2・1.20.1：Architectury の `FluidStack.bucketAmount()`。Forge・NeoForge は 1000 mB、Fabric は 81000 droplet
 *   （`FluidStackHooksImpl.bucketAmount`。Architectury 4.12・6.6・9.2）。ローダーが分からなければ null
 * - 1.21.1：KubeJS 2101 の `FluidWrapper` は 1000 mB
 * - ほかの版：確かめていないので null
 */
export function kubejsFluidBucket(minecraft: string | null, loader: ModLoader | null): number | null {
  if (minecraft === '1.21.1') return 1000
  if (minecraft === null || !ARCHITECTURY_BUCKET_VERSIONS.includes(minecraft) || loader === null) return null
  return loader === 'fabric' ? 81000 : 1000
}

/** アプリで再現しなかった呼び出し1種類 */
export interface UnsupportedCall {
  readonly name: string
  readonly count: number
}

/** 動かしていてエラーが起きた所 */
export interface ScriptError {
  /** server_scripts/ からのパス */
  readonly path: string
  readonly message: string
}

/** スクリプトを動かした結果のまとめ。プラグインが仮定に載せる */
export interface ScriptRunSummary {
  /** 動かしたファイルの数 */
  readonly files: number
  /** 足したレシピの数（読む6つの種類だけ） */
  readonly added: number
  /** 消したレシピの数 */
  readonly removed: number
  /** 材料・できる物を置き換えたレシピの数 */
  readonly replaced: number
  /** レシピのイベントを受け取る関数の数。0 なら書かない（TP-RECIPE-ORDER） */
  readonly recipeHandlers?: number
  /** 再現しなかった呼び出し（多い順） */
  readonly unsupported: readonly UnsupportedCall[]
  readonly errors: readonly ScriptError[]
  /** 時間の上限で打ち切った、または Worker が止まった。このときスクリプトの結果は使わない */
  readonly failed: string | null
}

/** スクリプトを動かした結果 */
export interface ScriptRunOutput {
  /** スクリプトを当てはめたあとのレシピ */
  readonly recipes: ProcessingRecipe[]
  /** スクリプトを当てはめたあとのアイテムのタグ */
  readonly itemTags: ItemTagFiles
  /** スクリプトを当てはめたあとのブロックのタグ（#310） */
  readonly blockTags: ItemTagFiles
  /** スクリプトを当てはめたあとの液体のタグ（#310） */
  readonly fluidTags: ItemTagFiles
  readonly summary: ScriptRunSummary
}

/** スクリプトを動かす関数。アプリでは Worker の実装（workers/kubejsScriptsClient.ts）を渡す */
export type ScriptRunner = (input: ScriptRunInput) => Promise<ScriptRunOutput>

/** スクリプトを使わなかったときの結果（入力をそのまま返す） */
export function unchangedOutput(input: ScriptRunInput, failed: string): ScriptRunOutput {
  return {
    recipes: [...input.recipes],
    itemTags: { ...input.itemTags },
    blockTags: { ...input.blockTags },
    fluidTags: { ...input.fluidTags },
    summary: { files: 0, added: 0, removed: 0, replaced: 0, unsupported: [], errors: [], failed },
  }
}
