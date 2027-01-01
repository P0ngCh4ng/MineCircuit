// 物の入れ物を足す Mod（Reinforced Chests・Packages・Project Table・Lootr・CC: Restitched）の枠と中身（docs/containers.md。#456・#470）。
// 設計図の生データと設定ファイルから読む。物の出し入れの決まりもここで答える。

import type { BlockState } from '../../domain/blockState'
import type { Blueprint } from '../../domain/blueprint'
import { DIRECTIONS, directionVector, type Direction } from '../../domain/direction'
import type { NbtCompound, RawNbt } from '../../domain/nbt'
import { addVec3, type Vec3 } from '../../domain/vec3'
import type { CalcModpack } from '../calcPlugin'
import { nbtCompound, nbtNumber, nbtString } from '../nbtValues'

export const TABLE_CONFIG_PATH = 'config/projecttable-common.toml'

/** 強化チェストの枠の数（CT-CHEST-SLOTS） */
const CHEST_SLOTS: Readonly<Record<string, number>> = {
  'reinfchest:copper_chest': 45,
  'reinfchest:iron_chest': 54,
  'reinfchest:gold_chest': 81,
  'reinfchest:diamond_chest': 108,
  'reinfchest:netherite_chest': 108,
}
export const PACKAGE = 'packages:package'
export const PACKAGE_MAKER = 'packages:package_maker'
export const PROJECT_TABLE = 'projecttable:projecttable'
/** パッケージの枠の数と、1 枠に入る数（CT-PACKAGE-SLOTS） */
export const PACKAGE_SLOTS = 8
const STACK = 64
/** 作業台の枠の数（CT-TABLE-SLOTS） */
const GRID = 9

/** Lootr の入れ物（CT-LOOTR） */
const LOOTR_SIZE = 27
const LOOTR = new Set(['lootr_chest', 'lootr_trapped_chest', 'lootr_barrel', 'lootr_shulker', 'lootr_inventory'].map((n) => `lootr:${n}`))
/** 入れた物を生データに書かない入れ物。読み直すと中身が消える（CT-LOOTR-FORGET） */
export const forgetsItems = (id: string): boolean => id === 'lootr:lootr_barrel' || id === 'lootr:lootr_shulker'
export const isLootr = (id: string): boolean => LOOTR.has(id)
/** CC: Restitched のプリンター・タートル・ディスクドライブの枠の数（CT-CC-PRINTER・CT-CC-TURTLE・CT-CC-DRIVE） */
export const PRINTER = 'computercraft:printer'
export const DISK_DRIVE = 'computercraft:disk_drive'
const COMPUTER_SLOTS: Readonly<Record<string, number>> = { [PRINTER]: 13, [DISK_DRIVE]: 1, 'computercraft:turtle_normal': 16, 'computercraft:turtle_advanced': 16 }

export const isReinforcedChest = (id: string): boolean => Object.hasOwn(CHEST_SLOTS, id)

/** 作業机の設定（CT-TABLE-CONFIG） */
export interface TableConfig {
  readonly rows: number
  readonly open: boolean
  readonly intoGrid: boolean
  readonly fromPack: boolean
}

export async function loadTableConfig(pack: CalcModpack | null): Promise<TableConfig> {
  const text = (await pack?.config(TABLE_CONFIG_PATH)) ?? null
  const value = (key: string): string | undefined => new RegExp(`^\\s*${key}\\s*=\\s*(\\S+)`, 'm').exec(text ?? '')?.[1]
  const rows = Number(value('extraStorageRows') ?? 2)
  // 範囲の外の値は、ゲームが初期値に直す
  return { rows: Number.isInteger(rows) && rows >= 0 && rows <= 5 ? rows : 2, open: value('storageInteractions') !== 'false', intoGrid: value('insertIntoGrid') === 'true', fromPack: text !== null }
}

export interface StoredItem {
  readonly slot: number
  readonly id: string
  /** 名前や中身などのデータが付いた物か */
  readonly tagged: boolean
  readonly count: number
}

/** 入れ物 1 つ */
export interface Container {
  readonly pos: Vec3
  readonly id: string
  readonly size: number
  readonly items: readonly StoredItem[]
  /** 1 つの入れ物になる、大きいチェストのもう片方（CT-CHEST-DOUBLE） */
  readonly partner: Vec3 | null
}

/** パッケージの中身（CT-PACKAGE-ONE・CT-PACKAGE-STICKY） */
export interface PackageContents {
  readonly item: { readonly id: string; readonly tagged: boolean } | null
  /** 保存した数。入る数より多いことがある */
  readonly saved: number
  readonly capacity: number
  /** 粘着するブロックの隣で、空になっても覚えている物 */
  readonly sticky: { readonly id: string; readonly tagged: boolean } | null
}

function readStack(data: NbtCompound | null): { id: string; tagged: boolean } | null {
  const id = nbtString(data, 'id')
  return id === null || id === 'minecraft:air' ? null : { id, tagged: nbtCompound(data, 'tag') !== null }
}

/** 粘着するブロック（CT-PACKAGE-STICKY）。Mod のタグ packages:sticky の中身 */
const STICKY = new Set(['minecraft:slime_block', 'minecraft:honey_block'])

export function readPackage(bp: Blueprint, pos: Vec3): PackageContents {
  const data = bp.blockEntityAt(pos)
  const contents = nbtCompound(data, 'PackageContents')
  const stack = nbtCompound(contents, 'stack')
  const saved = nbtNumber(contents, 'realCount') ?? 0
  const item = saved > 0 ? readStack(stack) : null
  // 物の入ったパッケージは、1 枠に 1 個だけ（CT-PACKAGE-NEST）
  const inner = nbtCompound(nbtCompound(nbtCompound(stack, 'tag'), 'BlockEntityTag'), 'PackageContents')
  const nested = item?.id === PACKAGE && (nbtNumber(inner, 'realCount') ?? 0) > 0
  return { item, saved: item ? saved : 0, capacity: PACKAGE_SLOTS * (nested ? 1 : STACK), sticky: DIRECTIONS.some((d) => STICKY.has(bp.get(addVec3(pos, directionVector(d)))?.id.toString() ?? '')) ? (item ?? readStack(nbtCompound(data, 'StickyStack'))) : null }
}

function readItems(data: RawNbt | null, size: number): StoredItem[] {
  const list = data?.value.get('Items')
  if (list?.type !== 'list') return []
  return list.value.flatMap((tag) => {
    const stack = tag.type === 'compound' ? tag : null
    const item = readStack(stack)
    const slot = nbtNumber(stack, 'Slot')
    const count = nbtNumber(stack, 'Count')
    return item && slot !== null && count !== null && slot >= 0 && slot < size && count > 0 ? [{ slot, ...item, count }] : []
  })
}

/** ディスクドライブは、Items ではなく Item に 1 枠分を持つ（CT-CC-DRIVE） */
function readDisk(data: RawNbt | null): StoredItem[] {
  const stack = nbtCompound(data, 'Item')
  const item = readStack(stack)
  return item ? [{ slot: 0, ...item, count: nbtNumber(stack, 'Count') ?? 0 }] : []
}

/** パッケージ製造台の生データ。古い形では、できた物の枠の番号が 3（CT-MAKER-SLOTS） */
function readMaker(data: RawNbt | null): StoredItem[] {
  const items = readItems(data, 5)
  return (nbtNumber(data, 'packages$dataVersion') ?? 0) === 0 ? items.flatMap((i) => (i.slot === 4 ? [] : [i.slot === 3 ? { ...i, slot: 4 } : i])) : items
}

/** 向き → 左の半分から見たもう片方の向きと、右の半分から見たもう片方の向き */
const HALF_SIDE: Readonly<Record<string, readonly [Direction, Direction]>> = { north: ['east', 'west'], east: ['south', 'north'], south: ['west', 'east'], west: ['north', 'south'] }

/** 大きいチェストのもう片方（CT-CHEST-DOUBLE）。Minecraft のチェストと同じつながり方 */
function chestPartner(bp: Blueprint, pos: Vec3, state: BlockState): Vec3 | null {
  const { type, facing } = state.properties
  if (facing === undefined || (type !== 'left' && type !== 'right')) return null
  const side = HALF_SIDE[facing]?.[type === 'left' ? 0 : 1]
  if (!side) return null
  const other = addVec3(pos, directionVector(side))
  const s = bp.get(other)
  return s?.id.toString() === state.id.toString() && s.properties.facing === facing && s.properties.type === (type === 'left' ? 'right' : 'left') ? other : null
}

/** 設計図の入れ物。重なる位置は、先のリージョンだけを使う */
export function findContainers(bp: Blueprint, table: TableConfig): Container[] {
  const found: Container[] = []
  for (const region of bp.regions) {
    region.forEachBlock((x, y, z, state, data) => {
      const id = state.id.toString()
      const size = CHEST_SLOTS[id] ?? (isLootr(id) ? LOOTR_SIZE : undefined) ?? COMPUTER_SLOTS[id] ?? { [PACKAGE]: PACKAGE_SLOTS, [PACKAGE_MAKER]: 5, [PROJECT_TABLE]: GRID * (1 + table.rows) }[id]
      if (size === undefined) return
      const pos = addVec3([x, y, z], region.offset)
      if (bp.locate(pos)?.region !== region) return
      const items = id === PACKAGE ? [] : id === PACKAGE_MAKER ? readMaker(data) : id === DISK_DRIVE ? readDisk(data) : readItems(data, size)
      found.push({ pos, id, size, items, partner: isReinforcedChest(id) ? chestPartner(bp, pos, state) : null })
    })
  }
  return found
}

/** パッケージにデータのない item を入れたとき（CT-PACKAGE-ONE・CT-PACKAGE-STICKY） */
export function packageRoute(pos: Vec3, contents: PackageContents, item: string): { outlets: readonly Vec3[]; refused?: string; notes: readonly string[] } {
  const wants = contents.item ?? contents.sticky
  if (wants && (wants.id !== item || wants.tagged)) return { outlets: [], refused: `パッケージには ${wants.id}${wants.tagged ? '（データ付き）' : ''} だけが入るので、${item} を受け取らない`, notes: [] }
  return { outlets: [pos], notes: wants ? [] : ['空のパッケージには、最初に入った物と同じ物だけが入る。どれが最初かは計算しないので、届く物は全部入るとみなした'] }
}
