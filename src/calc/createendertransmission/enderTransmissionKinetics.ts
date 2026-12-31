// Create Ender Transmission の回るブロック（docs/create-addons.md「Create Ender Transmission」）。
// Create に渡すアドオンの表と同じ形（docs/design.md「アドオンの表」）。

import type { BlockState } from '../../domain/blockState'
import { DIRECTIONS, directionAxis, isDirection, oppositeDirection, type Direction } from '../../domain/direction'
import type { RawNbt } from '../../domain/nbt'
import { nbtCompound, nbtNumber, nbtString } from '../nbtValues'
import { resolved } from '../provenance'

/** エネルギーの送信機の応力（SU/RPM。AD-ET-ENERGY） */
const ENERGY_TRANSMITTER_IMPACT = 8
/** チャンクローダーの応力（SU/RPM。AD-ET-LOADER） */
const CHUNK_LOADER_IMPACT = 16

/**
 * 送信機のチャンネルと合言葉（AD-ET-CHANNEL）。同じ組の送信機どうしがつながる。
 * Mod が足した項目は生データの ForgeData の中にある。設定していなければ、チャンネル 0・合言葉なし
 */
export function transmitterKey(be: RawNbt | null): string {
  const data = nbtCompound(be, 'ForgeData')
  return `${nbtNumber(data, 'channel') ?? 0}|${nbtString(data, 'password') ?? ''}`
}

/** 回るブロックの形と値。回らないブロック（物・液体の送信機）、向きが読めないブロックは null */
export function enderKineticBlock(state: BlockState, be: RawNbt | null) {
  const notes: readonly string[] = []
  switch (state.id.path) {
    case 'energy_transmitter': {
      const facing = state.properties.facing
      if (facing === undefined || !isDirection(facing)) return null
      return {
        axis: directionAxis(facing),
        shaftFaces: [facing, oppositeDirection(facing)],
        impact: resolved(ENERGY_TRANSMITTER_IMPACT, 'builtin'),
        source: null,
        notes,
        remoteKey: transmitterKey(be),
      }
    }
    case 'chunk_loader':
      return { axis: 'y', shaftFaces: ['down'], impact: resolved(CHUNK_LOADER_IMPACT, 'builtin'), source: null, notes } as const
    default:
      return null
  }
}

/** 物・液体の送信機なら、中身を共有する組（AD-ET-ITEM・AD-ET-FLUID） */
export function enderSharedStorage(state: BlockState, be: RawNbt | null) {
  if (state.id.path === 'item_transmitter') return { kind: 'item', key: transmitterKey(be) } as const
  if (state.id.path === 'fluid_transmitter') return { kind: 'fluid', key: transmitterKey(be) } as const
  return null
}

const NO_FACES: readonly Direction[] = []

/** ファンネル・管から見た形（AD-ET-PORTS）。物・液体の送信機は、どの面からも出し入れできる */
export function enderContact(state: BlockState) {
  const { path } = state.id
  return { items: path === 'item_transmitter', fluids: path === 'fluid_transmitter' ? DIRECTIONS : NO_FACES, solid: NO_FACES } as const
}

/** 設計図の外の送信機のことは分からないので、仮定に載せる（AD-ET-OUTSIDE） */
export const ENDER_OUTSIDE_NOTE = '送信機は、設計図の中の同じチャンネル・同じ合言葉のものとだけつながるとした。ワールドのほかの所に同じ組の送信機があれば、そこともつながる'

export const ENDER_TRANSMISSION_KINETICS = {
  namespace: 'createendertransmission',
  load: async () => ({ notes: [ENDER_OUTSIDE_NOTE] as readonly string[], block: enderKineticBlock, sharedStorage: enderSharedStorage, contact: enderContact }),
}
