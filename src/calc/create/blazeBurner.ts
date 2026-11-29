// ブレイズバーナーの熱の強さ（docs/create-throughput.md「機械が処理を始める条件」の TP-BURNER-HEAT・TP-BASIN-HEAT。#283）。
// 保存した `blaze` は、燃料が切れたあとの値に変わっていないことがあるので、生データの燃料から決め直す。

import type { BlockState } from '../../domain/blockState'
import type { RawNbt } from '../../domain/nbt'
import type { HeatRequirement } from '../../io/modpack/recipes'
import { nbtBoolean, nbtNumber } from '../nbtValues'

/** 熱の強さ（BlazeBurnerBlock.HeatLevel）。弱い順 */
export type HeatLevel = 'none' | 'smouldering' | 'fading' | 'kindled' | 'seething'

const HEAT_LEVELS: readonly HeatLevel[] = ['none', 'smouldering', 'fading', 'kindled', 'seething']

function isHeatLevel(v: string | undefined): v is HeatLevel {
  return (HEAT_LEVELS as readonly (string | undefined)[]).includes(v)
}

/** 熱の強さと、燃料を入れ続けるとみなしたか */
export interface BurnerHeat {
  readonly level: HeatLevel
  /** 燃料は切れるので、この強さが続くには燃料を入れ続ける必要がある（仮定に載せる） */
  readonly fuelAssumed: boolean
}

/**
 * ブレイズバーナー（`create:blaze_burner`）の熱の強さ（TP-BURNER-HEAT）。ブレイズバーナーでなければ null。
 * - `none`・`smouldering` はそのまま
 * - 生データの `isCreative=true` なら保存した `blaze` のまま
 * - 生データの `fuelLevel` が 0 なら燃料が切れて `smouldering`
 * - 燃料があるか、生データがなければ保存した `blaze` を使い、燃料を入れ続けるとみなす
 */
export function burnerHeat(state: BlockState | null, blockEntity: RawNbt | null): BurnerHeat | null {
  if (state?.id.toString() !== 'create:blaze_burner') return null
  const saved = state.properties.blaze
  // ゲームは blaze を必ず残す。読めなければ、置いたばかりのバーナーと同じ熱なし
  const level: HeatLevel = isHeatLevel(saved) ? saved : 'none'
  if (level === 'none' || level === 'smouldering') return { level, fuelAssumed: false }
  if (nbtBoolean(blockEntity, 'isCreative') === true) return { level, fuelAssumed: false }
  if (blockEntity && (nbtNumber(blockEntity, 'fuelLevel') ?? 0) === 0) return { level: 'smouldering', fuelAssumed: false }
  return { level, fuelAssumed: true }
}

/** 弱い熱（`smouldering`）を出すブロック（タグ `create:passive_boiler_heaters`。BasinBlockEntity.getHeatLevelOf） */
const PASSIVE_HEATERS = new Set([
  'create:lit_blaze_burner',
  'minecraft:magma_block',
  'minecraft:lava',
  'minecraft:fire',
  'minecraft:soul_fire',
  'minecraft:campfire',
  'minecraft:soul_campfire',
])

/** ベイスンの真下のブロックの熱の強さ（TP-BASIN-HEAT）。ブレイズバーナーは TP-BURNER-HEAT */
export function heatBelow(state: BlockState | null, blockEntity: RawNbt | null): BurnerHeat {
  const burner = burnerHeat(state, blockEntity)
  if (burner) return burner
  if (!state || !PASSIVE_HEATERS.has(state.id.toString())) return { level: 'none', fuelAssumed: false }
  // 火の消えた焚き火は熱なし（BlockHelper.isNotUnheated）
  return { level: state.properties.lit === 'false' ? 'none' : 'smouldering', fuelAssumed: false }
}

/** 熱の条件を満たすか（HeatCondition.testBlazeBurner）。条件がなければ満たす */
export function heatSatisfies(requirement: HeatRequirement | undefined, level: HeatLevel): boolean {
  if (requirement === 'superheated') return level === 'seething'
  if (requirement === 'heated') return level !== 'none' && level !== 'smouldering'
  return true
}

/** 熱の強さの名前（画面・仮定の文） */
export const HEAT_LEVEL_NAMES: Readonly<Record<HeatLevel, string>> = {
  none: '熱なし',
  smouldering: 'くすぶり（smouldering）',
  fading: '弱まり（fading）',
  kindled: '熱する（kindled）',
  seething: '強く熱する（seething）',
}
