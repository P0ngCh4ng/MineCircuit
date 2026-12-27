// ブレイズバーナーの熱の強さ（docs/create-throughput.md「機械が処理を始める条件」の TP-BURNER-HEAT・TP-BASIN-HEAT。#283）。
// 保存した `blaze` は、燃料が切れたあとの値に変わっていないことがあるので、生データの燃料から決め直す。

import type { BlockState } from '../../domain/blockState'
import type { RawNbt } from '../../domain/nbt'
import type { HeatRequirement } from '../../io/modpack/recipes'
import { nbtBoolean, nbtNumber } from '../nbtValues'
import { BUILTIN_CREATE_TAGS, type CreateTags } from './createBlockTags'

/** 熱の強さ（BlazeBurnerBlock.HeatLevel）。弱い順 */
export type HeatLevel = 'none' | 'smouldering' | 'fading' | 'kindled' | 'seething'

const HEAT_LEVELS: readonly HeatLevel[] = ['none', 'smouldering', 'fading', 'kindled', 'seething']

export function isHeatLevel(v: string | undefined): v is HeatLevel {
  return (HEAT_LEVELS as readonly (string | undefined)[]).includes(v)
}

export const BLAZE_BURNER = 'create:blaze_burner'

/** 生データの fuelLevel（BlazeBurnerBlockEntity.FuelType の順）。1 はふつうの燃料、2 はブレイズケーキ */
const FUEL_NORMAL = 1
const FUEL_SPECIAL = 2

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
 * - `burnTimeRemaining` が 0 なら、`fuelLevel` が 1 は燃料が切れて `smouldering`、2 はふつうの燃料に変わって `kindled`
 * - 燃料があるか、生データがなければ保存した `blaze` を使い、燃料を入れ続けるとみなす
 * - fed は、設計図の中のデプロイヤー・機械アームが入れる燃料の熱（TP-BURNER-FED）。保存した燃料より強ければ、こちらになる
 */
export function burnerHeat(state: BlockState | null, blockEntity: RawNbt | null, fed: FedHeat | null = null): BurnerHeat | null {
  if (state?.id.toString() !== BLAZE_BURNER) return null
  const own = fueledHeat(state, blockEntity)
  // ブレイズのいないバーナーと、燃料の切れないバーナーは、燃料を受け取らない（tryUpdateFuel）
  if (fed === null || state.properties.blaze === 'none' || nbtBoolean(blockEntity, 'isCreative') === true) return own
  return HEAT_LEVELS.indexOf(fed) > HEAT_LEVELS.indexOf(own.level) ? { level: fed, fuelAssumed: true } : own
}

/** 燃料を入れたバーナーの熱（TP-BURNER-FED） */
export type FedHeat = 'kindled' | 'seething'

/** 物 item を燃料として入れたときの熱（TP-BURNER-FED）。強い燃料（ブレイズケーキとタグ）は強く熱する。ほかは、ふつうの燃料とみなす */
export function fuelHeat(item: string, tags: CreateTags): FedHeat {
  return item === 'create:blaze_cake' || tags.item('create:blaze_burner_fuel/special', item) === true ? 'seething' : 'kindled'
}

/** 燃料を生データに持つバーナー（ブレイズバーナーと、同じ形で燃料を持つアドオンのもの）の熱の強さ（TP-BURNER-HEAT・AD-CA-BURNER） */
function fueledHeat(state: BlockState, blockEntity: RawNbt | null): BurnerHeat {
  const saved = state.properties.blaze
  // ゲームは blaze を必ず残す。読めなければ、置いたばかりのバーナーと同じ熱なし
  const level: HeatLevel = isHeatLevel(saved) ? saved : 'none'
  if (level === 'none' || level === 'smouldering') return { level, fuelAssumed: false }
  if (nbtBoolean(blockEntity, 'isCreative') === true) return { level, fuelAssumed: false }
  const fuel = blockEntity ? (nbtNumber(blockEntity, 'fuelLevel') ?? 0) : null
  if (fuel === 0) return { level: 'smouldering', fuelAssumed: false }
  // 燃える時間が 0 なら、次の tick に燃料が切れる。ふつうの燃料はなくなり、ブレイズケーキはふつうの燃料に変わる（tick）
  if (nbtNumber(blockEntity, 'burnTimeRemaining') === 0) {
    if (fuel === FUEL_NORMAL) return { level: 'smouldering', fuelAssumed: false }
    if (fuel === FUEL_SPECIAL) return { level: 'kindled', fuelAssumed: true }
  }
  return { level, fuelAssumed: true }
}

/**
 * ブレイズバーナーと同じ形で燃料を持つアドオンのバーナーか（熱の強さ `blaze` と、生データの `fuelLevel`。AD-CA-BURNER）。
 * Crafts & Additions の液体のバーナーは、燃料の種類・残りの時間の持ち方が Create のブレイズバーナーと同じ
 */
export function isFueledBurner(state: BlockState, blockEntity: RawNbt | null): boolean {
  return isHeatLevel(state.properties.blaze) && nbtNumber(blockEntity, 'fuelLevel') !== null
}

/**
 * ベイスンの真下のブロックの熱の強さ（TP-BASIN-HEAT。BasinBlockEntity.getHeatLevelOf）。ブレイズバーナーは TP-BURNER-HEAT。
 * ほかに熱の強さ（`blaze`）を持つブロックはその値。持たなければ、弱い熱を出すブロック（タグ `create:passive_boiler_heaters`。TP-TAG-BLOCK）は
 * `smouldering`、ほかは熱なし
 */
export function heatBelow(state: BlockState | null, blockEntity: RawNbt | null, tags: CreateTags = BUILTIN_CREATE_TAGS, fed: FedHeat | null = null): BurnerHeat {
  const burner = burnerHeat(state, blockEntity, fed)
  if (burner) return burner
  if (!state) return { level: 'none', fuelAssumed: false }
  const saved = state.properties.blaze
  // 液体を燃やすバーナーは、保存した熱によらず、燃やす液体の熱になる（AD-CA-BURNING）
  if (fed !== null && isHeatLevel(saved)) return { level: fed, fuelAssumed: true }
  if (isHeatLevel(saved)) return isFueledBurner(state, blockEntity) ? fueledHeat(state, blockEntity) : { level: saved, fuelAssumed: false }
  const id = state.id.toString()
  if (!tags.block('create:passive_boiler_heaters', id)) return { level: 'none', fuelAssumed: false }
  // 火の消えた焚き火は熱なし（BlockHelper.isNotUnheated）
  const unlit = state.properties.lit === 'false' && tags.block('minecraft:campfires', id)
  return { level: unlit ? 'none' : 'smouldering', fuelAssumed: false }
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
