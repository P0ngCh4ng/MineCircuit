// Create のサーバー設定（create-server.toml）を読む（docs/create-stress.md「設定ファイルの場所」「TOML の形」）。
// TOML の読み方は共通の calc/tomlSubset.ts。

import type { CalcModpack } from '../calcPlugin'
import { findServerConfig } from '../serverConfig'
import { parseTomlSubset } from '../tomlSubset'

/** 仕掛けで動かせるかを決める設定の名前（CKinetics の spawnerMovement・amethystMovement・obsidianMovement） */
export type ContraptionMovementKey = 'movableObsidian' | 'movableSpawners' | 'amethystMovement'

/** create-server.toml から取り出した、計算に使う値 */
export interface CreateServerConfig {
  /** どのファイルから読んだか（Modpack のフォルダからの相対パス） */
  readonly path: string
  readonly maxRotationSpeed: number | null
  readonly disableStress: boolean | null
  readonly mediumSpeed: number | null
  readonly fastSpeed: number | null
  /** 風車を組み立てられる帆の数の下限（`kinetics.minimumWindmillSails`。#243） */
  readonly minimumWindmillSails: number | null
  /** 風車の回転数を 1 RPM 上げるのに要る帆の数（`kinetics.windmillSailsPerRPM`。#243） */
  readonly windmillSailsPerRPM: number | null
  /** 仕掛けとして一緒に動かせるブロックの数の上限（`kinetics.contraptions.maxBlocksMoved`。#279） */
  readonly maxBlocksMoved: number | null
  /**
   * 仕掛けで動かせるかの設定（`kinetics.contraptions` の `movableObsidian`・`movableSpawners`・`amethystMovement`。
   * 値は `MOVABLE`・`NO_PICKUP`・`UNMOVABLE`。#279）
   */
  readonly movement: Readonly<Record<ContraptionMovementKey, string | null>>
  /** ファンネルが取り出す間隔（tick。`logistics.defaultExtractionTimer`） */
  readonly extractionTimer: number | null
  /** プレスがスタックごと押すか（`recipes.bulkPressing`） */
  readonly bulkPressing: boolean | null
  /** ソーがスタックごと切るか（`recipes.bulkCutting`。#282） */
  readonly bulkCutting: boolean | null
  /** ポンプが圧力を届ける距離（`fluids.mechanicalPumpRange`。#284） */
  readonly mechanicalPumpRange: number | null
  /** ホースプーリーが液体を吸う深さ（`fluids.hosePulleyRange`。#284） */
  readonly hosePulleyRange: number | null
  /** 管の開いた口が液体の水源を置くか（`fluids.pipesPlaceFluidSourceBlocks`。#332。TP-PUMP-OPEN-SINK） */
  readonly pipesPlaceFluidSourceBlocks: boolean | null
  /** ソーが石切台のレシピも使うか（`recipes.allowStonecuttingOnSaw`。#283） */
  readonly allowStonecuttingOnSaw: boolean | null
  /** ベイスンの上のプレスが作業台の 2×2・3×3 のレシピも使うか（`recipes.allowShapedSquareInPress`。#283） */
  readonly allowShapedSquareInPress: boolean | null
  /** ミキサーが作業台の形のないレシピも使うか（`recipes.allowShapelessInMixer`。#283） */
  readonly allowShapelessInMixer: boolean | null
  /** ミキサーで醸造するか（`recipes.allowBrewingInMixer`。#308） */
  readonly allowBrewingInMixer: boolean | null
  /** stressValues の版（v2 なら 2）。表がなければ null */
  readonly stressVersion: number | null
  /** ブロック名（`create:` なし）→ SU/RPM */
  readonly impact: ReadonlyMap<string, number>
  readonly capacity: ReadonlyMap<string, number>
}

/** 設定ファイルの文字列から値を取り出す */
export function readCreateServerConfig(text: string, path: string): CreateServerConfig {
  // kinetics.stressValues.v<番号>.impact|capacity.<ブロック名>。番号が一番大きいものを使う
  const pattern = /^kinetics\.stressValues\.v(\d+)\.(impact|capacity)\.(.+)$/
  // 応力の値は小数の項目。整数（`= 1`）で書いてあると、ゲームは誤りとみなして初期値に戻す（ST-CONFIG-INTEGER）
  const toml = parseTomlSubset(text, (key) => pattern.test(key))
  const num = (key: string): number | null => {
    const v = toml.get(key)
    return typeof v === 'number' ? v : null
  }
  const bool = (key: string): boolean | null => {
    const v = toml.get(key)
    return typeof v === 'boolean' ? v : null
  }
  const str = (key: string): string | null => {
    const v = toml.get(key)
    return typeof v === 'string' ? v : null
  }
  let version: number | null = null
  for (const key of toml.keys()) {
    const m = pattern.exec(key)
    if (m) version = Math.max(version ?? 0, Number(m[1]))
  }
  const impact = new Map<string, number>()
  const capacity = new Map<string, number>()
  if (version !== null) {
    for (const [key, value] of toml) {
      const m = pattern.exec(key)
      if (!m || Number(m[1]) !== version || typeof value !== 'number') continue
      ;(m[2] === 'impact' ? impact : capacity).set(m[3], value)
    }
  }
  return {
    path,
    maxRotationSpeed: num('kinetics.maxRotationSpeed'),
    disableStress: bool('kinetics.disableStress'),
    mediumSpeed: num('kinetics.stats.mediumSpeed'),
    fastSpeed: num('kinetics.stats.fastSpeed'),
    minimumWindmillSails: num('kinetics.minimumWindmillSails'),
    windmillSailsPerRPM: num('kinetics.windmillSailsPerRPM'),
    // 0.5.1・6.0 とも [kinetics.contraptions] にある。古い形の [kinetics] も受け付ける
    maxBlocksMoved: num('kinetics.contraptions.maxBlocksMoved') ?? num('kinetics.maxBlocksMoved'),
    movement: {
      movableObsidian: str('kinetics.contraptions.movableObsidian'),
      movableSpawners: str('kinetics.contraptions.movableSpawners'),
      amethystMovement: str('kinetics.contraptions.amethystMovement'),
    },
    extractionTimer: num('logistics.defaultExtractionTimer'),
    bulkPressing: bool('recipes.bulkPressing'),
    bulkCutting: bool('recipes.bulkCutting'),
    mechanicalPumpRange: num('fluids.mechanicalPumpRange'),
    hosePulleyRange: num('fluids.hosePulleyRange'),
    pipesPlaceFluidSourceBlocks: bool('fluids.pipesPlaceFluidSourceBlocks'),
    allowStonecuttingOnSaw: bool('recipes.allowStonecuttingOnSaw'),
    allowShapedSquareInPress: bool('recipes.allowShapedSquareInPress'),
    allowShapelessInMixer: bool('recipes.allowShapelessInMixer'),
    allowBrewingInMixer: bool('recipes.allowBrewingInMixer'),
    stressVersion: version,
    impact,
    capacity,
  }
}

export const CREATE_SERVER_CONFIG = 'create-server.toml'

/** 設定ファイルを探した結果 */
export interface CreateConfigLookup {
  /** 見つからなければ null（内蔵の初期値を使う） */
  readonly config: CreateServerConfig | null
  /** 見つかったファイルのすべて。2つ以上なら、先頭を使ったことを仮定に載せる */
  readonly candidates: readonly string[]
}

/** Modpack から create-server.toml を探す（探す順は calc/serverConfig.ts）。Modpack がない、またはファイルがなければ config は null */
export async function loadCreateConfig(pack: CalcModpack | null): Promise<CreateConfigLookup> {
  const { file, candidates } = await findServerConfig(pack, CREATE_SERVER_CONFIG)
  return { config: file && readCreateServerConfig(file.text, file.path), candidates }
}
