// 仕分け機（docs/mekanism.md「物の輸送管」。MK-SORTER）。後ろの入れ物から、決めた物を前へ送る。

import type { Direction } from '../../domain/direction'
import type { RawNbt } from '../../domain/nbt'
import type { Vec3 } from '../../domain/vec3'
import { nbtNumber, nbtString } from '../nbtValues'
import { allowed, type DeviceContext } from './mkDevices'
import { nbtEntries } from './mkMachines'
import { PLAIN_COLOR } from './mkStores'

/** 1 つの物の送り方 */
export interface Route {
  readonly color: number
  /** 1 回に送る数の上限 */
  readonly amount: number
  /** この数がそろうまで送らない */
  readonly least: number
}

export interface Sorter {
  readonly pos: Vec3
  /** 送る先の向き */
  readonly facing: Direction
  readonly on: boolean
  /** 使っている仕分けの決まりの数 */
  readonly filters: number
  /** 決まりに合わない物も送る */
  readonly rest: boolean
  /** 行き先へ順番に送る */
  readonly turns: boolean
  /** 物の送り方。前のもので送れなければ、次を試す */
  readonly routes: (item: string) => readonly Route[]
}

/** 生データの、仕分けの決まりの種類の番号。物の ID・Mod の ID・タグの順に並ぶ。その始めの番号 */
const FIRST_FILTER = 3
const STACK = 64

/** `*` は何文字でも、`?` は 1 文字、`#` は数字 1 文字に合う。`*` の間の文字は、一番左で合った所を使う */
export function matchesWild(pattern: string, text: string): boolean {
  const [want, have] = [pattern.toLowerCase(), text.toLowerCase()]
  const fits = (piece: string, at: number): boolean => at + piece.length <= have.length && [...piece].every((c, i) => c === '?' || (c === '#' ? /\d/.test(have[at + i]!) : c === have[at + i]))
  let at = 0
  for (const [i, piece] of want.split('*').entries()) {
    while (i > 0 && at < have.length && !fits(piece, at)) at++
    if (!fits(piece, at)) return false
    at += piece.length
  }
  return at === have.length || want.endsWith('*')
}

const on = (tag: RawNbt | null, name: string): boolean => (nbtNumber(tag, name) ?? 0) !== 0

/** 使っている決まりと、物がその決まりに合うか。first は、種類の始めの番号 */
export function readFilters(ctx: DeviceContext, pos: Vec3, data: RawNbt | null, first: number): { readonly filters: readonly RawNbt[]; readonly matches: (f: RawNbt, item: string) => boolean } {
  const matches = (f: RawNbt, item: string): boolean => {
    const kind = (nbtNumber(f, 'type') ?? -1) - first
    if (kind === 0) {
      if (f.value.has('tag') && !on(f, 'fuzzyMode')) ctx.log.add('データの付いた物の決まりは、ID だけで比べた', pos)
      return nbtString(f, 'id') === item
    }
    if (kind === 1) return matchesWild(nbtString(f, 'modID') ?? '', item.split(':')[0]!)
    if (kind !== 2) return false
    if (!ctx.book) ctx.log.add('Modpack のタグがないので、タグの決まりには、どの物も合わないとみなした', pos)
    return Object.entries(ctx.book?.itemTags ?? {}).some(([tag, items]) => items.includes(item) && matchesWild(nbtString(f, 'tagName') ?? '', tag))
  }
  return { filters: nbtEntries(data, 'filters').filter((f) => (nbtNumber(f, 'enabled') ?? 1) !== 0), matches }
}

export function readSorter(ctx: DeviceContext, pos: Vec3, facing: Direction): Sorter {
  const data = ctx.bp.blockEntityAt(pos)
  const single = on(data, 'singleItem')
  const { filters, matches } = readFilters(ctx, pos, data, FIRST_FILTER)
  const rest = on(data, 'eject')
  return {
    pos,
    facing,
    on: allowed(ctx, pos, data),
    filters: filters.length,
    rest,
    turns: on(data, 'roundRobin'),
    routes: (item) => {
      const own = filters.filter((f) => matches(f, item))
      const sized = (f: RawNbt): boolean => on(f, 'sizeMode') && !single
      const list = own.map((f): Route => ({ color: nbtNumber(f, 'color') ?? PLAIN_COLOR, amount: single ? 1 : sized(f) ? (nbtNumber(f, 'max') ?? 0) : STACK, least: sized(f) ? Math.max(1, nbtNumber(f, 'min') ?? 0) : 1 }))
      if (rest && own.every((f) => on(f, 'allowDefault'))) list.push({ color: nbtNumber(data, 'color') ?? PLAIN_COLOR, amount: single ? 1 : STACK, least: 1 })
      return list.filter((r) => r.amount > 0)
    },
  }
}
