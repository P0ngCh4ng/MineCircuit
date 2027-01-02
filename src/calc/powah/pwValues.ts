// Powah の設定（config/powah.json5）と、内蔵の初期値（docs/powah.md「設定」。PW-CONFIG）。

import type { CalcModpack } from '../calcPlugin'
import { parseJson5, type Json5Value } from '../json5Subset'
import type { Provenance } from '../provenance'
import { PW_TIERS, type PwSection, type PwTier } from './pwBlocks'

export const PW_CONFIG = 'config/powah.json5'

type Row = readonly number[]
/** 段ごとの倍率。電気の量はどれもこの倍 */
const SCALE: Row = [1, 4, 10, 40, 100, 400, 2000]
/** 太陽光パネルと熱の発電機の作る量の倍率 */
const SLOW: Row = [1, 3, 5, 10, 20, 40, 100]
const row = (n: number, scale = SCALE): Row => scale.map((s) => s * n)

export type PwField = 'capacities' | 'transfer_rates' | 'generation_rates' | 'charging_rates'
const generator = (make: Row): Partial<Record<PwField, Row>> => ({ capacities: row(20_000), transfer_rates: row(80), generation_rates: make })
const storage = { capacities: row(1_000_000), transfer_rates: row(1000) }

const DEFAULTS: Readonly<Record<PwSection, Partial<Record<PwField, Row>>>> = {
  'generators.furnators': generator(row(20)),
  'generators.magmators': generator(row(20)),
  'generators.thermo_generators': generator(row(20, SLOW)),
  'generators.solar_panels': generator(row(20, SLOW)),
  'generators.reactors': { capacities: row(250_000), transfer_rates: row(1000), generation_rates: row(250) },
  'devices.energy_cells': storage,
  'devices.ender_cells': { transfer_rates: row(1000) },
  'devices.ender_gates': { transfer_rates: row(500) },
  'devices.cables': { transfer_rates: row(500) },
  'devices.dischargers': storage,
  'devices.hoppers': { ...storage, charging_rates: row(500) },
  'devices.player_transmitters': { ...storage, charging_rates: row(500) },
  'devices.energizing_rods': { capacities: row(10_000), transfer_rates: row(100) },
}

const GENERAL = { energy_per_fuel_tick: 30, energizing_range: 4, energizing_energy_ratio: 1 } as const
/** 設定に書ける数の範囲。段ごとのチャンネルの数は 1〜12 */
const RANGES = { energy_per_fuel_tick: [1, 2 ** 31 - 1], energizing_range: [1, 32], energizing_energy_ratio: [0.001, 1000] } as const
const TABLES = {
  magmatic_fluids: { 'minecraft:lava': 10_000 },
  coolant_fluids: { 'minecraft:water': 1 },
  heat_blocks: { 'minecraft:lava': 1000, 'minecraft:magma_block': 800, 'powah:blazing_crystal_block': 2800 },
} as const

export interface PwValues {
  rate(section: PwSection, field: PwField, tier: PwTier): number
  general(key: keyof typeof GENERAL): number
  /** ID → 数。設定は初期値に足される（同じ ID は設定の数になる） */
  table(key: keyof typeof TABLES): Readonly<Record<string, number>>
  readonly source: Provenance
  readonly notes: readonly string[]
}

const isObject = (v: Json5Value | undefined): v is { readonly [key: string]: Json5Value } => typeof v === 'object' && v !== null && !Array.isArray(v)

export async function loadPwValues(pack: CalcModpack | null): Promise<PwValues> {
  const text = pack ? await pack.config(PW_CONFIG) : null
  const json = text === null ? null : parseJson5(text)
  const read = (path: string): Json5Value | undefined => path.split('.').reduce<Json5Value | undefined>((v, k) => (isObject(v) ? v[k] : undefined), json)
  const inRange = (path: string, [min, max]: readonly [number, number]): boolean => Number(read(path)) >= min && Number(read(path)) <= max
  // 段の数が 1 つでも足りないか、範囲の外の数が 1 つでもあると、ゲームは設定の全部を初期値に戻す
  const sound =
    (Object.entries(DEFAULTS) as [PwSection, object][]).every(
      ([section, fields]) => !isObject(read(section)) || [...Object.keys(fields), ...(section.startsWith('devices.ender_') ? ['channels'] : [])].every((f) => PW_TIERS.every((t) => inRange(`${section}.${f}.${t}`, [1, f === 'channels' ? 12 : Infinity]))),
    ) && (Object.entries(RANGES) as [string, readonly [number, number]][]).every(([key, range]) => read(`general.${key}`) === undefined || inRange(`general.${key}`, range))
  const missing = !pack ? 'Modpack がない' : text === null ? `${PW_CONFIG} がない` : json === null ? `${PW_CONFIG} が読めない` : !sound ? `${PW_CONFIG} に、足りない数か範囲の外の数がある` : null
  const at = (path: string): Json5Value | undefined => (missing === null ? read(path) : undefined)
  const number = (path: string, initial: number): number => {
    const v = at(path)
    return typeof v === 'number' ? v : initial
  }
  return {
    rate: (section, field, tier) => number(`${section}.${field}.${tier}`, DEFAULTS[section][field]![PW_TIERS.indexOf(tier)]!),
    general: (key) => number(`general.${key}`, GENERAL[key]),
    table: (key) => {
      const v = at(`general.${key}`)
      return { ...TABLES[key], ...Object.fromEntries(Object.entries(isObject(v) ? v : {}).filter((e): e is [string, number] => typeof e[1] === 'number')) }
    },
    source: missing === null ? 'modpack' : 'builtin',
    notes: missing === null ? [] : [`${missing}ので、Powah の内蔵の初期値を使った`],
  }
}
