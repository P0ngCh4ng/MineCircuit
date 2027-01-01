// Yttr の規則の一覧（docs/yttr.md。#466）。rules.ts と同じ形で、rules.test.ts が一緒に調べる。
// 出典のパスは src/main/java/com/unascribed/yttr/content/ から（レシピだけは com/unascribed/yttr/ から）。

import type { Rule } from './rules'

/** ソースと照合し、固定のテストがあり、ゲームと合った（docs/yttr.md「ゲームと比べる」） */
const compared = (source: string): Rule => ({ doc: 'yttr.md', source, stages: ['A', 'B', 'D'] })

export const YTTR_RULES: Readonly<Record<string, Rule>> = {
  'YT-CENTRIFUGE': compared('block/device/CentrifugeBlockEntity.java'),
  'YT-CENTRIFUGE-TICK': compared('block/device/CentrifugeBlockEntity.java'),
  'YT-CENTRIFUGE-SIDES': compared('block/device/CentrifugeBlockEntity.java'),
  'YT-CENTRIFUGE-FUEL': compared('block/device/CentrifugeBlockEntity.java'),
  'YT-CENTRIFUGE-FULL': compared('block/device/CentrifugeBlockEntity.java'),
  'YT-FILLER': compared('block/device/CanFillerBlockEntity.java'),
  'YT-FILLER-SIDES': compared('block/device/CanFillerBlockEntity.java'),
  'YT-FILLER-SHOTS': compared('block/device/CanFillerBlockEntity.java'),
  'YT-CONFIG': compared('YConfig.java・mechanics/rifle/RifleMode.java'),
  'YT-VOID-FILTER': compared('block/device/VoidFilterBlockEntity.java'),
  'YT-VOID-CAULDRON': compared('block/mechanism/VoidCauldronBlockEntity.java'),
  'YT-CHUTE-MODE': compared('block/mechanism/ChuteBlock.java'),
  'YT-CHUTE-PATH': compared('block/mechanism/ChuteBlockEntity.java'),
  'YT-CHUTE-CREATE': compared('block/mechanism/ChuteBlockEntity.java（ゲームで見つけた）'),
  'YT-LEVITATE': compared('block/mechanism/LevitationChamberBlockEntity.java'),
  'YT-FLOPPER': compared('block/mechanism/FlopperBlockEntity.java'),
  'YT-FLOPPER-ABOVE': compared('block/mechanism/FlopperBlockEntity.java（ゲームで見つけた）'),
  'YT-DOPPER': compared('block/mechanism/DopperBlockEntity.java'),
  'YT-DOPPER-DOWN': compared('block/mechanism/DopperBlockEntity.java（tick）'),
  'YT-DOPPER-STUCK': compared('block/mechanism/DopperBlockEntity.java'),
  'YT-DOPPER-SAVE': compared('block/mechanism/DopperBlockEntity.java'),
  'YT-AWARE': compared('block/abomination/AwareHopperBlockEntity.java'),
  'YT-AWARE-TICK': compared('block/abomination/AwareHopperBlockEntity.java'),
  'YT-SORTER': compared('block/abomination/SkeletalSorterBlockEntity.java'),
  'YT-SORTER-FRAME': compared('block/abomination/SkeletalSorterBlockEntity.java'),
  'YT-SORTER-TICK': compared('block/abomination/SkeletalSorterBlockEntity.java'),
  'YT-SSD': compared('block/device/SSDBlockEntity.java'),
  'YT-SSD-CREATE': compared('block/device/SSDBlockEntity.java（ゲームで見つけた）'),
  'YT-DSU': compared('block/big/DSUBlockEntity.java'),
  'YT-TABLE': compared('block/device/ProjectTableBlockEntity.java'),
  'YT-PORTS': compared('block/mechanism/ChuteBlockEntity.java・block/device/SSDBlockEntity.java'),
  'YT-INVENTORY': compared('block/mechanism/ChuteBlockEntity.java・FlopperBlockEntity.java'),
  'YT-RECIPE-READ': compared('crafting/CentrifugingRecipe.java'),
}
