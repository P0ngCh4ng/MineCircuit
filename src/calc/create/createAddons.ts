// Create のアドオンの表（#276。docs/design.md「アドオンの表」）。
// Create の上に作られた Mod（Crafts & Additions など）の回るブロックを、Create の回転のネットワークに入れる口。
// アドオンの Mod の場所は、この形と同じ表を自分で書く（この場所は import しない）。登録の場所（calc/builtinPlugins.ts）がつなぐ。

import type { BlockState } from '../../domain/blockState'
import type { BlockTransform } from '../../domain/blockTransform'
import type { Blueprint } from '../../domain/blueprint'
import type { Direction } from '../../domain/direction'
import type { RawNbt } from '../../domain/nbt'
import type { Vec3 } from '../../domain/vec3'
import type { ProcessingRecipe } from '../../io/modpack/recipes'
import type { BlockEntityTransform } from '../../edit/regionTransform'
import type { CalcMode, CalcModpack } from '../calcPlugin'
import type { Resolved } from '../provenance'
import type { ChainInfo } from './kineticBlocks'

/** 隣の入れ物への通り抜け 1 つ分（AD-PASSTHROUGH） */
export interface CreateAddonOpening {
  /** つながる隣の向き */
  readonly dir: Direction
  /** 入れる物を決めるフィルター（`Filter` を持つ生データ）。なければ null */
  readonly filter: RawNbt | null
}

/** 自分では物を持たず、隣の入れ物の口になるブロック（AD-PASSTHROUGH） */
export interface CreateAddonPassThrough {
  /** 名前（仮定の文に使う） */
  readonly name: string
  /** つながる隣。物は、並べた順に入る */
  readonly openings: readonly CreateAddonOpening[]
  /** 保存した信号で止まっているか。分からなければ null */
  readonly powered: boolean | null
}

/** 横置きの流体タンク（AD-TANK） */
export interface CreateAddonTank {
  /** 組の長い向き。幅は 3 まで、長さは流体タンクの高さの上限まで */
  readonly axis: 'x' | 'z'
  readonly creative: boolean
  /** ボイラーにしたときの、熱の倍率・供給の倍率・段階の上限 */
  readonly heat: number
  readonly stress: number
  readonly maxLevel: number
}

/** アドオンの回るブロック1つ分 */
export interface CreateAddonKineticBlock {
  /** 回転軸 */
  readonly axis: 'x' | 'y' | 'z'
  /** シャフトとしてつながる面 */
  readonly shaftFaces: readonly Direction[]
  /** 1 RPM あたりの消費（SU/RPM） */
  readonly impact: Resolved<number>
  /** 動力源なら、生む回転数（Create のゲームの中の符号）と 1 RPM あたりの供給（SU/RPM）。動力源でなければ null */
  readonly source: { readonly speed: Resolved<number>; readonly capacity: Resolved<number> } | null
  /** 応力と供給を、Create のこのブロック（`copper_valve_handle` など）の値にする。impact と capacity は使わない。省略は使う */
  readonly stressLike?: string
  /** このブロックについて仮定に載せること */
  readonly notes: readonly string[]
  /** 歯車なら、その大きさ（#362）。Create の歯車・大歯車とかみ合う。省略は歯車ではない */
  readonly cog?: 'small' | 'large'
  /** 動くのに要る回転数（#362）。'medium' は Create の設定の中速（mediumSpeed）。省略はどの回転数でも動く */
  readonly minSpeed?: number | 'medium'
  /** 離れていても、同じ namespace の同じ文字列のブロックと、同じ回転数でつながる（#362。Ender Transmission の送信機）。省略はつながらない */
  readonly remoteKey?: string
  /** 面ごとの係数（Create のギアボックスと同じ決まり）。省略はすべて 1 */
  readonly faceFactors?: Partial<Record<Direction, number>>
  /** チェーンドライブなら、チェーンのつながり（Create のチェーンドライブともつながる）。省略はつながらない */
  readonly chain?: ChainInfo
  /** 2つの面の間を切っているなら、shaftFaces から外した側の面（Create の信号を受けたクラッチと同じ）。省略は切らない */
  readonly cutFace?: Direction
}

/** 中身を共有する入れ物の種類 */
export type SharedStorageKind = 'item' | 'fluid'

/** 物を処理するアドオンの機械1つ分（#364） */
export interface CreateAddonItemMachine {
  /** 機械の名前（「圧延機」。プローブ・仮定・律速の文に使う） */
  readonly name: string
  /** 使うレシピの種類の ID */
  readonly recipeType: string
  /**
   * どこの物を処理するか。'self' は自分に入った物（ベルトから入り、落ちた物も拾う）、'above' は2段下のベルト・デポの上の物、
   * 'basin' は真下のベイスンの物（熱・液体・フィルターの条件はベイスンと同じ）
   */
  readonly place: 'self' | 'above' | 'basin'
  /** 回転が要るか。false なら回転数によらず動く */
  readonly kinetic: boolean
  /** 1回にかかる tick。rpm は 0 でない（kinetic が false なら 0） */
  cycleTicks(recipe: ProcessingRecipe, rpm: number): number
  /** 'self' の機械が、できた物を隣のベルトなどへ出す向き。省略は出さない */
  ejectTo?(rpm: number): Direction
  /** 使うときに仮定に載せること */
  readonly notes: readonly string[]
  /** 'above' の機械が、置き方のために動かないなら、その理由の文（物は変わらずに通る）。省略は動く */
  readonly stopped?: string
}

/** 液体を処理するアドオンの機械1つ分（#364） */
export interface CreateAddonFluidMachine {
  readonly name: string
  readonly recipeType: string
  /** 使う液体のある所。'below' は真下の液体タンク、'self' は自分のタンク */
  readonly from: 'below' | 'self'
  /** できた液体を真上の液体タンクに入れるか */
  readonly fillsAbove: boolean
  /** 動いていなければ、その理由の文。動いていれば null。rpm は回るブロックでなければ 0 */
  stopped(rpm: number): string | null
  /** 1 tick に使う量とできる量（レシピと同じ単位）。レシピから決まらなければ null */
  perTick(recipe: ProcessingRecipe): { readonly used: number; readonly made: number } | null
  /** 液体があっても、このレシピでは動かないなら、その理由の文。省略はどのレシピでも動く */
  rejects?(recipe: ProcessingRecipe): string | null
  /** 液体を燃やして真上のベイスン・ボイラーを熱する機械なら、レシピで決まる熱の強さ（#237） */
  heat?(recipe: ProcessingRecipe): 'kindled' | 'seething'
}

/** アドオンが足す、扇風機の処理の種類（AA-FAN）。風の種類として比べるので、同じ種類は同じ値を返すこと */
export interface CreateAddonFan {
  /** 処理の名前（「きらめきで変える」）。「〜レシピ」「〜のにかかる」と続く */
  readonly name: string
  readonly recipeType: string
}

/** Minecraft のホッパーと同じに物を送る、アドオンのホッパー（AA-HOPPER） */
export interface CreateAddonHopper {
  /** 1 秒に送れる個数。上の入れ物から吸い込むとき（pull）と、ほかから届いたとき（push） */
  readonly pull: number
  readonly push: number
  /** pos の先のブロックに物を入れられない理由。入れられれば null。上のブロックから吸い込めるかも同じに決める */
  refuses(target: BlockState): string | null
}

/** ファンネル・ホッパー・管から見た、アドオンのブロック（#376。AD-CONTACT） */
export interface CreateAddonContact {
  /** 物の入れ物の口があるか */
  readonly items: boolean
  /** 液体を出し入れする口がある面 */
  readonly fluids: readonly Direction[]
  /** 当たり判定がすき間なく覆う面。水浸しにできるブロックが、管の開いた口になるかを決めるのに使う */
  readonly solid: readonly Direction[]
  /** 液体のブロックなら、その液体の ID。省略は液体のブロックでない */
  readonly fluidBlock?: string
  /** 草など、液体のほかの置き換えられるブロックか。管の開いた口になる。省略は置き換えられない */
  readonly replaceable?: boolean
  /** 計算で扱わない動き（画面に出す）。省略は、扱わない動きがない */
  readonly unhandled?: string
  /** 扱わない動きがあっても、入った物はそのまま持ち、取り出せるか。省略は、物の行き先も扱わない */
  readonly keepsItems?: boolean
}

/** 入れ物に入れた物の行き先（ED-PORTS） */
export interface CreateAddonItemRoute {
  /** 取り出せる位置 */
  readonly outlets: readonly Vec3[]
  /** ためずに、すぐ渡す先の入れ物（Yttr のシュート）。省略はここに入る */
  readonly movesTo?: Vec3
  /** 受け取らない理由。省略は受け取る */
  readonly refused?: string
  /** フィルターのないファンネル・シュートでは、この位置から取り出せない理由（ED-FIRST）。省略は取り出せる */
  readonly needsFilter?: string
  /** 入れるときに仮定に載せること */
  readonly notes: readonly string[]
}

/** Modpack を読んだあとの表 */
export interface CreateAddonKineticTable {
  /** 表を作るときに仮定したこと（設定ファイルがないので内蔵の初期値を使った、など） */
  readonly notes: readonly string[]
  /** 回るブロックなら、その形と値。回らないブロック（アドオンの電線など）は null。pos は設計図の中の位置 */
  block(state: BlockState, be: RawNbt | null, mode: CalcMode, pos: Vec3): CreateAddonKineticBlock | null
  /**
   * 回転の結果を受け取り、答え（block）を変えたら true を返す（#286）。true なら Create は回転を計算し直して、また呼ぶ。
   * 何度も true を返し続けないこと（Crafts & Additions は止めるモーターが増えたときだけ true。止めたものは戻さない）。
   * overloadedAt は、その位置のブロックのネットワークが、応力が足りずに止まっているか
   */
  settle?(rpmAt: (pos: Vec3) => number | null, mode: CalcMode, overloadedAt: (pos: Vec3) => boolean): boolean
  /**
   * 自分は回らずに、隣のシャフトを先のブロックへ通すブロックの、先の位置（Create: Connected のクロスコネクター）。
   * pos のシャフトの口から d の向きの隣が、この namespace のブロックのときに聞く。省略は通さない（隣の位置のまま）
   */
  shaftNeighbor?(pos: Vec3, d: Direction): Vec3
  /** 物・液体の通り道の計算で、Create のどのブロックと同じに扱うか（#364。Copycats+ の管）。省略・null は同じに扱わない */
  asCreate?(state: BlockState): BlockState | null
  /**
   * ファンネル・管から見た形（AD-CONTACT）。省略・null のブロックは、ほかの Mod のブロックと同じに決める
   * （生データがあれば入れ物、液体はどの面からも出し入れする）
   */
  contact?(state: BlockState): CreateAddonContact | null
  /** 離れていても中身を共有する入れ物なら、種類と、同じなら共有する文字列（#364。Ender Transmission の送信機） */
  sharedStorage?(state: BlockState, be: RawNbt | null): { readonly kind: SharedStorageKind; readonly key: string } | null
  /** pos の入れ物に入れた item の行き先（Extended Drawers のドロワー）。省略・null は、その入れ物だけに入る */
  itemRoute?(pos: Vec3, item: string): CreateAddonItemRoute | null
  /** Minecraft のチェストと同じに、`type`・`facing` で隣とつながって 1 つの入れ物になるか（Reinforced Chests）。省略はつながらない */
  pairsLikeChest?(state: BlockState): boolean
  /** 物を処理する機械なら、その規則（#364） */
  itemMachine?(state: BlockState): CreateAddonItemMachine | null
  /** 扇風機の風の種類を決めるブロックなら、その種類。Create の種類より先に決まる */
  fan?(state: BlockState): CreateAddonFan | null
  /** asCreate で `create:chute` として返すシュートの、1 回に取り出す数。省略・null は Create のシュートと同じ */
  chuteAmount?(state: BlockState): number | null
  /** Create の金庫と同じに組になる入れ物なら、組の長い向き（AD-VAULT）。違う種類の入れ物とは組にならない */
  vaultAxis?(state: BlockState): 'x' | 'y' | 'z' | null
  /** 隣の入れ物への通り抜けなら、その規則（AD-PASSTHROUGH） */
  passThrough?(state: BlockState, be: RawNbt | null): CreateAddonPassThrough | null
  /** 横置きの流体タンクなら、その規則（AD-TANK）。asCreate で Create の流体タンクとして返すこと */
  tank?(state: BlockState): CreateAddonTank | null
  /** ホッパーなら、その規則。asCreate で Minecraft のホッパーとして返すこと */
  hopper?(state: BlockState): CreateAddonHopper | null
  /** 液体を処理する機械なら、その規則（#364） */
  fluidMachine?(state: BlockState, be: RawNbt | null): CreateAddonFluidMachine | null
}

/** アドオン1つ分 */
export interface CreateKineticAddon {
  /** アドオンの namespace（'createaddition'）。この namespace のブロックは表に聞く */
  readonly namespace: string
  /** 回るブロックを足さない Mod。このブロックだけの設計図では、Create の計算を動かさない。省略は動かす */
  readonly passive?: boolean
  /** Modpack（なければ null）と設計図から表を作る。設定ファイルを読むので非同期。設計図は版（DataVersion）を見るのに使う */
  load(pack: CalcModpack | null, bp: Blueprint): Promise<CreateAddonKineticTable>
  /** 範囲を回す・反転するときの、このアドオンだけの規則（#362）。共通の規則（facing・axis）でよいなら持たない */
  transformState?(state: BlockState, t: BlockTransform): BlockState
  /** 範囲を回す・反転するとき、生データの中の向きを合わせて変える。変えるものがなければ null */
  transformBlockEntity?(state: BlockState, be: RawNbt, t: BlockTransform): BlockEntityTransform | null
}

/** アドオンのブロック状態を、範囲の回転・反転に合わせて変える。アドオンの規則がなければ null（共通の規則で変える） */
export function transformAddonState(addons: readonly CreateKineticAddon[], state: BlockState, t: BlockTransform): BlockState | null {
  return addons.find((a) => a.namespace === state.id.namespace)?.transformState?.(state, t) ?? null
}

/** アドオンの生データの中の向きを、範囲の回転・反転に合わせて変える。変えるものがなければ null */
export function transformAddonBlockEntity(addons: readonly CreateKineticAddon[], state: BlockState, be: RawNbt, t: BlockTransform): BlockEntityTransform | null {
  return addons.find((a) => a.namespace === state.id.namespace)?.transformBlockEntity?.(state, be, t) ?? null
}

/** 計算1回分の、namespace ごとの表 */
export type CreateAddonTables = ReadonlyMap<string, CreateAddonKineticTable>

/** 使うアドオンの表を作る。設計図にない namespace は読まない */
export async function loadAddonTables(
  addons: readonly CreateKineticAddon[],
  bp: Blueprint,
  pack: CalcModpack | null,
): Promise<Map<string, CreateAddonKineticTable>> {
  const tables = new Map<string, CreateAddonKineticTable>()
  const namespaces = bp.namespaces
  for (const addon of addons) {
    if (!namespaces.has(addon.namespace) || tables.has(addon.namespace)) continue
    tables.set(addon.namespace, await addon.load(pack, bp))
  }
  return tables
}

/** どれかの表が答えを変えたら true（#286。回転を計算し直す） */
export function settleAddons(
  tables: CreateAddonTables,
  rpmAt: (pos: Vec3) => number | null,
  mode: CalcMode,
  overloadedAt: (pos: Vec3) => boolean,
): boolean {
  let changed = false
  for (const table of tables.values()) if (table.settle?.(rpmAt, mode, overloadedAt)) changed = true
  return changed
}
