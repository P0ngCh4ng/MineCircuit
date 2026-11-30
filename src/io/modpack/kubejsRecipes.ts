// KubeJS のレシピ（docs/create-throughput.md「レシピ」）。
// kubejs/data/ のレシピ JSON とタグ（アイテム #127、ブロック・液体 #310）を読み、kubejs/server_scripts/ のスクリプトがレシピを変えているかを調べる。

import { FileNotFoundError, isDirectoryEntry, type FileSource } from '../fileSource'
import { parseLenientJson } from './jarScanner'
import { emptyItemData, itemDataFileOf, readItemDataFile, type ItemDataFiles } from './itemData'
import { mergeItemTagFile, readItemTagFile, tagFileOf, tagsOfKind, type ItemTagFiles } from './itemTags'
import { KUBEJS_DIR } from './kubejs'
import { RECIPE_PATH, addRecipeFileId, emptyRecipeFileIds, readRecipe, type ProcessingRecipe, type RecipeFileIds } from './recipes'

export const KUBEJS_DATA_DIR = `${KUBEJS_DIR}/data`
export const KUBEJS_SERVER_DIR = `${KUBEJS_DIR}/server_scripts`

/** スクリプトがレシピを変えているか（KubeJS 6 の `ServerEvents.recipes`、KubeJS 5 以前の `onEvent('recipes'`） */
const RECIPE_EVENT = /ServerEvents\s*\.\s*recipes|onEvent\s*\(\s*['"]recipes['"]/

/** フォルダをたどる深さ */
const MAX_DEPTH = 8

/** kubejs/ のレシピを読んだ結果 */
export interface KubeJsRecipes {
  readonly recipes: ProcessingRecipe[]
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
  readonly problems: string[]
}

/** kubejs/data/<namespace>/recipes/ のレシピ、tags/ のアイテム・ブロック・液体のタグと、kubejs/server_scripts/ のスクリプトがレシピを変えているかを読む */
export async function readKubeJsRecipes(source: FileSource): Promise<KubeJsRecipes> {
  const recipes: ProcessingRecipe[] = []
  const recipeFiles = emptyRecipeFileIds()
  const tagSet = { itemTags: {} as ItemTagFiles, blockTags: {} as ItemTagFiles, fluidTags: {} as ItemTagFiles }
  const itemData = emptyItemData()
  const problems: string[] = []
  const decoder = new TextDecoder('utf-8')
  let scriptsChangeRecipes = false

  const visit = async (dir: string, depth: number, file: (path: string) => Promise<void>): Promise<void> => {
    let names: string[]
    try {
      names = await source.list(dir)
    } catch (e) {
      if (e instanceof FileNotFoundError) return
      throw e
    }
    for (const name of [...names].sort()) {
      const path = `${dir}/${isDirectoryEntry(name) ? name.slice(0, -1) : name}`
      if (isDirectoryEntry(name)) {
        if (depth < MAX_DEPTH) await visit(path, depth + 1, file)
        continue
      }
      try {
        await file(path)
      } catch (e) {
        problems.push(`${path}: 読めません（${e instanceof Error ? e.message : String(e)}）`)
      }
    }
  }

  await visit(KUBEJS_DATA_DIR, 0, async (path) => {
    const relative = path.slice(KUBEJS_DIR.length + 1)
    const tag = tagFileOf(relative)
    if (tag) {
      const file = readItemTagFile(parseLenientJson(decoder.decode(await source.read(path))))
      const tags = tagsOfKind(tagSet, tag.kind)
      if (file) tags[tag.id] = mergeItemTagFile(Object.hasOwn(tags, tag.id) ? tags[tag.id] : undefined, file)
      return
    }
    if (itemDataFileOf(relative)) {
      readItemDataFile(itemData, relative, parseLenientJson(decoder.decode(await source.read(path))))
      return
    }
    const m = RECIPE_PATH.exec(relative)
    if (!m) return
    const data = parseLenientJson(decoder.decode(await source.read(path)))
    // 読めたファイルは、読まない種類のものも数える（TP-RECIPE-ORDER。読めないファイルはゲームも読まない）
    addRecipeFileId(recipeFiles, relative)
    const recipe = readRecipe(`${m[1]}:${m[2]}`, data)
    if (recipe) recipes.push(recipe)
  })
  await visit(KUBEJS_SERVER_DIR, 0, async (path) => {
    if (scriptsChangeRecipes || !path.toLowerCase().endsWith('.js')) return
    if (RECIPE_EVENT.test(decoder.decode(await source.read(path)))) scriptsChangeRecipes = true
  })
  return { recipes, scriptsChangeRecipes, ...tagSet, recipeFiles, itemData, problems }
}
