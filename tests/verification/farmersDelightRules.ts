// Farmer's Delight の規則の一覧（docs/farmers-delight.md。#460）。rules.ts と同じ形で、rules.test.ts が一緒に調べる。
// 出典のパスは src/main/java/com/nhoryzon/mc/farmersdelight/ から。

import type { Rule } from './rules'

/** ソースと照合し、固定のテストがあり、画面なしのサーバーのゲームと合った（docs/farmers-delight.md「ゲームと比べる」） */
const compared = (source: string): Rule => ({ doc: 'farmers-delight.md', source, stages: ['A', 'B', 'D'] })

export const FARMERS_DELIGHT_RULES: Readonly<Record<string, Rule>> = {
  // FD-VERSION のパスは src/main/java/vectorwing/farmersdelight/common/ から
  'FD-VERSION': compared('1.3.2：block/entity/（AbstractStove・Skillet・CuttingBoard）BlockEntity.java・block/entity/inventory/CookingPotItemHandler.java・mixin/CuttingBoardDispenserMixin.java・Configuration.java'),
  'FD-HEAT': compared('entity/block/HeatableBlockEntity.java・data/farmersdelight/tags/blocks/heat_sources.json'),
  'FD-CONDUCT': compared('entity/block/HeatableBlockEntity.java・data/farmersdelight/tags/blocks/heat_conductors.json'),
  'FD-POT-SLOTS': compared('entity/block/CookingPotBlockEntity.java'),
  'FD-POT-TICK': compared('entity/block/CookingPotBlockEntity.java（cookingTick・processCooking）'),
  'FD-POT-RECIPE': compared('recipe/CookingPotRecipe.java（matches）'),
  'FD-POT-PICK': compared('entity/block/CookingPotBlockEntity.java（getMatchingRecipe）'),
  'FD-POT-FULL': compared('entity/block/CookingPotBlockEntity.java（canCook）・mixin/StewItemMixin.java'),
  'FD-POT-SERVE': compared('entity/block/CookingPotBlockEntity.java（moveMealToOutput・useStoredContainersOnMeal）・registry/ItemsRegistry.java'),
  'FD-POT-SIDES': compared('entity/block/inventory/CookingPotInventory.java'),
  'FD-STOVE': compared('entity/block/StoveBlockEntity.java'),
  'FD-SKILLET': compared('entity/block/SkilletBlockEntity.java'),
  'FD-BASKET': compared('entity/block/BasketBlockEntity.java・block/BasketBlock.java'),
  'FD-STORAGE-SLOTS': compared('entity/block/BasketBlockEntity.java・CabinetBlockEntity.java'),
  'FD-BOARD-CUT': compared('entity/block/CuttingBoardBlockEntity.java・recipe/CuttingBoardRecipe.java'),
  'FD-BOARD-DISPENSER': compared('entity/block/dispenser/CuttingBoardDispenseBehavior.java・FarmersDelightMod.java'),
  'FD-RECIPE-READ': compared('recipe/CookingPotRecipe.java・CuttingBoardRecipe.java（Serializer）'),
}
