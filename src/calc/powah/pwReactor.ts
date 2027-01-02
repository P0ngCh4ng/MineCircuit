// 原子炉の温度と、作る電気と、燃料の減り方（docs/powah.md「原子炉」）。

/** 燃料の量の上限と、これ以下なら枠のウラニナイトを 1 個使う量と、1 個の量（PW-REACTOR-FUEL） */
export const FUEL = { most: 1000, refill: 900, each: 100 } as const
/** 温度の目標に足す数（PW-REACTOR-HEAT） */
const HEAT = { fuel: 700, carbon: 180, redstone: 120, most: 1000 } as const

/** 固体の冷却材 → もつ量と、冷たさ（PW-REACTOR-COOL）。もつ量は 40 tick に 1 減る */
export const SOLID_COOLANTS: Readonly<Record<string, readonly [amount: number, cold: number]>> = {
  'minecraft:snow_block': [48, -3],
  'minecraft:snowball': [12, -3],
  'minecraft:ice': [48, -5],
  'minecraft:packed_ice': [192, -8],
  'minecraft:blue_ice': [568, -17],
  'powah:dry_ice': [712, -32],
}
/** 赤石 → もつ量 */
export const REDSTONE: Readonly<Record<string, number>> = { 'minecraft:redstone': 18, 'minecraft:redstone_block': 162 }

export interface ReactorState {
  readonly fuel: number
  readonly temperature: number
  readonly carbon: boolean
  readonly redstone: boolean
  /** 冷却の液体の冷たさ。入っていなければ null */
  readonly fluid: number | null
  /** 固体の冷却材の冷たさ。なければ 0 */
  readonly solid: number
}

/** 温度が向かう値。燃料があるとき */
export function targetTemperature({ carbon, redstone, fluid, solid }: Omit<ReactorState, 'temperature' | 'fuel'>): number {
  const heat = Math.min(HEAT.fuel + (carbon ? HEAT.carbon : 0) + (redstone ? HEAT.redstone : 0), HEAT.most)
  return fluid === null ? heat : heat / (Math.abs(solid - fluid) + 1)
}

/** 温度で変わる割合。高いほど、燃料が減り、電気が少ない */
const loss = ({ temperature, redstone }: ReactorState): number => ((temperature / 1000) * 0.98) / 2 * (redstone ? 1.4 : 1)

/** 1 tick に作る電気（PW-REACTOR-MAKE） */
export const reactorMake = (s: ReactorState, rate: number): number => Math.trunc((((1 - loss(s)) * (s.fuel / 1000) * rate) / (s.carbon ? 1 : 1.2)) / (s.redstone ? 1 : 1.4))

/** 1 tick に減る燃料。tier は段の番号 */
export const reactorBurn = (s: ReactorState, tier: number): number => (1 + tier * 0.25) * loss(s)
