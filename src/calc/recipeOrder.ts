// ゲームがレシピを探す順（docs/create-throughput.md の TP-RECIPE-ORDER。#324）。
// Minecraft の RecipeManager は、レシピを Java の HashMap に入れ、その並びで前から探して最初に合うものを使う（`getRecipeFor` の findFirst）。
// HashMap の並びは、キー（レシピの ID）のハッシュと、表の大きさ（入れたレシピの数で決まる）で決まるので、数が分かれば再現できる。
// 表のどこに入るか（入れ物の番号）が同じレシピどうしの順は、入れた順で決まり、ここでは分からないとする。
// ここには Mod の名前を出さない。

import { SCRIPT_RECIPE_ID_PREFIX, type ProcessingRecipe, type RecipeBook } from '../io/modpack/recipes'

/** ゲームがレシピを探す順に並べた結果 */
export interface RecipeOrder {
  /** 並べたレシピ。順が分からなければ ID の名前順 */
  readonly recipes: ProcessingRecipe[]
  /** ゲームの順で並べた */
  readonly known: boolean
  /** 順が分からない理由。Modpack に順を決める値がない（書類の手で作ったレシピなど）なら null */
  readonly reason: string | null
}

/** Java の `String.hashCode`（UTF-16 の単位ごとに 31 倍して足す。32bit で桁あふれ） */
export function javaStringHash(s: string): number {
  let h = 0
  for (let i = 0; i < s.length; i++) h = (Math.imul(31, h) + s.charCodeAt(i)) | 0
  return h
}

/** `ResourceLocation.hashCode`（31 × namespace のハッシュ + path のハッシュ）。`:` がなければ namespace は `minecraft` */
export function resourceLocationHash(id: string): number {
  const i = id.indexOf(':')
  const [ns, path] = i < 0 ? ['minecraft', id] : [id.slice(0, i), id.slice(i + 1)]
  return (Math.imul(31, javaStringHash(ns)) + javaStringHash(path)) | 0
}

/**
 * size 個を入れたあとの HashMap の表の大きさ。16 から始め、数が大きさの 0.75 倍を超えるたびに倍にする（`HashMap.resize`）。
 * 1つの入れ物に 9 つ以上集まったときに大きくする決まり（`treeifyBin`）は、まれなので考えない
 */
export function hashMapCapacity(size: number): number {
  let capacity = 16
  while (size > capacity * 0.75) capacity *= 2
  return capacity
}

/** キーのハッシュ hash が入る入れ物の番号（`HashMap.hash` の上位 16 bit を混ぜたものと、大きさ − 1 の論理積） */
export function hashMapBucket(hash: number, capacity: number): number {
  return (hash ^ (hash >>> 16)) & (capacity - 1)
}

function byId(a: ProcessingRecipe, b: ProcessingRecipe): number {
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0
}

/** 順が分からないときの結果（ID の名前順） */
export function unknownOrder(candidates: readonly ProcessingRecipe[], reason: string | null): RecipeOrder {
  return { recipes: [...candidates].sort(byId), known: false, reason }
}

/** 作業台のレシピの種類（ゲームでは、読まない特別な種類も同じ `minecraft:crafting` の表に入る） */
function isCraftingType(type: string): boolean {
  return type.startsWith('minecraft:crafting')
}

/** 版の番号（`1.18.2` → [1, 18, 2]） */
function versionParts(version: string): number[] {
  return version.split('.').map(Number)
}

/** 表の大きさ。分からなければ理由 */
function tableCapacity(book: RecipeBook, candidates: readonly ProcessingRecipe[]): number | string {
  const info = book.order!
  if (info.minecraft === null) return 'Minecraft の版が分からない'
  if (info.files === null) return 'Minecraft 本体の jar を読めていないので、レシピの数が分からない'
  const [major, minor, patch = 0] = versionParts(info.minecraft)
  const v118 = major === 1 && minor === 18
  const v121 = major === 1 && minor === 21 && patch <= 1
  if (!v118 && !v121) return `Minecraft ${info.minecraft} の順は調べていない`
  // KubeJS がなければ、すべてのレシピのファイルを1つの表に入れた順（1.18.2・1.21.1 とも）
  if (!info.kubejs) return hashMapCapacity(info.files)
  if (book.scriptsChangeRecipes) return 'KubeJS のスクリプトを動かしていないので、レシピの数が分からない'
  if (v121) {
    // 1.21.1 の KubeJS は、表を空にしてから入れ直す（大きさは小さくならない）
    const final = info.files - (book.scripts?.removed ?? 0) + (book.scripts?.added ?? 0)
    return hashMapCapacity(Math.max(info.files, final))
  }
  // 1.18.2 の KubeJS は、種類ごとの表を作り直す。大きさはその種類のレシピの数で決まる
  const type = candidates[0]!.type
  if (isCraftingType(type)) return '作業台のレシピは、読まない種類（特別なレシピ）も同じ表に入るので、数が分からない'
  return hashMapCapacity(book.recipes.filter((r) => r.type === type).length)
}

/**
 * candidates（同じ表を探すレシピ。どれも同じ種類か、作業台のレシピ）を、ゲームが探す順に並べる（TP-RECIPE-ORDER）。
 * 順が分からなければ ID の名前順にして、理由を付ける。1つ以下なら、そのまま分かったものとする
 */
export function gameRecipeOrder(book: RecipeBook | null, candidates: readonly ProcessingRecipe[]): RecipeOrder {
  if (candidates.length <= 1) return { recipes: [...candidates], known: true, reason: null }
  if (!book?.order) return unknownOrder(candidates, null)
  const script = candidates.find((r) => r.id.startsWith(SCRIPT_RECIPE_ID_PREFIX))
  if (script) return unknownOrder(candidates, `${script.id} は KubeJS のスクリプトが ID を決めずに足したレシピで、ゲームでの ID（中身から作る）が分からない`)
  const capacity = tableCapacity(book, candidates)
  if (typeof capacity === 'string') return unknownOrder(candidates, capacity)
  const keyed = [...candidates].sort(byId).map((r) => ({ r, bucket: hashMapBucket(resourceLocationHash(r.id), capacity) }))
  keyed.sort((a, b) => a.bucket - b.bucket)
  const [first, second] = [keyed[0]!, keyed[1]!]
  if (first.bucket === second.bucket) {
    return unknownOrder(candidates, `${first.r.id} と ${second.r.id} が表の同じ入れ物に入り、その中の順が分からない`)
  }
  return { recipes: keyed.map((k) => k.r), known: true, reason: null }
}

/**
 * 合うものが2つ以上のときの、選んだレシピの書き方（「…ので、」に続ける）。
 * Modpack に順を決める値がなければ legacy（なければ「ID の名前順で最初の … を使った」）
 */
export function orderChoiceText(order: RecipeOrder, legacy?: string): string {
  const id = order.recipes[0]!.id
  if (order.known) return `ゲームがレシピを探す順で最初の ${id} を使った`
  if (order.reason === null) return legacy ?? `ID の名前順で最初の ${id} を使った`
  return `ID の名前順で最初の ${id} を使った（ゲームが探す順が分からない：${order.reason}）`
}
