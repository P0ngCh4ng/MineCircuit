import { describe, expect, it } from 'vitest'
import { nbt, type NbtCompound } from '../../domain/nbt'
import { createTags } from './createBlockTags'
import { testFilter } from './itemFilter'
import type { ProcessingRecipe, RecipeBook } from '../../io/modpack/recipes'

/** 1.18.2 のアイテムスタック */
const stack = (id: string, tag?: NbtCompound): NbtCompound =>
  nbt.compound({ id: nbt.string(id), Count: nbt.byte(1), ...(tag ? { tag } : {}) })

/** 1.18.2 のリストフィルター */
const listFilter = (ids: string[], blacklist: boolean): NbtCompound =>
  stack(
    'create:filter',
    nbt.compound({
      Blacklist: nbt.byte(blacklist ? 1 : 0),
      RespectNBT: nbt.byte(0),
      Items: nbt.compound({
        Size: nbt.int(18),
        Items: nbt.list(
          'compound',
          ids.map((id, slot) => nbt.compound({ Slot: nbt.int(slot), id: nbt.string(id), Count: nbt.byte(1) })),
        ),
      }),
    }),
  )

describe('フィルター（#253）', () => {
  it('[TP-FILTER] 空のフィルターは何でも通し、ふつうの物は同じ ID だけを通す', () => {
    expect(testFilter(null, 'minecraft:stone')).toEqual({ pass: true, unknown: null })
    expect(testFilter(nbt.compound({}), 'minecraft:stone').pass).toBe(true)
    expect(testFilter(nbt.compound({ id: nbt.string('minecraft:air'), Count: nbt.byte(1) }), 'minecraft:stone').pass).toBe(true)
    expect(testFilter(nbt.compound({ id: nbt.string('minecraft:dirt'), Count: nbt.byte(0) }), 'minecraft:stone').pass).toBe(true)
    expect(testFilter(stack('minecraft:copper_ingot'), 'minecraft:copper_ingot').pass).toBe(true)
    expect(testFilter(stack('minecraft:copper_ingot'), 'minecraft:raw_copper').pass).toBe(false)
    // 区別・保存された NBT を持つ物も、ふつうの物は ID で照らす（#323）
    expect(testFilter(stack('minecraft:potion'), { id: 'minecraft:potion', variant: 'potion:minecraft:swiftness' }).pass).toBe(true)
    // 1.21.1 は数が count
    expect(testFilter(nbt.compound({ id: nbt.string('minecraft:dirt'), count: nbt.int(1) }), 'minecraft:stone').pass).toBe(false)
  })

  it('[TP-FILTER] リストフィルター：中の物のどれかに合えば通し、通さない一覧なら逆。中が空なら create:filter だけ', () => {
    const allow = listFilter(['minecraft:stone', 'minecraft:dirt'], false)
    expect(testFilter(allow, 'minecraft:dirt').pass).toBe(true)
    expect(testFilter(allow, 'minecraft:sand').pass).toBe(false)
    const deny = listFilter(['minecraft:lava_bucket'], true)
    expect(testFilter(deny, 'minecraft:lava_bucket').pass).toBe(false)
    expect(testFilter(deny, 'minecraft:bucket').pass).toBe(true)
    expect(testFilter(listFilter([], false), 'minecraft:stone').pass).toBe(false)
    expect(testFilter(listFilter([], false), 'create:filter').pass).toBe(true)
    // 0.5.1（Fabric 0.5.1-f）は、中の物のない通さない一覧も create:filter だけを通す
    expect(testFilter(listFilter([], true), 'minecraft:stone').pass).toBe(false)
    // 中のフィルターも同じ読み方
    const nested = stack(
      'create:filter',
      nbt.compound({
        Items: nbt.compound({ Items: nbt.list('compound', [listFilter(['minecraft:stone'], false)]) }),
      }),
    )
    expect(testFilter(nested, 'minecraft:stone').pass).toBe(true)
    expect(testFilter(nested, 'minecraft:dirt').pass).toBe(false)
  })

  it('[TP-FILTER] 1.21.1 のリストフィルターは components の create:filter_items と create:filter_items_blacklist', () => {
    const filter = (blacklist: boolean) =>
      nbt.compound({
        id: nbt.string('create:filter'),
        count: nbt.int(1),
        components: nbt.compound({
          'create:filter_items': nbt.list('compound', [
            nbt.compound({ slot: nbt.int(0), item: nbt.compound({ id: nbt.string('minecraft:stone'), count: nbt.int(1) }) }),
          ]),
          'create:filter_items_blacklist': nbt.byte(blacklist ? 1 : 0),
        }),
      })
    expect(testFilter(filter(false), 'minecraft:stone').pass).toBe(true)
    expect(testFilter(filter(false), 'minecraft:dirt').pass).toBe(false)
    expect(testFilter(filter(true), 'minecraft:stone').pass).toBe(false)
    // 中の物がないとき（6.0）：通さない一覧なら何でも通し、通す一覧と一覧のないものは何も通さない（create:filter も）
    const empty = (components: Record<string, ReturnType<typeof nbt.byte> | ReturnType<typeof nbt.list>>) =>
      nbt.compound({ id: nbt.string('create:filter'), count: nbt.int(1), components: nbt.compound(components) })
    expect(testFilter(empty({ 'create:filter_items': nbt.list('compound', []), 'create:filter_items_blacklist': nbt.byte(1) }), 'minecraft:stone').pass).toBe(true)
    expect(testFilter(empty({ 'create:filter_items': nbt.list('compound', []) }), 'minecraft:stone').pass).toBe(false)
    expect(testFilter(empty({ 'create:filter_items_blacklist': nbt.byte(1) }), 'create:filter').pass).toBe(false)
  })

  it('[TP-FILTER] 6.0 のリストフィルターの「NBT も比べる」：分かっている NBT（components）で照らす。分からなければ通して載せる（#328）', () => {
    const named = nbt.compound({ 'minecraft:custom_name': nbt.string('"x"') })
    const item = (components?: NbtCompound) => nbt.compound({ id: nbt.string('minecraft:paper'), count: nbt.int(1), ...(components ? { components } : {}) })
    const filter = (respect: boolean, inner: NbtCompound) =>
      nbt.compound({
        id: nbt.string('create:filter'),
        count: nbt.int(1),
        components: nbt.compound({
          'create:filter_items': nbt.list('compound', [nbt.compound({ slot: nbt.int(0), item: inner })]),
          ...(respect ? { 'create:filter_items_respect_nbt': nbt.byte(1) } : {}),
        }),
      })
    const respect = filter(true, item(named))
    expect(testFilter(respect, { id: 'minecraft:paper', stack: item(named) })).toEqual({ pass: true, unknown: null })
    expect(testFilter(respect, { id: 'minecraft:paper', stack: item() })).toEqual({ pass: false, unknown: null })
    // NBT のない中の物は、NBT のない物だけ
    expect(testFilter(filter(true, item()), { id: 'minecraft:paper', stack: item() }).pass).toBe(true)
    // ID が違えば NBT によらない
    expect(testFilter(respect, { id: 'minecraft:stone', stack: item(named) })).toEqual({ pass: false, unknown: null })
    // NBT が分からない物と区別のある物は決まらない
    const unknown = { pass: true, unknown: 'リストフィルターは NBT も比べるが、minecraft:paper の NBT が分からない' }
    expect(testFilter(respect, 'minecraft:paper')).toEqual(unknown)
    expect(testFilter(respect, { id: 'minecraft:paper', variant: 'x', stack: item(named) })).toEqual(unknown)
    // 比べない設定なら ID だけ
    expect(testFilter(filter(false, item(named)), { id: 'minecraft:paper', stack: item() })).toEqual({ pass: true, unknown: null })
    // 1.18.2 は RespectNBT。Fabric の 0.5.1-f までは無視する
    const legacy = stack(
      'create:filter',
      nbt.compound({
        RespectNBT: nbt.byte(1),
        Items: nbt.compound({ Items: nbt.list('compound', [stack('minecraft:paper', nbt.compound({ Damage: nbt.int(1) }))]) }),
      }),
    )
    expect(testFilter(legacy, { id: 'minecraft:paper', stack: stack('minecraft:paper') })).toEqual({ pass: true, unknown: null })
  })

  it('[TP-FILTER] 1.20.1 の 6.0：中の物のない一覧は何も通さず、通さない一覧なら何でも通す。付呪のある物も、NBT が同じなら通す', () => {
    const six = { ...createTags(null), listFilterNbt: true, sixTagFilters: true }
    const pass = (filter: NbtCompound, item: Parameters<typeof testFilter>[1]) => testFilter(filter, item, six).pass
    expect(['create:filter', 'minecraft:dirt'].map((id) => pass(listFilter([], false), id))).toEqual([false, false])
    expect(['create:filter', 'minecraft:dirt'].map((id) => pass(listFilter([], true), id))).toEqual([true, true])
    // 設定していないフィルターは、そのものだけを通す
    expect(['create:filter', 'minecraft:dirt'].map((id) => pass(stack('create:filter'), id))).toEqual([true, false])
    const sword = stack('minecraft:diamond_sword', nbt.compound({ Enchantments: nbt.list('compound', [nbt.compound({ id: nbt.string('minecraft:sharpness'), lvl: nbt.short(1) })]) }))
    const list = stack('create:filter', nbt.compound({ RespectNBT: nbt.byte(1), Items: nbt.compound({ Items: nbt.list('compound', [sword]) }) }))
    expect(pass(list, { id: 'minecraft:diamond_sword', stack: sword })).toBe(true)
    expect(pass(list, { id: 'minecraft:diamond_sword', stack: stack('minecraft:diamond_sword') })).toBe(false)
  })

  it('[TP-FILTER] 0.5.1-g から、1.18.2 のリストフィルターも RespectNBT なら NBT を比べる。中の物の付呪は消して比べる', () => {
    const facts = { item: () => null, listFilterNbt: true }
    const list = (inner: NbtCompound, respect?: boolean) =>
      stack('create:filter', nbt.compound({ ...(respect === undefined ? {} : { RespectNBT: nbt.byte(respect ? 1 : 0) }), Items: nbt.compound({ Items: nbt.list('compound', [inner]) }) }))
    const worn = stack('minecraft:paper', nbt.compound({ Damage: nbt.int(1) }))
    const sharp = stack('minecraft:paper', nbt.compound({ Enchantments: nbt.list('compound', []) }))
    const bare = stack('minecraft:paper')
    const pass = (filter: NbtCompound, item: NbtCompound) => testFilter(filter, { id: 'minecraft:paper', stack: item }, facts).pass
    expect([pass(list(worn, true), worn), pass(list(worn, true), bare), pass(list(bare, true), bare)]).toEqual([true, false, true])
    expect([pass(list(worn, false), bare), pass(list(worn), bare)]).toEqual([true, true])
    expect([pass(list(sharp, true), sharp), pass(list(sharp, true), bare)]).toEqual([false, true])
  })

  it('[TP-FILTER] 読めないフィルターは通し、読めなかったことを返す', () => {
    const unread = { pass: true, unknown: 'フィルター create:package_filter の中身は読めない' }
    expect(testFilter(stack('create:package_filter'), 'minecraft:stone')).toEqual(unread)
    const inList = stack(
      'create:filter',
      nbt.compound({ Items: nbt.compound({ Items: nbt.list('compound', [stack('create:package_filter')]) }) }),
    )
    expect(testFilter(inList, 'minecraft:stone')).toEqual(unread)
  })
})

/** Modpack のアイテムのタグ */
const TAGS = createTags({
  recipes: [],
  scriptsChangeRecipes: false,
  itemTags: { 'c:ingots': ['minecraft:iron_ingot', 'create:brass_ingot'], 'minecraft:logs': ['minecraft:oak_log'] },
  tagOwners: ['create', 'minecraft'],
})

/** 1.18.2（0.5.1）の属性フィルター。entries は MatchedAttributes の要素 */
const legacy = (mode: number, entries: NbtCompound[]): NbtCompound =>
  stack('create:attribute_filter', nbt.compound({ WhitelistMode: nbt.int(mode), MatchedAttributes: nbt.list('compound', entries) }))
const legacyTag = (space: string, path: string, inverted = false) =>
  nbt.compound({ in_tag: nbt.compound({ space: nbt.string(space), path: nbt.string(path) }), Inverted: nbt.byte(inverted ? 1 : 0) })
const legacyMod = (id: string) => nbt.compound({ added_by: nbt.compound({ id: nbt.string(id) }), Inverted: nbt.byte(0) })
const legacyEnchant = nbt.compound({ has_enchant: nbt.compound({ id: nbt.string('minecraft:sharpness') }), Inverted: nbt.byte(0) })

/** 1.21.1（6.0）の属性フィルター */
const modern = (mode: string | null, entries: NbtCompound[] | null): NbtCompound =>
  nbt.compound({
    id: nbt.string('create:attribute_filter'),
    count: nbt.int(1),
    components: nbt.compound({
      ...(mode !== null ? { 'create:attribute_filter_whitelist_mode': nbt.string(mode) } : {}),
      ...(entries !== null ? { 'create:attribute_filter_matched_attributes': nbt.list('compound', entries) } : {}),
      ...(mode === null && entries === null ? { 'minecraft:custom_name': nbt.string('"x"') } : {}),
    }),
  })
const modernEntry = (type: string, value: string | null, inverted = false) =>
  nbt.compound({
    attribute: nbt.compound({ type: nbt.string(type), ...(value !== null ? { value: nbt.string(value) } : {}) }),
    inverted: nbt.byte(inverted ? 1 : 0),
  })

describe('属性フィルター（#316）', () => {
  it('[TP-FILTER-ATTRIBUTE] in_tag は Modpack のアイテムのタグで照らす。どれか1つ・全部・通さない一覧', () => {
    const anyOf = legacy(0, [legacyTag('c', 'ingots'), legacyTag('minecraft', 'logs')])
    expect(testFilter(anyOf, 'minecraft:iron_ingot', TAGS)).toEqual({ pass: true, unknown: null })
    expect(testFilter(anyOf, 'minecraft:oak_log', TAGS).pass).toBe(true)
    expect(testFilter(anyOf, 'minecraft:stone', TAGS)).toEqual({ pass: false, unknown: null })
    const allOf = legacy(1, [legacyTag('c', 'ingots'), legacyMod('create')])
    expect(testFilter(allOf, 'create:brass_ingot', TAGS).pass).toBe(true)
    expect(testFilter(allOf, 'minecraft:iron_ingot', TAGS).pass).toBe(false)
    const deny = legacy(2, [legacyTag('c', 'ingots')])
    expect(testFilter(deny, 'minecraft:iron_ingot', TAGS).pass).toBe(false)
    expect(testFilter(deny, 'minecraft:stone', TAGS).pass).toBe(true)
    // 反対にする印
    expect(testFilter(legacy(0, [legacyTag('c', 'ingots', true)]), 'minecraft:stone', TAGS).pass).toBe(true)
    expect(testFilter(legacy(0, [legacyTag('c', 'ingots', true)]), 'minecraft:iron_ingot', TAGS).pass).toBe(false)
    // Modpack にないタグには何も入らない
    expect(testFilter(legacy(0, [legacyTag('c', 'gems')]), 'minecraft:diamond', TAGS).pass).toBe(false)
    // 知らない一覧の種類の番号は、どれか1つとして読む
    expect(testFilter(legacy(7, [legacyTag('c', 'ingots')]), 'minecraft:stone', TAGS).pass).toBe(false)
  })

  it('[TP-FILTER-ATTRIBUTE] 決まらない属性は、ほかの属性で結果が決まらなければ通して仮定に載せる', () => {
    const unknown = '属性フィルターの属性「has_enchant」は物の ID・NBT・タグ・レシピでは決まらない'
    expect(testFilter(legacy(0, [legacyEnchant]), 'minecraft:stone', TAGS)).toEqual({ pass: true, unknown })
    // どれか1つ：合う属性があれば決まる。なければ決まらない
    expect(testFilter(legacy(0, [legacyEnchant, legacyTag('c', 'ingots')]), 'minecraft:iron_ingot', TAGS)).toEqual({ pass: true, unknown: null })
    expect(testFilter(legacy(0, [legacyEnchant, legacyTag('c', 'ingots')]), 'minecraft:stone', TAGS)).toEqual({ pass: true, unknown })
    // 全部：合わない属性があれば決まる
    expect(testFilter(legacy(1, [legacyEnchant, legacyTag('c', 'ingots')]), 'minecraft:stone', TAGS)).toEqual({ pass: false, unknown: null })
    expect(testFilter(legacy(1, [legacyEnchant, legacyTag('c', 'ingots')]), 'minecraft:iron_ingot', TAGS)).toEqual({ pass: true, unknown })
    // 通さない一覧：合う属性があれば決まる
    expect(testFilter(legacy(2, [legacyEnchant, legacyTag('c', 'ingots')]), 'minecraft:iron_ingot', TAGS)).toEqual({ pass: false, unknown: null })
    // Modpack がなければ in_tag は決まらない。added_by は ID だけで決まる
    expect(testFilter(legacy(0, [legacyTag('c', 'ingots')]), 'minecraft:iron_ingot')).toEqual({
      pass: true,
      unknown: '属性フィルターの属性「in_tag（#c:ingots）」は物の ID・NBT・タグ・レシピでは決まらない',
    })
    expect(testFilter(legacy(0, [legacyMod('create')]), 'create:brass_ingot')).toEqual({ pass: true, unknown: null })
    expect(testFilter(legacy(0, [legacyMod('minecraft')]), 'stone')).toEqual({ pass: true, unknown: null })
    // Mod の物の、物の ID の性質（置ける）は決まらない
    const placeable = nbt.compound({ standard_trait: nbt.compound({ PLACEABLE: nbt.byte(1) }), Inverted: nbt.byte(0) })
    expect(testFilter(legacy(0, [placeable]), 'create:brass_ingot', TAGS).unknown).toBe('属性フィルターの属性「standard_trait（PLACEABLE）」は物の ID・NBT・タグ・レシピでは決まらない')
  })

  it('[TP-FILTER-ATTRIBUTE] 洗える・憑依できる・砕ける・焼ける・燻せる・溶鉱炉で焼ける性質は、物を材料にするレシピで決める。堆肥は本体の表で決める（#308）', () => {
    const r = (type: string, items: string[], tags: string[] = []): ProcessingRecipe => ({ id: `x:${type}`, type, items, tags, duration: 0, results: [] })
    const book: RecipeBook = {
      recipes: [
        r('create:splashing', ['minecraft:gravel']),
        r('create:haunting', ['minecraft:soul_sand']),
        r('create:milling', ['minecraft:wheat']),
        r('minecraft:smelting', [], ['c:ingots']),
        r('minecraft:smoking', ['minecraft:beef']),
        r('minecraft:blasting', ['minecraft:raw_iron'], ['c:missing']),
      ],
      scriptsChangeRecipes: false,
      itemTags: { 'c:ingots': ['minecraft:iron_ingot'] },
    }
    const facts = { item: TAGS.item, recipes: book }
    const trait = (name: string) => nbt.compound({ standard_trait: nbt.compound({ [name]: nbt.byte(1) }), Inverted: nbt.byte(0) })
    const pass = (filter: NbtCompound, item: string) => testFilter(filter, item, facts)
    expect(pass(legacy(0, [trait('WASHABLE')]), 'minecraft:gravel')).toEqual({ pass: true, unknown: null })
    expect(pass(legacy(0, [trait('WASHABLE')]), 'minecraft:stone')).toEqual({ pass: false, unknown: null })
    expect(pass(legacy(0, [trait('HAUNTABLE')]), 'minecraft:soul_sand').pass).toBe(true)
    expect(pass(legacy(0, [trait('CRUSHABLE')]), 'minecraft:wheat').pass).toBe(true)
    expect(pass(legacy(0, [trait('SMELTABLE')]), 'minecraft:iron_ingot').pass).toBe(true)
    expect(pass(legacy(0, [trait('SMOKABLE')]), 'minecraft:beef').pass).toBe(true)
    expect(pass(legacy(0, [trait('BLASTABLE')]), 'minecraft:beef').pass).toBe(false)
    // 名前が2つあれば StandardTraits の順で最初のもの（PLACEABLE。Mod の物は決まらない）
    const two = nbt.compound({ standard_trait: nbt.compound({ WASHABLE: nbt.byte(1), PLACEABLE: nbt.byte(1) }) })
    expect(pass(legacy(0, [two]), 'create:crushed_raw_iron').unknown).toBe('属性フィルターの属性「standard_trait（PLACEABLE）」は物の ID・NBT・タグ・レシピでは決まらない')
    // 知らない性質の名前
    expect(pass(legacy(0, [trait('SHINY')]), 'minecraft:gravel').unknown).toBe('属性フィルターの属性「standard_trait」は物の ID・NBT・タグ・レシピでは決まらない')
    // 堆肥：本体の表にあれば合う。本体の物で表になければ合わない。Mod の物は決まらない
    expect(pass(legacy(0, [trait('COMPOSTABLE')]), 'minecraft:wheat_seeds').pass).toBe(true)
    expect(pass(legacy(0, [trait('COMPOSTABLE')]), 'minecraft:stone')).toEqual({ pass: false, unknown: null })
    expect(pass(legacy(0, [trait('COMPOSTABLE')]), 'farmersdelight:rice').unknown).not.toBeNull()
    // 6.0 の ID
    expect(pass(modern('whitelist_disj', [modernEntry('create:washable', null)]), 'minecraft:gravel').pass).toBe(true)
    expect(pass(modern('blacklist', [modernEntry('create:crushable', null)]), 'minecraft:wheat').pass).toBe(false)
    // Modpack のレシピがなければ決まらない
    expect(testFilter(legacy(0, [trait('WASHABLE')]), 'minecraft:gravel', TAGS).unknown).toBe(
      '属性フィルターの属性「standard_trait（WASHABLE）」は物の ID・NBT・タグ・レシピでは決まらない',
    )
  })

  it('[TP-FILTER-ATTRIBUTE] 0.5.1：tag がない・属性が1つもない（知らない属性だけ）なら、そのものだけを通す', () => {
    expect(testFilter(stack('create:attribute_filter'), 'minecraft:stone', TAGS)).toEqual({ pass: false, unknown: null })
    expect(testFilter(stack('create:attribute_filter'), 'create:attribute_filter', TAGS).pass).toBe(true)
    expect(testFilter(legacy(2, []), 'minecraft:stone', TAGS).pass).toBe(false)
    const strange = nbt.compound({ some_mod_attribute: nbt.compound({}), Inverted: nbt.byte(0) })
    expect(testFilter(legacy(2, [strange]), 'minecraft:stone', TAGS).pass).toBe(false)
    // 一覧が list でない
    const noList = stack('create:attribute_filter', nbt.compound({ WhitelistMode: nbt.int(2) }))
    expect(testFilter(noList, 'create:attribute_filter', TAGS).pass).toBe(true)
    // in_tag・added_by の中身が欠けていても読む（空の名前のタグ・Mod）
    const bare = nbt.compound({ in_tag: nbt.compound({}), Inverted: nbt.byte(0) })
    expect(testFilter(legacy(0, [bare]), 'minecraft:stone', TAGS).pass).toBe(false)
    const noMod = nbt.compound({ added_by: nbt.compound({}) })
    expect(testFilter(legacy(0, [noMod]), 'minecraft:stone', TAGS).pass).toBe(false)
    // WhitelistMode がなければ、どれか1つ（0）
    const noMode = stack('create:attribute_filter', nbt.compound({ MatchedAttributes: nbt.list('compound', [legacyTag('c', 'ingots')]) }))
    expect(testFilter(noMode, 'minecraft:iron_ingot', TAGS).pass).toBe(true)
    expect(testFilter(noMode, 'minecraft:stone', TAGS).pass).toBe(false)
  })

  it('[TP-FILTER-ATTRIBUTE] 6.0：components の一覧の種類と属性。属性がなくても一覧の種類で決める', () => {
    const ingots = modernEntry('create:in_tag', 'c:ingots')
    expect(testFilter(modern('whitelist_disj', [ingots]), 'minecraft:iron_ingot', TAGS).pass).toBe(true)
    expect(testFilter(modern('whitelist_disj', [ingots]), 'minecraft:stone', TAGS).pass).toBe(false)
    expect(testFilter(modern('blacklist', [ingots]), 'minecraft:stone', TAGS).pass).toBe(true)
    expect(testFilter(modern('whitelist_conj', [ingots, modernEntry('create:added_by', 'create')]), 'minecraft:iron_ingot', TAGS).pass).toBe(false)
    expect(testFilter(modern(null, [modernEntry('create:in_tag', '#logs', true)]), 'minecraft:oak_log', TAGS).pass).toBe(false)
    // 属性がない：どれか1つは何も通さず（そのものも）、ほかは何でも通す
    expect(testFilter(modern('whitelist_disj', null), 'create:attribute_filter', TAGS).pass).toBe(false)
    expect(testFilter(modern('blacklist', null), 'minecraft:stone', TAGS).pass).toBe(true)
    expect(testFilter(modern(null, null), 'minecraft:stone', TAGS).pass).toBe(false)
    // components がない・空なら、そのものだけ
    const plain = nbt.compound({ id: nbt.string('create:attribute_filter'), count: nbt.int(1) })
    expect(testFilter(plain, 'create:attribute_filter', TAGS).pass).toBe(true)
    const empty = nbt.compound({ id: nbt.string('create:attribute_filter'), count: nbt.int(1), components: nbt.compound({}) })
    expect(testFilter(empty, 'minecraft:stone', TAGS).pass).toBe(false)
    // 決まらない属性、type のない属性（飛ばす）、value のない in_tag（決まらない）
    expect(testFilter(modern('whitelist_disj', [modernEntry('create:has_enchant', 'minecraft:sharpness')]), 'minecraft:stone', TAGS).unknown).toBe(
      '属性フィルターの属性「create:has_enchant」は物の ID・NBT・タグ・レシピでは決まらない',
    )
    // inverted がなければ反対にしない
    const noInverted = nbt.compound({ attribute: nbt.compound({ type: nbt.string('create:in_tag'), value: nbt.string('c:ingots') }) })
    expect(testFilter(modern('whitelist_disj', [noInverted]), 'minecraft:iron_ingot', TAGS).pass).toBe(true)
    const noType = nbt.compound({ attribute: nbt.compound({}), inverted: nbt.byte(0) })
    expect(testFilter(modern('blacklist', [noType]), 'minecraft:stone', TAGS)).toEqual({ pass: true, unknown: null })
    expect(testFilter(modern('blacklist', [modernEntry('create:in_tag', null)]), 'minecraft:stone', TAGS).unknown).not.toBeNull()
  })

  it('[TP-FILTER-ATTRIBUTE] 6.0 の added_by：本体のエンチャントの本・ポーションなどは中身の Mod なので決まらない', () => {
    const vanilla = modern('whitelist_disj', [modernEntry('create:added_by', 'minecraft')])
    expect(testFilter(vanilla, 'minecraft:stone', TAGS).pass).toBe(true)
    expect(testFilter(vanilla, 'create:brass_ingot', TAGS).pass).toBe(false)
    expect(testFilter(vanilla, 'minecraft:enchanted_book', TAGS)).toEqual({
      pass: true,
      unknown: '属性フィルターの属性「added_by（minecraft）」は物の ID・NBT・タグ・レシピでは決まらない',
    })
    // 0.5.1 は ID の namespace で決まる
    expect(testFilter(legacy(0, [legacyMod('minecraft')]), 'minecraft:enchanted_book', TAGS).pass).toBe(true)
  })

  it('[TP-FILTER-ATTRIBUTE] リストフィルターの中の属性フィルターも照らす', () => {
    const inList = stack(
      'create:filter',
      nbt.compound({ Items: nbt.compound({ Items: nbt.list('compound', [legacy(0, [legacyTag('c', 'ingots')])]) }) }),
    )
    expect(testFilter(inList, 'minecraft:iron_ingot', TAGS).pass).toBe(true)
    expect(testFilter(inList, 'minecraft:stone', TAGS).pass).toBe(false)
  })
})

describe('フィルターの読み方の抜け', () => {
  it('中の物の一覧がないリストフィルターは、中が空のときと同じ（create:filter だけを通す）', () => {
    // 1.18.2：tag はあるが Items がない
    const noItems = stack('create:filter', nbt.compound({ RespectNBT: nbt.byte(0) }))
    expect(testFilter(noItems, 'minecraft:stone')).toEqual({ pass: false, unknown: null })
    // 1.21.1：tag も components もない
    const bare = nbt.compound({ id: nbt.string('create:filter'), count: nbt.int(1) })
    expect(testFilter(bare, 'minecraft:stone').pass).toBe(false)
    expect(testFilter(bare, 'create:filter').pass).toBe(true)
    // 1.21.1：components に create:filter_items がない
    const named = nbt.compound({
      id: nbt.string('create:filter'),
      count: nbt.int(1),
      components: nbt.compound({ 'minecraft:custom_name': nbt.string('"stone"') }),
    })
    expect(testFilter(named, 'minecraft:stone').pass).toBe(false)
  })

  it('1.21.1 で create:filter_items_blacklist がなければ、通す一覧として読む', () => {
    const filter = nbt.compound({
      id: nbt.string('create:filter'),
      count: nbt.int(1),
      components: nbt.compound({
        'create:filter_items': nbt.list('compound', [
          nbt.compound({ slot: nbt.int(0), item: nbt.compound({ id: nbt.string('minecraft:stone'), count: nbt.int(1) }) }),
        ]),
      }),
    })
    expect(testFilter(filter, 'minecraft:stone').pass).toBe(true)
    expect(testFilter(filter, 'minecraft:dirt').pass).toBe(false)
  })
})
