// Astral Generators の設計図をコードで組むヘルパー。生データの形は docs/astral-generators.md「生データ」。
import { nbt, type NbtTag } from '../../../src/domain/nbt'
import type { Vec3 } from '../../../src/domain/vec3'
import { structureCells, type PortKind, type StructureKind } from '../../../src/calc/astralgenerators/agShapes'
import { blueprintFixture, type BlueprintFixture } from '../blueprintFixture'

const PORT_BLOCKS: Readonly<Record<PortKind, string>> = { itemInput: 'input_bus', fluidInput: 'fluid_input_hatch', fluidOutput: 'fluid_output_hatch', energyOutput: 'energy_output_hatch' }

export interface StructureOptions {
  readonly facing?: string
  /** 形のマスの番号 → 置く口（`basic_fluid_input_hatch` など）。null なら空ける */
  readonly swap?: Readonly<Record<number, string | null>>
  readonly data?: Readonly<Record<string, NbtTag>>
}

/** 口の名前。段は basic・advanced・industrial */
export const port = (kind: PortKind, tier = 'basic'): string => `${tier}_${PORT_BLOCKS[kind]}`

/** 要る口を 1 つずつ置いたときの、マスの番号と口 */
export function standardPorts(kind: StructureKind, tier = 'basic'): Record<number, string> {
  const free = structureCells([0, 0, 0], 'north', kind).flatMap((c, i) => (c.port ? [i] : []))
  const kinds: PortKind[] = kind === 'boiler' ? ['itemInput', 'fluidInput', 'fluidOutput'] : ['fluidInput', 'fluidOutput', 'energyOutput']
  return Object.fromEntries(kinds.map((k, i) => [free[i]!, port(k, tier)]))
}

export class AgBuild {
  readonly fx: BlueprintFixture = blueprintFixture()

  block(pos: Vec3, name: string, props: Record<string, string> = {}, data?: Readonly<Record<string, NbtTag>>): this {
    this.fx.place(pos, `astralgenerators:${name}`, props, data && nbt.compound({ id: nbt.string(`astralgenerators:${name}`), ...data }))
    return this
  }

  structure(pos: Vec3, kind: StructureKind, o: StructureOptions = {}): this {
    const facing = o.facing ?? 'north'
    this.block(pos, kind === 'boiler' ? 'boiler_controller' : 'steam_turbine_controller', { facing, lit: 'false' }, o.data ?? {})
    const swap = o.swap ?? standardPorts(kind)
    structureCells(pos, facing, kind).forEach((c, i) => {
      const name = i in swap ? swap[i] : c.block
      if (name) this.block(c.at, name, name === 'firebox_casing' ? { lit: 'false' } : {})
    })
    return this
  }

  /** links はワールドでの位置 */
  resolith(pos: Vec3, name: string, links: readonly Vec3[], sends?: boolean, facing?: string): this {
    const at = ([x, y, z]: Vec3): NbtTag => nbt.compound({ X: nbt.int(x), Y: nbt.int(y), Z: nbt.int(z) })
    return this.block(pos, name, facing ? { facing } : {}, {
      ...(links.length > 0 ? { connectedNodes: nbt.list('compound', links.map(at)) } : {}),
      ...(sends === undefined ? {} : { isSendEnergy: nbt.byte(sends ? 1 : 0) }),
    })
  }

  assembler(pos: Vec3, items: Readonly<Record<number, readonly [string, number]>>, fluid: readonly [string, number] | null, more: Readonly<Record<string, NbtTag>> = {}): this {
    return this.block(pos, 'assembler', { facing: 'north', lit: 'false' }, {
      Items: nbt.list('compound', Object.entries(items).map(([slot, [id, count]]) => nbt.compound({ Slot: nbt.byte(Number(slot)), id: nbt.string(id), Count: nbt.byte(count) }))),
      ...(fluid ? { fluidContainer: nbt.compound({ amount: nbt.long(BigInt(fluid[1])), variant: nbt.compound({ fluid: nbt.string(fluid[0]) }) }) } : {}),
      ...more,
    })
  }
}
