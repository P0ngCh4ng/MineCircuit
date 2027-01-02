// 物のパイプと、物を入れる先（docs/gregtech.md「物のパイプ」）。

import { oppositeDirection, type Direction } from '../../domain/direction'
import type { Vec3 } from '../../domain/vec3'
import { stackSize, type Stack } from './gtItems'
import { neighbor, posKey, walkNet } from './gtNet'

export interface ItemPipeSpec {
  /** 小さいほど先に届く */
  readonly priority: number
  /** 1 秒に通せる量（64 個が 1） */
  readonly rate: number
}

/** 数えた個数を 0 に戻す間隔（tick） */
const WINDOW = 20

/** 1 秒に通せる個数（GT-ITEM-RATE） */
export const itemLimit = (rate: number): number => Math.trunc(rate * 64 + 0.5)

/** 物のパイプ 1 つ。中に物はたまらない */
export class ItemPipe {
  /** 通った個数の合計 */
  moved = 0
  private count = 0
  private since = -WINDOW
  constructor(
    readonly pos: Vec3,
    readonly spec: ItemPipeSpec,
    readonly sides: ReadonlySet<Direction>,
    /** 入れない面 */
    readonly blocked: ReadonlySet<Direction>,
  ) {}

  enters(face: Direction): boolean {
    return this.sides.has(face) && !this.blocked.has(face)
  }
  /** このパイプから入った個数。前に 0 に戻してから 20 tick たつと、0 に戻る（GT-ITEM-RATE） */
  counted(now: number): number {
    if (now - this.since >= WINDOW) {
      this.count = 0
      this.since = now
    }
    return this.count
  }
  add(amount: number): void {
    this.count += amount
  }
}

/** 物を入れる先 */
export interface ItemStore {
  /** face の面から入れる。入る個数を返す。execute でなければ、調べるだけ */
  take(face: Direction, item: string, amount: number, execute: boolean): number
}

/** 枠のある入れ物。同じ物の枠に足してから、空の枠に入れる */
export class SlotStore implements ItemStore {
  readonly slots: { id: string; count: number; readonly tagged: boolean }[]
  constructor(
    private readonly size: number,
    stacks: readonly Stack[],
    /** 入れない面 */
    private readonly closed: Direction | null = null,
  ) {
    this.slots = stacks.map((s) => ({ id: s.id, count: s.count, tagged: s.tag !== null }))
  }
  take(face: Direction, item: string, amount: number, execute: boolean): number {
    if (face === this.closed) return 0
    const most = stackSize(item)
    let left = amount
    for (const s of this.slots) {
      if (s.id !== item || s.tagged) continue
      const added = Math.max(0, Math.min(left, most - s.count))
      if (execute) s.count += added
      left -= added
    }
    for (let free = this.size - this.slots.length; free > 0 && left > 0; free--) {
      const count = Math.min(left, most)
      if (execute) this.slots.push({ id: item, count, tagged: false })
      left -= count
    }
    return amount - left
  }
  total(item: string): number {
    return this.slots.reduce((n, s) => n + (s.id === item ? s.count : 0), 0)
  }
}

/** いっぱいにならないとみなす入れ物 */
export const ENDLESS: ItemStore = { take: (_face, _item, amount) => amount }

export interface ItemRoute {
  readonly path: readonly ItemPipe[]
  /** 届く先と、その面 */
  readonly to: Vec3
  readonly face: Direction
  readonly priority: number
  /** 通ったパイプのうち、いちばん小さい量 */
  readonly rate: number
}

export class ItemNet {
  private readonly routes = new Map<ItemPipe, readonly ItemRoute[]>()
  constructor(
    readonly pipes: ReadonlyMap<string, ItemPipe>,
    /** 物の口があるブロック */
    readonly stores: ReadonlyMap<string, ItemStore>,
  ) {}

  /** face の面からパイプに入った物が届く先。届く順（GT-ITEM-ROUTE） */
  routesFrom(start: ItemPipe, face: Direction): readonly ItemRoute[] {
    // ゲームは、初めに使った面で調べた道を覚えておき、ほかの面から入った物にも使う
    const known = this.routes.get(start)
    if (known) return known
    const found: ItemRoute[] = []
    walkNet(
      start,
      (pos) => this.pipes.get(posKey(pos)),
      (pipe, side) => pipe.enters(side),
      (path, out) => {
        const last = path.at(-1)!
        const to = neighbor(last.pos, out)
        if ((last === start && out === face) || !this.stores.has(posKey(to))) return
        const priority = path.reduce((n, p) => n + p.spec.priority, 0)
        found.push({ path, to, face: oppositeDirection(out), priority, rate: Math.min(...path.map((p) => p.spec.rate)) })
      },
    )
    found.sort((a, b) => a.priority - b.priority)
    this.routes.set(start, found)
    return found
  }

  /** pos の side の面の隣にある、物を受けるもの */
  next(pos: Vec3, side: Direction): { readonly pipe: ItemPipe } | { readonly store: ItemStore } | null {
    const key = posKey(neighbor(pos, side))
    const pipe = this.pipes.get(key)
    if (pipe) return pipe.sides.has(oppositeDirection(side)) ? { pipe } : null
    const store = this.stores.get(key)
    return store ? { store } : null
  }

  /** pos の side の面から隣へ物を出す。入った個数を返す */
  give(pos: Vec3, side: Direction, item: string, amount: number, now: number): { readonly sent: number; readonly arrived: number } {
    const face = oppositeDirection(side)
    const to = this.next(pos, side)
    if (!to) return { sent: 0, arrived: 0 }
    if ('store' in to) {
      const sent = to.store.take(face, item, amount, true)
      return { sent, arrived: sent }
    }
    if (to.pipe.blocked.has(face)) return { sent: 0, arrived: 0 }
    // ゲームは入る個数を先に調べ、その数を取り出してから入れる。同じ入れ物に 2 か所から届くと、空きを 2 回数えて、余りが消える
    const sent = this.insert(to.pipe, face, item, amount, now, false)
    return { sent, arrived: sent > 0 ? this.insert(to.pipe, face, item, sent, now, true) : 0 }
  }

  private insert(pipe: ItemPipe, face: Direction, item: string, amount: number, now: number, execute: boolean): number {
    let used = pipe.counted(now)
    let left = amount
    for (const r of this.routesFrom(pipe, face)) {
      if (left === 0) break
      const allowed = Math.min(left, itemLimit(r.rate) - used)
      const moved = allowed > 0 ? this.stores.get(posKey(r.to))!.take(r.face, item, allowed, execute) : 0
      left -= moved
      used += moved
      if (!execute) continue
      pipe.add(moved)
      for (const p of r.path) p.moved += moved
    }
    return amount - left
  }
}
