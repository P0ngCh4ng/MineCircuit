// Astral Generators の設定（docs/astral-generators.md「値の出どころ」。AG-CONFIG）。Modpack の設定ファイル → 内蔵の初期値の順。

import type { CalcModpack } from '../calcPlugin'
import type { Provenance } from '../provenance'
import { parseTomlSubset } from '../tomlSubset'

export const AG_CONFIG = 'config/astralgenerators.toml'

const DEFAULTS = {
  waterBoilingPoint: 100,
  steamExpansionRatio: 160,
  idealWaterConsumption: 81,
  dragCoefficient: 0.005,
  acceleratorFactor: 0.001,
  maxSteamIntake: 18_000,
  energyMultiplier: 4,
  ironTransceiverTransferRate: 1000,
  electrumTransceiverTransferRate: 10_000,
} as const

export type AgKey = keyof typeof DEFAULTS

export interface AgValues {
  readonly get: (key: AgKey) => number
  readonly source: Provenance
  readonly note: string | null
}

export async function loadAgValues(pack: CalcModpack | null): Promise<AgValues> {
  const text = pack ? await pack.config(AG_CONFIG) : null
  const read = parseTomlSubset(text ?? '')
  return {
    get(key) {
      const v = read.get(key)
      return typeof v === 'number' ? v : DEFAULTS[key]
    },
    source: text === null ? 'builtin' : 'modpack',
    note: text === null ? `${AG_CONFIG} がないので、Astral Generators の内蔵の初期値を使った` : null,
  }
}
