// Modpack の中身（docs/design.md「Modpack / ModpackLoader」）。
// mods/ の jar を読んだ結果をまとめ、Mod の一覧、namespace の有無、表示名、ブロック状態の定義、設定ファイルを返す。
// Modpack がないときは、使う側が `Modpack | null` の null を扱う。

import { itemChanges } from './itemChanges'
import type { ResourceLocation } from '../../domain/resourceLocation'
import type { AssetReader } from '../assets/assetTypes'
import { ModpackAssetReader, type AssetLocation } from '../assets/modpackAssetReader'
import { FileNotFoundError, normalizePath, type FileSource } from '../fileSource'
import { LANG_CODES, type JarSummary, type JsonValue, type LangCode, type LangTable } from './jarScanner'
import { unifyRecipes, unifyTags, type UnifyInput } from './almostUnified'
import { emptyItemData, mergeItemData, type ItemDataFiles } from './itemData'
import { packLoader } from './loaderJar'
import { foldersForVersion, type DataFolders } from './dataFolders'
import { flattenItemTags, mergeItemTagFiles, withoutRemovals, type ItemTagFiles, type TagFileSet } from './itemTags'
import type { ScriptRunOutput } from './kubejsScripts/scriptTypes'
import { kubeJsBlockAssets, type KubeJsStartup } from './kubejs'
import type { KubeJsRecipes } from './kubejsRecipes'
import type { LangPack } from './langPacks'
import type { ModInfo, ModLoader } from './modMetadata'
import { MODS_DIR } from './modpackFolder'
import { asCrafting, BLOCK_TAG_PREFIX, BUILTIN_MODS, DIFFERENCE_PREFIX, differenceItems, isOtherRegistered, isReadableFile, mergeRecipes, registeredRecipe, SLICE_AND_DICE, SLICE_AND_DICE_CONFIG, sliceAndDiceRecipes, type ConditionConfigs, type ConditionContext, type CraftingIngredient, type DataPackSummary, type OtherRecipe, type ProcessingRecipe, type RecipeBook, type RecipeFileIds, type RecipeOrderInfo } from './recipes'
import type { LoadedDataPacks } from './dataPacks'
import { dumpedRecipesOf } from './dumpedRecipes'
import type { VanillaLoadResult, VanillaStatus } from './vanillaAssets'

/** KubeJS のスクリプトから組み立てた資産の場所の名前（problems に出る） */
export const KUBEJS_SCRIPT_ASSETS = 'kubejs/startup_scripts（組み立てたモデル）'

/** jar の中にないが、いつもある namespace（Minecraft 本体） */
export const BUILTIN_NAMESPACES: readonly string[] = ['minecraft']

/** 読めなかった jar やファイル */
export interface ModpackProblem {
  /** jar のファイル名、またはリソースパックのパス（`resourcepacks/foo.zip`） */
  readonly jar: string
  readonly message: string
}

/** レシピとタグを持つもの（jar・データパック・kubejs/data/） */
type RecipeSource = Partial<TagFileSet> & { readonly recipes?: readonly ProcessingRecipe[]; readonly otherRecipes?: readonly OtherRecipe[]; readonly dataFolders?: DataFolders }

/**
 * レシピとタグを重ねる順（優先度の低い順）。Minecraft 本体の jar → NeoForge・Forge の jar
 * → Mod が起動のときに作るもの（TP-RECIPE-RUNTIME）→ jar（名前順）→ データパック（TP-RECIPE-DATAPACKS。#334）。
 * kubejs/data/ は、データパックの kubejsIndex 番目の前に入れる（データパックがなければいちばん上）
 */
function recipeSourceOrder(
  base: readonly (RecipeSource | undefined)[],
  mods: readonly RecipeSource[],
  dataPacks: (Pick<LoadedDataPacks, 'packs' | 'kubejsIndex'> & Partial<Pick<LoadedDataPacks, 'belowMods'>>) | null,
  kubejs: RecipeSource | null,
): (RecipeSource | undefined | null)[] {
  return layered(base, mods, dataPacks?.packs ?? [], kubejs, dataPacks)
}

/** 優先度の低い順に並べる：本体とローダー → Mod の jar より下のデータパック → jar → 残りのデータパックと kubejs/data/ */
function layered<T>(base: readonly T[], mods: readonly T[], packs: readonly T[], kubejs: T, order: Partial<Pick<LoadedDataPacks, 'kubejsIndex' | 'belowMods'>> | null): T[] {
  const below = order?.belowMods ?? 0
  const at = Math.max(below, order?.kubejsIndex ?? packs.length)
  return [...base, ...packs.slice(0, below), ...mods, ...packs.slice(below, at), kubejs, ...packs.slice(at)]
}

/**
 * スクリプトを当てはめる前のレシピとタグ（アイテム・ブロック・液体）。
 * レシピは Minecraft 本体の jar → NeoForge・Forge の jar → Mod が起動のときに作るもの → jar（名前順）→ データパックと kubejs/data/（recipeSourceOrder）の順に、同じ ID なら後のものを使う
 * （本体の jar から読むのは、扇風機に使う料理のレシピ。#235）。
 * タグは種類ごとに、同じ順にまとめる（入れ子はたどらない。#310）。
 * ローダーが条件に合わないので登録しないレシピは除く（TP-RECIPE-CONDITIONS。#376）。problems は、Mod の一覧がそろっているかを見るために使う。
 * startupNamespaces は、KubeJS の startup のスクリプトが物を登録する namespace
 */
export function baseRecipeSources(
  summaries: readonly JarSummary[],
  vanilla: VanillaLoadResult | null,
  kubejsRecipes: (Pick<KubeJsRecipes, 'recipes' | 'otherRecipes'> & Partial<TagFileSet> & { readonly dataFolders?: DataFolders }) | null,
  dataPacks: (Pick<LoadedDataPacks, 'packs' | 'kubejsIndex'> & Partial<Pick<LoadedDataPacks, 'unread' | 'belowMods'>>) | null = null,
  problems: readonly ModpackProblem[] = [],
  startupNamespaces: readonly string[] = [],
): { recipes: ProcessingRecipe[]; otherRecipes: () => OtherRecipe[]; unregistered: () => OtherRecipe[] } & TagFileSet {
  const version = vanilla?.status.version ?? null
  // ゲームの版が読まないフォルダのものは使わない（TP-RECIPE-FOLDER）
  const singular = version === null ? null : isAtLeast121(version)
  const sources = recipeSourceOrder([vanilla?.assets?.summary, vanilla?.loader, vanilla?.runtime], summaries, dataPacks, kubejsRecipes).map(
    (s): RecipeSource | null => (s ? foldersForVersion(s, singular) : null),
  )
  const merge = (pick: (t: Partial<TagFileSet>) => ItemTagFiles | undefined): ItemTagFiles =>
    sources.reduce<ItemTagFiles>((all, t) => {
      const tags = t ? pick(t) : undefined
      return tags ? mergeItemTagFiles(all, tags) : all
    }, {})
  // タグのファイルの remove は、Forge と NeoForge だけが読む
  const removes = packLoader(summaries.flatMap((s) => s.mods)) !== null
  const read = (pick: (t: Partial<TagFileSet>) => ItemTagFiles | undefined) => (removes ? merge(pick) : withoutRemovals(merge(pick)))
  const tags = { itemTags: read((t) => t.itemTags), blockTags: read((t) => t.blockTags), fluidTags: read((t) => t.fluidTags) }
  const conditions = conditionContext(summaries, tags, problems, tagsComplete(summaries, vanilla, dataPacks, problems), startupNamespaces, vanilla?.configs)
  // 同じ ID のファイルは後のものだけを使う。種類が違っても同じ（TP-RECIPE-SOURCES）
  const files = mergeRecipes<ProcessingRecipe | OtherRecipe>(...sources.map((s) => [...(s?.recipes ?? []), ...(s?.otherRecipes ?? [])])).filter(isReadableFile)
  return {
    recipes: files.flatMap((r) => ('json' in r ? [] : (registeredRecipe(r, conditions) ?? []))),
    otherRecipes: () => files.filter((r): r is OtherRecipe => 'json' in r && isOtherRegistered(r, conditions)),
    unregistered: () =>
      files.flatMap((r) => {
        if ('json' in r) return isOtherRegistered(r, conditions) ? [] : [r]
        return r.source === undefined || r.wrapper || registeredRecipe(r, conditions) ? [] : [{ id: r.id, type: r.type, json: r.source }]
      }),
    ...tags,
  }
}

/** 素材をまとめる Mod の決まりを当てはめる（docs/almost-unified.md）。スクリプトを動かすときは、スクリプトの途中で当てはめる */
function unified(sources: ReturnType<typeof baseRecipeSources>, unify: UnifyInput | undefined): { readonly recipes: ProcessingRecipe[] } & TagFileSet {
  if (!unify) return sources
  const { itemTags, blockTags, replacements } = unifyTags(unify, sources.itemTags, sources.blockTags)
  const { recipes } = unifyRecipes(unify, replacements, { recipes: sources.recipes, otherRecipes: [], unregistered: sources.unregistered() })
  return { recipes, itemTags, blockTags, fluidTags: sources.fluidTags }
}

/** 読めなかった jar がないか */
function jarsComplete(summaries: readonly JarSummary[], problems: readonly ModpackProblem[]): boolean {
  const read = new Set(summaries.map((s) => s.jar))
  return !problems.some((p) => p.jar.endsWith('.jar') && !read.has(p.jar))
}

/**
 * タグのファイルがすべてそろっているか。KubeJS のスクリプトが足すかもしれないとき、本体・ローダー・Mod の jar や
 * データパックに読めていないものがあるときは、そろっていないとする
 */
function tagsComplete(
  summaries: readonly JarSummary[],
  vanilla: VanillaLoadResult | null,
  dataPacks: Partial<Pick<LoadedDataPacks, 'unread'>> | null,
  problems: readonly ModpackProblem[],
): boolean {
  return !summaries.some((s) => s.mods.some((m) => m.modId === 'kubejs')) && tagFilesComplete(summaries, vanilla, dataPacks, problems)
}

/** タグのファイルに、読めていないものがないか（スクリプトが足すタグは見ない） */
function tagFilesComplete(
  summaries: readonly JarSummary[],
  vanilla: VanillaLoadResult | null,
  dataPacks: Partial<Pick<LoadedDataPacks, 'unread'>> | null,
  problems: readonly ModpackProblem[],
): boolean {
  const mods = summaries.flatMap((s) => s.mods)
  return (
    Boolean(vanilla?.assets) &&
    (packLoader(mods) === null || vanilla?.loader !== undefined) &&
    jarsComplete(summaries, problems) &&
    !dataPacks?.unread
  )
}

/**
 * 物の ID の Mod が入っているか。入っていない Mod の物は登録にないので、タグに書いてあっても数えない。
 * KubeJS の startup のスクリプトが足す物は登録にある。読めない jar があれば、どれも入っているとみなす
 */
function installedIds(summaries: readonly JarSummary[], problems: readonly ModpackProblem[], startupNamespaces: readonly string[]): (id: string) => boolean {
  if (!jarsComplete(summaries, problems)) return () => true
  const installed = new Set([
    ...BUILTIN_MODS,
    ...summaries.flatMap((s) => [...s.namespaces, ...s.mods.flatMap((m) => [m.modId, ...(m.provides ?? [])])]),
    ...startupNamespaces,
  ])
  // namespace のない ID は、本体の物
  return (id) => !id.includes(':') || installed.has(id.slice(0, id.indexOf(':')))
}

/** レシピの条件を当てはめるのに使うもの。complete は、タグのファイルがそろっているか。そろっていなければ、物がないタグは空かどうか分からないとする */
function conditionContext(
  summaries: readonly JarSummary[],
  tags: TagFileSet,
  problems: readonly ModpackProblem[],
  complete: boolean,
  startupNamespaces: readonly string[],
  configs: ConditionConfigs = {},
): ConditionContext {
  const infos = summaries.flatMap((s) => s.mods)
  // Fabric の Modpack では、mods.toml も入れてある jar があっても、Forge の項目は読まれない
  const loaders = packLoader(infos) === null ? infos.filter((m) => m.loader === 'fabric') : infos
  const mods = new Set(infos.flatMap((m) => [m.modId, ...(m.provides ?? [])]))
  const modsComplete = jarsComplete(summaries, problems)
  const registered = installedIds(summaries, problems, startupNamespaces)
  const filled = (files: Readonly<ItemTagFiles>) => {
    const flat = flattenItemTags(files, complete)
    return (tag: string): boolean | null => (flat[tag]?.some(registered) ? true : complete ? false : null)
  }
  const items = flattenItemTags(tags.itemTags, complete)
  return {
    loaders: new Set(loaders.flatMap((m): ModLoader[] => (m.loader ? [m.loader] : []))),
    mods,
    modsComplete,
    itemTagFilled: filled(tags.itemTags),
    itemsInTag: (tag) => (complete ? (items[tag] ?? []).filter(registered) : null),
    fluidTagFilled: filled(tags.fluidTags),
    takesFirst: packLoader(infos) === null && infos.some((m) => m.modId === 'kubejs' && m.version?.startsWith('1802')),
    configs,
  }
}

/**
 * ゲームがレシピを探す順を決める値（TP-RECIPE-ORDER。#324）。レシピのファイルの数は、Minecraft 本体の jar・jar・データパック・
 * kubejs/data/ のレシピのファイルの ID（同じ ID は1つ）の数。1.21 からは `recipe/`、それより前は `recipes/` のフォルダのものを数える
 * （版が分からなければ両方）。ID も持つ（#334）。本体の jar を読めていなければ数は null
 */
export function recipeOrderInfo(
  vanilla: VanillaLoadResult | null,
  summaries: readonly Pick<JarSummary, 'mods' | 'recipeFiles'>[],
  kubejsFiles: RecipeFileIds | undefined,
  dataPackFiles: readonly RecipeFileIds[] = [],
): RecipeOrderInfo {
  const minecraft = vanilla?.status.version ?? null
  const kubejs = summaries.some((s) => s.mods.some((m) => m.modId === 'kubejs'))
  const base = vanilla?.assets?.summary.recipeFiles
  if (!base) return { minecraft, kubejs, files: null }
  const singular = minecraft === null ? null : isAtLeast121(minecraft)
  const ids = new Set<string>()
  for (const files of [base, vanilla?.loader?.recipeFiles, vanilla?.runtime?.recipeFiles, ...summaries.map((s) => s.recipeFiles), ...dataPackFiles, kubejsFiles]) {
    if (!files) continue
    if (singular !== false) for (const id of files.recipe) ids.add(id)
    if (singular !== true) for (const id of files.recipes) ids.add(id)
  }
  const [changer] = dumpedRecipesOf(new Set(summaries.flatMap((s) => s.mods.map((m) => m.modId))))
  return { minecraft, kubejs, files: ids.size, ids: [...ids], ...(changer ? { changedBy: changer.modId } : {}) }
}

/**
 * 物のデータ（エンチャントの最大のレベルと NeoForge の物の data map。#333）を、Minecraft 本体の jar → jar（名前順）→
 * データパックと kubejs/data/（レシピと同じ順。TP-RECIPE-DATAPACKS。#334）の順にまとめる。
 * 同じ ID のエンチャントは後のもの、data map のファイルはこの順に並べる
 */
export function modpackItemData(
  vanilla: VanillaLoadResult | null,
  summaries: readonly Pick<JarSummary, 'itemData'>[],
  kubejs: ItemDataFiles | undefined,
  dataPacks: (Pick<LoadedDataPacks, 'packs' | 'kubejsIndex'> & Partial<Pick<LoadedDataPacks, 'belowMods'>>) | null = null,
): ItemDataFiles {
  const packs: readonly (ItemDataFiles | undefined)[] = (dataPacks?.packs ?? []).map((p) => p.itemData)
  const ordered = layered([vanilla?.assets?.summary.itemData], summaries.map((s) => s.itemData), packs, kubejs, dataPacks)
  return ordered.reduce<ItemDataFiles>((all, d) => mergeItemData(all, d), emptyItemData())
}

/**
 * スクリプトを動かしたあとに、もう一度レシピの条件を当てはめる（TP-RECIPE-CONDITIONS。#376）。動かす前は、スクリプトが足すかもしれないので、
 * 物がないタグを空と決められない。ゲームは、スクリプトのタグのイベントのあとのタグで条件を調べる。
 * スクリプトのタグの書き方に再現しなかったものがあれば、決められないままにする
 */
function registeredAfterScripts(
  scripts: ScriptRunOutput,
  summaries: readonly JarSummary[],
  vanilla: VanillaLoadResult | null,
  dataPacks: LoadedDataPacks | null,
  problems: readonly ModpackProblem[],
  startupNamespaces: readonly string[],
): ProcessingRecipe[] {
  const known = !scripts.summary.unsupported.some((u) => u.name.startsWith('タグ'))
  const conditions = conditionContext(summaries, scripts, problems, known && tagFilesComplete(summaries, vanilla, dataPacks, problems), startupNamespaces, vanilla?.configs)
  return scripts.recipes.flatMap((r) => registeredRecipe(r, conditions) ?? [])
}

/**
 * 物を名指しする材料に、代わりに使える物を足す（Yttr の Substitutes。TP-RECIPE-SUBSTITUTES）。タグの材料には足さない。
 * 機械を名指しするレシピ（Custom Machinery）は、材料の読み方が違うので変えない
 */
function withSubstitutes(r: ProcessingRecipe, substitutes: Readonly<Record<string, string>> | undefined): ProcessingRecipe {
  if (!substitutes || r.machine) return r
  const extended = (items: string[], keep: ReadonlySet<string> = new Set()) => [...new Set(items.flatMap((id) => (Object.hasOwn(substitutes, id) && !keep.has(id) ? [id, substitutes[id]!] : [id])))]
  const swap = <T extends CraftingIngredient>(ing: T): T => (ing.exact ? ing : { ...ing, items: extended(ing.items) })
  // 代わりの物を足さない印のある材料だけに出てくる物
  const all = [...(r.ingredients ?? []), ...(r.grid?.ingredients ?? []), ...(r.grid?.rows ?? []).flat()].flatMap((ing) => ing ?? [])
  const open = new Set(all.filter((ing) => !ing.exact).flatMap((ing) => ing.items))
  const exact = new Set(all.filter((ing) => ing.exact).flatMap((ing) => ing.items.filter((id) => !open.has(id))))
  return {
    ...r,
    items: extended(r.items, exact),
    ...(r.ingredients ? { ingredients: r.ingredients.map(swap) } : {}),
    ...(r.grid ? { grid: { ...r.grid, rows: r.grid.rows?.map((row) => row.map((c) => c && swap(c))) ?? null, ingredients: r.grid.ingredients.map(swap) } } : {}),
    ...(r.sequence ? { sequence: r.sequence.map((s) => withSubstitutes(s, substitutes)) } : {}),
  }
}

/** ブロックのタグの材料（BLOCK_TAG_PREFIX）を、同じ ID のアイテムのタグにする。レシピが使うものだけ */
function blockTagItems(recipes: readonly ProcessingRecipe[], blockTags: Readonly<Record<string, readonly string[]>>): Record<string, readonly string[]> {
  const used = new Set(recipes.flatMap((r) => r.tags.filter((t) => t.startsWith(BLOCK_TAG_PREFIX))))
  return Object.fromEntries([...used].map((t) => [t, blockTags[t.slice(BLOCK_TAG_PREFIX.length)] ?? []]))
}

/** 差の材料（DIFFERENCE_PREFIX）の物を、その名前のアイテムのタグにする。レシピが使うものだけ */
function differenceTagItems(recipes: readonly ProcessingRecipe[], itemTags: Readonly<Record<string, readonly string[]>>): Record<string, readonly string[]> {
  const used = new Set(recipes.flatMap((r) => r.tags.filter((t) => t.startsWith(DIFFERENCE_PREFIX))))
  return Object.fromEntries([...used].map((t) => [t, differenceItems(t, (tag) => itemTags[tag] ?? [])]))
}

/** 1.21 以降の版か（レシピのフォルダが `recipe/`） */
function isAtLeast121(version: string): boolean {
  const [major = 0, minor = 0] = version.split('.').map(Number)
  return major > 1 || (major === 1 && minor >= 21)
}

/** 表示名を探す翻訳キーの種類（前にあるものを優先） */
const NAME_KINDS = ['block', 'item', 'entity', 'fluid'] as const

export class Modpack {
  /** Mod の一覧（jar の名前順） */
  readonly mods: readonly ModInfo[]
  /** jar の `assets/<namespace>/` にある namespace と、KubeJS のスクリプトで登録している namespace（名前順）。Minecraft 本体は含まない */
  readonly namespaces: readonly string[]
  /** 読めなかった jar やファイル */
  readonly problems: readonly ModpackProblem[]
  /** 読んだ jar の数 */
  readonly jarCount: number
  /** 翻訳を読んだ jar の外の置き場所（`resourcepacks/foo.zip`、`ModTranslations`）。優先度の低い順 */
  readonly langPacks: readonly string[]
  /** Minecraft 本体の資産を探した結果。探していなければ null */
  readonly vanilla: VanillaStatus | null
  /** saves/ の下のワールド（名前順）。データパックを読むワールドを選ぶのに使う（#334） */
  readonly worlds: readonly string[]
  /** データパックを読んだワールド。選んでいなければ null */
  readonly world: string | null
  /** 読んだデータパックの ID（優先度の低い順） */
  readonly dataPacks: readonly string[]

  private readonly namespaceSet: ReadonlySet<string>
  private readonly lang: Record<LangCode, LangTable>
  private readonly blockStates: ReadonlyMap<string, JsonValue>
  private readonly source: FileSource | null
  private readonly machines: Readonly<Record<string, string>>
  /** 見た目の資産を読む場所（優先度の低い順） */
  private readonly assetLocations: readonly AssetLocation[]
  private assetReader: ModpackAssetReader | null = null
  private itemIdCache: string[] | null = null
  private readonly recipes: RecipeBook

  /**
   * jar ごとの結果からまとめる。summaries は jar の名前順に渡す。
   * 同じキーの表示名やブロック状態の定義が複数の jar にあれば、後の jar のものを使う。
   * source は設定ファイルを読むための Modpack のフォルダ。null なら config() は常に null。
   * langPacks は jar の外の翻訳（リソースパックなど）で、優先度の低い順に渡す。jar の翻訳より優先し、後ろのものほど優先する。
   * assetPacks は見た目の資産を読む jar の外の場所（リソースパックと ModTranslations/）で、langPacks と同じく優先度の低い順。
   * jar の資産は summaries の索引（JarSummary.assets）から読む。
   * vanilla は Minecraft 本体の jar を読んだ結果。翻訳・ブロック状態の定義・資産を、どの jar よりも優先度の低いものとして足す
   * （Mod の一覧と namespace には足さない）。
   * kubejs は KubeJS のスクリプトを読んだ結果（kubejs.ts）。namespace を足し、ブロックの blockstates とモデルを組み立てて、
   * jar より優先度の高い資産とブロック状態の定義にする（kubejs/assets/ の本物のファイルはさらに優先）。
   * machines は Custom Machinery の機械の ID → 見た目のブロック（customMachinery.ts）。
   * kubejsRecipes は kubejs/data/ のレシピとスクリプトの有無（kubejsRecipes.ts）。jar のレシピより優先する。
   * Minecraft 本体の jar のレシピ（扇風機に使う料理のレシピ）は、どの jar よりも優先度を低くする。
   * タグ（アイテム・ブロック・液体）は、Minecraft 本体の jar → jar（名前順）→ kubejs/data/ の順にまとめ、入れ子のタグをたどって平らにする。
   * scripts は KubeJS のスクリプトを動かした結果（#145）。失敗していなければ、そのレシピとタグを使う。
   * dataPacks は読んだデータパック（ワールドのものと、データパックを足す Mod のもの。#334）。jar より優先し、kubejs/data/ との
   * 順は dataPacks.kubejsIndex で決まる。レシピの数（TP-RECIPE-ORDER）にも入れる。
   */
  constructor(
    summaries: readonly JarSummary[],
    source: FileSource | null,
    problems: readonly ModpackProblem[] = [],
    langPacks: readonly LangPack[] = [],
    assetPacks: readonly AssetLocation[] = [],
    vanilla: VanillaLoadResult | null = null,
    kubejs: (Pick<KubeJsStartup, 'namespaces' | 'blocks'> & Partial<Pick<KubeJsStartup, 'durability' | 'foods'>>) | null = null,
    machines: Readonly<Record<string, string>> = {},
    kubejsRecipes:
      | (Pick<KubeJsRecipes, 'recipes' | 'scriptsChangeRecipes'> & Partial<TagFileSet> & Partial<Pick<KubeJsRecipes, 'recipeFiles' | 'itemData'>>)
      | null = null,
    scripts: ScriptRunOutput | null = null,
    dataPacks: LoadedDataPacks | null = null,
  ) {
    const mods: ModInfo[] = []
    const namespaces = new Set<string>()
    const lang: Record<LangCode, LangTable> = { ja_jp: {}, en_us: {} }
    const blockStates = new Map<string, JsonValue>()
    const allProblems: ModpackProblem[] = [...problems]
    const base = vanilla?.assets ?? null
    if (base) {
      Object.assign(lang.ja_jp, base.jaJp, base.summary.lang.ja_jp)
      Object.assign(lang.en_us, base.summary.lang.en_us)
      for (const [id, def] of Object.entries(base.summary.blockStates)) blockStates.set(id, def)
      for (const message of base.summary.problems) allProblems.push({ jar: base.jarPath, message })
    }
    this.vanilla = vanilla?.status ?? null
    for (const s of summaries) {
      mods.push(...s.mods)
      for (const ns of s.namespaces) namespaces.add(ns)
      for (const code of LANG_CODES) Object.assign(lang[code], s.lang[code])
      for (const [id, def] of Object.entries(s.blockStates)) blockStates.set(id, def)
      for (const message of s.problems) allProblems.push({ jar: s.jar, message })
    }
    for (const ns of kubejs?.namespaces ?? []) namespaces.add(ns)
    const scriptAssets = kubeJsBlockAssets(kubejs?.blocks ?? [])
    for (const [path, text] of Object.entries(scriptAssets)) {
      const m = /^assets\/([^/]+)\/blockstates\/(.+)\.json$/.exec(path)
      if (m) blockStates.set(`${m[1]}:${m[2]}`, JSON.parse(text) as JsonValue)
    }
    for (const p of langPacks) {
      for (const code of LANG_CODES) Object.assign(lang[code], p.lang[code])
      for (const message of p.problems) allProblems.push({ jar: p.path, message })
    }
    this.langPacks = langPacks.map((p) => p.path)
    this.mods = mods
    this.namespaces = [...namespaces].sort()
    this.namespaceSet = namespaces
    this.lang = lang
    this.blockStates = blockStates
    this.problems = allProblems
    this.jarCount = summaries.length
    this.source = source
    this.machines = machines
    // スクリプトを動かせていれば、その結果（jar と kubejs/data/ のものにスクリプトを当てはめたもの）を使う
    const used = scripts && scripts.summary.failed === null ? scripts : null
    const startupNamespaces = kubejs?.namespaces ?? []
    const sources = used ?? unified(baseRecipeSources(summaries, vanilla, kubejsRecipes, dataPacks, problems, startupNamespaces), vanilla?.unify)
    const complete = tagsComplete(summaries, vanilla, dataPacks, problems)
    const conditional = used ? registeredAfterScripts(used, summaries, vanilla, dataPacks, problems, startupNamespaces) : sources.recipes
    // 登録にない物を書いたレシピは、ゲームが読めずに捨てる（TP-RECIPE-UNKNOWN-ITEM）。スクリプトが物を置き換えることがあるので、スクリプトのあとに調べる
    const installed = installedIds(summaries, problems, startupNamespaces)
    const itemData = modpackItemData(vanilla, summaries, kubejsRecipes?.itemData, dataPacks)
    const substitutes = itemData.substitutes && Object.assign({}, ...Object.values(itemData.substitutes)) as Record<string, string> | undefined
    // 差の材料は、Forge と NeoForge だけが読む。Fabric は、そのレシピを捨てる
    const readsDifference = packLoader(mods) !== null
    const loaded = conditional
      .filter((r) => readsDifference || !r.tags.some((t) => t.startsWith(DIFFERENCE_PREFIX)))
      .filter((r) => [...r.items, ...r.results.map((x) => x.item)].every(installed))
      .map((r) => withSubstitutes(asCrafting(r), substitutes))
    const blockTags = flattenItemTags(sources.blockTags, complete)
    const itemTags = flattenItemTags(sources.itemTags, complete)
    const order = recipeOrderInfo(
      vanilla,
      summaries,
      kubejsRecipes?.recipeFiles,
      (dataPacks?.packs ?? []).map((p) => p.recipeFiles),
    )
    // Create Slice & Dice は、スクリプトとタグのあとにレシピを足す。確かめたのは 1.20.1 だけ（TP-RECIPE-SLICE-DICE）
    const slices = order.minecraft === '1.20.1' && mods.some((m) => m.modId === SLICE_AND_DICE)
    const added = slices ? sliceAndDiceRecipes(loaded, itemTags, vanilla?.configs?.[SLICE_AND_DICE_CONFIG]) : []
    const recipes = [...loaded, ...added]
    const changes = itemChanges(order.minecraft, new Set(mods.map((m) => m.modId)), vanilla?.configs ?? {}, kubejs?.durability ?? [], kubejs?.foods)
    this.worlds = dataPacks?.worlds ?? []
    this.world = dataPacks?.world ?? null
    this.dataPacks = dataPacks?.packs.map((p) => p.id) ?? []
    // ワールドもデータパックもなければ載せない（仮定に何も書くことがない）
    const packSummary: DataPackSummary | null =
      dataPacks && (dataPacks.worlds.length > 0 || dataPacks.packs.length > 0 || dataPacks.skipped.length > 0)
        ? { world: dataPacks.world, worlds: dataPacks.worlds.length, packs: this.dataPacks, skipped: dataPacks.skipped }
        : null
    this.recipes = {
      recipes,
      scriptsChangeRecipes: used ? false : (kubejsRecipes?.scriptsChangeRecipes ?? false),
      itemTags: { ...itemTags, ...blockTagItems(recipes, blockTags), ...differenceTagItems(recipes, itemTags) },
      fluidTags: flattenItemTags(sources.fluidTags, complete),
      blockTags,
      tagOwners: [...new Set([...(base ? ['minecraft'] : []), ...mods.map((m) => m.modId)])].sort(),
      // まな板のレシピからは、読まない種類（スライサー）のレシピを、多くて 1 つずつ作る
      order: slices ? { ...order, reindexed: added.length + loaded.filter((r) => r.type === 'farmersdelight:cutting').length } : order,
      itemData,
      ...(changes ? { itemChanges: changes } : {}),
      ...(scripts ? { scripts: scripts.summary } : {}),
      ...(packSummary ? { dataPacks: packSummary } : {}),
    }
    this.assetLocations = [
      ...(base ? [{ kind: 'zip', path: base.jarPath, assets: base.summary.assets, source: base.source } as const] : []),
      ...summaries.map((s): AssetLocation => ({ kind: 'zip', path: `${MODS_DIR}/${s.jar}`, assets: s.assets })),
      ...(Object.keys(scriptAssets).length > 0 ? [{ kind: 'memory', path: KUBEJS_SCRIPT_ASSETS, files: scriptAssets } as const] : []),
      ...assetPacks,
    ]
  }

  /** レシピ（jar と kubejs/data/ と KubeJS のスクリプトのもの。読み方の表にある種類だけ）、タグ（アイテム・液体・ブロック）と、スクリプトがレシピを変えているか */
  recipeBook(): Promise<RecipeBook> {
    return Promise.resolve(this.recipes)
  }

  /**
   * 見た目の資産（`assets/<ns>/models/`・`blockstates/`・`textures/`）を読む AssetReader。
   * 同じパスがあれば、リソースパック（options.txt の順）> ModTranslations/ > jar（名前の後ろのもの）> Minecraft 本体の jar の順で選ぶ。
   * 開いた jar の一覧は覚えておくので、同じものを使い続ける。source がなければ常に null を返す
   */
  assets(): AssetReader {
    this.assetReader ??= new ModpackAssetReader(this.source, this.assetLocations)
    return this.assetReader
  }

  /**
   * namespace の Mod が入っているか。jar の `assets/<namespace>/` と、KubeJS のスクリプトの登録で判定する。
   * `minecraft` は常に true
   */
  hasNamespace(ns: string): boolean {
    return BUILTIN_NAMESPACES.includes(ns) || this.namespaceSet.has(ns)
  }

  /**
   * 表示名。`block.<ns>.<path>`、`item.<ns>.<path>` の順に探す。その言語の翻訳がなければ null。
   * リソースパック・ModTranslations の翻訳があれば jar の翻訳より優先する。
   * Minecraft 本体の翻訳は、本体の jar（en_us）とランチャーの資産の索引（ja_jp）から読む。見つからなければ、
   * リソースパックが足していない限り `minecraft:` のブロックは null になる。
   */
  displayName(id: ResourceLocation, lang: LangCode): string | null {
    const table = this.lang[lang]
    for (const kind of NAME_KINDS) {
      const name = table[`${kind}.${id.namespace}.${id.path}`]
      if (name !== undefined) return name
    }
    return null
  }

  /** Custom Machinery の機械の見た目のブロック（`<id>` か `<id>[a=b]`）。機械の定義がなければ null */
  machineAppearance(machineId: string): string | null {
    return Object.hasOwn(this.machines, machineId) ? this.machines[machineId]! : null
  }

  /** 表示名の数（言語ごと） */
  displayNameCount(lang: LangCode): number {
    return Object.keys(this.lang[lang]).length
  }

  /**
   * ブロック状態の定義（`assets/<ns>/blockstates/<path>.json` の JSON）。なければ null。
   * 取りうるプロパティの値を読むのは使う側（#27）。
   */
  blockStateDefinition(id: ResourceLocation): JsonValue | null {
    return this.blockStates.get(`${id.namespace}:${id.path}`) ?? null
  }

  /** 入っている Mod の ID */
  modIds(): string[] {
    return this.mods.map((m) => m.modId)
  }

  /** 入っている Mod の版（ID → jar に書いてある版。読めないものは入らない） */
  modVersions(): Record<string, string> {
    return Object.fromEntries(this.mods.flatMap((m) => (m.version === null ? [] : [[m.modId, m.version]])))
  }

  /** そのブロックが上下にも向くか（ブロック状態の定義の `facing` に up・down がある）。定義がなければ false */
  facesVertically(id: string): boolean {
    return /"facing":"[^"]*\b(?:up|down)\b|[",]facing=(?:up|down)\b/.test(JSON.stringify(this.blockStates.get(id) ?? null))
  }

  /**
   * ブロック状態の定義があるブロックの ID（`namespace:path`、名前順）。置けるブロックの一覧に使う（#71）。
   * Minecraft 本体のブロックは、本体の jar を読めたときだけ含む。
   */
  blockIds(): string[] {
    return [...this.blockStates.keys()].sort()
  }

  /**
   * 翻訳にあるアイテムとブロックの ID（`namespace:path`、名前順）。仮の入出力でアイテムを選ぶ候補に使う（#127）。
   * 翻訳のキー（`item.<ns>.<path>`、`block.<ns>.<path>`）から作るので、名前のないものは入らない
   */
  itemIds(): string[] {
    if (!this.itemIdCache) {
      const ids = new Set<string>()
      for (const code of LANG_CODES) {
        for (const key of Object.keys(this.lang[code])) {
          const m = /^(?:item|block)\.([^.]+)\.([^.]+)$/.exec(key)
          if (m) ids.add(`${m[1]}:${m[2]}`)
        }
      }
      this.itemIdCache = [...ids].sort()
    }
    return this.itemIdCache
  }

  /**
   * 設定ファイルの中身（UTF-8 の文字列）。path は Modpack のフォルダからの相対パス
   * （`config/create-common.toml`、`defaultconfigs/create-server.toml` など）。なければ null。
   */
  async config(path: string): Promise<string | null> {
    if (!this.source) return null
    try {
      const bytes = await this.source.read(normalizePath(path))
      const text = new TextDecoder('utf-8').decode(bytes)
      return text.charCodeAt(0) === 0xfeff ? text.slice(1) : text
    } catch (e) {
      if (e instanceof FileNotFoundError) return null
      throw e
    }
  }

  /**
   * Modpack のフォルダの中の項目の名前（名前順。フォルダは末尾に `/`）。dir は Modpack のフォルダからの相対パス
   * （`saves/` など）。フォルダがない、または source がなければ空の配列。
   * 計算プラグインがワールドごとの設定（saves/<ワールド>/serverconfig/）を探すのに使う（CalcModpack.list）。
   */
  async list(dir: string): Promise<string[]> {
    if (!this.source) return []
    try {
      return [...(await this.source.list(normalizePath(dir)))].sort()
    } catch (e) {
      if (e instanceof FileNotFoundError) return []
      throw e
    }
  }
}
