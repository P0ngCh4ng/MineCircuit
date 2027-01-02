// Create: Connected の設定（docs/create-connected.md「設定」）。ワールドの create_connected-server.toml → 内蔵の初期値の順。

import type { CalcModpack } from '../calcPlugin'
import { resolved, type Resolved } from '../provenance'
import { findServerConfig } from '../serverConfig'
import { parseTomlSubset, type TomlValue } from '../tomlSubset'

export const CONNECTED_SERVER_CONFIG = 'create_connected-server.toml'

/** 応力の内蔵の初期値（SU/RPM。AD-CN-STRESS）。ほかの回るブロックは 0 */
const DEFAULT_IMPACTS: Readonly<Record<string, number>> = { kinetic_battery: 64 }
/** 容量の内蔵の初期値（SU/RPM。AD-CN-STRESS） */
const DEFAULT_CAPACITIES: Readonly<Record<string, number>> = { crank_wheel: 8, large_crank_wheel: 8, kinetic_battery: 32 }
/** 信号を受けたブレーキの応力（SU/RPM。AD-CN-BRAKE） */
const DEFAULT_BRAKE_STRESS = 16384
/** 電池が回す速さ（RPM。AD-CN-BATTERY） */
const DEFAULT_DISCHARGE_RPM = 64
/** 電池にたまる量（SU×時間。AD-CN-BATTERY） */
const DEFAULT_BATTERY_CAPACITY = 512
/** 横置きのタンクをボイラーにしたときの、熱の倍率・供給の倍率・段階の上限（AD-TANK） */
const DEFAULT_VESSEL_HEAT = 0.5
const DEFAULT_VESSEL_STRESS = 0.8125
const DEFAULT_VESSEL_MAX_LEVEL = 18

export interface ConnectedConfig {
  /** 使った設定ファイルのパス。なければ null */
  readonly path: string | null
  impact(block: string): Resolved<number>
  capacity(block: string): Resolved<number>
  readonly brakeStress: Resolved<number>
  readonly dischargeRpm: Resolved<number>
  readonly batteryCapacity: Resolved<number>
  readonly vesselHeat: Resolved<number>
  readonly vesselStress: Resolved<number>
  readonly vesselMaxLevel: Resolved<number>
}

/** 設定ファイルの中身（なければ null）から値を決める */
export function readConnectedConfig(text: string | null, path: string | null = null): ConnectedConfig {
  const entries: ReadonlyMap<string, TomlValue> = text === null ? new Map() : parseTomlSubset(text)
  const number = (key: string, builtin: number): Resolved<number> => {
    const value = entries.get(key)
    return typeof value === 'number' ? resolved(value, 'modpack') : resolved(builtin, 'builtin')
  }
  return {
    path,
    impact: (block) => number(`stressValues.v1.impact.${block}`, DEFAULT_IMPACTS[block] ?? 0),
    capacity: (block) => number(`stressValues.v1.capacity.${block}`, DEFAULT_CAPACITIES[block] ?? 0),
    brakeStress: number('stressValues.v1.brakeActiveStress', DEFAULT_BRAKE_STRESS),
    dischargeRpm: number('batteryDischargeRPM', DEFAULT_DISCHARGE_RPM),
    batteryCapacity: number('batteryCapacity', DEFAULT_BATTERY_CAPACITY),
    vesselHeat: number('vesselHeatMultiplier', DEFAULT_VESSEL_HEAT),
    vesselStress: number('vesselBoilerStressMultiplier', DEFAULT_VESSEL_STRESS),
    vesselMaxLevel: number('vesselMaxLevel', DEFAULT_VESSEL_MAX_LEVEL),
  }
}

/** Modpack の設定を読む */
export async function loadConnectedConfig(pack: CalcModpack | null): Promise<ConnectedConfig> {
  const { file } = await findServerConfig(pack, CONNECTED_SERVER_CONFIG)
  return readConnectedConfig(file?.text ?? null, file?.path ?? null)
}
