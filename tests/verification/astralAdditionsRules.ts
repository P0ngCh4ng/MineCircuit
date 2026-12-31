// Astral Additions の規則の一覧（docs/astral-additions.md。#464）。rules.ts と同じ形で、rules.test.ts が一緒に調べる。
// 出典のパスは src/main/java/com/github/ethanicuss/astraladditions/ から。

import type { Rule } from './rules'

/** ソースと照合し、固定のテストがある。ゲームとはまだ比べていない（docs/astral-additions.md「ゲームと比べる」） */
const read = (source: string): Rule => ({ doc: 'astral-additions.md', source, stages: ['A', 'B'] })

export const ASTRAL_ADDITIONS_RULES: Readonly<Record<string, Rule>> = {
  'AA-DESIZER-FRAME': read('blocks/desizer/DesizerControllerBlock.java・DesizerCasingBlock.java'),
  'AA-DESIZER-CELL': read('blocks/desizer/DesizerControllerBlock.java'),
  'AA-DESIZER-MATCH': read('recipes/DesizerRecipe.java・DesizerRecipes.java'),
  'AA-DESIZER-RESULT': read('blocks/desizer/DesizerControllerBlock.java'),
  'AA-DESIZER-MISS': read('blocks/desizer/DesizerControllerBlock.java'),
  'AA-HOPPER': read('blocks/customhopper/CustomHopperBlockEntity.java'),
  'AA-HOPPER-INVENTORY': read('blocks/customhopper/CustomHopperBlockEntity.java'),
  'AA-HOPPER-SIGNAL': read('blocks/customhopper/CustomHopperBlock.java・CustomHopperBlockEntity.java'),
  'AA-FAN': read('compat/create/ShimmerTransmuteType.java・registry/ModFanProcessingType.java'),
  'AA-FAN-COUNT': read('recipes/TransmuteRecipe.java・compat/create/ShimmerTransmuteType.java'),
  'AA-RECIPE-READ': read('recipes/DesizerRecipe.java・TransmuteRecipe.java'),
}
