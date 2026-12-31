// Hephaestus の設定（docs/hephaestus.md「値の出どころ」。HP-CONFIG）。Modpack の設定ファイル → 内蔵の初期値の順。

import type { Vec3 } from '../../domain/vec3'
import type { CalcModpack } from '../calcPlugin'
import type { Provenance } from '../provenance'
import { parseTomlSubset } from '../tomlSubset'

export const HP_CONFIG = 'config/tconstruct-common.toml'

/** 液体の量の単位（droplet） */
export const INGOT = 9000
export const BUCKET = 81_000

/** 鉱石を溶かす場所。byproduct は、鋳造炉で一緒に出る液体 */
export type OrePlace = 'melter' | 'smeltery' | 'foundry' | 'foundry_byproduct'
export type OreKind = 'metal' | 'gem'

const KEYS = { metal: { key: 'nuggetsPerMetal', max: 45, per: 9 }, gem: { key: 'shardsPerGem', max: 20, per: 4 } } as const
const DEFAULTS: Readonly<Record<OrePlace, Readonly<Record<OreKind, number>>>> = {
  melter: { metal: 12, gem: 8 },
  smeltery: { metal: 12, gem: 8 },
  foundry: { metal: 9, gem: 4 },
  foundry_byproduct: { metal: 3, gem: 4 },
}

export interface HpValues {
  /** 鉱石の倍率をかけたあとの量（HP-ORE-RATE）。端数は切り捨てる */
  readonly boost: (place: OrePlace, kind: OreKind, amount: number) => number
  readonly source: Provenance
  readonly note: string | null
}

/** 溶鉱炉と鋳造炉の、ためられる液体と、4 tick に減る燃料（HP-FURNACE-SIZE・HP-FUEL-RATE）。inner は内側の幅・高さ・奥行き */
export function furnaceSize(kind: 'smeltery' | 'foundry', [dx, dy, dz]: Vec3): { readonly capacity: number; readonly fuelRate: number } {
  if (kind === 'smeltery') return { capacity: INGOT * 12 * dx * dy * dz, fuelRate: (1 + Math.trunc((2 * dx * dy + 2 * dy * dz + dx * dz) / 15)) * 810 }
  return { capacity: INGOT * 8 * (dx + 2) * (dy + 1) * (dz + 2), fuelRate: 1 + Math.trunc((2 * (dx + 2) * dy + 2 * dy * dz + (dx + 2) * (dz + 2)) / 18) }
}

export async function loadHpValues(pack: CalcModpack | null): Promise<HpValues> {
  const text = pack ? await pack.config(HP_CONFIG) : null
  const read = parseTomlSubset(text ?? '')
  return {
    boost(place, kind, amount) {
      const { key, max, per } = KEYS[kind]
      const v = read.get(`recipes.ore_rates.${place}.${key}`)
      // 範囲の外の値は、ゲームが初期値に戻す
      const rate = typeof v === 'number' && Number.isInteger(v) && v >= 1 && v <= max ? v : DEFAULTS[place][kind]
      return Math.trunc((amount * rate) / per)
    },
    source: text === null ? 'builtin' : 'modpack',
    note: text === null ? `${HP_CONFIG} がないので、Hephaestus の内蔵の初期値を使った` : null,
  }
}
