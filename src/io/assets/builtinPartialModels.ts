// アプリに入れる部品のモデルの表の一覧（docs/design.md「部品のモデルの表」「Mod ごとのものを足す口」）。
// io は calc を使えないので、計算プラグインとは別にここで登録する。Mod の表は Mod ごとの場所に置き、ここに足す。

import type { ChestTextureTable } from './chestModel'
import { REINFORCED_CHEST_TEXTURES } from './containers/reinforcedChestTextures'
import { CREATE_PARTIAL_MODELS } from './create/createPartialModels'
import type { PartialModelTable } from './partialModels'

/** 内蔵の表。先に並べたものを先に引く */
export const BUILTIN_PARTIAL_MODELS: readonly PartialModelTable[] = [CREATE_PARTIAL_MODELS]

/** 絵の置き場所が決まりと違う、Mod のチェスト */
export const BUILTIN_CHEST_TEXTURES: readonly ChestTextureTable[] = [REINFORCED_CHEST_TEXTURES]
