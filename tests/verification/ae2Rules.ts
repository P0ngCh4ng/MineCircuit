// AE2 の規則の一覧（docs/ae2.md。#441・#494）。rules.ts と同じ形で、rules.test.ts が一緒に調べる。
// 出典のパスは、AE2 の src/main/java/appeng/ から。版を書いていないものは fabric/v11.7.6 と forge/v15.4.12 の両方。

import type { Rule, Stage } from './rules'

const DOC = 'ae2.md'

/** ソースと照合し、固定のテストがあり、画面なしのサーバーのゲームと合った（docs/ae2.md「ゲームと比べる」） */
const ABD: readonly Stage[] = ['A', 'B', 'D']

function ae(source: string, stages: readonly Stage[] = ABD): Rule {
  return { doc: DOC, source, stages }
}

/** このアプリが決めた規則 */
function app(source: string): Rule {
  return { doc: DOC, source: `このアプリの決めごと（${source}）`, stages: ['B'] }
}

export const AE2_RULES: Readonly<Record<string, Rule>> = {
  'AE-VERSION': app('設計図の DataVersion で、11.7.6 と 15.4.12 の規則を分ける'),
  'AE-CONFIG': ae('core/AEConfig.java・api/networking/pathing/ChannelMode.java'),
  'AE-NET-FACES': ae('blockentity/ の各ブロックの setExposedOnSides、me/InWorldGridNode.java'),
  'AE-NET-COLOR': ae('api/util/AEColor.java（matches）'),
  'AE-NET-PART': ae('parts/CableBusContainer.java'),
  'AE-NET-TOGGLE': ae('parts/misc/ToggleBusPart.java・InvertedToggleBusPart.java'),
  'AE-NET-FIBER': ae('parts/networking/QuartzFiberPart.java'),
  'AE-CH-CAPACITY': ae('me/GridNode.java・me/GridConnection.java（getMaxChannels）'),
  'AE-CH-NEAR': ae('me/pathfinding/PathingCalculation.java'),
  'AE-CH-CABLE-FIRST': ae('11.7.6 の me/GridNode.java（接続の並べ方）'),
  'AE-CH-DENSE-FIRST': ae('15.4.12 の me/pathfinding/PathingCalculation.java（3つの列）'),
  'AE-CH-MULTI': ae('me/pathfinding/PathingCalculation.java・api/networking/IGridMultiblock.java'),
  'AE-CH-ORDER': ae('me/pathfinding/PathingCalculation.java・me/GridNode.java'),
  'AE-AH-LIMIT': ae('me/service/PathingService.java'),
  'AE-AH-NESTED': ae('me/service/PathingService.java'),
  'AE-CT-JOINED': ae('me/pathfinding/ControllerValidator.java'),
  'AE-CT-SIZE': ae('me/pathfinding/ControllerValidator.java'),
  'AE-CT-CROSS': ae('me/pathfinding/ControllerValidator.java'),
  'AE-MB-CPU': ae('me/cluster/implementations/CraftingCPUCalculator.java'),
  'AE-MB-CPU-SAVED': ae('15.4.12 の blockentity/crafting/CraftingBlockEntity.java（getGridConnectableSides）'),
  'AE-MB-PYLON': ae('me/cluster/implementations/SpatialPylonCalculator.java'),
  'AE-QN-SHAPE': ae('me/cluster/implementations/QuantumCalculator.java・blockentity/qnb/QuantumBridgeBlockEntity.java'),
  'AE-QN-PAIR': ae('me/cluster/implementations/QuantumCluster.java'),
  'AE-P2P-LINK': ae('parts/p2p/MEP2PTunnelPart.java・me/service/P2PService.java'),
  'AE-P2P-CARRY': ae('parts/p2p/MEP2PTunnelPart.java・me/pathfinding/PathingCalculation.java'),
  'AE-PW-IDLE': ae('各ブロックと部品の setIdlePowerUsage・getPowerDrainPerTick'),
  'AE-PW-CELL': ae('items/storage/ の getIdleDrain'),
  'AE-PW-CHANNEL': ae('me/service/PathingService.java・EnergyService.java'),
  'AE-PW-CHAMBER': ae('blockentity/misc/VibrationChamberBlockEntity.java'),
  'AE-PW-CHAMBER-CARD': ae('15.4.12 の blockentity/misc/VibrationChamberBlockEntity.java（getMaxEnergyRate）'),
  'AE-PW-CHAMBER-BUFFER': ae('15.4.12 の me/energy/GridEnergyStorage.java・me/service/TickManagerService.java・EnergyService.java'),
  'AE-PW-RESONANCE': ae('15.4.12 の blockentity/networking/CrystalResonanceGeneratorBlockEntity.java・me/service/EnergyService.java'),
  'AE-PW-STORE': ae('blockentity/networking/EnergyCellBlockEntity.java・ControllerBlockEntity.java'),
  'AE-PW-NONE': ae('me/service/EnergyService.java'),
  'AE-PW-INLET': app('外の電気は計算しないため'),
  'AE-ANCHOR': ae('server/services/ChunkLoadingService.java・blockentity/spatial/SpatialAnchorBlockEntity.java'),
  'AE-CANNON': { doc: DOC, source: 'Create の jar の create:safe_nbt のタグ（AE2 のブロックがない）。Create Astral と同じ版のゲームで、キャノンに印刷させて確かめた', stages: ['B', 'D'] },
  'AE-STATE-TURN': app('AE2 15 のブロックは、ゲームで回しても向きが変わらない。回した形が正しくなるように直す'),
  'AE-NBT-TURN': app('ゲームのスキーマティキャノンは AE2 の生データを回さない。回した形が正しくなるように直す'),
}
