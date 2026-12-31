// Reinforced Chests のチェストの絵の場所（docs/design.md「モデルの解決」の「チェストの絵（#219）」）。
// 絵の並びは Minecraft のチェストと同じで、置き場所だけが違う。

import type { ChestTextureTable } from '../chestModel'

export const REINFORCED_CHEST_TEXTURES: ChestTextureTable = {
  namespace: 'reinfchest',
  path: (block, half) => `entity/reinforced_chest/${block.replace(/_chest$/, '')}/${half ?? 'single'}`,
}
