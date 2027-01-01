// Create に渡す、TechReborn の物と液体の口の表（calc/modContact.ts。docs/design.md「アドオンの表」）と、計算しないブロックの表。

import type { BlockState } from '../../domain/blockState'
import { portTable, type ModPort } from '../modContact'
import type { UncalculatedTable } from '../uncalculated'

/** 物の枠がない機械。口はあるが、物は入らない */
const NO_SLOTS = /^(.+_solar_panel|(ev|hv|mv|lv)_transformer|lamp_(incandescent|led)|chunk_loader|drain|lightning_rod|lsu_storage|player_detector|resin_basin|water_mill|wind_mill)$/
/** タンクのある機械。液体はどの面からも出し入れする */
const TANKS = /^(.+_tank_unit|(diesel|plasma|semi_fluid|thermal)_generator|gas_turbine|drain|fluid_replicator|industrial_(grinder|sawmill))$/
/** 物も液体も出し入れしないブロック（電線・機械の枠・警報器） */
const CLOSED = /^(.+_cable|.+_machine_casing|alarm)$/
/** 液体のブロック */
const FLUIDS =
  /^(beryllium|biofuel|calcium|calcium_carbonate|carbon|carbon_fiber|chlorite|compressed_air|deuterium|diesel|electrolyzed_water|glyceryl|helium|helium3|heliumplasma|hydrogen|lithium|mercury|methane|nitro_carbon|nitro_diesel|nitrocoal_fuel|nitrofuel|nitrogen|nitrogen_dioxide|oil|potassium|silicon|sodium|sodium_persulfate|sodium_sulfide|sulfur|sulfuric_acid|tritium|wolframium)$/
/** 生データを持つ、物の枠のあるブロック */
const SLOTS =
  /^(.+_(su|tank_unit|storage_unit|generator|furnace|centrifuge|electrolyzer|grinder|sawmill|compressor|reactor|machine|table)|charge_o_mat|gas_turbine|block_(breaker|placer)|distillation_tower|dragon_egg_syphon|extractor|fluid_replicator|fusion_control_computer|greenhouse_controller|matter_fabricator|recycler|scrapboxinator|alloy_smelter|storage_buffer|vacuum_freezer|wire_mill|compressor|grinder)$/

function portOf(state: BlockState): ModPort | null {
  const { path } = state.id
  if (FLUIDS.test(path)) return { fluidBlock: state.id.toString() }
  // おおいの付いた電線だけが、面をすき間なく覆う
  if (CLOSED.test(path)) return { solid: state.properties.covered === 'true' }
  const fluids = TANKS.test(path)
  if (NO_SLOTS.test(path)) return { fluids }
  return SLOTS.test(path) ? { items: true, fluids, unhandled: 'TechReborn の機械と入れ物に入れた物の行き先と、できた物の流れ。どの面から入るかは、機械の設定で決まる（AD-CONTACT）' } : null
}

export const TECHREBORN_TRANSPORT = portTable('techreborn', portOf)

export const TECHREBORN_UNCALCULATED: UncalculatedTable = {
  namespace: 'techreborn',
  blocks: [
    { names: /^iron_(alloy_)?furnace$/, reason: '燃料で物を焼く動き（電気を使わない）' },
    { names: /^drain$/, reason: '上の液体を取り込む動き' },
    { names: /^resin_basin$/, reason: '木から樹脂を取る動き' },
    { names: /^chunk_loader$/, reason: 'チャンクを読み込ませておく動き' },
    { names: /^alarm$/, reason: '赤石の信号で音を鳴らす動き' },
  ],
}
