// Copycats+ の回るブロック（docs/create-addons.md「Copycats+」）。Create に渡すアドオンの表と同じ形（docs/design.md「アドオンの表」）。
// 形は Create のシャフト・歯車と同じで、応力は使わない。見た目だけが違う。

import { BlockState } from '../../domain/blockState'
import type { Direction } from '../../domain/direction'
import { ResourceLocation } from '../../domain/resourceLocation'
import { resolved } from '../provenance'
import { copycatContact } from './copycatsContact'
import { transformCopycatState } from './copycatsTransform'

const SHAFT_FACES: Readonly<Record<string, readonly Direction[]>> = {
  x: ['east', 'west'],
  y: ['up', 'down'],
  z: ['south', 'north'],
}

/** ブロックの名前 → 歯車の大きさ（AD-CC-SHAFT・AD-CC-COG） */
const COGS: Readonly<Record<string, 'small' | 'large' | undefined>> = {
  copycat_shaft: undefined,
  copycat_cogwheel: 'small',
  copycat_large_cogwheel: 'large',
}

/** 回るブロックの形と値。回らないブロック、軸が読めないブロックは null */
export function copycatsKineticBlock(state: BlockState) {
  const { path } = state.id
  const axis = state.properties.axis
  if (!Object.hasOwn(COGS, path) || (axis !== 'x' && axis !== 'y' && axis !== 'z')) return null
  const cog = COGS[path]
  return {
    axis,
    shaftFaces: SHAFT_FACES[axis]!,
    impact: resolved(0, 'builtin'),
    source: null,
    notes: [] as readonly string[],
    ...(cog && { cog }),
  } as const
}

/** 管の名前 → 同じに扱う Create の管（AD-CC-PIPE） */
const PIPES: ReadonlyMap<string, ResourceLocation> = new Map([
  ['copycat_fluid_pipe', ResourceLocation.parse('create:fluid_pipe')],
  ['copycat_glass_fluid_pipe', ResourceLocation.parse('create:glass_fluid_pipe')],
])

/** 液体の通り道で、Create のどのブロックと同じか（AD-CC-PIPE）。管でなければ null */
export function copycatsAsCreate(state: BlockState): BlockState | null {
  const id = PIPES.get(state.id.path)
  return id ? new BlockState(id, state.properties) : null
}

export const COPYCATS_KINETICS = {
  namespace: 'copycats',
  load: async () => ({ notes: [] as readonly string[], block: copycatsKineticBlock, asCreate: copycatsAsCreate, contact: copycatContact }),
  transformState: transformCopycatState,
}
