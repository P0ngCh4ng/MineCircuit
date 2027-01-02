// Create に渡す、GregTech の物と液体の口の表（calc/modContact.ts。docs/design.md「アドオンの表」）と、計算しないブロックの表。

import type { BlockState } from '../../domain/blockState'
import { DIRECTIONS } from '../../domain/direction'
import { portTable, type ModPort } from '../modContact'
import type { UncalculatedTable } from '../uncalculated'
import { GT_NAMESPACE, gtBlockOf } from './gtBlocks'

/** 置いてある液体 */
const FLUIDS = /^(creosote|natural_gas|oil(_heavy|_light|_medium)?)$/
/** 前面のほかの 5 面に口のある入れ物 */
const CHEST = /^(creative|.+_(super|quantum))_chest$/
const TANK = /^(creative|.+_(super|quantum))_tank$/
/** 物の口だけがあるもの */
const ITEMS = /(_(data_access_hatch|crate|block_breaker|fisher|(in|out)put_bus|item_collector|item_passthrough_hatch|rotor_holder)|^(data_access_hatch|(configurable_)?maintenance_hatch|object_holder))$/
/** 液体の口だけがあるもの */
const LIQUIDS = /(^(?!primitive).+_(drum|tank_valve|pump)|_steam_(liquid|solar)_boiler)$/
/** 物と液体の口があるもの（1 ブロックの機械のほか） */
const BOTH = /^(coke_oven(_hatch)?|primitive_blast_furnace|(pump|reservoir|steam_input)_hatch|[lh]p_steam_(?!liquid_boiler|solar_boiler).+|(?!steam_).+_(buffer|miner|fluid_passthrough_hatch|(in|out)put_hatch(_[49]x)?|dual_(in|out)put_hatch))$/
/** 名前は似ているが、口のないもの */
const NONE = /_(energy|substation)_|computation|_large_miner$|_bedrock_ore_miner$|^data_(receiver|transmitter)_hatch$/

const STORES = /(_(crate|drum|super_chest|quantum_chest|super_tank|quantum_tank))$/
const UNHANDLED = 'GregTech の機械と口に入れた物の行き先と、できた物の流れ。自動の搬出とカバーの設定で決まる（GT-PORTS）'

function portOf(state: BlockState): ModPort | null {
  const { path } = state.id
  if (FLUIDS.test(path)) return { fluidBlock: state.id.toString() }
  if (path === 'rubber_leaves') return { solid: true }
  const unhandled = STORES.test(path) ? {} : { unhandled: UNHANDLED }
  if (CHEST.test(path)) return { items: true, unhandled: UNHANDLED }
  if (TANK.test(path)) return { fluids: DIRECTIONS.filter((d) => d !== state.properties.facing) }
  const block = gtBlockOf(state.id)
  // 蒸気の機械の口は、名前の決まりで下の表に入る
  const kind = block?.kind === 'steam' || block?.kind === 'boiler' || block?.kind === 'drum' ? undefined : block?.kind
  if (kind === 'machine' || kind === 'generator') return { items: true, fluids: true, unhandled: UNHANDLED }
  if (NONE.test(path) || kind) return null
  if (ITEMS.test(path)) return { items: true, ...unhandled }
  if (LIQUIDS.test(path)) return { fluids: true }
  return BOTH.test(path) ? { items: true, fluids: true, unhandled: UNHANDLED } : null
}

export const GREGTECH_TRANSPORT = portTable(GT_NAMESPACE, portOf)

const SHAPED = '組み立てる形の機械の動き。電気・物・液体の口と、中の機械も計算しない'

export const GREGTECH_UNCALCULATED: UncalculatedTable = {
  namespace: GT_NAMESPACE,
  blocks: [
    { names: /^(tiny|small|normal|large|huge|quadruple|nonuple)_duct_pipe$|^(normal)_(laser|optical)_pipe$/, reason: '気体の排出・レーザー・計算のデータを運ぶ管' },
    { names: /_item_pipe$|^long_distance_/, reason: '物の管と、長い距離の管の流れる量' },
    { names: /^[lh]p_steam_miner$/, reason: '蒸気の採掘機の、仕事の速さと使う蒸気' },
    { names: /_energy_converter$/, reason: 'FE と EU を変える機械' },
    { names: /_(block_breaker|fisher|item_collector|miner|bedrock_ore_miner|fluid_drilling_rig|world_accelerator|pump)$/, reason: 'この機械の仕事の速さと、使う電気' },
    { names: /_super_(chest|tank)$|_quantum_(chest|tank)$|_buffer$|^creative_(chest|tank)$/, reason: '自動の搬出で、隣へ物と液体を出す動き' },
    { names: /_(hatch|bus|rotor_holder|component|valve)(_\d+[xa])?$|^(object_holder|creative_computation_provider|network_switch|data_bank|monitor|(advanced|central)_monitor)$/, reason: SHAPED },
    {
      names:
        /^(active_transformer|alloy_blast_smelter|assembly_line|charcoal_pile_igniter|cleanroom|coke_oven|cracker|distillation_tower|electric_blast_furnace|high_performance_computation_array|implosion_compressor|multi_smelter|power_substation|primitive_(blast_furnace|pump)|pyrolyse_oven|research_station|steam_(grinder|oven)|vacuum_freezer|(extreme|large)_combustion_engine|mega_.+|large_.+|.+_(large_boiler|large_turbine|multiblock_tank|fusion_reactor))$/,
      reason: SHAPED,
    },
  ],
}
