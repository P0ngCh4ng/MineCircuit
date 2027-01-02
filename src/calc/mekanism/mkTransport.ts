// Create に渡す、Mekanism の物と液体の口の表（calc/modContact.ts。docs/design.md「アドオンの表」）と、計算しないブロックの表。

import type { BlockState } from '../../domain/blockState'
import { DIRECTIONS, type Direction } from '../../domain/direction'
import { portTable, type ModPort } from '../modContact'
import type { UncalculatedTable } from '../uncalculated'
import { CUBES, GENERATORS, MK_NAMESPACE, MKG_NAMESPACE, OTHER_MACHINES, PROCESS_MACHINES } from './mkBlocks'
import { directionOf } from './mkDevices'

/** 液体のブロック */
const FLUIDS = /^(brine|chlorine|ethene|heavy_water|hydrofluoric_acid|hydrogen|hydrogen_chloride|lithium|nutritional_paste|oxygen|sodium|steam|sulfur_dioxide|sulfur_trioxide|sulfuric_acid|superheated_sodium|uranium_hexafluoride|uranium_oxide|bioethanol|deuterium|fusion_fuel|tritium)$/
/** 物の口があっても、置いただけでは物の出し入れが決まらないブロック */
const ITEMS = /^(.+_(bin|chemical_tank|fluid_tank|logistical_transporter)|(diversion|restrictive)_transporter|fuelwood_heater|laser_tractor_beam|logistical_sorter|oredictionificator|personal_(barrel|chest)|qio_drive_array|solar_neutron_activator)$/
/** 電気で動くが、物の口のない機械 */
const NO_ITEMS = ['chargepad', 'digital_miner', 'laser']
const ALL_FLUID = /^(.+_(fluid_tank|mechanical_pipe)|chemical_washer|electrolytic_separator|pressurized_reaction_chamber|rotary_condensentrator)$/
const UNHANDLED = 'Mekanism の機械と入れ物に入れた物の行き先と、できた物の流れ。どの面から出入りするかは、機械の面の設定で決まる（MK-PORTS）'

function fluidFaces(state: BlockState): boolean | readonly Direction[] {
  const { path } = state.id
  const facing = state.properties.facing as Direction
  if (path === 'electric_pump' || path === 'fluidic_plenisher') return ['up']
  if (path === 'nutritional_liquifier') return [directionOf('right', facing)]
  if (path === 'bio_generator' || path === 'heat_generator') return DIRECTIONS.filter((d) => d !== facing)
  return ALL_FLUID.test(path)
}

function portOf(state: BlockState): ModPort | null {
  const { path } = state.id
  if (FLUIDS.test(path)) return { fluidBlock: state.id.toString() }
  const powered = [GENERATORS, CUBES, PROCESS_MACHINES, OTHER_MACHINES].some((t) => path in t) && !NO_ITEMS.includes(path)
  const items = powered || ITEMS.test(path)
  const fluids = fluidFaces(state)
  return items || fluids !== false ? { fluids, ...(items ? { items: true, unhandled: UNHANDLED } : {}) } : null
}

export const MEKANISM_TRANSPORT = portTable(MK_NAMESPACE, portOf)
export const MEKANISM_GENERATORS_TRANSPORT = portTable(MKG_NAMESPACE, portOf)

const SHAPED = '組み立てる形の機械（誘導マトリクス・ボイラー・蒸発塔・SPS など）の動き'

export const MEKANISM_UNCALCULATED: UncalculatedTable = {
  namespace: MK_NAMESPACE,
  blocks: [
    { names: /^(.+_logistical_transporter|(diversion|restrictive)_transporter|logistical_sorter)$/, reason: '物を運ぶ管の動き' },
    { names: /_mechanical_pipe$/, reason: '液体を運ぶ管の動き' },
    { names: /_pressurized_tube$/, reason: '気体を運ぶ管の動き' },
    { names: /_thermodynamic_conductor$/, reason: '熱を運ぶ動き' },
    { names: /_(bin|chemical_tank|fluid_tank)$/, reason: '入れ物からの自動の出し入れ' },
    { names: /^(fuelwood_heater|resistive_heater)$/, reason: '作る熱の量' },
    { names: /^(boiler|dynamic|induction|sps|supercharged|superheating|thermal_evaporation)_|_induction_(cell|provider)$|^(pressure_disperser|structural_glass)$/, reason: SHAPED },
    { names: /^qio_/, reason: 'QIO の物の出し入れ' },
    { names: /^laser(_amplifier|_tractor_beam)?$/, reason: 'レーザーの届く所と、受けた電気' },
    { names: /^(digital_miner|electric_pump|fluidic_plenisher|formulaic_assemblicator|oredictionificator|quantum_entangloporter|teleporter|dimensional_stabilizer)$/, reason: 'この機械の仕事の速さ' },
    { names: /^(antiprotonic|chemical_(crystallizer|dissolution|infuser|oxidizer|washer)|electrolytic|isotopic|nutritional_liq|painting|pigment|pressurized_reaction|rotary|solar_neutron)/, reason: '気体・液体を使うレシピの速さ' },
    { names: /^radioactive_waste_barrel$/, reason: '放射性の廃棄物が減る速さ' },
    { names: /^(chargepad|modification_station|seismic_vibrator)$/, reason: '人が使うときの動き' },
    { names: /^industrial_alarm$/, reason: '赤石の信号で音を鳴らす動き' },
  ],
}

export const MEKANISM_GENERATORS_UNCALCULATED: UncalculatedTable = {
  namespace: MKG_NAMESPACE,
  blocks: [{ names: /^(fission|fusion_reactor|turbine|control_rod|electromagnetic_coil|laser_focus|reactor_glass|rotational|saturating)/, reason: '組み立てる形の発電機（核分裂炉・核融合炉・蒸気タービン）の動き' }],
}
