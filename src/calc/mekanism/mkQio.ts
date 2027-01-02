// QIO（docs/mekanism.md「QIO」。MK-QIO・MK-QIO-DRIVE・MK-QIO-SIGNAL）。同じ周波数のブロックが、物を 1 つの入れ物で分け合う。

import type { Direction } from '../../domain/direction'
import type { RawNbt } from '../../domain/nbt'
import type { Vec3 } from '../../domain/vec3'
import { nbtCompound, nbtNumber, nbtString } from '../nbtValues'
import { allowed, type DeviceContext } from './mkDevices'
import { nbtEntries, readUpgrades } from './mkMachines'
import { readFilters } from './mkSorter'

export const QIO = /^mekanism:qio_(dashboard|drive_array|exporter|importer|redstone_adapter)$/
export type QioKind = 'dashboard' | 'drive_array' | 'exporter' | 'importer' | 'redstone_adapter'

/** 記憶装置に入る数と種類（MK-QIO-DRIVE） */
const DRIVES: Readonly<Record<string, readonly [count: number, types: number]>> = {
  'mekanism:qio_drive_base': [16_000, 128],
  'mekanism:qio_drive_hyper_dense': [128_000, 256],
  'mekanism:qio_drive_time_dilating': [1_048_000, 1024],
  'mekanism:qio_drive_supermassive': [16_000_000_000, 8192],
}

export interface QioPort {
  readonly pos: Vec3
  readonly kind: QioKind
  readonly facing: Direction
  /** 周波数。選んでいなければ null */
  readonly frequency: string | null
  readonly name: string
  readonly on: boolean
  /** 1 回に動かす数と種類の上限 */
  readonly amount: number
  readonly types: number
  /** 使っている決まりの数 */
  readonly filters: number
  /** 決まりがないときに、どの物も動かす */
  readonly rest: boolean
  /** 決まりに合う物か */
  readonly moves: (item: string) => boolean
  /** 信号を出す物と数 */
  readonly signal: { readonly item: string; readonly count: number } | null
}

export interface QioFrequency {
  readonly name: string
  readonly drives: number
  readonly count: number
  readonly types: number
  /** 始めから入っている数と種類 */
  readonly stored: number
  readonly storedTypes: number
}

export interface QioEvaluation {
  readonly ports: readonly QioPort[]
  readonly frequencies: ReadonlyMap<string, QioFrequency>
}

/** 速さの強化 1 個で、1 回に 32 個増える */
const [BASE_AMOUNT, PER_UPGRADE, MAX_UPGRADES] = [64, 32, 8]
/** 決まりの種類の、始めの番号 */
const FIRST_FILTER = 7

/** 同じ周波数か。公開でなければ、持ち主ごとに分かれる */
function frequencyOf(data: RawNbt | null): { readonly key: string; readonly name: string } | null {
  const f = nbtCompound(nbtCompound(data, 'componentFrequency'), 'QIO')
  const name = nbtString(f, 'name')
  if (f === null || name === null) return null
  const owner = f.value.get('owner')
  const open = (nbtNumber(f, 'publicFreq') ?? 0) !== 0
  return { key: open ? `public ${name}` : `${owner?.type === 'intArray' ? owner.value.join() : ''} ${name}`, name }
}

export function evaluateQio(ctx: DeviceContext): QioEvaluation {
  const ports: QioPort[] = []
  const frequencies = new Map<string, QioFrequency>()
  ctx.bp.forEachBlock((pos, { id, properties }) => {
    const kind = QIO.exec(id.toString())?.[1] as QioKind | undefined
    if (!kind) return
    const data = ctx.bp.blockEntityAt(pos)
    const found = frequencyOf(data)
    const { filters, matches } = readFilters(ctx, pos, data, FIRST_FILTER)
    const speed = readUpgrades(data, ['speed']).speed * MAX_UPGRADES
    const rest = (nbtNumber(data, 'auto') ?? (kind === 'importer' ? 1 : 0)) !== 0
    const wanted = nbtString(nbtCompound(data, 'singleItem'), 'id')
    ports.push({
      pos, kind, facing: (properties.facing ?? 'north') as Direction, frequency: found?.key ?? null, name: found?.name ?? '',
      on: allowed(ctx, pos, data), amount: BASE_AMOUNT + PER_UPGRADE * speed, types: Math.round(1 + speed / 2),
      filters: filters.length, rest, moves: (item) => (filters.length > 0 ? filters.some((f) => matches(f, item)) : rest),
      signal: wanted === null ? null : { item: wanted, count: Math.max(1, nbtNumber(data, 'amount') ?? 0) },
    })
    if (!found) return
    const old = frequencies.get(found.key) ?? { name: found.name, drives: 0, count: 0, types: 0, stored: 0, storedTypes: 0 }
    const drives = kind === 'drive_array' ? nbtEntries(data, 'Items').flatMap((e) => {
      const item = nbtCompound(e, 'Item')
      const size = DRIVES[nbtString(item, 'id') ?? '']
      const own = nbtCompound(nbtCompound(item, 'tag'), 'mekData')
      return size ? [{ size, stored: nbtNumber(own, 'qioMetaCount') ?? 0, types: nbtNumber(own, 'qioMetaTypes') ?? 0 }] : []
    }) : []
    frequencies.set(found.key, {
      name: found.name,
      drives: old.drives + drives.length,
      count: drives.reduce((n, d) => n + d.size[0], old.count),
      types: drives.reduce((n, d) => n + d.size[1], old.types),
      stored: drives.reduce((n, d) => n + d.stored, old.stored),
      storedTypes: drives.reduce((n, d) => n + d.types, old.storedTypes),
    })
  })
  return { ports, frequencies }
}
