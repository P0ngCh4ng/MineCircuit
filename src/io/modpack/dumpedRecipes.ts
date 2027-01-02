// Mod が起動のときに作り、フォルダに書き出したレシピを読む（docs/gregtech.md「レシピ」。GT-RECIPE-DUMP。#494）。
// どの Mod のどのフォルダかは、レシピの読み方の表（RecipeFormat の dumped）に書く。

import { walkFiles, type LoadedDataPack } from './dataPacks'
import type { FileSource } from '../fileSource'
import { emptyItemData } from './itemData'
import { parseLenientJson } from './jarScanner'
import { RECIPE_FORMATS, emptyRecipeFileIds, readRecipe, type DumpedRecipes, type ProcessingRecipe } from './recipes'

/** 同時に読むファイルの数 */
const PARALLEL = 64

/** 入っている Mod の、レシピを書き出すフォルダ */
export function dumpedRecipesOf(modIds: ReadonlySet<string>): readonly DumpedRecipes[] {
  return RECIPE_FORMATS.flatMap((f) => (f.dumped && modIds.has(f.dumped.modId) ? [f.dumped] : []))
}

/** 書き出したレシピのうち、計算する種類のフォルダを読む。ファイルが 1 つもなければ null */
export async function readDumpedRecipes(source: FileSource, dump: DumpedRecipes, problems: string[]): Promise<LoadedDataPack | null> {
  const base = `${dump.root}/data/${dump.namespace}/recipes/`
  const paths: string[] = []
  for (const folder of dump.folders) {
    await walkFiles(source, base + folder, (path) => Promise.resolve(void paths.push(path)), problems)
  }
  const files = paths.filter((p) => p.endsWith('.json'))
  if (files.length === 0) return null
  const decoder = new TextDecoder('utf-8')
  const recipes: ProcessingRecipe[] = []
  const readOne = async (path: string): Promise<ProcessingRecipe | null> => {
    try {
      return readRecipe(`${dump.namespace}:${path.slice(base.length, -'.json'.length)}`, parseLenientJson(decoder.decode(await source.read(path))))
    } catch (e) {
      problems.push(`${path}: 読めません（${e instanceof Error ? e.message : String(e)}）`)
      return null
    }
  }
  for (let i = 0; i < files.length; i += PARALLEL) {
    for (const r of await Promise.all(files.slice(i, i + PARALLEL).map(readOne))) if (r) recipes.push(r)
  }
  return { id: dump.root, path: dump.root, zip: false, recipes, recipeFiles: emptyRecipeFileIds(), itemTags: {}, blockTags: {}, fluidTags: {}, itemData: emptyItemData() }
}
