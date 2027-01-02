// Mekanism の規則の一覧（docs/mekanism.md。#494）。rules.ts と同じ形で、rules.test.ts が一緒に調べる。
// 出典のパスは src/main/java/mekanism/common/（gen/ は src/generators/java/mekanism/generators/common/）から。

import type { Rule } from './rules'

/** ソースと照合し、固定のテストがあり、画面なしのサーバーのゲームと合った（docs/mekanism.md「ゲームと比べる」） */
const compared = (source: string): Rule => ({ doc: 'mekanism.md', source, stages: ['A', 'B', 'D'] })
/** このアプリが決めた規則 */
const app = (source: string): Rule => ({ doc: 'mekanism.md', source: `このアプリの決めごと（${source}）`, stages: ['B'] })

const SOLAR = 'gen/tile/TileEntitySolarGenerator.java'

export const MEKANISM_RULES: Readonly<Record<string, Rule>> = {
  'MK-CONFIG': compared('config/（各設定のクラス）・gen/config/'),
  'MK-AMOUNT': compared('api の math/FloatingLong.java'),
  'MK-NBT': compared('tile/base/TileEntityMekanism.java・tile/component/'),
  'MK-NBT-TURN': app('ゲームは、設計図を回しても面の設定を変えない。回した形が正しくなるように直す'),
  'MK-SIDES': compared('tile/component/TileComponentConfig.java・config/ConfigInfo.java・api の RelativeSide.java'),
  'MK-REDSTONE': compared('util/MekanismUtils.java（canFunction）'),
  'MK-CUBE': compared('tile/TileEntityEnergyCube.java・tier/EnergyCubeTier.java'),
  'MK-EJECT': compared('tile/component/TileComponentEjector.java'),
  'MK-GEN-OUT': compared('gen/tile/TileEntityGenerator.java'),
  'MK-MINER-PORT': compared('tile/machine/TileEntityDigitalMiner.java'),
  'MK-CABLE-NET': compared('content/network/EnergyNetwork.java'),
  'MK-CABLE-RATE': compared('content/network/EnergyNetwork.java・tier/CableTier.java'),
  'MK-CABLE-SIDE': compared('content/network/transmitter/Transmitter.java・lib/transmitter/ConnectionType.java'),
  'MK-PULL': compared('content/network/transmitter/UniversalCable.java'),
  'MK-CABLE-REDSTONE': compared('content/network/transmitter/Transmitter.java'),
  'MK-FLOW': compared('content/network/EnergyNetwork.java・util/CableUtils.java'),
  'MK-FLOW-ORDER': compared('util/EmitUtils.java'),
  'MK-FILLING': compared('util/EmitUtils.java'),
  'MK-OUTSIDE': app('作る量を計算しない電気の口につながった網は、足りるとみなす'),
  'MK-RUN': compared('api の recipes/cache/CachedRecipe.java'),
  'MK-UPGRADE': compared('util/MekanismUtils.java・util/UpgradeUtils.java'),
  'MK-SLOTS': compared('tile/prefab/・tile/machine/ の getInitialInventory'),
  'MK-FACTORY': compared('tile/factory/TileEntityFactory.java・tier/FactoryTier.java'),
  'MK-RECIPE-READ': compared('recipe/serializer/'),
  'MK-RECIPE-PICK': compared('recipe/lookup/'),
  'MK-OUTPUT': compared('api の recipes/outputs/OutputHelper.java'),
  'MK-CHEMICAL': compared('inventory/slot/chemical/・tags/MekanismTags.java'),
  'MK-GAS-USE': compared('tile/prefab/TileEntityAdvancedElectricMachine.java・tile/factory/TileEntityItemStackGasToItemStackFactory.java'),
  'MK-OTHER': compared('tile/machine/ の getInitialEnergyContainers'),
  'MK-FLUX-TANKS': compared('tile/machine/ の getInitialGasTanks など'),
  'MK-FLUX-READ': compared('recipe/serializer/'),
  'MK-FLUX-PICK': compared('recipe/lookup/'),
  'MK-FLUX-ROOM': compared('api の recipes/outputs/OutputHelper.java'),
  'MK-FLUX-DUMP': compared('tile/machine/TileEntityElectrolyticSeparator.java'),
  'MK-FLUX-SPEED': compared('api の recipes/cache/CachedRecipe.java・tile/machine/'),
  'MK-FLUX-POWER': compared('tile/machine/・capabilities/energy/'),
  'MK-FLUX-CHARGE': compared('recipe/lookup/monitor/NucleosynthesizerRecipeCacheLookupMonitor.java'),
  'MK-FLUX-SUN': compared('tile/machine/TileEntitySolarNeutronActivator.java'),
  'MK-PIPE-NET': compared('content/network/transmitter/（MechanicalPipe.java・BoxedPressurizedTube.java・Transmitter.java）'),
  'MK-PIPE-RATE': compared('content/network/FluidNetwork.java・BoxedChemicalNetwork.java・tier/PipeTier.java・TubeTier.java'),
  'MK-PIPE-PULL': compared('content/network/transmitter/（MechanicalPipe.java・BoxedPressurizedTube.java）'),
  'MK-PIPE-EJECT': compared('tile/component/TileComponentEjector.java・tile/TileEntityChemicalTank.java・TileEntityFluidTank.java'),
  'MK-PIPE-SIDES': compared('tile/component/TileComponentConfig.java・tile/machine/（各機械の configComponent）'),
  'MK-PIPE-SHARE': compared('util/FluidUtils.java・ChemicalUtil.java・EmitUtils.java'),
  'MK-PIPE-FULL': app('つながった機械が使う量より多く作る出口は、いつか詰まると知らせる'),
  'MK-PIPE-DRY': app('管がつながっていて、合うものの出どころがない機械を知らせる'),
  'MK-PIPE-OUTSIDE': app('計算しない口につながった管は、足りるとみなす'),
  'MK-HEATER': compared('tile/machine/TileEntityFuelwoodHeater.java・TileEntityResistiveHeater.java'),
  'MK-HEAT-NET': compared('content/network/transmitter/ThermodynamicConductor.java・tile/transmitter/TileEntityThermodynamicConductor.java'),
  'MK-HEAT-FLOW': compared('capabilities/heat/ITileHeatHandler.java・BasicHeatCapacitor.java・content/network/HeatNetwork.java'),
  'MK-CLIMATE': compared(SOLAR),
  'MK-SKY': compared(`${SOLAR}・TileEntityAdvancedSolarGenerator.java`),
  'MK-SOLAR': compared(SOLAR),
  'MK-WIND': compared('gen/tile/TileEntityWindGenerator.java'),
  'MK-BIO': compared('gen/tile/TileEntityBioGenerator.java'),
  'MK-HEAT': compared('gen/tile/TileEntityHeatGenerator.java・capabilities/heat/'),
  'MK-GAS-BURN': compared('gen/tile/TileEntityGasGenerator.java'),
  'MK-PORTS': compared('capabilities/（blockDump.mjs でゲームに聞いた面と、modBlocks.test.ts で比べる）'),
}
