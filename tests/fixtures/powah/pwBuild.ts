// Powah の設計図をコードで組むヘルパー。生データの形は docs/powah.md「生データ」。
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { DIRECTIONS, type Direction } from '../../../src/domain/direction'
import { nbt, type NbtTag } from '../../../src/domain/nbt'
import type { Vec3 } from '../../../src/domain/vec3'
import { ORB, PW_TIERS } from '../../../src/calc/powah/pwBlocks'
import { blueprintFixture, type BlueprintFixture } from '../blueprintFixture'

/** 1.20.1 の DataVersion */
const DATA_VERSION = 3465

/** 物。energy は、電池などにたまった電気 */
export type PwItem = readonly [id: string, count?: number, energy?: number]
/** 面の種類の番号。両方、出す、受ける、なし */
export const [ALL, EXTRACT, RECEIVE, NONE] = [0, 1, 2, 3]
export type PwSides = Readonly<Partial<Record<Direction, number>>>

export interface PwOptions {
  readonly facing?: Direction
  readonly energy?: number
  readonly items?: Readonly<Record<number, PwItem>>
  /** 書かない面は initial */
  readonly sides?: PwSides & { readonly initial?: number }
  readonly redstone?: number
  readonly fluid?: readonly [id: string, amount: number]
  readonly props?: Readonly<Record<string, string>>
  readonly data?: Readonly<Record<string, NbtTag>>
}

type Catalog = Readonly<Record<string, { readonly properties: Readonly<Record<string, readonly string[]>>; readonly blockEntityId?: string }>>
/** ゲームから取ったブロックの一覧（docs/verification.md「条件 1」） */
export const PW_CATALOG: Catalog = (JSON.parse(readFileSync(join(process.cwd(), 'tests', 'verification', 'blocks', 'mods', 'powah-5.0.11.json'), 'utf8')) as { blocks: Catalog }).blocks

export const fluidTag = (id: string, amount: number): NbtTag => nbt.compound({ FluidName: nbt.string(id), Amount: nbt.int(amount) })
/** 持ち主の番号。どれでもよい */
export const ownerTag = (n: number): NbtTag => nbt.intArray([7, 7, 7, n])
/** 原子炉の中身。name の量と上限 */
export const ticker = (name: string, ticks: number, max: number): Record<string, NbtTag> => ({ [`${name}_ticks`]: nbt.double(ticks), [`${name}_max_ticks`]: nbt.double(max) })

export class PwBuild {
  readonly fx: BlueprintFixture = blueprintFixture({ dataVersion: DATA_VERSION })

  /** id は powah: を除いた名前。状態は、ゲームが保存するのと同じに全部書く */
  device(pos: Vec3, id: string, o: PwOptions = {}): this {
    const entry = PW_CATALOG[`powah:${id}`]!
    const initial = (p: string): string => (p === 'facing' ? (o.facing ?? 'north') : 'false')
    const { initial: rest = 0, ...sides } = o.sides ?? {}
    this.fx.place(
      pos,
      `powah:${id}`,
      { ...Object.fromEntries(Object.keys(entry.properties).map((p) => [p, initial(p)])), ...o.props },
      nbt.compound({
        id: nbt.string(entry.blockEntityId!),
        variant: nbt.int([...PW_TIERS, 'creative'].indexOf(tierName(id))),
        redstone_mode: nbt.int(o.redstone ?? 0),
        energy_stored_main_energy: nbt.long(BigInt(o.energy ?? 0)),
        // 溶岩の発電機は、読むときにこちらを使う
        ...(id.startsWith('magmator') ? { energy_stored_energy_buffer: nbt.long(BigInt(o.energy ?? 0)) } : {}),
        ...(o.sides ? { side_transfer_type: nbt.intArray(DIRECTIONS.map((d) => sides[d] ?? rest)) } : {}),
        ...(o.items ? { Items: nbt.list('compound', Object.entries(o.items).map(([slot, i]) => itemTag(Number(slot), i))) } : {}),
        ...(o.fluid ? { tank: fluidTag(...o.fluid) } : {}),
        ...o.data,
      }),
    )
    return this
  }

  cable(pos: Vec3, tier = 'starter', o: PwOptions = {}): this {
    return this.device(pos, `energy_cable_${tier}`, o)
  }

  /** from から axis の向きに count 本のケーブル */
  line(from: Vec3, axis: 0 | 1 | 2, count: number, tier = 'starter'): this {
    for (let i = 0; i < count; i++) this.cable(from.map((v, a) => (a === axis ? v + i : v)) as unknown as Vec3, tier)
    return this
  }

  /** 組み上がった原子炉。core は下の真ん中 */
  reactor(core: Vec3, tier: string, o: PwOptions = {}): this {
    for (let y = 0; y < 4; y++) for (let x = -1; x <= 1; x++) for (let z = -1; z <= 1; z++) {
      const pos: Vec3 = [core[0] + x, core[1] + y, core[2] + z]
      if (y > 0 || x !== 0 || z !== 0) this.fx.place(pos, `powah:reactor_${tier}`, { core: 'false' }, nbt.compound({ id: nbt.string('powah:reactor_part'), built: nbt.byte(1) }))
    }
    const empty = ['fuel', 'temperature'].reduce((all, n) => ({ ...all, ...ticker(n, 0, 1000) }), {})
    return this.device(core, `reactor_${tier}`, { ...o, props: { core: 'true' }, data: { id: nbt.string('powah:reactor'), built: nbt.byte(1), generate: nbt.byte(1), ...empty, ...o.data } })
  }

  orb(pos: Vec3, items: readonly string[], facing: Direction = 'down'): this {
    this.fx.place(
      pos,
      ORB,
      { facing, waterlogged: 'false' },
      nbt.compound({ id: nbt.string(ORB), Items: nbt.list('compound', items.map((id, i) => itemTag(i + 1, [id, 1]))) }),
    )
    return this
  }

  block(pos: Vec3, id: string, props: Record<string, string> = {}, data?: Record<string, NbtTag>): this {
    if (data) this.fx.place(pos, id, props, nbt.compound(data))
    else this.fx.place(pos, id, props)
    return this
  }
}

const tierName = (id: string): string => id.slice(id.lastIndexOf('_') + 1)

const itemTag = (slot: number, [id, count = 1, energy]: PwItem): NbtTag =>
  nbt.compound({
    Slot: nbt.int(slot),
    id: nbt.string(id),
    Count: nbt.byte(count),
    ...(energy === undefined ? {} : { tag: nbt.compound({ powah_tile_data: nbt.compound({ energy_stored_main_energy: nbt.long(BigInt(energy)) }) }) }),
  })
