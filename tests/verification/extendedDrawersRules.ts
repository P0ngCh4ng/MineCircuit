// Extended Drawers の規則の一覧（docs/extended-drawers.md。#453）。rules.ts と同じ形で、rules.test.ts が一緒に調べる。
// 出典のパスは、Extended Drawers（1.18 のブランチ）の src/main/java/io/github/mattidragon/extendeddrawers/ から。

import type { Rule } from './rules'

/** ソースと照合し、固定のテストがあり、画面なしのサーバーのゲームと合った（docs/extended-drawers.md「ゲームと比べる」） */
const ed = (source: string): Rule => ({ doc: 'extended-drawers.md', source, stages: ['A', 'B', 'D'] })

export const EXTENDED_DRAWERS_RULES: Readonly<Record<string, Rule>> = {
  'ED-SLOTS': ed('registry/ModBlocks.java・block/DrawerBlock.java（getSlot）'),
  'ED-CAPACITY': ed('drawer/DrawerSlot.java（getCapacity）'),
  'ED-UPGRADE': ed('registry/ModItems.java・item/UpgradeItem.java'),
  'ED-CONFIG': ed('config/CommonConfig.java'),
  'ED-OVER': ed('drawer/DrawerSlot.java（insert）'),
  'ED-NETWORK': ed('network/node/AbstractDrawerBlockNode.java・network/NetworkRegistry.java'),
  'ED-ACCESS': ed('block/AccessPointBlock.java・block/entity/DrawerBlockEntity.java'),
  'ED-SHADOW': ed('block/entity/ShadowDrawerBlockEntity.java（ShadowDrawerStorage）'),
  'ED-ORDER': ed('drawer/DrawerSlot.java（compareTo）・network/NetworkStorageCache.java'),
  'ED-LOCK': ed('drawer/DrawerSlot.java（extract）'),
  'ED-VOID': ed('drawer/DrawerSlot.java（insert）'),
  'ED-NEST': ed('drawer/DrawerSlot.java（insert）・item/DrawerItem.java'),
  'ED-PORTS': ed('block/AccessPointBlock.java・block/entity/DrawerBlockEntity.java・block/entity/ShadowDrawerBlockEntity.java'),
  'ED-FIRST': ed('ゲームで比べて分かった規則。block/entity/ShadowDrawerBlockEntity.java（ShadowDrawerStorage）'),
}
