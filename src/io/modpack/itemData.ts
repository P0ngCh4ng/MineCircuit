// 物のデータのファイル（docs/create-throughput.md の TP-FILTER-ATTRIBUTE「物のデータ」。#333）。
// エンチャントの最大のレベル（1.21 から。data/<ns>/enchantment/<名前>.json の max_level）と、
// NeoForge の物の data map（data/neoforge/data_maps/item/furnace_fuels.json・compostables.json）を読む。
// data map は物の ID とタグを書いたままの形で持つ。タグで照らすのは計算の側。

/** エンチャントのファイル */
const ENCHANTMENT_PATH = /^data\/([^/]+)\/enchantment\/(.+)\.json$/
/** 物の data map のファイル */
const ITEM_DATA_MAP_PATH = /^data\/([^/]+)\/data_maps\/item\/(.+)\.json$/

/** Yttr の、代わりに使える物のファイル（代わりの物 → 元の物） */
const SUBSTITUTES_PATH = /^data\/[^/]+\/yttr_substitutes\.json$/

/** 燃料の data map（値は燃える時間） */
export const FURNACE_FUELS = 'neoforge:furnace_fuels'
/** 堆肥の data map（値は段が上がる確率） */
export const COMPOSTABLES = 'neoforge:compostables'

/** 読む data map と、値の項目の名前・値の範囲 */
const DATA_MAPS: Readonly<Record<string, { readonly field: string; readonly valid: (n: number) => boolean }>> = {
  [FURNACE_FUELS]: { field: 'burn_time', valid: (n) => Number.isInteger(n) && n > 0 },
  [COMPOSTABLES]: { field: 'chance', valid: (n) => n >= 0 && n <= 1 },
}

/** NeoForge の、読み込む条件の項目 */
const CONDITIONS = 'neoforge:conditions'

/** data map の値1つ。key は物の ID か `#タグ`。value が null なら条件付きで、当てはまるか分からない */
export interface DataMapEntry {
  readonly key: string
  readonly value: number | null
  readonly replace: boolean
}

/** data map の消す項目1つ。conditional なら条件付きで、当てはまるか分からない */
export interface DataMapRemoval {
  readonly key: string
  readonly conditional: boolean
}

/** data map のファイル1つ。conditional ならファイルに条件があり、使われるか分からない */
export interface DataMapFile {
  readonly replace: boolean
  readonly conditional: boolean
  readonly values: readonly DataMapEntry[]
  readonly remove: readonly DataMapRemoval[]
}

/** 物のデータのファイルを、読み込みの順にまとめたもの。IndexedDB に保存するので、ただのデータだけにする */
export interface ItemDataFiles {
  /** エンチャントの ID → 最大のレベル。条件付きのファイルなら null（分からない） */
  readonly enchantments: Record<string, number | null>
  /** data map の ID（`neoforge:furnace_fuels`）→ ファイルの並び（読み込みの順） */
  readonly dataMaps: Record<string, DataMapFile[]>
  /** 物の ID → 代わりに使える物（Yttr の `data/<ns>/yttr_substitutes.json`。TP-RECIPE-SUBSTITUTES）。ファイルがなければ持たない */
  substitutes?: Record<string, string>
  /** substitutes が、先に読んだファイルの中身を捨てる（`replace`） */
  replaceSubstitutes?: true
}

export function emptyItemData(): ItemDataFiles {
  return { enchantments: {}, dataMaps: {} }
}

/** 物のデータのファイルか。そうならその種類と ID */
export function itemDataFileOf(path: string): { kind: 'enchantment' | 'dataMap' | 'substitutes'; id: string } | null {
  if (SUBSTITUTES_PATH.test(path)) return { kind: 'substitutes', id: path }
  const e = ENCHANTMENT_PATH.exec(path)
  if (e) return { kind: 'enchantment', id: `${e[1]}:${e[2]}` }
  const m = ITEM_DATA_MAP_PATH.exec(path)
  if (m && Object.hasOwn(DATA_MAPS, `${m[1]}:${m[2]}`)) return { kind: 'dataMap', id: `${m[1]}:${m[2]}` }
  return null
}

function isObject(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v)
}

/** namespace のない ID に `minecraft:` を付ける（`#` は残す） */
function withNamespace(id: string): string {
  const tag = id.startsWith('#')
  const name = tag ? id.slice(1) : id
  const full = name.includes(':') ? name : `minecraft:${name}`
  return tag ? `#${full}` : full
}

/** エンチャントの JSON の最大のレベル。条件付きなら null、形が違えば undefined（ゲームも読まない） */
function readEnchantment(data: unknown): number | null | undefined {
  if (!isObject(data)) return undefined
  const max = data.max_level
  if (typeof max !== 'number' || !Number.isInteger(max) || max < 1 || max > 255) return undefined
  return Object.hasOwn(data, CONDITIONS) ? null : max
}

/** data map の値（数か、値の項目を持つ物）。形が違えば undefined */
function readValue(v: unknown, map: (typeof DATA_MAPS)[string]): number | undefined {
  const n = typeof v === 'number' ? v : isObject(v) ? v[map.field] : undefined
  return typeof n === 'number' && map.valid(n) ? n : undefined
}

/** data map の JSON。形が違えば null（ゲームもそのファイルを使わない） */
function readDataMap(id: string, data: unknown): DataMapFile | null {
  const map = DATA_MAPS[id]!
  if (!isObject(data)) return null
  const values: DataMapEntry[] = []
  if (data.values !== undefined) {
    if (!isObject(data.values)) return null
    for (const [key, raw] of Object.entries(data.values)) {
      // `{ value, replace }` の形と、値そのものの形
      const wrapped = isObject(raw) && Object.hasOwn(raw, 'value')
      const value = readValue(wrapped ? raw.value : raw, map)
      if (value === undefined) return null
      const conditional = isObject(raw) && Object.hasOwn(raw, CONDITIONS)
      values.push({ key: withNamespace(key), value: conditional ? null : value, replace: wrapped && raw.replace === true })
    }
  }
  const remove: DataMapRemoval[] = []
  if (data.remove !== undefined) {
    if (!Array.isArray(data.remove)) return null
    for (const r of data.remove as unknown[]) {
      const key = typeof r === 'string' ? r : isObject(r) && typeof r.key === 'string' ? r.key : null
      if (key === null) return null
      remove.push({ key: withNamespace(key), conditional: isObject(r) && Object.hasOwn(r, CONDITIONS) })
    }
  }
  return { replace: data.replace === true, conditional: Object.hasOwn(data, CONDITIONS), values, remove }
}

/** 物のデータのファイル（path は `data/` から）を読んで into に足す。物のデータのファイルでなければ何もしない */
export function readItemDataFile(into: ItemDataFiles, path: string, data: unknown): void {
  const file = itemDataFileOf(path)
  if (!file) return
  if (file.kind === 'enchantment') {
    const max = readEnchantment(data)
    if (max !== undefined) into.enchantments[file.id] = max
    return
  }
  if (file.kind === 'substitutes') {
    // 名前の終わりの `?` は、物が登録になくてもよい印
    const name = (id: string) => withNamespace(id.replace(/\?$/, ''))
    if (!isObject(data)) return
    if (data.replace === true) into.replaceSubstitutes = true
    for (const [to, from] of Object.entries(data)) if (typeof from === 'string') (into.substitutes ??= {})[name(from)] = name(to)
    return
  }
  const map = readDataMap(file.id, data)
  if (map) (into.dataMaps[file.id] ??= []).push(map)
}

/** 物のデータを読み込みの順にまとめる。後のエンチャントが前のものに代わり、data map のファイルは後ろに足す。target を書き換える */
export function mergeItemData(target: ItemDataFiles, later: ItemDataFiles | undefined): ItemDataFiles {
  if (!later) return target
  Object.assign(target.enchantments, later.enchantments)
  if (later.substitutes) target.substitutes = { ...(later.replaceSubstitutes ? {} : target.substitutes), ...later.substitutes }
  for (const [id, files] of Object.entries(later.dataMaps)) (target.dataMaps[id] ??= []).push(...files)
  return target
}
