// Industrial Foregoing の設計図をコードで組むヘルパー。生データの形は docs/industrial-foregoing.md「生データ」。
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { nbt, type NbtTag } from '../../../src/domain/nbt'
import type { Vec3 } from '../../../src/domain/vec3'
import { CHARGER } from '../../../src/calc/industrialforegoing/ifBlocks'
import { SIDES, type FaceMode, type Side } from '../../../src/calc/industrialforegoing/ifStores'
import { PwBuild } from '../powah/pwBuild'

export type IfItem = readonly [id: string, count?: number, tag?: Readonly<Record<string, NbtTag>>]
export type IfTank = readonly [id: string, amount: number, ore?: string]
export interface IfAddons {
  readonly speed?: number
  readonly efficiency?: number
  readonly processing?: number
  readonly range?: number
}
export interface IfOptions {
  readonly facing?: string
  readonly energy?: number
  /** 枠の名前 → 枠の番号 → 物 */
  readonly slots?: Readonly<Record<string, Readonly<Record<number, IfItem>>>>
  readonly tanks?: Readonly<Record<string, IfTank>>
  readonly addons?: IfAddons
  readonly redstone?: string
  /** 枠か入れ物の名前 → 面の設定。書かない面は ENABLED */
  readonly faces?: Readonly<Record<string, Partial<Record<Side, FaceMode>>>>
  readonly data?: Readonly<Record<string, NbtTag>>
}

type Catalog = Readonly<Record<string, { readonly properties: Readonly<Record<string, readonly string[]>>; readonly blockEntityId?: string }>>
/** ゲームから取ったブロックの一覧（docs/verification.md「条件 1」） */
export const IF_CATALOG: Catalog = (JSON.parse(readFileSync(join(process.cwd(), 'tests', 'verification', 'blocks', 'mods', 'industrialforegoing-3.5.28.json'), 'utf8')) as { blocks: Catalog }).blocks

/** 並びを固定できる枠の、枠の数。固定の設定を一緒に書かないと、ゲームが読めない */
const LOCKABLE: Readonly<Record<string, Readonly<Record<string, number>>>> = { dissolution_chamber: { input: 8 }, bioreactor: { input: 9 }, plant_sower: { input: 9 }, potion_brewer: { brewingItems: 6 } }
const AIR = nbt.compound({ id: nbt.string('minecraft:air'), Count: nbt.byte(1) })

const itemsTag = (slots: Readonly<Record<number, IfItem>>): NbtTag =>
  nbt.list('compound', Object.entries(slots).map(([slot, [id, count = 1, tag]]) => nbt.compound({ Slot: nbt.int(Number(slot)), id: nbt.string(id), Count: nbt.byte(count), ...(tag ? { tag: nbt.compound(tag) } : {}) })))
const addonItem = (key: string, value: number): IfItem => ['industrialforegoing:speed_addon_1', 1, { TitaniumAugment: nbt.compound({ [key]: nbt.float(value) }) }]

export class IfBuild extends PwBuild {
  /** id は industrialforegoing: を除いた名前。状態は、ゲームが保存するのと同じに全部書く */
  machine(pos: Vec3, id: string, o: IfOptions = {}): this {
    const entry = IF_CATALOG[`industrialforegoing:${id}`]!
    const addons = Object.entries(o.addons ?? {}).map(([k, v]) => addonItem(k[0]!.toUpperCase() + k.slice(1), v as number))
    const slots = { ...o.slots, ...(addons.length > 0 ? { augmentInventory: addons } : {}) }
    const modes = (key: string): Record<string, NbtTag> => {
      const own = o.faces?.[key]
      return own ? { FacingModes: nbt.compound(Object.fromEntries(SIDES.map((s) => [s, nbt.string(own[s] ?? 'ENABLED')]))) } : {}
    }
    const stores: Record<string, NbtTag> = {}
    for (const key of new Set([...Object.keys(slots), ...Object.keys(o.tanks ?? {}), ...Object.keys(o.faces ?? {})])) {
      const size = LOCKABLE[id]?.[key]
      const tank = o.tanks?.[key]
      if (tank) stores[key] = nbt.compound({ FluidName: nbt.string(tank[0]), Amount: nbt.int(tank[1]), ...(tank[2] ? { Tag: nbt.compound({ Tag: nbt.string(tank[2]) }) } : {}), ...modes(key) })
      else {
        const items = nbt.compound({ Items: itemsTag((slots as Record<string, Readonly<Record<number, IfItem>>>)[key] ?? {}), ...modes(key) })
        stores[key] = size ? nbt.compound({ Inventory: items, Locked: nbt.byte(0), Filter: nbt.list('compound', Array.from({ length: size }, () => AIR)) }) : items
      }
    }
    this.fx.place(
      pos,
      `industrialforegoing:${id}`,
      Object.fromEntries(Object.entries(entry.properties).map(([p, v]) => [p, p.endsWith('facing') ? (o.facing ?? 'north') : v.includes('false') ? 'false' : v[0]!])),
      nbt.compound({
        id: nbt.string(entry.blockEntityId!),
        energyStorage: id === CHARGER ? nbt.compound({ energy: nbt.long(BigInt(o.energy ?? 0)) }) : nbt.int(o.energy ?? 0),
        ...(o.redstone ? { redstoneManager: nbt.compound({ Name: nbt.string(o.redstone), LastState: nbt.byte(0) }) } : {}),
        // 持ち主がないと、ゲームがワールドを保存できない
        ...(id.startsWith('mycelial_') ? { owner: nbt.string('rigs') } : {}),
        ...stores,
        ...o.data,
      }),
    )
    return this
  }

  /** いくらでも電気を出すブロック。隣の機械に渡す */
  power(pos: Vec3): this {
    return this.device(pos, 'energy_cell_creative')
  }
}
