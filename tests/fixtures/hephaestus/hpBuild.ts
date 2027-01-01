// Hephaestus の設計図をコードで組むヘルパー。生データの形は docs/hephaestus.md「生データ」。
import { nbt, type NbtTag } from '../../../src/domain/nbt'
import { directionVector, oppositeDirection, type Direction } from '../../../src/domain/direction'
import { addVec3, type Vec3 } from '../../../src/domain/vec3'
import type { FurnaceKind } from '../../../src/calc/hephaestus/hpShapes'
import { blueprintFixture, type BlueprintFixture } from '../blueprintFixture'

export type FluidAmount = readonly [id: string, amount: number]
export interface SlotItem {
  readonly id: string
  readonly time?: number
  readonly required: number
  readonly temp: number
  readonly tag?: NbtTag
}
type Data = Readonly<Record<string, NbtTag>>

const variant = ([id, amount]: FluidAmount): Data => ({ Variant: nbt.compound({ fluid: nbt.string(id) }), Amount: nbt.long(BigInt(amount)) })

/** タンク 1 つの中身（燃料タンク・溶解機・合金機） */
export const tankOf = (fluid: FluidAmount | null, capacity: number): Data => ({
  tank: nbt.compound({ ...(fluid ? variant(fluid) : { Variant: nbt.compound({ fluid: nbt.string('minecraft:empty') }), Amount: nbt.long(0n) }), Capacity: nbt.long(BigInt(capacity)) }),
})
/** 溶鉱炉と鋳造炉の液体 */
export const fluidsOf = (fluids: readonly FluidAmount[], capacity: number): Data => ({
  tank: nbt.compound({ fluids: nbt.list('compound', fluids.map((f) => nbt.compound(variant(f)))), capacity: nbt.long(BigInt(capacity)) }),
})
/** 溶かす枠。番号は並びの順 */
export const slotsOf = (items: readonly SlotItem[], size: number): Data => ({
  inventory: nbt.compound({
    size: nbt.byte(size),
    items: nbt.list('compound', items.map((s, i) => nbt.compound({ slot: nbt.byte(i), id: nbt.string(s.id), Count: nbt.byte(1), time: nbt.int(s.time ?? 0), required: nbt.int(s.required), temp: nbt.int(s.temp), ...(s.tag ? { tag: s.tag } : {}) }))),
  }),
})
/** 鋳造台・鉢の物 */
export const castItems = (items: Readonly<Record<number, string>>): Data => ({
  Items: nbt.list('compound', Object.entries(items).map(([slot, id]) => nbt.compound({ Slot: nbt.byte(Number(slot)), id: nbt.string(id), Count: nbt.byte(1) }))),
})

export interface FurnaceOptions {
  /** 内側の幅・高さ・奥行き */
  readonly inner?: Vec3
  readonly facing?: Direction
  /** 制御器の高さ（床のすぐ上が 0）と、壁の中の横の位置 */
  readonly at?: readonly [up: number, side: number]
  /** 置き替えるブロック。キーは、形の角（床の一番小さい角）からの位置。null なら空ける */
  readonly swap?: Readonly<Record<string, readonly [string, Data?] | null>>
  readonly data?: Data
}

export const FUEL_TANK = 324_000

export class HpBuild {
  readonly fx: BlueprintFixture = blueprintFixture()

  block(pos: Vec3, name: string, props: Record<string, string> = {}, data?: Data): this {
    const id = `tconstruct:${name}`
    this.fx.place(pos, id, props, data && nbt.compound({ id: nbt.string(id), ...data }))
    return this
  }

  tank(pos: Vec3, fluid: FluidAmount | null, name = 'seared_fuel_tank'): this {
    return this.block(pos, name, { light: '0' }, tankOf(fluid, FUEL_TANK))
  }

  /**
   * 溶鉱炉か鋳造炉。corner は、床の一番小さい角。どちらの炉も、角の柱と床の縁まで全部積む。
   * 制御器の位置を返す
   */
  furnace(corner: Vec3, kind: FurnaceKind, o: FurnaceOptions = {}): Vec3 {
    const [dx, dy, dz] = o.inner ?? [1, 1, 1]
    const facing = o.facing ?? 'north'
    const [up, side] = o.at ?? [0, 0]
    const stone = kind === 'smeltery' ? 'seared' : 'scorched'
    const out = directionVector(facing)
    const local: Vec3 = [out[0] === 0 ? 1 + side : out[0] < 0 ? 0 : dx + 1, 1 + up, out[2] === 0 ? 1 + side : out[2] < 0 ? 0 : dz + 1]
    for (let x = 0; x <= dx + 1; x++) {
      for (let y = 0; y <= dy; y++) {
        for (let z = 0; z <= dz + 1; z++) {
          const key = [x, y, z].join()
          const pos = addVec3(corner, [x, y, z])
          if (key === local.join()) this.block(pos, `${kind}_controller`, { facing, active: 'false', in_structure: 'false' }, o.data ?? {})
          else if (o.swap && key in o.swap) {
            const swap = o.swap[key]
            if (swap) this.block(pos, swap[0], propsOf(swap[0], oppositeDirection(facing)), swap[1])
          } else if (y === 0 || x === 0 || x === dx + 1 || z === 0 || z === dz + 1) this.block(pos, `${stone}_bricks`)
        }
      }
    }
    return addVec3(corner, local)
  }

  /** 溶解機か合金機。燃料は下に置く */
  machine(pos: Vec3, name: 'seared_melter' | 'scorched_alloyer', data: Data = {}): this {
    return this.block(pos, name, { facing: 'north', active: 'false', in_structure: 'true' }, data)
  }

  heater(pos: Vec3, id: string | null, count = 1): this {
    return this.block(pos, 'seared_heater', { facing: 'north', active: 'false' }, { item: nbt.compound(id ? { id: nbt.string(id), Count: nbt.byte(count) } : {}) })
  }

  faucet(pos: Vec3, facing: Direction, stone = 'seared'): this {
    return this.block(pos, `${stone}_faucet`, { facing }, {})
  }

  channel(pos: Vec3, outs: readonly Direction[], ins: readonly Direction[] = [], powered = 'false'): this {
    const side = (d: Direction): string => (outs.includes(d) ? 'out' : ins.includes(d) ? 'in' : 'none')
    return this.block(pos, 'seared_channel', { down: String(outs.includes('down')), north: side('north'), south: side('south'), west: side('west'), east: side('east'), powered }, {})
  }

  cast(pos: Vec3, name: string, items: Readonly<Record<number, string>> = {}, more: Data = {}): this {
    return this.block(pos, name, {}, { ...castItems(items), ...more })
  }
}

function propsOf(name: string, facing: Direction): Record<string, string> {
  if (/_(drain|duct|chute)$/.test(name)) return { facing, active: 'false' }
  return /_(tank|gauge)$/.test(name) ? { light: '0' } : {}
}
