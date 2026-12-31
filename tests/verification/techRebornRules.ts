// TechReborn の規則の一覧（docs/techreborn.md。#443）。rules.ts と同じ形で、rules.test.ts が一緒に調べる。
// 出典のパスは、TechReborn 5.2.1 の src/main/java/techreborn/（rc/ は RebornCore/src/main/java/reborncore/）から。

import type { Rule, Stage } from './rules'

const DOC = 'techreborn.md'

/** ソースと照合し、固定のテストがあり、画面なしのサーバーのゲームと合った（docs/techreborn.md「ゲームと比べる」） */
const ABD: readonly Stage[] = ['A', 'B', 'D']

function tr(source: string): Rule {
  return { doc: DOC, source, stages: ABD }
}

/** このアプリが決めた規則 */
function app(source: string): Rule {
  return { doc: DOC, source: `このアプリの決めごと（${source}）`, stages: ['B'] }
}

export const TECH_REBORN_RULES: Readonly<Record<string, Rule>> = {
  'TR-CONFIG': tr('config/TechRebornConfig.java・rc/common/config/Configuration.java'),
  'TR-CABLE-NET': tr('blockentity/cable/CableTickManager.java'),
  'TR-CABLE-RATE': tr('blockentity/cable/CableBlockEntity.java・CableTickManager.java・init/TRContent.java（Cables）'),
  'TR-CABLE-LOOK': tr('blockentity/cable/CableBlockEntity.java（appendTargets）'),
  'TR-DIRECT': tr('rc/common/powerSystem/PowerAcceptorBlockEntity.java（tick）'),
  'TR-TIER': tr('rc/common/powerSystem/RcEnergyTier.java'),
  'TR-TRANSFORMER': tr('blockentity/transformers/TransformerBlockEntity.java'),
  'TR-STORAGE': tr('blockentity/storage/energy/EnergyStorageBlockEntity.java'),
  'TR-AESU': tr('blockentity/storage/energy/AdjustableSUBlockEntity.java'),
  'TR-IDSU': tr('blockentity/storage/energy/idsu/InterdimensionalSUBlockEntity.java'),
  'TR-LESU': tr('blockentity/storage/energy/lesu/LapotronicSUBlockEntity.java・LesuNetwork.java'),
  'TR-MACHINE-IN': tr('blockentity/machine/ の各ブロックの getBaseMaxInput・canProvideEnergy'),
  'TR-GEN-FUEL': tr('blockentity/generator/basic/SolidFuelGeneratorBlockEntity.java'),
  'TR-GEN-FLUID': tr('blockentity/generator/BaseFluidGeneratorBlockEntity.java・api/generator/'),
  'TR-GEN-WATER': tr('blockentity/generator/basic/WaterMillBlockEntity.java'),
  'TR-GEN-WIND': tr('blockentity/generator/basic/WindMillBlockEntity.java'),
  'TR-GEN-SUN': tr('blockentity/generator/SolarPanelBlockEntity.java'),
  'TR-GEN-EGG': tr('blockentity/generator/advanced/DragonEggSyphonBlockEntity.java'),
  'TR-GEN-ROD': app('雷雨のときだけの電気なので、0 とみなす'),
  'TR-UPGRADE': tr('init/TRContent.java（Upgrades）・rc/common/blockentity/MachineBaseBlockEntity.java'),
  'TR-REDSTONE': tr('rc/common/blockentity/RedstoneConfiguration.java'),
  'TR-RECIPE-READ': tr('rc/common/crafting/RebornRecipe.java・rc/common/crafting/ingredient/'),
  'TR-RECIPE-PICK': tr('rc/common/recipes/RecipeCrafter.java'),
  'TR-RECIPE-OUTPUT': tr('rc/common/recipes/RecipeCrafter.java（canFitOutput）'),
  'TR-RECIPE-TIME': tr('rc/common/recipes/RecipeCrafter.java'),
  'TR-RECIPE-TANK': tr('api/recipe/recipes/IndustrialGrinderRecipe.java・IndustrialSawmillRecipe.java・FluidReplicatorRecipe.java'),
  'TR-ROLLING': tr('blockentity/machine/tier1/RollingMachineBlockEntity.java'),
  'TR-FURNACE': tr('blockentity/machine/tier1/ElectricFurnaceBlockEntity.java'),
  'TR-RECYCLER': tr('blockentity/machine/tier1/RecyclerBlockEntity.java'),
  'TR-SCRAPBOX': tr('blockentity/machine/tier1/ScrapboxinatorBlockEntity.java'),
  'TR-AUTOCRAFT': tr('blockentity/machine/tier1/AutoCraftingTableBlockEntity.java'),
  'TR-LAMP': tr('blockentity/lighting/LampBlockEntity.java'),
  'TR-SHAPE': tr('blockentity/machine/multiblock/ と fluidreplicator の writeMultiblock'),
  'TR-HEAT': tr('blockentity/machine/multiblock/IndustrialBlastFurnaceBlockEntity.java・rc/common/multiblock/'),
  'TR-FUSION-RING': tr('blockentity/machine/multiblock/fusion/ の writeMultiblock・rc/common/util/Torus.java'),
  'TR-FUSION-RUN': tr('blockentity/machine/multiblock/fusion/FusionControlComputerBlockEntity.java'),
  'TR-FLOW': tr('blockentity/cable/CableTickManager.java・rc/common/powerSystem/PowerAcceptorBlockEntity.java'),
  'TR-FLOW-ORDER': tr('blockentity/cable/CableTickManager.java（dispatchTransfer）'),
  'TR-NO-SOURCE': tr('blockentity/cable/CableTickManager.java'),
  'TR-CANNON': { doc: DOC, source: 'Create の jar の create:safe_nbt のタグ（TechReborn のブロックがない）。Create Astral と同じ版のゲームで、キャノンに印刷させて確かめた', stages: ['B', 'D'] },
  'TR-CANNON-CABLE': tr('blockentity/cable/CableBlockEntity.java（appendTargets・neighborUpdate）'),
  'TR-DETECTOR': tr('blocks/machine/tier1/PlayerDetectorBlock.java・rc/common/blocks/BlockMachineBase.java（rotate）'),
  'TR-TURN': app('ゲームは、変圧器・ランプの向きを回さず、どのブロックも反転しない。回した形・写した形が正しくなるように直す'),
  'TR-NBT-TURN': app('ゲームは、設計図を回しても出し入れの面の設定を回さない。回した形が正しくなるように直す'),
}
