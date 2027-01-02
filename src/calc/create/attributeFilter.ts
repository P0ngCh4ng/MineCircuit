// 属性フィルター（docs/create-throughput.md「フィルター（#253）」、TP-FILTER-ATTRIBUTE。#316・#323）。
// 属性の一覧と一覧の種類を、1.18.2（0.5.1）の tag と 1.21.1（6.0）の components から読み、物を通すかを決める。
// 属性は、物の ID・Modpack のアイテムのタグ・レシピ（#308）・本体の物の性質の表（vanillaItems.ts）と、
// NBT が分かる物（設計図に保存された物、区別のある物）ならその NBT で照らす（#323）。決まらないものは決まらないとする。

import { nbt, type NbtCompound, type NbtTag } from '../../domain/nbt'
import { COMPOSTABLES, FURNACE_FUELS, type DataMapFile } from '../../io/modpack/itemData'
import type { RecipeBook } from '../../io/modpack/recipes'
import { nbtBoolean, nbtCompound, nbtNumber, nbtString } from '../nbtValues'
import type { CreateTags } from './createBlockTags'
import { compostChance } from './composter'
import { recipesOfKind, type CreateRecipeKind } from './createRecipeTypes'
import type { CreateVersion } from './createVersion'
import { dataMapHas } from './itemDataMaps'
import { parsePotionItemVariant } from './itemVariant'
import { vanillaMaxLevel } from './vanillaEnchantments'
import {
  DYE_COLORS,
  dyeItemColor,
  fuelTags,
  isBlockItem,
  isEquipable,
  isFood,
  isFuelItem,
  isShulkerBox,
  maxDamage,
  maxStackSize,
  NON_FLAMMABLE_WOOD,
  type DyeColor,
} from './vanillaItems'

/** 属性を照らすのに使うもの：アイテムのタグ（in_tag）と、Modpack のレシピ（性質。なければその性質は決まらない） */
export interface AttributeFacts extends Pick<CreateTags, 'item'> {
  readonly recipes?: RecipeBook | null
  /** リストフィルターの「NBT も比べる」（1.18.2 の `RespectNBT`）を見るか。なければ見ない（createVersion.ts の listFilterNbt） */
  readonly listFilterNbt?: boolean
  /** `tag` のフィルターを、6.0（1.20.1）の決まりで読むか（createVersion.ts の sixTagFilters） */
  readonly sixTagFilters?: boolean
}

/**
 * フィルターで照らす物（docs/design.md「物と液体の ID のほかの区別」）。
 * stack は設計図に保存されたアイテムスタック（1.18.2 は tag、1.21.1 は components を読む）。区別（variant）のある物は、
 * 属性に関わる NBT を持たない物として照らす。どちらもなければ NBT は分からない
 */
export interface FilterItem {
  readonly id: string
  readonly variant?: string
  readonly stack?: NbtCompound
}

/**
 * 照らす物。version は物の NBT の形（'0.5.1' は tag、'6.0' は components）。1.20.1 の 6.0 は tag で、six が true。
 * data は物の NBT。null は NBT がない、undefined は分からない
 */
interface Subject {
  readonly id: string
  readonly version: CreateVersion
  readonly six: boolean
  readonly data: NbtCompound | null | undefined
  /** 薬の物の薬の ID（区別から） */
  readonly potion: string | null
}

/** 属性が物に合うか。決まらなければ null */
type Test = (s: Subject) => boolean | null

const UNKNOWN: Test = () => null

/**
 * レシピで決まる性質の名前（0.5.1 の `StandardTraits` の名前を小文字にしたもの、6.0 の ID から `create:` を除いたもの）と、そのレシピの種類。
 * 物を材料にするレシピがあれば合う（`testRecipe`、洗う・憑依は扇風機の `canProcess`）。堆肥は堆肥にできる物の表（`ComposterBlock`）
 */
const RECIPE_TRAITS: Readonly<Record<string, readonly CreateRecipeKind[] | 'compost'>> = {
  washable: ['splashing'],
  hauntable: ['haunting'],
  crushable: ['crushing', 'milling'],
  smeltable: ['smelting'],
  smokable: ['smoking'],
  blastable: ['blasting'],
  compostable: 'compost',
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

const WRITTEN_BOOK = 'minecraft:written_book'
const ENCHANTED_BOOK = 'minecraft:enchanted_book'
const FIREWORK_ROCKET = 'minecraft:firework_rocket'
const FIREWORK_STAR = 'minecraft:firework_star'
/** 6.0 の、物の NBT を書き換えた値（data component） */
const MAX_STACK_SIZE = 'minecraft:max_stack_size'
const MAX_DAMAGE = 'minecraft:max_damage'
const FOOD = 'minecraft:food'

const withNamespace = (id: string): string => (id.includes(':') ? id : `minecraft:${id}`)
const namespaceOf = (id: string): string => withNamespace(id).slice(0, withNamespace(id).indexOf(':'))
const isVanilla = (id: string): boolean => namespaceOf(id) === 'minecraft'

/** Java の getString：文字列でなければ空の文字 */
const str = (data: NbtCompound | null, key: string): string => nbtString(data, key) ?? ''

/** compound の要素のリスト（ほかの型の要素は飛ばす） */
function compounds(tag: NbtTag | undefined): NbtCompound[] {
  if (tag?.type !== 'list') return []
  return tag.value.filter((e): e is NbtCompound => e.type === 'compound')
}

/** 性質の照らし方。知らない性質なら undefined */
function traitTest(trait: string, facts: AttributeFacts): Test | undefined {
  const recipe = Object.hasOwn(RECIPE_TRAITS, trait) ? RECIPE_TRAITS[trait] : undefined
  if (recipe === 'compost') {
    return (s) => isCompostable(s, facts)
  }
  if (recipe) {
    return (s) => {
      const book = facts.recipes
      if (!book) return null
      return recipe.some((k) => recipesOfKind(book, k).some((r) => r.items.includes(s.id) || r.tags.some((t) => book.itemTags[t]?.includes(s.id) ?? false)))
    }
  }
  return Object.hasOwn(ITEM_TRAITS, trait) ? (s) => ITEM_TRAITS[trait]!(s, facts) : undefined
}

/** レシピで決まらない性質（AllItemAttributeTypes の singleton、0.5.1 の StandardTraits） */
const ITEM_TRAITS: Readonly<Record<string, (s: Subject, facts: AttributeFacts) => boolean | null>> = {
  dummy: () => false,
  placeable: (s) => isBlockItem(s.id),
  consumable: (s) => {
    const patch = componentPatch(s, FOOD)
    return patch === undefined ? isFood(s.id) : patch !== 'removed'
  },
  // 0.5.1 の液体の入れ物の口は Mod のコード（Fabric API・Porting Lib を含む）が付ける
  fluid_container: (s) => {
    const fluids = fluidsOf(s)
    return fluids === null ? null : fluids.length > 0
  },
  enchanted: (s) => mapLength(enchantmentIds(s, false)),
  max_enchanted: (s, facts) => maxEnchanted(s, facts),
  renamed: (s) => {
    if (s.data === undefined) return null
    return s.version === '0.5.1' ? nbtString(nbtCompound(s.data, 'display'), 'Name') !== null : (s.data?.value.has('minecraft:custom_name') ?? false)
  },
  damaged: (s, facts) => {
    const d = damageOf(s, facts)
    return d === null ? null : d !== 'none'
  },
  badly_damaged: (s, facts) => {
    const d = damageOf(s, facts)
    if (d === null || d === 'none') return d && false
    return d.max === null ? null : d.damage / d.max > 3 / 4
  },
  not_stackable: (s, facts) => {
    const max = stackSizeOf(s)
    if (max === null) return null
    if (max <= 1) return true
    const d = damageOf(s, facts)
    return d === null ? null : d !== 'none'
  },
  // 1.20.1 は、絨毯と馬鎧の場所が手（体の場所は 1.20.5 から）なので、1.18.2 の表でよい
  equipable: (s) => isEquipable(s.id, s.version),
  furnace_fuel: (s, facts) => isFuel(s, facts),
}

/** 本体の燃料と色の決まりを選ぶ版。1.20.1 は、1.21.1 の表を使う（1.20.1 にない物は設計図に出てこない） */
const rulesVersion = (s: Subject): CreateVersion => (s.six ? '6.0' : s.version)

/** 物の名前などが分からないとき null。0 個なら false、1 個以上なら true */
function mapLength(ids: readonly string[] | null): boolean | null {
  return ids === null ? null : ids.length > 0
}

/** 6.0 の、物の data component の書き換え。書き換えた値、消した印（`!<名前>`）なら 'removed'、なければ undefined */
function componentPatch(s: Subject, key: string): NbtTag | 'removed' | undefined {
  if (s.version !== '6.0' || !s.data) return undefined
  if (s.data.value.has(`!${key}`)) return 'removed'
  return s.data.value.get(key)
}

/** 最大の数。6.0 は書き換えた値があればそれ */
function stackSizeOf(s: Subject): number | null {
  const patch = componentPatch(s, MAX_STACK_SIZE)
  return patch !== undefined && patch !== 'removed' && patch.type === 'int' ? patch.value : maxStackSize(s.id)
}

/**
 * 物の傷み（isDamageableItem・getDamageValue）。傷んでいなければ（耐久がない・壊れない・Damage が 0）'none'、
 * 傷んでいれば値と最大の耐久（KubeJS が変えたかもしれなければ null。TP-ITEM-DURABILITY）、分からなければ null
 */
function damageOf(s: Subject, facts: AttributeFacts): { readonly damage: number; readonly max: number | null } | 'none' | null {
  const patch = componentPatch(s, MAX_DAMAGE)
  const max = patch !== undefined && patch !== 'removed' && patch.type === 'int' ? patch.value : maxDamage(s.id)
  if (s.data === undefined) return max === 0 ? 'none' : null
  const v1 = s.version === '0.5.1'
  const unbreakable = v1 ? nbtBoolean(s.data, 'Unbreakable') === true : (s.data?.value.has('minecraft:unbreakable') ?? false)
  const damage = nbtNumber(s.data, v1 ? 'Damage' : 'minecraft:damage') ?? 0
  if (unbreakable || damage <= 0) return 'none'
  if (max === null) return null
  if (max <= 0) return 'none'
  if (facts.recipes?.itemChanges?.durability.includes(s.id)) return { damage, max: null }
  // 6.0 の getDamageValue は 0 から最大の耐久までに収める
  return { damage: v1 ? damage : Math.min(damage, max), max }
}

/**
 * 物のエンチャントの ID。stored なら、エンチャントの本は保存されたエンチャント（StoredEnchantments・minecraft:stored_enchantments）。
 * NBT が分からなければ null
 */
function enchantmentIds(s: Subject, stored: boolean): string[] | null {
  if (s.data === undefined) return null
  const book = stored && s.id === ENCHANTED_BOOK
  if (s.version === '0.5.1') {
    return compounds(s.data?.value.get(book ? 'StoredEnchantments' : 'Enchantments')).map((e) => withNamespace(str(e, 'id')))
  }
  const c = nbtCompound(s.data, book ? 'minecraft:stored_enchantments' : 'minecraft:enchantments')
  // 1.21.1 は { levels: { <ID>: <レベル> }, show_in_tooltip } か、levels の中身だけ
  const levels = nbtCompound(c, 'levels') ?? c
  return [...(levels?.value.keys() ?? [])].filter((k) => k !== 'show_in_tooltip').map(withNamespace)
}

/** Modpack の data map のファイル。6.0 で Modpack の物のデータがあるときだけ（なければ null） */
function dataMapFiles(s: Subject, facts: AttributeFacts, id: string): readonly DataMapFile[] | null {
  // data map は NeoForge 1.20.5 から。1.20.1 の Create 6.0 は、本体の表だけで決まる（#494）
  const data = s.version === '6.0' && facts.recipes?.order?.minecraft !== '1.20.1' ? facts.recipes?.itemData : undefined
  return data ? (data.dataMaps[id] ?? []) : null
}

/** 燃料か（TP-FILTER-ATTRIBUTE の FURNACE_FUEL） */
function isFuel(s: Subject, facts: AttributeFacts): boolean | null {
  const files = dataMapFiles(s, facts, FURNACE_FUELS)
  const listed = isFuelItem(s.id, rulesVersion(s))
  // 本体の燃料の表（6.0 は NeoForge 自身の data map と同じ）に入るか
  let base: boolean | null = listed === true
  for (const tag of listed === true ? [] : fuelTags(rulesVersion(s))) {
    const inTag = facts.item(tag, s.id)
    if (inTag === false) continue
    const never = inTag === null ? null : facts.item(NON_FLAMMABLE_WOOD, s.id)
    if (never === false) {
      base = true
      break
    }
    if (never === null) base = null
  }
  const fuel = files ? dataMapHas(files, base, s.id, facts.item, (t) => t > 0) : base
  // 本体の物で燃料の表にもタグにもなければ合わない。Mod の物は Mod のコードで燃料になるかもしれない
  return fuel === false && !isVanilla(s.id) ? null : fuel
}

/** 堆肥にできるか（TP-FILTER-ATTRIBUTE の COMPOSTABLE） */
function isCompostable(s: Subject, facts: AttributeFacts): boolean | null {
  const listed = compostChance(s.id, facts.recipes?.itemChanges) !== null
  const files = dataMapFiles(s, facts, COMPOSTABLES)
  // 6.0 は data map だけで決まる。NeoForge 自身の data map は本体の表と同じ
  if (files) return dataMapHas(files, listed, s.id, facts.item, (chance) => chance > 0)
  // 本体の表にない物は、Mod が堆肥にできる物を足しているかもしれないので、本体の物だけを決める
  return listed ? true : isVanilla(s.id) ? false : null
}

/** 0.5.1 の ResourceLocation として読める ID か（ResourceLocation.tryParse） */
const VALID_ID = /^[a-z0-9_.-]+:[a-z0-9/._-]*$/

/**
 * 物のエンチャントと、そのレベル（max_enchanted）。0.5.1 は EnchantmentHelper.getEnchantments（エンチャントの本は保存されたエンチャント）、
 * 6.0 は getTagEnchantments（minecraft:enchantments だけ）。NBT が分からない、または読めなければ null
 */
function enchantmentLevels(s: Subject): Map<string, number> | null {
  if (s.data === undefined) return null
  const out = new Map<string, number>()
  if (s.version === '0.5.1') {
    for (const e of compounds(s.data?.value.get(s.id === ENCHANTED_BOOK ? 'StoredEnchantments' : 'Enchantments'))) {
      const id = withNamespace(str(e, 'id'))
      // 読めない ID は登録されていないので飛ばす。レベルは整数にして 0〜255 に収める（getEnchantmentLevel）
      if (!VALID_ID.test(id)) continue
      out.set(id, Math.min(255, Math.max(0, Math.floor(nbtNumber(e, 'lvl') ?? 0))))
    }
    return out
  }
  const c = nbtCompound(s.data, 'minecraft:enchantments')
  const levels = nbtCompound(c, 'levels') ?? c
  for (const key of levels?.value.keys() ?? []) {
    if (key === 'show_in_tooltip') continue
    const level = nbtNumber(levels, key)
    // レベルは 0〜255 の整数（ItemEnchantments の LEVEL_CODEC）。外れれば物の NBT が読めない
    if (level === null || !Number.isInteger(level) || level < 0 || level > 255) return null
    out.set(withNamespace(key), level)
  }
  return out
}

/** エンチャントの最大のレベル。登録されていなければ 'unregistered'、分からなければ null */
function maxLevelOf(id: string, s: Subject, facts: AttributeFacts): number | 'unregistered' | null {
  if (s.version === '6.0') {
    const data = facts.recipes?.itemData?.enchantments
    if (data && Object.hasOwn(data, id)) return data[id]!
    return vanillaMaxLevel(id, '6.0')
  }
  // 1.18.2 のエンチャントの最大のレベルはコード。本体の namespace で表にない ID は登録されていない
  if (!isVanilla(id)) return null
  return vanillaMaxLevel(id, '0.5.1') ?? (s.six ? vanillaMaxLevel(id, '6.0') : null) ?? 'unregistered'
}

/** エンチャントのどれかが、そのエンチャントの最大のレベル以上か（maxEnchanted） */
function maxEnchanted(s: Subject, facts: AttributeFacts): boolean | null {
  const levels = enchantmentLevels(s)
  if (levels === null) return null
  let unknown = false
  for (const [id, level] of levels) {
    const max = maxLevelOf(id, s, facts)
    if (max === 'unregistered') continue
    if (max === null) unknown = true
    else if (max <= level) return true
  }
  return unknown ? null : false
}

/**
 * 6.0 の、液体の入れ物の口（NeoForge の FluidHandler.ITEM）を持つ物と中身の液体（TP-FILTER-ATTRIBUTE「6.0 の液体の入れ物」）。
 * NeoForge が FluidBucketWrapper を付ける、クラスが BucketItem そのものの物と牛乳のバケツ（Create が牛乳の液体を有効にする）
 */
const FLUID_ITEMS: ReadonlyMap<string, string> = new Map([
  ['minecraft:bucket', 'minecraft:empty'],
  ['minecraft:water_bucket', 'minecraft:water'],
  ['minecraft:lava_bucket', 'minecraft:lava'],
  ['minecraft:milk_bucket', 'neoforge:milk'],
  ['create:honey_bucket', 'create:honey'],
  ['create:chocolate_bucket', 'create:chocolate'],
])

/** 6.0 の物の液体の入れ物の中身。入れ物でなければ空、0.5.1 とほかの Mod の物は分からないので null */
function fluidsOf(s: Subject): readonly string[] | null {
  if (s.version === '0.5.1' && !s.six) return null
  const fluid = FLUID_ITEMS.get(s.id)
  // 牛乳の液体は、Forge 1.20.1 では本体の namespace
  if (fluid !== undefined) return [s.version === '0.5.1' && fluid === 'neoforge:milk' ? 'minecraft:milk' : fluid]
  // 本体と Create のほかの物は入れ物でない
  const ns = namespaceOf(s.id)
  return ns === 'minecraft' || ns === 'create' ? [] : null
}

/** 6.0 の getCreatorModId（NeoForge の CommonHooks.getDefaultCreatorModId） */
function creatorMod(s: Subject): string | null {
  const ns = namespaceOf(s.id)
  if (s.potion !== null) return namespaceOf(s.potion)
  if (s.id === ENCHANTED_BOOK) {
    const ids = enchantmentIds(s, true)
    if (ids === null) return null
    return ids.length === 1 ? namespaceOf(ids[0]!) : ns
  }
  if (!POTION_ITEMS.has(s.id)) return ns
  if (s.data === undefined) return null
  if (s.version === '0.5.1') return namespaceOf(withNamespace(str(s.data, 'Potion') || 'empty'))
  // minecraft:potion_contents は { potion, … } か、薬の ID だけ
  const contents = s.data?.value.get('minecraft:potion_contents')
  const potion = contents?.type === 'string' ? contents.value : nbtString(contents?.type === 'compound' ? contents : null, 'potion')
  return potion === null ? ns : namespaceOf(potion)
}

/** 6.0 で、getCreatorModId が薬の Mod になる本体の物 */
const POTION_ITEMS = new Set(['minecraft:potion', 'minecraft:splash_potion', 'minecraft:lingering_potion', 'minecraft:tipped_arrow'])

/** シュルカーボックスの中身（ShulkerLevels.canApply）。合う段階の名前、どれにも合わなければ 'none'、分からなければ null */
function shulkerFill(s: Subject): 'empty' | 'partial' | 'full' | 'none' | null {
  const shulker = isShulkerBox(s.id)
  if (shulker !== true) return shulker === false ? 'none' : null
  if (s.data === undefined) return null
  let entries: { slot: number; id: string; count: number }[]
  let size: number
  if (s.version === '0.5.1') {
    const be = nbtCompound(s.data, 'BlockEntityTag')
    if (!be) return 'empty'
    if (nbtString(be, 'LootTable') !== null) return 'none'
    const items = be.value.get('Items')
    if (items?.type !== 'list') return 'empty'
    // getList("Items", 10)：compound でない要素のリストは空のリスト
    entries = compounds(items).map((e) => ({ slot: (nbtNumber(e, 'Slot') ?? 0) & 255, id: str(e, 'id'), count: nbtNumber(e, 'Count') ?? 0 }))
    size = entries.length
  } else {
    const list = compounds(s.data?.value.get('minecraft:container'))
    // 中身のない入れ物は ItemContainerContents.EMPTY（LootTable を見る前に空と決まる）
    if (list.length === 0) return 'empty'
    if (s.data?.value.has('minecraft:container_loot')) return 'none'
    entries = list.map((e) => {
      const item = nbtCompound(e, 'item')
      return { slot: nbtNumber(e, 'slot') ?? 0, id: str(item, 'id'), count: nbtNumber(item, 'count') ?? 1 }
    })
    size = Math.max(...entries.map((e) => e.slot)) + 1
  }
  if (size < 27) return size === 0 ? 'empty' : 'partial'
  // 27 枠のどれもが、最大の数まで入っていれば、いっぱい
  let full = true
  for (let slot = 0; slot < 27; slot++) {
    const e = entries.find((x) => x.slot === slot && x.id !== '' && x.id !== 'minecraft:air' && x.count > 0)
    if (!e) return 'partial'
    const max = maxStackSize(withNamespace(e.id))
    if (max === null) full = false
    else if (e.count !== max) return 'partial'
  }
  return full ? 'full' : null
}

/** 染料のタグの名前。0.5.1 は Porting Lib の ForgeTags（c:<色>_dyes）、6.0 は NeoForge（c:dyes/<色>）、1.20.1 の 6.0 は Forge（forge:dyes/<色>） */
const dyeTag = (s: Subject, color: DyeColor): string => (s.version === '6.0' ? `c:dyes/${color}` : s.six ? `forge:dyes/${color}` : `c:${color}_dyes`)

/** 物の色（ColorAttribute.findMatchingDyeColors）。分からなければ null */
function colorsOf(s: Subject, facts: AttributeFacts): readonly DyeColor[] | null {
  const dye = dyeItemColor(s.id)
  // Mod の物は、染料の物（DyeItem）か分からない
  if (dye === undefined) return null
  if (dye !== null) return [dye]
  // 6.0 の DyeColor.getColor は黒の手前までしかタグを見ない
  for (const color of rulesVersion(s) === '0.5.1' ? DYE_COLORS : DYE_COLORS.slice(0, -1)) {
    const inTag = facts.item(dyeTag(s, color), s.id)
    if (inTag === null) return null
    if (inTag) return [color]
  }
  const firework = fireworkColors(s)
  if (firework === null) return null
  const path = s.id.slice(s.id.indexOf(':') + 1)
  return [...firework, ...DYE_COLORS.filter((c) => path.startsWith(`${c}_`))]
}

/** 花火の色（DyeColor の fireworkColor。DYE_COLORS の順。1.18.2 と 1.21.1 で同じ） */
const FIREWORK_COLORS: readonly number[] = [
  15790320, 15435844, 12801229, 6719955, 14602026, 4312372, 14188952, 4408131, 11250603, 2651799, 8073150, 2437522, 5320730, 3887386, 11743532, 1973019,
]

/** 爆発の色の数。0.5.1 は int の配列だけ（getIntArray）、6.0 は数のリストも読む（data component の読み方） */
function colorValues(tag: NbtTag | undefined, version: CreateVersion): number[] {
  if (tag?.type === 'intArray') return [...tag.value]
  if (version === '0.5.1' || tag?.type !== 'list') return []
  return tag.value.flatMap((e) => (e.type === 'byte' || e.type === 'short' || e.type === 'int' ? [e.value] : []))
}

/**
 * 花火の爆発の色（getFireworkStarColors）。花火でなければ空、NBT が分からなければ null。
 * 6.0 の花火の星はふつう minecraft:fireworks を持たないので、NBT が分からなければ爆発がないとみなす
 */
function fireworkColors(s: Subject): DyeColor[] | null {
  const rocket = s.id === FIREWORK_ROCKET
  if (!rocket && s.id !== FIREWORK_STAR) return []
  if (s.data === undefined) return s.version === '6.0' && !rocket ? [] : null
  const v1 = s.version === '0.5.1'
  let explosions: NbtCompound[]
  if (!v1) explosions = compounds(nbtCompound(s.data, 'minecraft:fireworks')?.value.get('explosions'))
  else if (rocket) explosions = compounds(nbtCompound(s.data, 'Fireworks')?.value.get('Explosions'))
  else explosions = [nbtCompound(s.data, 'Explosion')].filter((e) => e !== null)
  const out = new Set<DyeColor>()
  for (const e of explosions) {
    for (const key of v1 ? ['Colors', 'FadeColors'] : ['colors', 'fade_colors']) {
      for (const value of colorValues(e.value.get(key), s.version)) {
        // 同じ数の花火の色がなければ、何の色にもならない（byFireworkColor が null）
        const color = DYE_COLORS[FIREWORK_COLORS.indexOf(value)]
        if (color) out.add(color)
      }
    }
  }
  return [...out]
}

/** 名前（has_name）。名前がなければ空の文字、分からなければ null */
function customName(s: Subject): string | null {
  if (s.data === undefined) return null
  if (s.version === '6.0') {
    if (!s.data?.value.has('minecraft:custom_name')) return ''
    // ItemNameAttribute は名前の文字を、もう一度 JSON として読む（Gson のゆるい読み方）
    const name = nbtString(s.data, 'minecraft:custom_name')
    const text = name === null ? null : jsonText(name)
    if (text === null || text === '') return text
    // 英字か _ で始まり、英字・数字・_ だけの文字（true・false・null を除く）は、そのまま文字として読まれる
    return /^[A-Za-z_]\w*$/.test(text) && !/^(true|false|null)$/i.test(text) ? text : null
  }
  const name = nbtString(nbtCompound(s.data, 'display'), 'Name')
  if (name === null) return ''
  // Component.Serializer.fromJson が JsonParseException を投げると、空の文字
  return isJson(name) ? plainText(JSON.parse(name)) : ''
}

/** JSON として読めるか */
function isJson(source: string): boolean {
  try {
    JSON.parse(source)
    return true
  } catch {
    return false
  }
}

/** JSON の文字の、名前の文字。JSON として読めない、または文字だけでは決まらなければ null */
function jsonText(source: string): string | null {
  return isJson(source) ? plainText(JSON.parse(source)) : null
}

/** JSON の文字（Component.getString）。翻訳など、文字だけでは決まらないものは null */
function plainText(json: unknown): string | null {
  if (json === null) return ''
  // JSON.parse の値は、文字・数・真偽・null・配列・オブジェクトのどれか
  if (typeof json !== 'object') return String(json)
  let parts: readonly unknown[]
  if (Array.isArray(json)) parts = json
  else {
    const { text, extra } = json as { text?: unknown; extra?: unknown }
    if (typeof text !== 'string') return null
    parts = [text, ...(Array.isArray(extra) ? extra : [])]
  }
  let out = ''
  for (const p of parts) {
    const t = plainText(p)
    if (t === null) return null
    out += t
  }
  return out
}

/** 本の著者（book_author）。なければ空の文字、分からなければ null */
function bookAuthor(s: Subject): string | null {
  if (s.data === undefined) return isVanilla(s.id) && s.id !== WRITTEN_BOOK ? '' : null
  if (s.version === '0.5.1') return str(s.data, 'author')
  return str(nbtCompound(s.data, 'minecraft:written_book_content'), 'author')
}

/** 本の写しの世代（book_copy）。署名された本でなければ -1、分からなければ null */
function bookGeneration(s: Subject): number | null {
  if (s.data === undefined) return isVanilla(s.id) && s.id !== WRITTEN_BOOK ? -1 : null
  if (s.version === '6.0') {
    const content = nbtCompound(s.data, 'minecraft:written_book_content')
    return content ? (nbtNumber(content, 'generation') ?? 0) : -1
  }
  if (!s.data) return -1
  // WrittenBookItem か。Mod の物は分からない
  if (s.id === WRITTEN_BOOK) return nbtNumber(s.data, 'generation') ?? 0
  return isVanilla(s.id) ? -1 : null
}

/** 0.5.1 の Astral Sorcery の NBT。1.18.2 の Astral Sorcery はないので、NBT が分からない物も持たないとみなす */
const astral = (s: Subject): NbtCompound | null => nbtCompound(s.data ?? null, 'astralsorcery')

/** 属性フィルターの一覧の種類（AttributeFilterWhitelistMode。この順に 0・1・2） */
type WhitelistMode = 'whitelist_disj' | 'whitelist_conj' | 'blacklist'
const MODES: readonly WhitelistMode[] = ['whitelist_disj', 'whitelist_conj', 'blacklist']

/** 属性1つ分 */
interface Attribute {
  /** 仮定に載せる名前（`in_tag（#c:ingots）`、`create:has_enchant` など） */
  readonly name: string
  readonly inverted: boolean
  readonly test: Test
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
type LegacyKey = (typeof LEGACY_KEYS)[number]

/** シュルカーボックスの中身の段階（ShulkerLevels） */
const SHULKER_LEVELS = ['empty', 'partial', 'full'] as const

/** タグの名前。namespace がなければ minecraft、先頭の # は取る */
const tagName = (name: string): string => withNamespace(name.startsWith('#') ? name.slice(1) : name)

/**
 * 属性フィルターの物（id は create:attribute_filter）が item を通すか。
 * 属性の一覧を持たないときは null（ふつうの物と同じく、そのものだけを通す）
 */
export function testAttributeFilter(filter: NbtCompound, item: string | FilterItem, tags: AttributeFacts): AttributeTest | null {
  const read = readAttributes(filter, tags)
  if (!read) return null
  const { mode, attributes, version } = read
  const six = tags.sixTagFilters ?? false
  const s = subjectOf(typeof item === 'string' ? { id: item } : item, version, six)
  let unknown: string | null = null
  // 照らす順はゲームと同じだが、結果は順によらない（どれか1つで決まるか、全部を見て決まる）
  for (const a of attributes) {
    const applies = a.test(s)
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

/** 照らす物の NBT を版に合わせて読む */
function subjectOf(item: FilterItem, version: CreateVersion, six: boolean): Subject {
  const id = withNamespace(item.id)
  const data = item.stack ? nbtCompound(item.stack, version === '0.5.1' ? 'tag' : 'components') : item.variant !== undefined ? null : undefined
  return { id, version, six, data, potion: parsePotionItemVariant(item.variant) }
}

function readAttributes(filter: NbtCompound, tags: AttributeFacts): { mode: WhitelistMode; attributes: Attribute[]; version: CreateVersion } | null {
  const tag = nbtCompound(filter, 'tag')
  if (tag) {
    // 0.5.1：属性が1つもなければ、そのものだけを通す（AttributeFilterItemStack.test が super.test に戻る）
    const attributes = legacyAttributes(tag, tags)
    if (attributes.length === 0) return null
    return { mode: MODES[nbtNumber(tag, 'WhitelistMode') ?? 0] ?? 'whitelist_disj', attributes, version: '0.5.1' }
  }
  const components = nbtCompound(filter, 'components')
  if (!components || components.value.size === 0) return null
  // 6.0：components があれば、属性がなくても一覧の種類で決める
  const mode = nbtString(components, 'create:attribute_filter_whitelist_mode')
  return {
    mode: MODES.find((m) => m === mode) ?? 'whitelist_disj',
    attributes: componentAttributes(components, tags),
    version: '6.0',
  }
}

/** 1.20.1 の 6.0 で、0.5.1 から名前が変わった属性。元の名前の物は読まずに飛ばす（AllItemAttributeLegacyDeserializers） */
const RENAMED_KEYS: Readonly<Partial<Record<LegacyKey, string>>> = { shulker_level: 'shulker_fill_level', color: 'has_color' }

/**
 * 1.20.1 の 6.0 の属性（`attributeId` と、属性ごとの項目。ItemAttribute.saveStatic）を、0.5.1 の名前と中身に直す表。
 * 左は attributeId の path、右は 0.5.1 の名前と、項目の名前（[6.0, 0.5.1]。同じなら書かない）
 */
const SIX_ATTRIBUTES: Readonly<Record<string, readonly [LegacyKey, (readonly [string, string])?]>> = {
  in_item_group: ['in_item_group'],
  added_by: ['added_by', ['modId', 'id']],
  has_enchant: ['has_enchant', ['enchantId', 'id']],
  shulker_fill_level: ['shulker_level', ['level', 'id']],
  has_color: ['color', ['color', 'id']],
  has_fluid: ['has_fluid', ['fluidId', 'id']],
  has_name: ['has_name'],
  book_author: ['book_author'],
  book_copy: ['book_copy'],
  astral_amulet: ['astralsorcery_amulet'],
  astral_attunment: ['astralsorcery_constellation'],
  astral_crystal: ['astralsorcery_crystal'],
  astral_perk_gem: ['astralsorcery_perk_gem'],
}

/** 属性の一覧の要素の、名前と中身。飛ばす要素なら null、Mod が足した属性なら名前だけ */
function legacyEntry(e: NbtCompound, six: boolean): { key: LegacyKey; body: NbtCompound | null } | { other: string } | null {
  if (!six) {
    const key = LEGACY_KEYS.find((k) => e.value.has(k))
    return key ? { key, body: nbtCompound(e, key) } : null
  }
  for (const key of LEGACY_KEYS) {
    const name = RENAMED_KEYS[key] ?? key
    if (e.value.has(name)) return { key, body: nbtCompound(e, name) }
  }
  const id = nbtString(e, 'attributeId')
  if (!id) return null
  if (!id.startsWith('create:')) return { other: id }
  const path = id.slice('create:'.length)
  if (path === 'in_tag') {
    const name = tagName(nbtString(e, 'tag') ?? '')
    const colon = name.indexOf(':')
    return { key: 'in_tag', body: nbt.compound({ space: nbt.string(name.slice(0, colon)), path: nbt.string(name.slice(colon + 1)) }) }
  }
  const known = Object.hasOwn(SIX_ATTRIBUTES, path) ? SIX_ATTRIBUTES[path]! : null
  if (known) {
    const [key, field] = known
    const value = field && e.value.get(field[0])
    return { key, body: value ? nbt.compound({ [field[1]]: value }) : e }
  }
  const trait = STANDARD_TRAITS.find((t) => t.toLowerCase() === path)
  return trait ? { key: 'standard_trait', body: nbt.compound({ [trait]: nbt.byte(1) }) } : null
}

/** tag.MatchedAttributes（0.5.1 と、1.20.1 の 6.0） */
function legacyAttributes(tag: NbtCompound, tags: AttributeFacts): Attribute[] {
  const list = tag.value.get('MatchedAttributes')
  if (list?.type !== 'list') return []
  const out: Attribute[] = []
  for (const e of list.value) {
    /* v8 ignore if -- NBT のリストの要素は同じ型で、ゲームは属性を compound のリストで書く */
    if (e.type !== 'compound') continue
    const six = tags.sixTagFilters ?? false
    const entry = legacyEntry(e, six)
    // 知らない属性の要素は飛ばす（ItemAttribute.fromNBT・loadStatic が null）
    if (!entry) continue
    const inverted = nbtBoolean(e, 'Inverted') ?? false
    if ('other' in entry) {
      out.push({ name: entry.other, inverted, test: UNKNOWN })
      continue
    }
    const { key, body } = entry
    if (key === 'in_tag') {
      const name = `${nbtString(body, 'space') ?? 'minecraft'}:${nbtString(body, 'path') ?? ''}`
      out.push({ name: `in_tag（#${name}）`, inverted, test: (s) => tags.item(name, s.id) })
    } else if (key === 'added_by') {
      const mod = nbtString(body, 'id') ?? ''
      // 0.5.1 は Registry.ITEM.getKey の namespace、6.0 は getCreatorModId
      out.push({ name: `added_by（${mod}）`, inverted, test: six ? equalsOrNull(creatorMod, mod) : (s) => namespaceOf(s.id) === mod })
    } else if (key === 'standard_trait') {
      // 性質は、書いてある名前のうち StandardTraits の順で最初のもの（readNBT）
      const trait = STANDARD_TRAITS.find((t) => body?.value.has(t))
      const test = trait ? traitTest(trait.toLowerCase(), tags) : undefined
      out.push({ name: trait ? `standard_trait（${trait}）` : key, inverted, test: test ?? UNKNOWN })
    } else {
      out.push({ name: key, inverted, test: legacyTest(key, body, tags) })
    }
  }
  return out
}

/** 0.5.1 の、物の ID・タグ・レシピのほかの属性の照らし方 */
function legacyTest(key: LegacyKey, body: NbtCompound | null, facts: AttributeFacts): Test {
  switch (key) {
    case 'has_enchant':
      return hasEnchant(nbtString(body, 'id'))
    case 'shulker_level':
      return shulkerLevel(nbtString(body, 'id'))
    case 'color':
      // id がなければ紫（ColorAttribute.EMPTY）。番号が 0〜15 の外なら白（DyeColor.byId）
      return hasColor(body?.value.has('id') ? (DYE_COLORS[nbtNumber(body, 'id') ?? 0] ?? 'white') : 'purple', facts)
    case 'has_fluid': {
      // Fabric 0.5.1-f の FluidContentsAttribute.extractFluids は空のリストを返す
      if (!facts.sixTagFilters) return () => false
      const want = withNamespace(str(body, 'id'))
      return (s) => fluidsOf(s)?.includes(want) ?? null
    }
    case 'has_name':
      return equalsOrNull(customName, str(body, 'name'))
    case 'book_author':
      return equalsOrNull(bookAuthor, str(body, 'author'))
    case 'book_copy':
      return equalsOrNull(bookGeneration, nbtNumber(body, 'generation') ?? 0)
    case 'astralsorcery_amulet': {
      const ench = str(body, 'enchName')
      const type = nbtNumber(body, 'enchType') ?? 0
      return (s) => compounds(astral(s)?.value.get('amuletEnchantments')).some((t) => str(t, 'ench') === ench && (nbtNumber(t, 'type') ?? 0) === type)
    }
    case 'astralsorcery_constellation': {
      const name = str(body, 'constellation')
      return (s) => {
        const a = astral(s)
        let constellation = a?.value.has('constellation') ? str(a, 'constellation') : str(a, 'constellationName')
        if (s.id.includes('shifting_star_')) constellation = s.id.replaceAll('shifting_star_', '')
        return constellation === name
      }
    }
    case 'astralsorcery_crystal': {
      const property = str(body, 'property')
      return (s) => compounds(nbtCompound(astral(s), 'crystalProperties')?.value.get('attributes')).some((t) => str(t, 'property') === property)
    }
    case 'astralsorcery_perk_gem': {
      const type = str(body, 'type')
      return (s) => compounds(astral(s)?.value.get('attribute_modifiers')).some((t) => str(t, 'type') === type)
    }
    default:
      // in_item_group：クリエイティブのタブの中身は Mod のコードが決める
      return UNKNOWN
  }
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
      out.push({ name: `in_tag（#${name}）`, inverted, test: (s) => tags.item(name, s.id) })
    } else if (type === 'create:added_by' && value !== null) {
      // getCreatorModId：ふつうは ID の namespace。本体のエンチャントの本・ポーションなどは中身の Mod
      out.push({ name: `added_by（${value}）`, inverted, test: equalsOrNull(creatorMod, value) })
    } else {
      out.push({ name: type, inverted, test: componentTest(type, attribute, tags) })
    }
  }
  return out
}

/** 6.0 の、in_tag・added_by のほかの属性の照らし方 */
function componentTest(type: string, attribute: NbtCompound | null, facts: AttributeFacts): Test {
  const value = nbtString(attribute, 'value')
  switch (type) {
    case 'create:has_enchant':
      return hasEnchant(value)
    case 'create:shulker_fill_level':
      return shulkerLevel(value)
    case 'create:has_color': {
      const color = DYE_COLORS.find((c) => c === value)
      return color ? hasColor(color, facts) : UNKNOWN
    }
    case 'create:has_fluid': {
      if (value === null) return UNKNOWN
      const want = withNamespace(value)
      return (s) => {
        const fluids = fluidsOf(s)
        return fluids === null ? null : fluids.includes(want)
      }
    }
    case 'create:has_name':
      return value === null ? UNKNOWN : equalsOrNull(customName, value)
    case 'create:book_author':
      return value === null ? UNKNOWN : equalsOrNull(bookAuthor, value)
    case 'create:book_copy': {
      const generation = nbtNumber(attribute, 'value')
      return generation === null ? UNKNOWN : equalsOrNull(bookGeneration, generation)
    }
    default: {
      const trait = type.startsWith('create:') && type !== 'create:dummy' ? traitTest(type.slice('create:'.length), facts) : undefined
      return trait ?? UNKNOWN
    }
  }
}

/** 物から読んだ値が、属性の値と同じか。読めなければ null */
function equalsOrNull<T>(read: (s: Subject) => T | null, value: T): Test {
  return (s) => {
    const v = read(s)
    return v === null ? null : v === value
  }
}

/** has_enchant：物のエンチャントに id があるか。id がなければ何にも合わない */
function hasEnchant(id: string | null): Test {
  if (id === null) return () => false
  const want = withNamespace(id)
  return (s) => {
    const ids = enchantmentIds(s, true)
    return ids === null ? null : ids.includes(want)
  }
}

/** shulker_level：中身の段階が level か。知らない段階なら何にも合わない */
function shulkerLevel(level: string | null): Test {
  const want = SHULKER_LEVELS.find((l) => l === level)
  if (!want) return () => false
  return (s) => {
    const fill = shulkerFill(s)
    return fill === null ? null : fill === want
  }
}

/** color：物の色に color があるか */
function hasColor(color: DyeColor, facts: AttributeFacts): Test {
  return (s) => {
    const colors = colorsOf(s, facts)
    return colors === null ? null : colors.includes(color)
  }
}
