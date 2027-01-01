// Create に渡す、Yttr の物の口の表（calc/create/createAddons.ts の CreateKineticAddon と同じ形。docs/design.md「アドオンの表」）。
// 回るブロックはない。シュート・浮上室・DSU は、入れた物の行き先を答える（YT-PORTS）。

import type { Blueprint } from '../../domain/blueprint'
import type { BlockState } from '../../domain/blockState'
import type { Direction } from '../../domain/direction'
import type { Vec3 } from '../../domain/vec3'
import type { CalcModpack } from '../calcPlugin'
import { modContact } from '../modContact'
import type { UncalculatedTable } from '../uncalculated'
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
  void_filter: '虚無のろ過器からの取り出し（YT-VOID-FILTER）',
  replicator: '複製機に入れた物の行き先',
  suit_station: 'スーツの充電台に入れた物の行き先',
  screeper_nest: '巣に入れた物の行き先',
}

/** 置き換えられるブロック */
const REPLACEABLE = /^((ir_)?lazor_beam|(permanent|temporary)_light_(air|water)|transfungus_spores|wasteland_grass)$/
/** 水浸しにできるブロックの、当たり判定がすき間なく覆う面 */
const TOP = new Set(['clamber_block', 'soul_clamber_block', 'inred_scaffold', 'table', 'skeletal_sorter'])
const FULL = new Set(['cleaved_block', 'squeeze_leaves', 'squeezed_leaves', 'squeeze_log', 'stripped_squeeze_log'])

/** 物の口がないブロック（ランプ・InRed・仕分け屋など、生データがあっても入れ物でないものも） */
function plain(state: BlockState) {
  const { path } = state.id
  if (path === 'void') return modContact(state, { fluidBlock: state.id.toString() })
  if (REPLACEABLE.test(path)) return modContact(state, { replaceable: true })
  if (TOP.has(path)) return modContact(state, { solid: ['up'] })
  return modContact(state, FULL.has(path) ? { solid: true } : null)
}

function contact(state: BlockState) {
  const path = state.id.path
  if (['chute', 'levitation_chamber', 'dsu', 'ssd', 'project_table', 'dyed_project_table', 'void_cauldron'].includes(path)) return shape
  if (Object.hasOwn(UNHANDLED, path)) return { ...shape, unhandled: UNHANDLED[path]! }
  return plain(state)
}

function route(bp: Blueprint, pos: Vec3) {
  const state = bp.get(pos)!
  const id = state.id.toString()
  if (id === DSU) return { outlets: dsuCells(dsuOrigin(pos, state)), refused: 'DSU には、手でしか物を入れられない（YT-DSU）', notes: NO_NOTES }
  if (id === 'yttr:void_cauldron') return { outlets: [], notes: ['虚無の大釜に入った物は消える（YT-VOID-CAULDRON）'] }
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

export const YTTR_UNCALCULATED: UncalculatedTable = {
  namespace: 'yttr',
  blocks: [
    { names: /^inred_/, reason: 'InRed の信号（保存された状態のまま使う）' },
    { names: /^((ir_)?lazor_(beam|emitter)|lamp|cage_lamp|fixture|panel|power_meter)$/, reason: 'レーザー・ランプ・計器の動き' },
    { names: /^polished_scorched_obsidian_holster_alive$/, reason: 'このブロックの動きは調べていない' },
    { names: /^mag(tank|tube)/, reason: '磁力のタンクと管の、液体の流れ' },
    { names: /^(replicator|suit_station|screeper_nest|void_geyser)$/, reason: '物を複製する・スーツを充電する・生き物を出す・虚無の液体を吹き出す動き' },
  ],
}
