// ボイラーと蒸気タービンの形と、組み込む口（docs/astral-generators.md「組み立てる形」。AG-SHAPE・AG-PORT）。

import type { Blueprint } from '../../domain/blueprint'
import { addVec3, type Vec3 } from '../../domain/vec3'

export const AG = 'astralgenerators:'

export type PortKind = 'itemInput' | 'fluidInput' | 'fluidOutput' | 'energyOutput'
export type StructureKind = 'boiler' | 'turbine'

const TIERS = ['basic', 'advanced', 'industrial'] as const
const PORT_NAMES: Readonly<Record<PortKind, string>> = { itemInput: 'input_bus', fluidInput: 'fluid_input_hatch', fluidOutput: 'fluid_output_hatch', energyOutput: 'energy_output_hatch' }
/** ためられる量。液体は droplet、電気は E（AG-PORT-SIZE）。物の口は使わない */
const FLUID_SIZE = [8, 32, 128].map((buckets) => buckets * 81_000)
const SIZES: Readonly<Record<PortKind, readonly number[]>> = { itemInput: [0, 0, 0], fluidInput: FLUID_SIZE, fluidOutput: FLUID_SIZE, energyOutput: [16_000, 64_000, 256_000] }

/** 口のブロックの ID → 種類とためられる量 */
const PORTS: Readonly<Record<string, { readonly kind: PortKind; readonly size: number }>> = Object.fromEntries(
  (Object.keys(PORT_NAMES) as PortKind[]).flatMap((kind) => TIERS.map((t, i) => [`${AG}${t}_${PORT_NAMES[kind]}`, { kind, size: SIZES[kind][i]! }])),
)

export const PORT_LABELS: Readonly<Record<PortKind, string>> = { itemInput: '物の入口', fluidInput: '液体の入口', fluidOutput: '液体の出口', energyOutput: '電気の出口' }
export const CASING_LABELS: Readonly<Record<string, string>> = {
  boiler_casing: 'ボイラーのケーシング',
  firebox_casing: '火室のケーシング',
  steam_turbine_casing: '蒸気タービンのケーシング',
  pipe_casing: '配管のケーシング',
  steam_turbine_vent: '蒸気タービンの通気口',
}

interface Cell {
  readonly at: Vec3
  readonly block: string
  /** ケーシングの代わりに口を置ける */
  readonly port: boolean
}

const PORTS_OF: Readonly<Record<StructureKind, readonly PortKind[]>> = { boiler: ['itemInput', 'fluidInput', 'fluidOutput'], turbine: ['fluidInput', 'fluidOutput', 'energyOutput'] }

/** 3×3 の段。制御器が北を向くときの、制御器からの位置。hollow なら真ん中は調べない */
const layer = (y: number, block: string, port: boolean, hollow: boolean): Cell[] =>
  [-1, 0, 1].flatMap((x) => [0, 1, 2].map((z): Cell => ({ at: [x, y, z], block, port }))).filter(({ at: [x, , z] }) => !(hollow && x === 0 && z === 1) && !(y === 0 && x === 0 && z === 0))

const T = 'steam_turbine_casing'
const SHAPES: Readonly<Record<StructureKind, readonly Cell[]>> = {
  boiler: [...layer(-1, 'firebox_casing', false, false), ...layer(0, 'boiler_casing', true, true), ...layer(1, 'boiler_casing', false, true), ...layer(2, 'boiler_casing', false, false)],
  turbine: [
    ...layer(-1, T, true, false),
    ...[-1, 1].flatMap((x) => [0, 1, 2, 3].map((z): Cell => ({ at: [x, 0, z], block: T, port: true }))),
    { at: [0, 0, 1], block: 'pipe_casing', port: false },
    { at: [0, 0, 2], block: 'pipe_casing', port: false },
    // ケーシングを通気口に替えても、口を置ける印は残る
    { at: [0, 0, 3], block: 'steam_turbine_vent', port: true },
    ...layer(1, T, true, false),
    ...[-1, 0, 1].map((x): Cell => ({ at: [x, 1, 3], block: T, port: true })),
  ],
}

const TURNS: Readonly<Record<string, (v: Vec3) => Vec3>> = {
  north: (v) => v,
  south: ([x, y, z]) => [-x, y, -z],
  east: ([x, y, z]) => [-z, y, x],
  west: ([x, y, z]) => [z, y, -x],
}

export interface Port {
  readonly pos: Vec3
  readonly kind: PortKind
  readonly size: number
}

export interface Structure {
  readonly problems: readonly { readonly pos: Vec3; readonly wants: string }[]
  readonly ports: readonly Port[]
  /** 要るのに1つもない口。形ができていても動かない */
  readonly missing: readonly PortKind[]
}

/** 形のマスの、設計図での位置と、要るブロック */
export function structureCells(pos: Vec3, facing: string, kind: StructureKind): readonly Cell[] {
  const turn = TURNS[facing] ?? TURNS.north!
  return SHAPES[kind].map((c) => ({ ...c, at: addVec3(pos, turn(c.at)) }))
}

export function readStructure(bp: Blueprint, pos: Vec3, facing: string, kind: StructureKind): Structure {
  const problems: { pos: Vec3; wants: string }[] = []
  const ports: Port[] = []
  for (const c of structureCells(pos, facing, kind)) {
    const id = bp.get(c.at)?.id.toString() ?? ''
    const port = c.port ? PORTS[id] : undefined
    if (id === AG + c.block) continue
    if (port && PORTS_OF[kind].includes(port.kind)) ports.push({ pos: c.at, ...port })
    else problems.push({ pos: c.at, wants: CASING_LABELS[c.block]! })
  }
  return { problems, ports, missing: PORTS_OF[kind].filter((k) => !ports.some((p) => p.kind === k)) }
}
