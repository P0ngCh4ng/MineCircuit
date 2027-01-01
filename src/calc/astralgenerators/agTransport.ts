// Create に渡す、Astral Generators の物と液体の口の表（calc/modContact.ts。docs/design.md「アドオンの表」）と、計算しないブロックの表。

import type { BlockState } from '../../domain/blockState'
import { portTable, type ModPort } from '../modContact'
import type { UncalculatedTable } from '../uncalculated'

const MACHINE = '機械に入れた物の行き先と、できた物の流れ（AD-CONTACT）'

function portOf(path: string, id: string): ModPort | null {
  if (path === 'steam') return { fluidBlock: id }
  if (/_(input|output)_bus$/.test(path)) return { items: true, unhandled: MACHINE }
  if (/_fluid_(input|output)_hatch$/.test(path)) return { fluids: true }
  return path === 'assembler' ? { items: true, fluids: true, unhandled: MACHINE } : null
}

export const ASTRAL_GENERATORS_TRANSPORT = portTable('astralgenerators', (state) => portOf(state.id.path, state.id.toString()))

export const ASTRAL_GENERATORS_UNCALCULATED: UncalculatedTable = {
  namespace: 'astralgenerators',
  blocks: [
    { names: /^amalgamation_matrix_controller$/, reason: 'この版の Mod では、置いても働かない' },
    { names: /^multiblock_projector$/, reason: '組み立てる形を映す動き' },
  ],
}

/** 口の隣にあると、電気か液体を受けるブロック（AG-PORT-EXPORT）。ほかの Mod は、よくつなぐものだけ */
const RECEIVERS: Readonly<Record<'energyOutput' | 'fluidOutput', RegExp>> = {
  energyOutput: /^(astralgenerators:(assembler|\w+_energy_(input|output)_hatch)|techreborn:(?!\w*_(casing|ore|block|planks|glass)$)\w+|createaddition:(\w*connector|electric_motor|alternator|modular_accumulator|tesla_coil))$/,
  fluidOutput: /^(astralgenerators:(assembler|\w+_fluid_(input|output)_hatch)|create:((creative_)?fluid_tank|basin|item_drain))$/,
}

export const receives = (kind: keyof typeof RECEIVERS, state: BlockState): boolean => RECEIVERS[kind].test(state.id.toString())
