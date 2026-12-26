// Create のアドオン（Crafts & Additions のほか）の規則の一覧（docs/create-addons.md。#362）。rules.ts と同じ形で、rules.test.ts が一緒に調べる。
// どの Mod もソースは読んでいない。jar のクラスファイル（javap）から読んだものは、そのクラス名を出典に書く。

import type { Rule } from './rules'

const DOC = 'create-addons.md'

/** jar のクラスファイルから読んだ規則。固定のテスト（B）だけ */
function jar(source: string): Rule {
  return { doc: DOC, source: `jar のクラスファイル（ソース未確認）：${source}`, stages: ['B'] }
}

/** Mod にない、このアプリが決めた規則 */
function app(source: string): Rule {
  return { doc: DOC, source: `このアプリの決めごと（${source}）`, stages: ['B'] }
}

export const ADDON_RULES: Readonly<Record<string, Rule>> = {
  'AD-NONE': app('Create Deco 1.3.3 の jar と、Create Astral の startup_scripts に、回るブロックがないことを確かめた'),
  'AD-REMOTE': app('設計図の中の、同じ remoteKey のブロックをつなぐ'),
  'AD-SUPPORTS': app('アドオンのブロックだけの設計図も計算する'),
  'AD-CC-SHAFT': jar('Copycats+ の CopycatShaftBlock（Create の ShaftBlock を継ぐ）、setNoImpact'),
  'AD-CC-COG': jar('Copycats+ の CopycatCogWheelBlock（Create の CogWheelBlock を継ぐ）、setNoImpact'),
  'AD-ET-ENERGY': jar('EnergyTransmitterBlock.getRotationAxis・hasShaftTowards と登録の setImpact'),
  'AD-ET-CHANNEL': jar('EnergyTransmitterBlockEntity.isCustomConnection・propagateRotationTo、Porting Lib の BlockEntityMixin（ForgeData）'),
  'AD-ET-OUTSIDE': app('設計図の外の送信機'),
  'AD-ET-LOADER': jar('LoaderBlock.getRotationAxis・hasShaftTowards・getMinimumRequiredSpeedLevel と登録の setImpact'),
  'AD-ES-CENTRIFUGE': jar('CentrifugeBlock.getRotationAxis・isSmallCog と登録の setImpact'),
  'AD-ES-SPEED': jar('CentrifugingRecipeMatchesImpl.matches・CentrifugeBlock.getMinimumRequiredSpeedLevel'),
  'AD-BC-STRESS': jar('CBCBlocks（CBCDefaultStress.setImpact）・CBCCfgStress'),
  'AD-BC-AXIS': jar('CannonLoaderBlock・CannonDrillBlock・CannonBuilderBlock・SlidingBreechBlock（Create の DirectionalAxisKineticBlock を継ぐ）'),
  'AD-BC-SCREW': jar('ScrewBreechBlock.getRotationAxis・hasShaftTowards'),
  'AD-BC-DRILL': jar('AbstractCannonDrillBlockEntity.calculateStressApplied'),
  'AD-BC-MOUNT': jar('CannonMountBlock.getRotationAxis・hasShaftTowards、CannonMountBlockEntity.calculateStressApplied'),
  'AD-BC-YAW': jar('YawControllerBlock.hasShaftTowards、YawControllerBlockEntity.calculateStressApplied'),
  'AD-BC-TRANSFORM': jar('Create の DirectionalAxisKineticBlock.rotate'),
}
