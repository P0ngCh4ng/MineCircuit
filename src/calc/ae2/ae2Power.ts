// AE2 の電力（docs/ae2.md「電力」）。単位は AE と AE/t。

import type { AssumptionLog } from '../assumptionLog'
import { nbtNumber } from '../nbtValues'
import { cardCount, cellDrain, savedItems } from './ae2Blocks'
import type { AeNode } from './ae2Graph'
import type { Ae2Values } from './ae2Values'
import type { Ae2Version } from './ae2Version'

/** チャンネルが通ったところ1つあたりの消費（AE-PW-CHANNEL） */
const AE_PER_STEP = 1 / 128

/** 振動チャンバーに入るアップグレードカードの数 */
const CHAMBER_UPGRADES = 3

/** 振動チャンバーが1つで作れる最大（AE-PW-CHAMBER・AE-PW-CHAMBER-CARD）。15 は、加速カード1枚につき半分ずつ増える */
function chamberMax(n: AeNode, version: Ae2Version, values: Ae2Values): number {
  const base = values.chamberMax.value
  if (version === '11') return base
  return base * (1 + Math.min(CHAMBER_UPGRADES, cardCount(n.data, 'ae2:speed_card')) / 2)
}

/** 1つのブロックが待っている間に使う電力。中身で変わるものは生データを見る（AE-PW-IDLE）。chunks は、ネットワークのあるチャンクの数（15 だけ。11 は null） */
export function idleDrain(node: AeNode, values: Ae2Values, log: AssumptionLog, chunks: number | null): number {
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
    case 'spatial_anchor':
      // 15 は、ネットワークのあるチャンクを読み込み、数に応じて消費が増える（AE-ANCHOR）
      if (chunks === null) return base
      log.add(`空間アンカーが読み込むチャンクは、設計図の角をチャンクの角に合わせて数えた（${chunks} 個）。置く場所によって変わる`, node.pos)
      return base + (chunks * (chunks + 1)) / 2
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
  /** その1つずつの最大（AE/t） */
  readonly chamberEach: readonly number[]
  /** クリスタル共振発電機が作る量（AE/t）。何台あっても1台分（AE-PW-RESONANCE） */
  readonly resonance: number
  /** 保存されたときにたまっていた量（AE） */
  readonly stored: number
  /** ためられる量（AE）。15 は、節1つごとにためる分も含む */
  readonly storage: number
}

const STORAGE: Readonly<Record<string, number>> = { energy_cell: 200_000, dense_energy_cell: 1_600_000, controller: 8000 }
const INLETS = new Set(['energy_acceptor', 'cable_energy_acceptor', 'controller'])

export function powerSupply(nodes: readonly AeNode[], version: Ae2Version, values: Ae2Values): PowerSupply {
  let inlets = 0
  const chamberEach: number[] = []
  let stored = 0
  let storage = version === '11' ? 0 : nodes.length * values.bufferPerNode.value
  for (const n of nodes) {
    if (INLETS.has(n.id)) inlets++
    if (n.id === 'vibration_chamber' && ((nbtNumber(n.data, 'burnTime') ?? 0) > 0 || savedItems(n.data).length > 0)) chamberEach.push(chamberMax(n, version, values))
    const size = STORAGE[n.id]
    if (size === undefined) continue
    storage += size
    stored += Math.min(size, nbtNumber(n.data, 'internalCurrentPower') ?? 0)
  }
  const resonance = nodes.some((n) => n.id === 'crystal_resonance_generator') ? values.resonanceRate.value : 0
  return { creative: nodes.some((n) => n.id === 'creative_energy_cell'), inlets, chambers: chamberEach.reduce((a, b) => a + b, 0), chamberEach, resonance, stored, storage }
}

/** 電力が来る見込みがあるか。口があれば、外から足りるだけ来るとみなす */
export function hasPower(s: PowerSupply): boolean {
  return s.creative || s.inlets > 0 || generated(s) > 0 || s.stored > 0
}

/** ネットワークの中で作る最大（AE/t） */
export function generated(s: PowerSupply): number {
  return s.chambers + s.resonance
}

/** 使う電力に足りるか。ためた分があるうちは動く */
export function coversDrain(s: PowerSupply, drain: number): boolean {
  return s.creative || s.inlets > 0 || s.stored > 0 || generated(s) >= drain
}

/** 振動チャンバーが働く間隔（tick） */
const CHAMBER_EVERY = { min: 10, max: 40 } as const
/** 動き始めの分を捨ててから、見る長さ（tick） */
const SETTLE = 4000
const WATCH = 2000
/** 電力が戻ってから、装置が動き出すまで（tick） */
const POWER_UP = 30

/**
 * 15 の振動チャンバーだけで、止まらずに動き続けられるか（AE-PW-CHAMBER-BUFFER）。
 * チャンバーは 10〜40 tick ごとにまとめて電力を入れ、ためきれない分を捨てる。ためられる量が少ないと、次に入れるまでに空になる。
 * 1 tick ずつ進めて確かめる。always は止まらない、never は動き出さない
 */
export function chambersKeepUp(s: PowerSupply, drain: number, min: number): 'always' | 'sometimes' | 'never' {
  if (s.chamberEach.length === 0 || drain <= s.resonance) return 'always'
  const makers = s.chamberEach.map((most) => ({ most, low: Math.min(min, most), rate: most, every: 25, last: 0 }))
  let stored = 0
  let hadPower = 0
  let on = 0
  for (let tick = 1; tick <= SETTLE + WATCH; tick++) {
    for (const m of makers) {
      const ticks = tick - m.last
      if (ticks < m.every) continue
      m.last = tick
      const made = ticks * m.rate
      const over = made > s.storage - stored
      stored = Math.min(s.storage, stored + made)
      const step = (ticks * (m.most - m.low)) / 100
      m.rate = Math.min(m.most, Math.max(m.low, m.rate + (over ? -step : step)))
      m.every = Math.min(CHAMBER_EVERY.max, Math.max(CHAMBER_EVERY.min, m.every + (over ? 1 : -2)))
    }
    stored = Math.min(s.storage, stored + s.resonance)
    hadPower = stored >= drain - 0.001 ? hadPower + 1 : 0
    stored = Math.max(0, stored - drain)
    if (tick > SETTLE && hadPower > POWER_UP) on++
  }
  return on === WATCH ? 'always' : on > 0 ? 'sometimes' : 'never'
}

/** ネットワーク1つが使う電力（AE/t） */
export function gridDrain(idle: number, steps: number, values: Ae2Values): number {
  return (idle + steps * AE_PER_STEP) * values.usageMultiplier.value
}
