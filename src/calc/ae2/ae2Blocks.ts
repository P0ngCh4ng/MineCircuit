// AE2 のブロックと部品の表（docs/ae2.md「ブロックと部品」）。
// ネットワークにつながるものだけを載せる。載っていない ae2 のブロックは、ネットワークに関わらない。

import type { BlockState } from '../../domain/blockState'
import { DIRECTIONS, isDirection, oppositeDirection, type Direction } from '../../domain/direction'
import type { NbtCompound, RawNbt } from '../../domain/nbt'
import { nbtBoolean, nbtCompound, nbtNumber, nbtString } from '../nbtValues'
import type { Ae2Version } from './ae2Version'

export const AE2_NAMESPACE = 'ae2'
export const CABLE_BUS = 'cable_bus'

/** 組み立てて使うブロックの種類 */
export type ShapeKind = 'cpu' | 'pylon' | 'quantum'

/** 節が通せるチャンネルの数の種類 */
export type Carry = 'normal' | 'dense'

/** 装置1つ分の決まり */
export interface DeviceDef {
  /** チャンネルを1つ使う */
  readonly needsChannel: boolean
  readonly carry: Carry
  /** 待機の消費（AE/t）。中身で変わるものは、中身がないときの値 */
  readonly idle: number
  readonly shape?: ShapeKind
}

function device(needsChannel: boolean, idle: number, more: Partial<DeviceDef> = {}): DeviceDef {
  return { needsChannel, carry: 'normal', idle, ...more }
}

const CPU_BLOCK = device(true, 1, { shape: 'cpu' })
const QUANTUM_BLOCK = device(false, 22, { shape: 'quantum', carry: 'dense' })

/** ブロック（ae2: を除いた ID） */
export const BLOCK_DEVICES: Readonly<Record<string, DeviceDef>> = {
  controller: device(false, 3),
  drive: device(true, 2),
  chest: device(true, 1),
  io_port: device(true, 1),
  security_station: device(true, 2),
  wireless_access_point: device(true, 8),
  spatial_io_port: device(true, 1),
  spatial_anchor: device(true, 80),
  spatial_pylon: device(true, 0.5, { shape: 'pylon' }),
  crafting_unit: CPU_BLOCK,
  crafting_accelerator: CPU_BLOCK,
  crafting_monitor: CPU_BLOCK,
  '1k_crafting_storage': CPU_BLOCK,
  '4k_crafting_storage': CPU_BLOCK,
  '16k_crafting_storage': CPU_BLOCK,
  '64k_crafting_storage': CPU_BLOCK,
  '256k_crafting_storage': CPU_BLOCK,
  interface: device(true, 1),
  pattern_provider: device(true, 1),
  energy_acceptor: device(false, 0),
  energy_cell: device(false, 0),
  dense_energy_cell: device(false, 0),
  creative_energy_cell: device(false, 0),
  vibration_chamber: device(false, 0),
  charger: device(false, 0),
  inscriber: device(false, 0),
  molecular_assembler: device(false, 0),
  quartz_growth_accelerator: device(false, 8),
  growth_accelerator: device(false, 8),
  crystal_resonance_generator: device(false, 0),
  quantum_ring: QUANTUM_BLOCK,
  quantum_link: QUANTUM_BLOCK,
}

/** ケーブルに付ける部品（ae2: を除いた ID）。節を持たない cable_anchor は載せない */
export const PART_DEVICES: Readonly<Record<string, DeviceDef>> = {
  ...Object.fromEntries(
    ['storage_bus', 'import_bus', 'export_bus', 'annihilation_plane', 'identity_annihilation_plane', 'formation_plane', 'cable_interface', 'cable_pattern_provider'].map((id) => [id, device(true, 1)]),
  ),
  ...Object.fromEntries(
    ['terminal', 'crafting_terminal', 'pattern_encoding_terminal', 'pattern_access_terminal', 'conversion_monitor'].map((id) => [id, device(true, 0.5)]),
  ),
  ...Object.fromEntries(['item_p2p_tunnel', 'fluid_p2p_tunnel', 'fe_p2p_tunnel'].map((id) => [id, device(true, 2)])),
  ...Object.fromEntries(['redstone_p2p_tunnel', 'light_p2p_tunnel'].map((id) => [id, device(true, 0.5)])),
  me_p2p_tunnel: device(true, 2),
  level_emitter: device(false, 1),
  energy_level_emitter: device(false, 1),
  storage_monitor: device(false, 1 / 16),
  monitor: device(false, 1 / 16),
  semi_dark_monitor: device(false, 1 / 16),
  dark_monitor: device(false, 1 / 16),
  cable_energy_acceptor: device(false, 0),
  toggle_bus: device(false, 0),
  inverted_toggle_bus: device(false, 0),
  quartz_fiber: device(false, 0),
}

/** 片方の版にしかないブロックと部品（AE-VERSION） */
export const ONLY_IN: Readonly<Record<string, Ae2Version>> = {
  security_station: '11',
  quartz_growth_accelerator: '11',
  identity_annihilation_plane: '11',
  growth_accelerator: '15',
  crystal_resonance_generator: '15',
}

const CABLE_ID = /^ae2:(\w+?)_(glass|covered|smart|covered_dense|smart_dense)_cable$/

/** ケーブルの色と太さ。色 null は fluix（どの色ともつながる）。ケーブルの ID でなければ null */
export function parseCable(id: string): { color: string | null; carry: 'normal' | 'dense' } | null {
  const m = CABLE_ID.exec(id)
  if (!m) return null
  return { color: m[1] === 'fluix' ? null : m[1]!, carry: m[2]!.endsWith('_dense') ? 'dense' : 'normal' }
}

/** cable_bus の生データの、中心のケーブルか、その面に付いた部品 */
export function busPart(data: RawNbt | null, place: Direction | 'cable'): { id: string; data: NbtCompound } | null {
  const part = nbtCompound(data, place)
  const id = nbtString(part, 'id')
  return part && id !== null ? { id, data: part } : null
}

/** 生データに保存された向き（`NORTH` など）。なければ fallback */
export function savedDirection(data: RawNbt | null, key: 'forward' | 'up', fallback: Direction): Direction {
  const name = nbtString(data, key)?.toLowerCase()
  return name !== undefined && isDirection(name) ? name : fallback
}

const except = (d: Direction): Direction[] => DIRECTIONS.filter((x) => x !== d)

/** 節をつなげられる面（AE-NET-FACES）。形が要るブロック（shape）は、形ができているかで変わるので呼び出し側が決める */
export function openFaces(state: BlockState, data: RawNbt | null, version: Ae2Version): readonly Direction[] {
  return version === '11' ? facesByData(state, data) : facesByState(state)
}

/** 15 は、向きをブロック状態で持つ */
function facesByState(state: BlockState): readonly Direction[] {
  const { facing = '', push_direction: push = 'all' } = state.properties
  const front = isDirection(facing) ? facing : 'north'
  switch (state.id.path) {
    case 'charger':
    case 'inscriber':
    case 'drive':
      return except(front)
    case 'pattern_provider':
      return isDirection(push) ? except(push) : DIRECTIONS
    case 'wireless_access_point':
    case 'crystal_resonance_generator':
      return [oppositeDirection(front)]
    case 'growth_accelerator':
      return [front, oppositeDirection(front)]
    default:
      return DIRECTIONS
  }
}

/** 11 は、向きを生データで持つ */
function facesByData(state: BlockState, data: RawNbt | null): readonly Direction[] {
  const forward = savedDirection(data, 'forward', 'north')
  switch (state.id.path) {
    case 'charger':
    case 'inscriber':
      return except(forward)
    case 'pattern_provider':
      // 向きを決めたかは、ブロック状態でなく生データで決まる。生データがなければ、置いたばかりの全方向
      return !data || nbtBoolean(data, 'omniDirectional') ? DIRECTIONS : except(forward)
    case 'wireless_access_point':
      return [oppositeDirection(forward)]
    case 'quartz_growth_accelerator': {
      const up = savedDirection(data, 'up', 'up')
      return [up, oppositeDirection(up)]
    }
    default:
      return DIRECTIONS
  }
}

/** 物1つ分の生データ */
export interface SavedItem {
  readonly slot: string
  readonly id: string
  readonly count: number
  readonly tag: NbtCompound | null
}

/** ブロックの中の物（`inv` の `item0`、`item1` …） */
export function savedItems(data: RawNbt | null): SavedItem[] {
  const inv = nbtCompound(data, 'inv')
  if (!inv) return []
  return [...inv.value].flatMap(([name, slot]) => {
    if (slot.type !== 'compound') return []
    const id = nbtString(slot, 'id')
    return id === null ? [] : [{ slot: name, id, count: nbtNumber(slot, 'Count') ?? 1, tag: nbtCompound(slot, 'tag') }]
  })
}

/** 入れたアップグレードカードの枚数（`upgrades`。枠の番号つきの一覧） */
export function cardCount(data: RawNbt | null, id: string): number {
  const cards = data?.value.get('upgrades')
  return cards?.type === 'list' ? cards.value.filter((c) => c.type === 'compound' && nbtString(c, 'id') === id).length : 0
}

const CELL_SIZES: Readonly<Record<string, number>> = { '1k': 0.5, '4k': 1, '16k': 1.5, '64k': 2, '256k': 2.5 }

/** ストレージセルの待機の消費（AE-PW-CELL）。セルと分からないものは null */
export function cellDrain(id: string): number | null {
  const basic = /^ae2:(?:item|fluid)_storage_cell_(\d+k)$/.exec(id)
  if (basic) return CELL_SIZES[basic[1]!] ?? null
  if (/^ae2:portable_(?:item|fluid)_cell_\d+k$/.test(id)) return 0.5
  if (id === 'ae2:color_applicator' || id === 'ae2:matter_cannon') return 0.5
  if (id === 'ae2:creative_item_cell' || id === 'ae2:creative_fluid_cell') return 0
  return null
}
