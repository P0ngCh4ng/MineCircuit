// Create に渡す、Yttr の物の口の表（calc/create/createAddons.ts の CreateKineticAddon と同じ形。docs/design.md「アドオンの表」）。
// 回るブロックはない。シュート・浮上室・DSU は、入れた物の行き先を答える（YT-PORTS）。

import type { Blueprint } from '../../domain/blueprint'
import type { BlockState } from '../../domain/blockState'
import type { Direction } from '../../domain/direction'
import type { Vec3 } from '../../domain/vec3'
import type { CalcModpack } from '../calcPlugin'
import { CHUTE, chuteDirection, chuteEnd, DSU, dsuCells, dsuOrigin, LEVITATION } from './ytBlocks'

const NONE: readonly Direction[] = []
const shape = { items: true, fluids: NONE, solid: NONE } as const
const NO_NOTES: readonly string[] = []

/** 物の流れを計算していないブロックと、その動き */
const UNHANDLED: Readonly<Record<string, string>> = {
  centrifuge: '遠心分離機に入れた物の行き先と、できた物の流れ。上から入れた物は材料、横から入れた物は燃料になり、できた物は下から取り出せる（YT-CENTRIFUGE-SIDES）',
  can_filler: '充填機に入れた物の行き先と、できた缶の流れ（YT-FILLER-SIDES）',
  aware_hopper: '意識のあるホッパーが、入れた物を作業台のレシピで変えて送る流れ（YT-AWARE）',
  flopper: '横のホッパーが、向いている側から吸い込み、下へ送る流れ（YT-FLOPPER）',
  dopper: '両向きのホッパーが、向いている側と反対側へ代わる代わる送る流れ（YT-DOPPER）',
  void_cauldron: '虚無の大釜に入れた物が消えること（YT-VOID-CAULDRON）',
  void_filter: '虚無のろ過器からの取り出し（YT-VOID-FILTER）',
}

/** 動きを計算していない入れ物。ふつうの入れ物とみなす */
const OTHER_INVENTORIES = new Set(['replicator', 'suit_station', 'screeper_nest'])

function contact(state: BlockState) {
  const path = state.id.path
  if (['chute', 'levitation_chamber', 'dsu', 'ssd', 'project_table'].includes(path)) return shape
  if (Object.hasOwn(UNHANDLED, path)) return { ...shape, unhandled: UNHANDLED[path]! }
  // ランプ・InRed・仕分け屋などは、生データがあっても入れ物ではない
  return OTHER_INVENTORIES.has(path) ? null : { ...shape, items: false }
}

function route(bp: Blueprint, pos: Vec3) {
  const state = bp.get(pos)!
  const id = state.id.toString()
  if (id === DSU) return { outlets: dsuCells(dsuOrigin(pos, state)), refused: 'DSU には、手でしか物を入れられない（YT-DSU）', notes: NO_NOTES }
  if (id !== CHUTE && id !== LEVITATION) return null
  const dir = id === LEVITATION ? 'up' : chuteDirection(state)
  const end = dir && chuteEnd(bp, pos, dir)
  if (id === CHUTE && dir === 'up') return { outlets: [], refused: '上へ運ぶシュートには、浮上室からしか物が入らない（YT-CHUTE-MODE）', notes: NO_NOTES }
  if (!end || end.kind === 'blocked') return { outlets: [], refused: 'シュートの先が詰まっているので、物が入らない（YT-CHUTE-PATH）', notes: NO_NOTES }
  if (end.kind === 'drop') return { outlets: [], notes: [`シュートから外へ出た物（${end.pos.join(', ')}）の行き先は計算していない`] }
  return { outlets: [], movesTo: end.pos, notes: NO_NOTES }
}

export const YTTR_TRANSPORT = {
  namespace: 'yttr',
  passive: true,
  load: (_pack: CalcModpack | null, bp: Blueprint) =>
    Promise.resolve({ notes: NO_NOTES, block: () => null, contact, itemRoute: (pos: Vec3) => route(bp, pos) }),
} as const
