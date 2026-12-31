// AE2 の電力（docs/ae2.md「電力」）。単位は AE と AE/t。

import type { AssumptionLog } from '../assumptionLog'
import { nbtNumber } from '../nbtValues'
import { cellDrain, savedItems } from './ae2Blocks'
import type { AeNode } from './ae2Graph'
import type { Ae2Values } from './ae2Values'

/** チャンネルが通ったところ1つあたりの消費（AE-PW-CHANNEL） */
const AE_PER_STEP = 1 / 128

/** 振動チャンバーが1つで作れる最大（AE-PW-CHAMBER） */
export const CHAMBER_MAX = 40

/** 1つのブロックが待っている間に使う電力。中身で変わるものは生データを見る（AE-PW-IDLE） */
export function idleDrain(node: AeNode, values: Ae2Values, log: AssumptionLog): number {
  const base = node.device.idle
  switch (node.id) {
    case 'drive':
      return base + cells(node, () => true, log)
    case 'chest':
      return base + cells(node, (slot) => slot === 'item1', log)
    case 'wireless_access_point': {
      const boosters = savedItems(node.data).reduce((n, item) => n + item.count, 0)
      return values.wirelessBase.value + values.wirelessPerBooster.value * boosters ** (1 + boosters / 64)
    }
    default:
      return base
  }
}

function cells(node: AeNode, inSlot: (slot: string) => boolean, log: AssumptionLog): number {
  let sum = 0
  for (const item of savedItems(node.data)) {
    if (!inSlot(item.slot)) continue
    const drain = cellDrain(item.id)
    if (drain === null) log.add(`${item.id} は消費の分からないセルなので、0 AE/t とみなした`, node.pos)
    sum += drain ?? 0
  }
  return sum
}

/** 電力の出どころ */
export interface PowerSupply {
  /** 無限に出る（クリエイティブのエネルギーセル） */
  readonly creative: boolean
  /** 外の電気を受ける口（エネルギーアクセプター・コントローラー）の数 */
  readonly inlets: number
  /** 燃料の入った振動チャンバーが作る最大（AE/t） */
  readonly chambers: number
  /** 保存されたときにたまっていた量（AE） */
  readonly stored: number
  /** ためられる量（AE） */
  readonly storage: number
}

const STORAGE: Readonly<Record<string, number>> = { energy_cell: 200_000, dense_energy_cell: 1_600_000, controller: 8000 }
const INLETS = new Set(['energy_acceptor', 'cable_energy_acceptor', 'controller'])

export function powerSupply(nodes: readonly AeNode[]): PowerSupply {
  let inlets = 0
  let chambers = 0
  let stored = 0
  let storage = 0
  for (const n of nodes) {
    if (INLETS.has(n.id)) inlets++
    if (n.id === 'vibration_chamber' && ((nbtNumber(n.data, 'burnTime') ?? 0) > 0 || savedItems(n.data).length > 0)) chambers += CHAMBER_MAX
    const size = STORAGE[n.id]
    if (size === undefined) continue
    storage += size
    stored += Math.min(size, nbtNumber(n.data, 'internalCurrentPower') ?? 0)
  }
  return { creative: nodes.some((n) => n.id === 'creative_energy_cell'), inlets, chambers, stored, storage }
}

/** 電力が来る見込みがあるか。口があれば、外から足りるだけ来るとみなす */
export function hasPower(s: PowerSupply): boolean {
  return s.creative || s.inlets > 0 || s.chambers > 0 || s.stored > 0
}

/** 使う電力に足りるか。ためた分があるうちは動く */
export function coversDrain(s: PowerSupply, drain: number): boolean {
  return s.creative || s.inlets > 0 || s.stored > 0 || s.chambers >= drain
}

/** ネットワーク1つが使う電力（AE/t） */
export function gridDrain(idle: number, steps: number, values: Ae2Values): number {
  return (idle + steps * AE_PER_STEP) * values.usageMultiplier.value
}
