// Create: Estrogen の回るブロック（docs/create-addons.md「Estrogen」）。Create に渡すアドオンの表と同じ形（docs/design.md「アドオンの表」）。

import type { BlockState } from '../../domain/blockState'
import type { Direction } from '../../domain/direction'
import type { ProcessingRecipe } from '../../io/modpack/recipes'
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

/**
 * 液体の機械の規則（AD-ES-FLUID）。真下のタンクの液体を、毎 tick、レシピ1回分ずつ真上のタンクの液体に変える。
 * ゲームは、入れた量が使う量と同じかで成功を決めるので、2つの量が違うレシピは動かない
 */
export function estrogenFluidMachine(state: BlockState) {
  if (state.id.path !== 'centrifuge') return null
  return {
    name: '遠心分離機',
    recipeType: 'estrogen:centrifuging',
    from: 'below',
    fillsAbove: true,
    stopped: (rpm: number) => (Math.abs(rpm) === CENTRIFUGE_SPEED ? null : `${CENTRIFUGE_SPEED} RPM で回っていないので動かない`),
    rejects: ({ id, fluidAmount, fluidResultAmount }: ProcessingRecipe) =>
      fluidAmount === fluidResultAmount ? null : `レシピ ${id} は使う量とできる量が違うので、ゲームでは動かない`,
    perTick: ({ fluidAmount, fluidResultAmount }: ProcessingRecipe) =>
      fluidAmount !== undefined && fluidResultAmount !== undefined ? { used: fluidAmount, made: fluidResultAmount } : null,
  } as const
}

export const ESTROGEN_KINETICS = {
  namespace: 'estrogen',
  load: async () => ({ notes: [] as readonly string[], block: estrogenKineticBlock, fluidMachine: estrogenFluidMachine }),
}
