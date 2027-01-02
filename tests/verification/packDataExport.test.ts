// アプリが Modpack から読んだタグとレシピの一覧を書き出す（docs/create-verification.md「タグとレシピの一覧をゲームと比べる」）。
// 環境変数を渡したときだけ動く。書き出し先はリポジトリの外にする。
//
//   MINECIRCUIT_PACK_DATA_OUT  書き出すフォルダ。packData.json と、読み方を確かめるデータパック（saves/）を置く
//   MINECIRCUIT_MODPACK        Modpack のフォルダ。scripts/gameCheck/setup.mjs が用意したサーバーのフォルダ
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import { inlineScriptRunner } from '../../src/io/modpack/kubejsScripts/runScripts'
import { RECIPE_TYPE_IDS } from '../../src/io/modpack/recipes'
import { ModpackLoader } from '../../src/io/modpack/modpackLoader'
import { BLOCK_TAG_PREFIX, DIFFERENCE_PREFIX } from '../../src/io/modpack/recipes/recipeFormat'
import { testPackFiles, TEST_PACK } from '../fixtures/tagTestPack'
import { NodeFileSource } from './nodeFileSource'
import { PACK_WORLD, withSaves, writeDataPack } from './testDataPack'

const OUT = process.env.MINECIRCUIT_PACK_DATA_OUT ?? ''
const MODPACK_DIR = process.env.MINECIRCUIT_MODPACK ?? ''

it.runIf(OUT !== '' && MODPACK_DIR !== '')('Modpack から読んだタグとレシピの一覧を書き出す', { timeout: 600_000 }, async () => {
  const datapacks = writeDataPack(OUT, TEST_PACK, testPackFiles())
  const pack = await new ModpackLoader(withSaves(new NodeFileSource(MODPACK_DIR), new NodeFileSource(OUT)), { scripts: inlineScriptRunner, world: PACK_WORLD }).load()
  const book = await pack.recipeBook()
  // 実物の Modpack は、自分のデータパックも持つ
  expect(book.dataPacks?.packs).toContain(`file/${TEST_PACK}`)
  const data = {
    datapacks,
    blockTags: book.blockTags,
    fluidTags: book.fluidTags,
    // ブロックのタグの材料と、差の材料のためにアプリが作ったものは、ゲームのアイテムのタグにない
    itemTags: Object.fromEntries(Object.entries(book.itemTags).filter(([tag]) => !tag.startsWith(BLOCK_TAG_PREFIX) && !tag.startsWith(DIFFERENCE_PREFIX))),
    recipes: book.recipes.map((r) => [r.id, r.type]),
    readTypes: RECIPE_TYPE_IDS,
    files: book.order?.ids ?? [],
  }
  writeFileSync(join(OUT, 'packData.json'), JSON.stringify(data))
})
