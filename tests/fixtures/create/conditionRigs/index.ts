// ゲームの条件（#279〜#286、アドオンの #364）を MineCircuit で確かめる試験台。どれも Create Astral 向け。
import { BROKEN_LINK_RIGS } from './brokenLinks'
import { CREATE_ADDITION_RIGS } from './createAddition'
import { CREATE_ADDON_RIGS } from './createAddons'
import { ITEM_RECEIVE_RIGS } from './itemReceive'
import { FILTER_RIGS } from './filters'
import { ITEM_OUTPUT_RIGS } from './itemOutputs'
import { KINETIC_LINK_RIGS } from './kineticLinks'
import { JAM_FLUID_RIGS } from './jamsFluids'
import { KINETIC_REDSTONE_RIGS } from './kineticRedstone'
import { POWER_SOURCE_RIGS } from './powerSources'
import { PROCESSING_RIGS } from './processing'
import { ASSEMBLY_RIGS } from './assembly'
import { ARM_RIGS } from './arms'
import { BOILER_FLOW_RIGS } from './boilerFlow'
import { BREWING_RIGS } from './brewing'
import { BURNER_FUEL_RIGS } from './burnerFuel'
import { CONTAINER_RIGS } from './containers'
import { RECIPE_RIGS } from './recipes'
import { FAN_DROP_RIGS } from './fanDrops'
import { COMPOST_TUNNEL_RIGS } from './compostTunnels'
import { PACK_RECIPE_RIGS } from './packRecipes'
import { ITEM_DRAIN_RIGS } from './itemDrains'
import { STOPPED_RIGS } from './stopped'
import { VERSION_RULE_RIGS } from './versionRules'
import { SPOUT_LINE_RIGS } from './spoutLines'
import type { TestRig } from '../rigHelpers'

export const CONDITION_RIGS: readonly TestRig[] = [
  ...POWER_SOURCE_RIGS,
  ...ITEM_RECEIVE_RIGS,
  ...KINETIC_REDSTONE_RIGS,
  ...JAM_FLUID_RIGS,
  ...BROKEN_LINK_RIGS,
  ...CREATE_ADDITION_RIGS,
  ...CREATE_ADDON_RIGS,
  ...PROCESSING_RIGS,
  ...RECIPE_RIGS,
  ...PACK_RECIPE_RIGS,
  ...FAN_DROP_RIGS,
  ...COMPOST_TUNNEL_RIGS,
  ...CONTAINER_RIGS,
  ...SPOUT_LINE_RIGS,
  ...ASSEMBLY_RIGS,
  ...BREWING_RIGS,
  ...BOILER_FLOW_RIGS,
  ...ITEM_DRAIN_RIGS,
  ...BURNER_FUEL_RIGS,
  ...ARM_RIGS,
  ...ITEM_OUTPUT_RIGS,
  ...FILTER_RIGS,
  ...KINETIC_LINK_RIGS,
  ...STOPPED_RIGS,
  ...VERSION_RULE_RIGS,
]
