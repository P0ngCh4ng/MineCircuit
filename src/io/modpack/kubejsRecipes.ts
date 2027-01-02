// KubeJS のレシピ（docs/create-throughput.md「レシピ」）。
// kubejs/data/ のレシピ JSON とタグ（アイテム #127、ブロック・液体 #310）を読み、kubejs/server_scripts/ のスクリプトがレシピを変えているかを調べる。
// kubejs/data/ の読み方は、フォルダのデータパックと同じ（dataPacks.ts の readDataFolder。#334）。

import type { FileSource } from '../fileSource'
import type { ItemDataFiles } from './itemData'
import type { DataFolders } from './dataFolders'
import type { ItemTagFiles } from './itemTags'
import { KUBEJS_DIR } from './kubejs'
import { readDataFolder, walkFiles } from './dataPacks'
import type { OtherRecipe, ProcessingRecipe, RecipeFileIds } from './recipes'

export const KUBEJS_DATA_DIR = `${KUBEJS_DIR}/data`
export const KUBEJS_SERVER_DIR = `${KUBEJS_DIR}/server_scripts`

/** スクリプトがレシピを変えているか（KubeJS 6 の `ServerEvents.recipes`、KubeJS 5 以前の `onEvent('recipes'`） */
const RECIPE_EVENT = /ServerEvents\s*\.\s*recipes|onEvent\s*\(\s*['"]recipes['"]/

/** kubejs/ のレシピを読んだ結果 */
export interface KubeJsRecipes {
  readonly recipes: ProcessingRecipe[]
  /** 読み方の表にない種類のレシピ（TP-KJS-FOR-EACH。#376） */
  readonly otherRecipes?: OtherRecipe[]
  readonly scriptsChangeRecipes: boolean
  /** kubejs/data/<namespace>/tags/items/（1.21 は tags/item/）のアイテムのタグ。入れ子のタグはたどらない（itemTags.ts） */
  readonly itemTags: ItemTagFiles
  /** kubejs/data/<namespace>/tags/blocks/（1.21 は tags/block/）のブロックのタグ（#310） */
  readonly blockTags: ItemTagFiles
  /** kubejs/data/<namespace>/tags/fluids/（1.21 は tags/fluid/）の液体のタグ（#310） */
  readonly fluidTags: ItemTagFiles
  /** kubejs/data/<namespace>/recipes/ のレシピのファイルの ID（読まない種類のものも。TP-RECIPE-ORDER。#324） */
  readonly recipeFiles: RecipeFileIds
  /** kubejs/data/ のエンチャントと NeoForge の物の data map（itemData.ts。#333） */
  readonly itemData: ItemDataFiles
  /** レシピとタグを、フォルダの名前ごとに分けたもの（TP-RECIPE-FOLDER） */
  readonly dataFolders?: DataFolders
  readonly problems: string[]
}

/** kubejs/data/<namespace>/recipes/ のレシピ、tags/ のアイテム・ブロック・液体のタグと、kubejs/server_scripts/ のスクリプトがレシピを変えているかを読む */
export async function readKubeJsRecipes(source: FileSource, keepRecipeSource = false): Promise<KubeJsRecipes> {
  const data = await readDataFolder(source, KUBEJS_DIR, keepRecipeSource)
  const problems = [...data.problems]
  const decoder = new TextDecoder('utf-8')
  let scriptsChangeRecipes = false
  await walkFiles(
    source,
    KUBEJS_SERVER_DIR,
    async (path) => {
      if (scriptsChangeRecipes || !path.toLowerCase().endsWith('.js')) return
      if (RECIPE_EVENT.test(decoder.decode(await source.read(path)))) scriptsChangeRecipes = true
    },
    problems,
  )
  const { recipes, otherRecipes, recipeFiles, itemTags, blockTags, fluidTags, itemData, dataFolders } = data
  return { recipes, ...(otherRecipes ? { otherRecipes } : {}), scriptsChangeRecipes, itemTags, blockTags, fluidTags, recipeFiles, itemData, dataFolders, problems }
}
