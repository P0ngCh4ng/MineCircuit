// Ad Astra の設定（docs/ad-astra.md「値の出どころ」。AS-CONFIG）。Modpack の設定ファイル → 内蔵の初期値の順。

import type { CalcModpack } from '../calcPlugin'
import type { Provenance } from '../provenance'
import { parseTomlSubset } from '../tomlSubset'

export const AS_CONFIG = 'config/ad_astra.toml'

export const AS_DEFAULTS = {
  'coalGenerator.maxEnergy': 9000,
  'coalGenerator.energyPerTick': 10,
  'compressor.maxEnergy': 9000,
  'compressor.energyPerTick': 10,
  'fuelRefinery.maxEnergy': 9000,
  'fuelRefinery.energyPerTick': 30,
  'fuelRefinery.tankBuckets': 3,
  'oxygenLoader.maxEnergy': 9000,
  'oxygenLoader.energyPerTick': 10,
  'oxygenLoader.tankBuckets': 3,
  'oxygenDistributor.maxEnergy': 20_000,
  'oxygenDistributor.fluidConversionEnergyPerTick': 5,
  'oxygenDistributor.tankBuckets': 3,
  'oxygenDistributor.maxBlockChecks': 2000,
  'oxygenDistributor.oxygenMultiplier': 0.8,
  'oxygenDistributor.energyMultiplier': 3,
  'solarPanel.maxEnergy': 18_000,
  'solarPanel.energyMultiplier': 1,
  'waterPump.maxEnergy': 9000,
  'waterPump.energyPerTick': 10,
  'waterPump.tankBuckets': 6,
  'waterPump.transferPerTick': 810,
  'waterPump.deleteWaterBelowWaterPump': 1,
  'energizer.maxEnergy': 2_000_000,
  'energizer.energyPerTick': 170,
  'cryoFreezer.maxEnergy': 30_000,
  'cryoFreezer.energyPerTick': 24,
  'cryoFreezer.tankBuckets': 3,
} as const

export type AsKey = keyof typeof AS_DEFAULTS

export interface AsValues {
  readonly get: (key: AsKey) => number
  readonly source: Provenance
  readonly note: string | null
}

export async function loadAsValues(pack: CalcModpack | null): Promise<AsValues> {
  const text = pack ? await pack.config(AS_CONFIG) : null
  const read = parseTomlSubset(text ?? '')
  return {
    get(key) {
      const v = read.get(key)
      return v === undefined || typeof v === 'string' ? AS_DEFAULTS[key] : Number(v)
    },
    source: text === null ? 'builtin' : 'modpack',
    note: text === null ? `${AS_CONFIG} がないので、Ad Astra の内蔵の初期値を使った` : null,
  }
}
