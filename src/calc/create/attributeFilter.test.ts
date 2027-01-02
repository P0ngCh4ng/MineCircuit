import { describe, expect, it } from 'vitest'
import { nbt, type NbtCompound, type NbtTag } from '../../domain/nbt'
import { COMPOSTABLES, FURNACE_FUELS, type DataMapFile, type ItemDataFiles } from '../../io/modpack/itemData'
import type { RecipeBook } from '../../io/modpack/recipes'
import { testAttributeFilter, type AttributeFacts, type FilterItem } from './attributeFilter'
import { createTags } from './createBlockTags'
import { dataMapHas } from './itemDataMaps'
import { potionItemVariant, seqVariant } from './itemVariant'
import { maxStackSize } from './vanillaItems'

/** Modpack のアイテムのタグ（染料・燃料のタグ） */
const BOOK: RecipeBook = {
  recipes: [],
  scriptsChangeRecipes: false,
  itemTags: {
    'c:red_dyes': ['minecraft:red_dye', 'mod:crimson_paste'],
    'c:dyes/red': ['minecraft:red_dye', 'minecraft:beetroot'],
    'c:dyes/black': ['minecraft:ink_sac'],
    'c:black_dyes': ['minecraft:ink_sac'],
    'minecraft:logs': ['minecraft:oak_log', 'minecraft:crimson_stem', 'mod:ash_log'],
    'minecraft:non_flammable_wood': ['minecraft:crimson_stem'],
  },
  tagOwners: ['minecraft', 'c'],
}
const FACTS: AttributeFacts = createTags(BOOK)
/** タグが分からない（Modpack がない） */
const NO_TAGS: AttributeFacts = createTags(null)

/** 1.18.2（0.5.1）の属性フィルター。entries は MatchedAttributes の要素 */
const legacy = (entries: NbtCompound[], mode = 0): NbtCompound =>
  nbt.compound({
    id: nbt.string('create:attribute_filter'),
    Count: nbt.byte(1),
    tag: nbt.compound({ WhitelistMode: nbt.int(mode), MatchedAttributes: nbt.list('compound', entries) }),
  })
const trait = (name: string) => nbt.compound({ standard_trait: nbt.compound({ [name]: nbt.byte(1) }), Inverted: nbt.byte(0) })
const attr = (key: string, body: Record<string, NbtTag>) => nbt.compound({ [key]: nbt.compound(body), Inverted: nbt.byte(0) })

/** 1.21.1（6.0）の属性フィルター */
const modern = (entries: NbtCompound[]): NbtCompound =>
  nbt.compound({
    id: nbt.string('create:attribute_filter'),
    count: nbt.int(1),
    components: nbt.compound({
      'create:attribute_filter_whitelist_mode': nbt.string('whitelist_disj'),
      'create:attribute_filter_matched_attributes': nbt.list('compound', entries),
    }),
  })
const entry = (type: string, value?: NbtTag) =>
  nbt.compound({ attribute: nbt.compound({ type: nbt.string(type), ...(value ? { value } : {}) }), inverted: nbt.byte(0) })

/** 1.18.2 の保存されたアイテムスタック */
const old = (id: string, tag?: Record<string, NbtTag>): FilterItem => ({
  id,
  stack: nbt.compound({ id: nbt.string(id), Count: nbt.byte(1), ...(tag ? { tag: nbt.compound(tag) } : {}) }),
})
/** 1.21.1 の保存されたアイテムスタック */
const neu = (id: string, components?: Record<string, NbtTag>): FilterItem => ({
  id,
  stack: nbt.compound({ id: nbt.string(id), count: nbt.int(1), ...(components ? { components: nbt.compound(components) } : {}) }),
})

/** 属性に合うか（どれか1つの一覧に1つだけ。決まらなければ null） */
function applies(filter: NbtCompound, item: string | FilterItem, facts: AttributeFacts = FACTS): boolean | null {
  const t = testAttributeFilter(filter, item, facts)!
  return t.unknown !== null ? null : t.pass
}
const v1 = (e: NbtCompound, item: string | FilterItem, facts?: AttributeFacts) => applies(legacy([e]), item, facts)
const v6 = (e: NbtCompound, item: string | FilterItem, facts?: AttributeFacts) => applies(modern([e]), item, facts)

describe('属性フィルター：Mod とスクリプトが変えた物（#494）', () => {
  const facts: AttributeFacts = {
    ...FACTS,
    recipes: {
      ...BOOK,
      order: { minecraft: '1.20.1', kubejs: true, files: null },
      itemData: { enchantments: {}, dataMaps: {} },
      itemChanges: { compost: { 'minecraft:hanging_roots': null, 'minecraft:rotten_flesh': 0.3 }, durability: ['minecraft:iron_axe'], foods: false },
    },
  }

  it('[TP-COMPOSTER-MODS] 1.20.1 は data map がなく、本体の表と Mod の変えた物で決まる', () => {
    const compostable = (item: string) => v6(entry('create:compostable'), item, facts)
    expect(['hanging_roots', 'rotten_flesh', 'wheat_seeds', 'stone'].map((n) => compostable(`minecraft:${n}`))).toEqual([false, true, true, false])
    expect(compostable('mod:x')).toBeNull()
  })

  it('[TP-ITEM-DURABILITY] 最大の耐久が変わったかもしれない物は、傷んでいるかだけが分かる', () => {
    const axe = neu('minecraft:iron_axe', { 'minecraft:damage': nbt.int(5) })
    expect(v6(entry('create:damaged'), axe, facts)).toBe(true)
    expect(v6(entry('create:badly_damaged'), axe, facts)).toBeNull()
    expect(v6(entry('create:badly_damaged'), neu('minecraft:iron_axe'), facts)).toBe(false)
  })
})

describe('属性フィルター：本体の物の性質（#323）', () => {
  it('[TP-FILTER-ATTRIBUTE] 置ける・食べられる・最大の数・装備・何もしない・液体の入れ物は、本体の物なら物の ID で決まる', () => {
    expect(v1(trait('PLACEABLE'), 'minecraft:stone')).toBe(true)
    expect(v1(trait('PLACEABLE'), 'minecraft:wheat_seeds')).toBe(true)
    expect(v1(trait('PLACEABLE'), 'minecraft:stick')).toBe(false)
    expect(v1(trait('PLACEABLE'), 'create:brass_ingot')).toBeNull()
    expect(v6(entry('create:placeable'), 'stone')).toBe(true)
    expect(v1(trait('CONSUMABLE'), 'minecraft:apple')).toBe(true)
    expect(v1(trait('CONSUMABLE'), 'minecraft:potion')).toBe(false)
    expect(v6(entry('create:consumable'), 'create:bar_of_chocolate')).toBeNull()
    expect(v1(trait('NOT_STACKABLE'), 'minecraft:diamond_sword')).toBe(true)
    expect(v1(trait('NOT_STACKABLE'), 'minecraft:egg')).toBe(false)
    expect(v1(trait('NOT_STACKABLE'), 'minecraft:stone')).toBe(false)
    expect(v1(trait('NOT_STACKABLE'), 'create:wrench')).toBeNull()
    // 盾は左手（手）なので合わない。絨毯・馬鎧は 6.0 だけ体
    expect(v1(trait('EQUIPABLE'), 'minecraft:iron_helmet')).toBe(true)
    expect(v1(trait('EQUIPABLE'), 'minecraft:carved_pumpkin')).toBe(true)
    expect(v1(trait('EQUIPABLE'), 'minecraft:shield')).toBe(false)
    expect(v1(trait('EQUIPABLE'), 'minecraft:white_carpet')).toBe(false)
    expect(v6(entry('create:equipable'), 'minecraft:white_carpet')).toBe(true)
    expect(v6(entry('create:equipable'), 'minecraft:iron_horse_armor')).toBe(true)
    expect(v6(entry('create:equipable'), 'create:goggles')).toBeNull()
    expect(v1(trait('DUMMY'), 'minecraft:stone')).toBe(false)
    expect(v1(trait('FLUID_CONTAINER'), 'minecraft:bucket')).toBeNull()
    expect(v6(entry('create:fluid_container'), 'minecraft:bucket')).toBe(true)
    // 6.0 に DUMMY はない
    expect(v6(entry('create:dummy'), 'minecraft:stone')).toBeNull()
    expect(maxStackSize('minecraft:ender_pearl')).toBe(16)
  })

  it('[TP-FILTER-ATTRIBUTE] 燃料：表の物とタグの物（燃えない木を除く）。本体の物でどれでもなければ合わない', () => {
    expect(v1(trait('FURNACE_FUEL'), 'minecraft:coal')).toBe(true)
    expect(v1(trait('FURNACE_FUEL'), 'minecraft:oak_fence')).toBe(true)
    // 6.0 は柵がタグ（Modpack のタグに入っていない）
    expect(v6(entry('create:furnace_fuel'), 'minecraft:oak_fence')).toBe(false)
    expect(v1(trait('FURNACE_FUEL'), 'minecraft:oak_log')).toBe(true)
    expect(v6(entry('create:furnace_fuel'), 'mod:ash_log')).toBe(true)
    expect(v1(trait('FURNACE_FUEL'), 'minecraft:crimson_stem')).toBe(false)
    expect(v1(trait('FURNACE_FUEL'), 'minecraft:stone')).toBe(false)
    expect(v1(trait('FURNACE_FUEL'), 'mod:coke')).toBeNull()
    // タグが分からなければ決まらない
    expect(v1(trait('FURNACE_FUEL'), 'minecraft:stone', NO_TAGS)).toBeNull()
    expect(v1(trait('FURNACE_FUEL'), 'minecraft:coal', NO_TAGS)).toBe(true)
    // タグに入るが、燃えない木のタグが分からない
    const partial: AttributeFacts = { item: (tag, id) => (tag === 'minecraft:logs' ? id === 'minecraft:oak_log' : tag === 'minecraft:non_flammable_wood' ? null : false) }
    expect(v1(trait('FURNACE_FUEL'), 'minecraft:oak_log', partial)).toBeNull()
  })
})

describe('属性フィルター：物の NBT（#323）', () => {
  it('[TP-FILTER-ATTRIBUTE] NBT が分からない物は、NBT で決まる属性が決まらない。区別のある物は NBT を持たない', () => {
    const potion: FilterItem = { id: 'minecraft:potion', variant: potionItemVariant('minecraft:swiftness') }
    const seq: FilterItem = { id: 'create:incomplete_precision_mechanism', variant: seqVariant('create:precision_mechanism', 2) }
    for (const name of ['ENCHANTED', 'MAX_ENCHANTED', 'RENAMED']) {
      expect(v1(trait(name), 'minecraft:diamond_sword')).toBeNull()
      expect(v1(trait(name), potion)).toBe(false)
      expect(v1(trait(name), seq)).toBe(false)
    }
    expect(v6(entry('create:renamed'), potion)).toBe(false)
    expect(v6(entry('create:enchanted'), seq)).toBe(false)
    expect(v1(trait('DAMAGED'), seq)).toBe(false)
    // 耐久のない本体の物は、NBT が分からなくても傷まない
    expect(v1(trait('DAMAGED'), 'minecraft:stone')).toBe(false)
    expect(v1(trait('BADLY_DAMAGED'), 'minecraft:diamond_sword')).toBeNull()
    expect(v1(attr('has_enchant', { id: nbt.string('minecraft:sharpness') }), 'minecraft:diamond_sword')).toBeNull()
    expect(v1(attr('has_name', { name: nbt.string('x') }), potion)).toBe(false)
    expect(v1(attr('has_name', { name: nbt.string('') }), potion)).toBe(true)
    expect(v1(attr('has_name', { name: nbt.string('x') }), 'minecraft:stone')).toBeNull()
  })

  it('[TP-FILTER-ATTRIBUTE] エンチャント：Enchantments・StoredEnchantments（6.0 は data component）', () => {
    const sharp = nbt.list('compound', [nbt.compound({ id: nbt.string('minecraft:sharpness'), lvl: nbt.short(5) })])
    const sword = old('minecraft:diamond_sword', { Enchantments: sharp })
    const book = old('minecraft:enchanted_book', { StoredEnchantments: sharp })
    expect(v1(trait('ENCHANTED'), sword)).toBe(true)
    expect(v1(trait('ENCHANTED'), book)).toBe(false)
    expect(v1(trait('ENCHANTED'), old('minecraft:diamond_sword'))).toBe(false)
    // 鋭さの最大のレベルは 5
    expect(v1(trait('MAX_ENCHANTED'), sword)).toBe(true)
    expect(v1(trait('MAX_ENCHANTED'), book)).toBe(true)
    expect(v1(trait('MAX_ENCHANTED'), old('minecraft:diamond_sword', {}))).toBe(false)
    const has = (id: string) => attr('has_enchant', { id: nbt.string(id) })
    expect(v1(has('minecraft:sharpness'), sword)).toBe(true)
    expect(v1(has('sharpness'), book)).toBe(true)
    expect(v1(has('minecraft:smite'), sword)).toBe(false)
    expect(v1(attr('has_enchant', {}), sword)).toBe(false)
    // 6.0：{ levels: { … } } と、levels の中身だけ
    const levels = nbt.compound({ levels: nbt.compound({ 'minecraft:sharpness': nbt.int(5) }), show_in_tooltip: nbt.byte(1) })
    const sword6 = neu('minecraft:diamond_sword', { 'minecraft:enchantments': levels })
    const book6 = neu('minecraft:enchanted_book', { 'minecraft:stored_enchantments': nbt.compound({ 'minecraft:mending': nbt.int(1) }) })
    expect(v6(entry('create:enchanted'), sword6)).toBe(true)
    expect(v6(entry('create:enchanted'), book6)).toBe(false)
    expect(v6(entry('create:max_enchanted'), book6)).toBe(false)
    expect(v6(entry('create:has_enchant', nbt.string('minecraft:mending')), book6)).toBe(true)
    expect(v6(entry('create:has_enchant', nbt.string('minecraft:sharpness')), sword6)).toBe(true)
    expect(v6(entry('create:has_enchant', nbt.string('minecraft:sharpness')), neu('minecraft:diamond_sword'))).toBe(false)
  })

  it('[TP-FILTER-ATTRIBUTE] 名前：0.5.1 は display.Name の JSON の文字、6.0 はそれをもう一度 JSON として読む', () => {
    const named = (json: string) => old('minecraft:stone', { display: nbt.compound({ Name: nbt.string(json) }) })
    const name = (n: string) => attr('has_name', { name: nbt.string(n) })
    expect(v1(trait('RENAMED'), named('"x"'))).toBe(true)
    expect(v1(trait('RENAMED'), old('minecraft:stone', { display: nbt.compound({}) }))).toBe(false)
    expect(v1(name('Iron'), named('{"text":"Ir","extra":["o",{"text":"n"}]}'))).toBe(true)
    expect(v1(name('Iron'), named('{"text":"Iron","extra":"x"}'))).toBe(true)
    expect(v1(name('Iron'), named('["Ir", "on"]'))).toBe(true)
    expect(v1(name('12'), named('12'))).toBe(true)
    expect(v1(name(''), named('null'))).toBe(true)
    expect(v1(name(''), named('{not json'))).toBe(true)
    expect(v1(name('Iron'), named('{"translate":"item.iron"}'))).toBeNull()
    expect(v1(name('Iron'), named('{"text":"Ir","extra":[{"translate":"x"}]}'))).toBeNull()
    expect(v1(name(''), old('minecraft:stone'))).toBe(true)
    expect(v6(entry('create:renamed'), neu('minecraft:stone', { 'minecraft:custom_name': nbt.string('"x"') }))).toBe(true)
    expect(v6(entry('create:has_name', nbt.string('x')), neu('minecraft:stone', { 'minecraft:custom_name': nbt.string('"x"') }))).toBe(true)
    expect(v6(entry('create:has_name', nbt.string('x')), neu('minecraft:stone'))).toBe(false)
    expect(v6(entry('create:has_name'), neu('minecraft:stone'))).toBeNull()
  })

  it('[TP-FILTER-ATTRIBUTE] 傷み：耐久のある物で Damage が 0 より大きい。3/4 を超えればひどく傷んでいる', () => {
    const sword = (damage: number, extra: Record<string, NbtTag> = {}) => old('minecraft:iron_sword', { Damage: nbt.int(damage), ...extra })
    expect(v1(trait('DAMAGED'), sword(10))).toBe(true)
    expect(v1(trait('DAMAGED'), sword(0))).toBe(false)
    expect(v1(trait('DAMAGED'), sword(10, { Unbreakable: nbt.byte(1) }))).toBe(false)
    expect(v1(trait('BADLY_DAMAGED'), sword(200))).toBe(true)
    expect(v1(trait('BADLY_DAMAGED'), sword(100))).toBe(false)
    expect(v1(trait('NOT_STACKABLE'), sword(0))).toBe(true)
    // 耐久のない物に Damage があっても傷まない。Mod の物は分からない
    expect(v1(trait('DAMAGED'), old('minecraft:stone', { Damage: nbt.int(3) }))).toBe(false)
    expect(v1(trait('DAMAGED'), old('create:wrench', { Damage: nbt.int(3) }))).toBeNull()
    expect(v1(trait('DAMAGED'), old('create:wrench'))).toBe(false)
    // 6.0：minecraft:damage。最大の耐久を書き換えた値、壊れない印
    const sword6 = (c: Record<string, NbtTag>) => neu('minecraft:iron_sword', c)
    expect(v6(entry('create:damaged'), sword6({ 'minecraft:damage': nbt.int(5) }))).toBe(true)
    expect(v6(entry('create:damaged'), sword6({ 'minecraft:damage': nbt.int(5), 'minecraft:unbreakable': nbt.compound({}) }))).toBe(false)
    expect(v6(entry('create:badly_damaged'), sword6({ 'minecraft:damage': nbt.int(9999) }))).toBe(true)
    expect(v6(entry('create:badly_damaged'), sword6({ 'minecraft:damage': nbt.int(80), 'minecraft:max_damage': nbt.int(100) }))).toBe(true)
    expect(v6(entry('create:damaged'), neu('create:wrench', { 'minecraft:damage': nbt.int(5), 'minecraft:max_damage': nbt.int(100) }))).toBe(true)
    expect(v6(entry('create:damaged'), neu('minecraft:stone', { 'minecraft:damage': nbt.int(5), '!minecraft:max_damage': nbt.compound({}) }))).toBe(false)
    expect(v6(entry('create:damaged'), neu('minecraft:stone', { 'minecraft:damage': nbt.int(5), 'minecraft:max_damage': nbt.string('x') }))).toBe(false)
    // 最大の数を書き換えた値
    expect(v6(entry('create:not_stackable'), neu('minecraft:stone', { 'minecraft:max_stack_size': nbt.int(1) }))).toBe(true)
    expect(v6(entry('create:not_stackable'), neu('minecraft:diamond_sword', { 'minecraft:max_stack_size': nbt.int(16), 'minecraft:damage': nbt.int(1) }))).toBe(true)
    expect(v6(entry('create:not_stackable'), neu('minecraft:diamond_sword', { 'minecraft:max_stack_size': nbt.int(16) }))).toBe(false)
    expect(v6(entry('create:not_stackable'), neu('minecraft:diamond_sword'))).toBe(true)
    expect(v6(entry('create:not_stackable'), neu('create:wrench', { 'minecraft:max_stack_size': nbt.int(16) }))).toBe(false)
    expect(v6(entry('create:not_stackable'), 'create:wrench')).toBeNull()
    expect(v6(entry('create:not_stackable'), neu('create:wrench', { 'minecraft:max_stack_size': nbt.int(16), 'minecraft:damage': nbt.int(3) }))).toBeNull()
    expect(v6(entry('create:damaged'), neu('minecraft:iron_sword'))).toBe(false)
    // 食べ物を書き換えた値・消した印
    expect(v6(entry('create:consumable'), neu('minecraft:stone', { 'minecraft:food': nbt.compound({}) }))).toBe(true)
    expect(v6(entry('create:consumable'), neu('minecraft:apple', { '!minecraft:food': nbt.compound({}) }))).toBe(false)
  })

  it('[TP-FILTER-ATTRIBUTE] 本：著者と写しの世代。署名された本でない本体の物は、NBT が分からなくても決まる', () => {
    const author = (a: string) => attr('book_author', { author: nbt.string(a) })
    const copy = (g: number) => attr('book_copy', { generation: nbt.int(g) })
    const book = old('minecraft:written_book', { author: nbt.string('Alex'), generation: nbt.int(1) })
    expect(v1(author('Alex'), book)).toBe(true)
    expect(v1(author(''), 'minecraft:stone')).toBe(true)
    expect(v1(author('Alex'), 'minecraft:written_book')).toBeNull()
    expect(v1(author('Alex'), 'create:schematic')).toBeNull()
    expect(v1(copy(1), book)).toBe(true)
    expect(v1(copy(0), old('minecraft:written_book', {}))).toBe(true)
    expect(v1(copy(0), old('minecraft:written_book'))).toBe(false)
    expect(v1(copy(0), old('minecraft:stone', { generation: nbt.int(0) }))).toBe(false)
    expect(v1(copy(0), old('create:schematic', { generation: nbt.int(0) }))).toBeNull()
    expect(v1(copy(-1), 'minecraft:stone')).toBe(true)
    expect(v1(copy(0), 'minecraft:written_book')).toBeNull()
    expect(v1(attr('book_copy', {}), book)).toBe(false)
    const content = nbt.compound({ author: nbt.string('Alex'), generation: nbt.int(2) })
    const book6 = neu('minecraft:written_book', { 'minecraft:written_book_content': content })
    expect(v6(entry('create:book_author', nbt.string('Alex')), book6)).toBe(true)
    expect(v6(entry('create:book_author', nbt.string('')), neu('minecraft:stone'))).toBe(true)
    expect(v6(entry('create:book_author'), book6)).toBeNull()
    expect(v6(entry('create:book_copy', nbt.int(2)), book6)).toBe(true)
    expect(v6(entry('create:book_copy', nbt.int(0)), neu('minecraft:written_book', { 'minecraft:written_book_content': nbt.compound({}) }))).toBe(true)
    expect(v6(entry('create:book_copy', nbt.int(0)), neu('minecraft:stone'))).toBe(false)
    expect(v6(entry('create:book_copy', nbt.int(0)), 'minecraft:written_book')).toBeNull()
    expect(v6(entry('create:book_copy', nbt.string('x')), book6)).toBeNull()
  })

  it('[TP-FILTER-ATTRIBUTE] 6.0 の added_by：エンチャントの本は中のエンチャントが1つならその Mod、薬は薬の Mod', () => {
    const by = (mod: string) => entry('create:added_by', nbt.string(mod))
    const book = (ids: string[]) => neu('minecraft:enchanted_book', { 'minecraft:stored_enchantments': nbt.compound(Object.fromEntries(ids.map((i) => [i, nbt.int(1)]))) })
    expect(v6(by('mod'), book(['mod:frost']))).toBe(true)
    expect(v6(by('minecraft'), book(['mod:frost', 'minecraft:mending']))).toBe(true)
    expect(v6(by('mod'), { id: 'minecraft:potion', variant: potionItemVariant('mod:haste') })).toBe(true)
    expect(v6(by('mod'), neu('minecraft:tipped_arrow', { 'minecraft:potion_contents': nbt.string('mod:haste') }))).toBe(true)
    expect(v6(by('mod'), neu('minecraft:splash_potion', { 'minecraft:potion_contents': nbt.compound({ potion: nbt.string('mod:haste') }) }))).toBe(true)
    expect(v6(by('minecraft'), neu('minecraft:potion', { 'minecraft:potion_contents': nbt.compound({}) }))).toBe(true)
    expect(v6(by('minecraft'), neu('minecraft:potion'))).toBe(true)
    expect(v6(by('minecraft'), 'minecraft:potion')).toBeNull()
  })
})

describe('属性フィルター：シュルカーボックス・色・液体・タブ・Astral Sorcery（#323）', () => {
  /** 1.18.2 のシュルカーボックスの中身 */
  const box = (items: [number, string, number][] | null, extra: Record<string, NbtTag> = {}) =>
    old('minecraft:red_shulker_box', {
      BlockEntityTag: nbt.compound({
        ...(items ? { Items: nbt.list('compound', items.map(([slot, id, n]) => nbt.compound({ Slot: nbt.byte(slot), id: nbt.string(id), Count: nbt.byte(n) }))) } : {}),
        ...extra,
      }),
    })
  const level = (l: string) => attr('shulker_level', { id: nbt.string(l) })
  const full = (id: string, n: number): [number, string, number][] => Array.from({ length: 27 }, (_, i) => [i, id, n])

  it('[TP-FILTER-ATTRIBUTE] シュルカーボックス：空・途中・いっぱい', () => {
    expect(v1(level('empty'), old('minecraft:shulker_box'))).toBe(true)
    expect(v1(level('empty'), old('minecraft:shulker_box', {}))).toBe(true)
    expect(v1(level('empty'), box(null))).toBe(true)
    expect(v1(level('empty'), box([]))).toBe(true)
    expect(v1(level('partial'), box([[0, 'minecraft:stone', 3]]))).toBe(true)
    expect(v1(level('full'), box(full('minecraft:stone', 64)))).toBe(true)
    expect(v1(level('partial'), box(full('ender_pearl', 15)))).toBe(true)
    expect(v1(level('partial'), box([...full('minecraft:stone', 64).slice(1), [26, 'minecraft:stone', 64]]))).toBe(true)
    expect(v1(level('full'), box(full('create:brass_ingot', 64)))).toBeNull()
    const bare = nbt.list('compound', [nbt.compound({ id: nbt.string('minecraft:stone') })])
    expect(v1(level('partial'), old('minecraft:red_shulker_box', { BlockEntityTag: nbt.compound({ Items: bare }) }))).toBe(true)
    expect(v1(level('empty'), box(null, { LootTable: nbt.string('minecraft:chests/end_city_treasure') }))).toBe(false)
    expect(v1(level('empty'), old('minecraft:red_shulker_box', { BlockEntityTag: nbt.compound({ Items: nbt.list('string', [nbt.string('x')]) }) }))).toBe(true)
    expect(v1(level('empty'), old('minecraft:red_shulker_box', { BlockEntityTag: nbt.compound({ Items: nbt.int(0) }) }))).toBe(true)
    // シュルカーボックスでない本体の物・知らない段階
    expect(v1(level('empty'), 'minecraft:chest')).toBe(false)
    expect(v1(level('empty'), 'minecraft:shulker_box')).toBeNull()
    expect(v1(level('empty'), 'mod:crate')).toBeNull()
    expect(v1(level('lots'), 'minecraft:shulker_box')).toBe(false)
    expect(v1(attr('shulker_level', {}), 'minecraft:shulker_box')).toBe(false)
    // 6.0：minecraft:container と minecraft:container_loot
    const container = (slots: [number, string, number][]) =>
      nbt.list('compound', slots.map(([slot, id, n]) => nbt.compound({ slot: nbt.int(slot), item: nbt.compound({ id: nbt.string(id), count: nbt.int(n) }) })))
    const level6 = (l: string) => entry('create:shulker_fill_level', nbt.string(l))
    expect(v6(level6('empty'), neu('minecraft:shulker_box', { 'minecraft:container_loot': nbt.compound({}) }))).toBe(true)
    expect(v6(level6('partial'), neu('minecraft:shulker_box', { 'minecraft:container': container([[3, 'minecraft:stone', 1]]) }))).toBe(true)
    expect(v6(level6('partial'), neu('minecraft:shulker_box', { 'minecraft:container': container([[3, 'minecraft:stone', 1]]), 'minecraft:container_loot': nbt.compound({}) }))).toBe(false)
    expect(v6(level6('full'), neu('minecraft:shulker_box', { 'minecraft:container': container(full('minecraft:egg', 16)) }))).toBe(true)
    const noCount = nbt.list('compound', Array.from({ length: 27 }, (_, i) => nbt.compound({ slot: nbt.int(i), item: nbt.compound({ id: nbt.string('minecraft:diamond_sword') }) })))
    expect(v6(level6('full'), neu('minecraft:shulker_box', { 'minecraft:container': noCount }))).toBe(true)
    const noSlot = nbt.list('compound', [nbt.compound({ item: nbt.compound({ id: nbt.string('minecraft:stone') }) })])
    expect(v6(level6('partial'), neu('minecraft:shulker_box', { 'minecraft:container': noSlot }))).toBe(true)
  })

  it('[TP-FILTER-ATTRIBUTE] 色：染料の物、染料のタグ、花火、ID の名前', () => {
    const color = (id: number) => attr('color', { id: nbt.int(id) })
    const RED = 14
    expect(v1(color(RED), 'minecraft:red_dye')).toBe(true)
    expect(v1(color(RED), 'minecraft:red_wool')).toBe(true)
    expect(v1(color(RED), 'minecraft:red_sand')).toBe(true)
    expect(v1(color(RED), 'minecraft:stone')).toBe(false)
    // 染料の物の色があれば、ID の名前の色は見ない
    expect(v1(color(RED), 'minecraft:black_dye')).toBe(false)
    expect(v1(color(15), 'minecraft:ink_sac')).toBe(true)
    // 6.0 は黒のタグを見ない。タグは c:dyes/<色>
    expect(v6(entry('create:has_color', nbt.string('black')), 'minecraft:ink_sac')).toBe(false)
    expect(v6(entry('create:has_color', nbt.string('red')), 'minecraft:beetroot')).toBe(true)
    expect(v6(entry('create:has_color', nbt.string('teal')), 'minecraft:beetroot')).toBeNull()
    expect(v6(entry('create:has_color'), 'minecraft:beetroot')).toBeNull()
    // Mod の物、タグが分からない
    expect(v1(color(RED), 'mod:crimson_paste')).toBeNull()
    expect(v1(color(RED), 'minecraft:red_wool', NO_TAGS)).toBeNull()
    // id がなければ紫、範囲の外なら白
    expect(v1(attr('color', {}), 'minecraft:purple_wool')).toBe(true)
    expect(v1(color(99), 'minecraft:white_wool')).toBe(true)
    expect(v1(color(-1), 'minecraft:white_wool')).toBe(true)
    expect(v1(attr('color', { id: nbt.string('red') }), 'minecraft:white_wool')).toBe(true)
    // 花火：爆発の色から染料の色を引く（#333）
    expect(v1(color(RED), 'minecraft:firework_rocket')).toBeNull()
    expect(v1(color(RED), old('minecraft:firework_rocket'))).toBe(false)
    const explosion = (colors: number[]) => nbt.compound({ Colors: nbt.intArray(colors), FadeColors: nbt.intArray([]) })
    expect(v1(color(RED), old('minecraft:firework_rocket', { Fireworks: nbt.compound({ Explosions: nbt.list('compound', [explosion([11743532])]) }) }))).toBe(true)
    expect(v1(color(RED), old('minecraft:firework_rocket', { Fireworks: nbt.compound({ Explosions: nbt.list('compound', [explosion([])]) }) }))).toBe(false)
    expect(v1(color(RED), old('minecraft:firework_star', { Explosion: explosion([1]) }))).toBe(false)
    expect(v1(color(RED), old('minecraft:firework_star', {}))).toBe(false)
    expect(v6(entry('create:has_color', nbt.string('red')), 'minecraft:firework_star')).toBe(false)
    const rocket6 = (colors: number[]) =>
      neu('minecraft:firework_rocket', { 'minecraft:fireworks': nbt.compound({ explosions: nbt.list('compound', [nbt.compound({ colors: nbt.intArray(colors) })]) }) })
    expect(v6(entry('create:has_color', nbt.string('red')), rocket6([1]))).toBe(false)
    expect(v6(entry('create:has_color', nbt.string('red')), rocket6([]))).toBe(false)
  })

  it('[TP-FILTER-ATTRIBUTE] 液体（0.5.1 は何にも合わない）・タブ（決まらない）', () => {
    expect(v1(attr('has_fluid', { id: nbt.string('minecraft:water') }), 'minecraft:water_bucket')).toBe(false)
    expect(v6(entry('create:has_fluid', nbt.string('minecraft:water')), 'minecraft:water_bucket')).toBe(true)
    expect(v1(attr('in_item_group', {}), 'minecraft:stone')).toBeNull()
    expect(v6(entry('create:in_item_group', nbt.string('minecraft:building_blocks')), 'minecraft:stone')).toBeNull()
  })

  it('[TP-FILTER-ATTRIBUTE] Astral Sorcery（0.5.1）：astralsorcery の NBT。分からない物は持たないとみなす', () => {
    const amulet = attr('astralsorcery_amulet', { enchName: nbt.string('minecraft:sharpness'), enchType: nbt.int(1) })
    const astral = (c: Record<string, NbtTag>) => old('mod:amulet', { astralsorcery: nbt.compound(c) })
    const ench = nbt.list('compound', [nbt.compound({ ench: nbt.string('minecraft:sharpness'), type: nbt.int(1) })])
    expect(v1(amulet, astral({ amuletEnchantments: ench }))).toBe(true)
    expect(v1(amulet, 'mod:amulet')).toBe(false)
    expect(v1(attr('astralsorcery_amulet', {}), astral({ amuletEnchantments: nbt.list('compound', [nbt.compound({})]) }))).toBe(true)
    const star = (n: string) => attr('astralsorcery_constellation', { constellation: nbt.string(n) })
    expect(v1(star('astralsorcery:aevitas'), astral({ constellation: nbt.string('astralsorcery:aevitas') }))).toBe(true)
    expect(v1(star('astralsorcery:aevitas'), astral({ constellationName: nbt.string('astralsorcery:aevitas') }))).toBe(true)
    expect(v1(star('astralsorcery:aevitas'), 'astralsorcery:shifting_star_aevitas')).toBe(true)
    expect(v1(star('astralsorcery:aevitas'), 'minecraft:stone')).toBe(false)
    const crystal = attr('astralsorcery_crystal', { property: nbt.string('size') })
    expect(v1(crystal, astral({ crystalProperties: nbt.compound({ attributes: nbt.list('compound', [nbt.compound({ property: nbt.string('size') })]) }) }))).toBe(true)
    expect(v1(crystal, old('mod:crystal'))).toBe(false)
    const gem = attr('astralsorcery_perk_gem', { type: nbt.string('reach') })
    expect(v1(gem, astral({ attribute_modifiers: nbt.list('compound', [nbt.compound({ type: nbt.string('reach') })]) }))).toBe(true)
    expect(v1(gem, astral({}))).toBe(false)
  })
})

describe('属性フィルター：ファイルから決まる属性（#333）', () => {
  /** 6.0 の Modpack の物のデータ */
  const withData = (itemData: ItemDataFiles, tags: Record<string, string[]> = {}): AttributeFacts => {
    const book: RecipeBook = { ...BOOK, itemTags: { ...BOOK.itemTags, ...tags }, itemData }
    return { item: createTags(book).item, recipes: book }
  }
  const file = (values: Record<string, number | null>, extra: Partial<DataMapFile> = {}): DataMapFile => ({
    replace: false,
    conditional: false,
    values: Object.entries(values).map(([key, value]) => ({ key, value, replace: false })),
    remove: [],
    ...extra,
  })
  const fuel = entry('create:furnace_fuel')
  const compost = entry('create:compostable')

  it('[TP-FILTER-ATTRIBUTE] 最大のエンチャント：本体の表（1.18.2・1.21.1）と、1.21.1 は Modpack のエンチャントのファイル', () => {
    const ench = (list: [string, NbtTag | null][]) =>
      nbt.list(
        'compound',
        list.map(([id, lvl]) => nbt.compound({ id: nbt.string(id), ...(lvl ? { lvl } : {}) })),
      )
    const sword = (list: [string, NbtTag | null][]) => old('minecraft:diamond_sword', { Enchantments: ench(list) })
    const max = trait('MAX_ENCHANTED')
    expect(v1(max, sword([['minecraft:sharpness', nbt.short(4)]]))).toBe(false)
    expect(v1(max, sword([['sweeping', nbt.short(3)]]))).toBe(true)
    // 1.18.2 にない ID・読めない ID は登録されていないので飛ばす。レベルは 0〜255 に収める
    expect(v1(max, sword([['minecraft:swift_sneak', nbt.short(9)]]))).toBe(false)
    expect(v1(max, sword([['Bad Id', nbt.short(9)]]))).toBe(false)
    expect(v1(max, sword([['minecraft:mending', null]]))).toBe(false)
    expect(v1(max, sword([['minecraft:mending', nbt.int(300)]]))).toBe(true)
    expect(v1(max, sword([['minecraft:mending', nbt.double(1.5)]]))).toBe(true)
    // Mod のエンチャントは 1.18.2 では決まらない。ほかで合えば合う
    expect(v1(max, sword([['mod:frost', nbt.short(1)]]))).toBeNull()
    expect(v1(max, sword([['mod:frost', nbt.short(1)], ['minecraft:mending', nbt.short(1)]]))).toBe(true)
    // 6.0：minecraft:enchantments だけ。表、Modpack のファイル（条件付きなら分からない）
    const max6 = entry('create:max_enchanted')
    const sword6 = (levels: Record<string, NbtTag>) => neu('minecraft:diamond_sword', { 'minecraft:enchantments': nbt.compound({ levels: nbt.compound(levels) }) })
    expect(v6(max6, sword6({ 'minecraft:breach': nbt.int(4) }))).toBe(true)
    expect(v6(max6, sword6({ 'minecraft:sharpness': nbt.int(4) }))).toBe(false)
    expect(v6(max6, sword6({ 'mod:frost': nbt.int(2) }))).toBeNull()
    expect(v6(max6, sword6({ 'minecraft:sharpness': nbt.int(300) }))).toBeNull()
    expect(v6(max6, sword6({ 'minecraft:sharpness': nbt.string('x') }))).toBeNull()
    expect(v6(max6, neu('minecraft:diamond_sword'))).toBe(false)
    // levels の中身だけの形。show_in_tooltip はエンチャントでない
    const short = nbt.compound({ 'minecraft:sharpness': nbt.int(4), show_in_tooltip: nbt.byte(1) })
    expect(v6(max6, neu('minecraft:diamond_sword', { 'minecraft:enchantments': short }))).toBe(false)
    const data = withData({ enchantments: { 'mod:frost': 2, 'minecraft:sharpness': 10, 'mod:odd': null }, dataMaps: {} })
    expect(v6(max6, sword6({ 'mod:frost': nbt.int(2) }), data)).toBe(true)
    expect(v6(max6, sword6({ 'minecraft:sharpness': nbt.int(5) }), data)).toBe(false)
    expect(v6(max6, sword6({ 'mod:odd': nbt.int(5) }), data)).toBeNull()
    expect(v6(max6, sword6({ 'mod:other': nbt.int(5) }), data)).toBeNull()
  })

  it('[TP-FILTER-ATTRIBUTE] 花火の色：花火の色の数から染料の色を引く。同じ数の色がなければ何の色にもならない', () => {
    const color = (c: string) => entry('create:has_color', nbt.string(c))
    const RED = 11743532
    const BLUE = 2437522
    const explosion = (colors: NbtTag, fade?: NbtTag) => nbt.compound({ colors, ...(fade ? { fade_colors: fade } : {}) })
    const rocket6 = (...explosions: NbtCompound[]) => neu('minecraft:firework_rocket', { 'minecraft:fireworks': nbt.compound({ explosions: nbt.list('compound', explosions) }) })
    expect(v6(color('red'), rocket6(explosion(nbt.intArray([RED]))))).toBe(true)
    expect(v6(color('blue'), rocket6(explosion(nbt.intArray([RED]), nbt.intArray([BLUE]))))).toBe(true)
    // 6.0 は数のリストも読む
    expect(v6(color('blue'), rocket6(explosion(nbt.list('int', [nbt.int(BLUE)]))))).toBe(true)
    expect(v6(color('blue'), rocket6(explosion(nbt.list('string', [nbt.string('x')]))))).toBe(false)
    // 6.0 の花火の星も minecraft:fireworks を読む。NBT が分からない花火の星は爆発がない
    expect(v6(color('red'), neu('minecraft:firework_star', { 'minecraft:fireworks': nbt.compound({ explosions: nbt.list('compound', [explosion(nbt.intArray([RED]))]) }) }))).toBe(true)
    expect(v6(color('red'), 'minecraft:firework_rocket')).toBeNull()
    // 0.5.1 は int の配列だけ
    const star = (colors: NbtTag) => old('minecraft:firework_star', { Explosion: nbt.compound({ Colors: colors }) })
    expect(v1(attr('color', { id: nbt.int(11) }), star(nbt.intArray([BLUE])))).toBe(true)
    expect(v1(attr('color', { id: nbt.int(11) }), star(nbt.list('int', [nbt.int(BLUE)])))).toBe(false)
    expect(v1(attr('color', { id: nbt.int(11) }), 'minecraft:firework_star')).toBeNull()
  })

  it('[TP-FILTER-ATTRIBUTE] 6.0 の液体の入れ物：NeoForge のバケツと牛乳のバケツ、Create のバケツ', () => {
    const container = entry('create:fluid_container')
    const has = (fluid: string) => entry('create:has_fluid', nbt.string(fluid))
    expect(v6(container, 'minecraft:milk_bucket')).toBe(true)
    expect(v6(container, 'create:honey_bucket')).toBe(true)
    expect(v6(container, 'minecraft:powder_snow_bucket')).toBe(false)
    expect(v6(container, 'create:fluid_tank')).toBe(false)
    expect(v6(container, 'mod:tank')).toBeNull()
    expect(v6(has('neoforge:milk'), 'minecraft:milk_bucket')).toBe(true)
    expect(v6(has('create:chocolate'), 'create:chocolate_bucket')).toBe(true)
    expect(v6(has('minecraft:empty'), 'minecraft:bucket')).toBe(true)
    expect(v6(has('water'), 'minecraft:lava_bucket')).toBe(false)
    expect(v6(has('minecraft:water'), 'minecraft:stone')).toBe(false)
    expect(v6(has('minecraft:water'), 'mod:tank')).toBeNull()
    expect(v6(entry('create:has_fluid'), 'minecraft:water_bucket')).toBeNull()
  })

  it('[TP-FILTER-ATTRIBUTE] 6.0 の名前：名前の文字をもう一度 JSON として読む。英字・数字・_ の文字だけ決まる', () => {
    const has = (n: string) => entry('create:has_name', nbt.string(n))
    const named = (name: NbtTag) => neu('minecraft:stone', { 'minecraft:custom_name': name })
    expect(v6(has('Iron_2'), named(nbt.string('{"text":"Iron_2"}')))).toBe(true)
    expect(v6(has(''), named(nbt.string('""')))).toBe(true)
    // 空白・記号のある文字、true などの言葉、翻訳、読めない JSON、文字でない名前は決まらない
    expect(v6(has('Iron Bar'), named(nbt.string('"Iron Bar"')))).toBeNull()
    expect(v6(has('True'), named(nbt.string('"True"')))).toBeNull()
    expect(v6(has('x'), named(nbt.string('{"translate":"x"}')))).toBeNull()
    expect(v6(has('x'), named(nbt.string('{bad')))).toBeNull()
    expect(v6(has('x'), named(nbt.int(1)))).toBeNull()
  })

  it('[TP-FILTER-ATTRIBUTE] 6.0 の燃料・堆肥：Modpack の data map のファイルを、本体の表のあとに当てはめる', () => {
    const data = withData(
      {
        enchantments: {},
        dataMaps: {
          [FURNACE_FUELS]: [file({ 'mod:coke': 3200, '#mod:fuels': 100 }), file({}, { remove: [{ key: 'minecraft:coal', conditional: false }] })],
          [COMPOSTABLES]: [file({ 'mod:leaf': 0.3, 'mod:rock': 0 })],
        },
      },
      { 'mod:fuels': ['mod:peat'] },
    )
    expect(v6(fuel, 'mod:coke', data)).toBe(true)
    expect(v6(fuel, 'mod:peat', data)).toBe(true)
    expect(v6(fuel, 'minecraft:coal', data)).toBe(false)
    expect(v6(fuel, 'minecraft:oak_log', data)).toBe(true)
    // data map にない Mod の物は、Mod のコードで燃料になるかもしれない
    expect(v6(fuel, 'mod:stone', data)).toBeNull()
    expect(v6(compost, 'mod:leaf', data)).toBe(true)
    expect(v6(compost, 'mod:rock', data)).toBe(false)
    expect(v6(compost, 'mod:stone', data)).toBe(false)
    expect(v6(compost, 'minecraft:apple', data)).toBe(true)
    // data map がなければ本体の表だけ。Modpack がなければ Mod の物は決まらない
    const empty = withData({ enchantments: {}, dataMaps: {} })
    expect(v6(compost, 'mod:leaf', empty)).toBe(false)
    expect(v6(compost, 'mod:leaf')).toBeNull()
    expect(v6(compost, 'minecraft:stone')).toBe(false)
    expect(v6(compost, 'minecraft:apple')).toBe(true)
    // 0.5.1 は data map を見ない
    expect(v1(trait('COMPOSTABLE'), 'mod:leaf', data)).toBeNull()
    expect(v1(trait('FURNACE_FUEL'), 'mod:coke', data)).toBeNull()
  })
})

describe('NeoForge の data map の当てはめ（#333）', () => {
  const yes = (t: string, id: string): boolean | null => (t === 'mod:unknown' ? null : t === 'mod:all' || id === t)
  const pos = (n: number) => n > 0
  const e = (key: string, value: number | null = 1) => ({ key, value, replace: false })
  const f = (x: Partial<DataMapFile>): DataMapFile => ({ replace: false, conditional: false, values: [], remove: [], ...x })
  const has = (files: DataMapFile[], base: boolean | null = false) => dataMapHas(files, base, 'mod:a', yes, pos)

  it('[TP-FILTER-ATTRIBUTE] replace・values・remove をファイルの順に当てはめる', () => {
    expect(has([f({ values: [e('mod:a')] })])).toBe(true)
    expect(has([f({ values: [e('mod:b')] })])).toBe(false)
    expect(has([f({ values: [e('#mod:all'), e('mod:a', 0)] })])).toBe(false)
    expect(has([f({ replace: true })], true)).toBe(false)
    expect(has([f({ values: [e('mod:a')], remove: [{ key: '#mod:all', conditional: false }] })])).toBe(false)
    expect(has([f({ remove: [{ key: 'mod:b', conditional: false }] })], true)).toBe(true)
  })

  it('[TP-FILTER-ATTRIBUTE] 当たるか分からない・条件付きのものが結果を変えうるなら決まらない', () => {
    expect(has([f({ values: [e('#mod:unknown')] })])).toBeNull()
    expect(has([f({ values: [e('#mod:unknown')] })], true)).toBe(true)
    expect(has([f({ values: [e('mod:a', null)] })])).toBeNull()
    expect(has([f({ conditional: true, values: [e('mod:a')] })], true)).toBe(true)
    expect(has([f({ conditional: true, values: [e('mod:a')] })])).toBeNull()
    expect(has([f({ conditional: true, replace: true })], true)).toBeNull()
    expect(has([f({ conditional: true, replace: true })], false)).toBe(false)
    expect(has([f({ remove: [{ key: 'mod:a', conditional: true }] })], true)).toBeNull()
    expect(has([f({ remove: [{ key: '#mod:unknown', conditional: false }] })], false)).toBe(false)
  })
})

describe('1.20.1 の 6.0 の属性フィルター（#494）', () => {
  const SIX: AttributeFacts = { ...createTags({ ...BOOK, itemTags: { ...BOOK.itemTags, 'forge:dyes/red': ['minecraft:red_dye', 'mod:crimson_paste'] } }), sixTagFilters: true }
  const six = (attribute: string, fields: Record<string, NbtTag> = {}) => nbt.compound({ attributeId: nbt.string(attribute), ...fields, Inverted: nbt.byte(0) })
  const item = (id: string, tag?: NbtCompound): FilterItem => ({ id, stack: nbt.compound({ id: nbt.string(id), Count: nbt.byte(1), ...(tag ? { tag } : {}) }) })
  const pass = (entry: NbtCompound, of: string | FilterItem) => testAttributeFilter(legacy([entry]), of, SIX)
  const YES = { pass: true, unknown: null }
  const NO = { pass: false, unknown: null }

  it('[TP-FILTER-ATTRIBUTE] attributeId と、属性ごとの項目を読む', () => {
    const s = nbt.string
    const sword = item('minecraft:iron_sword', nbt.compound({ Enchantments: nbt.list('compound', [nbt.compound({ id: s('minecraft:sharpness'), lvl: nbt.short(1) })]), display: nbt.compound({ Name: s('{"text":"Bob"}') }) }))
    const book = item('minecraft:written_book', nbt.compound({ author: s('Bob'), generation: nbt.int(1) }))
    const cases: readonly [NbtCompound, string | FilterItem, string | FilterItem][] = [
      [six('create:placeable'), 'minecraft:stone', 'minecraft:stick'],
      [six('create:in_tag', { tag: s('minecraft:logs') }), 'minecraft:oak_log', 'minecraft:stick'],
      [six('create:added_by', { modId: s('create') }), 'create:shaft', 'minecraft:stick'],
      [six('create:has_enchant', { enchantId: s('minecraft:sharpness') }), sword, item('minecraft:iron_sword')],
      [six('create:has_name', { name: s('Bob') }), sword, item('minecraft:iron_sword')],
      [six('create:book_author', { author: s('Bob') }), book, item('minecraft:written_book')],
      [six('create:book_copy', { generation: nbt.int(1) }), book, item('minecraft:stick')],
      [six('create:shulker_fill_level', { level: s('empty') }), item('minecraft:shulker_box'), item('minecraft:stick')],
      [six('create:has_color', { color: nbt.int(14) }), 'mod:crimson_paste', 'minecraft:blue_wool'],
      [six('create:has_fluid', { fluidId: s('minecraft:milk') }), 'minecraft:milk_bucket', 'minecraft:water_bucket'],
      [six('create:equipable'), 'minecraft:iron_helmet', 'minecraft:red_carpet'],
      [six('create:fluid_container'), 'minecraft:lava_bucket', 'minecraft:stick'],
    ]
    for (const [entry, yes, no] of cases) {
      const name = (entry.value.get('attributeId') as { value: string }).value
      if (typeof yes === 'string' && yes.startsWith('mod:')) expect(testAttributeFilter(legacy([entry]), yes, SIX)?.pass, name).toBe(true)
      else expect(pass(entry, yes), name).toEqual(YES)
      expect(pass(entry, no), name).toEqual(NO)
    }
  })

  it('[TP-FILTER-ATTRIBUTE] 0.5.1 の書き方も読む。名前が変わった色とシュルカーボックスは、新しい名前だけを読む', () => {
    expect(pass(trait('PLACEABLE'), 'minecraft:stone')).toEqual(YES)
    expect(pass(attr('has_color', { id: nbt.int(14) }), 'minecraft:red_wool')).toEqual(YES)
    expect(pass(attr('shulker_fill_level', { id: nbt.string('empty') }), item('minecraft:shulker_box'))).toEqual(YES)
    // 読めない属性は飛ばす。1つも残らなければ、属性フィルターそのものだけを通す（null）
    for (const e of [attr('color', { id: nbt.int(14) }), attr('shulker_level', { id: nbt.string('empty') }), six('create:none'), nbt.compound({ Inverted: nbt.byte(0) })]) {
      expect(pass(e, 'minecraft:red_wool')).toBeNull()
    }
    // 項目がなければ、どのタグにも入らない。Mod の物の液体は決まらない
    expect(pass(six('create:in_tag'), 'minecraft:oak_log')).toEqual(NO)
    expect(pass(six('create:has_fluid', { fluidId: nbt.string('minecraft:water') }), 'mod:can')?.unknown).toBe('has_fluid')
    // ほかの Mod が足した属性は決まらない
    expect(pass(six('mod:shiny'), 'minecraft:stone')).toEqual({ pass: true, unknown: 'mod:shiny' })
  })

  it('[TP-FILTER-ATTRIBUTE] added_by は getCreatorModId、最大のエンチャントは 1.18.2 の表になければ 1.21.1 の表', () => {
    const by = (mod: string) => six('create:added_by', { modId: nbt.string(mod) })
    expect(pass(by('alch'), item('minecraft:potion', nbt.compound({ Potion: nbt.string('alch:haste') })))).toEqual(YES)
    expect(pass(by('minecraft'), item('minecraft:potion'))).toEqual(YES)
    const boots = (id: string, lvl: number) => item('minecraft:iron_boots', nbt.compound({ Enchantments: nbt.list('compound', [nbt.compound({ id: nbt.string(id), lvl: nbt.short(lvl) })]) }))
    expect(pass(six('create:max_enchanted'), boots('minecraft:swift_sneak', 3))).toEqual(YES)
    expect(pass(six('create:max_enchanted'), boots('minecraft:swift_sneak', 2))).toEqual(NO)
    expect(pass(six('create:max_enchanted'), boots('minecraft:none', 2))).toEqual(NO)
  })
})
