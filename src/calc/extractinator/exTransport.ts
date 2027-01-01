// Create に渡す、Extractinator の物と液体の口の表（calc/modContact.ts。docs/design.md「アドオンの表」）と、計算しないブロックの表。

import { portTable } from '../modContact'

export const EXTRACTINATOR_TRANSPORT = portTable('extractinator', (state) =>
  state.id.path === 'extractinator' ? { items: true, solid: true, unhandled: '抽出機に入れた物の行き先と、できた物の流れ（AD-CONTACT）' } : null,
)
