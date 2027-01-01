// Vinery の規則の一覧（docs/vinery.md。#472）。rules.ts と同じ形で、rules.test.ts が一緒に調べる。
// 出典のパスは src/main/java/daniking/vinery/ から。

import type { Rule } from './rules'

/** 実物の Create Astral の写しのゲームとも合った（docs/vinery.md「ゲームと比べる」） */
const compared = (source: string): Rule => ({ doc: 'vinery.md', source, stages: ['A', 'B', 'D'] })

const OVEN = 'block/entity/WoodFiredOvenBlockEntity.java'
const POT = 'block/entity/CookingPotEntity.java'
const BARREL = 'block/entity/FermentationBarrelBlockEntity.java'

export const VINERY_RULES: Readonly<Record<string, Rule>> = {
  'VN-RECIPE-READ': compared('recipe/WoodFiredOvenRecipe.java・CookingPotRecipe.java・FermentationBarrelRecipe.java'),
  'VN-PORTS': compared('block/entity/（どの機械も全部の枠を出し入れできる Inventory）'),
  'VN-FULL': compared(`${OVEN}・CookingPotEntity.java・FermentationBarrelBlockEntity.java（canCraft）`),
  'VN-OVEN-RECIPE': compared('util/VineryUtils.java（matchesRecipe）'),
  'VN-OVEN-TICK': compared(`${OVEN}（tick・setStack）`),
  'VN-OVEN-FUEL': compared(`${OVEN}（tick・canCraft）・registry/ObjectRegistry.java`),
  'VN-OVEN-USE': compared(`${OVEN}（craft）`),
  'VN-POT-HEAT': compared(`${POT}（isBeingBurned）`),
  'VN-POT-RECIPE': compared('util/VineryUtils.java（matchesRecipe）'),
  'VN-POT-TICK': compared(`${POT}（tick）`),
  'VN-POT-VESSEL': compared(`${POT}（canCraft）`),
  'VN-POT-USE': compared(`${POT}（craft）`),
  'VN-POT-FD': compared('ゲームと比べて決めた（読んだソースの compat/farmersdelight/FarmersCookingPot.java は、1.18.2 用の jar にない）'),
  'VN-BARREL-RECIPE': compared('recipe/FermentationBarrelRecipe.java（matches）'),
  'VN-BARREL-VESSEL': compared(`${BARREL}（canCraft）`),
  'VN-BARREL-TICK': compared(`${BARREL}（tick）`),
  'VN-BARREL-LOAD': compared(`${BARREL}（setStack・readNbt）`),
  'VN-BARREL-USE': compared(`${BARREL}（craft）`),
  'VN-PRESS': compared('block/entity/WinePressBlockEntity.java'),
  'VN-STORAGE': compared('block/entity/WineRackStorageBlockEntity.java・block/StoragePotBlock.java'),
  'VN-SHELF': compared('block/entity/StorageBlockEntity.java'),
  // 利用者がぶどうを入れて跳ばないと進まないので、ゲームと比べていない
  'VN-GRAPE': { doc: 'vinery.md', source: 'block/GrapevinePotBlock.java', stages: ['A', 'B', 'D'] },
}
