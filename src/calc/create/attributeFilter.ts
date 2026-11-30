// 属性フィルター（docs/create-throughput.md「フィルター（#253）」、TP-FILTER-ATTRIBUTE。#316）。
// 属性の一覧と一覧の種類を、1.18.2（0.5.1）の tag と 1.21.1（6.0）の components から読み、物を通すかを決める。
// 物の ID と Modpack のアイテムのタグで決まる属性（in_tag・added_by）と、Modpack のレシピで決まる性質（洗える・焼けるなど。#308）だけを照らし、
// ほかは決まらないとする。

import type { NbtCompound } from '../../domain/nbt'
import type { RecipeBook } from '../../io/modpack/recipes'
import { nbtBoolean, nbtCompound, nbtNumber, nbtString } from '../nbtValues'
import type { CreateTags } from './createBlockTags'
import { compostChance } from './composter'
import { recipesOfKind, type CreateRecipeKind } from './createRecipeTypes'

/** 属性を照らすのに使うもの：アイテムのタグ（in_tag）と、Modpack のレシピ（性質。なければその性質は決まらない） */
export interface AttributeFacts extends Pick<CreateTags, 'item'> {
  readonly recipes?: RecipeBook | null
}

/**
 * レシピで決まる性質（0.5.1 の `StandardTraits` の名前 → 6.0 の ID と、そのレシピの種類）。
 * 物を材料にするレシピがあれば合う（`testRecipe`、洗う・憑依は扇風機の `canProcess`）。堆肥は堆肥にできる物の表（`ComposterBlock`）
 */
const RECIPE_TRAITS: Readonly<Record<string, { readonly id: string; readonly kinds: readonly CreateRecipeKind[] | 'compost' }>> = {
  WASHABLE: { id: 'create:washable', kinds: ['splashing'] },
  HAUNTABLE: { id: 'create:hauntable', kinds: ['haunting'] },
  CRUSHABLE: { id: 'create:crushable', kinds: ['crushing', 'milling'] },
  SMELTABLE: { id: 'create:smeltable', kinds: ['smelting'] },
  SMOKABLE: { id: 'create:smokable', kinds: ['smoking'] },
  BLASTABLE: { id: 'create:blastable', kinds: ['blasting'] },
  COMPOSTABLE: { id: 'create:compostable', kinds: 'compost' },
}

/** 0.5.1 の性質の名前（`StandardTraits` の順。readNBT はこの順に探す） */
const STANDARD_TRAITS = [
  'DUMMY',
  'PLACEABLE',
  'CONSUMABLE',
  'FLUID_CONTAINER',
  'ENCHANTED',
  'MAX_ENCHANTED',
  'RENAMED',
  'DAMAGED',
  'BADLY_DAMAGED',
  'NOT_STACKABLE',
  'EQUIPABLE',
  'FURNACE_FUEL',
  'WASHABLE',
  'HAUNTABLE',
  'CRUSHABLE',
  'SMELTABLE',
  'SMOKABLE',
  'BLASTABLE',
  'COMPOSTABLE',
] as const

/** レシピで決まる性質の照らし方。レシピで決まらない性質なら undefined */
function traitTest(trait: string, facts: AttributeFacts): ((item: string) => boolean | null) | undefined {
  const def = Object.hasOwn(RECIPE_TRAITS, trait) ? RECIPE_TRAITS[trait] : Object.values(RECIPE_TRAITS).find((t) => t.id === trait)
  if (!def) return undefined
  const kinds = def.kinds
  if (kinds === 'compost') {
    // 本体の表にない物は、Mod が堆肥にできる物を足しているかもしれないので、本体の物だけを決める
    return (item) => (compostChance(item) !== null ? true : namespaceOf(item) === 'minecraft' ? false : null)
  }
  return (item) => {
    const book = facts.recipes
    if (!book) return null
    return kinds.some((k) => recipesOfKind(book, k).some((r) => r.items.includes(item) || r.tags.some((t) => book.itemTags[t]?.includes(item) ?? false)))
  }
}

/** 一覧の種類（AttributeFilterWhitelistMode。この順に 0・1・2） */
type WhitelistMode = 'whitelist_disj' | 'whitelist_conj' | 'blacklist'
const MODES: readonly WhitelistMode[] = ['whitelist_disj', 'whitelist_conj', 'blacklist']

/** 属性1つ分。照らせないものは test を持たない */
interface Attribute {
  /** 仮定に載せる名前（`in_tag`、`create:has_enchant` など） */
  readonly name: string
  readonly inverted: boolean
  /** 物が属性に合うか。決まらなければ null */
  readonly test?: (item: string) => boolean | null
}

/** 属性フィルターの結果。unknown は決まらなかった属性の名前（通すとして仮定に載せる） */
export interface AttributeTest {
  readonly pass: boolean
  readonly unknown: string | null
}

/** 0.5.1 の属性の名前（登録の順。ItemAttribute.fromNBT はこの順に探す） */
const LEGACY_KEYS = [
  'standard_trait',
  'in_tag',
  'in_item_group',
  'added_by',
  'has_enchant',
  'shulker_level',
  'color',
  'has_fluid',
  'has_name',
  'book_author',
  'book_copy',
  'astralsorcery_amulet',
  'astralsorcery_constellation',
  'astralsorcery_crystal',
  'astralsorcery_perk_gem',
] as const

/** 6.0 で、getCreatorModId が中身（エンチャント・ポーション）の Mod になる本体の物 */
const CONTENT_CREATOR = new Set([
  'minecraft:enchanted_book',
  'minecraft:potion',
  'minecraft:splash_potion',
  'minecraft:lingering_potion',
  'minecraft:tipped_arrow',
])

const namespaceOf = (id: string): string => (id.includes(':') ? id.slice(0, id.indexOf(':')) : 'minecraft')

/** タグの名前。namespace がなければ minecraft、先頭の # は取る */
const tagName = (name: string): string => {
  const bare = name.startsWith('#') ? name.slice(1) : name
  return bare.includes(':') ? bare : `minecraft:${bare}`
}

/**
 * 属性フィルターの物（id は create:attribute_filter）が item を通すか。
 * 属性の一覧を持たないときは null（ふつうの物と同じく、そのものだけを通す）
 */
export function testAttributeFilter(filter: NbtCompound, item: string, tags: AttributeFacts): AttributeTest | null {
  const read = readAttributes(filter, tags)
  if (!read) return null
  const { mode, attributes } = read
  let unknown: string | null = null
  // 照らす順はゲームと同じだが、結果は順によらない（どれか1つで決まるか、全部を見て決まる）
  for (const a of attributes) {
    const applies = a.test?.(item) ?? null
    if (applies === null) {
      unknown ??= a.name
      continue
    }
    const matches = applies !== a.inverted
    if (mode === 'whitelist_disj' && matches) return { pass: true, unknown: null }
    if (mode === 'whitelist_conj' && !matches) return { pass: false, unknown: null }
    if (mode === 'blacklist' && matches) return { pass: false, unknown: null }
  }
  if (unknown !== null) return { pass: true, unknown }
  return { pass: mode !== 'whitelist_disj', unknown: null }
}

function readAttributes(filter: NbtCompound, tags: AttributeFacts): { mode: WhitelistMode; attributes: Attribute[] } | null {
  const tag = nbtCompound(filter, 'tag')
  if (tag) {
    // 0.5.1：属性が1つもなければ、そのものだけを通す（AttributeFilterItemStack.test が super.test に戻る）
    const attributes = legacyAttributes(tag, tags)
    if (attributes.length === 0) return null
    return { mode: MODES[nbtNumber(tag, 'WhitelistMode') ?? 0] ?? 'whitelist_disj', attributes }
  }
  const components = nbtCompound(filter, 'components')
  if (!components || components.value.size === 0) return null
  // 6.0：components があれば、属性がなくても一覧の種類で決める
  const mode = nbtString(components, 'create:attribute_filter_whitelist_mode')
  return {
    mode: MODES.find((m) => m === mode) ?? 'whitelist_disj',
    attributes: componentAttributes(components, tags),
  }
}

/** 0.5.1 の tag.MatchedAttributes */
function legacyAttributes(tag: NbtCompound, tags: AttributeFacts): Attribute[] {
  const list = tag.value.get('MatchedAttributes')
  if (list?.type !== 'list') return []
  const out: Attribute[] = []
  for (const e of list.value) {
    /* v8 ignore if -- NBT のリストの要素は同じ型で、ゲームは属性を compound のリストで書く */
    if (e.type !== 'compound') continue
    const key = LEGACY_KEYS.find((k) => e.value.has(k))
    // 知らない属性の要素は飛ばす（ItemAttribute.fromNBT が null）
    if (!key) continue
    const inverted = nbtBoolean(e, 'Inverted') ?? false
    const body = nbtCompound(e, key)
    if (key === 'in_tag') {
      const name = `${nbtString(body, 'space') ?? 'minecraft'}:${nbtString(body, 'path') ?? ''}`
      out.push({ name: `in_tag（#${name}）`, inverted, test: (item) => tags.item(name, item) })
    } else if (key === 'added_by') {
      const mod = nbtString(body, 'id') ?? ''
      // Registry.ITEM.getKey の namespace
      out.push({ name: `added_by（${mod}）`, inverted, test: (item) => namespaceOf(item) === mod })
    } else if (key === 'standard_trait') {
      // 性質は、書いてある名前のうち StandardTraits の順で最初のもの（readNBT）
      const trait = STANDARD_TRAITS.find((t) => body?.value.has(t))
      const test = trait ? traitTest(trait, tags) : undefined
      out.push({ name: trait ? `standard_trait（${trait}）` : key, inverted, ...(test ? { test } : {}) })
    } else {
      out.push({ name: key, inverted })
    }
  }
  return out
}

/** 6.0 の create:attribute_filter_matched_attributes */
function componentAttributes(components: NbtCompound, tags: AttributeFacts): Attribute[] {
  const list = components.value.get('create:attribute_filter_matched_attributes')
  if (list?.type !== 'list') return []
  const out: Attribute[] = []
  for (const e of list.value) {
    /* v8 ignore if -- NBT のリストの要素は同じ型で、ゲームは属性を compound のリストで書く */
    if (e.type !== 'compound') continue
    const attribute = nbtCompound(e, 'attribute')
    const type = nbtString(attribute, 'type')
    if (!type) continue
    const inverted = nbtBoolean(e, 'inverted') ?? false
    const value = nbtString(attribute, 'value')
    if (type === 'create:in_tag' && value !== null) {
      const name = tagName(value)
      out.push({ name: `in_tag（#${name}）`, inverted, test: (item) => tags.item(name, item) })
    } else if (type === 'create:added_by' && value !== null) {
      // getCreatorModId：ふつうは ID の namespace。本体のエンチャントの本・ポーションなどは中身の Mod なので決まらない
      out.push({ name: `added_by（${value}）`, inverted, test: (item) => (CONTENT_CREATOR.has(item) ? null : namespaceOf(item) === value) })
    } else {
      const test = traitTest(type, tags)
      out.push({ name: type, inverted, ...(test ? { test } : {}) })
    }
  }
  return out
}
