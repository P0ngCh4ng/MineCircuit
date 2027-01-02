// アイテムのタグ（#127）。jar・データパックの data/<namespace>/tags/items/（1.21 は tags/item/）の JSON を読み、
// 読み込みの順にまとめ、入れ子のタグ（`#forge:ores`）をたどって、タグ → アイテムの ID の一覧にする。
// レシピの材料のタグ（`forge:ores/iron`）がどのアイテムを指すかを調べるのに使う。
// ブロックのタグ（tags/blocks/）と液体のタグ（tags/fluids/）も同じ形なので、同じ関数で読む（#284・#310）。

/** jar・データパックの中のアイテムのタグのパス。1: namespace、2: tags/items/ の下のパス（.json なし） */
export const ITEM_TAG_PATH = /^data\/([^/]+)\/tags\/items?\/(.+)\.json$/

/**
 * jar・データパックの中の液体のタグのパス（1.21 は tags/fluid/）。1: namespace、2: tags/fluids/ の下のパス（.json なし）。
 * ファイルの形はアイテムのタグと同じなので、同じ関数で読む（#284）
 */
export const FLUID_TAG_PATH = /^data\/([^/]+)\/tags\/fluids?\/(.+)\.json$/

/**
 * jar・データパックの中のブロックのタグのパス（1.21 は tags/block/）。1: namespace、2: tags/blocks/ の下のパス（.json なし）。
 * ファイルの形はアイテムのタグと同じなので、同じ関数で読む（#310）
 */
export const BLOCK_TAG_PATH = /^data\/([^/]+)\/tags\/blocks?\/(.+)\.json$/

/** タグの種類（アイテム・ブロック・液体）。読み方と持ち方は同じで、置き場所だけが違う */
export type TagKind = 'item' | 'block' | 'fluid'

/** jar・データパックの中のタグのファイルなら、種類とタグの名前（`namespace:path`）。ほかは null */
export function tagFileOf(path: string): { kind: TagKind; id: string } | null {
  for (const [kind, re] of [
    ['item', ITEM_TAG_PATH],
    ['block', BLOCK_TAG_PATH],
    ['fluid', FLUID_TAG_PATH],
  ] as const) {
    const m = re.exec(path)
    if (m) return { kind, id: `${m[1]}:${m[2]}` }
  }
  return null
}

/** 3つの種類のタグのファイルの集まり */
export interface TagFileSet {
  readonly itemTags: ItemTagFiles
  readonly blockTags: ItemTagFiles
  readonly fluidTags: ItemTagFiles
}

/** 種類のタグの集まりを選ぶ */
export function tagsOfKind(set: TagFileSet, kind: TagKind): ItemTagFiles {
  return kind === 'item' ? set.itemTags : kind === 'block' ? set.blockTags : set.fluidTags
}

/**
 * タグのファイル1つ分（または、同じタグのファイルを読み込みの順にまとめたもの）。
 * IndexedDB に保存し、Worker にも送るので、ただのデータだけにする
 */
export interface ItemTagFile {
  /** true なら、前に読んだ同じタグの中身を捨てる */
  readonly replace: boolean
  /**
   * アイテムの ID（`minecraft:iron_ore`）か、入れ子のタグ（`#forge:ores/iron`）。
   * 頭に `!` が付くものは、そこまでに入れた物から外す（Forge・NeoForge の `remove`）
   */
  readonly values: string[]
  /** 必ずなければならない入れ子のタグ（`#` 付き。`required: false` と書いていないもの）。なければ持たない */
  readonly required?: string[]
  /** 入れ子をたどり終えたあとに足す物（Almost Unified）。このタグを入れ子にしているタグには広がらない */
  readonly late?: string[]
}

/** タグの名前（`#` なし）→ タグのファイル */
export type ItemTagFiles = Record<string, ItemTagFile>

/**
 * タグの JSON を読む。形が違えば null。
 * values と remove の項目は文字列か `{ id, required }`。namespace のない ID は `minecraft:` を付ける
 */
export function readItemTagFile(data: unknown): ItemTagFile | null {
  if (typeof data !== 'object' || data === null || Array.isArray(data)) return null
  const obj = data as Record<string, unknown>
  if (!Array.isArray(obj.values)) return null
  const values: string[] = []
  const required: string[] = []
  for (const v of obj.values) {
    const id = entryId(v)
    if (id === null) continue
    values.push(id)
    if (id.startsWith('#') && !(isObject(v) && v.required === false)) required.push(id)
  }
  for (const v of Array.isArray(obj.remove) ? obj.remove : []) {
    const id = entryId(v)
    if (id !== null) values.push(`${REMOVE}${id}`)
  }
  return tagFile(obj.replace === true, values, required)
}

/** 外す値の頭に付ける印。ID には使えない字 */
export const REMOVE = '!'

function entryId(v: unknown): string | null {
  const id = typeof v === 'string' ? v : isObject(v) && typeof v.id === 'string' ? v.id : ''
  return id.length > 0 ? withNamespace(id) : null
}

function tagFile(replace: boolean, values: readonly string[], required: readonly string[]): ItemTagFile {
  return { replace, values: unique(values), ...(required.length > 0 ? { required: unique(required) } : {}) }
}

/** `remove` を読まないローダー（Fabric）のときに、外す値を捨てる */
export function withoutRemovals(files: Readonly<ItemTagFiles>): ItemTagFiles {
  return Object.fromEntries(Object.entries(files).map(([tag, f]) => [tag, { ...f, values: f.values.filter((v) => !v.startsWith(REMOVE)) }]))
}

function isObject(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v)
}

function withNamespace(id: string): string {
  const tag = id.startsWith('#')
  const name = tag ? id.slice(1) : id
  const full = name.includes(':') ? name : `minecraft:${name}`
  return tag ? `#${full}` : full
}

/**
 * 同じタグのファイルを、読み込みの順に1つにまとめる。後のファイルは値を足す。
 * 後のファイルが replace なら、前の値を捨てる（まとめた結果も replace になり、さらに前のものを捨てる）
 */
export function mergeItemTagFile(earlier: ItemTagFile | undefined, later: ItemTagFile): ItemTagFile {
  if (!earlier || later.replace) return tagFile(later.replace, later.values, later.required ?? [])
  return tagFile(earlier.replace, [...earlier.values, ...later.values], [...(earlier.required ?? []), ...(later.required ?? [])])
}

/** タグのファイルの集まりを、読み込みの順にまとめる。target を書き換える */
export function mergeItemTagFiles(target: ItemTagFiles, later: Readonly<ItemTagFiles>): ItemTagFiles {
  for (const [tag, file] of Object.entries(later)) {
    target[tag] = mergeItemTagFile(Object.hasOwn(target, tag) ? target[tag] : undefined, file)
  }
  return target
}

/** 同じ値を1つにする。外す値があるときは順で結果が変わるので、後のものを残す */
function unique(values: readonly string[]): string[] {
  if (!values.some((v) => v.startsWith(REMOVE))) return [...new Set(values)]
  return [...new Set([...values].reverse())].reverse()
}

/**
 * 入れ子のタグをたどって、タグ（`#` なし）→ アイテムの ID の一覧にする。タグが輪になっていても止まる（輪の先は飛ばす）。
 * complete は、タグのファイルがすべてそろっているか。そろっていれば、必ずなければならないタグがない・輪になっているタグを、
 * ゲームと同じに中身ごと捨てる（TP-TAG-SOURCES）。そろっていなければ、読めなかったファイルにあるかもしれないので、その値だけを飛ばす
 */
export function flattenItemTags(files: Readonly<ItemTagFiles>, complete = false): Record<string, string[]> {
  /** たどり終えたタグの中身。null はゲームが捨てるタグ */
  const done = new Map<string, string[] | null>()
  const visiting = new Set<string>()

  // whole が false なら、輪のせいで途中までしかたどれていない。その結果は覚えずに、輪の外から読み直す
  const resolve = (tag: string): { items: string[] | null; whole: boolean } => {
    const hit = done.get(tag)
    if (hit !== undefined) return { items: hit, whole: true }
    if (visiting.has(tag)) return { items: null, whole: false }
    if (!Object.hasOwn(files, tag)) return { items: null, whole: true }
    visiting.add(tag)
    const required = new Set(complete ? files[tag].required : [])
    const items = new Set<string>()
    let whole = true
    let dropped = false
    for (const v of files[tag].values) {
      const remove = v.startsWith(REMOVE)
      const id = remove ? v.slice(REMOVE.length) : v
      const nested = id.startsWith('#') ? resolve(id.slice(1)) : { items: [id], whole: true }
      if (nested.items === null && !remove && required.has(id)) {
        dropped = true
        break
      }
      for (const item of nested.items ?? []) {
        if (remove) items.delete(item)
        else items.add(item)
      }
      if (!nested.whole) whole = false
    }
    visiting.delete(tag)
    const out = dropped ? null : [...items]
    if (whole || dropped) done.set(tag, out)
    return { items: out, whole: whole || dropped }
  }

  const result: Record<string, string[]> = {}
  for (const tag of Object.keys(files).sort()) result[tag] = [...new Set([...(resolve(tag).items ?? []), ...(files[tag].late ?? [])])]
  return result
}
