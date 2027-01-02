// Modpack のフォルダの mods/*.jar を読み、Modpack を作る（docs/design.md「Modpack / ModpackLoader」）。
// jar の外の翻訳（resourcepacks/、ModTranslations/、kubejs/）も読み、jar の翻訳の上に重ねる（langPacks.ts）。
// KubeJS のスクリプトで登録したブロックの namespace と、ブロックのテクスチャも読む（kubejs.ts）。
// Custom Machinery の機械の見た目も読む（customMachinery.ts）。
// KubeJS のスクリプトは、渡された ScriptRunner（画面では Worker）で動かし、レシピとタグを集める（kubejsScripts/。#145）。
// jar を開く処理（scan）は差し替えられる。画面では Web Worker で開き、テストではその場で開く。
// 読んだ結果は jar ごとに保存し（JarCache）、2回目からは変わった jar だけを読み直す。
// 最後に Minecraft 本体の jar を、Modpack のフォルダと利用者が選んだゲームのフォルダから探して読む（vanillaAssets.ts）。

import type { AssetLocation } from '../assets/modpackAssetReader'
import { FileNotFoundError, isDirectoryEntry, type FileSource, type FileStat } from '../fileSource'
import { ALMOST_UNIFIED, ALMOST_UNIFIED_DIR, unifyConfigOf, type UnifyConfigFiles } from './almostUnified'
import { isWantedJarEntry, parseLenientJson, scanJarContent, type JarContent, type JarSummary } from './jarScanner'
import { readMachineAppearances } from './customMachinery'
import { KUBEJS_STARTUP_DIR, readKubeJsStartup, type KubeJsStartup } from './kubejs'
import {
  SAVES_DIR,
  findOpenLoaderPacks,
  findWorldDataPacks,
  kubejsDataIndex,
  listWorlds,
  openLoaderSupport,
  orderDataPacks,
  readDataFolder,
  readLevelDataPacks,
  type DataPackLocation,
  type LevelDataPacks,
  type LoadedDataPack,
  type LoadedDataPacks,
} from './dataPacks'
import { KUBEJS_DATA_DIR, KUBEJS_SERVER_DIR, readKubeJsRecipes } from './kubejsRecipes'
import { orderScripts, readScriptFolder, readsRecipeJson, readsRecipes, usesGlobal } from './kubejsScripts/scriptFiles'
import { kubejsFluidBucket, registryKey, type ScriptRegistry, type ScriptRunner, type ScriptRunOutput } from './kubejsScripts/scriptTypes'
import { dumpedRecipesOf, readDumpedRecipes } from './dumpedRecipes'
import { emptyItemData } from './itemData'
import { conditionConfigPaths, emptyRecipeFileIds, runtimeRecipes, type ConditionConfigs } from './recipes'
import { findLangPacks, hasNames, langPackFromSummary, readFolderLangPack, type LangPack, type LangPackLocation } from './langPacks'
import { findLoaderJar, packLoader } from './loaderJar'
import { baseRecipeSources, Modpack, type ModpackProblem } from './modpack'
import type { ModLoader } from './modMetadata'
import { MODS_DIR } from './modpackFolder'
import { readZipPartially, ZipLayoutError, type RangeReader } from './partialZip'
import {
  findAssetIndex,
  findClientJar,
  findJaJpObject,
  modpackMinecraftVersion,
  readJaJpObject,
  soleInstalledVersion,
  type ClientJarLocation,
  type VanillaLoadResult,
} from './vanillaAssets'

/** Minecraft 本体の jar を探すフォルダ（利用者が選んだ、ランチャーのゲームのフォルダ） */
export interface GameFolder {
  /** 画面に出す名前 */
  readonly name: string
  readonly source: FileSource
}

/** Modpack のフォルダで本体の jar を見つけたときの、場所の名前 */
export const MODPACK_FOLDER_LABEL = 'Modpack のフォルダ'

/**
 * jar を開いて読む関数。content はファイル全体か、必要な部分だけを取り出したもの。
 * content のバイト列は渡したあと使わない（Worker へ移してよい）
 */
export type JarScanner = (jar: string, content: JarContent) => Promise<JarSummary>

/** jar ごとの読んだ結果の保存先。ブラウザでは IndexedDB（indexedDbJarCache.ts） */
export interface JarCache {
  get(key: string): Promise<JarSummary | null>
  put(key: string, summary: JarSummary): Promise<void>
}

/** 読み込みの進み具合 */
export interface ModpackLoadProgress {
  /** 終わった jar とリソースパックの数 */
  readonly done: number
  /** jar とリソースパック（ModTranslations/ を含む）の数と、Minecraft 本体の 1 */
  readonly total: number
  /** 保存した結果を使った jar と zip のリソースパック（と Minecraft 本体の jar）の数 */
  readonly fromCache: number
  /** いま読んでいる jar のファイル名、またはリソースパックのパス。終わったら null */
  readonly current: string | null
}

export interface ModpackLoaderOptions {
  /** 保存先。null なら毎回すべて読む */
  cache?: JarCache | null
  /** jar を開く関数。省略するとその場で開く（scanJar） */
  scan?: JarScanner
  onProgress?: (progress: ModpackLoadProgress) => void
  /** 途中でやめる合図。やめたら load は AbortError を投げる */
  signal?: AbortSignal
  /** Minecraft 本体の jar を探すフォルダ。Modpack のフォルダのあとに、この順で探す */
  gameFolders?: readonly GameFolder[]
  /**
   * KubeJS のスクリプトを動かす関数（画面では Worker の実装。docs/design.md「KubeJS のスクリプトを動かす」）。
   * 省略・null ならスクリプトは動かさない（その場で動かすことはしない）
   */
  scripts?: ScriptRunner | null
  /**
   * データパックを読むワールド（saves/ の下のフォルダの名前。TP-RECIPE-DATAPACKS。#334）。
   * 省略・null ならワールドのデータパックは読まない（データパックを足す Mod のフォルダは読む）
   */
  world?: string | null
}

/**
 * 保存した結果の形を変えたら上げる。上げると、保存した結果はすべて読み直しになる。
 */
export const JAR_SUMMARY_FORMAT = 39

/** 読み込みを途中でやめたときのエラー */
export class ModpackLoadAbortedError extends Error {
  constructor() {
    super('Modpack の読み込みをやめました')
    this.name = 'AbortError'
  }
}

/** FNV-1a（32bit）。jar の変化を見分けるためだけに使う */
function fnv1a(bytes: Uint8Array, start: number, end: number): string {
  let h = 0x811c9dc5
  for (let i = start; i < end; i++) {
    h ^= bytes[i]
    h = Math.imul(h, 0x01000193)
  }
  return (h >>> 0).toString(16).padStart(8, '0')
}

/** jar の末尾から見る範囲。zip は末尾に全ファイルの CRC の一覧（central directory）を持つ */
const TAIL_BYTES = 256 * 1024

/**
 * 保存の鍵。ファイルの大きさと更新時刻が分かればそれを使う（中身を読まずに済む）。
 * 分からなければ、大きさと末尾（ファイルの一覧と CRC がある）から作る。
 */
export function jarCacheKey(jar: string, stat: FileStat | null, bytes: Uint8Array | null): string {
  const base = `v${JAR_SUMMARY_FORMAT}|${jar}`
  if (stat) return `${base}|${stat.size}|${stat.lastModified}`
  if (bytes) {
    const start = Math.max(0, bytes.length - TAIL_BYTES)
    return `${base}|${bytes.length}|h${fnv1a(bytes, start, bytes.length)}`
  }
  throw new Error('jar の大きさも中身も分からないため、保存の鍵を作れません')
}

function isJar(name: string): boolean {
  return !isDirectoryEntry(name) && name.toLowerCase().endsWith('.jar')
}

function errorText(e: unknown): string {
  return e instanceof Error ? e.message : String(e)
}

/**
 * jar に書いた Mod の版（Mod の ID → 版）。版の分からない Mod は入れない。同じ Mod が2つあれば、jar の名前順で後のもの
 * （KubeJS の版ごとの決まりを選ぶのに使う。docs/create-throughput.md の TP-KJS-CREATE-VERSION。#338）
 */
export function modVersionsOf(summaries: readonly Pick<JarSummary, 'mods'>[]): Record<string, string> {
  const out: Record<string, string> = {}
  for (const s of summaries) for (const m of s.mods) if (m.version !== null) out[m.modId] = m.version
  return out
}

/** 本体の液体（1.18.2 の `Fluids` で確かめた。TP-KJS-TAGS。#344） */
const VANILLA_FLUIDS: readonly string[] = ['minecraft:empty', 'minecraft:water', 'minecraft:flowing_water', 'minecraft:lava', 'minecraft:flowing_lava']

/** 登録の手がかりに使う jar の中身 */
type RegistrySource = Pick<JarSummary, 'mods' | 'namespaces' | 'lang' | 'blockStates' | 'assets'>

/** 翻訳のキー（`item.create.shaft`）の頭が prefix なら、登録の形の ID（`create:shaft`）。ほかは null */
function langKeyId(key: string, prefix: string): string | null {
  if (!key.startsWith(prefix)) return null
  const rest = key.slice(prefix.length)
  const dot = rest.indexOf('.')
  return dot > 0 && dot < rest.length - 1 ? `${rest.slice(0, dot)}:${rest.slice(dot + 1)}` : null
}

/** アイテムのモデルのパス（`assets/create/models/item/shaft.json`）なら、登録の形の ID。ほかは null */
function itemModelId(path: string): string | null {
  const m = /^assets\/([^/]+)\/models\/item\/(.+)\.json$/.exec(path)
  return m ? registryKey(`${m[1]}:${m[2]}`) : null
}

/**
 * タグの `getObjectIds()`（TP-KJS-TAGS。#344）と、Mod が起動のときに作るレシピ（TP-RECIPE-RUNTIME。#376）に使う、登録にある ID の手がかり。
 * vanilla は本体の jar（読めなければ null。本体の液体も登録にあるとは言えない）
 */
export function scriptRegistryOf(
  summaries: readonly RegistrySource[],
  vanilla: RegistrySource | null,
  kubejs: Pick<KubeJsStartup, 'namespaces' | 'blocks'>,
): ScriptRegistry {
  const namespaces = new Set(['minecraft', ...kubejs.namespaces])
  const items = new Set<string>()
  const blocks = new Set<string>()
  const fluids = new Set<string>(vanilla ? VANILLA_FLUIDS : [])
  for (const s of vanilla ? [vanilla, ...summaries] : summaries) {
    for (const m of s.mods) namespaces.add(m.modId)
    for (const n of s.namespaces) namespaces.add(n)
    for (const table of Object.values(s.lang)) {
      for (const key of Object.keys(table)) {
        const item = langKeyId(key, 'item.')
        if (item) items.add(item)
        const fluid = langKeyId(key, 'fluid.')
        if (fluid) fluids.add(fluid)
      }
    }
    for (const path of s.assets) {
      const item = itemModelId(path)
      if (item) items.add(item)
    }
    for (const id of Object.keys(s.blockStates)) blocks.add(registryKey(id))
  }
  for (const b of kubejs.blocks) blocks.add(registryKey(b.id))
  const sorted = (set: Set<string>) => [...set].sort()
  return { namespaces: sorted(namespaces), items: sorted(items), blocks: sorted(blocks), fluids: sorted(fluids) }
}

/** Mod のローダー（その Mod の情報のファイルで決める）。Mod がない・分からなければ null（TP-KJS-FLUIDS。#342） */
export function modLoaderOf(summaries: readonly Pick<JarSummary, 'mods'>[], modId: string): ModLoader | null {
  let loader: ModLoader | null = null
  for (const s of summaries) for (const m of s.mods) if (m.modId === modId) loader = m.loader ?? null
  return loader
}

export class ModpackLoader {
  private readonly source: FileSource
  private readonly cache: JarCache | null
  private readonly scan: JarScanner
  private readonly onProgress: ((progress: ModpackLoadProgress) => void) | null
  private readonly signal: AbortSignal | null
  private readonly gameFolders: readonly GameFolder[]
  private readonly scripts: ScriptRunner | null
  private readonly world: string | null
  /** レシピの JSON の文字も残すか（Almost Unified のある Modpack だけ） */
  private keepRecipeSource = false

  constructor(source: FileSource, options: ModpackLoaderOptions = {}) {
    this.source = source
    this.cache = options.cache ?? null
    this.scan = options.scan ?? (async (jar, content) => scanJarContent(jar, content))
    this.onProgress = options.onProgress ?? null
    this.signal = options.signal ?? null
    this.gameFolders = options.gameFolders ?? []
    this.scripts = options.scripts ?? null
    this.world = options.world ?? null
  }

  /**
   * mods/*.jar を開き、Mod の情報と表示名を集める。続けて resourcepacks/ と ModTranslations/ の翻訳を読む。
   * mods/ がなければ FileNotFoundError を投げる。読めない jar やパックは Modpack.problems に入れて続ける。
   */
  async load(): Promise<Modpack> {
    const jars = (await this.source.list(MODS_DIR)).filter(isJar).sort()
    this.keepRecipeSource =
      jars.some((j) => /almost[-_ ]?unified/i.test(j)) ||
      (await this.source.list('config').catch((): string[] => [])).includes(`${ALMOST_UNIFIED}/`) ||
      (this.scripts !== null && (await readScriptFolder(this.source, KUBEJS_SERVER_DIR)).files.some(readsRecipeJson))
    const packLocations = await findLangPacks(this.source)
    // 最後の 1 は Minecraft 本体
    const total = jars.length + packLocations.length + 1
    const summaries: JarSummary[] = []
    const langPacks: LangPack[] = []
    const assetPacks: AssetLocation[] = []
    const problems: ModpackProblem[] = []
    let fromCache = 0

    for (let i = 0; i < jars.length; i++) {
      this.throwIfAborted()
      const jar = jars[i]
      this.onProgress?.({ done: i, total, fromCache, current: jar })
      try {
        const result = await this.loadArchive(`${MODS_DIR}/${jar}`, jar)
        summaries.push(result.summary)
        if (result.cached) fromCache++
      } catch (e) {
        if (e instanceof ModpackLoadAbortedError) throw e
        problems.push({ jar, message: `jar を読めませんでした（${errorText(e)}）` })
      }
    }

    for (let i = 0; i < packLocations.length; i++) {
      this.throwIfAborted()
      const location = packLocations[i]
      this.onProgress?.({ done: jars.length + i, total, fromCache, current: location.path })
      try {
        const result = await this.loadLangPack(location)
        if (hasNames(result.pack) || result.pack.problems.length > 0) langPacks.push(result.pack)
        assetPacks.push(result.assets)
        if (result.cached) fromCache++
      } catch (e) {
        if (e instanceof ModpackLoadAbortedError) throw e
        problems.push({ jar: location.path, message: `リソースパックを読めませんでした（${errorText(e)}）` })
      }
    }

    this.throwIfAborted()
    const kubejs = await readKubeJsStartup(this.source)
    for (const message of kubejs.problems) problems.push({ jar: KUBEJS_STARTUP_DIR, message })
    const kubejsRecipes = await readKubeJsRecipes(this.source, this.keepRecipeSource)
    for (const message of kubejsRecipes.problems) problems.push({ jar: KUBEJS_DATA_DIR, message })
    const machines = await readMachineAppearances(this.source)
    for (const message of machines.problems) problems.push({ jar: 'Custom Machinery の機械', message })

    this.throwIfAborted()
    this.onProgress?.({ done: total - 1, total, fromCache, current: 'Minecraft 本体' })
    const vanilla = await this.loadVanilla(summaries, problems)
    if (vanilla.cached) fromCache++
    const withLoader = await this.withLoaderJar(vanilla.result, summaries, problems)
    // 読めない jar があっても、ほかの jar で登録にあると分かる物からは作る
    const known = scriptRegistryOf(summaries, withLoader.assets?.summary ?? null, kubejs)
    const runtime = runtimeRecipes({ modVersions: modVersionsOf(summaries), items: new Set([...known.items, ...known.blocks]) })
    const registry = summaries.length === jars.length ? known : null
    const unify = await this.unifyConfig(summaries, problems)
    const base: VanillaLoadResult = {
      ...withLoader,
      ...(runtime.recipes.length > 0 ? { runtime } : {}),
      configs: await this.conditionConfigs(summaries),
      ...(unify ? { unify: { ...unify, registry } } : {}),
    }

    this.throwIfAborted()
    const dataPacks = await this.loadDataPacks(summaries, base, problems)

    this.throwIfAborted()
    const scripts = await this.runScripts(summaries, base, kubejsRecipes, dataPacks, registry, kubejs.namespaces, problems, () =>
      this.onProgress?.({ done: total - 1, total, fromCache, current: 'KubeJS のスクリプト' }),
    )

    this.throwIfAborted()
    this.onProgress?.({ done: total, total, fromCache, current: null })
    return new Modpack(
      summaries,
      this.source,
      problems,
      langPacks,
      assetPacks,
      base,
      kubejs,
      machines.machines,
      kubejsRecipes,
      scripts,
      dataPacks,
    )
  }

  /**
   * データパックを探して読む（TP-RECIPE-DATAPACKS。#334）。選んだワールドの saves/<ワールド>/datapacks/ と、
   * データパックを足す Mod（OpenLoader）のフォルダ。読むのは Modpack のフォルダの中だけ。
   * 読めないパックは problems に書いて続ける
   */
  private async loadDataPacks(
    summaries: readonly JarSummary[],
    vanilla: VanillaLoadResult | null,
    problems: ModpackProblem[],
  ): Promise<LoadedDataPacks> {
    const minecraft = vanilla?.status.version ?? null
    const worlds = await listWorlds(this.source)
    const skipped: string[] = []
    let unread = false
    const world = this.world !== null && worlds.includes(this.world) ? this.world : null
    if (this.world !== null && world === null) {
      skipped.push(`ワールド「${this.world}」が saves/ にない`)
      unread = true
    }
    const found = world ? await findWorldDataPacks(this.source, world) : []
    const openLoader = openLoaderSupport(
      summaries.flatMap((s) => s.mods),
      minecraft,
    )
    if (openLoader.read) {
      const packs = await findOpenLoaderPacks(this.source, minecraft)
      found.push(...packs.packs)
      skipped.push(...packs.skipped)
      unread ||= packs.skipped.length > 0
    }
    if (openLoader.note) {
      skipped.push(openLoader.note)
      unread = true
    }
    let level: LevelDataPacks | null = null
    if (world) {
      try {
        level = await readLevelDataPacks(this.source, world)
      } catch (e) {
        problems.push({ jar: `${SAVES_DIR}/${world}/level.dat`, message: `データパックの並びを読めませんでした（${errorText(e)}）` })
      }
    }
    const ordered = orderDataPacks(found, level, summaries.some((s) => s.mods.length > 0) && packLoader(summaries.flatMap((s) => s.mods)) === null, minecraft)
    skipped.push(...ordered.skipped)
    const packs: LoadedDataPack[] = []
    let belowMods = 0
    for (const [i, location] of ordered.packs.entries()) {
      this.throwIfAborted()
      try {
        const pack = await this.loadDataPack(location)
        if (typeof pack === 'string') skipped.push(`${location.id}（${pack}）`)
        else {
          packs.push(pack)
          if (i < ordered.belowMods) belowMods++
        }
      } catch (e) {
        if (e instanceof ModpackLoadAbortedError) throw e
        unread = true
        problems.push({ jar: location.path, message: `データパックを読めませんでした（${errorText(e)}）` })
      }
    }
    const kubejsIndex = kubejsDataIndex(packs, minecraft)
    const dumped = await this.loadDumpedRecipes(summaries, problems)
    return { worlds, world, packs: [...dumped, ...packs], kubejsIndex: dumped.length + kubejsIndex, belowMods: dumped.length + belowMods, skipped, unread }
  }

  /** Mod が起動のときに作り、フォルダに書き出したレシピを読む（GT-RECIPE-DUMP）。jar やデータパックに同じ ID があれば、そちらを使う */
  private async loadDumpedRecipes(summaries: readonly JarSummary[], problems: ModpackProblem[]): Promise<LoadedDataPack[]> {
    const packs: LoadedDataPack[] = []
    for (const dump of dumpedRecipesOf(new Set(summaries.flatMap((s) => s.mods.map((m) => m.modId))))) {
      const unreadable: string[] = []
      const pack = await readDumpedRecipes(this.source, dump, unreadable)
      problems.push(...unreadable.map((message) => ({ jar: dump.root, message })))
      if (pack) packs.push(pack)
    }
    return packs
  }

  /** レシピの条件が見る Mod の設定ファイルを読む（TP-RECIPE-CONDITIONS）。ないものは入れない */
  private async conditionConfigs(summaries: readonly JarSummary[]): Promise<ConditionConfigs> {
    const configs: Record<string, string> = {}
    for (const path of conditionConfigPaths(new Set(summaries.flatMap((s) => s.mods.map((m) => m.modId))))) {
      try {
        configs[path] = new TextDecoder('utf-8').decode(await this.source.read(path))
      } catch (e) {
        if (!(e instanceof FileNotFoundError)) throw e
      }
    }
    return configs
  }

  /** 素材をまとめる Mod（Almost Unified）の設定を読む。入っていないか、読めなければ null */
  private async unifyConfig(summaries: readonly JarSummary[], problems: ModpackProblem[]): Promise<UnifyConfigFiles | null> {
    const mod = summaries.flatMap((s) => s.mods).find((m) => m.modId === ALMOST_UNIFIED)
    if (!mod) return null
    const read = async (name: string): Promise<unknown> => {
      try {
        return parseLenientJson(new TextDecoder('utf-8').decode(await this.source.read(`${ALMOST_UNIFIED_DIR}/${name}.json`)))
      } catch {
        return null
      }
    }
    const { config, reason } = unifyConfigOf(mod, await read('unify'), await read('duplicates'))
    if (reason !== null) problems.push({ jar: ALMOST_UNIFIED_DIR, message: reason })
    return config
  }

  /** データパック1つを読む。データパックとして使われないものなら理由 */
  private async loadDataPack(location: DataPackLocation): Promise<LoadedDataPack | string> {
    const { id, path, zip } = location
    if (!zip) {
      const data = await readDataFolder(this.source, path, this.keepRecipeSource)
      return { id, path, zip, ...data }
    }
    // zip は jar と同じく開いて保存する。保存の鍵はパスで jar と分ける
    const { summary } = await this.loadArchive(path, `datapack|${path}`)
    const files = summary.packFiles
    if (!files?.meta) return 'pack.mcmeta がない'
    if (location.id.startsWith('openloader/') && !files.data) return 'data/ がない'
    const { recipes, otherRecipes, itemTags, blockTags, fluidTags, dataFolders } = summary
    return {
      id,
      path,
      zip,
      recipes,
      itemTags,
      blockTags,
      fluidTags,
      recipeFiles: summary.recipeFiles ?? emptyRecipeFileIds(),
      itemData: summary.itemData ?? emptyItemData(),
      ...(otherRecipes ? { otherRecipes } : {}),
      ...(dataFolders ? { dataFolders } : {}),
    }
  }

  /** kubejs/server_scripts/ のスクリプトを動かす。ScriptRunner がない・スクリプトがなければ null */
  private async runScripts(
    summaries: readonly JarSummary[],
    vanilla: VanillaLoadResult | null,
    kubejsRecipes: Parameters<typeof baseRecipeSources>[2],
    dataPacks: LoadedDataPacks,
    registry: ScriptRegistry | null,
    startupNamespaces: readonly string[],
    problems: ModpackProblem[],
    onStart: () => void,
  ): Promise<ScriptRunOutput | null> {
    if (!this.scripts) return null
    const read = await readScriptFolder(this.source, KUBEJS_SERVER_DIR)
    for (const message of read.problems) problems.push({ jar: KUBEJS_SERVER_DIR, message })
    if (read.files.length === 0) return null
    const modIds = new Set(['minecraft', ...summaries.flatMap((s) => s.mods.map((m) => m.modId))])
    const ordered = orderScripts(read.files, modIds)
    // 読めなかったファイルは、登録を集めるとき（readKubeJsStartup）に知らせている
    const startup = orderScripts((await readScriptFolder(this.source, KUBEJS_STARTUP_DIR)).files.filter(usesGlobal), modIds)
    const base = baseRecipeSources(summaries, vanilla, kubejsRecipes, dataPacks, problems, startupNamespaces)
    onStart()
    return this.scripts({
      files: ordered.files,
      startupFiles: startup.files,
      recipes: base.recipes,
      otherRecipes: ordered.files.some(readsRecipes) ? base.otherRecipes() : [],
      itemTags: base.itemTags,
      blockTags: base.blockTags,
      fluidTags: base.fluidTags,
      modIds: [...modIds].sort(),
      fluidBucket: kubejsFluidBucket(vanilla?.status.version ?? null, modLoaderOf(summaries, 'kubejs')),
      loader: modLoaderOf(summaries, 'kubejs'),
      modVersions: modVersionsOf(summaries),
      registry,
      ...(vanilla?.unify ? { unify: vanilla.unify, unregistered: base.unregistered() } : {}),
    })
  }

  /**
   * Minecraft 本体の jar を、Modpack のフォルダ → 選んだゲームのフォルダの順に探して読む。
   * 版は Modpack のランチャーの情報か Mod の jar から決め、分からなければフォルダにある版が1つだけのときにそれを使う。
   * 見つからなくてもエラーにはしない（本体のブロックが色付きの箱で描かれ、名前が出ないだけ）
   */
  private async loadVanilla(
    summaries: readonly JarSummary[],
    problems: ModpackProblem[],
  ): Promise<{ result: VanillaLoadResult; cached: boolean }> {
    let version: string | null = null
    try {
      version = await modpackMinecraftVersion(this.source, summaries.flatMap((s) => s.mods))
    } catch {
      // 版が分からなくても、下でフォルダにある版を探す
    }
    const folders: GameFolder[] = [{ name: MODPACK_FOLDER_LABEL, source: this.source }, ...this.gameFolders]
    for (const folder of folders) {
      this.throwIfAborted()
      let jarPath: string | null = null
      try {
        const v = version ?? (await soleInstalledVersion(folder.source))
        if (!v) continue
        const jar = await findClientJar(folder.source, v)
        if (!jar) continue
        jarPath = jar.path
        const archive = await this.loadArchive(jar.path, `minecraft|${jar.path}`, false, folder.source)
        if (archive.summary.assets.length === 0) {
          problems.push({ jar: jar.path, message: 'Minecraft 本体の jar に見た目の資産がありません' })
          continue
        }
        const jaJp = await this.loadVanillaJaJp(folder.source, v, jar)
        return {
          result: {
            status: {
              kind: 'found',
              version: v,
              where: folder.name,
              jarPath: jar.path,
              jaJp: jaJp !== null,
            },
            assets: { version: v, source: folder.source, jarPath: jar.path, summary: archive.summary, jaJp: jaJp ?? {} },
          },
          cached: archive.cached,
        }
      } catch (e) {
        if (e instanceof ModpackLoadAbortedError) throw e
        problems.push({
          jar: jarPath ?? folder.name,
          message: `Minecraft 本体の jar を読めませんでした（${errorText(e)}）`,
        })
      }
    }
    return { result: { status: { kind: 'missing', version }, assets: null }, cached: false }
  }

  /**
   * NeoForge・Forge の jar を、本体の jar と同じ順（Modpack のフォルダ → 選んだゲームのフォルダ）に探して足す。
   * 見つからなくてもエラーにはしない（共通のタグの本体の物が欠けるだけ）
   */
  private async withLoaderJar(
    vanilla: VanillaLoadResult,
    summaries: readonly JarSummary[],
    problems: ModpackProblem[],
  ): Promise<VanillaLoadResult> {
    const loader = packLoader(summaries.flatMap((s) => s.mods))
    const minecraft = vanilla.status.version
    if (!loader || !minecraft) return vanilla
    for (const source of [this.source, ...this.gameFolders.map((f) => f.source)]) {
      this.throwIfAborted()
      const path = await findLoaderJar(source, this.source, loader, minecraft)
      if (!path) continue
      try {
        const { summary } = await this.loadArchive(path, `loader|${path}`, false, source)
        return { ...vanilla, loader: summary }
      } catch (e) {
        problems.push({ jar: path, message: `Mod ローダーの jar を読めませんでした（${errorText(e)}）` })
      }
    }
    return vanilla
  }

  /**
   * 日本語の表示名を、ランチャーの資産の索引（assets/indexes/）から読む。本体の jar には en_us しかないため。
   * 中身はハッシュで決まるので、ハッシュを鍵にして保存する。見つからなければ null
   */
  private async loadVanillaJaJp(
    source: FileSource,
    version: string,
    jar: ClientJarLocation,
  ): Promise<Record<string, string> | null> {
    try {
      const index = await findAssetIndex(source, version, jar)
      if (!index) return null
      const object = await findJaJpObject(source, index)
      if (!object) return null
      const key = `v${JAR_SUMMARY_FORMAT}|assets/objects|${object.hash}`
      const hit = this.cache ? await this.cache.get(key) : null
      if (hit) return hit.lang.ja_jp
      const names = await readJaJpObject(source, object.path)
      if (!names) return null
      if (this.cache) {
        const summary: JarSummary = {
          jar: object.path,
          mods: [],
          namespaces: [],
          lang: { ja_jp: names, en_us: {} },
          blockStates: {},
          problems: [],
          assets: [],
          recipes: [],
          itemTags: {},
          fluidTags: {},
          blockTags: {},
        }
        try {
          await this.cache.put(key, summary)
        } catch {
          // 保存できなくても、次回また読むだけで済む
        }
      }
      return names
    } catch {
      return null
    }
  }

  /** jar の外の翻訳を読む。見た目の資産を読む場所（zip なら資産の索引付き）も返す */
  private async loadLangPack(
    location: LangPackLocation,
  ): Promise<{ pack: LangPack; assets: AssetLocation; cached: boolean }> {
    if (location.kind === 'folder') {
      return {
        pack: await readFolderLangPack(this.source, location.path),
        assets: { kind: 'folder', path: location.path },
        cached: false,
      }
    }
    // zip のリソースパックは jar と同じく開いて保存する。保存の鍵はパスで jar と分ける
    const result = await this.loadArchive(location.path, location.path, true)
    return {
      pack: langPackFromSummary(location.path, result.summary),
      assets: { kind: 'zip', path: location.path, assets: result.summary.assets },
      cached: result.cached,
    }
  }

  /**
   * zip（jar またはリソースパック）を開いて読む。jar は保存の鍵と結果に使う名前。
   * langOnly なら、保存する前に翻訳と資産の索引以外（Mod の情報、namespace、ブロック状態の定義）を捨てる。
   */
  private async loadArchive(
    path: string,
    jar: string,
    langOnly = false,
    source: FileSource = this.source,
  ): Promise<{ summary: JarSummary; cached: boolean }> {
    const stat = source.stat ? await source.stat(path) : null
    // JSON の文字も残す読み方は、別に保存する
    const cacheName = this.keepRecipeSource ? `${jar}|source` : jar

    // 大きさと更新時刻が分かれば、中身を読む前に保存した結果を探す
    if (stat && this.cache) {
      const hit = await this.cache.get(jarCacheKey(cacheName, stat, null))
      if (hit) return { summary: hit, cached: true }
    }

    // ファイルの一部を読めれば、zip の一覧と必要な項目だけを読む（保存の鍵は stat から作れる）
    let content: JarContent | null = stat ? await this.readPartially(source, path, stat.size) : null
    let key: string | null
    if (content) {
      key = this.cache ? jarCacheKey(cacheName, stat, null) : null
    } else {
      const bytes = new Uint8Array(await source.read(path))
      this.throwIfAborted()
      key = this.cache ? jarCacheKey(cacheName, stat, bytes) : null
      if (key !== null && !stat && this.cache) {
        const hit = await this.cache.get(key)
        if (hit) return { summary: hit, cached: true }
      }
      content = { kind: 'zip', bytes }
    }

    const scanned = await this.scan(jar, this.keepRecipeSource ? { ...content, keepRecipeSource: true } : content)
    const summary = langOnly ? { ...scanned, mods: [], namespaces: [], blockStates: {} } : scanned
    if (key !== null && this.cache) {
      try {
        await this.cache.put(key, summary)
      } catch {
        // 保存できなくても、次回また読むだけで済む
      }
    }
    return { summary, cached: false }
  }

  /**
   * readRange があれば、zip の一覧と必要な項目だけを読む。readRange がないか、
   * 想定と違う形の zip なら null（ファイル全体を読む。壊れた zip のエラーは全体を読む側で出す）
   */
  private async readPartially(source: FileSource, path: string, size: number): Promise<JarContent | null> {
    if (!source.readRange) return null
    const readRange = source.readRange.bind(source)
    const reader: RangeReader = {
      size,
      read: async (start, end) => new Uint8Array(await readRange(path, start, end)),
    }
    try {
      const zip = await readZipPartially(reader, isWantedJarEntry)
      this.throwIfAborted()
      return { kind: 'entries', zip }
    } catch (e) {
      if (e instanceof ZipLayoutError) return null
      throw e
    }
  }

  private throwIfAborted(): void {
    if (this.signal?.aborted) throw new ModpackLoadAbortedError()
  }
}

/** 保存先をメモリに持つ JarCache。テストと、IndexedDB が使えないときに使う */
export class MemoryJarCache implements JarCache {
  readonly entries = new Map<string, JarSummary>()

  async get(key: string): Promise<JarSummary | null> {
    return this.entries.get(key) ?? null
  }

  async put(key: string, summary: JarSummary): Promise<void> {
    this.entries.set(key, summary)
  }
}
