// Cooking for Blockheads の規則の一覧（docs/cooking-for-blockheads.md。#470）。rules.ts と同じ形で、rules.test.ts が一緒に調べる。
// 出典のパスは shared/src/main/java/net/blay09/mods/cookingforblockheads/ から。

import type { Rule } from './rules'

/** 画面なしのサーバーのゲームとも合った（docs/cooking-for-blockheads.md「ゲームと比べる」） */
const compared = (source: string): Rule => ({ doc: 'cooking-for-blockheads.md', source, stages: ['A', 'B', 'D'] })

export const COOKING_FOR_BLOCKHEADS_RULES: Readonly<Record<string, Rule>> = {
  'CB-CONFIG': compared('CookingForBlockheadsConfigData.java'),
  'CB-OVEN-PORTS': compared('tile/OvenBlockEntity.java（getContainer）'),
  'CB-OVEN-RECIPE': compared('tile/OvenBlockEntity.java（getSmeltingResult）'),
  'CB-OVEN-TICK': compared('tile/OvenBlockEntity.java（serverTick）'),
  'CB-OVEN-FUEL': compared('tile/OvenBlockEntity.java（serverTick・getBurnTime）'),
  'CB-OVEN-POWER': compared('tile/OvenBlockEntity.java（serverTick）'),
  'CB-OVEN-FULL': compared('tile/OvenBlockEntity.java（serverTick）'),
  'CB-TOASTER': compared('tile/ToasterBlockEntity.java'),
  'CB-STORAGE': compared('tile/CounterBlockEntity.java・FridgeBlockEntity.java・FruitBasketBlockEntity.java・SpiceRackBlockEntity.java・ToolRackBlockEntity.java'),
  'CB-MILK': compared('tile/CowJarBlockEntity.java・MilkJarBlockEntity.java'),
  // 水が減らないことは、画面を開いて料理しないと比べられない
  'CB-SINK': { doc: 'cooking-for-blockheads.md', source: 'tile/SinkBlockEntity.java', stages: ['A', 'B', 'D'] },
  'CB-KITCHEN': compared('KitchenMultiBlock.java'),
}
