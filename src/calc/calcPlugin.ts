// 計算プラグインの形（docs/design.md「calc：計算プラグイン」）。
// Mod ごとの計算（Create の応力など）を同じ形で足す。プラグインは Web Worker の中で動くので、
// 結果（CalcResult）は structured clone で送れる素のデータだけで作る（クラスや関数を入れない）。

import type { BlockState } from '../domain/blockState'
import type { BlockTransform } from '../domain/blockTransform'
import type { Blueprint } from '../domain/blueprint'
import type { Box } from '../domain/box'
import type { Direction } from '../domain/direction'
import type { RawNbt } from '../domain/nbt'
import type { Vec3 } from '../domain/vec3'
import type { BlockEntityTransform } from '../edit/regionTransform'
import type { MovedNeighbor } from '../edit/stateTransform'
import type { RecipeBook } from '../io/modpack/recipes'
import type { BlockSettings } from './blockSettings'
import type { ConnectToolDef } from './connectTool'
import type { PortKindDef, VirtualPort } from './virtualPort'
import type { Resolved } from './provenance'

/**
 * calc が Modpack に求めること。io/modpack の Modpack（#24）はこの形を満たす。
 * Worker の中では、画面側の Modpack に問い合わせる代理（workers/calcWorker）がこの形で渡る。
 */
export interface CalcModpack {
  /** jar の assets/<namespace>/ があれば true */
  hasNamespace(ns: string): boolean
  /** Modpack のフォルダからの相対パスで設定ファイルを読む。なければ null */
  config(path: string): Promise<string | null>
  /**
   * Modpack のフォルダの中の項目の名前（名前順。フォルダは末尾に `/`。`saves/` など）。
   * フォルダがなければ空の配列。ワールドごとの設定（saves/<ワールド>/serverconfig/）を探すのに使う。
   * 持たない実装もあるので省略できる。
   */
  list?(dir: string): Promise<string[]>
  /**
   * Modpack のレシピ（jar・kubejs/data/・KubeJS のスクリプト。読み方の表にある種類だけ。docs/design.md「レシピ（Mod ごとの読み方）」）。
   * プラグインは自分の使う種類を、種類の ID（`create:milling` など）で選ぶ。
   * 持たない実装もあるので省略できる（省略なら、レシピは分からないものとして計算する）
   */
  recipeBook?(): Promise<RecipeBook>
  /** Modpack に入っている Mod の ID。持たない実装もあるので省略できる（省略なら分からない） */
  modIds?(): readonly string[]
  /** Modpack に入っている Mod の版（Mod の ID → jar に書いてある版。読めないものは入らない）。持たない実装もあるので省略できる */
  modVersions?(): Readonly<Record<string, string>>
  /**
   * そのブロックが上下にも向くか（ブロック状態の定義の `facing` に up・down がある）。計算の Worker では、設計図にあるブロックだけに答える。
   * 持たない実装もあるので省略できる（省略なら分からない）
   */
  facesVertically?(id: string): boolean
}

/**
 * 計算の見方（#243。docs/design.md「calc：計算プラグイン」の CalcContext）。
 * saved は保存された状態のまま、running は止まっている動力源を設計図の中身から動かしたものとして計算する。
 * 何を動かすかはプラグインが決める
 */
export type CalcMode = 'saved' | 'running'

export const CALC_MODES: readonly CalcMode[] = ['running', 'saved']

/** プラグインの run に渡すもの */
export interface CalcContext {
  /** なければ内蔵の初期値で計算する */
  readonly pack: CalcModpack | null
  /** このプラグイン宛ての仮の入出力 */
  readonly ports: readonly VirtualPort[]
  /** 見方。省略は saved。プラグインは扱う範囲で使う */
  readonly mode?: CalcMode
  /**
   * 同じ計算で先に走ったプラグインの結果（#276。docs/design.md「プラグインの順番と、前の結果」）。登録した順。
   * 失敗したもの・走らなかったものは入らない。読むのは共通の型（rotations など）だけにし、pluginId で選ばない
   */
  readonly earlier?: readonly EarlierResult[]
}

/** 先に走ったプラグインの結果1つ分 */
export interface EarlierResult {
  readonly pluginId: string
  readonly result: CalcResult
}

/** 合計など、結果の上に出す値1つ分（「使用 2,048 SU / 供給 4,096 SU」） */
export interface CalcSummaryItem {
  readonly label: string
  readonly value: Resolved<string>
  /** あれば、押すとこの位置をプローブの対象にし、そのネットワークを強調する（ネット一覧、#152） */
  readonly pos?: Vec3
  /** ネット一覧の行。右パネルの「まとめ」でなく「ネットワーク」のタブに出す（#157） */
  readonly network?: boolean
  /** ゲームの値とまだ比べていない規則で出した数値。画面に「ゲームで未確認」と出す（docs/verification.md「完了の基準」） */
  readonly unverified?: boolean
}

/**
 * 問題の重さ（#159。docs/design.md「calc：計算プラグイン」の表）。
 * エラーはゲームで動かない・壊れるもの。警告は確かめたほうがよいもの（組み立て途中なら出てよい）。情報は知らせるだけ
 */
export type IssueSeverity = 'error' | 'warning' | 'info'

/** 重い順 */
export const ISSUE_SEVERITIES: readonly IssueSeverity[] = ['error', 'warning', 'info']

/** 問題1つ分。pos は 3D 表示で強調する位置 */
export interface CalcIssue {
  readonly pos: Vec3
  readonly message: string
  /** なければエラー。3D・2D表示で強調するのはエラーだけ（#148・#159） */
  readonly severity?: IssueSeverity
  /** ネットワーク全体などをまとめた問題の、全ブロックの位置（pos を含む）。強調はこの全部に付ける（#153） */
  readonly positions?: readonly Vec3[]
}

/** 何を仮定して計算したか。位置がない仮定（「設定ファイルがないので内蔵の初期値を使った」など）もある */
export interface CalcAssumption {
  readonly pos?: Vec3
  readonly message: string
}

/** ブロック1つ分の値。プローブ（ツール）で見る。docs/design.md にはない追加の項目 */
export interface CalcProbe {
  readonly pos: Vec3
  readonly values: readonly CalcSummaryItem[]
  /**
   * つながったブロックのまとまり（Create なら回転のネットワーク）の番号。
   * 同じプラグインで同じ番号のブロックは、画面でまとめて強調する（ネットのハイライト）。なければ省略
   */
  readonly network?: number
}

/** 速さの段階。境目はプラグインが決める（Create の決め方は docs/create-stress.md「結果の形」） */
export type SpeedLevel = 'stopped' | 'slow' | 'medium' | 'fast'

/** 回るブロック1つ分の回転。表示部分の「回転」の色分けに使う（docs/ui.md「回転の表示」） */
export interface CalcRotation {
  readonly pos: Vec3
  readonly axis: 'x' | 'y' | 'z'
  /** 符号付きの回転数。正は軸の正の向きから見て反時計回り（右手の法則）。
   * Mod の回転数の符号がこれと違えば、プラグインが直して入れる。過負荷なら止まる前の値 */
  readonly rpm: number
  readonly level: SpeedLevel
  /** 過負荷で止まっている */
  readonly overloaded: boolean
  /** 回っているが、ブロックが動くのに要る回転数に足りない。足りていれば省略 */
  readonly tooSlow?: true
}

/**
 * 力や物が伝わるつながり1本。表示部分の「力の流れ」に使う（docs/ui.md「力の流れ」）。
 * 'power' は回転のつながりで向きを持たない（向きは動力源から決める）。'item' は物が from から to へ進む
 */
export interface CalcLink {
  readonly from: Vec3
  readonly to: Vec3
  readonly kind: 'power' | 'item'
}

/** 物の動きの途中の位置1つ */
export interface CalcItemMovePoint {
  /** 動きの始めからの秒数 */
  readonly t: number
  /** ブロック座標の連続値（ブロック p の中心は p + 0.5） */
  readonly pos: Vec3
}

/**
 * 物の動き1本。表示部分の「物の流れ」に使う（docs/ui.md「物の流れ」、docs/create-throughput.md「物の動き」）。
 * from から to へ seconds 秒かけて動き、着いてから hold 秒止まる
 */
export interface CalcItemMove {
  readonly from: Vec3
  readonly to: Vec3
  readonly item: string
  /** 個/秒 */
  readonly rate: number
  /** 移動にかかる秒数。0 は移動しない受け渡し（ファンネルが入れ物に入れるなど） */
  readonly seconds: number
  /** 着いてから止まる秒数（機械で処理する間など） */
  readonly hold: number
  /** 道の形（弧・放物線）。t の順に並ぶ。なければ from の中心から to の中心へまっすぐ */
  readonly path?: readonly CalcItemMovePoint[]
}

export interface CalcResult {
  readonly summary: readonly CalcSummaryItem[]
  readonly issues: readonly CalcIssue[]
  readonly assumptions: readonly CalcAssumption[]
  /** ブロックごとの値。プローブで使う。なければ省略 */
  readonly probes?: readonly CalcProbe[]
  /** 回るブロックごとの回転。表示部分の色分けで使う。なければ省略 */
  readonly rotations?: readonly CalcRotation[]
  /** 速さの段階（SpeedLevel）の境目の説明。回転の凡例に出す（#267）。なければ省略 */
  readonly speedLevelNote?: string
  /** 力や物が伝わるつながり。なければ省略 */
  readonly links?: readonly CalcLink[]
  /** 物の動き。なければ省略 */
  readonly itemMoves?: readonly CalcItemMove[]
  /** 物の動きの速さと止まる時間に、ゲームの値とまだ比べていない規則を使った。なければ省略 */
  readonly itemMovesUnverified?: boolean
  /** 動力源の位置（仮の動力源を付けたブロックを含む）。なければ省略 */
  readonly sources?: readonly Vec3[]
}

export interface CalcPlugin {
  /** 'create-stress' */
  readonly id: string
  /** 画面に出す名前（「Create の応力」） */
  readonly label: string
  /** 受け付ける仮の入出力の種類。画面の入力欄に使う */
  readonly portKinds: readonly PortKindDef[]
  /** この設計図を計算できるか（関係するブロックがあるか） */
  supports(bp: Blueprint, pack: CalcModpack | null): boolean
  /** 計算する。設計図は読むだけで、書き換えない（設計のルール 6） */
  run(bp: Blueprint, ctx: CalcContext): Promise<CalcResult>
  /**
   * 置くときの向き（任意。docs/ui.md「編集」）。pos に state を置くとき、隣とつながる向きに合わせた状態を返す。
   * 変えないなら null。from は優先する隣の向き（3D でクリックした面の側）。設計図は読むだけ
   */
  orientForPlacement?(bp: Blueprint, pos: Vec3, state: BlockState, from: Direction | null): BlockState | null
  /**
   * その場所に置けるか（任意。#121）。ゲームで置けない（置いても外れて落ちる）なら理由、置けるなら null。
   * 設計図は読むだけ
   */
  placementProblem?(bp: Blueprint, pos: Vec3, state: BlockState): string | null
  /**
   * 足りないブロック状態を補う（任意。#149）。置くブロックを ID だけで選んだときに画面が聞く。
   * 補った状態（補う必要がなければ元のまま）と、補えなかったときの理由。知らないブロックなら null
   */
  completeState?(state: BlockState): { state: BlockState; problem: string | null } | null
  /**
   * 画面から変えられる設定（任意。#266）。どのブロックのどの生データの項目を変えられるか。
   * 知らないブロックや、変えられる設定がなければ null
   */
  blockSettings?(state: BlockState): BlockSettings | null
  /**
   * state の代わりに .nbt へ書き出す状態（任意）。ゲームのスキーマティキャノンで置けないブロックを、置けるブロックに替える。
   * 替えないなら null。開いている設計図は変わらない（docs/design.md「BlueprintWriter」）
   */
  exportState?(state: BlockState): BlockState | null
  /** つなぐツール（任意。#266）。ツールバーに足す（docs/design.md「Mod ごとのものを足す口」） */
  readonly connectTools?: readonly ConnectToolDef[]
  /** Modpack がないときの棚に出す基本の部品（任意。#162）。既定の状態と、アプリで書いた短い名前 */
  readonly basicBlocks?: readonly { readonly state: BlockState; readonly name: string }[]
  /**
   * ブロック状態の Mod 独自のプロパティを、範囲の回転・反転に合わせて変える（任意。#132）。
   * バニラの向きのプロパティ（edit/stateTransform.ts）も含めて、変換したあとの状態を返す。知らないブロックなら null。
   * near は一緒に動く隣のブロック（変換の前の向きと状態）。分からなければ渡さない
   */
  transformState?(state: BlockState, t: BlockTransform, near?: MovedNeighbor): BlockState | null
  /**
   * 生データの中の座標を、ブロックの変換に合わせて書き直す（任意。#132）。state は変換の前の状態、
   * from・to は変換の前と後のマス（設計図全体の座標）、source は変換する範囲。知らないブロックなら null（そのまま）。
   * 範囲の外を指す位置が残ったら unresolved にする
   */
  transformBlockEntity?(state: BlockState, nbt: RawNbt, t: BlockTransform, from: Vec3, to: Vec3, source: Box): BlockEntityTransform | null
  /**
   * 置き方の補助（任意。#123）。3D で面をクリックしたとき、クリックしたブロックと当たった点から、置く位置と状態を返す。
   * 使わないなら null（ふつうに面の隣に置く）。設計図は読むだけ
   */
  placementHelper?(
    bp: Blueprint,
    hit: { readonly pos: Vec3; readonly face: Direction; readonly point: Vec3 },
    state: BlockState,
  ): { pos: Vec3; state: BlockState } | null
}

/** 問題の重さ。省略はエラー */
export function issueSeverity(issue: CalcIssue): IssueSeverity {
  return issue.severity ?? 'error'
}

/** 空の結果 */
export function emptyResult(): CalcResult {
  return { summary: [], issues: [], assumptions: [] }
}
