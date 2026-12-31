// Extractinator の規則の一覧（docs/extractinator.md。#451）。rules.ts と同じ形で、rules.test.ts が一緒に調べる。
// 出典のパスは、Extractinator（1.18 のブランチ）の common/src/main/java/dev/alexnijjar/extractinator/ から。

import type { Rule, Stage } from './rules'

/** ソースと照合し、固定のテストがあり、画面なしのサーバーのゲームと合った（docs/extractinator.md「ゲームと比べる」） */
const ABD: readonly Stage[] = ['A', 'B', 'D']
const ex = (source: string, stages = ABD): Rule => ({ doc: 'extractinator.md', source, stages })

export const EXTRACTINATOR_RULES: Readonly<Record<string, Rule>> = {
  'EX-TICK': ex('blocks/ExtractinatorBlockEntity.java（tick）'),
  'EX-INPUT': ex('blocks/ExtractinatorBlockEntity.java（placeBlockAbove）'),
  'EX-ABOVE': ex('blocks/ExtractinatorBlockEntity.java（extractBlockAbove）'),
  'EX-DROP': ex('util/ModUtils.java（extractItem）'),
  'EX-OUT': ex('blocks/ExtractinatorBlockEntity.java（dispenseItems）・ExtractinatorContainer.java（addItem）'),
  'EX-PICK': ex('recipes/ExtractinatorRecipe.java（findFirst）', ['A', 'B']),
  'EX-RECIPE-READ': ex('recipes/ExtractinatorRecipe.java（codec・Drop）'),
}
