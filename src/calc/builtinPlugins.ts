// アプリに入れる計算プラグインの一覧。計算の Worker（workers/calcWorker.ts）がこれを使う。
// プラグインは関数を持つので Worker へ送れない。Worker の中でこの一覧から作る。
// Mod の場所どうしは互いに import しないので、アドオンの表（docs/design.md「アドオンの表」）もここでつなぐ。

import { ae2Plugin } from './ae2/ae2Plugin'
import { AE2_TRANSPORT, AE2_UNCALCULATED } from './ae2/ae2Transport'
import { astralAdditionsPlugin } from './astraladditions/aaPlugin'
import { ASTRAL_ADDITIONS_TRANSPORT, ASTRAL_ADDITIONS_UNCALCULATED, SHIMMER_TRANSPORT } from './astraladditions/aaTransport'
import type { CalcPlugin } from './calcPlugin'
import { adAstraPlugin } from './adastra/asPlugin'
import { AD_ASTRA_TRANSPORT, AD_ASTRA_UNCALCULATED } from './adastra/asTransport'
import { astralGeneratorsPlugin } from './astralgenerators/agPlugin'
import { ASTRAL_GENERATORS_TRANSPORT, ASTRAL_GENERATORS_UNCALCULATED } from './astralgenerators/agTransport'
import { cobbleGenPlugin } from './cobblegen/cgPlugin'
import { containersPlugin } from './containers/ctPlugin'
import { COMPUTERCRAFT_TRANSPORT, COMPUTERCRAFT_UNCALCULATED, LOOTR_TRANSPORT, PACKAGES_TRANSPORT, PROJECT_TABLE_TRANSPORT, REINFORCED_CHESTS_TRANSPORT, TRASH_CANS_TRANSPORT } from './containers/ctTransport'
import { cookingForBlockheadsPlugin } from './cookingforblockheads/cbPlugin'
import { COOKING_FOR_BLOCKHEADS_TRANSPORT } from './cookingforblockheads/cbTransport'
import { vineryPlugin } from './vinery/vnPlugin'
import { VINERY_TRANSPORT, VINERY_UNCALCULATED } from './vinery/vnTransport'
import { COPYCATS_KINETICS } from './copycats/copycatsKinetics'
import { createStressPlugin } from './create/createStressPlugin'
import { CREATE_ADDITION_KINETICS } from './createaddition/createAdditionKinetics'
import { createAdditionPowerPlugin } from './createaddition/createAdditionPowerPlugin'
import { BIG_CANNONS_KINETICS } from './createbigcannons/bigCannonsKinetics'
import { customMachineryPlugin } from './custommachinery/customMachineryPlugin'
import { CREATE_CONNECTED_KINETICS } from './createconnected/ccKinetics'
import { CUSTOM_MACHINERY_KINETICS } from './custommachinery/machineKinetics'
import { EXTRUDER_KINETICS } from './createextruder/exKinetics'
import { extruderPlugin } from './createextruder/exPlugin'
import { ENDER_TRANSMISSION_KINETICS } from './createendertransmission/enderTransmissionKinetics'
import { ESTROGEN_KINETICS } from './estrogen/estrogenKinetics'
import { extendedDrawersPlugin } from './extendeddrawers/edPlugin'
import { EXTENDED_DRAWERS_TRANSPORT } from './extendeddrawers/edTransport'
import { extractinatorPlugin } from './extractinator/exPlugin'
import { EXTRACTINATOR_TRANSPORT } from './extractinator/exTransport'
import { farmersDelightPlugin } from './farmersdelight/fdPlugin'
import { FARMERS_DELIGHT_TRANSPORT, FARMERS_DELIGHT_UNCALCULATED } from './farmersdelight/fdTransport'
import { gregtechPlugin } from './gregtech/gtPlugin'
import { GREGTECH_TRANSPORT, GREGTECH_UNCALCULATED } from './gregtech/gtTransport'
import { hephaestusPlugin } from './hephaestus/hpPlugin'
import { HEPHAESTUS_TRANSPORT, HEPHAESTUS_UNCALCULATED } from './hephaestus/hpTransport'
import { mekanismPlugin } from './mekanism/mkPlugin'
import { MEKANISM_GENERATORS_TRANSPORT, MEKANISM_TRANSPORT, MEKANISM_UNCALCULATED } from './mekanism/mkTransport'
import { PluginRegistry } from './pluginRegistry'
import { powahPlugin } from './powah/pwPlugin'
import { POWAH_TRANSPORT } from './powah/pwTransport'
import { industrialForegoingPlugin } from './industrialforegoing/ifPlugin'
import { INDUSTRIAL_FOREGOING_TRANSPORT, INDUSTRIAL_FOREGOING_UNCALCULATED } from './industrialforegoing/ifTransport'
import { techRebornPlugin } from './techreborn/trPlugin'
import { TECHREBORN_TRANSPORT, TECHREBORN_UNCALCULATED } from './techreborn/trTransport'
import { uncalculatedPlugin } from './uncalculated'
import { yttrPlugin } from './yttr/ytPlugin'
import { YTTR_TRANSPORT, YTTR_UNCALCULATED } from './yttr/ytTransport'

/** Create の計算に渡す、アドオンと、物・液体の口の表 */
export const CREATE_TABLES = [CREATE_ADDITION_KINETICS, COPYCATS_KINETICS, ENDER_TRANSMISSION_KINETICS, ESTROGEN_KINETICS, BIG_CANNONS_KINETICS, CREATE_CONNECTED_KINETICS, EXTRUDER_KINETICS, CUSTOM_MACHINERY_KINETICS, EXTENDED_DRAWERS_TRANSPORT, REINFORCED_CHESTS_TRANSPORT, PACKAGES_TRANSPORT, PROJECT_TABLE_TRANSPORT, TRASH_CANS_TRANSPORT, LOOTR_TRANSPORT, COMPUTERCRAFT_TRANSPORT, FARMERS_DELIGHT_TRANSPORT, ASTRAL_ADDITIONS_TRANSPORT, SHIMMER_TRANSPORT, YTTR_TRANSPORT, AD_ASTRA_TRANSPORT, COOKING_FOR_BLOCKHEADS_TRANSPORT, VINERY_TRANSPORT, AE2_TRANSPORT, TECHREBORN_TRANSPORT, HEPHAESTUS_TRANSPORT, EXTRACTINATOR_TRANSPORT, ASTRAL_GENERATORS_TRANSPORT, MEKANISM_TRANSPORT, MEKANISM_GENERATORS_TRANSPORT, POWAH_TRANSPORT, INDUSTRIAL_FOREGOING_TRANSPORT, GREGTECH_TRANSPORT]

/** 計算しないブロックの表 */
export const UNCALCULATED_TABLES = [
  AE2_UNCALCULATED, TECHREBORN_UNCALCULATED, HEPHAESTUS_UNCALCULATED, ASTRAL_GENERATORS_UNCALCULATED, COMPUTERCRAFT_UNCALCULATED,
  FARMERS_DELIGHT_UNCALCULATED, ASTRAL_ADDITIONS_UNCALCULATED, YTTR_UNCALCULATED, AD_ASTRA_UNCALCULATED, VINERY_UNCALCULATED,
  MEKANISM_UNCALCULATED, INDUSTRIAL_FOREGOING_UNCALCULATED, GREGTECH_UNCALCULATED,
]

/**
 * 内蔵のプラグイン。並んだ順に走り、後のものは前の結果を使える（docs/design.md「プラグインの順番と、前の結果」）。
 * Crafts & Additions の電力は、発電機の回転数に Create の応力の結果を使うので、その後に置く。
 * Custom Machinery の機械も、応力を使うレシピに回転数が要るので後に置く（#363）
 */
export const BUILTIN_PLUGINS: readonly (() => CalcPlugin)[] = [
  () => createStressPlugin(CREATE_TABLES),
  createAdditionPowerPlugin,
  customMachineryPlugin,
  extruderPlugin,
  ae2Plugin,
  techRebornPlugin,
  astralGeneratorsPlugin,
  hephaestusPlugin,
  extractinatorPlugin,
  extendedDrawersPlugin,
  containersPlugin,
  cobbleGenPlugin,
  farmersDelightPlugin,
  astralAdditionsPlugin,
  yttrPlugin,
  adAstraPlugin,
  cookingForBlockheadsPlugin,
  vineryPlugin,
  mekanismPlugin,
  powahPlugin,
  industrialForegoingPlugin,
  gregtechPlugin,
  () => uncalculatedPlugin(UNCALCULATED_TABLES),
]

export function createBuiltinRegistry(): PluginRegistry {
  return new PluginRegistry(BUILTIN_PLUGINS.map((make) => make()))
}
