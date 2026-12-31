// AE2 の設計図をコードで組むヘルパー。生データの形は docs/ae2.md「生データ」。
import type { Direction } from '../../../src/domain/direction'
import { nbt, type NbtTag, type RawNbt } from '../../../src/domain/nbt'
import type { Vec3 } from '../../../src/domain/vec3'
import { blueprintFixture, type BlueprintFixture } from '../blueprintFixture'

export type PartSpec = string | { id: string; data: Record<string, NbtTag> }
export type Parts = Partial<Record<Direction, PartSpec>>

/** ゲームが保存するのと同じ、既定のブロック状態 */
const DEFAULTS: Readonly<Record<string, Record<string, string>>> = {
  controller: { state: 'offline', type: 'block' },
  chest: { lights_on: 'false' },
  energy_cell: { fullness: '0' },
  dense_energy_cell: { fullness: '0' },
  inscriber: { waterlogged: 'false' },
  pattern_provider: { omnidirectional: 'true' },
  quantum_ring: { formed: 'false', waterlogged: 'false' },
  quantum_link: { formed: 'false', waterlogged: 'false' },
  spatial_pylon: { powered_on: 'false' },
  vibration_chamber: { active: 'false' },
  wireless_access_point: { state: 'off', waterlogged: 'false' },
  ...Object.fromEntries(['io_port', 'molecular_assembler', 'quartz_growth_accelerator', 'security_station', 'spatial_anchor', 'spatial_io_port'].map((id) => [id, { powered: 'false' }])),
  ...Object.fromEntries(
    ['crafting_unit', 'crafting_accelerator', 'crafting_monitor', '1k_crafting_storage', '4k_crafting_storage', '16k_crafting_storage', '64k_crafting_storage', '256k_crafting_storage'].map((id) => [id, { formed: 'false', powered: 'false' }]),
  ),
}

const BLOCK_ENTITY: Readonly<Record<string, string>> = { crafting_accelerator: 'crafting_unit', quantum_link: 'quantum_ring' }

function blockEntityId(id: string): string {
  return id.endsWith('_crafting_storage') ? 'crafting_storage' : (BLOCK_ENTITY[id] ?? id)
}

export function item(id: string, count = 1, tag?: Record<string, NbtTag>): NbtTag {
  return nbt.compound({ id: nbt.string(id), Count: nbt.byte(count), ...(tag ? { tag: nbt.compound(tag) } : {}) })
}

/** ブロックの中の物（`inv`） */
export function inventory(...items: NbtTag[]): Record<string, NbtTag> {
  return { inv: nbt.compound(Object.fromEntries(items.map((v, i) => [`item${i}`, v]))) }
}

export class Ae2Build {
  readonly fx: BlueprintFixture = blueprintFixture()

  /** ae2: を除いた ID のブロック */
  block(pos: Vec3, id: string, data: Record<string, NbtTag> = {}, props: Record<string, string> = {}): this {
    this.fx.place(pos, `ae2:${id}`, { ...DEFAULTS[id], ...props }, nbt.compound({ id: nbt.string(`ae2:${blockEntityId(id)}`), ...data }))
    return this
  }

  /** ケーブルと部品。cable は `fluix_glass` など。null ならケーブルなし */
  bus(pos: Vec3, cable: string | null, parts: Parts = {}, extra: Record<string, NbtTag> = {}): this {
    const part = (p: PartSpec): RawNbt => nbt.compound(typeof p === 'string' ? { id: nbt.string(`ae2:${p}`) } : { id: nbt.string(`ae2:${p.id}`), ...p.data })
    this.fx.place(
      pos,
      'ae2:cable_bus',
      { light_level: '0', waterlogged: 'false' },
      nbt.compound({
        id: nbt.string('ae2:cable_bus'),
        ...(cable ? { cable: part(`${cable}_cable`) } : {}),
        ...Object.fromEntries(Object.entries(parts).map(([d, p]) => [d, part(p)])),
        ...extra,
      }),
    )
    return this
  }

  /** from から axis の向きに count 個のケーブル */
  line(from: Vec3, axis: 0 | 1 | 2, count: number, cable = 'fluix_glass', parts: Parts = {}): this {
    for (let i = 0; i < count; i++) this.bus(from.map((v, a) => (a === axis ? v + i : v)) as unknown as Vec3, cable, parts)
    return this
  }
}

/** ME の P2P の部品 */
export function meTunnel(freq: number, output: boolean): PartSpec {
  return { id: 'me_p2p_tunnel', data: { freq: nbt.short(freq), output: nbt.byte(output ? 1 : 0) } }
}
