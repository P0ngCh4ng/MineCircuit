// Trash Cans のごみ箱（docs/containers.md「Trash Cans」。#470）。入った物・液体・電気を消す。中身は持たない。

import type { NbtCompound } from '../../domain/nbt'
import { nbtCompound, nbtNumber, nbtString } from '../nbtValues'

interface TrashKind {
  readonly items: boolean
  readonly fluids: boolean
  readonly energy: boolean
}

/** ごみ箱の種類と、受け取るもの（CT-TRASH） */
const KINDS: Readonly<Record<string, TrashKind>> = {
  'trashcans:item_trash_can': { items: true, fluids: false, energy: false },
  'trashcans:liquid_trash_can': { items: false, fluids: true, energy: false },
  'trashcans:energy_trash_can': { items: false, fluids: false, energy: true },
  'trashcans:ultimate_trash_can': { items: true, fluids: true, energy: true },
}
const FILTERS = 9
/** 電気の上限を使うときの初期値（CT-TRASH-LIMIT） */
const DEFAULT_LIMIT = 10_000

/** 絞り込み（CT-TRASH-FILTER）。only が true なら一覧のものだけを、false なら一覧のもの以外を受け取る */
export interface TrashFilter {
  readonly only: boolean
  /** 画面に出す名前。名前などのデータが付いた物は、データも同じ物にだけ当たる */
  readonly names: readonly string[]
  /** データの付いていない物・液体の ID。入れた物は、これとだけ比べる */
  readonly ids: readonly string[]
}
export interface TrashCan {
  /** null は、その種類のものを受け取らないごみ箱 */
  readonly items: TrashFilter | null
  readonly fluids: TrashFilter | null
  /** 1 回に受け取る電気の上限。Infinity は上限なし、null は電気を受け取らない */
  readonly energy: number | null
}

export const trashKind = (id: string): TrashKind | null => (Object.hasOwn(KINDS, id) ? KINDS[id]! : null)

function readFilter(data: NbtCompound | null, name: 'item' | 'liquid'): TrashFilter {
  const entries = Array.from({ length: FILTERS }, (_, i) => {
    const entry = nbtCompound(data, `${name}Filter${i}`)
    const filter = name === 'item' ? entry : nbtCompound(entry, 'filter')
    return { id: nbtString(filter, name === 'item' ? 'id' : 'fluid'), tagged: nbtCompound(filter, 'tag') !== null }
  }).filter((e): e is { id: string; tagged: boolean } => e.id !== null && e.id !== 'minecraft:air' && e.id !== 'minecraft:empty')
  return { only: nbtNumber(data, `${name}FilterWhitelist`) === 1, names: [...new Set(entries.map((e) => `${e.id}${e.tagged ? '（データ付き）' : ''}`))], ids: entries.filter((e) => !e.tagged).map((e) => e.id) }
}

export function readTrashCan(id: string, be: NbtCompound | null): TrashCan | null {
  const kind = trashKind(id)
  if (!kind) return null
  const data = nbtCompound(be, 'data')
  return {
    items: kind.items ? readFilter(data, 'item') : null,
    fluids: kind.fluids ? readFilter(data, 'liquid') : null,
    energy: !kind.energy ? null : nbtNumber(data, 'useEnergyLimit') === 1 ? (nbtNumber(data, 'energyLimit') ?? DEFAULT_LIMIT) : Infinity,
  }
}

export const trashAccepts = (filter: TrashFilter, id: string): boolean => filter.ids.includes(id) === filter.only
