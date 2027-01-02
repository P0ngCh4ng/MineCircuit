// 自分から押し出す面と、引き込む面の相手（docs/industrial-foregoing.md「面と受け渡し」。IF-PUSH）。

import type { BlockState } from '../../domain/blockState'
import type { Blueprint } from '../../domain/blueprint'
import { directionVector } from '../../domain/direction'
import { addVec3, type Vec3 } from '../../domain/vec3'
import { nbtCompound } from '../nbtValues'
import { directionOf, facingOf, faceModes, SIDES } from './ifStores'

/** 1 秒に送る上限。10 tick に 1 回、物は 4 個、液体は 400 mB */
export const PUSH_LIMIT = { 個: 8, mB: 800 } as const

export interface IfLink {
  /** 枠か入れ物の名前 */
  readonly store: string
  readonly mode: 'PUSH' | 'PULL'
  readonly unit: keyof typeof PUSH_LIMIT
  readonly pos: Vec3
  /** 相手のブロック。何もないか、設計図の外なら null */
  readonly to: string | null
}

export function linksOf(bp: Blueprint, pos: Vec3, state: BlockState): IfLink[] {
  const data = bp.blockEntityAt(pos)
  const facing = facingOf(state)
  return [...(data?.value.keys() ?? [])].flatMap((store) => {
    const own = nbtCompound(data, store)
    // アドオンの枠は、管やホッパーとつながらない
    if (!own || store === 'augmentInventory' || !(own.value.has('FacingModes') || nbtCompound(own, 'Inventory'))) return []
    const modes = faceModes(data, store, 'NONE')
    const unit = own.value.has('Items') || own.value.has('Inventory') ? '個' : 'mB'
    return SIDES.flatMap((side): IfLink[] => {
      const mode = modes[side]
      if (mode !== 'PUSH' && mode !== 'PULL') return []
      const next = addVec3(pos, directionVector(directionOf(facing, side)))
      return [{ store, mode, unit, pos: next, to: bp.get(next)?.id.toString() ?? null }]
    })
  })
}
