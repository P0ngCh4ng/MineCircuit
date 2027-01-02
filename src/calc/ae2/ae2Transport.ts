// Create に渡す、AE2 の物と液体の口の表（calc/modContact.ts。docs/design.md「アドオンの表」）と、計算しないブロックの表。

import type { BlockState } from '../../domain/blockState'
import { portTable, type ModPort } from '../modContact'
import type { UncalculatedTable } from '../uncalculated'

const stops = (what: string): ModPort => ({ items: true, unhandled: `${what}（AD-CONTACT）` })
const NETWORK = 'ネットワークに入る物・液体と、出てくる物・液体の流れ'

const PORTS: Readonly<Record<string, ModPort>> = {
  // 部品の口は、部品の種類と向きで決まる。ブロック状態からは分からない
  cable_bus: { ...stops('ケーブルに付けた部品（インターフェースなど）に入る物・液体の行き先'), fluids: true },
  interface: { ...stops(NETWORK), fluids: true },
  pattern_provider: { ...stops(NETWORK), fluids: true },
  condenser: { ...stops('物質凝縮器に入れた物・液体が消えること'), fluids: true },
  chest: stops(NETWORK),
  drive: stops('ドライブに入れたセルの行き先'),
  io_port: stops('入れたセルと、セルの中身の流れ'),
  spatial_io_port: stops('入れたセルの行き先'),
  charger: stops('充電器に入れた物と、充電した物の流れ'),
  inscriber: { ...stops('刻印機に入れた物と、できた物の流れ'), solid: true },
  molecular_assembler: stops('分子組立機に入れた物と、できた物の流れ'),
  vibration_chamber: stops('発電室に入れた燃料の行き先'),
  quantum_link: stops('入れた量子もつれの特異点の行き先'),
  wireless_access_point: stops('入れた無線ブースターの行き先'),
  debug_item_gen: stops('開発用のブロックの動き'),
  sky_stone_chest: { items: true },
  smooth_sky_stone_chest: { items: true },
  sky_stone_tank: { fluids: true },
}

/** 塗料。15 では置き換えられない。向きをブロック状態で持つのは 15 だけ */
const paint = (state: BlockState): ModPort => (state.properties.facing === undefined ? { replaceable: true } : {})

export const AE2_TRANSPORT = portTable('ae2', (state: BlockState) => (state.id.path === 'paint' ? paint(state) : (PORTS[state.id.path] ?? null)))

export const AE2_UNCALCULATED: UncalculatedTable = {
  namespace: 'ae2',
  blocks: [
    { names: /^condenser$/, reason: '入れた物を消して、物質の玉や特異点を作る動き' },
    { names: /^light_detector$/, reason: '明かりを赤石の信号にする動き' },
    { names: /^crank$/, reason: 'クランクを手で回して、充電器と刻印機に電力を送る動き' },
    { names: /^debug_/, reason: '開発用のブロックの動き' },
  ],
}
