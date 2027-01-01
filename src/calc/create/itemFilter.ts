// フィルター（docs/create-throughput.md「フィルター（#253）」、TP-FILTER）。
// ファンネル・ベルトのファンネル・真鍮のトンネルの生データにあるフィルターの物を読み、物を通すかを決める。
// 属性フィルターは attributeFilter.ts（TP-FILTER-ATTRIBUTE。#316）。

import { nbt, type NbtCompound } from '../../domain/nbt'
import { nbtEquals } from '../../io/nbt/nbtEquals'
import { nbtBoolean, nbtCompound, nbtNumber, nbtString } from '../nbtValues'
import { testAttributeFilter, type AttributeFacts, type FilterItem } from './attributeFilter'
import { BUILTIN_CREATE_TAGS } from './createBlockTags'

/** フィルターで物を通すか。unknown はフィルターで決まらなかったとき（通すとして仮定に載せる） */
export interface FilterTest {
  readonly pass: boolean
  /** 決まらなかった理由（仮定の文の頭。「〜ので、物を通すとした」と続ける） */
  readonly unknown: string | null
}

const PASS: FilterTest = { pass: true, unknown: null }
const LIST_FILTER = 'create:filter'
const ATTRIBUTE_FILTER = 'create:attribute_filter'
/** リストフィルターの中の物（1.21.1 の data component） */
const FILTER_ITEMS = 'create:filter_items'
const FILTER_BLACKLIST = 'create:filter_items_blacklist'
/** リストフィルターの「NBT も比べる」（1.21.1 の data component。#328） */
const FILTER_RESPECT_NBT = 'create:filter_items_respect_nbt'
/** 1.18.2 がフィルターの物から消す NBT（FilterItemStack.of） */
const REMOVED_TAGS: ReadonlySet<string> = new Set(['Enchantments', 'AttributeModifiers'])
/** 中のフィルターを読む深さの上限（フィルターの中のフィルター） */
const MAX_DEPTH = 4

export type { FilterItem } from './attributeFilter'

/**
 * フィルターの物（アイテムスタック。なければ null）が item を通すか。item は物の ID か、区別・保存された NBT を持つ物（FilterItem。#323）。
 * tags は属性フィルターの in_tag に使う Modpack のアイテムのタグ（なければ in_tag は決まらない）と、性質に使うレシピ（なければ性質は決まらない）
 */
export function testFilter(filter: NbtCompound | null, item: string | FilterItem, tags: AttributeFacts = BUILTIN_CREATE_TAGS): FilterTest {
  return test(filter, typeof item === 'string' ? { id: item } : item, tags, 0)
}

/** matchNbt はリストフィルターの「NBT も比べる」（1.18.2 の RespectNBT、1.21.1 の create:filter_items_respect_nbt。#328） */
function test(filter: NbtCompound | null, item: FilterItem, tags: AttributeFacts, depth: number, matchNbt = false): FilterTest {
  if (!filter) return PASS
  const id = nbtString(filter, 'id')
  const count = nbtNumber(filter, 'Count') ?? nbtNumber(filter, 'count') ?? 1
  if (!id || id === 'minecraft:air' || count <= 0) return PASS
  if (id === LIST_FILTER && depth < MAX_DEPTH) {
    const list = listFilter(filter, tags.listFilterNbt ?? false, tags.sixTagFilters ?? false)
    if (list.items.length > 0) {
      let unknown: string | null = null
      for (const inner of list.items) {
        const t = test(inner, item, tags, depth + 1, list.respectNbt)
        unknown ??= t.unknown
        if (t.pass && t.unknown === null) return { pass: !list.blacklist, unknown }
      }
      return { pass: unknown !== null || list.blacklist, unknown }
    }
    // 中の物がないとき：6.0 は通さない一覧なら何でも通し、通す一覧なら何も通さない（ListFilterItemStack.test）。
    // 0.5.1 は create:filter そのものだけを通す（FilterItemStack.test に戻る）
    if (list.hasList) return { pass: list.blacklist, unknown: null }
    return { pass: item.id === id, unknown: null }
  }
  if (id === ATTRIBUTE_FILTER) {
    const t = testAttributeFilter(filter, item, tags)
    if (t) return t.unknown === null ? t : { pass: true, unknown: `属性フィルターの属性「${t.unknown}」は物の ID・NBT・タグ・レシピでは決まらない` }
    // 属性の一覧がなければ、ふつうの物と同じくそのものだけを通す
    return { pass: item.id === id, unknown: null }
  }
  if (id.endsWith('_filter') || id === LIST_FILTER) return { pass: true, unknown: `フィルター ${id} の中身は読めない` }
  if (item.id !== id || !matchNbt) return { pass: item.id === id, unknown: null }
  return sameComponents(filter, item, tags.sixTagFilters ?? false)
}

/**
 * 物の NBT（components）が、リストフィルターの中の物と同じか（1.18.2 は canItemStacksStack、1.21.1 は isSameItemSameComponents。TP-FILTER。#328）。
 * 1.18.2 は、フィルターの中の物の付呪と属性を消してから比べる（FilterItemStack.of）ので、付呪のある物には合わない。
 * 1.20.1 の 6.0 は消さない（フィルターそのものの NBT だけから消す）。
 * 物の NBT が分からない・区別のある物（区別は NBT に書かれるが、その形を持たない）は決まらない
 */
function sameComponents(filter: NbtCompound, item: FilterItem, six: boolean): FilterTest {
  if (!item.stack || item.variant !== undefined) {
    return { pass: true, unknown: `リストフィルターは NBT も比べるが、${item.id} の NBT が分からない` }
  }
  const empty = nbt.compound()
  const field = filter.value.has('Count') ? 'tag' : 'components'
  const saved = nbtCompound(filter, field) ?? empty
  const want = field === 'tag' && !six ? nbt.compound([...saved.value].filter(([name]) => !REMOVED_TAGS.has(name))) : saved
  const have = nbtCompound(item.stack, field) ?? empty
  return { pass: nbtEquals(want, have), unknown: null }
}

/**
 * リストフィルターの中の物と、通さない一覧か。1.18.2・1.20.1 は tag、1.21.1 は components。
 * hasList は 6.0 の一覧があるか（中の物が空なら、通さない一覧（一覧があるときだけ）は何でも通し、ほかは何も通さない）
 */
function listFilter(filter: NbtCompound, listNbt: boolean, six: boolean): { items: NbtCompound[]; blacklist: boolean; hasList: boolean; respectNbt: boolean } {
  const items: NbtCompound[] = []
  const tag = nbtCompound(filter, 'tag')
  if (tag) {
    const inv = nbtCompound(tag, 'Items')
    const list = inv?.value.get('Items')
    if (list?.type === 'list') {
      for (const e of list.value) {
        /* v8 ignore else -- NBT のリストの要素は同じ型で、ゲームは物の一覧を compound のリストで書く */
        if (e.type === 'compound') items.push(e)
      }
    }
    // Fabric の 0.5.1-f までは RespectNBT をいつも無視する（shouldRespectNBT が常に false）
    return { items, blacklist: nbtBoolean(tag, 'Blacklist') ?? false, hasList: six, respectNbt: listNbt && (nbtBoolean(tag, 'RespectNBT') ?? false) }
  }
  const components = nbtCompound(filter, 'components')
  if (components) {
    const list = components.value.get(FILTER_ITEMS)
    // 一覧がなければ、通さない一覧の印も読まない（ListFilterItemStack の hasFilterItems）。何も通さない
    if (list?.type !== 'list') return { items, blacklist: false, hasList: true, respectNbt: false }
    for (const e of list.value) {
      /* v8 ignore if -- NBT のリストの要素は同じ型で、ゲームは filter_items を compound のリストで書く */
      if (e.type !== 'compound') continue
      const stack = nbtCompound(e, 'item')
      /* v8 ignore else -- ゲームは filter_items の要素に必ず item を書く */
      if (stack) items.push(stack)
    }
    return {
      items,
      blacklist: nbtBoolean(components, FILTER_BLACKLIST) ?? false,
      hasList: true,
      respectNbt: nbtBoolean(components, FILTER_RESPECT_NBT) ?? false,
    }
  }
  return { items, blacklist: false, hasList: false, respectNbt: false }
}
