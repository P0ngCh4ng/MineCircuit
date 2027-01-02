// ゲームがレシピを探す順（docs/create-throughput.md の TP-RECIPE-ORDER。#324）。
// Minecraft の RecipeManager は、レシピを Java の HashMap に入れ、その並びで前から探して最初に合うものを使う（`getRecipeFor` の findFirst）。
// HashMap の並びは、キー（レシピの ID）のハッシュと、表の大きさ（入れたレシピの数で決まる）で決まるので、数が分かれば再現できる。
// 表のどこに入るか（入れ物の番号）が同じレシピどうしの順は、入れた順で決まる。すべてのレシピの ID と入れた順が分かるとき（KubeJS なし）は、
// Java の HashMap（JDK 17・21 で同じ）の入れ方（9 つ以上集まったときの木、表を大きくしたときの分け方）と同じ動きになるように組んで決める（#334）。
// ここには Mod の名前を出さない。

import type { Vec3 } from '../domain/vec3'
import type { CalcIssue } from './calcPlugin'
import { SCRIPT_RECIPE_ID_PREFIX, type ProcessingRecipe, type RecipeBook, type RecipeOrderInfo } from '../io/modpack/recipes'

/** ゲームがレシピを探す順に並べた結果 */
export interface RecipeOrder {
  /** 並べたレシピ。順が分からなければ ID の名前順 */
  readonly recipes: ProcessingRecipe[]
  /** ゲームの順で並べた */
  readonly known: boolean
  /** 順が分からない理由。Modpack に順を決める値がない（書類の手で作ったレシピなど）なら null */
  readonly reason: string | null
  /**
   * 最初になるレシピがサーバーの起動ごとに変わりうるとき、その候補（2つ以上。TP-RECIPE-VARIES）。
   * 決まっているが、アプリには分からない（known が false）だけなら空
   */
  readonly varies: readonly ProcessingRecipe[]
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
 * 表が 64 より小さいときに1つの入れ物に 9 つ以上集まると、そのときも倍にする（`treeifyBin`）。それは数だけでは決まらないので、
 * 使う側が largestBucket で調べる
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

/** 入れ物に入る数がこれを超えると木にする（`TREEIFY_THRESHOLD`）。表がこれより小さければ、木にせず表を大きくする（`MIN_TREEIFY_CAPACITY`） */
const TREEIFY_THRESHOLD = 8
export const MIN_TREEIFY_CAPACITY = 64
/** 表を大きくして分けたとき、これ以下なら木をやめる（`UNTREEIFY_THRESHOLD`） */
const UNTREEIFY_THRESHOLD = 6

/** `HashMap.hash`（上位 16 bit を混ぜた値。符号付きの 32bit） */
function spread(h: number): number {
  return (h ^ (h >>> 16)) | 0
}

/** ID を namespace と path に分ける（`:` がなければ namespace は minecraft） */
function splitId(id: string): [string, string] {
  const i = id.indexOf(':')
  return i < 0 ? ['minecraft', id] : [id.slice(0, i), id.slice(i + 1)]
}

/** Java の `String.compareTo`（UTF-16 の単位で比べる。JavaScript の大小と同じ） */
function compareStrings(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0
}

/** `ResourceLocation.compareTo`（path、同じなら namespace） */
export function compareResourceLocations(a: string, b: string): number {
  const [an, ap] = splitId(a)
  const [bn, bp] = splitId(b)
  return compareStrings(ap, bp) || compareStrings(an, bn)
}

/**
 * レシピのファイルを読む順（#334）。ゲームはファイルの場所（`<ns>:recipes/<path>.json`。1.21 は `recipe/`）を
 * `ResourceLocation` の並び（path → namespace）に並べてから読む（1.18.2 は `MultiPackResourceManager.listResources` の
 * `Collections.sort`、1.21.1 は `TreeMap`）。フォルダの名前はどれも同じなので、`<path>.json` と namespace で比べる。同じ ID は1つ
 */
export function recipeFileReadOrder(ids: Iterable<string>): string[] {
  const keyed = [...new Set(ids)].map((id) => {
    const [ns, path] = splitId(id)
    return { id, file: `${ns}:${path}.json` }
  })
  keyed.sort((a, b) => compareResourceLocations(a.file, b.file))
  return keyed.map((k) => k.id)
}

/** 表に入れたキー1つ */
interface Entry {
  readonly key: string
  /** 入れ物を決めるハッシュ（`spread` のあと） */
  readonly hash: number
}

/** 木の中で a が b より左か。ハッシュの小さい方が左、同じなら `ResourceLocation` の小さい方（キーはどれも違う） */
function isLeftOf(a: Entry, b: Entry): boolean {
  return a.hash === b.hash ? compareResourceLocations(a.key, b.key) < 0 : a.hash < b.hash
}

/** 赤黒木の節。kids は左（0）と右（1）の子 */
interface TreeNode {
  readonly entry: Entry
  readonly kids: [TreeNode | null, TreeNode | null]
  parent: TreeNode | null
  red: boolean
}

type Side = 0 | 1
const other = (side: Side): Side => (side === 0 ? 1 : 0)

/** 教科書どおりの赤黒木（足すだけ）。根がどれになるかと、足した項目の親を知るために使う */
class RedBlackTree {
  private root: TreeNode | null = null

  /** 根の項目 */
  get top(): Entry | undefined {
    return this.root?.entry
  }

  /** 項目を足し、足した時点での親の項目を返す。初めの1つなら null */
  insert(entry: Entry): Entry | null {
    let parent: TreeNode | null = null
    let side: Side = 0
    for (let at = this.root; at; at = at.kids[side]) {
      parent = at
      side = isLeftOf(entry, at.entry) ? 0 : 1
    }
    const node: TreeNode = { entry, kids: [null, null], parent, red: true }
    if (parent) parent.kids[side] = node
    else this.root = node
    this.repair(node)
    return parent && parent.entry
  }

  /** 赤が2つ続く所をなくす */
  private repair(added: TreeNode): void {
    let node = added
    while (node.parent?.red) {
      const parent: TreeNode = node.parent
      // 親が赤なら根ではないので、祖父母がある
      const grand = parent.parent!
      const side: Side = grand.kids[0] === parent ? 0 : 1
      const uncle = grand.kids[other(side)]
      grand.red = true
      if (uncle?.red) {
        parent.red = uncle.red = false
        node = grand
        continue
      }
      const bent = parent.kids[side] !== node
      if (bent) this.rotate(parent, side)
      const middle = bent ? node : parent
      middle.red = false
      this.rotate(grand, other(side))
      break
    }
    this.root!.red = false
  }

  /** node を side の側へ下げ、反対側の子を node のあった所へ上げる */
  private rotate(node: TreeNode, side: Side): void {
    const up = node.kids[other(side)]!
    const inner = up.kids[side]
    node.kids[other(side)] = inner
    if (inner) inner.parent = node
    up.parent = node.parent
    if (!node.parent) this.root = up
    else node.parent.kids[node.parent.kids[0] === node ? 0 : 1] = up
    up.kids[side] = node
    node.parent = up
  }
}

/** 表の入れ物1つ。items は前から読む順 */
interface Bucket {
  readonly items: Entry[]
  /** 項目が多いときの木。木にしていなければ null */
  readonly tree: RedBlackTree | null
}

/** 木の根の項目を、読む順の先頭に動かす */
function putTopFirst({ items, tree }: Bucket): void {
  const top = tree!.top!
  items.splice(items.indexOf(top), 1)
  items.unshift(top)
}

/** 木にした入れ物。前から順に木へ足し、最後に根を先頭に動かす */
function treeBucket(items: Entry[]): Bucket {
  const tree = new RedBlackTree()
  for (const e of items) tree.insert(e)
  const bucket: Bucket = { items, tree }
  putTopFirst(bucket)
  return bucket
}

/** 表を倍にしたとき、bucket のうち items だけが入る入れ物 */
function keepOnly(bucket: Bucket, items: Entry[]): Bucket {
  if (!bucket.tree || items.length <= UNTREEIFY_THRESHOLD) return { items, tree: null }
  return items.length === bucket.items.length ? bucket : treeBucket(items)
}

/** 表を倍にする。入れ物 i の項目は、i か、i + 元の大きさの入れ物に、読む順を保って分かれる */
function doubled(table: readonly Bucket[]): Bucket[] {
  const part = (moves: boolean) =>
    table.map((b) =>
      keepOnly(
        b,
        b.items.filter((e) => ((e.hash & table.length) !== 0) === moves),
      ),
    )
  return [...part(false), ...part(true)]
}

/**
 * Java の HashMap（`new HashMap<>()`）に、ResourceLocation のキーを keys の順に入れたあと、前から読んだ順（#334）。
 * 決まり（docs/create-throughput.md の TP-RECIPE-ORDER）だけを元に組んだもので、JDK のコードは写していない。
 * - 入れ物の中は入れた順。9 つ以上集まると、表が 64 以上なら木にし、小さければ表を倍にする
 * - 木に足した項目は、木の親のすぐ後ろに入る。そのあと、木の根が先頭に動く
 * - 数が表の 0.75 倍を超えると表を倍にする。木は、分けて 6 つ以下になればやめ、減れば作り直す
 * 同じキーは最初のものだけを数える
 */
export function javaHashMapOrder(keys: Iterable<string>): string[] {
  let table: Bucket[] = Array.from({ length: 16 }, () => ({ items: [], tree: null }))
  let size = 0
  for (const key of new Set(keys)) {
    const entry: Entry = { key, hash: spread(resourceLocationHash(key)) }
    const index = entry.hash & (table.length - 1)
    const bucket = table[index]!
    if (bucket.tree) {
      const parent = bucket.tree.insert(entry)!
      bucket.items.splice(bucket.items.indexOf(parent) + 1, 0, entry)
      putTopFirst(bucket)
    } else {
      bucket.items.push(entry)
      if (bucket.items.length > TREEIFY_THRESHOLD) {
        if (table.length < MIN_TREEIFY_CAPACITY) table = doubled(table)
        else table[index] = treeBucket(bucket.items)
      }
    }
    if (++size > table.length * 0.75) table = doubled(table)
  }
  return table.flatMap((b) => b.items.map((e) => e.key))
}

/** 表の大きさ capacity で、1つの入れ物に入るキーの数のいちばん大きいもの */
export function largestBucket(keys: Iterable<string>, capacity: number): number {
  const counts = new Map<number, number>()
  let most = 0
  for (const key of new Set(keys)) {
    const b = hashMapBucket(resourceLocationHash(key), capacity)
    const n = (counts.get(b) ?? 0) + 1
    counts.set(b, n)
    most = Math.max(most, n)
  }
  return most
}

function byId(a: ProcessingRecipe, b: ProcessingRecipe): number {
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0
}

/** 順が分からないときの結果（ID の名前順） */
export function unknownOrder(candidates: readonly ProcessingRecipe[], reason: string | null): RecipeOrder {
  return { recipes: [...candidates].sort(byId), known: false, reason, varies: [] }
}

/** 作業台のレシピの種類（ゲームでは、読まない特別な種類も同じ `minecraft:crafting` の表に入る） */
function isCraftingType(type: string): boolean {
  return type.startsWith('minecraft:crafting')
}

/** 版の番号（`1.18.2` → [1, 18, 2]） */
function versionParts(version: string): number[] {
  return version.split('.').map(Number)
}

/** レシピの一覧の作り方を調べてある版（1.18・1.20.1・1.21・1.21.1）。ほかの版と、版が分からないときは null */
export function recipeTableVersion(minecraft: string | null | undefined): '1.18' | '1.20.1' | '1.21.1' | null {
  if (!minecraft) return null
  const [major, minor, patch = 0] = versionParts(minecraft)
  if (major !== 1) return null
  if (minor === 18) return '1.18'
  if (minor === 20 && patch === 1) return '1.20.1'
  return minor === 21 && patch <= 1 ? '1.21.1' : null
}

/** 探す表の作り方 */
interface RecipeTable {
  /** 表の大きさ */
  readonly capacity: number
  /** 表に入るキー（分かる分）。表が小さいときに、1つの入れ物に 9 つ以上集まるかを調べる */
  readonly keys: readonly string[]
  /** 同じ入れ物の中の順が分からない理由。分かれば null（すべてのレシピの ID と入れた順が分かる） */
  readonly sameBucket: string | null
  /** 表を空にして、ファイルのレシピ、スクリプトが足したレシピの順に、それぞれ並列に入れ直した（1.21.1 の KubeJS。TP-RECIPE-VARIES） */
  readonly refilled?: boolean
}

/** 探す表。分からなければ理由 */
function recipeTable(book: RecipeBook, candidates: readonly ProcessingRecipe[]): RecipeTable | string {
  const info = book.order!
  if (info.minecraft === null) return 'Minecraft の版が分からない'
  if (info.files === null) return 'Minecraft 本体の jar を読めていないので、レシピの数が分からない'
  if (info.changedBy !== undefined) return `${info.changedBy} が起動のときにレシピを足し引きするので、レシピの数が分からない`
  const version = recipeTableVersion(info.minecraft)
  if (version === null) return `Minecraft ${info.minecraft} の順は調べていない`
  const fileIds = info.ids ?? []
  // Create Slice & Dice は、種類ごとの一覧を、すべてのレシピの表の並びで作り直す。数は、読んだレシピ（読まない種類が抜ける）と、
  // ファイルと足したもの（消えたものが残る）の間にある。どちらでも同じ大きさなら、並びが分かる
  if (info.reindexed !== undefined) {
    if (book.scriptsChangeRecipes) return 'KubeJS のスクリプトを動かしていないので、レシピの数が分からない'
    const capacity = hashMapCapacity(book.recipes.length)
    if (capacity !== hashMapCapacity(info.files + (book.scripts?.added ?? 0) + info.reindexed)) return 'Create Slice & Dice が一覧を作り直すときの、レシピの数が分からない'
    return { capacity, keys: book.recipes.map((r) => r.id), sameBucket: 'Create Slice & Dice は、すべてのレシピの表の並びで一覧を作り直すので、入れた順が分からない' }
  }
  // 1.20.1 の KubeJS は、レシピのイベントを受け取るスクリプトがあるときだけ、表を作り直す（RecipeManagerMixin の hasListeners）
  const untouched = version === '1.20.1' && !book.scriptsChangeRecipes && !book.scripts?.recipeHandlers
  // KubeJS がなければ、すべてのレシピのファイルを読む順に1つの表に入れた並び（どの版も）
  if (!info.kubejs || untouched) {
    const sameBucket = info.ids ? null : 'レシピのファイルの ID が分からない'
    return { capacity: hashMapCapacity(info.files), keys: fileIds, sameBucket }
  }
  if (book.scriptsChangeRecipes) return 'KubeJS のスクリプトを動かしていないので、レシピの数が分からない'
  if (version === '1.21.1') {
    // 1.21.1 の KubeJS は、表を空にしてから入れ直す（大きさは小さくならない）。入れ直す順は、並列に集めた表の順で決まらない
    const { added = 0, removed = 0, replaced = 0 } = book.scripts ?? {}
    const final = info.files - removed + added
    return {
      capacity: hashMapCapacity(Math.max(info.files, final)),
      keys: fileIds,
      sameBucket: 'KubeJS は表を空にして、並列に集めたレシピを入れ直すので、入れた順が決まらない',
      // レシピを変えるスクリプトがなければ、KubeJS は表を入れ直さない
      refilled: info.ids !== undefined && added + removed + replaced > 0,
    }
  }
  // 1.18.2 と 1.20.1 の KubeJS は、種類ごとの表を作り直す。大きさはその種類のレシピの数で決まる。入れる順は、すべてのレシピの表
  // （読まない種類も入り、消した数が分からない）の並び
  const type = candidates[0]!.type
  if (isCraftingType(type)) return '作業台のレシピは、読まない種類（特別なレシピ）も同じ表に入るので、数が分からない'
  const keys = book.recipes.filter((r) => r.type === type).map((r) => r.id)
  return {
    capacity: hashMapCapacity(keys.length),
    keys,
    sameBucket: 'KubeJS は、すべてのレシピの表（読まない種類も入るので、数が分からない）の並びで入れ直すので、入れた順が分からない',
  }
}

/** すべてのレシピのファイルを読む順に入れた表の並び（ID → 何番目）。RecipeOrderInfo ごとに覚えておく */
const fileTableOrders = new WeakMap<RecipeOrderInfo, ReadonlyMap<string, number>>()

function fileTableOrder(info: RecipeOrderInfo, ids: readonly string[]): ReadonlyMap<string, number> {
  let order = fileTableOrders.get(info)
  if (!order) {
    order = new Map(javaHashMapOrder(recipeFileReadOrder(ids)).map((id, i) => [id, i]))
    fileTableOrders.set(info, order)
  }
  return order
}

/**
 * candidates（同じ表を探すレシピ。どれも同じ種類か、作業台のレシピ）を、ゲームが探す順に並べる（TP-RECIPE-ORDER）。
 * 順が分からなければ ID の名前順にして、理由を付ける。1つ以下なら、そのまま分かったものとする
 */
export function gameRecipeOrder(book: RecipeBook | null, candidates: readonly ProcessingRecipe[]): RecipeOrder {
  if (candidates.length <= 1) return inOrder([...candidates])
  if (!book?.order) return unknownOrder(candidates, null)
  const script = candidates.find((r) => r.id.startsWith(SCRIPT_RECIPE_ID_PREFIX))
  if (script) return unknownOrder(candidates, `${script.id} は KubeJS のスクリプトが ID を決めずに足したレシピで、ゲームでの ID（中身から作る）が分からない`)
  const table = recipeTable(book, candidates)
  if (typeof table === 'string') return unknownOrder(candidates, table)
  const info = book.order
  if (table.sameBucket === null) {
    // すべてのレシピのファイルを入れた表をそのまま作る（同じ入れ物の中・木にした入れ物も決まる。#334）
    const index = fileTableOrder(info, info.ids!)
    const missing = candidates.find((r) => !index.has(r.id))
    if (missing) return unknownOrder(candidates, `${missing.id} がレシピのファイルの一覧にない`)
    return inOrder([...candidates].sort((a, b) => index.get(a.id)! - index.get(b.id)!))
  }
  const capacity = table.capacity
  if (capacity < MIN_TREEIFY_CAPACITY && largestBucket(table.keys, capacity) > 8) {
    return unknownOrder(candidates, '表の1つの入れ物に 9 つ以上集まり、入れた順で表の大きさが変わる')
  }
  const keyed = [...candidates].sort(byId).map((r) => ({ r, bucket: hashMapBucket(resourceLocationHash(r.id), capacity) }))
  keyed.sort((a, b) => a.bucket - b.bucket)
  const [first, second] = [keyed[0]!, keyed[1]!]
  const recipes = keyed.map((k) => k.r)
  if (first.bucket !== second.bucket) return inOrder(recipes)
  const unknown = unknownOrder(candidates, `${first.r.id} と ${second.r.id} が表の同じ入れ物に入り、その中の順が分からない（${table.sameBucket}）`)
  if (!table.refilled) return unknown
  // ファイルのレシピを全部入れてから、スクリプトが足したレシピを入れる。同じ組の中の順は、並列の処理の進み方で変わる
  const head = keyed.filter((k) => k.bucket === first.bucket).map((k) => k.r)
  const files = head.filter((r) => info.ids!.includes(r.id))
  const varies = files.length > 0 ? files : head
  if (varies.length > 1) return { ...unknown, varies }
  return inOrder([varies[0]!, ...recipes.filter((r) => r !== varies[0])])
}

/** ゲームの順が分かったときの結果 */
function inOrder(recipes: ProcessingRecipe[]): RecipeOrder {
  return { recipes, known: true, reason: null, varies: [] }
}

/** できる物の書き方（`minecraft:lava`、`minecraft:gravel ×2（50%）`）。できる物がなければ「なし」 */
function resultText(recipe: ProcessingRecipe): string {
  const items = recipe.results.map((r) => `${r.item}${r.count === 1 ? '' : ` ×${r.count}`}${r.chance === 1 ? '' : `（${Math.round(r.chance * 1000) / 10}%）`}`)
  return [...items, ...(recipe.fluidResults ?? [])].join('・') || 'なし'
}

/**
 * どのレシピになるかがサーバーの起動ごとに変わりうる機械の「問題」（TP-RECIPE-VARIES）。
 * できる物が同じなら載せない。同じ機械・同じ材料では1つだけ
 */
export class RecipeVariesIssues {
  private readonly issues = new Map<string, CalcIssue>()

  /** 位置 pos の機械で、material（材料の ID か、材料の説明）に合うレシピのうち varies（RecipeOrder.varies）のどれになるかが変わる */
  add(varies: readonly ProcessingRecipe[] | undefined, material: string, pos: Vec3): void {
    const results = [...new Set((varies ?? []).map(resultText))]
    const key = `${pos.join(',')}|${material}`
    if (results.length < 2 || this.issues.has(key)) return
    this.issues.set(key, {
      pos: [pos[0], pos[1], pos[2]],
      severity: 'warning',
      message: `${material.replace(/([!-~])$/, '$1 ')}に合うレシピが${varies!.length}つあり、どれになるかはサーバーを起動するたびに変わることがあります（${results.join(' / ')}）。1つを残してほかのレシピを消すか、材料を変えてください。`,
    })
  }

  list(): CalcIssue[] {
    return [...this.issues.values()]
  }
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
