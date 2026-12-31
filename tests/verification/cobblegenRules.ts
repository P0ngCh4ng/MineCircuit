// 溶岩が固まる所の規則の一覧（docs/cobblegen.md。#458）。rules.ts と同じ形で、rules.test.ts が一緒に調べる。
// CobbleGen の出典のパスは src/main/java/io/github/null2264/cobblegen/ から。

import type { Rule } from './rules'

/** 画面なしのサーバーのゲームとも合った（docs/cobblegen.md「ゲームと比べる」） */
const compared = (source: string): Rule => ({ doc: 'cobblegen.md', source, stages: ['A', 'B', 'D'] })

export const COBBLEGEN_RULES: Readonly<Record<string, Rule>> = {
  'CG-MEET': compared('mixin/fluid/FluidEventMixin.java・mixin/fluid/LavaEventMixin.java・FluidInteraction.java（interact）'),
  'CG-SOURCE': compared('data/generator/CobbleGenerator.java（tryGenerate）'),
  'CG-VANILLA': compared('Minecraft 1.18.2 の動き。CobbleGen のないサーバーで測った'),
  'CG-ORDER': compared('Minecraft 1.18.2 の動き。でたらめに並べた形で測った'),
  'CG-AGAIN': compared('Minecraft 1.18.2 の動き。固まったブロックを壊して測った'),
  'CG-CONFIG': compared('integration/BuiltInPlugin.java・data/config/ConfigData.java'),
  'CG-ADVANCED': compared('integration/BuiltInPlugin.java・data/config/AdvancedGen.java・data/generator/BasaltGenerator.java'),
  'CG-BELOW': compared('data/model/BuiltInGenerator.java（getBlockCandidate）'),
  'CG-HEIGHT': compared('data/model/BuiltInGenerator.java（getBlockCandidate）'),
  'CG-DIMENSION': compared('data/model/BuiltInGenerator.java（getBlockCandidate）'),
  'CG-WEIGHT': compared('data/model/BuiltInGenerator.java（getBlockCandidate）'),
}
