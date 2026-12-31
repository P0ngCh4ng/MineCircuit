// AE2 の設定（docs/ae2.md「値の出どころ」）。Modpack の config/appliedenergistics2/common.json → 内蔵の初期値の順。

import type { CalcModpack } from '../calcPlugin'
import { resolved, type Resolved } from '../provenance'

export const AE2_CONFIG_PATH = 'config/appliedenergistics2/common.json'

/** チャンネルの数え方。倍率 0 は制限なし */
export type ChannelMode = 'infinite' | 'default' | 'x2' | 'x3' | 'x4'

const CHANNEL_FACTORS: Readonly<Record<ChannelMode, number>> = { infinite: 0, default: 1, x2: 2, x3: 3, x4: 4 }

export interface Ae2Values {
  readonly channelMode: Resolved<ChannelMode>
  /** 1 E が何 AE か（TechReborn の比） */
  readonly aePerE: Resolved<number>
  /** 消費の倍率 */
  readonly usageMultiplier: Resolved<number>
  readonly wirelessBase: Resolved<number>
  readonly wirelessPerBooster: Resolved<number>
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

export async function loadAe2Values(pack: CalcModpack | null): Promise<Ae2Values> {
  const notes: string[] = []
  const text = pack ? await pack.config(AE2_CONFIG_PATH) : null
  let root: Section = {}
  if (text === null) {
    notes.push(pack ? `${AE2_CONFIG_PATH} がないので、AE2 の内蔵の初期値を使った` : 'Modpack がないので、AE2 の内蔵の初期値を使った')
  } else {
    try {
      root = section(JSON.parse(text))
    } catch {
      notes.push(`${AE2_CONFIG_PATH} を読めないので、AE2 の内蔵の初期値を使った`)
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
    aePerE: number('PowerRatios', 'TechReborn', 2),
    usageMultiplier: number('PowerRatios', 'UsageMultiplier', 1),
    wirelessBase: number('wireless', 'wirelessBaseCost', 8),
    wirelessPerBooster: number('wireless', 'wirelessCostMultiplier', 1),
    notes,
  }
}
