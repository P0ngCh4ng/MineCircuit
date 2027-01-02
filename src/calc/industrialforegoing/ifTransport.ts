// Create に渡す、Industrial Foregoing の物と液体の口の表（calc/modContact.ts。docs/design.md「アドオンの表」）。

import { portTable } from '../modContact'
import type { UncalculatedTable } from '../uncalculated'
import { IF_NAMESPACE, ifBlock, isLiquid, mycelialOf, REACTOR_ID } from './ifBlocks'
import { isWet } from './ifFuels'

const UNHANDLED = 'Industrial Foregoing のブロックに入れた物の行き先と、できた物の流れ（IF-PORTS）'
/** 物の枠のない機械。アドオンの枠には、ホッパーなどから入らない */
const NO_ITEMS: readonly string[] = ['water_condensator', 'fluid_extractor', 'laser_drill', 'stasis_chamber', 'fluid_collector', 'fluid_placer', 'sewer', 'animal_baby_separator', 'mob_slaughter_factory', 'mechanical_dirt', 'biofuel_generator']
const NO_FLUIDS: readonly string[] = ['dye_mixer', 'enchantment_sorter', 'marine_fisher', 'laser_drill', 'block_breaker', 'block_placer', 'stasis_chamber', 'simulated_hydroponic_bed', 'plant_sower', 'plant_fertilizer', 'animal_baby_separator', 'animal_feeder', 'wither_builder', 'pitiful_generator', 'ore_laser_base', 'infinity_charger']

export const INDUSTRIAL_FOREGOING_TRANSPORT = portTable(IF_NAMESPACE, (state) => {
  const path = state.id.path
  if (isLiquid(path)) return { fluidBlock: state.id.toString(), replaceable: true }
  // 物は上に載せて運ぶ。入れ物ではない
  if (path === 'conveyor') return { solid: ['down'] }
  if (path.endsWith('_black_hole_unit')) return { items: true, unhandled: UNHANDLED }
  if (path.endsWith('_black_hole_tank')) return { fluids: true, unhandled: UNHANDLED }
  if (path === 'black_hole_controller') return { items: true, fluids: true, unhandled: UNHANDLED }
  const id = ifBlock(state)
  if (!id || id === REACTOR_ID) return null
  const type = mycelialOf(id)
  return { items: !NO_ITEMS.includes(id), fluids: type ? isWet(type) : !NO_FLUIDS.includes(id), unhandled: UNHANDLED }
})

/** 計算しないブロック（docs/industrial-foregoing.md「まだ計算しないもの」） */
export const INDUSTRIAL_FOREGOING_UNCALCULATED: UncalculatedTable = {
  namespace: IF_NAMESPACE,
  blocks: [
    { names: /^(conveyor|transporter)$/, reason: '物と液体を運ぶ先と速さ' },
    { names: /^black_hole_controller$|_black_hole_(unit|tank)$/, reason: '中の物と液体の出入り' },
    { names: /^mob_detector$/, reason: '動物の数で出す赤石の信号' },
  ],
}
