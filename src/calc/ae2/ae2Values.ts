// AE2 の設定（docs/ae2.md「値の出どころ」）。Modpack の common.json → 内蔵の初期値の順。

import type { CalcModpack } from '../calcPlugin'
import { resolved, type Resolved } from '../provenance'
import type { Ae2Version } from './ae2Version'

/** 設定のファイル。版で場所が違う */
export const AE2_CONFIG_PATH: Readonly<Record<Ae2Version, string>> = { '11': 'config/appliedenergistics2/common.json', '15': 'config/ae2/common.json' }

/** チャンネルの数え方。倍率 0 は制限なし */
export type ChannelMode = 'infinite' | 'default' | 'x2' | 'x3' | 'x4'

const CHANNEL_FACTORS: Readonly<Record<ChannelMode, number>> = { infinite: 0, default: 1, x2: 2, x3: 3, x4: 4 }

export interface Ae2Values {
  readonly channelMode: Resolved<ChannelMode>
  /** 外の電気の単位。11（Fabric）は E、15（Forge）は FE */
  readonly unit: 'E' | 'FE'
  /** 外の電気 1 が何 AE か。設定の名前は、11 が TechReborn、15 が ForgeEnergy */
  readonly aePerE: Resolved<number>
  /** 消費の倍率 */
  readonly usageMultiplier: Resolved<number>
  readonly wirelessBase: Resolved<number>
  readonly wirelessPerBooster: Resolved<number>
  /** 振動チャンバー1つの最大（AE/t。カードなし） */
  readonly chamberMax: Resolved<number>
  /** クリスタル共振発電機が作る量（AE/t） */
  readonly resonanceRate: Resolved<number>
  /** 振動チャンバーの最小（AE/t）。15 だけが使う */
  readonly chamberMin: Resolved<number>
  /** ネットワークの節1つが、ためておける量（AE）。15 だけが使う */
  readonly bufferPerNode: Resolved<number>
  readonly notes: readonly string[]
}

/** 太さが normal（8）か dense（32）の線が運べるチャンネルの数（AE-CH-CAPACITY） */
export function capacity(mode: ChannelMode, kind: 'normal' | 'dense'): number {
  const factor = CHANNEL_FACTORS[mode]
  return factor === 0 ? Infinity : factor * (kind === 'dense' ? 32 : 8)
}

type Section = Readonly<Record<string, unknown>>

function section(v: unknown): Section {
  return typeof v === 'object' && v !== null && !Array.isArray(v) ? (v as Section) : {}
}

export async function loadAe2Values(pack: CalcModpack | null, version: Ae2Version): Promise<Ae2Values> {
  const notes: string[] = []
  const path = AE2_CONFIG_PATH[version]
  const text = pack ? await pack.config(path) : null
  let root: Section = {}
  if (text === null) {
    notes.push(pack ? `${path} がないので、AE2 の内蔵の初期値を使った` : 'Modpack がないので、AE2 の内蔵の初期値を使った')
  } else {
    try {
      root = section(JSON.parse(text))
    } catch {
      notes.push(`${path} を読めないので、AE2 の内蔵の初期値を使った`)
    }
  }
  const number = (group: string, key: string, initial: number): Resolved<number> => {
    const v = section(root[group])[key]
    return typeof v === 'number' && Number.isFinite(v) ? resolved(v, 'modpack') : resolved(initial, 'builtin')
  }
  const mode = section(root.general).channels
  const known = typeof mode === 'string' && Object.hasOwn(CHANNEL_FACTORS, mode.toLowerCase())
  return {
    channelMode: known ? resolved(mode.toLowerCase() as ChannelMode, 'modpack') : resolved('default', 'builtin'),
    unit: version === '11' ? 'E' : 'FE',
    aePerE: version === '11' ? number('PowerRatios', 'TechReborn', 2) : number('PowerRatios', 'ForgeEnergy', 0.5),
    usageMultiplier: number('PowerRatios', 'UsageMultiplier', 1),
    wirelessBase: number('wireless', 'wirelessBaseCost', 8),
    wirelessPerBooster: number('wireless', 'wirelessCostMultiplier', 1),
    chamberMax: version === '11' ? resolved(40, 'builtin') : number('vibrationChamber', 'baseMaxEnergyPerGameTick', 40),
    resonanceRate: number('PowerRatios', 'CrystalResonanceGeneratorRate', 20),
    chamberMin: number('vibrationChamber', 'minEnergyPerGameTick', 4),
    bufferPerNode: number('PowerRatios', 'GridEnergyStoragePerNode', 25),
    notes,
  }
}
