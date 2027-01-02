// Create: Connected の規則の一覧（docs/create-connected.md。#494）。rules.ts と同じ形で、rules.test.ts が一緒に調べる。
// 出典のパスは src/main/java/com/hlysine/create_connected/ から。

import type { Rule } from './rules'

/** ソースと照合し、固定のテストがあり、画面なしのサーバーのゲームと合った（docs/create-connected.md「ゲームと比べる」） */
const compared = (source: string): Rule => ({ doc: 'create-connected.md', source, stages: ['A', 'B', 'D'] })

export const CREATE_CONNECTED_RULES: Readonly<Record<string, Rule>> = {
  'AD-CN-STRESS': compared('config/CStress.java・config/CServer.java・registries/CCBlocks.java'),
  'AD-CN-SCROLL': compared('content/RotationScrollValueBehaviour.java、Create の foundation/blockEntity/behaviour/scrollValue/ScrollValueBehaviour.java（read）'),
  'AD-CN-PARALLEL': compared('content/parallelgearbox/（ParallelGearboxBlock・ParallelGearboxBlockEntity）'),
  'AD-CN-SIXWAY': compared('content/sixwaygearbox/（SixWayGearboxBlock・SixWayGearboxBlockEntity）'),
  'AD-CN-BRASS': compared('content/brassgearbox/（BrassGearboxBlock・BrassGearboxBlockEntity）'),
  'AD-CN-INVERTED': compared('content/invertedclutch/・content/invertedgearshift/'),
  'AD-CN-CENTRIFUGAL': compared('content/centrifugalclutch/CentrifugalClutchBlockEntity.java'),
  'AD-CN-FREEWHEEL': compared('content/freewheelclutch/FreewheelClutchBlockEntity.java'),
  'AD-CN-OVERSTRESS': compared('content/overstressclutch/OverstressClutchBlockEntity.java'),
  'AD-CN-SHEAR': compared('content/shearpin/（ShearPinBlock・ShearPinBlockEntity）'),
  'AD-CN-BRAKE': compared('content/brake/BrakeBlockEntity.java'),
  'AD-CN-CHAIN-COG': compared('content/chaincogwheel/ChainCogwheelBlock.java・mixin/chaincogwheel/RotationPropagatorMixin.java'),
  'AD-CN-CRANK': compared('content/crankwheel/（CrankWheelBlock・CrankWheelBlockEntity）'),
  'AD-CN-BRIDGE': compared('content/kineticbridge/'),
  'AD-CN-BATTERY': compared('content/kineticbattery/（KineticBatteryBlock・KineticBatteryBlockEntity）'),
  'AD-CN-CROSS': compared('content/crossconnector/・content/IConnectionForwardingBlock.java'),
  'AD-PASS': compared('mixin/RotationPropagatorMixin.java・content/KineticHelper.java'),
  'AD-CN-CHUTE': compared('content/brasschute/'),
  'AD-VAULT': compared('content/itemsilo/（ItemSiloBlock・ItemSiloBlockEntity）'),
  'AD-PASSTHROUGH': compared('content/inventoryaccessport/・content/inventorybridge/'),
  'AD-TANK': compared('content/fluidvessel/・mixin/fluidvessel/'),
  'AD-CN-PLAIN': compared('registries/CCBlocks.java。口と固い面は、全部の状態をゲームで読んだ'),
  'AD-CN-TRANSFORM': compared('各ブロックの rotate・mirror。全部のブロックを回転・反転した結果'),
}
