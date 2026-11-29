// Create のアドオンの表（#276。docs/design.md「アドオンの表」）。
// Create の上に作られた Mod（Crafts & Additions など）の回るブロックを、Create の回転のネットワークに入れる口。
// アドオンの Mod の場所は、この形と同じ表を自分で書く（この場所は import しない）。登録の場所（calc/builtinPlugins.ts）がつなぐ。

import type { BlockState } from '../../domain/blockState'
import type { Blueprint } from '../../domain/blueprint'
import type { Direction } from '../../domain/direction'
import type { RawNbt } from '../../domain/nbt'
import type { Vec3 } from '../../domain/vec3'
import type { CalcMode, CalcModpack } from '../calcPlugin'
import type { Resolved } from '../provenance'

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
  /** このブロックについて仮定に載せること */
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
   * 何度も true を返し続けないこと（Crafts & Additions は止めるモーターが増えたときだけ true。止めたものは戻さない）
   */
  settle?(rpmAt: (pos: Vec3) => number | null, mode: CalcMode): boolean
}

/** アドオン1つ分 */
export interface CreateKineticAddon {
  /** アドオンの namespace（'createaddition'）。この namespace のブロックは表に聞く */
  readonly namespace: string
  /** Modpack（なければ null）と設計図から表を作る。設定ファイルを読むので非同期。設計図は版（DataVersion）を見るのに使う */
  load(pack: CalcModpack | null, bp: Blueprint): Promise<CreateAddonKineticTable>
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
export function settleAddons(tables: CreateAddonTables, rpmAt: (pos: Vec3) => number | null, mode: CalcMode): boolean {
  let changed = false
  for (const table of tables.values()) if (table.settle?.(rpmAt, mode)) changed = true
  return changed
}
