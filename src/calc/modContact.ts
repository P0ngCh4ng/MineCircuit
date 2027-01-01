// Mod のブロックを、ファンネル・ホッパー・管から見た形にする（calc/create/createAddons.ts の CreateAddonContact と同じ形）。
// Mod ごとの表（calc/<Mod>/）が、物と液体の口があるブロックだけを書けば、残りは「口がない」と答える。

import type { BlockState } from '../domain/blockState'
import { DIRECTIONS, type Direction } from '../domain/direction'

/** 表に書く 1 つ分。書かないものは「ない」 */
export interface ModPort {
  readonly items?: boolean
  /** 液体の口。true はどの面からも */
  readonly fluids?: boolean | readonly Direction[]
  /** 当たり判定がすき間なく覆う面。水浸しにできるブロックだけ書く。true はどの面も */
  readonly solid?: boolean | readonly Direction[]
  /** 計算で扱わない動き */
  readonly unhandled?: string
  /** 扱わない動きがあっても、入った物をそのまま持つか */
  readonly keepsItems?: boolean
  /** 液体のブロックなら、その液体の ID */
  readonly fluidBlock?: string
  /** 草など、置き換えられるブロックか */
  readonly replaceable?: boolean
}

const NONE: readonly Direction[] = []
const faces = (v: boolean | readonly Direction[] | undefined): readonly Direction[] => (v === true ? DIRECTIONS : v || NONE)

/** 名前から形が決まるブロック。Create の計算が、本体のブロックと同じに面の固さを決める */
const SHAPED = /_(slab|stairs?|trapdoor)$/

/** port（なければ null）のブロックの答え。ハーフブロック・階段・トラップドアは null（Create の計算が形を決める） */
export function modContact(state: BlockState, port: ModPort | null) {
  if (!port && SHAPED.test(state.id.path)) return null
  const { items = false, fluids, solid, ...rest } = port ?? {}
  return { items, fluids: faces(fluids), solid: faces(solid), ...rest }
}

/** 回るブロックのない Mod の表 */
export function portTable(namespace: string, portOf: (state: BlockState) => ModPort | null) {
  return {
    namespace,
    passive: true,
    load: () => Promise.resolve({ notes: [] as readonly string[], block: () => null, contact: (state: BlockState) => modContact(state, portOf(state)) }),
  } as const
}
