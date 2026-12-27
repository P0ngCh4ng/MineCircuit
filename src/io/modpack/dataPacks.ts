// データパック（docs/create-throughput.md の TP-RECIPE-DATAPACKS。#334）。
// ワールドのデータパック（saves/<ワールド>/datapacks/）と、データパックを足す Mod のフォルダ（OpenLoader）を探し、
// ゲームが重ねる順（level.dat の DataPacks の並び）に並べる。読むのは、利用者が選んだ Modpack のフォルダの中だけ。
// フォルダのデータパックの data/ を読む処理は、kubejs/data/ と同じもの（readDataFolder）を使う。

import { parseNbtFile } from '../nbt'
import type { NbtTag } from '../../domain/nbt'
import { FileNotFoundError, isDirectoryEntry, type FileSource } from '../fileSource'
import { parseLenientJson } from './jarScanner'
import { emptyItemData, itemDataFileOf, readItemDataFile, type ItemDataFiles } from './itemData'
import { mergeItemTagFile, readItemTagFile, tagFileOf, tagsOfKind, type ItemTagFiles, type TagFileSet } from './itemTags'
import type { ModInfo } from './modMetadata'
import { RECIPE_PATH, addRecipeFileId, emptyRecipeFileIds, readRecipe, type ProcessingRecipe, type RecipeFileIds } from './recipes'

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
  /** data/<ns>/recipes/（1.21 は recipe/）のレシピのファイルの ID（読まない種類のものも。TP-RECIPE-ORDER） */
  readonly recipeFiles: RecipeFileIds
  /** data/<ns>/enchantment/ のエンチャントと、NeoForge の物の data map（itemData.ts。#333） */
  readonly itemData: ItemDataFiles
  readonly problems: string[]
}

/** root/data/ のレシピ（読み方の表にある種類）とタグ（アイテム・ブロック・液体）、物のデータ（エンチャント・data map）を読む */
export async function readDataFolder(source: FileSource, root: string): Promise<DataFolderContent> {
  const recipes: ProcessingRecipe[] = []
  const recipeFiles = emptyRecipeFileIds()
  const tagSet = { itemTags: {} as ItemTagFiles, blockTags: {} as ItemTagFiles, fluidTags: {} as ItemTagFiles }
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
    },
    problems,
  )
  return { recipes, recipeFiles, ...tagSet, itemData, problems }
}

/** データパックの置き場所 */
export interface DataPackLocation {
  /** ゲームでのパックの ID（`file/<名前>`）。OpenLoader は `openloader/<Modpack のフォルダからのパス>`（ゲームでは絶対パス） */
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

/** OpenLoader が探すフォルダ（OpenLoader 21.1.5 の `OpenLoaderRepositorySource`。この順に探す） */
export const OPENLOADER_DIRS: readonly string[] = ['datapacks', 'config/openloader/packs']

/** OpenLoader が中に入らないフォルダの名前（`INVALID_FOLDERS`） */
const OPENLOADER_SKIPPED = new Set(['data', 'assets'])

/**
 * OpenLoader のデータパック（#334）。探すフォルダの中を、パックでないフォルダはたどって探す。
 * パックは `.zip`・`.jar`（大文字小文字は見ない）のファイルと、`pack.mcmeta` のあるフォルダ。
 * フォルダのパックは data/ があるものだけ（zip は開いてから、pack.mcmeta と data/ を調べる）
 */
export async function findOpenLoaderPacks(source: FileSource): Promise<DataPackLocation[]> {
  const out: DataPackLocation[] = []
  const visit = async (path: string, entries: string[], depth: number): Promise<void> => {
    if (entries.includes('pack.mcmeta')) {
      if (entries.includes('data/')) out.push({ id: `openloader/${path}`, path, zip: false, origin: 'openloader' })
      return
    }
    for (const name of entries) {
      if (isDirectoryEntry(name)) {
        const folder = name.slice(0, -1)
        if (OPENLOADER_SKIPPED.has(folder) || depth >= MAX_DEPTH) continue
        await visit(`${path}/${folder}`, await listOrEmpty(source, `${path}/${folder}`), depth + 1)
      } else if (/\.(zip|jar)$/i.test(name)) {
        out.push({ id: `openloader/${path}/${name}`, path: `${path}/${name}`, zip: true, origin: 'openloader' })
      }
    }
  }
  for (const dir of OPENLOADER_DIRS) await visit(dir, await listOrEmpty(source, dir), 0)
  return out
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
  if (pack.origin === 'world') return levelId === pack.id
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
 * それより前のパックは jar より下になる。並びになければ（新しいワールド）、Fabric は最後に入れる。
 * 使わないパックに書いてあるものは除く（OpenLoader のパックは外せないので除かない）。level がなければ、どれも新しいパックとする
 */
export function orderDataPacks(
  found: readonly DataPackLocation[],
  level: LevelDataPacks | null,
  fabric = false,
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
  for (const origin of ['world', 'openloader'] as const) {
    for (const pack of found.filter((p) => p.origin === origin && !taken.has(p)).sort(byId)) {
      if (origin === 'world' && level?.disabled.some((id) => sameId(id, pack))) {
        skipped.push(`${pack.id}（level.dat で使わないパック）`)
        continue
      }
      packs.push(pack)
    }
  }
  return { packs, skipped, belowMods: belowMods ?? (fabric ? packs.length : 0) }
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

/** OpenLoader のフォルダを読むか。読まなければ理由（調べたのは NeoForge 1.21.1 の OpenLoader 21.1.5） */
export function openLoaderSupport(mods: readonly ModInfo[], minecraft: string | null): { read: boolean; note: string | null } {
  const mod = mods.find((m) => m.modId === 'openloader')
  if (!mod) return { read: false, note: null }
  if (minecraft === '1.21.1') return { read: true, note: null }
  const version = mod.version ? ` ${mod.version}` : ''
  return { read: false, note: `OpenLoader${version}（Minecraft ${minecraft ?? 'の版が分からない'}）のフォルダは読まない（調べたのは 1.21.1 のもの）` }
}

/** 読んだデータパック1つ */
export interface LoadedDataPack extends TagFileSet {
  readonly id: string
  readonly path: string
  readonly zip: boolean
  readonly recipes: readonly ProcessingRecipe[]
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
  /** Mod の jar より優先度の低いパックの数（packs の前から。Fabric だけ） */
  readonly belowMods: number
  /** 読まなかったパックとその理由 */
  readonly skipped: readonly string[]
}
