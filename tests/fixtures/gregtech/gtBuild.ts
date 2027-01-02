// GregTech の設計図をコードで組むヘルパー。生データの形は docs/gregtech.md「生データ」。
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { DIRECTIONS, directionVector, oppositeDirection, type Direction } from '../../../src/domain/direction'
import { nbt, type NbtTag } from '../../../src/domain/nbt'
import { addVec3, type Vec3 } from '../../../src/domain/vec3'
import type { CatalogBlock } from '../../verification/createBlockCatalog'
import { blueprintFixture, type BlueprintFixture } from '../blueprintFixture'

/** 1.20.1 の DataVersion */
const DATA_VERSION = 3465

export type GtItem = readonly [id: string, count?: number, tag?: Readonly<Record<string, NbtTag>>]
export type GtFluid = readonly [id: string, amount: number]

export interface GtOptions {
  readonly facing?: Direction
  readonly energy?: number
  readonly items?: readonly GtItem[]
  readonly itemsOut?: readonly GtItem[]
  readonly fluids?: readonly GtFluid[]
  readonly fluidsOut?: readonly GtFluid[]
  readonly circuit?: number
  /** 機械の充電の枠 */
  readonly battery?: GtItem
  readonly data?: Readonly<Record<string, NbtTag>>
}

/** ゲームから取ったブロックの一覧（docs/verification.md「条件 1」） */
export const GT_CATALOG = (JSON.parse(readFileSync(join(process.cwd(), 'tests', 'verification', 'blocks', 'mods', 'gtceu-7.5.3.json'), 'utf8')) as { blocks: Readonly<Record<string, CatalogBlock>> }).blocks

const stacks = (items: readonly GtItem[]): NbtTag =>
  nbt.compound({
    Size: nbt.int(16),
    Items: nbt.list('compound', items.map(([id, count, tag], i) => nbt.compound({ Slot: nbt.int(i), id: nbt.string(id), Count: nbt.byte(count ?? 1), ...(tag ? { tag: nbt.compound(tag) } : {}) }))),
  })
const held = (items: readonly GtItem[], size: number): NbtTag => nbt.compound({ storage: withSize(stacks(items), size) })
const withSize = (tag: NbtTag, size: number): NbtTag => (tag.type === 'compound' ? { type: 'compound', value: new Map(tag.value).set('Size', nbt.int(size)) } : tag)
const tanks = (fluids: readonly GtFluid[], count: number): NbtTag =>
  nbt.compound({
    storages: nbt.list('compound', Array.from({ length: Math.max(count, fluids.length) }, (_, i) => nbt.compound({ p: nbt.compound({ FluidName: nbt.string(fluids[i]?.[0] ?? 'minecraft:empty'), Amount: nbt.int(fluids[i]?.[1] ?? 0) }), t: nbt.byte(11) }))),
  })

/** 電池。charge は入っている電気、max は容量を変えるとき */
export const battery = (name: string, charge: number, max?: number): GtItem => [`gtceu:${name}`, 1, { Charge: nbt.long(BigInt(charge)), ...(max === undefined ? {} : { MaxCharge: nbt.long(BigInt(max)) }) }]

export type Slots = readonly [itemsIn: number, itemsOut: number, fluidsIn: number, fluidsOut: number]

export class GtBuild {
  readonly fx: BlueprintFixture = blueprintFixture({ dataVersion: DATA_VERSION })
  private readonly cables: { pos: Vec3; id: string; sides: readonly Direction[] | null; temperature: number; wet: boolean }[] = []
  private readonly used = new Set<string>()

  private put(pos: Vec3, id: string, props: Record<string, string>, data: Readonly<Record<string, NbtTag>>): this {
    this.used.add(pos.join())
    this.fx.place(pos, `gtceu:${id}`, props, nbt.compound({ id: nbt.string(id.endsWith('_wire') || id.endsWith('_cable') ? 'gtceu:cable' : id.endsWith('_fluid_pipe') ? 'gtceu:fluid_pipe' : id.endsWith('_item_pipe') ? 'gtceu:item_pipe' : `gtceu:${id}`), ...data }))
    return this
  }

  /** 機械・発電機。slots は枠の数 */
  machine(pos: Vec3, id: string, slots: Slots, o: GtOptions = {}): this {
    return this.device(pos, id, {
      ...o,
      data: {
        importItems: held(o.items ?? [], slots[0]),
        exportItems: held(o.itemsOut ?? [], slots[1]),
        importFluids: tanks(o.fluids ?? [], slots[2]),
        exportFluids: tanks(o.fluidsOut ?? [], slots[3]),
        ...(o.circuit === undefined ? {} : { circuitInventory: held([['gtceu:programmed_circuit', 1, { Configuration: nbt.int(o.circuit) }]], 1) }),
        ...(o.battery ? { chargerInventory: withSize(stacks([o.battery]), 1) } : {}),
        ...o.data,
      },
    })
  }

  /** 電気を受け渡すブロック */
  device(pos: Vec3, id: string, o: Pick<GtOptions, 'facing' | 'energy' | 'data'> = {}): this {
    return this.put(pos, id, { facing: o.facing ?? 'north' }, { energyContainer: nbt.compound({ energyStored: nbt.long(BigInt(o.energy ?? 0)) }), ...o.data })
  }

  /** 蒸気で動く機械。vent は排気の面 */
  steam(pos: Vec3, id: string, slots: Slots, steam: number, o: GtOptions & { readonly vent?: Direction; readonly venting?: boolean } = {}): this {
    const facing = o.facing ?? 'north'
    return this.put(pos, id, { facing }, {
      importItems: held(o.items ?? [], slots[0]),
      exportItems: held(o.itemsOut ?? [], slots[1]),
      steamTank: tanks(steam > 0 ? [['gtceu:steam', steam]] : [], 1),
      outputFacing: nbt.string(o.vent ?? oppositeDirection(facing)),
      needsVenting: nbt.byte(o.venting ? 1 : 0),
      ...o.data,
    })
  }

  /** 蒸気のボイラー */
  boiler(pos: Vec3, id: string, o: { readonly facing?: Direction; readonly temperature?: number; readonly water?: number; readonly steam?: number; readonly fuel?: GtItem; readonly liquid?: GtFluid; readonly data?: GtOptions['data'] } = {}): this {
    return this.put(pos, id, { facing: o.facing ?? 'north' }, {
      currentTemperature: nbt.int(o.temperature ?? 0),
      waterTank: tanks(o.water ? [['minecraft:water', o.water]] : [], 1),
      steamTank: tanks(o.steam ? [['gtceu:steam', o.steam]] : [], 1),
      ...(id.endsWith('solid_boiler') ? { fuelHandler: held(o.fuel ? [o.fuel] : [], 1), ashHandler: held([], 1) } : {}),
      ...(id.endsWith('liquid_boiler') ? { fuelTank: tanks(o.liquid ? [o.liquid] : [], 1) } : {}),
      ...o.data,
    })
  }

  /** 液体のパイプ。つながる面を渡す */
  pipe(pos: Vec3, id: string, sides: readonly Direction[], fluids: readonly GtFluid[] = [], blocked: readonly Direction[] = [], wet = false): this {
    const bits = (list: readonly Direction[]): number => list.reduce((n, d) => n | (1 << DIRECTIONS.indexOf(d)), 0)
    return this.put(pos, id, { waterlogged: String(wet) }, {
      connections: nbt.int(bits(sides)),
      blockedConnections: nbt.int(bits(blocked)),
      Fluids: nbt.list('compound', fluids.map(([fluid, amount]) => nbt.compound({ FluidName: nbt.string(fluid), Amount: nbt.int(amount) }))),
    })
  }

  /** 物のパイプ。つながる面を渡す */
  itemPipe(pos: Vec3, id: string, sides: readonly Direction[], blocked: readonly Direction[] = [], wet = false): this {
    const bits = (list: readonly Direction[]): number => list.reduce((n, d) => n | (1 << DIRECTIONS.indexOf(d)), 0)
    return this.put(pos, id, { waterlogged: String(wet) }, { connections: nbt.int(bits(sides)), blockedConnections: nbt.int(bits(blocked)) })
  }

  /** たる。中身を入れられる */
  barrel(pos: Vec3, items: readonly GtItem[] = [], id = 'minecraft:barrel'): this {
    const props: Record<string, string> = id.endsWith('barrel') ? { facing: 'up', open: 'false' } : { facing: 'north', type: 'single', waterlogged: 'false' }
    const list = nbt.list('compound', items.map(([item, count], i) => nbt.compound({ Slot: nbt.byte(i), id: nbt.string(item), Count: nbt.byte(count ?? 1) })))
    this.fx.place(pos, id, props, nbt.compound({ id: nbt.string(id), Items: list }))
    return this
  }

  /** x の向きに並べたパイプ。端の外ともつながる */
  pipes(from: Vec3, count: number, id: string): this {
    for (let i = 0; i < count; i++) this.pipe([from[0] + i, from[1], from[2]], id, ['west', 'east'])
    return this
  }

  /** ドラム */
  drum(pos: Vec3, id: string, fluid: GtFluid | null = null, emits = false): this {
    return this.put(pos, id, {}, { cache: tanks(fluid ? [fluid] : [], 1), autoOutputFluids: nbt.byte(emits ? 1 : 0) })
  }

  /** ほかの Mod のブロック */
  other(pos: Vec3, id: string, props: Record<string, string> = {}): this {
    this.fx.place(pos, id, props)
    return this
  }

  /** 電池箱・充電器 */
  box(pos: Vec3, id: string, size: number, batteries: readonly GtItem[], o: Pick<GtOptions, 'facing' | 'energy' | 'data'> = {}): this {
    return this.device(pos, id, { ...o, data: { [id.includes('charger') ? 'chargerInventory' : 'batteryInventory']: withSize(stacks(batteries), size), isWorkingEnabled: nbt.byte(1), ...o.data } })
  }

  /** クリエイティブの電源。source が false なら、電気を受けて消す */
  creative(pos: Vec3, voltage: number, amps: number, source = true, active = true): this {
    return this.put(pos, 'creative_energy', {}, { voltage: nbt.long(BigInt(voltage)), amps: nbt.int(amps), source: nbt.byte(source ? 1 : 0), active: nbt.byte(active ? 1 : 0) })
  }

  /** 電線。sides を書かなければ、隣の GregTech のブロックの全部とつなぐ */
  cable(pos: Vec3, id = 'tin_single_cable', sides: readonly Direction[] | null = null, temperature = 293, wet = false): this {
    this.used.add(pos.join())
    this.cables.push({ pos, id, sides, temperature, wet })
    return this
  }

  /** from から axis の向きに count 本の電線 */
  line(from: Vec3, axis: 0 | 1 | 2, count: number, id?: string): this {
    for (let i = 0; i < count; i++) this.cable(from.map((v, a) => (a === axis ? v + i : v)) as unknown as Vec3, id)
    return this
  }

  done(): BlueprintFixture {
    for (const { pos, id, sides, temperature, wet } of this.cables.splice(0)) {
      const open = sides ?? DIRECTIONS.filter((d) => this.used.has(addVec3(pos, directionVector(d)).join()))
      const bits = open.reduce((n, d) => n | (1 << DIRECTIONS.indexOf(d)), 0)
      this.put(pos, id, { waterlogged: String(wet) }, { connections: nbt.int(bits), blockedConnections: nbt.int(0), temperature: nbt.int(temperature), frameMaterial: nbt.string('gtceu:null'), paintingColor: nbt.int(-1) })
    }
    return this.fx
  }
}
