// データパック（docs/create-throughput.md の TP-RECIPE-DATAPACKS。#334）。
// ワールドのデータパック（saves/<ワールド>/datapacks/）と、データパックを足す Mod のフォルダ（OpenLoader）を探し、
// ゲームが重ねる順（level.dat の DataPacks の並び）に並べる。読むのは、利用者が選んだ Modpack のフォルダの中だけ。
// フォルダのデータパックの data/ を読む処理は、kubejs/data/ と同じもの（readDataFolder）を使う。

import { parseNbtFile } from '../nbt'
import type { NbtTag } from '../../domain/nbt'
import { FileNotFoundError, isDirectoryEntry, type FileSource } from '../fileSource'
import { parseLenientJson } from './jarScanner'
import { emptyItemData, itemDataFileOf, readItemDataFile, type ItemDataFiles } from './itemData'
import { DataFolderCollector, type DataFolders } from './dataFolders'
import { readItemTagFile, tagFileOf, type TagFileSet } from './itemTags'
import type { ModInfo } from './modMetadata'
import { RECIPE_PATH, addRecipeFileId, emptyRecipeFileIds, otherRecipe, unreadableRecipe, readRecipe, type OtherRecipe, type ProcessingRecipe, type RecipeFileIds } from './recipes'

/** ワールドのフォルダ */
export const SAVES_DIR = 'saves'

/** フォルダをたどる深さ */
const MAX_DEPTH = 8

/**
 * dir の下のファイルを名前順にたどる。フォルダがなければ何もしない。読めないファイルは problems に書いて続ける
 */
export async function walkFiles(
  source: FileSource,
  dir: string,
  file: (path: string) => Promise<void>,
  problems: string[],
  depth = 0,
): Promise<void> {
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
      if (depth < MAX_DEPTH) await walkFiles(source, path, file, problems, depth + 1)
      continue
    }
    try {
      await file(path)
    } catch (e) {
      problems.push(`${path}: 読めません（${e instanceof Error ? e.message : String(e)}）`)
    }
  }
}

/** フォルダのデータパック（または kubejs/）の data/ を読んだ結果 */
export interface DataFolderContent extends TagFileSet {
  readonly recipes: ProcessingRecipe[]
  /** 読み方の表にない種類のレシピ（TP-KJS-FOR-EACH。#376） */
  readonly otherRecipes?: OtherRecipe[]
  /** data/<ns>/recipes/（1.21 は recipe/）のレシピのファイルの ID（読まない種類のものも。TP-RECIPE-ORDER） */
  readonly recipeFiles: RecipeFileIds
  /** data/<ns>/enchantment/ のエンチャントと、NeoForge の物の data map（itemData.ts。#333） */
  readonly itemData: ItemDataFiles
  /** レシピとタグを、フォルダの名前ごとに分けたもの（TP-RECIPE-FOLDER） */
  readonly dataFolders?: DataFolders
  readonly problems: string[]
}

/** root/data/ のレシピ（読み方の表にある種類）とタグ（アイテム・ブロック・液体）、物のデータ（エンチャント・data map）を読む */
export async function readDataFolder(source: FileSource, root: string, keepRecipeSource = false): Promise<DataFolderContent> {
  const collector = new DataFolderCollector()
  const recipeFiles = emptyRecipeFileIds()
  const itemData = emptyItemData()
  const problems: string[] = []
  const decoder = new TextDecoder('utf-8')
  await walkFiles(
    source,
    `${root}/data`,
    async (path) => {
      const relative = path.slice(root.length + 1)
      const tag = tagFileOf(relative)
      if (tag) {
        const file = readItemTagFile(parseLenientJson(decoder.decode(await source.read(path))))
        if (file) collector.addTag(relative, tag, file)
        return
      }
      if (itemDataFileOf(relative)) {
        readItemDataFile(itemData, relative, parseLenientJson(decoder.decode(await source.read(path))))
        return
      }
      const m = RECIPE_PATH.exec(relative)
      if (!m) return
      const id = `${m[1]}:${m[2]}`
      let data: unknown
      try {
        data = parseLenientJson(decoder.decode(await source.read(path)))
      } catch (e) {
        // 読めないファイルも、優先度の低い同じ ID のレシピを隠す（TP-RECIPE-SOURCES）
        collector.addOther(relative, unreadableRecipe(id))
        throw e
      }
      // 読めたファイルは、読まない種類のものも数える（TP-RECIPE-ORDER。読めないファイルはゲームも読まない）
      addRecipeFileId(recipeFiles, relative)
      const recipe = readRecipe(id, data, keepRecipeSource)
      if (recipe) collector.addRecipe(relative, recipe)
      else collector.addOther(relative, otherRecipe(id, data) ?? unreadableRecipe(id))
    },
    problems,
  )
  return { ...collector.all, dataFolders: collector.folders, recipeFiles, itemData, problems }
}

/** データパックの置き場所 */
export interface DataPackLocation {
  /** ゲームでのパックの ID（`file/<名前>`）。OpenLoader は `openloader/<Modpack のフォルダからのパス>`（ゲームでは絶対パス）、1.18.2・1.20.1 では `data/<名前>` */
  readonly id: string
  /** Modpack のフォルダからのパス */
  readonly path: string
  /** zip（jar）か。フォルダなら false */
  readonly zip: boolean
  readonly origin: 'world' | 'openloader'
}

/** dir の下の項目の名前。なければ空 */
async function listOrEmpty(source: FileSource, dir: string): Promise<string[]> {
  try {
    return [...(await source.list(dir))].sort()
  } catch (e) {
    if (e instanceof FileNotFoundError) return []
    throw e
  }
}

/** saves/ の下のワールド（フォルダの名前。名前順） */
export async function listWorlds(source: FileSource): Promise<string[]> {
  return (await listOrEmpty(source, SAVES_DIR)).filter(isDirectoryEntry).map((name) => name.slice(0, -1))
}

/**
 * ワールドのデータパック（saves/<ワールド>/datapacks/）。`.zip` のファイルと、`pack.mcmeta` のあるフォルダ
 * （`FolderRepositorySource`。ID は `file/<名前>`）。zip の pack.mcmeta は、開いてから調べる
 */
export async function findWorldDataPacks(source: FileSource, world: string): Promise<DataPackLocation[]> {
  const dir = `${SAVES_DIR}/${world}/datapacks`
  const out: DataPackLocation[] = []
  for (const name of await listOrEmpty(source, dir)) {
    if (isDirectoryEntry(name)) {
      const folder = name.slice(0, -1)
      if ((await listOrEmpty(source, `${dir}/${folder}`)).includes('pack.mcmeta')) {
        out.push({ id: `file/${folder}`, path: `${dir}/${folder}`, zip: false, origin: 'world' })
      }
    } else if (name.endsWith('.zip')) {
      out.push({ id: `file/${name}`, path: `${dir}/${name}`, zip: true, origin: 'world' })
    }
  }
  return out
}

/** OpenLoader が中に入らないフォルダの名前（`INVALID_FOLDERS`） */
const OPENLOADER_SKIPPED = new Set(['data', 'assets'])

/** OpenLoader の設定のうち、データパックに使うもの */
interface OpenLoaderOptions {
  readonly enabled: boolean
  /** `datapacks/` も見るか（1.21.1） */
  readonly datapacksDir: boolean
  /** 追加の場所（書いてあるまま） */
  readonly additional: readonly string[]
}

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v)

/** 設定を読む。ファイルがない・読めないときは、OpenLoader と同じく初期値を使う */
async function readOpenLoaderOptions(source: FileSource, nested: boolean): Promise<OpenLoaderOptions> {
  let data: unknown = null
  try {
    data = parseLenientJson(new TextDecoder().decode(await source.read(nested ? 'config/openloader/options.json' : 'config/openloader/advanced_options.json')))
  } catch {
    // 初期値を使う
  }
  const root = isRecord(data) ? data : {}
  const strings = (v: unknown) => (Array.isArray(v) ? v.filter((x) => typeof x === 'string') : [])
  if (!nested) {
    const packs = isRecord(root.dataPacks) ? root.dataPacks : {}
    return { enabled: packs.enabled !== false, datapacksDir: false, additional: strings(packs.additionalFolders) }
  }
  const value = (key: string) => (isRecord(root[key]) ? root[key].value : undefined)
  return { enabled: value('load_data_packs') !== false, datapacksDir: value('load_datapacks_dir') !== false, additional: strings(value('additional_locations')) }
}

/** ゲームのフォルダからのパス（`/` 区切り）。外の場所（絶対パス・`..`）なら null */
function insidePath(path: string): string | null {
  const parts = path.replaceAll('\\', '/').split('/').filter((p) => p !== '' && p !== '.')
  return /^([a-z]:|[\\/])/i.test(path) || parts.includes('..') || parts.length === 0 ? null : parts.join('/')
}

/** 見つけた OpenLoader のデータパックと、読まなかった場所 */
export interface OpenLoaderPacks {
  readonly packs: DataPackLocation[]
  readonly skipped: string[]
}

/**
 * OpenLoader のデータパック（#334・#376）。パックは `.zip`・`.jar`（大文字小文字は見ない）のファイルと、`pack.mcmeta` のあるフォルダ。
 * - 1.21.1（21.1.5）：`datapacks/`、`config/openloader/packs/`、設定の追加の場所を探す。パックでないフォルダは中へたどる。
 *   フォルダのパックは data/ があるものだけ（zip は開いてから、pack.mcmeta と data/ を調べる）
 * - 1.18.2（12.0.1）と 1.20.1（19.0.5。#494）：`config/openloader/data/` と、設定の追加のフォルダの、すぐ下だけを見る。data/ は調べない。ID は `data/<名前>`
 */
export async function findOpenLoaderPacks(source: FileSource, minecraft: string | null): Promise<OpenLoaderPacks> {
  const nested = minecraft !== '1.18.2' && minecraft !== '1.20.1'
  const options = await readOpenLoaderOptions(source, nested)
  if (!options.enabled) return { packs: [], skipped: [] }
  const found = new Map<string, DataPackLocation>()
  const skipped: string[] = []
  const add = (path: string, zip: boolean) => {
    const id = nested ? `openloader/${path}` : `data/${path.slice(path.lastIndexOf('/') + 1)}`
    found.set(id, { id, path, zip, origin: 'openloader' })
  }
  const isZip = (name: string) => /\.(zip|jar)$/i.test(name)
  const visit = async (path: string, entries: string[], depth: number): Promise<void> => {
    if (entries.includes('pack.mcmeta') && (nested || depth > 0)) {
      if (!nested || entries.includes('data/')) add(path, false)
      return
    }
    if (depth >= (nested ? MAX_DEPTH + 1 : 1)) return
    for (const name of entries) {
      if (isDirectoryEntry(name)) {
        const folder = name.slice(0, -1)
        if (nested && OPENLOADER_SKIPPED.has(folder)) continue
        await visit(`${path}/${folder}`, await listOrEmpty(source, `${path}/${folder}`), depth + 1)
      } else if (isZip(name)) add(`${path}/${name}`, true)
    }
  }
  const dirs = nested ? [...(options.datapacksDir ? ['datapacks'] : []), 'config/openloader/packs'] : ['config/openloader/data']
  for (const location of options.additional) {
    const path = insidePath(location)
    if (path === null) skipped.push(`OpenLoader の追加の場所「${location}」（Modpack のフォルダの外）`)
    else if (nested && isZip(path)) {
      const slash = path.lastIndexOf('/')
      if ((await listOrEmpty(source, path.slice(0, Math.max(slash, 0)))).includes(path.slice(slash + 1))) add(path, true)
    } else dirs.push(path)
  }
  for (const dir of dirs) await visit(dir, await listOrEmpty(source, dir), 0)
  return { packs: [...found.values()], skipped }
}

/** level.dat の `Data.DataPacks`（使うパックの並び、使わないパック） */
export interface LevelDataPacks {
  /** 使うパックの ID（優先度の低い順） */
  readonly enabled: readonly string[]
  readonly disabled: readonly string[]
}

function child(tag: NbtTag | undefined, key: string): NbtTag | undefined {
  return tag?.type === 'compound' ? tag.value.get(key) : undefined
}

function stringList(tag: NbtTag | undefined): string[] {
  if (tag?.type !== 'list') return []
  return tag.value.flatMap((v) => (v.type === 'string' ? [v.value] : []))
}

/** saves/<ワールド>/level.dat の DataPacks を読む。ファイルがない・項目がなければ null */
export async function readLevelDataPacks(source: FileSource, world: string): Promise<LevelDataPacks | null> {
  let bytes: Uint8Array
  try {
    bytes = new Uint8Array(await source.read(`${SAVES_DIR}/${world}/level.dat`))
  } catch (e) {
    if (e instanceof FileNotFoundError) return null
    throw e
  }
  const file = await parseNbtFile(bytes)
  const packs = child(child(file.root, 'Data'), 'DataPacks')
  if (!packs) return null
  return { enabled: stringList(child(packs, 'Enabled')), disabled: stringList(child(packs, 'Disabled')) }
}

/** level.dat のパックの ID が、見つけたパックか（OpenLoader の ID は絶対パスなので、後ろが Modpack のフォルダからのパスと合うか） */
function sameId(levelId: string, pack: DataPackLocation): boolean {
  if (pack.origin === 'world' || !pack.id.startsWith('openloader/')) return levelId === pack.id
  if (!levelId.startsWith('openloader/')) return false
  const path = levelId.replaceAll('\\', '/')
  return path.endsWith(`/${pack.path}`)
}

/** Fabric が Mod の jar をまとめたパックの ID（1.18.2 は `Fabric Mods`、新しい版は `fabric`） */
const FABRIC_PACKS = new Set(['Fabric Mods', 'fabric'])

/**
 * 見つけたパックを、ゲームが重ねる順（優先度の低い順）に並べる（`MinecraftServer.configurePackRepository`）。
 * level.dat の使うパックの並びのあとに、どちらにも書いていない新しいパックを足す（ワールドのもの → OpenLoader のもの。それぞれ ID の順）。
 * belowMods は、Mod の jar より優先度の低いパックの数（前から数える）。Fabric は、Mod の jar をまとめたパックも並びに入れるので、
 * それより前のパックは jar より下になる。並びになければ（新しいワールド）、ワールドのパックの後、OpenLoader のパックの前に入れる。
 * Minecraft 1.20.1 からは、新しいパックをワールドのものかによらず ID の順に足す（`data/…` の OpenLoader は `file/…` のワールドより下。#494）。
 * 使わないパックに書いてあるものは除く（OpenLoader のパックは外せないので除かない）。level がなければ、どれも新しいパックとする
 */
export function orderDataPacks(
  found: readonly DataPackLocation[],
  level: LevelDataPacks | null,
  fabric = false,
  minecraft: string | null = null,
): { packs: DataPackLocation[]; skipped: string[]; belowMods: number } {
  const packs: DataPackLocation[] = []
  const skipped: string[] = []
  const taken = new Set<DataPackLocation>()
  let belowMods: number | null = null
  for (const id of level?.enabled ?? []) {
    if (fabric && FABRIC_PACKS.has(id)) belowMods = packs.length
    const pack = found.find((p) => !taken.has(p) && sameId(id, p))
    if (!pack) continue
    taken.add(pack)
    packs.push(pack)
  }
  const byId = (a: DataPackLocation, b: DataPackLocation) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)
  const groups: DataPackLocation['origin'][][] = minecraft === '1.20.1' ? [['world', 'openloader']] : [['world'], ['openloader']]
  for (const group of groups) {
    // Fabric は、並びにない Mod の jar のパックを、ワールドのパックの後、OpenLoader のパックの前に入れる
    if (fabric && group[0] === 'openloader') belowMods ??= packs.length
    for (const pack of found.filter((p) => group.includes(p.origin) && !taken.has(p)).sort(byId)) {
      if (pack.origin === 'world' && level?.disabled.some((id) => sameId(id, pack))) {
        skipped.push(`${pack.id}（level.dat で使わないパック）`)
        continue
      }
      packs.push(pack)
    }
  }
  return { packs, skipped, belowMods: belowMods ?? 0 }
}

/**
 * kubejs/data/ を入れる場所（packs の何番目の前か）。1.21 の KubeJS（2101）は、最後の zip のパックのすぐ後
 * （`KubeFileResourcePack.findAfterModsIndex`。Mod の jar はフォルダとして読まれるので数えない）。ほかの版は、いちばん上
 * （1.18.2 の KubeJS 1802 の `ServerScriptManager.wrapResourceManager`）
 */
export function kubejsDataIndex(packs: readonly { readonly zip: boolean }[], minecraft: string | null): number {
  const [major = 0, minor = 0] = (minecraft ?? '').split('.').map(Number)
  if (major === 1 && minor === 21) {
    for (let i = packs.length - 1; i >= 0; i--) if (packs[i]!.zip) return i + 1
  }
  return packs.length
}

/** OpenLoader のフォルダを読むか。読まなければ理由（調べたのは NeoForge 1.21.1 の OpenLoader 21.1.5、Forge 1.20.1 の 19.0.5、Fabric 1.18.2 の 12.0.1） */
export function openLoaderSupport(mods: readonly ModInfo[], minecraft: string | null): { read: boolean; note: string | null } {
  const mod = mods.find((m) => m.modId === 'openloader')
  if (!mod) return { read: false, note: null }
  if (minecraft === '1.21.1' || (minecraft === '1.18.2' && mod.loader === 'fabric') || (minecraft === '1.20.1' && mod.loader === 'forge')) return { read: true, note: null }
  const version = mod.version ? ` ${mod.version}` : ''
  return { read: false, note: `OpenLoader${version}（Minecraft ${minecraft ?? 'の版が分からない'}）のフォルダは読まない（調べたのは 1.21.1 と、Forge の 1.20.1、Fabric の 1.18.2 のもの）` }
}

/** 読んだデータパック1つ */
export interface LoadedDataPack extends TagFileSet {
  readonly id: string
  readonly path: string
  readonly zip: boolean
  readonly recipes: readonly ProcessingRecipe[]
  readonly otherRecipes?: readonly OtherRecipe[]
  readonly recipeFiles: RecipeFileIds
  /** エンチャントと NeoForge の物の data map（#333）。zip は jar と同じく開いて読んだもの */
  readonly itemData: ItemDataFiles
}

/** 読んだデータパックのまとめ */
export interface LoadedDataPacks {
  /** Modpack にあるワールド（名前順） */
  readonly worlds: readonly string[]
  /** データパックを読んだワールド。選んでいなければ null */
  readonly world: string | null
  /** 読んだパック（優先度の低い順） */
  readonly packs: readonly LoadedDataPack[]
  /** kubejs/data/ を入れる場所（packs の何番目の前か） */
  readonly kubejsIndex: number
  /** ゲームが使うデータパックに、読めていないものがあるか（使わないパックだけなら false） */
  readonly unread?: boolean
  /** Mod の jar より優先度の低いパックの数（packs の前から。Fabric だけ） */
  readonly belowMods: number
  /** 読まなかったパックとその理由 */
  readonly skipped: readonly string[]
}
