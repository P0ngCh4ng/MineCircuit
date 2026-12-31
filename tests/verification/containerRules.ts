// 入れ物の Mod の規則の一覧（docs/containers.md。#456）。rules.ts と同じ形で、rules.test.ts が一緒に調べる。
// 出典のパスは、Reinforced Chests は src/main/java/atonkish/reinfchest/、Packages は Xplat/src/main/java/agency/highlysuspect/packages/、
// Project Table は src/main/kotlin/com/github/erdragh/projecttable/ から。

import type { Rule } from './rules'

/** ソースと照合し、固定のテストがある。ゲームとはまだ比べていない */
const read = (source: string): Rule => ({ doc: 'containers.md', source, stages: ['A', 'B'] })
/** 画面なしのサーバーのゲームとも合った（docs/containers.md「ゲームと比べる」） */
const compared = (source: string): Rule => ({ doc: 'containers.md', source, stages: ['A', 'B', 'D'] })

export const CONTAINER_RULES: Readonly<Record<string, Rule>> = {
  'CT-CHEST-SLOTS': read('util/ReinforcingMaterialSettings.java・block/entity/ReinforcedChestBlockEntity.java'),
  'CT-CHEST-DOUBLE': read('block/ReinforcedChestBlock.java'),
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
}
