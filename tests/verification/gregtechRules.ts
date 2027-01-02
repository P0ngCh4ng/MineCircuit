// GregTech CEu Modern の規則の一覧（docs/gregtech.md。#494）。rules.ts と同じ形で、rules.test.ts が一緒に調べる。
// 出典のパスは src/main/java/com/gregtechceu/gtceu/ から。

import type { Rule } from './rules'

/** ソースと照合し、固定のテストがあり、画面なしのサーバーのゲームと合った（docs/gregtech.md「ゲームと比べる」） */
const compared = (source: string): Rule => ({ doc: 'gregtech.md', source, stages: ['A', 'B', 'D'] })
/** このアプリが決めた規則 */
const app = (source: string): Rule => ({ doc: 'gregtech.md', source: `このアプリの決めごと（${source}）`, stages: ['B'] })

const ENERGY = 'api/machine/trait/NotifiableEnergyContainer.java'
const LOGIC = 'api/machine/trait/RecipeLogic.java'

export const GREGTECH_RULES: Readonly<Record<string, Rule>> = {
  'GT-TIERS': compared('api/GTValues.java・utils/GTUtil.java'),
  'GT-BLOCKS': compared('common/data/GTMachines.java・GTMaterialBlocks.java'),
  'GT-NBT-TURN': app('ゲームは、設計図を回しても電線のつながりと出口の面を変えない。回した形が正しくなるように直す'),
  'GT-ENERGY-IN': compared(`${ENERGY}・api/machine/WorkableTieredMachine.java`),
  'GT-ENERGY-OUT': compared(ENERGY),
  'GT-OVERVOLTAGE': compared(`${ENERGY}・api/capability/IEnergyContainer.java`),
  'GT-TICK-ORDER': compared('api/machine/MetaMachine.java（subscribeServerTick）'),
  'GT-WIRE-VALUES': compared('common/data/materials/（setWireProperties）・api/data/chemical/material/properties/WireProperties.java'),
  'GT-CABLE-CONNECT': compared('api/blockentity/PipeBlockEntity.java'),
  'GT-CABLE-ROUTE': compared('common/pipelike/cable/EnergyNetWalker.java・EnergyNetHandler.java'),
  'GT-CABLE-LOSS': compared('common/pipelike/cable/EnergyNetHandler.java'),
  'GT-CABLE-HEAT': compared('common/blockentity/CableBlockEntity.java'),
  'GT-TRANSFORMER': compared('common/machine/electric/TransformerMachine.java'),
  'GT-DIODE': compared('common/machine/multiblock/part/DiodePartMachine.java'),
  'GT-HULL': compared('common/machine/electric/HullMachine.java'),
  'GT-CREATIVE': compared('common/machine/storage/CreativeEnergyContainerMachine.java'),
  'GT-BATTERY-VALUES': compared('common/data/GTItems.java（ElectricStats）'),
  'GT-BUFFER-IN': compared('common/machine/electric/BatteryBufferMachine.java'),
  'GT-BUFFER-OUT': compared('common/machine/electric/BatteryBufferMachine.java'),
  'GT-CHARGER': compared('common/machine/electric/ChargerMachine.java'),
  'GT-GENERATOR': compared('api/machine/SimpleGeneratorMachine.java・api/recipe/modifier/ParallelLogic.java'),
  'GT-GENERATOR-TANK': compared('common/data/GTMachines.java（genericGeneratorTankSizeFunction・steamGeneratorTankSizeFunction）・api/recipe/modifier/ParallelLogic.java'),
  'GT-FUELS': compared('data/recipe/misc/FuelRecipes.java'),
  'GT-RECIPE-DUMP': compared('data/pack/GTDynamicDataPack.java・config/ConfigHolder.java（dumpRecipes）'),
  'GT-RECIPE-READ': compared('api/recipe/GTRecipeSerializer.java・api/recipe/content/'),
  'GT-TAGS': compared('api/data/tag/TagPrefix.java・data/tags/'),
  'GT-SLOTS': compared('common/data/GTMachines.java・GTRecipeTypes.java'),
  'GT-RECIPE-PICK': compared('api/recipe/lookup/'),
  'GT-SMELTING': compared('common/data/GTRecipeTypes.java（FURNACE_RECIPES）'),
  'GT-OUTPUT': compared(`${LOGIC}・api/machine/trait/NotifiableItemStackHandler.java・NotifiableFluidTank.java`),
  'GT-STACK': compared('common/data/GTItems.java・api/data/tag/TagPrefix.java（maxStackSize）'),
  'GT-MACERATOR': compared('common/data/GTMachines.java（MACERATOR）'),
  'GT-CHANCE': compared('api/recipe/chance/'),
  'GT-OVERCLOCK': compared('api/recipe/OverclockingLogic.java'),
  'GT-RECIPE-RUN': compared(LOGIC),
  'GT-RECIPE-WAIT': compared(LOGIC),
  'GT-CHARGER-SLOT': compared('api/machine/SimpleTieredMachine.java・common/item/ の電池'),
  'GT-BOILER-HEAT': compared('common/machine/steam/SteamBoilerMachine.java'),
  'GT-BOILER-OUTPUT': compared('common/machine/steam/SteamBoilerMachine.java・config/ConfigHolder.java（steamOutput）'),
  'GT-BOILER-EXPORT': compared('common/machine/steam/SteamBoilerMachine.java（autoOutput）'),
  'GT-BOILER-FUEL': compared('data/recipe/misc/FuelRecipes.java（STEAM_BOILER_RECIPES）'),
  'GT-BOILER-SOLAR': compared('common/machine/steam/SteamSolarBoiler.java'),
  'GT-STEAM-RUN': compared('api/machine/steam/SimpleSteamMachine.java'),
  'GT-STEAM-VENT': compared('api/machine/feature/IExhaustVentMachine.java'),
  'GT-STEAM-SLOTS': compared('common/data/GTMachines.java（registerSimpleSteamMachines）'),
  'GT-PIPE-VALUES': compared('common/data/materials/（fluidPipeProperties）・common/pipelike/fluidpipe/FluidPipeType.java'),
  'GT-PIPE-CONNECT': compared('api/blockentity/PipeBlockEntity.java・common/pipelike/fluidpipe/PipeTankList.java'),
  'GT-PIPE-SPREAD': compared('common/blockentity/FluidPipeBlockEntity.java（update・distributeFluid）'),
  'GT-PIPE-FIT': compared('common/blockentity/FluidPipeBlockEntity.java（checkAndDestroy）・api/data/chemical/material/properties/FluidPipeProperties.java'),
  'GT-DRUM': compared('common/machine/storage/DrumMachine.java'),
  'GT-ITEM-PIPE-VALUES': compared('common/data/materials/（itemPipeProperties）・common/pipelike/item/ItemPipeType.java'),
  'GT-ITEM-ROUTE': compared('common/pipelike/item/ItemNetWalker.java・ItemPipeNet.java・api/pipenet/PipeNetWalker.java'),
  'GT-ITEM-RATE': compared('common/blockentity/ItemPipeBlockEntity.java（updateTransferredState）・common/pipelike/item/ItemNetHandler.java'),
  'GT-ITEM-TWICE': compared('utils/GTTransferUtils.java（transferItemsFiltered）・common/pipelike/item/ItemNetHandler.java'),
  'GT-ITEM-STORE': compared('api/machine/MetaMachine.java（getItemHandlerCap）'),
  'GT-AUTO-OUTPUT': compared('api/machine/SimpleTieredMachine.java（autoOutput）'),
  'GT-PORTS': compared('（blockDump.mjs でゲームに聞いた面と、modBlocks.test.ts で比べる）'),
}
