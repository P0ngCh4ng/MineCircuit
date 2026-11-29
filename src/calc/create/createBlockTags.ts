// Create の計算が使うブロックのタグと液体のタグ（docs/create-throughput.md「ブロックのタグ・液体のタグ」。#310）。
// Modpack のタグ（RecipeBook の blockTags・fluidTags）にあるものと、内蔵の表（Create の jar と Minecraft 本体の jar の中身）にあるものを、
// どちらもタグに入るものとする（TP-TAG-BLOCK）。

import type { RecipeBook } from '../../io/modpack/recipes'

/** 平らにしたタグ（タグの名前 → 中身の ID） */
type FlatTags = Readonly<Record<string, readonly string[]>>

/** 内蔵の表の1つ分。ID の一覧と、ID の形で決める規則（柵・葉のように数の多いもの） */
interface BuiltinTag {
  readonly ids: readonly string[]
  readonly test?: (id: string) => boolean
}

/** 本体の `minecraft:fences`・`minecraft:leaves` の中身（`minecraft:` の `*_fence`・`*_leaves`） */
const vanillaSuffix = (suffix: string) => (id: string) => id.startsWith('minecraft:') && id.endsWith(suffix)

/** 扇風機の処理の種類のタグ（`create:fan_processing_catalysts/<種類>`） */
type CatalystTag = `create:fan_processing_catalysts/${'splashing' | 'haunting' | 'smoking' | 'blasting'}`

/** Create の計算が使うブロックのタグ（`#` なし） */
export type CreateBlockTag = 'minecraft:campfires' | 'minecraft:fire' | 'create:fan_transparent' | 'create:passive_boiler_heaters' | CatalystTag
/** Create の計算が使う液体のタグ（`#` なし） */
export type CreateFluidTag = CatalystTag

/** 本体の `minecraft:campfires` */
const CAMPFIRES = ['minecraft:campfire', 'minecraft:soul_campfire']
/** 本体の `minecraft:fire` */
const FIRE = ['minecraft:fire', 'minecraft:soul_fire']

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
      ...CAMPFIRES,
    ],
    // #minecraft:fences・#minecraft:leaves と、6.0 の銅の格子（copper_grate。1.21）
    test: (id) =>
      vanillaSuffix('_fence')(id) || vanillaSuffix('_leaves')(id) || /^minecraft:(waxed_)?(exposed_|weathered_|oxidized_)?copper_grate$/.test(id),
  },
  'create:passive_boiler_heaters': {
    ids: ['create:blaze_burner', 'create:lit_blaze_burner', 'minecraft:magma_block', 'minecraft:lava', ...CAMPFIRES, ...FIRE],
  },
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
}

/** ブロック・液体がタグに入るかを答える */
export interface CreateTags {
  /** ブロックの ID が、ブロックのタグ（`#` なし）に入るか */
  block(tag: CreateBlockTag, id: string): boolean
  /** 液体の ID が、液体のタグ（`#` なし）に入るか */
  fluid(tag: CreateFluidTag, id: string): boolean
  /**
   * ブロックの ID が液体のブロックか。水・溶岩と、Modpack の液体のタグのどれかに同じ ID の液体があるもの
   * （Mod の液体のブロックは、液体と同じ ID のことが多い）。液体のブロックは当たり判定がない
   */
  fluidBlock(id: string): boolean
}

function inTag(pack: FlatTags | undefined, builtin: BuiltinTag, tag: string, id: string): boolean {
  if (builtin.ids.includes(id) || builtin.test?.(id) === true) return true
  return pack !== undefined && Object.hasOwn(pack, tag) && pack[tag]!.includes(id)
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
    block: (tag, id) => ask('b', tag, id, () => inTag(book?.blockTags, BUILTIN_BLOCK_TAGS[tag], tag, id)),
    fluid: (tag, id) => ask('f', tag, id, () => inTag(book?.fluidTags, BUILTIN_FLUID_TAGS[tag], tag, id)),
  }
}

/** Modpack のタグを使わず、内蔵の表だけで答える */
export const BUILTIN_CREATE_TAGS: CreateTags = createTags(null)
