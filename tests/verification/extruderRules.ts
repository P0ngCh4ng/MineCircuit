// Create Mechanical Extruder の規則の一覧（docs/create-mechanical-extruder.md。#494）。rules.ts と同じ形で、rules.test.ts が一緒に調べる。
// 出典のパスは src/main/java/com/oierbravo/createmechanicalextruder/ から。

import type { Rule } from './rules'

/** ソースと照合し、固定のテストがあり、画面なしのサーバーのゲームと合った（docs/create-mechanical-extruder.md「ゲームと比べる」） */
const compared = (source: string): Rule => ({ doc: 'create-mechanical-extruder.md', source, stages: ['A', 'B', 'D'] })

export const EXTRUDER_RULES: Readonly<Record<string, Rule>> = {
  'CX-CONFIG': compared('components/extruder/ExtruderConfig.java'),
  'CX-SHAFT': compared('components/extruder/ExtruderBlock.java'),
  'CX-SIDES': compared('components/extruder/ExtruderBlockEntity.java'),
  'CX-MATCH': compared('components/extruder/recipe/ExtrudingRecipe.java'),
  'CX-CYCLE': compared('components/extruder/ExtrudingBehaviour.java'),
  'CX-RATE': compared('components/extruder/ExtrudingBehaviour.java・ExtruderBlockEntity.java'),
  'CX-BONKS': compared('components/extruder/ExtruderBlockEntity.java'),
  'CX-FULL': compared('components/extruder/ExtruderBlockEntity.java'),
  'CX-PICK': compared('components/extruder/ExtruderBlockEntity.java・recipe/ExtrudingRecipe.java'),
  'CX-FILTER': compared('components/extruder/ExtruderBlockEntity.java'),
  'CX-CONDITION': compared('foundation/recipe/requirements/'),
  'CX-PORT': compared('components/extruder/ExtruderBlockEntity.java'),
  'CX-RECIPE-READ': compared('components/extruder/recipe/ExtrudingRecipe.java・ExtrudingRecipeBuilder.java'),
}
