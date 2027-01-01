// Hephaestus の規則の一覧（docs/hephaestus.md。#449）。rules.ts と同じ形で、rules.test.ts が一緒に調べる。
// 出典のパスは、Hephaestus（1.18.2-LTS）の src/main/java/slimeknights/tconstruct/ から。

import type { Rule, Stage } from './rules'

const DOC = 'hephaestus.md'

/** ソースと照合し、固定のテストがあり、画面なしのサーバーのゲームと合った（docs/hephaestus.md「ゲームと比べる」） */
const ABD: readonly Stage[] = ['A', 'B', 'D']
/** ソースと照合し、固定のテストがある。ゲームとはまだ比べていない */
const AB: readonly Stage[] = ['A', 'B']
const hp = (source: string, stages = ABD): Rule => ({ doc: DOC, source, stages })

export const HEPHAESTUS_RULES: Readonly<Record<string, Rule>> = {
  'HP-CONFIG': hp('common/config/Config.java（OreRate）', AB),
  'HP-ORE-RATE': hp('common/config/Config.java（OreRate）・library/recipe/melting/OreMeltingRecipe.java'),
  'HP-MOVED': hp('smeltery/block/entity/controller/HeatingStructureBlockEntity.java（load）・module/FuelModule.java（readFromTag）'),
  'HP-TAGS': hp('common/data/tags/BlockTagProvider.java（addSmeltery）'),
  'HP-SHAPE': hp('smeltery/block/entity/multiblock/MultiblockCuboid.java・MultiblockSmeltery.java・MultiblockFoundry.java'),
  'HP-SHARED': hp('smeltery/block/entity/multiblock/HeatingStructureMultiblock.java（isValidSlave）'),
  'HP-FURNACE-SIZE': hp('smeltery/block/entity/controller/SmelteryBlockEntity.java・FoundryBlockEntity.java'),
  'HP-MELT': hp('smeltery/block/entity/module/MeltingModule.java・MeltingModuleInventory.java'),
  'HP-MELT-OUTPUT': hp('library/recipe/melting/MeltingRecipe.java'),
  'HP-BYPRODUCT': hp('smeltery/block/entity/module/ByproductMeltingModuleInventory.java・library/recipe/melting/MeltingRecipe.java（handleByproducts）'),
  'HP-FUEL': hp('smeltery/block/entity/module/FuelModule.java'),
  'HP-FUEL-RATE': hp('smeltery/block/entity/controller/SmelteryBlockEntity.java・FoundryBlockEntity.java（setStructure）'),
  'HP-FUEL-SOLID': hp('smeltery/block/entity/module/FuelModule.java（trySolidFuel）'),
  'HP-MELTER': hp('smeltery/block/entity/controller/MelterBlockEntity.java'),
  'HP-ALLOY': hp('smeltery/block/entity/module/alloying/MultiAlloyingModule.java・library/recipe/alloying/AlloyRecipe.java'),
  'HP-ALLOYER': hp('smeltery/block/entity/controller/AlloyerBlockEntity.java・module/alloying/MixerAlloyTank.java・SingleAlloyingModule.java'),
  'HP-FAUCET': hp('smeltery/block/entity/FaucetBlockEntity.java（doTransfer）'),
  'HP-DRAIN': hp('smeltery/block/entity/component/DrainBlockEntity.java'),
  'HP-FAUCET-FLOW': hp('smeltery/block/entity/FaucetBlockEntity.java（pour）'),
  'HP-CHANNEL-SIGNAL': hp('smeltery/block/ChannelBlock.java（neighborChanged）'),
  'HP-CHANNEL': hp('smeltery/block/entity/ChannelBlockEntity.java（tick）'),
  'HP-CAST': hp('smeltery/block/entity/CastingBlockEntity.java（initNewCasting・serverTick）'),
  'HP-TAG-RESULT': hp('Mantle の recipe/helper/TagPreference.java'),
  'HP-RECIPE-READ': hp('library/recipe/melting・alloying・fuel・casting の各 Serializer'),
  'HP-FUEL-KJS': hp('library/recipe/fuel/MeltingFuelLookup.java・MeltingFuel.java'),
  'HP-RECIPE-KJS': hp('KubeJS 1802 の動き（サーバーで確かめた）'),
  'HP-RECIPE-CONDITIONS': hp('library/json/TagDifferencePresentCondition.java・TagIntersectionPresentCondition.java'),
  'HP-RECIPE-PICK': hp('smeltery/block/entity/module/MeltingModule.java（findRecipe）', AB),
}
