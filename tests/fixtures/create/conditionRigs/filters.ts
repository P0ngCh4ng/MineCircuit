// 試験台：フィルター（#376）。画面なしのサーバーで比べる。規則は docs/create-throughput.md の `TP-FILTER`・`TP-FILTER-ATTRIBUTE`。
// フィルターの物の中身は、1.18.2 では `tag`、1.21.1 では `components` に書く。

import { nbt, type NbtTag, type RawNbt } from '../../../../src/domain/nbt'
import type { Vec3 } from '../../../../src/domain/vec3'
import type { BlueprintFixture } from '../../blueprintFixture'
import { expectRpm, itemInput, motor, rig, RIG_DATA_VERSION, type TestRig, usesComponents, W } from '../rigHelpers'
import { NBT_MILLS } from '../rigRecipes'
import { barrel, hopper } from './containers'

/** フィルターの生データの形。old は 0.5.1（1.18.2）、six は 6.0 の 1.20.1（`tag` に書き、属性の書き方だけが違う）、components は 1.20.5 から */
export type FilterForm = 'old' | 'six' | 'components'

export const filterForm = (dataVersion: number): FilterForm => (usesComponents(dataVersion) ? 'components' : dataVersion > RIG_DATA_VERSION ? 'six' : 'old')

/** フィルターの物を、版に合わせて作る */
export type Filter = (form: FilterForm) => RawNbt

/** 数は、1.18.2 が `Count`、1.21.1 が `count` */
const stack = (id: string, form: FilterForm, data?: RawNbt): RawNbt =>
  nbt.compound({ id: nbt.string(id), ...(form === 'components' ? { count: nbt.int(1) } : { Count: nbt.byte(1) }), ...(data ? { [form === 'components' ? 'components' : 'tag']: data } : {}) })

const plain = (id: string): Filter => (form) => stack(id, form)

/** リストフィルター。中の物は、ID かフィルターそのもの。respectNbt は「NBT も比べる」 */
export function listFilter(inside: readonly (string | Filter)[], blacklist = false, respectNbt = false): Filter {
  return (form) => {
    const stacks = inside.map((s) => (typeof s === 'string' ? stack(s, form) : s(form)))
    const black = nbt.byte(blacklist ? 1 : 0)
    const respect = nbt.byte(respectNbt ? 1 : 0)
    if (form === 'components') {
      const slots = stacks.map((s, i) => nbt.compound({ slot: nbt.int(i), item: s }))
      return stack('create:filter', form, nbt.compound({ 'create:filter_items': nbt.list('compound', slots), 'create:filter_items_blacklist': black, 'create:filter_items_respect_nbt': respect }))
    }
    const slots = stacks.map((s, i) => nbt.compound([...s.value, ['Slot', nbt.int(i)]]))
    return stack('create:filter', form, nbt.compound({ Items: nbt.compound({ Size: nbt.int(18), Items: nbt.list('compound', slots) }), Blacklist: black, RespectNBT: respect }))
  }
}

interface Attribute {
  readonly old: Record<string, NbtTag>
  readonly type: string
  readonly value: NbtTag
  readonly inverted?: boolean
}

const trait = (name: string): Attribute => ({ old: { standard_trait: nbt.compound({ [name]: nbt.byte(1) }) }, type: name.toLowerCase(), value: nbt.compound({}) })
const inTag = (space: string, path: string): Attribute => ({ old: { in_tag: nbt.compound({ space: nbt.string(space), path: nbt.string(path) }) }, type: 'in_tag', value: nbt.string(`${space}:${path}`) })
const addedBy = (id: string): Attribute => ({ old: { added_by: nbt.compound({ id: nbt.string(id) }) }, type: 'added_by', value: nbt.string(id) })
const color = (id: number, name: string): Attribute => ({ old: { color: nbt.compound({ id: nbt.int(id) }) }, type: 'has_color', value: nbt.string(name) })
const not = (a: Attribute): Attribute => ({ ...a, inverted: true })

/** 6.0 の 1.20.1 の書き方：`attributeId` と、属性ごとの項目。値は 1.21.1 と同じで、項目の名前が要る。色だけは番号で書く */
const SIX_FIELDS: Readonly<Record<string, string>> = {
  in_tag: 'tag',
  added_by: 'modId',
  has_enchant: 'enchantId',
  shulker_fill_level: 'level',
  has_name: 'name',
  book_author: 'author',
  book_copy: 'generation',
}
function sixAttribute(a: Attribute): Record<string, NbtTag> {
  const field = SIX_FIELDS[a.type]
  const color = a.old.color?.type === 'compound' ? a.old.color.value.get('id') : undefined
  return { attributeId: nbt.string(`create:${a.type}`), ...(color ? { color } : field ? { [field]: a.value } : {}) }
}

const MODES = ['whitelist_disj', 'whitelist_conj', 'blacklist'] as const

function attributeFilter(mode: (typeof MODES)[number], attributes: readonly Attribute[]): Filter {
  const flag = (a: Attribute) => nbt.byte(a.inverted ? 1 : 0)
  return (form) => {
    if (form !== 'components') {
      const matched = attributes.map((a) => nbt.compound({ ...(form === 'six' ? sixAttribute(a) : a.old), Inverted: flag(a) }))
      return stack('create:attribute_filter', form, nbt.compound({ WhitelistMode: nbt.int(MODES.indexOf(mode)), MatchedAttributes: nbt.list('compound', matched) }))
    }
    const matched = attributes.map((a) => nbt.compound({ attribute: nbt.compound({ type: nbt.string(`create:${a.type}`), value: a.value }), inverted: flag(a) }))
    return stack(
      'create:attribute_filter',
      form,
      nbt.compound({ 'create:attribute_filter_whitelist_mode': nbt.string(mode), 'create:attribute_filter_matched_attributes': nbt.list('compound', matched) }),
    )
  }
}

interface FilterColumn {
  readonly label: string
  readonly filter: Filter
  /** 流す物。通る物と、通らない物（空のリストの1つ目は、版で違う） */
  readonly items: readonly [string, string]
}

const COBBLE = 'minecraft:cobblestone'
const DIRT = 'minecraft:dirt'
const PLANKS = 'minecraft:oak_planks'
const ALLOY = 'create:andesite_alloy'

const LISTS: readonly FilterColumn[] = [
  { label: 'ふつうの物', filter: plain(DIRT), items: [DIRT, COBBLE] },
  { label: 'リスト', filter: listFilter([DIRT, PLANKS]), items: [PLANKS, COBBLE] },
  { label: 'リスト（通さない一覧）', filter: listFilter([DIRT, PLANKS], true), items: [COBBLE, PLANKS] },
  { label: '中がリスト', filter: listFilter([listFilter([DIRT, PLANKS], true)]), items: [COBBLE, PLANKS] },
  { label: '中が属性フィルター', filter: listFilter([attributeFilter('whitelist_disj', [inTag('minecraft', 'planks')])]), items: [PLANKS, COBBLE] },
  { label: '中を設定していないリスト', filter: plain('create:filter'), items: ['create:filter', COBBLE] },
  // 0.5.1 はフィルターそのものだけを通し、6.0 は何も通さない
  { label: '空のリスト', filter: listFilter([]), items: ['create:filter', COBBLE] },
]

const single = (label: string, a: Attribute, items: readonly [string, string]): FilterColumn => ({ label, filter: attributeFilter('whitelist_disj', [a]), items })

const ATTRIBUTES: readonly FilterColumn[] = [
  single('タグ', inTag('minecraft', 'planks'), [PLANKS, COBBLE]),
  single('Mod', addedBy('create'), [ALLOY, COBBLE]),
  single('反対にしたタグ', not(inTag('minecraft', 'planks')), [COBBLE, PLANKS]),
  { label: '全部に合う', filter: attributeFilter('whitelist_conj', [inTag('minecraft', 'planks'), not(addedBy('create'))]), items: [PLANKS, COBBLE] },
  { label: '通さない一覧', filter: attributeFilter('blacklist', [inTag('minecraft', 'planks'), addedBy('create')]), items: [COBBLE, ALLOY] },
  single('洗える', trait('WASHABLE'), ['minecraft:gravel', PLANKS]),
  single('憑依できる', trait('HAUNTABLE'), ['minecraft:sand', PLANKS]),
  single('砕ける', trait('CRUSHABLE'), ['minecraft:gravel', 'minecraft:stick']),
  single('焼ける', trait('SMELTABLE'), ['minecraft:raw_iron', DIRT]),
  single('燻せる', trait('SMOKABLE'), ['minecraft:beef', 'minecraft:raw_iron']),
  single('溶鉱炉で焼ける', trait('BLASTABLE'), ['minecraft:raw_iron', 'minecraft:beef']),
  single('堆肥にできる', trait('COMPOSTABLE'), ['minecraft:wheat_seeds', COBBLE]),
  single('置ける', trait('PLACEABLE'), [COBBLE, 'minecraft:stick']),
  single('食べられる', trait('CONSUMABLE'), ['minecraft:beef', COBBLE]),
  single('重ねられない', trait('NOT_STACKABLE'), ['minecraft:iron_sword', COBBLE]),
  single('装備できる', trait('EQUIPABLE'), ['minecraft:iron_helmet', 'minecraft:iron_sword']),
  single('燃料', trait('FURNACE_FUEL'), ['minecraft:coal', COBBLE]),
  single('色', color(14, 'red'), ['minecraft:red_wool', 'minecraft:blue_wool']),
]

/** 物の NBT で決まる属性。名前は NBT_MILLS の名前 */
const NBT_ATTRIBUTES: Record<string, Attribute> = {
  enchanted: trait('ENCHANTED'),
  max_enchanted: trait('MAX_ENCHANTED'),
  renamed: trait('RENAMED'),
  damaged: trait('DAMAGED'),
  badly_damaged: trait('BADLY_DAMAGED'),
  has_enchant: { old: { has_enchant: nbt.compound({ id: nbt.string('minecraft:sharpness') }) }, type: 'has_enchant', value: nbt.string('minecraft:sharpness') },
  has_name: { old: { has_name: nbt.compound({ name: nbt.string('Bob') }) }, type: 'has_name', value: nbt.string('Bob') },
  book_author: { old: { book_author: nbt.compound({ author: nbt.string('Bob') }) }, type: 'book_author', value: nbt.string('Bob') },
  book_copy: { old: { book_copy: nbt.compound({ generation: nbt.int(1) }) }, type: 'book_copy', value: nbt.int(1) },
  ...Object.fromEntries(
    ['empty', 'partial', 'full'].map((level) => [
      `shulker_${level}`,
      { old: { shulker_level: nbt.compound({ id: nbt.string(level) }) }, type: 'shulker_fill_level', value: nbt.string(level) },
    ]),
  ),
  firework_color: color(14, 'red'),
}

const at = (i: number): number => 1 + i * 2

/** ホッパー → 樽 (1,2,z) → フィルターを付けたスマートシュート → 樽 (1,0,z)。通らない物は上の樽に残る */
function filterRig(columns: readonly FilterColumn[], form: FilterForm): BlueprintFixture {
  const fx = rig().size([3, 4, columns.length * 2 + 1])
  columns.forEach(({ filter }, i) => {
    const z = at(i)
    barrel(barrel(hopper(fx, [1, 3, z]), [1, 2, z]), [1, 0, z]).place([1, 1, z], 'create:smart_chute', { powered: 'false', ...W }, nbt.compound({ id: nbt.string('create:smart_chute'), Filter: filter(form), FilterAmount: nbt.int(64), UpTo: nbt.byte(1) }))
  })
  return fx
}

/** ホッパー → 石臼 (1,2,z) → フィルターを付けたスマートシュート → 樽 (1,0,z)。石臼は、NBT で合う物と合わない物を1つずつ作る */
function millFilterRig(filters: readonly Filter[], dataVersion: number): BlueprintFixture {
  const fx = rig().size([4, 4, filters.length * 2 + 1])
  filters.forEach((make, i) => {
    const z = at(i)
    const filter = make(filterForm(dataVersion))
    barrel(hopper(fx, [1, 3, z]), [1, 0, z])
      .place([1, 2, z], 'create:millstone', {})
      .place([1, 1, z], 'create:smart_chute', { powered: 'false', ...W }, nbt.compound({ id: nbt.string('create:smart_chute'), Filter: filter, FilterAmount: nbt.int(64), UpTo: nbt.byte(1) }))
      .place([2, 2, z], 'create:cogwheel', { axis: 'y', ...W })
      .place([2, 1, z], 'create:creative_motor', { facing: 'up' }, motor(128))
  })
  return fx
}

/** 石臼でできる NBT の付いた物と、「NBT も比べる」リストフィルター。inside は、できる物と ID が同じで、NBT が同じか違う物 */
const RESPECT: readonly { readonly label: string; readonly mill: string; readonly inside: Filter; readonly respect: boolean }[] = [
  { label: 'NBT が同じ', mill: 'renamed', inside: withNbt('minecraft:stick', 'Bob'), respect: true },
  { label: 'NBT が違う', mill: 'renamed', inside: withNbt('minecraft:stick', 'Rob'), respect: true },
  { label: 'NBT が違うが、比べない設定', mill: 'renamed', inside: withNbt('minecraft:stick', 'Rob'), respect: false },
  { label: '付呪が同じ', mill: 'enchanted', inside: sharpSword, respect: true },
]

/** 名前の付いた物 */
function withNbt(id: string, name: string): Filter {
  const text = nbt.string(JSON.stringify({ text: name }))
  return (form) => stack(id, form, form === 'components' ? nbt.compound({ 'minecraft:custom_name': text }) : nbt.compound({ display: nbt.compound({ Name: text }) }))
}

/** 薬の入った瓶 */
export function potionBottle(potion: string): Filter {
  const name = nbt.string(potion)
  return (form) => stack('minecraft:potion', form, form === 'components' ? nbt.compound({ 'minecraft:potion_contents': nbt.compound({ potion: name }) }) : nbt.compound({ Potion: name }))
}

/** 鋭さ 1 の剣 */
function sharpSword(form: FilterForm): RawNbt {
  const data = form === 'components'
    ? nbt.compound({ 'minecraft:enchantments': nbt.compound({ levels: nbt.compound({ 'minecraft:sharpness': nbt.int(1) }) }) })
    : nbt.compound({ Enchantments: nbt.list('compound', [nbt.compound({ id: nbt.string('minecraft:sharpness'), lvl: nbt.short(1) })]) })
  return stack('minecraft:diamond_sword', form, data)
}

const millInput = (mill: string): string => NBT_MILLS.find((m) => m.name === mill)!.input

function filterTestRig(id: string, title: string, rules: readonly string[], columns: readonly FilterColumn[]): TestRig {
  return {
    id,
    issue: 376,
    title,
    rules,
    build: (dataVersion = RIG_DATA_VERSION) => filterRig(columns, filterForm(dataVersion)),
    ports: columns.flatMap(({ items }, i) => items.map((item, j) => ({ ...itemInput([1, 3, at(i)], item, 0.1), id: `in-${i}-${j}` }))),
    steps: columns.map(({ label, items }, i) => `${i + 1}列目（${label}）：上のホッパーに ${items[0]} を入れると下の樽に届き、${items[1]} を入れると上の樽に残るかを見る`),
    watch: columns.map(({ label }, i) => ({ pos: [1, 2, at(i)] as Vec3, label })),
    check: () => [],
  }
}

export const FILTER_RIGS: readonly TestRig[] = [
  filterTestRig('filter-1-lists', 'リストフィルターで、通る物と通らない物', ['TP-FILTER'], LISTS),
  filterTestRig('filter-2-attributes', '属性フィルターで、通る物と通らない物', ['TP-FILTER-ATTRIBUTE'], ATTRIBUTES),
  {
    id: 'filter-3-nbt',
    issue: 376,
    title: '属性フィルターで、NBT によって通る物と通らない物',
    rules: ['TP-FILTER-ATTRIBUTE'],
    build: (dataVersion = RIG_DATA_VERSION) => millFilterRig(NBT_MILLS.map(({ name }) => attributeFilter('whitelist_disj', [NBT_ATTRIBUTES[name]!])), dataVersion),
    ports: NBT_MILLS.map(({ name, input }, i) => ({ ...itemInput([1, 3, at(i)], input, 0.1), id: name })),
    steps: NBT_MILLS.map(({ name, input, match, miss }, i) => `${i + 1}列目（${name}）：上のホッパーに ${input} を入れると、${match.item} だけが下の樽に届き、${miss.item} は石臼に残るかを見る`),
    watch: NBT_MILLS.map(({ name }, i) => ({ pos: [1, 2, at(i)] as Vec3, label: name })),
    check: (r) => NBT_MILLS.flatMap((_, i) => expectRpm(r, [1, 2, at(i)], -128)),
  },
  {
    id: 'filter-4-respect-nbt',
    issue: 480,
    title: 'リストフィルターの「NBT も比べる」',
    rules: ['TP-FILTER', 'TP-VERSION'],
    build: (dataVersion = RIG_DATA_VERSION) => millFilterRig(RESPECT.map(({ inside, respect }) => listFilter([inside], false, respect)), dataVersion),
    ports: RESPECT.map(({ label, mill }, i) => ({ ...itemInput([1, 3, at(i)], millInput(mill), 0.1), id: label })),
    steps: [
      `4つのホッパーに ${RESPECT.map(({ mill }) => millInput(mill)).join('・')} を入れる`,
      '1列目と3列目は、棒が下の樽に届くかを見る',
      '2列目（NBT が違う）と4列目（付呪が同じ）は、Create 0.5.1-f では届き、0.5.1-i では石臼に残るかを見る',
    ],
    watch: RESPECT.map(({ label }, i) => ({ pos: [1, 2, at(i)] as Vec3, label })),
    check: (r) => RESPECT.flatMap((_, i) => expectRpm(r, [1, 2, at(i)], -128)),
  },
]
