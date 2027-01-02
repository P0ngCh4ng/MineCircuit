// AE2 の設計図をコードで組むヘルパー。生データの形は docs/ae2.md「生データ」。
import type { Direction } from '../../../src/domain/direction'
import { nbt, type NbtTag, type RawNbt } from '../../../src/domain/nbt'
import { addVec3, type Vec3 } from '../../../src/domain/vec3'
import type { Ae2Version } from '../../../src/calc/ae2/ae2Version'
import { blueprintFixture, type BlueprintFixture } from '../blueprintFixture'

export type PartSpec = string | { id: string; data: Record<string, NbtTag> }
export type Parts = Partial<Record<Direction, PartSpec>>

/** ゲームが保存するのと同じ、既定のブロック状態（11.7.6） */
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

const FRONT = { facing: 'north' }
const FRONT_SPIN = { facing: 'north', spin: '0' }
/** 15.4.12 で変わった、既定のブロック状態。向きをブロック状態で持つ */
const DEFAULTS_15: Readonly<Record<string, Record<string, string>>> = {
  ...DEFAULTS,
  ...Object.fromEntries(['charger', 'drive', 'chest', 'inscriber', 'io_port', 'spatial_io_port', 'vibration_chamber', 'crafting_monitor'].map((id) => [id, { ...DEFAULTS[id], ...FRONT_SPIN }])),
  ...Object.fromEntries(['wireless_access_point', 'spatial_anchor'].map((id) => [id, { ...DEFAULTS[id], ...FRONT }])),
  growth_accelerator: { powered: 'false', ...FRONT },
  crystal_resonance_generator: { waterlogged: 'false', ...FRONT },
  pattern_provider: { push_direction: 'all' },
}
/** 設計図の DataVersion */
const DATA_VERSIONS: Readonly<Record<Ae2Version, number>> = { '11': 2975, '15': 3465 }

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

/** アップグレードカード（`upgrades`。枠の番号つきの一覧） */
export function upgradeCards(...cards: string[]): NbtTag {
  return nbt.list('compound', cards.map((card, i) => nbt.compound({ Slot: nbt.int(i), id: nbt.string(`ae2:${card}`), Count: nbt.byte(1) })))
}

export class Ae2Build {
  readonly fx: BlueprintFixture
  /** 置く位置に足す。負の座標で組めるようにする */
  origin: Vec3 = [0, 0, 0]

  constructor(readonly version: Ae2Version = '11') {
    this.fx = blueprintFixture({ dataVersion: DATA_VERSIONS[version] })
  }

  /** 正面を front に向けたブロック。11 は生データ、15 はブロック状態で向きを持つ。パターンプロバイダーは、送り先を front だけにする */
  turned(pos: Vec3, id: string, front: Direction, data: Record<string, NbtTag> = {}): this {
    if (this.version === '15') return this.block(pos, id, data, id === 'pattern_provider' ? { push_direction: front } : 'facing' in (DEFAULTS_15[id] ?? {}) ? { facing: front } : {})
    const up = front === 'up' || front === 'down' ? 'north' : 'up'
    const one = id === 'pattern_provider'
    return this.block(pos, id, { forward: nbt.string(front.toUpperCase()), up: nbt.string(up.toUpperCase()), ...(one ? { omniDirectional: nbt.byte(0) } : {}), ...data }, one ? { omnidirectional: 'false' } : {})
  }

  /** ae2: を除いた ID のブロック */
  block(pos: Vec3, id: string, data: Record<string, NbtTag> = {}, props: Record<string, string> = {}): this {
    this.fx.place(addVec3(pos, this.origin), `ae2:${id}`, { ...(this.version === '11' ? DEFAULTS : DEFAULTS_15)[id], ...props }, nbt.compound({ id: nbt.string(`ae2:${blockEntityId(id)}`), ...data }))
    return this
  }

  /** ケーブルと部品。cable は `fluix_glass` など。null ならケーブルなし */
  bus(pos: Vec3, cable: string | null, parts: Parts = {}, extra: Record<string, NbtTag> = {}): this {
    const part = (p: PartSpec): RawNbt => nbt.compound(typeof p === 'string' ? { id: nbt.string(`ae2:${p}`) } : { id: nbt.string(`ae2:${p.id}`), ...p.data })
    this.fx.place(
      addVec3(pos, this.origin),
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
