// 機械のできた物の枠とタンクと、自動で出す動き（docs/gregtech.md「自動の搬出」。GT-AUTO-OUTPUT）。

import type { Direction } from '../../domain/direction'
import type { Vec3 } from '../../domain/vec3'
import type { TieredFluid, TieredOutput } from '../../io/modpack/recipes'
import { stackSize } from './gtItems'
import type { GtWorld } from './gtSim'

/** 出す間隔（tick） */
const PERIOD = 5

interface Held {
  id: string
  count: number
}

export interface Room {
  /** できた物の枠の数と、液体のタンクの数 */
  readonly slots: number
  readonly tanks: number
  /** タンク 1 つの大きさ（mB） */
  readonly size: number
}

export class Outbox {
  /** 出した個数と量の合計 */
  itemsOut = 0
  fluidsOut = 0
  /** 同じ入れ物に 2 か所から入れようとして、消えた個数 */
  lost = 0
  /** 出し始めるまでの tick。ゲームでは、読み込みのあとに遅れることがある */
  wait = 0
  constructor(
    private readonly pos: Vec3,
    /** 自動で出す面。出さなければ null */
    readonly itemSide: Direction | null,
    readonly fluidSide: Direction | null,
    private readonly outputs: readonly TieredOutput[],
    private readonly fluids: readonly TieredFluid[],
    /** null なら、いっぱいにならないとみなす。確率でできる物は、平均の数を入れる */
    private readonly room: Room | null,
    /** できた物の枠。空の枠は null */
    readonly items: (Held | null)[],
    readonly tanks: Held[],
    /** 数える tick の始まり */
    public clock: number,
  ) {}

  /** できる物が全部入るか */
  fits(): boolean {
    if (!this.room) return true
    return this.store(this.items.map((s) => s && { ...s }), this.tanks.map((t) => ({ ...t })), this.room)
  }

  /** できた物を入れる */
  put(): void {
    if (this.room) this.store(this.items, this.tanks, this.room)
    else {
      const add = (list: (Held | null)[], id: string, count: number): void => {
        const same = list.find((s) => s?.id === id)
        if (same) same.count += count
        else list.push({ id, count })
      }
      for (const o of this.outputs) add(this.items, o.item, o.count * (o.chance ?? 1))
      for (const f of this.fluids) if (f.fluids[0]) add(this.tanks, f.fluids[0], f.amount)
    }
  }

  private store(items: (Held | null)[], tanks: Held[], room: Room): boolean {
    for (const o of this.outputs) {
      const most = stackSize(o.item)
      let left = o.count
      for (let i = 0; i < room.slots && left > 0; i++) {
        const s = items[i] ?? { id: o.item, count: 0 }
        if (s.id !== o.item) continue
        const added = Math.min(left, most - s.count)
        items[i] = { id: s.id, count: s.count + added }
        left -= added
      }
      if (left > 0) return false
    }
    for (const f of this.fluids) {
      const id = f.fluids[0]
      if (id === undefined) continue
      const same = tanks.find((t) => t.id === id && t.count > 0) ?? tanks.find((t) => t.count === 0)
      if (same ? same.count + f.amount > room.size : tanks.length >= room.tanks) return false
      if (same) {
        same.id = id
        same.count += f.amount
      } else tanks.push({ id, count: f.amount })
    }
    return true
  }

  /** 1 tick 進める。何か出したら true */
  tick(world: GtWorld): boolean {
    const due = ++this.clock % PERIOD === 0 && this.wait === 0
    this.wait = Math.max(0, this.wait - 1)
    if (!due) return false
    const before = this.itemsOut + this.fluidsOut
    if (this.fluidSide) {
      for (const t of this.tanks) {
        const moved = world.pour(this.pos, this.fluidSide, t.id, t.count, true)
        t.count -= moved
        this.fluidsOut += moved
      }
    }
    if (this.itemSide) {
      this.items.forEach((s, i) => {
        const whole = Math.floor(s?.count ?? 0)
        if (!s || whole === 0) return
        const { sent, arrived } = world.give(this.pos, this.itemSide!, s.id, whole)
        s.count -= sent
        this.itemsOut += sent
        this.lost += sent - arrived
        if (s.count === 0) this.items[i] = null
      })
    }
    return this.itemsOut + this.fluidsOut > before
  }

  reset(): void {
    this.itemsOut = this.fluidsOut = this.lost = 0
  }
}
