// Custom Machinery の機械の規則の一覧（docs/custom-machinery.md。#363）。rules.ts と同じ形で、rules.test.ts が一緒に調べる。
// ソースは読んでいない。jar のクラスファイル（javap）から読んだものは、そのクラス名を出典に書く。

import type { Rule, Stage } from './rules'

const DOC = 'custom-machinery.md'

/** 固定のテストに加え、画面なしのサーバーで自作の機械と比べた（docs/create-verification.md「Custom Machinery の機械をゲームと比べる」） */
const BD: readonly Stage[] = ['B', 'D']

/** jar のクラスファイルから読んだ規則 */
function jar(source: string, stages: readonly Stage[] = BD): Rule {
  return { doc: DOC, source: `jar のクラスファイル（ソース未確認）：${source}`, stages }
}

/** Mod にない、このアプリが決めた規則 */
function app(source: string): Rule {
  return { doc: DOC, source: `このアプリの決めごと（${source}）`, stages: ['B'] }
}

export const CUSTOM_MACHINERY_RULES: Readonly<Record<string, Rule>> = {
  'CM-DEFINITION': jar('CustomMachineJsonReloadListener（data/<ns>/machines/）。読むフォルダはこのアプリの決めごと'),
  'CM-FACING': jar('CustomMachineBlock（HORIZONTAL_FACING）'),
  'CM-RECIPE': jar('CustomMachineRecipeBuilder の CODEC・IRequirement の CODEC'),
  'CM-KUBEJS': jar('CustomMachineRecipeBuilderJS・ContraptionRequirementJS'),
  'CM-RECIPE-ORDER': jar('MachineRecipeFinder・Comparators'),
  'CM-OTHER': app('確かめない条件'),
  'CM-TIME': jar('MachineProcessor.tick', ['B']),
  'CM-FLUID-UNIT': app('Fabric の液体の単位（81 droplet = 1 mB）と、ローダーの見分け方'),
  'CM-STRUCTURE': jar('StructureRequirement・BlockStructure.getBlocks（回し方）'),
  'CM-INGREDIENT': jar('IIngredient の BLOCK の CODEC・PartialBlockState'),
  'CM-BLOCK': jar('BlockRequirement・BlockMachineComponent.getBlockAmount・ComparatorMode'),
  'CM-STRESS-SIDES': jar('ContraptionMachineComponent・SideConfig・RelativeSide'),
  'CM-STRESS-IN': jar('ContraptionRequirement（INPUT）'),
  'CM-STRESS-OUT': jar('ContraptionRequirement（OUTPUT）'),
  'CM-PORTS': app('機械の定義で変わる口を、どの面にもあるとみなす。使い道は計算しない'),
  'CM-SAVED': app('見方と、生データの status'),
}
