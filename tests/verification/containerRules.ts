// 入れ物の Mod の規則の一覧（docs/containers.md。#456・#470）。rules.ts と同じ形で、rules.test.ts が一緒に調べる。
// 出典のパスは、Reinforced Chests は src/main/java/atonkish/reinfchest/、Packages は Xplat/src/main/java/agency/highlysuspect/packages/、
// Project Table は src/main/kotlin/com/github/erdragh/projecttable/、Trash Cans は src/main/java/com/supermartijn642/trashcans/、
// Lootr は src/main/java/net/zestyblaze/lootr/、CC: Restitched は src/main/java/dan200/computercraft/shared/ から。

import type { Rule } from './rules'

/** 画面なしのサーバーのゲームとも合った（docs/containers.md「ゲームと比べる」） */
const compared = (source: string): Rule => ({ doc: 'containers.md', source, stages: ['A', 'B', 'D'] })

export const CONTAINER_RULES: Readonly<Record<string, Rule>> = {
  'CT-CHEST-SLOTS': compared('util/ReinforcingMaterialSettings.java・block/entity/ReinforcedChestBlockEntity.java'),
  'CT-CHEST-DOUBLE': compared('block/ReinforcedChestBlock.java'),
  'CT-PACKAGE-SLOTS': compared('junk/PackageContainer.java（maxStackAmountAllowed）'),
  'CT-PACKAGE-ONE': compared('junk/PackageContainer.java（canPlaceItem・matches）'),
  'CT-PACKAGE-STICKY': compared('block/PackageBlockEntity.java（canBeSticky・canPlaceItem）'),
  'CT-PACKAGE-NEST': compared('junk/PackageContainer.java（maxStackAmountAllowed）'),
  'CT-PACKAGE-OVER': compared('junk/PackageContainer.java（readFromTag）'),
  'CT-MAKER-SLOTS': compared('block/PackageMakerBlockEntity.java（whatWouldBeCrafted・load）'),
  'CT-MAKER-SIDES': compared('block/PackageMakerBlockEntity.java（getSlotsForFace・canPlaceItem）'),
  'CT-MAKER-REDSTONE': compared('block/PackageMakerBlock.java（neighborChanged）'),
  'CT-TABLE-SLOTS': compared('block/entity/ProjectTableBlockEntity.kt'),
  'CT-TABLE-CONFIG': compared('config/ProjectTableConfig.kt・block/entity/ProjectTableBlockEntity.kt'),
  'CT-TRASH': compared('TrashCanResourceHandlers.java'),
  'CT-TRASH-FILTER': compared('TrashCanBlockEntity.java（matchesItemFilter）・filter/FluidFilterManager.java'),
  'CT-TRASH-LIMIT': compared('TrashCanBlockEntity.java（getMaxEnergyInsertion）'),
  'CT-LOOTR': compared('blocks/entities/LootrChestBlockEntity.java・LootrBarrelBlockEntity.java・LootrShulkerBlockEntity.java'),
  'CT-LOOTR-FORGET': compared('blocks/entities/LootrBarrelBlockEntity.java・LootrShulkerBlockEntity.java（load・saveAdditional）'),
  'CT-LOOTR-LOOT': compared('blocks/entities/LootrChestBlockEntity.java（unpackLootTable）'),
  'CT-LOOTR-CONVERT': compared('blocks/entities/TileTicker.java・config/LootrModConfig.java（replacement）'),
  'CT-CC-PRINTER': compared('peripheral/printer/TilePrinter.java（getSlotsForFace・canPlaceItem）'),
  'CT-CC-TURTLE': compared('turtle/blocks/TileTurtle.java'),
  'CT-CC-DRIVE': compared('peripheral/diskdrive/TileDiskDrive.java'),
}
