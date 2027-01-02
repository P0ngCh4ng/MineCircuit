// Mod の jar（zip）1つを開き、必要なファイルだけを取り出してまとめる。
// 取り出すのは Mod の情報、翻訳ファイル（ja_jp / en_us）、ブロック状態の定義、読み方の表にある種類のレシピ（recipes/）、アイテムのタグだけ。Java のコードは読まない。
// 時間がかかるので、画面では Web Worker の中で呼ぶ（workers/jarScan.worker.ts）。

import { inflateSync, unzipSync, type UnzipFileInfo } from 'fflate'
import {
  FABRIC_MOD_JSON,
  FORGE_MODS_TOML,
  MANIFEST,
  NEOFORGE_MODS_TOML,
  modsFromFabricJson,
  modsFromToml,
  stripBom,
  type ModInfo,
} from './modMetadata'
import { DataFolderCollector, type DataFolders } from './dataFolders'
import { readItemTagFile, tagFileOf, type ItemTagFiles } from './itemTags'
import { emptyItemData, itemDataFileOf, mergeItemData, readItemDataFile, type ItemDataFiles } from './itemData'
import type { ExtractedZip } from './partialZip'
import { RECIPE_PATH, addRecipeFileId, emptyRecipeFileIds, otherRecipe, unreadableRecipe, readRecipe, type OtherRecipe, type ProcessingRecipe, type RecipeFileIds } from './recipes'

/** JSON の値 */
export type JsonValue = null | boolean | number | string | JsonValue[] | { [key: string]: JsonValue }

/** 読む翻訳ファイルの言語 */
export type LangCode = 'ja_jp' | 'en_us'
export const LANG_CODES: readonly LangCode[] = ['ja_jp', 'en_us']

/** 翻訳のキー（`block.create.shaft`）→ 表示名 */
export type LangTable = Record<string, string>

/** jar 1つ分を読んだ結果。IndexedDB に保存し、Worker からも送るので、ただのデータだけにする */
export interface JarSummary {
  /** jar のファイル名 */
  readonly jar: string
  readonly mods: ModInfo[]
  /** `assets/<namespace>/` のフォルダ名（名前順） */
  readonly namespaces: string[]
  /** 言語ごとの表示名。ブロック・アイテム・エンティティ・液体の名前だけを残す */
  readonly lang: Record<LangCode, LangTable>
  /**
   * ブロック状態の定義（`assets/<namespace>/blockstates/<path>.json`）。キーは `namespace:path`。
   * JSON をそのまま持つ。向きの候補を読むのは #27 の仕事
   */
  readonly blockStates: Record<string, JsonValue>
  /** 読めなかったファイル（壊れた JSON など）。読み込みは続ける */
  readonly problems: string[]
  /**
   * 見た目の資産の索引。jar にある `assets/<namespace>/` の models/・blockstates/・textures/ の下のファイルのパス（zip の一覧の順）。
   * 中身は持たず、必要なときに jar から読む（io/assets/modpackAssetReader.ts）。jar の中の jar の分は含まない
   */
  readonly assets: string[]
  /** レシピ（`data/<namespace>/recipes/`。読み方の表にある種類だけ。recipes/） */
  readonly recipes: ProcessingRecipe[]
  /** 読み方の表にない種類のレシピ（JSON のまま。TP-KJS-FOR-EACH。#376）。1つもなければ持たない */
  readonly otherRecipes?: OtherRecipe[]
  /**
   * アイテムのタグ（`data/<namespace>/tags/items/`、1.21 は tags/item/。itemTags.ts）。キーはタグの名前（`#` なし）。
   * 入れ子のタグはたどらずにそのまま持つ。jar の中の jar の分は、外の jar の分のあとに足してある
   */
  readonly itemTags: ItemTagFiles
  /** 液体のタグ（`data/<namespace>/tags/fluids/`、1.21 は tags/fluid/。#284）。形と持ち方はアイテムのタグと同じ */
  readonly fluidTags: ItemTagFiles
  /** ブロックのタグ（`data/<namespace>/tags/blocks/`、1.21 は tags/block/。#310）。形と持ち方はアイテムのタグと同じ */
  readonly blockTags: ItemTagFiles
  /**
   * レシピのファイルの ID（読まない種類のものも。jar の中の jar の分も。TP-RECIPE-ORDER。#324）。
   * ゲームがレシピを探す順を決めるのに、レシピの数を使う。古い形の保存にはない
   */
  readonly recipeFiles?: RecipeFileIds
  /**
   * 物のデータ（エンチャントの最大のレベルと NeoForge の物の data map。itemData.ts。#333）。
   * jar の中の jar の分は、外の jar の分のあとに足してある。古い形の保存にはない
   */
  readonly itemData?: ItemDataFiles
  /**
   * zip の一番上に `pack.mcmeta` があるか（meta）、`data/` の下に項目があるか（data）。zip をデータパックとして読むかを決める
   * （TP-RECIPE-DATAPACKS。#334）。古い形の保存にはない
   */
  readonly packFiles?: PackFiles
  /** レシピとタグを、フォルダの名前（1.21 で変わった）ごとに分けたもの（TP-RECIPE-FOLDER。#376）。古い形の保存にはない */
  readonly dataFolders?: DataFolders
}

/** zip のデータパックとしての中身（JarSummary.packFiles） */
export interface PackFiles {
  readonly meta: boolean
  readonly data: boolean
}

/** zip の項目の名前から、データパックとしての中身を調べる */
export function packFilesOf(names: Iterable<string>): PackFiles {
  let meta = false
  let data = false
  for (const name of names) {
    if (name === 'pack.mcmeta') meta = true
    else if (name.startsWith('data/')) data = true
  }
  return { meta, data }
}

/** jar の中の jar（Forge の JarJar、Fabric の jars）を読む深さ */
const MAX_NESTED_DEPTH = 2

const LANG_PATH = /^assets\/([^/]+)\/lang\/(ja_jp|en_us)\.json$/i
const BLOCKSTATE_PATH = /^assets\/([^/]+)\/blockstates\/(.+)\.json$/
const NESTED_JAR_PATH = /^META-INF\/(jarjar|jars)\/[^/]+\.jar$/
const ASSETS_NAMESPACE = /^assets\/([^/]+)\//
const ASSET_INDEX_PATH = /^assets\/[^/]+\/(models|blockstates|textures)\/.*[^/]$/
/** 残す翻訳のキー。`種類.namespace.path` の3つに分かれるものだけ（説明文などは捨てる） */
const NAME_KEY = /^(block|item|entity|fluid)\.[^.]+\.[^.]+$/

const METADATA_FILES = new Set([FORGE_MODS_TOML, NEOFORGE_MODS_TOML, FABRIC_MOD_JSON, MANIFEST])

/** jar の中で読むファイルか（Mod の情報、翻訳、ブロック状態の定義、jar の中の jar、レシピ、アイテム・ブロック・液体のタグ） */
export function isWantedJarEntry(name: string): boolean {
  return (
    METADATA_FILES.has(name) ||
    LANG_PATH.test(name) ||
    BLOCKSTATE_PATH.test(name) ||
    NESTED_JAR_PATH.test(name) ||
    RECIPE_PATH.test(name) ||
    tagFileOf(name) !== null ||
    itemDataFileOf(name) !== null
  )
}

/** 見た目の資産の索引に入れるファイルか（`assets/<namespace>/` の models/・blockstates/・textures/ の下。フォルダは除く） */
export function isAssetIndexEntry(name: string): boolean {
  return ASSET_INDEX_PATH.test(name)
}

const decoder = new TextDecoder('utf-8')

function text(bytes: Uint8Array): string {
  return stripBom(decoder.decode(bytes))
}

/**
 * JSON を読む。Minecraft（Gson）が受け付ける少し崩れた JSON も読めるよう、
 * 失敗したら文字列の中の改行などの制御文字と、閉じかっこの前の余分な `,` を直してもう一度読む。
 */
export function parseLenientJson(source: string): unknown {
  try {
    return JSON.parse(source)
  } catch (first) {
    let out = ''
    let inString = false
    for (let i = 0; i < source.length; i++) {
      const c = source[i]
      if (inString) {
        if (c === '\\') {
          out += c + (source[++i] ?? '')
        } else if (c === '"') {
          inString = false
          out += c
        } else if (c.charCodeAt(0) < 0x20) {
          out += `\\u${c.charCodeAt(0).toString(16).padStart(4, '0')}`
        } else {
          out += c
        }
      } else if (c === '"') {
        inString = true
        out += c
      } else if (c === ',' && /^\s*[}\]]/.test(source.slice(i + 1, i + 64))) {
        // 閉じかっこの前の余分な `,` は捨てる
      } else {
        out += c
      }
    }
    try {
      return JSON.parse(out)
    } catch {
      throw first
    }
  }
}

function emptySummary(jar: string): JarSummary & { readonly recipeFiles: RecipeFileIds; readonly itemData: ItemDataFiles } {
  return {
    jar,
    mods: [],
    namespaces: [],
    lang: { ja_jp: {}, en_us: {} },
    blockStates: {},
    problems: [],
    assets: [],
    recipes: [],
    itemTags: {},
    fluidTags: {},
    blockTags: {},
    recipeFiles: emptyRecipeFileIds(),
    itemData: emptyItemData(),
  }
}

/** 翻訳ファイルの JSON から、名前のキーだけを取り出す */
export function pickNames(data: unknown): LangTable | null {
  if (typeof data !== 'object' || data === null || Array.isArray(data)) return null
  const out: LangTable = {}
  for (const [key, value] of Object.entries(data)) {
    if (typeof value === 'string' && NAME_KEY.test(key)) out[key] = value
  }
  return out
}

/**
 * jar を読む。zip として壊れていればエラーを投げる。
 * 中の個々のファイルが読めないときは problems に書いて続ける。
 */
export function scanJar(jar: string, bytes: Uint8Array, keepRecipeSource = false): JarSummary {
  return scan(jar, bytes, 0, keepRecipeSource)
}

function scan(jar: string, bytes: Uint8Array, depth: number, keepSource: boolean): JarSummary {
  const namespaces = new Set<string>()
  const assets: string[] = []
  const names: string[] = []
  const files = unzipSync(bytes, {
    filter(file: UnzipFileInfo) {
      names.push(file.name)
      const ns = ASSETS_NAMESPACE.exec(file.name)
      if (ns) namespaces.add(ns[1])
      if (depth === 0 && isAssetIndexEntry(file.name)) assets.push(file.name)
      return isWantedJarEntry(file.name)
    },
  })
  const summary = summarize(jar, files, namespaces, depth, keepSource)
  summary.assets.push(...assets)
  return { ...summary, packFiles: packFilesOf(names) }
}

/**
 * jar の中身。ファイル全体（zip）か、必要な部分だけを読んで取り出したもの（partialZip.ts）。
 * どちらも structured clone で Worker に送れる
 */
export type JarContent = (
  | { readonly kind: 'zip'; readonly bytes: Uint8Array }
  | { readonly kind: 'entries'; readonly zip: ExtractedZip }
) & {
  /** レシピの JSON の文字も残すか（Almost Unified のある Modpack だけ） */
  readonly keepRecipeSource?: boolean
}

/**
 * readZipPartially で取り出した項目を展開する。結果は unzipSync に filter を付けたときと同じ。
 * 圧縮の方式が分からない項目があればエラーを投げる（unzipSync と同じ）
 */
export function inflateExtractedZip(zip: ExtractedZip): Record<string, Uint8Array> {
  const files: Record<string, Uint8Array> = {}
  for (const entry of zip.entries) {
    if (entry.compression === 0) files[entry.name] = entry.data.slice()
    else if (entry.compression === 8) {
      files[entry.name] = inflateSync(entry.data, { out: new Uint8Array(entry.originalSize) })
    } else throw new Error(`unknown compression type ${entry.compression}`)
  }
  return files
}

/** jar を読む。中身がファイル全体でも、取り出した項目でも、結果は同じ */
export function scanJarContent(jar: string, content: JarContent): JarSummary {
  if (content.kind === 'zip') return scanJar(jar, content.bytes, content.keepRecipeSource)
  const namespaces = new Set<string>()
  for (const name of content.zip.names) {
    const ns = ASSETS_NAMESPACE.exec(name)
    if (ns) namespaces.add(ns[1])
  }
  const summary = summarize(jar, inflateExtractedZip(content.zip), namespaces, 0, content.keepRecipeSource ?? false)
  summary.assets.push(...content.zip.names.filter(isAssetIndexEntry))
  return { ...summary, packFiles: packFilesOf(content.zip.names) }
}

function summarize(jar: string, files: Record<string, Uint8Array>, namespaces: Set<string>, depth: number, keepSource: boolean): JarSummary {
  const summary = emptySummary(jar)
  const problems = summary.problems
  const collector = new DataFolderCollector()
  // jar の中の jar のレシピとタグ。名前の順では META-INF/ が data/ より前に来るので、外の jar の分を読み終えてから足す
  const nestedData: JarSummary[] = []
  // jar の中の jar の物のデータ。タグと同じく、外の jar の分のあとに足す
  const nestedItemData: (ItemDataFiles | undefined)[] = []
  const read = (name: string): string | null => (files[name] ? text(files[name]) : null)

  // Mod の情報
  const manifest = read(MANIFEST)
  const neoforgeToml = read(NEOFORGE_MODS_TOML)
  const toml = neoforgeToml ?? read(FORGE_MODS_TOML)
  const fabric = read(FABRIC_MOD_JSON)
  if (toml !== null) summary.mods.push(...modsFromToml(toml, jar, manifest, neoforgeToml !== null ? 'neoforge' : 'forge'))
  else if (fabric !== null) summary.mods.push(...modsFromFabricJson(fabric, jar))

  for (const name of Object.keys(files).sort()) {
    const data = files[name]
    const lang = LANG_PATH.exec(name)
    if (lang) {
      const code = lang[2].toLowerCase() as LangCode
      try {
        const names = pickNames(parseLenientJson(text(data)))
        if (names) Object.assign(summary.lang[code], names)
        else problems.push(`${name}: 翻訳ファイルの形が違います`)
      } catch {
        problems.push(`${name}: JSON として読めません`)
      }
      continue
    }
    const blockState = BLOCKSTATE_PATH.exec(name)
    if (blockState) {
      try {
        summary.blockStates[`${blockState[1]}:${blockState[2]}`] = parseLenientJson(text(data)) as JsonValue
      } catch {
        problems.push(`${name}: JSON として読めません`)
      }
      continue
    }
    const recipe = RECIPE_PATH.exec(name)
    if (recipe) {
      // ファイルの ID は、読まない種類のものも数える（TP-RECIPE-ORDER）
      addRecipeFileId(summary.recipeFiles, name)
      // 読み方の表にない種類のレシピは、JSON のまま残す（KubeJS のスクリプトが元にする。TP-KJS-FOR-EACH）。
      // 読めないレシピは問題にしない（計算は初期値で続く）
      const id = `${recipe[1]}:${recipe[2]}`
      let json: unknown = null
      try {
        json = parseLenientJson(text(data))
      } catch {
        // 読めないファイルも、優先度の低い同じ ID のレシピを隠す
      }
      const r = readRecipe(id, json, keepSource)
      if (r) collector.addRecipe(name, r)
      else collector.addOther(name, otherRecipe(id, json) ?? unreadableRecipe(id))
      continue
    }
    const tag = tagFileOf(name)
    if (tag) {
      // 読めないタグは問題にしない（材料のタグが分からないだけ）
      try {
        const file = readItemTagFile(parseLenientJson(text(data)))
        if (file) collector.addTag(name, tag, file)
      } catch {
        // 読めないタグは使わない
      }
      continue
    }
    if (itemDataFileOf(name)) {
      // 読めない物のデータは使わない（ゲームも読まない）
      try {
        readItemDataFile(summary.itemData, name, parseLenientJson(text(data)))
      } catch {
        // 読めないファイルは使わない
      }
      continue
    }
    if (NESTED_JAR_PATH.test(name) && depth < MAX_NESTED_DEPTH) {
      const nestedName = `${jar}!/${name}`
      try {
        const nested = scan(nestedName, data, depth + 1, keepSource)
        mergeInto(summary, nested, namespaces)
        nestedData.push(nested)
        summary.recipeFiles.recipes.push(...(nested.recipeFiles?.recipes ?? []))
        summary.recipeFiles.recipe.push(...(nested.recipeFiles?.recipe ?? []))
        nestedItemData.push(nested.itemData)
      } catch (e) {
        problems.push(`${name}: jar として読めません（${e instanceof Error ? e.message : String(e)}）`)
      }
    }
  }

  collector.addNested(nestedData)
  // data map のファイルは外の jar の分のあとに足す。同じ ID のエンチャントは外の jar のものを使う
  if (nestedItemData.length > 0) {
    const outer = { ...summary.itemData.enchantments }
    for (const d of nestedItemData) mergeItemData(summary.itemData, d)
    Object.assign(summary.itemData.enchantments, outer)
  }
  summary.namespaces.push(...[...namespaces].sort())
  return { ...summary, ...collector.all, dataFolders: collector.folders }
}

/**
 * jar の中の jar の結果を、外の jar の結果に足す。外の jar にあるものを優先する。
 * レシピとタグは、summarize の最後に足す（DataFolderCollector.addNested）
 */
function mergeInto(target: JarSummary, nested: JarSummary, namespaces: Set<string>): void {
  target.mods.push(...nested.mods)
  for (const ns of nested.namespaces) namespaces.add(ns)
  for (const code of LANG_CODES) {
    target.lang[code] = { ...nested.lang[code], ...target.lang[code] }
  }
  for (const [id, def] of Object.entries(nested.blockStates)) {
    if (!(id in target.blockStates)) target.blockStates[id] = def
  }
  target.problems.push(...nested.problems.map((p) => `${nested.jar}: ${p}`))
}
