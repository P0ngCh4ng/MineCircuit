// レシピの JSON に書いた条件（TP-RECIPE-CONDITIONS。#376）。ローダーは、条件に合わないレシピを登録しない。
// Mod 連携のレシピ（相手の Mod がないときは使わない）と、相手のタグに物があるときだけ使うレシピがほとんど。
// 条件は jar を読むときに書いてあるまま残し、Mod とタグがそろってから当てはめる。

import type { ModLoader } from '../modMetadata'
import { configCondition, type ConditionConfigs } from './configConditions'
import { isObject, type ProcessingRecipe } from './recipeFormat'

/** 条件を書く項目と、それを読むローダー。ほかのローダーの項目は、そのローダーでは読まれない */
const CONDITION_KEYS: Readonly<Record<string, ModLoader>> = {
  'fabric:load_conditions': 'fabric',
  conditions: 'forge',
  'neoforge:conditions': 'neoforge',
}

/** ローダーそのものと、ローダーがいつも入っているとみなす Mod */
export const BUILTIN_MODS: readonly string[] = ['minecraft', 'java', 'fabric', 'fabricloader', 'forge', 'neoforge', 'c']

/** 条件を当てはめるのに使う、Modpack の中身 */
export interface ConditionContext {
  readonly loaders: ReadonlySet<ModLoader>
  readonly mods: ReadonlySet<string>
  /** Mod の一覧がそろっているか。読めない jar があれば false で、一覧にない Mod は入っているか分からない */
  readonly modsComplete: boolean
  /** タグに物があるか。分からなければ null */
  readonly itemTagFilled: (tag: string) => boolean | null
  readonly fluidTagFilled: (tag: string) => boolean | null
  /** タグの中の、入っている Mod の物。タグのファイルがそろっていなければ null */
  readonly itemsInTag?: (tag: string) => readonly string[] | null
  /** `forge:conditional` の中の条件を見ずに、1つ目を使う（Fabric の KubeJS 1802） */
  readonly takesFirst?: boolean
  /** 条件が見る Mod の設定ファイル */
  readonly configs: ConditionConfigs
}

/** レシピの JSON から条件を取り出す。なければ null */
export function readConditions(data: Readonly<Record<string, unknown>>): Record<string, unknown> | null {
  const found = Object.keys(CONDITION_KEYS).filter((k) => Object.hasOwn(data, k))
  return found.length > 0 ? Object.fromEntries(found.map((k) => [k, data[k]])) : null
}

/** 2つの条件の、両方に合うときだけの条件 */
export function bothConditions(a: Record<string, unknown> | null, b: Record<string, unknown> | null): Record<string, unknown> | null {
  if (!a || !b) return a ?? b
  const keys = [...new Set([...Object.keys(a), ...Object.keys(b)])]
  return Object.fromEntries(keys.map((k) => [k, [a[k] ?? [], b[k] ?? []].flat()]))
}

/** ローダーがこのレシピを登録するか。読めない条件があって決められなければ、登録するとみなす */
export function meetsConditions(recipe: Pick<ProcessingRecipe, 'conditions'>, ctx: ConditionContext): boolean {
  return Object.entries(recipe.conditions ?? {}).every(([key, list]) => !ctx.loaders.has(CONDITION_KEYS[key]!) || allOf(list, (c) => evaluate(c, ctx)) !== false)
}

/** 条件を当てはめて、登録されるレシピを選ぶ。どれも合わなければ null */
export function registeredRecipe(recipe: ProcessingRecipe, ctx: ConditionContext): ProcessingRecipe | null {
  // Fabric の KubeJS 1802 は、包みの中の条件を調べる所が空で、いつも合うとみなす
  if (recipe.wrapper && ctx.takesFirst) return meetsConditions({ conditions: recipe.wrapper }, ctx) ? recipe : null
  if (meetsConditions(recipe, ctx)) return recipe
  return recipe.otherwise ? registeredRecipe(recipe.otherwise, ctx) : null
}

/** 1つでも false なら false。残りに分からないものがあれば null。並びでなければ null */
function allOf(list: unknown, test: (v: unknown) => boolean | null): boolean | null {
  if (!Array.isArray(list)) return null
  const results = list.map(test)
  return results.includes(false) ? false : results.includes(null) ? null : true
}

function negate(v: boolean | null): boolean | null {
  return v === null ? null : !v
}

/** 1つでも true なら true */
function anyOf(list: unknown, test: (v: unknown) => boolean | null): boolean | null {
  return negate(allOf(list, (v) => negate(test(v))))
}

/** 並びのタグの、それぞれの物。1つでも分からなければ null */
function tagItems(list: unknown, ctx: ConditionContext): (readonly string[])[] | null {
  const items = Array.isArray(list) ? list.map((tag) => ctx.itemsInTag?.(String(tag)) ?? null) : [null]
  return items.includes(null) ? null : (items as (readonly string[])[])
}

/** Thermal Cultivation が使う印（TP-RECIPE-CONDITIONS）。Mod が入っていないサーバーで、これらの条件のレシピがないことを確かめた（#494） */
const CULTIVATION_FLAGS: readonly string[] = ['beekeeper_armor', 'device_hive_extractor', 'device_soil_infuser', 'phytogro_explosives']

function thermalFlag(flag: string, loaded: (id: unknown) => boolean | null): boolean | null {
  const mod = /^mod_(.+)$/.exec(flag)?.[1] ?? (CULTIVATION_FLAGS.includes(flag) ? 'thermal_cultivation' : null)
  return mod !== null && loaded(mod) === false ? false : null
}

/** 条件1つ。種類は Fabric は `condition`、Forge・NeoForge は `type` に書く。分からなければ null */
function evaluate(raw: unknown, ctx: ConditionContext): boolean | null {
  if (!isObject(raw)) return null
  const type = String(raw.condition ?? raw.type)
  const setting = configCondition(type, raw, ctx.configs, ctx.mods)
  if (setting !== undefined) return setting
  const loaded = (id: unknown): boolean | null => (BUILTIN_MODS.includes(String(id)) || ctx.mods.has(String(id)) ? true : ctx.modsComplete ? false : null)
  switch (type.slice(type.indexOf(':') + 1)) {
    case 'mod_loaded':
      return loaded(raw.modid)
    case 'all_mods_loaded':
      return allOf(raw.values, loaded)
    case 'any_mod_loaded':
      return anyOf(raw.values, loaded)
    case 'item_tags_populated':
      return allOf(raw.values, (tag) => ctx.itemTagFilled(String(tag)))
    case 'fluid_tags_populated':
      return allOf(raw.values, (tag) => ctx.fluidTagFilled(String(tag)))
    case 'item_exists': {
      // Mod が入っていなければ、物もない。入っていても、登録しない物があるので決められない
      const item = String(raw.item)
      return loaded(item.includes(':') ? item.slice(0, item.indexOf(':')) : 'minecraft') === false ? false : null
    }
    case 'tag_exists': // CoFH Core が足す条件
    case 'tag_filled': // Mantle が足す条件
      return ctx.itemTagFilled(String(raw.tag))
    case 'tag_combination_filled': {
      // Mantle が足す条件。match の全部のタグに入っていて、ignore のどれにも入っていない物がある
      const [match, ignore] = [tagItems([raw.match].flat(), ctx), tagItems(raw.ignore === undefined ? [] : [raw.ignore].flat(), ctx)]
      return match && ignore && (match[0] ?? []).some((id) => match.every((t) => t.includes(id)) && !ignore.some((t) => t.includes(id)))
    }
    case 'fluid_tag_present': // PneumaticCraft が足す条件
      return ctx.fluidTagFilled(String(raw.tag))
    case 'flag':
      // Thermal の、相手の Mod があるかの印。ほかの印は、相手の拡張の Mod が入っていなければ立たない
      if (type !== 'thermal:flag') return null
      return thermalFlag(String(raw.flag), loaded)
    case 'has_fluid_tag': // Crafts & Additions が足す条件
      return ctx.fluidTagFilled(String(raw.fluidTag))
    case 'tag_empty':
      return negate(ctx.itemTagFilled(String(raw.tag)))
    case 'tag_intersection_present': {
      // Hephaestus が足す条件。全部のタグに入っている物がある（HP-RECIPE-CONDITIONS）
      const tags = tagItems(raw.tags, ctx)
      return tags && (tags[0] ?? []).some((id) => tags.every((t) => t.includes(id)))
    }
    case 'tag_difference_present': {
      // Hephaestus が足す条件。base に入っていて、subtracted のどれにも入っていない物がある。
      // ゲームは起動したときにはこのタグをまだ読めず、/reload のあとにだけ登録する（計算の側で知らせる）
      const base = tagItems([raw.base], ctx)
      const subtracted = tagItems(raw.subtracted, ctx)
      return base && subtracted && base[0]!.some((id) => !subtracted.some((t) => t.includes(id)))
    }
    case 'not':
      return negate(evaluate(raw.value, ctx))
    case 'and':
      return allOf(raw.values, (c) => evaluate(c, ctx))
    case 'or':
      return anyOf(raw.values, (c) => evaluate(c, ctx))
    case 'true':
      return true
    case 'false':
      return false
    default:
      return null
  }
}
