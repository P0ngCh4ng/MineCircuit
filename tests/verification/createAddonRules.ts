// Create のアドオン（Crafts & Additions のほか）の規則の一覧（docs/create-addons.md。#362）。rules.ts と同じ形で、rules.test.ts が一緒に調べる。
// どの Mod もソースは読んでいない。jar のクラスファイル（javap）から読んだものは、そのクラス名を出典に書く。

import type { Rule, Stage } from './rules'

const DOC = 'create-addons.md'

/** jar のクラスファイルから読んだ規則。画面なしのサーバーで比べたものは D も付ける */
function jar(source: string, stages: readonly Stage[] = ['B']): Rule {
  return { doc: DOC, source: `jar のクラスファイル（ソース未確認）：${source}`, stages }
}

/** 画面なしのサーバーで、ゲームに聞いて決めた規則（scripts/gameCheck/blockDump.mjs） */
function game(source: string): Rule {
  return { doc: DOC, source: `ゲームに置いて読んだ（ソース未確認）：${source}`, stages: ['B', 'D'] }
}

/** Mod にない、このアプリが決めた規則 */
function app(source: string): Rule {
  return { doc: DOC, source: `このアプリの決めごと（${source}）`, stages: ['B'] }
}

export const ADDON_RULES: Readonly<Record<string, Rule>> = {
  'AD-NONE': app('Create Deco 1.3.3 の jar と、Create Astral の startup_scripts に、回るブロックがないことを確かめた'),
  'AD-CONTACT': game('全部のブロックの全部の状態で、物・液体の口と固い面を読んだ。扱わない動きを画面に出すのは、このアプリの決めごと'),
  'AD-REMOTE': app('設計図の中の、同じ remoteKey のブロックをつなぐ'),
  'AD-SUPPORTS': app('アドオンのブロックだけの設計図も計算する'),
  'AD-CC-SHAFT': jar('Copycats+ の CopycatShaftBlock（Create の ShaftBlock を継ぐ）、setNoImpact', ['B', 'D']),
  'AD-CC-COG': jar('Copycats+ の CopycatCogWheelBlock（Create の CogWheelBlock を継ぐ）、setNoImpact', ['B', 'D']),
  'AD-CC-PIPE': jar('Copycats+ の CopycatFluidPipeBlock・CopycatGlassFluidPipeBlock（Create の FluidPipeBlock・GlassFluidPipeBlock を継ぐ）', ['B', 'D']),
  'AD-CC-PLAIN': game('Copycats+ の全部のブロック'),
  'AD-CC-TRANSFORM': game('Copycats+ の全部のブロックを、12 通りに回転・反転した結果'),
  'AD-CC-SOLID': game('Copycats+ の、水浸しにできる全部のブロック'),
  'AD-ET-PORTS': game('Ender Transmission の全部のブロック'),
  'AD-ES-PORTS': game('Estrogen の全部のブロック'),
  'AD-BC-PORTS': game('Big Cannons の全部のブロック'),
  'AD-CA-PORTS': game('Crafts & Additions の全部のブロック（1.18.2 と 1.21.1）'),
  'AD-ET-ENERGY': jar('EnergyTransmitterBlock.getRotationAxis・hasShaftTowards と登録の setImpact', ['B', 'D']),
  'AD-ET-CHANNEL': jar('EnergyTransmitterBlockEntity.isCustomConnection・propagateRotationTo、Porting Lib の BlockEntityMixin（ForgeData）', ['B', 'D']),
  'AD-ET-OUTSIDE': app('設計図の外の送信機'),
  'AD-ET-ITEM': jar('ItemTransmitterBlockEntity.getItemStorage・MatterTransmitterNetwork', ['B', 'D']),
  'AD-ET-FLUID': jar('FluidTransmitterBlockEntity.getFluidStorage・MatterTransmitterNetwork。量の抑え方と、設計図の外の扱いはこのアプリの決めごと', ['B', 'D']),
  'AD-ET-LOADER': jar('LoaderBlock.getRotationAxis・hasShaftTowards、読み込む範囲、登録の setImpact', ['B', 'D']),
  'AD-ES-CENTRIFUGE': jar('CentrifugeBlock.getRotationAxis・isSmallCog と登録の setImpact', ['B', 'D']),
  'AD-ES-SPEED': jar('CentrifugingRecipeMatchesImpl.matches・CentrifugeBlock.getMinimumRequiredSpeedLevel', ['B', 'D']),
  'AD-ES-FLUID': jar('CentrifugeBlockEntity.tick・CentrifugingRecipeMatchesImpl.matches', ['B', 'D']),
  'AD-BC-STRESS': jar('CBCBlocks（CBCDefaultStress.setImpact）・CBCCfgStress', ['B', 'D']),
  'AD-BC-AXIS': jar('CannonLoaderBlock・CannonDrillBlock・CannonBuilderBlock・SlidingBreechBlock（Create の DirectionalAxisKineticBlock を継ぐ）', ['B', 'D']),
  'AD-BC-SCREW': jar('ScrewBreechBlock.getRotationAxis・hasShaftTowards', ['B', 'D']),
  'AD-BC-DRILL': jar('AbstractCannonDrillBlockEntity.calculateStressApplied', ['B', 'D']),
  'AD-BC-MOUNT': jar('CannonMountBlock.getRotationAxis・hasShaftTowards、CannonMountBlockEntity.calculateStressApplied', ['B', 'D']),
  'AD-BC-YAW': jar('YawControllerBlock.hasShaftTowards、YawControllerBlockEntity.calculateStressApplied', ['B', 'D']),
  'AD-BC-MELTING': jar('BasinFoundryBlockEntity（Create の BasinOperatingBlockEntity を継ぐ）・MeltingRecipe', ['B', 'D']),
  'AD-CA-VERSION': app('Fabric 1.18.2 版と Forge 1.20.1 の 1.3.3 で確かめた'),
  'AD-CA-ROLLING': jar('RollingMillTileEntity・RollingRecipe・Config', ['B', 'D']),
  'AD-CA-CHARGING': jar('TeslaCoilTileEntity・ChargingRecipe・Config', ['B', 'D']),
  'AD-CA-BURNER': jar('LiquidBlazeBurnerTileEntity.tick・getHeatLevel、CreateAddition.setup（BoilerHeaters）', ['B', 'D']),
  'AD-CA-BURNING': jar('LiquidBlazeBurnerTileEntity・LiquidBurningRecipe', ['B', 'D']),
  'AD-CA-TRANSFORM': jar('ServoMotorBlock.rotate・mirror（1.21.1 の版。ゲームの結果から決めた）', ['B', 'D']),
  'AD-BC-TRANSFORM': jar('Create の DirectionalAxisKineticBlock.rotate', ['B', 'D']),
}
