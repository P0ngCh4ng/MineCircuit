// データのフォルダの名前（TP-RECIPE-FOLDER。#376）。1.21 から、レシピは recipes/ → recipe/、タグは tags/items/ → tags/item/（block・fluid も）に変わった。
// ゲームは自分の版のフォルダだけを読む。jar やデータパックは両方を持つことがあるので、フォルダごとに分けて持ち、版が決まってから選ぶ。

import { mergeItemTagFile, mergeItemTagFiles, tagsOfKind, type ItemTagFile, type TagFileSet, type TagKind } from './itemTags'
import type { OtherRecipe, ProcessingRecipe } from './recipes'

/** レシピとタグ */
export interface RecipesAndTags extends TagFileSet {
  readonly recipes: ProcessingRecipe[]
  /** 読み方の表にない種類のレシピ。1つもなければ持たない（TP-KJS-FOR-EACH。#376） */
  otherRecipes?: OtherRecipe[]
}

/** フォルダの名前ごとの中身。ファイルのないフォルダは持たない。IndexedDB に保存するので、ただのデータだけにする */
export interface DataFolders {
  /** `recipe/`・`tags/item/` など（1.21 から） */
  readonly singular?: RecipesAndTags
  /** `recipes/`・`tags/items/` など（1.20.6 まで） */
  readonly plural?: RecipesAndTags
}

export const emptyRecipesAndTags = (): RecipesAndTags => ({ recipes: [], itemTags: {}, blockTags: {}, fluidTags: {} })

const PLURAL_PATH = /^data\/[^/]+\/(?:recipes|tags\/(?:items|blocks|fluids))\//

/** jar・データパックを読みながら、レシピとタグを、全部（all）とフォルダの名前ごとの両方に入れる */
export class DataFolderCollector {
  readonly all = emptyRecipesAndTags()
  private readonly byName: { singular?: RecipesAndTags; plural?: RecipesAndTags } = {}

  addRecipe(path: string, recipe: ProcessingRecipe): void {
    for (const set of [this.all, this.setOf(path)]) set.recipes.push(recipe)
  }

  addOther(path: string, recipe: OtherRecipe): void {
    for (const set of [this.all, this.setOf(path)]) (set.otherRecipes ??= []).push(recipe)
  }

  addTag(path: string, tag: { readonly kind: TagKind; readonly id: string }, file: ItemTagFile): void {
    for (const set of [this.all, this.setOf(path)]) {
      const tags = tagsOfKind(set, tag.kind)
      tags[tag.id] = mergeItemTagFile(Object.hasOwn(tags, tag.id) ? tags[tag.id] : undefined, file)
    }
  }

  /** jar の中の jar の分を足す。外の jar を読み終えてから呼ぶ。同じ ID のレシピは外の jar のもの、中の jar どうしなら先のものを使う */
  addNested(nested: readonly (RecipesAndTags & { readonly dataFolders?: DataFolders })[]): void {
    for (const n of nested) {
      addAfter(this.all, n)
      for (const name of ['singular', 'plural'] as const) {
        const set = n.dataFolders?.[name]
        if (set) addAfter((this.byName[name] ??= emptyRecipesAndTags()), set)
      }
    }
  }

  get folders(): DataFolders {
    return { ...this.byName }
  }

  private setOf(path: string): RecipesAndTags {
    return (this.byName[PLURAL_PATH.test(path) ? 'plural' : 'singular'] ??= emptyRecipesAndTags())
  }
}

function addAfter(target: RecipesAndTags, later: RecipesAndTags): void {
  const seen = new Set([...target.recipes, ...(target.otherRecipes ?? [])].map((r) => r.id))
  const unseen = (r: { readonly id: string }) => !seen.has(r.id) && Boolean(seen.add(r.id))
  target.recipes.push(...later.recipes.filter(unseen))
  const others = later.otherRecipes?.filter(unseen) ?? []
  if (others.length > 0) (target.otherRecipes ??= []).push(...others)
  mergeItemTagFiles(target.itemTags, later.itemTags)
  mergeItemTagFiles(target.blockTags, later.blockTags)
  mergeItemTagFiles(target.fluidTags, later.fluidTags)
}

/** ゲームの版が読むフォルダのレシピとタグ。singular は 1.21 以降か。版が分からない（null）か、フォルダの記録がなければ、全部を使う */
export function foldersForVersion<T extends { readonly dataFolders?: DataFolders }>(source: T, singular: boolean | null): T | RecipesAndTags {
  if (singular === null || !source.dataFolders) return source
  return source.dataFolders[singular ? 'singular' : 'plural'] ?? emptyRecipesAndTags()
}
