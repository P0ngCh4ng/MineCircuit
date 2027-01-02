// Create: Connected の物と液体のブロック（docs/create-connected.md の AD-CN-CHUTE・AD-VAULT・AD-PASSTHROUGH・AD-TANK）。
// 流れの計算は Create の側にある。ここでは、どの規則に当てはまるかと数値だけを返す。

import { BlockState } from '../../domain/blockState'
import { transformDirection, type BlockTransform } from '../../domain/blockTransform'
import { isDirection, type Direction } from '../../domain/direction'
import type { NbtTag, RawNbt } from '../../domain/nbt'
import { ResourceLocation } from '../../domain/resourceLocation'
import type { BlockEntityTransform } from '../../edit/regionTransform'
import { nbtBoolean, nbtNumber } from '../nbtValues'
import type { ConnectedConfig } from './ccConfig'

/** 同じ動きをする Create のブロック */
const SAME_AS: Readonly<Record<string, string>> = {
  brass_chute: 'create:chute',
  fluid_vessel: 'create:fluid_tank',
  creative_fluid_vessel: 'create:creative_fluid_tank',
}
/** 真鍮のシュートが 1 回に取り出す数（AD-CN-CHUTE） */
const BRASS_CHUTE_AMOUNT = 64
/** フィルターの `Side` の番号 */
const SIDES: readonly Direction[] = ['down', 'up', 'north', 'south', 'west', 'east']
const ENDS = { x: ['west', 'east'], y: ['down', 'up'], z: ['north', 'south'] } as const

export function connectedAsCreate(state: BlockState): BlockState | null {
  const same = SAME_AS[state.id.path]
  return same === undefined ? null : new BlockState(ResourceLocation.parse(same), state.properties)
}

export const connectedChuteAmount = (state: BlockState): number | null => (state.id.path === 'brass_chute' ? BRASS_CHUTE_AMOUNT : null)

export const connectedVaultAxis = (state: BlockState): 'y' | null => (state.id.path === 'item_silo' ? 'y' : null)

/** 通り抜けの隣。橋は、負の側（西・下・北）の入れ物から先に入る */
function openings(state: BlockState, be: RawNbt | null): { name: string; openings: readonly { readonly dir: Direction; readonly filter: RawNbt | null }[] } | null {
  const { target, facing, axis } = state.properties
  if (state.id.path === 'inventory_access_port') {
    const dir = target === 'floor' ? 'down' : target === 'ceiling' ? 'up' : facing
    return dir !== undefined && isDirection(dir) ? { name: '入れ物の接続口', openings: [{ dir, filter: null }] } : null
  }
  if (state.id.path !== 'inventory_bridge' || (axis !== 'x' && axis !== 'y' && axis !== 'z')) return null
  return { name: '入れ物の橋', openings: ENDS[axis].map((dir) => ({ dir, filter: filterOf(be, dir) })) }
}

function filterOf(be: RawNbt | null, side: Direction): RawNbt | null {
  const list = be?.value.get('Filters')
  if (list?.type !== 'list') return null
  for (const f of list.value) if (f.type === 'compound' && SIDES[nbtNumber(f, 'Side') ?? 0] === side) return f
  return null
}

export function connectedPassThrough(state: BlockState, be: RawNbt | null) {
  const through = openings(state, be)
  return through && { ...through, powered: be === null ? null : (nbtBoolean(be, 'Powered') ?? false) }
}

export function connectedTank(state: BlockState, config: ConnectedConfig) {
  const { path } = state.id
  if (path !== 'fluid_vessel' && path !== 'creative_fluid_vessel') return null
  const axis: 'x' | 'z' = state.properties.axis === 'z' ? 'z' : 'x'
  return {
    axis,
    creative: path === 'creative_fluid_vessel',
    heat: config.vesselHeat.value,
    stress: config.vesselStress.value,
    maxLevel: config.vesselMaxLevel.value,
  }
}

/** 範囲を回す・反転するとき、入れ物の橋のフィルターを、面と一緒に移す（AD-CN-TRANSFORM）。変えるものがなければ null */
export function transformConnectedBlockEntity(state: BlockState, be: RawNbt, t: BlockTransform): BlockEntityTransform | null {
  const list = be.value.get('Filters')
  if (state.id.path !== 'inventory_bridge' || list?.type !== 'list') return null
  const move = (f: NbtTag): NbtTag => {
    const side = f.type === 'compound' ? SIDES[nbtNumber(f, 'Side') ?? 0] : undefined
    if (f.type !== 'compound' || side === undefined) return f
    return { type: 'compound', value: new Map(f.value).set('Side', { type: 'int', value: SIDES.indexOf(transformDirection(t, side)) }) }
  }
  return { nbt: { type: 'compound', value: new Map(be.value).set('Filters', { ...list, value: list.value.map(move) } as NbtTag) }, unresolved: false }
}
