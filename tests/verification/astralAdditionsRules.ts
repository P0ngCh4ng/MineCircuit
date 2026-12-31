// Astral Additions の規則の一覧（docs/astral-additions.md。#464）。rules.ts と同じ形で、rules.test.ts が一緒に調べる。
// 出典のパスは src/main/java/com/github/ethanicuss/astraladditions/ から。

import type { Rule } from './rules'

/** ソースと照合し、固定のテストがあり、実物の写しのゲームと合った（docs/astral-additions.md「ゲームと比べる」） */
const compared = (source: string): Rule => ({ doc: 'astral-additions.md', source, stages: ['A', 'B', 'D'] })

export const ASTRAL_ADDITIONS_RULES: Readonly<Record<string, Rule>> = {
  'AA-DESIZER-FRAME': compared('blocks/desizer/DesizerControllerBlock.java・DesizerCasingBlock.java'),
  'AA-DESIZER-CELL': compared('blocks/desizer/DesizerControllerBlock.java'),
  'AA-DESIZER-MATCH': compared('recipes/DesizerRecipe.java・DesizerRecipes.java'),
  'AA-DESIZER-RESULT': compared('blocks/desizer/DesizerControllerBlock.java'),
  'AA-DESIZER-MISS': compared('blocks/desizer/DesizerControllerBlock.java'),
  'AA-HOPPER': compared('blocks/customhopper/CustomHopperBlockEntity.java'),
  'AA-HOPPER-INVENTORY': compared('blocks/customhopper/CustomHopperBlockEntity.java'),
  'AA-HOPPER-SIGNAL': compared('blocks/customhopper/CustomHopperBlock.java・CustomHopperBlockEntity.java'),
  'AA-FAN': compared('compat/create/ShimmerTransmuteType.java・registry/ModFanProcessingType.java'),
  'AA-FAN-COUNT': compared('recipes/TransmuteRecipe.java・compat/create/ShimmerTransmuteType.java'),
  'AA-RECIPE-READ': compared('recipes/DesizerRecipe.java・TransmuteRecipe.java'),
}
