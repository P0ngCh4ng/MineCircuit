// Create: Estrogen の回るブロック（docs/create-addons.md「Estrogen」）。Create に渡すアドオンの表と同じ形（docs/design.md「アドオンの表」）。

import type { BlockState } from '../../domain/blockState'
import type { Direction } from '../../domain/direction'
import { resolved } from '../provenance'

/** 遠心分離機の応力（SU/RPM。AD-ES-CENTRIFUGE） */
const CENTRIFUGE_IMPACT = 8
/** 遠心分離機が動く回転数。コードに書いてあり、設定では変わらない（AD-ES-SPEED） */
export const CENTRIFUGE_SPEED = 256

const NO_FACES: readonly Direction[] = []

/** 回るブロックの形と値。回らないブロックは null */
export function estrogenKineticBlock(state: BlockState) {
  if (state.id.path !== 'centrifuge') return null
  return {
    axis: 'y',
    shaftFaces: NO_FACES,
    impact: resolved(CENTRIFUGE_IMPACT, 'builtin'),
    source: null,
    notes: [] as readonly string[],
    cog: 'small',
    minSpeed: CENTRIFUGE_SPEED,
  } as const
}

export const ESTROGEN_KINETICS = {
  namespace: 'estrogen',
  load: async () => ({ notes: [] as readonly string[], block: estrogenKineticBlock }),
}
