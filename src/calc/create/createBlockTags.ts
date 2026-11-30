// Create の計算が使うブロックのタグと液体のタグ（docs/create-throughput.md「ブロックのタグ・液体のタグ」。#310）。
// 応力の計算（動かしたとき）のタグも答える（docs/create-stress.md の ST-RUN-TAGS。#313）。
// タグの持ち主（namespace の Mod）の jar を読めたときは Modpack のタグ（RecipeBook の blockTags・fluidTags）だけで決め、
// 読めないときは内蔵の表（Create の jar と Minecraft 本体の jar の中身）で補う（TP-TAG-BLOCK。#316）。
// 属性フィルターの in_tag（TP-FILTER-ATTRIBUTE）のために、アイテムのタグも答える。

import type { RecipeBook } from '../../io/modpack/recipes'

/** 平らにしたタグ（タグの名前 → 中身の ID） */
type FlatTags = Readonly<Record<string, readonly string[]>>

/** ID の一覧と、ID の形で決める規則（柵・葉のように数の多いもの） */
interface IdSet {
  readonly ids: readonly string[]
  readonly test?: (id: string) => boolean
}

/** 内蔵の表の1つ分。持ち主の jar のタグのファイルに直に書いてある値と、入れ子の本体のタグの中身 */
interface BuiltinTag extends IdSet {
  /** 入れ子の本体のタグ（`#minecraft:fences` など）の中身。本体の jar を読めないときに補う */
  readonly vanilla?: IdSet
}

/** 本体の `minecraft:fences`・`minecraft:leaves` の中身（`minecraft:` の `*_fence`・`*_leaves`） */
const vanillaSuffix = (suffix: string) => (id: string) => id.startsWith('minecraft:') && id.endsWith(suffix)

/** 扇風機の処理の種類のタグ（`create:fan_processing_catalysts/<種類>`） */
type CatalystTag = `create:fan_processing_catalysts/${'splashing' | 'haunting' | 'smoking' | 'blasting'}`

/** Create の計算が使うブロックのタグ（`#` なし） */
export type CreateBlockTag =
  | 'minecraft:campfires'
  | 'minecraft:fire'
  | 'create:fan_transparent'
  | 'create:passive_boiler_heaters'
  | 'create:windmill_sails'
  | 'create:non_movable'
  | 'c:relocation_not_supported'
  | 'minecraft:slabs'
  | 'minecraft:stairs'
  | 'minecraft:trapdoors'
  | 'minecraft:leaves'
  | CatalystTag
/** Create の計算が使う液体のタグ（`#` なし）。`minecraft:water` は開いた口で暑い次元に消える液体（TP-PUMP-OPEN-SINK。#332） */
export type CreateFluidTag = CatalystTag | 'minecraft:water'

/** 本体の `minecraft:campfires` */
const CAMPFIRES = ['minecraft:campfire', 'minecraft:soul_campfire']
/** 本体の `minecraft:fire` */
const FIRE = ['minecraft:fire', 'minecraft:soul_fire']
/** 帆の色（`create:<色>_sail`） */
const SAIL_COLORS = [
  'white',
  'orange',
  'magenta',
  'light_blue',
  'yellow',
  'lime',
  'pink',
  'gray',
  'light_gray',
  'cyan',
  'purple',
  'blue',
  'brown',
  'green',
  'red',
  'black',
]
/** Immersive Engineering のコネクタ（Create の jar の `create:non_movable`） */
const IE_NON_MOVABLE = [
  'connector_lv',
  'connector_lv_relay',
  'connector_mv',
  'connector_mv_relay',
  'connector_hv',
  'connector_hv_relay',
  'connector_bundled',
  'connector_structural',
  'connector_redstone',
  'connector_probe',
  'breaker_switch',
].map((path) => `immersiveengineering:${path}`)

/**
 * 内蔵の表（Create Fabric 0.5.1-f の jar の `data/create/tags/`、入れ子の本体のタグは 1.18.2 の中身。6.0 で足したものも入れる）。
 * Modpack を読んでいないとき・本体の jar を読めないときも、これで決める
 */
const BUILTIN_BLOCK_TAGS: Readonly<Record<CreateBlockTag, BuiltinTag>> = {
  'minecraft:campfires': { ids: CAMPFIRES },
  'minecraft:fire': { ids: FIRE },
  'create:fan_transparent': {
    ids: [
      'create:blaze_burner',
      'create:lit_blaze_burner',
      'create:sail_frame',
      'create:andesite_bars',
      'create:brass_bars',
      'create:copper_bars',
      'create:copycat_base',
      'minecraft:iron_bars',
      'minecraft:mangrove_roots',
    ],
    // 6.0 の銅の格子（copper_grate。1.21）
    test: (id) => /^minecraft:(waxed_)?(exposed_|weathered_|oxidized_)?copper_grate$/.test(id),
    // #minecraft:campfires・#minecraft:fences・#minecraft:leaves
    vanilla: { ids: CAMPFIRES, test: (id) => vanillaSuffix('_fence')(id) || vanillaSuffix('_leaves')(id) },
  },
  'create:passive_boiler_heaters': {
    ids: ['create:blaze_burner', 'create:lit_blaze_burner', 'minecraft:magma_block', 'minecraft:lava'],
    // #minecraft:campfires・#minecraft:fire
    vanilla: { ids: [...CAMPFIRES, ...FIRE] },
  },
  'create:windmill_sails': {
    ids: ['create:sail_frame', ...SAIL_COLORS.map((c) => `create:${c}_sail`)],
    // #minecraft:wool
    vanilla: { ids: [], test: vanillaSuffix('_wool') },
  },
  // 0.5.1-f は Bits and Chisels も入れる（6.0 は Immersive Engineering の分だけ）
  'create:non_movable': { ids: [...IE_NON_MOVABLE, 'bitsandchisels:bits_block'] },
  // c は Mod ではないので、持ち主の jar を読めたことにはならず、いつも内蔵の表でも補う
  'c:relocation_not_supported': { ids: ['create:track'] },
  // 管の口の先の面の固さ（TP-PUMP-OPEN-END。#332）。本体のタグの中身は本体の `*_slab`・`*_stairs`・`*_trapdoor`・`*_leaves`
  'minecraft:slabs': { ids: [], test: vanillaSuffix('_slab') },
  'minecraft:stairs': { ids: [], test: vanillaSuffix('_stairs') },
  'minecraft:trapdoors': { ids: [], test: vanillaSuffix('_trapdoor') },
  'minecraft:leaves': { ids: [], test: vanillaSuffix('_leaves') },
  'create:fan_processing_catalysts/splashing': { ids: [] },
  'create:fan_processing_catalysts/haunting': { ids: ['create:lit_blaze_burner', 'minecraft:soul_fire', 'minecraft:soul_campfire'] },
  'create:fan_processing_catalysts/smoking': { ids: ['create:blaze_burner', 'create:lit_blaze_burner', 'minecraft:fire', 'minecraft:campfire'] },
  'create:fan_processing_catalysts/blasting': { ids: ['create:blaze_burner'] },
}

const BUILTIN_FLUID_TAGS: Readonly<Record<CreateFluidTag, BuiltinTag>> = {
  'create:fan_processing_catalysts/splashing': { ids: ['minecraft:water', 'minecraft:flowing_water'] },
  'create:fan_processing_catalysts/haunting': { ids: [] },
  'create:fan_processing_catalysts/smoking': { ids: [] },
  'create:fan_processing_catalysts/blasting': { ids: ['minecraft:lava', 'minecraft:flowing_lava'] },
  'minecraft:water': { ids: ['minecraft:water', 'minecraft:flowing_water'] },
}

/** ブロック・液体がタグに入るかを答える */
export interface CreateTags {
  /** ブロックの ID が、ブロックのタグ（`#` なし）に入るか */
  block(tag: CreateBlockTag, id: string): boolean
  /** 液体の ID が、液体のタグ（`#` なし）に入るか */
  fluid(tag: CreateFluidTag, id: string): boolean
  /**
   * アイテムの ID が、アイテムのタグ（`#` なし）に入るか。Modpack のタグがない・本体のタグで本体の jar を読めていないときは
   * 決まらないので null（属性フィルターの in_tag。TP-FILTER-ATTRIBUTE）
   */
  item(tag: string, id: string): boolean | null
  /**
   * ブロックの ID が液体のブロックか。水・溶岩と、Modpack の液体のタグのどれかに同じ ID の液体があるもの
   * （Mod の液体のブロックは、液体と同じ ID のことが多い）。液体のブロックは当たり判定がない
   */
  fluidBlock(id: string): boolean
}

const VANILLA = 'minecraft'

function has(set: IdSet | undefined, id: string): boolean {
  return set !== undefined && (set.ids.includes(id) || set.test?.(id) === true)
}

/** タグの持ち主（namespace の Mod）の jar を読めたか */
function ownerRead(book: RecipeBook | null, tag: string): boolean {
  return book?.tagOwners?.includes(tag.slice(0, tag.indexOf(':'))) === true
}

function inTag(book: RecipeBook | null, pack: FlatTags | undefined, builtin: BuiltinTag, tag: string, id: string): boolean {
  const listed = pack !== undefined && Object.hasOwn(pack, tag) && pack[tag]!.includes(id)
  // 持ち主の jar を読めたら Modpack のタグだけで決める。入れ子の本体のタグは、本体の jar を読めないときだけ補う
  if (pack !== undefined && ownerRead(book, tag)) return listed || (!ownerRead(book, `${VANILLA}:`) && has(builtin.vanilla, id))
  return listed || has(builtin, id) || has(builtin.vanilla, id)
}

/**
 * Modpack のタグと内蔵の表から、タグに入るかを答える（TP-TAG-BLOCK）。book がない・タグを持たないときは内蔵の表だけで答える。
 * 同じ ID を何度も聞くので、答えを覚えておく
 */
export function createTags(book: RecipeBook | null): CreateTags {
  const cache = new Map<string, boolean>()
  const ask = (kind: 'b' | 'f', tag: string, id: string, run: () => boolean): boolean => {
    const key = `${kind}|${tag}|${id}`
    const hit = cache.get(key)
    if (hit !== undefined) return hit
    const v = run()
    cache.set(key, v)
    return v
  }
  let fluids: ReadonlySet<string> | null = null
  return {
    fluidBlock: (id) => {
      fluids ??= new Set(['minecraft:water', 'minecraft:lava', ...Object.values(book?.fluidTags ?? {}).flat()])
      return fluids.has(id)
    },
    block: (tag, id) => ask('b', tag, id, () => inTag(book, book?.blockTags, BUILTIN_BLOCK_TAGS[tag], tag, id)),
    fluid: (tag, id) => ask('f', tag, id, () => inTag(book, book?.fluidTags, BUILTIN_FLUID_TAGS[tag], tag, id)),
    item: (tag, id) => {
      if (!book) return null
      if (Object.hasOwn(book.itemTags, tag)) return book.itemTags[tag]!.includes(id)
      // 本体のタグは本体の jar に書いてある。読めていなければ中身が分からない
      return tag.startsWith(`${VANILLA}:`) && book.tagOwners !== undefined && !book.tagOwners.includes(VANILLA) ? null : false
    },
  }
}

/** Modpack のタグを使わず、内蔵の表だけで答える */
export const BUILTIN_CREATE_TAGS: CreateTags = createTags(null)
