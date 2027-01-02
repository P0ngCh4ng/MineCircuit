// Powah のブロックの名前（docs/powah.md「扱うブロック」）。

import type { BlockState } from '../../domain/blockState'

export const PW_NAMESPACE = 'powah'

/** 段。並びは生データの番号と、原子炉の燃料の減り方に使う順 */
export const PW_TIERS = ['starter', 'basic', 'hardened', 'blazing', 'niotic', 'spirited', 'nitro'] as const
export type PwTier = (typeof PW_TIERS)[number]

/** ブロックの名前の前の部分 → 設定の項目。発電機は generators、ほかは devices の下 */
export const PW_KINDS = {
  furnator: 'generators.furnators',
  magmator: 'generators.magmators',
  thermo_generator: 'generators.thermo_generators',
  solar_panel: 'generators.solar_panels',
  reactor: 'generators.reactors',
  energy_cell: 'devices.energy_cells',
  ender_cell: 'devices.ender_cells',
  ender_gate: 'devices.ender_gates',
  energy_cable: 'devices.cables',
  energy_discharger: 'devices.dischargers',
  energy_hopper: 'devices.hoppers',
  player_transmitter: 'devices.player_transmitters',
  energizing_rod: 'devices.energizing_rods',
} as const
export type PwKind = keyof typeof PW_KINDS
export type PwSection = (typeof PW_KINDS)[PwKind]

export interface PwBlock {
  readonly kind: PwKind
  /** creative はエネルギーセルだけ */
  readonly tier: PwTier | 'creative'
}

const NAME = new RegExp(`^(${Object.keys(PW_KINDS).join('|')})_(${[...PW_TIERS, 'creative'].join('|')})$`)
export const ORB = 'powah:energizing_orb'

/** 段のあるブロックなら、種類と段 */
export function pwBlock(state: BlockState | null): PwBlock | null {
  const m = state?.id.namespace === PW_NAMESPACE ? NAME.exec(state.id.path) : null
  return m ? { kind: m[1] as PwKind, tier: m[2] as PwTier } : null
}
