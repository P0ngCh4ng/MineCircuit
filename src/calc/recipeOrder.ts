// ゲームがレシピを探す順（docs/create-throughput.md の TP-RECIPE-ORDER。#324）。
// Minecraft の RecipeManager は、レシピを Java の HashMap に入れ、その並びで前から探して最初に合うものを使う（`getRecipeFor` の findFirst）。
// HashMap の並びは、キー（レシピの ID）のハッシュと、表の大きさ（入れたレシピの数で決まる）で決まるので、数が分かれば再現できる。
// 表のどこに入るか（入れ物の番号）が同じレシピどうしの順は、入れた順で決まる。すべてのレシピの ID と入れた順が分かるとき（KubeJS なし）は、
// Java の HashMap（JDK 17・21 で同じ）の入れ方（9 つ以上集まったときの木、表を大きくしたときの分け方）をそのまま再現して決める（#334）。
// ここには Mod の名前を出さない。

import { SCRIPT_RECIPE_ID_PREFIX, type ProcessingRecipe, type RecipeBook, type RecipeOrderInfo } from '../io/modpack/recipes'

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

/** HashMap の項目（`HashMap.Node` と `TreeNode`） */
class MapNode {
  next: MapNode | null = null
  /** 木の項目（`TreeNode`） */
  tree = false
  parent: MapNode | null = null
  left: MapNode | null = null
  right: MapNode | null = null
  prev: MapNode | null = null
  red = false

  constructor(
    readonly hash: number,
    readonly key: string,
  ) {}
}

/**
 * 木の中で x を p のどちら側に置くか（`TreeNode.treeify`・`putTreeVal`）。ハッシュの小さい方が左、同じなら
 * `ResourceLocation.compareTo`（キーはどれも違うので 0 にならない）
 */
function treeDir(x: MapNode, p: MapNode): number {
  if (p.hash > x.hash) return -1
  if (p.hash < x.hash) return 1
  return compareResourceLocations(x.key, p.key)
}

function rotateLeft(root: MapNode, p: MapNode): MapNode {
  const r = p.right!
  const rl = (p.right = r.left)
  if (rl) rl.parent = p
  const pp = (r.parent = p.parent)
  if (!pp) (root = r).red = false
  else if (pp.left === p) pp.left = r
  else pp.right = r
  r.left = p
  p.parent = r
  return root
}

function rotateRight(root: MapNode, p: MapNode): MapNode {
  const l = p.left!
  const lr = (p.left = l.right)
  if (lr) lr.parent = p
  const pp = (l.parent = p.parent)
  if (!pp) (root = l).red = false
  else if (pp.right === p) pp.right = l
  else pp.left = l
  l.right = p
  p.parent = l
  return root
}

/**
 * 赤黒木に x を入れたあとの釣り合い（`TreeNode.balanceInsertion`）。新しい根を返す。
 * 回すときは、x の親と祖父母がいつもある（祖父母のない親は黒の根で、その前に返る）
 */
function balanceInsertion(root: MapNode, x: MapNode): MapNode {
  x.red = true
  for (;;) {
    let xp = x.parent
    if (!xp) {
      x.red = false
      return x
    }
    let xpp = xp.parent
    if (!xp.red || !xpp) return root
    const xppl = xpp.left
    const uncle = xp === xppl ? xpp.right : xppl
    if (uncle && uncle.red) {
      uncle.red = false
      xp.red = false
      xpp.red = true
      x = xpp
      continue
    }
    if (xp === xppl) {
      if (x === xp.right) {
        root = rotateLeft(root, (x = xp))
        xp = x.parent!
        xpp = xp.parent!
      }
      xp.red = false
      xpp.red = true
      root = rotateRight(root, xpp)
    } else {
      if (x === xp.left) {
        root = rotateRight(root, (x = xp))
        xp = x.parent!
        xpp = xp.parent!
      }
      xp.red = false
      xpp.red = true
      root = rotateLeft(root, xpp)
    }
  }
}

/**
 * Java の HashMap（`new HashMap<>()`）に、ResourceLocation のキーを keys の順に入れたあと、前から読んだ順（#334）。
 * 入れ物の中は入れた順につなぐが、9 つ以上集まると、表が 64 以上なら木にし（`treeifyBin`。木に足すときは木の親の後ろにつなぎ、
 * 根を先頭に動かす）、64 より小さければ表を倍にする。表を倍にするときは、入れ物の中の順を保って2つに分け、
 * 木は 6 つ以下になれば木をやめ、そうでなければ作り直す（`TreeNode.split`）。同じキーは最初のものだけを数える
 */
export function javaHashMapOrder(keys: Iterable<string>): string[] {
  let table: (MapNode | null)[] = []
  let threshold = 0

  const moveRootToFront = (root: MapNode): void => {
    const index = (table.length - 1) & root.hash
    const first = table[index]!
    if (root === first) return
    table[index] = root
    const rp = root.prev
    const rn = root.next
    if (rn) rn.prev = rp
    if (rp) rp.next = rn
    first.prev = root
    root.next = first
    root.prev = null
  }

  // hd からつながる項目で木を作る（`TreeNode.treeify`）
  const treeify = (hd: MapNode): void => {
    let root: MapNode | null = null
    for (let x: MapNode | null = hd; x; x = x.next) {
      x.left = x.right = null
      if (!root) {
        x.parent = null
        x.red = false
        root = x
        continue
      }
      let p: MapNode = root
      for (;;) {
        const dir = treeDir(x, p)
        const child = dir <= 0 ? p.left : p.right
        if (child) {
          p = child
          continue
        }
        x.parent = p
        if (dir <= 0) p.left = x
        else p.right = x
        root = balanceInsertion(root, x)
        break
      }
    }
    moveRootToFront(root!)
  }

  // 木の項目をただの項目に戻す（`TreeNode.untreeify`）
  const untreeify = (hd: MapNode): MapNode => {
    const head = new MapNode(hd.hash, hd.key)
    let tail = head
    for (let q = hd.next; q; q = q.next) {
      tail.next = new MapNode(q.hash, q.key)
      tail = tail.next
    }
    return head
  }

  // 入れ物の項目を、ビット bit が 0 のもの（lo）と 1 のもの（hi）に、順を保って分ける
  const splitList = (b: MapNode, bit: number, linkPrev: boolean) => {
    const lo: { head: MapNode | null; tail: MapNode | null; count: number } = { head: null, tail: null, count: 0 }
    const hi: { head: MapNode | null; tail: MapNode | null; count: number } = { head: null, tail: null, count: 0 }
    for (let e: MapNode | null = b, next: MapNode | null; e; e = next) {
      next = e.next
      e.next = null
      const side = (e.hash & bit) === 0 ? lo : hi
      if (linkPrev) e.prev = side.tail
      if (side.tail) side.tail.next = e
      else side.head = e
      side.tail = e
      side.count++
    }
    return { lo, hi }
  }

  // 木の入れ物を2つに分ける（`TreeNode.split`）
  const splitTree = (b: MapNode, index: number, bit: number): void => {
    const { lo, hi } = splitList(b, bit, true)
    const place = (part: typeof lo, at: number, other: typeof lo) => {
      if (!part.head) return
      if (part.count <= UNTREEIFY_THRESHOLD) table[at] = untreeify(part.head)
      else {
        table[at] = part.head
        // 分かれなければ、木はそのまま
        if (other.head) treeify(part.head)
      }
    }
    place(lo, index, hi)
    place(hi, index + bit, lo)
  }

  // 表を倍にする（`HashMap.resize`。初めは 16、上限の 0.75 倍で 12）
  const resize = (): void => {
    const oldTab = table
    const oldCap = oldTab.length
    const newCap = oldCap > 0 ? oldCap * 2 : 16
    threshold = oldCap > 0 ? threshold * 2 : 12
    table = new Array<MapNode | null>(newCap).fill(null)
    for (let j = 0; j < oldCap; j++) {
      const e = oldTab[j]
      if (!e) continue
      if (!e.next) table[e.hash & (newCap - 1)] = e
      else if (e.tree) splitTree(e, j, oldCap)
      else {
        const { lo, hi } = splitList(e, oldCap, false)
        table[j] = lo.head
        table[j + oldCap] = hi.head
      }
    }
  }

  // 入れ物の項目を木にする。表が小さければ、木にせず倍にする（`HashMap.treeifyBin`）
  const treeifyBin = (hash: number): void => {
    if (table.length < MIN_TREEIFY_CAPACITY) {
      resize()
      return
    }
    const index = (table.length - 1) & hash
    let tl: MapNode | null = null
    for (let e: MapNode | null = table[index]!; e; e = e.next) {
      const p = new MapNode(e.hash, e.key)
      p.tree = true
      if (tl) {
        p.prev = tl
        tl.next = p
      } else table[index] = p
      tl = p
    }
    treeify(table[index]!)
  }

  // 木に入れる（`TreeNode.putTreeVal`）。木の親の後ろにつなぎ、釣り合わせた根を先頭に動かす
  const putTreeVal = (root: MapNode, x: MapNode): void => {
    while (root.parent) root = root.parent
    let p = root
    for (;;) {
      const dir = treeDir(x, p)
      const child = dir <= 0 ? p.left : p.right
      if (child) {
        p = child
        continue
      }
      const xpn = p.next
      x.tree = true
      x.next = xpn
      if (dir <= 0) p.left = x
      else p.right = x
      p.next = x
      x.parent = x.prev = p
      if (xpn) xpn.prev = x
      moveRootToFront(balanceInsertion(root, x))
      return
    }
  }

  const seen = new Set<string>()
  let size = 0
  for (const key of keys) {
    if (seen.has(key)) continue
    seen.add(key)
    const hash = spread(resourceLocationHash(key))
    if (table.length === 0) resize()
    const i = (table.length - 1) & hash
    const p = table[i]
    const node = new MapNode(hash, key)
    if (!p) table[i] = node
    else if (p.tree) putTreeVal(p, node)
    else {
      let last = p
      let binCount = 0
      while (last.next) {
        last = last.next
        binCount++
      }
      last.next = node
      if (binCount >= TREEIFY_THRESHOLD - 1) treeifyBin(hash)
    }
    if (++size > threshold) resize()
  }

  const order: string[] = []
  for (const head of table) for (let e = head; e; e = e.next) order.push(e.key)
  return order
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

/** 探す表の作り方 */
interface RecipeTable {
  /** 表の大きさ */
  readonly capacity: number
  /** 表に入るキー（分かる分）。表が小さいときに、1つの入れ物に 9 つ以上集まるかを調べる */
  readonly keys: readonly string[]
  /** 同じ入れ物の中の順が分からない理由。分かれば null（すべてのレシピの ID と入れた順が分かる） */
  readonly sameBucket: string | null
}

/** 探す表。分からなければ理由 */
function recipeTable(book: RecipeBook, candidates: readonly ProcessingRecipe[]): RecipeTable | string {
  const info = book.order!
  if (info.minecraft === null) return 'Minecraft の版が分からない'
  if (info.files === null) return 'Minecraft 本体の jar を読めていないので、レシピの数が分からない'
  const [major, minor, patch = 0] = versionParts(info.minecraft)
  const v118 = major === 1 && minor === 18
  const v121 = major === 1 && minor === 21 && patch <= 1
  if (!v118 && !v121) return `Minecraft ${info.minecraft} の順は調べていない`
  const fileIds = info.ids ?? []
  // KubeJS がなければ、すべてのレシピのファイルを読む順に1つの表に入れた並び（1.18.2・1.21.1 とも）
  if (!info.kubejs) {
    const sameBucket = info.ids ? null : 'レシピのファイルの ID が分からない'
    return { capacity: hashMapCapacity(info.files), keys: fileIds, sameBucket }
  }
  if (book.scriptsChangeRecipes) return 'KubeJS のスクリプトを動かしていないので、レシピの数が分からない'
  if (v121) {
    // 1.21.1 の KubeJS は、表を空にしてから入れ直す（大きさは小さくならない）。入れ直す順は、並列に集めた表の順で決まらない
    const final = info.files - (book.scripts?.removed ?? 0) + (book.scripts?.added ?? 0)
    return {
      capacity: hashMapCapacity(Math.max(info.files, final)),
      keys: fileIds,
      sameBucket: 'KubeJS は表を空にして、並列に集めたレシピを入れ直すので、入れた順が決まらない',
    }
  }
  // 1.18.2 の KubeJS は、種類ごとの表を作り直す。大きさはその種類のレシピの数で決まる。入れる順は、すべてのレシピの表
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
  if (candidates.length <= 1) return { recipes: [...candidates], known: true, reason: null }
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
    return { recipes: [...candidates].sort((a, b) => index.get(a.id)! - index.get(b.id)!), known: true, reason: null }
  }
  const capacity = table.capacity
  if (capacity < MIN_TREEIFY_CAPACITY && largestBucket(table.keys, capacity) > 8) {
    return unknownOrder(candidates, '表の1つの入れ物に 9 つ以上集まり、入れた順で表の大きさが変わる')
  }
  const keyed = [...candidates].sort(byId).map((r) => ({ r, bucket: hashMapBucket(resourceLocationHash(r.id), capacity) }))
  keyed.sort((a, b) => a.bucket - b.bucket)
  const [first, second] = [keyed[0]!, keyed[1]!]
  if (first.bucket === second.bucket) {
    return unknownOrder(candidates, `${first.r.id} と ${second.r.id} が表の同じ入れ物に入り、その中の順が分からない（${table.sameBucket}）`)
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
