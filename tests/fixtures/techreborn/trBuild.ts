// TechReborn の設計図をコードで組むヘルパー。生データの形は docs/techreborn.md「生データ」。
import type { Direction } from '../../../src/domain/direction'
import { DIRECTIONS, directionVector } from '../../../src/domain/direction'
import { nbt, type NbtTag } from '../../../src/domain/nbt'
import { addVec3, type Vec3 } from '../../../src/domain/vec3'
import { CABLE_RATES, isPowerBlock, STORAGES, TRANSFORMERS } from '../../../src/calc/techreborn/trBlocks'
import { fusionRing } from '../../../src/calc/techreborn/trShapes'
import { blueprintFixture, type BlueprintFixture } from '../blueprintFixture'

export interface ItemSpec {
  readonly id: string
  readonly count?: number
  readonly tag?: NbtTag
}

export interface MachineOptions {
  readonly facing?: Direction
  /** 枠の番号 → 物 */
  readonly items?: Readonly<Record<number, ItemSpec>>
  /** `techreborn:` と `_upgrade` を除いた名前 */
  readonly upgrades?: readonly string[]
  readonly energy?: number
  /** タンクの生データの名前・液体・量（mB） */
  readonly tank?: { readonly name: string; readonly fluid: string; readonly mb: number }
  readonly redstone?: Readonly<Partial<Record<'item_io' | 'power_io' | 'fluid_io' | 'recipe_processing', number>>>
  readonly data?: Readonly<Record<string, NbtTag>>
  readonly props?: Readonly<Record<string, string>>
}

const BLOCK_ENTITY = (id: string): string => (id.endsWith('_cable') ? 'cable' : id.endsWith('_solar_panel') ? 'solar_panel' : id.startsWith('lamp_') ? 'lamp' : id.endsWith('_machine_casing') ? 'machine_casing' : id)

/** `active` を持たないブロック */
const NO_ACTIVE = new Set([...Object.keys(STORAGES), ...Object.keys(TRANSFORMERS), 'adjustable_su', 'interdimensional_su', 'lapotronic_su'])

function stacks(items: Readonly<Record<number, ItemSpec>>): NbtTag {
  return nbt.compound({
    Items: nbt.list(
      'compound',
      Object.entries(items).map(([slot, s]) => nbt.compound({ Slot: nbt.byte(Number(slot)), id: nbt.string(s.id), Count: nbt.byte(s.count ?? 1), ...(s.tag ? { tag: s.tag } : {}) })),
    ),
  })
}

/** 液体の入ったセル */
export const cell = (fluid: string, count = 64): ItemSpec => ({ id: 'techreborn:cell', count, tag: nbt.compound({ fluid: nbt.string(fluid) }) })

export class TrBuild {
  readonly fx: BlueprintFixture = blueprintFixture()
  private readonly cables: { pos: Vec3; id: string; energy: number }[] = []
  private readonly power = new Map<string, string>()

  /** techreborn: を除いた ID の機械・発電機・蓄電機・変圧器 */
  machine(pos: Vec3, id: string, o: MachineOptions = {}): this {
    this.power.set(pos.join(), id)
    const props: Record<string, string> = id === 'player_detector' ? { type: 'all' } : { facing: o.facing ?? 'north', ...(NO_ACTIVE.has(id) ? {} : { active: 'false' }) }
    this.fx.place(
      pos,
      `techreborn:${id}`,
      { ...props, ...o.props },
      nbt.compound({
        id: nbt.string(`techreborn:${BLOCK_ENTITY(id)}`),
        PowerAcceptor: nbt.compound({ energy: nbt.long(BigInt(o.energy ?? 0)) }),
        ...(o.items ? { Items: stacks(o.items) } : {}),
        ...(o.upgrades ? { Upgrades: stacks(Object.fromEntries(o.upgrades.map((u, i) => [i, { id: `techreborn:${u}_upgrade` }]))) } : {}),
        ...(o.tank ? { [o.tank.name]: nbt.compound({ Fluid: nbt.string(o.tank.fluid), Amount: nbt.long(BigInt(o.tank.mb * 81)) }) } : {}),
        ...(o.redstone ? { redstoneConfig: nbt.compound(Object.fromEntries(Object.entries(o.redstone).map(([k, v]) => [k, nbt.int(v)]))) } : {}),
        ...o.data,
      }),
    )
    return this
  }

  cable(pos: Vec3, id = 'tin_cable', energy = 0): this {
    this.cables.push({ pos, id, energy })
    return this
  }

  /** from から axis の向きに count 本の電線 */
  line(from: Vec3, axis: 0 | 1 | 2, count: number, id = 'tin_cable'): this {
    for (let i = 0; i < count; i++) this.cable(from.map((v, a) => (a === axis ? v + i : v)) as unknown as Vec3, id)
    return this
  }

  block(pos: Vec3, id: string, props: Record<string, string> = {}): this {
    this.fx.place(pos, id, props)
    return this
  }

  casing(pos: Vec3, tier: 'basic' | 'advanced' | 'industrial'): this {
    this.fx.place(pos, `techreborn:${tier}_machine_casing`, {}, nbt.compound({ id: nbt.string('techreborn:machine_casing') }))
    return this
  }

  ring(pos: Vec3, size: number, skip = -1): this {
    fusionRing(size).forEach((c, i) => i !== skip && this.block(addVec3(pos, c), 'techreborn:fusion_coil'))
    return this
  }

  /** 電線を、隣とのつながりに合わせた状態で置く。全部置いたあとに呼ぶ */
  done(): BlueprintFixture {
    const cables = new Map(this.cables.map((c) => [c.pos.join(), c.id]))
    for (const c of this.cables) {
      const joined = (d: Direction): boolean => {
        const at = addVec3(c.pos, directionVector(d)).join()
        const other = cables.get(at)
        return other ? CABLE_RATES[other] === CABLE_RATES[c.id] : isPowerBlock(this.power.get(at) ?? '')
      }
      this.fx.place(
        c.pos,
        `techreborn:${c.id}`,
        { covered: 'false', waterlogged: 'false', ...Object.fromEntries(DIRECTIONS.map((d) => [d, String(joined(d))])) },
        nbt.compound({ id: nbt.string('techreborn:cable'), energy: nbt.long(BigInt(c.energy)) }),
      )
    }
    return this.fx
  }
}
