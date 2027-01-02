// Almost Unified（同じ素材の物を 1 つの Mod の物にまとめる Mod）の決まり（docs/almost-unified.md。#494）。
// タグの段階（KubeJS のタグのイベントのあと）と、レシピの段階（KubeJS のレシピのイベントの前）の 2 つを、Modpack の設定のとおりに当てはめる。
// Worker とやりとりするので、入れ物はただのデータだけにする。

import { flattenItemTags, type ItemTagFile, type ItemTagFiles } from './itemTags'
import { javaRegexToJs } from './kubejsScripts/scriptRegex'
import type { ScriptRegistry } from './kubejsScripts/scriptTypes'
import { registryKey } from './kubejsScripts/scriptTypes'
import type { ModInfo } from './modMetadata'
import { isObject, readRecipe, type OtherRecipe, type ProcessingRecipe } from './recipes'

export const ALMOST_UNIFIED = 'almostunified'
export const ALMOST_UNIFIED_DIR = 'config/almostunified'

type Json = Record<string, unknown>

/** 読んだ設定。unify は unify.json、duplicates は duplicates.json（なければ null で、初期値を使う） */
export interface UnifyConfigFiles {
  readonly unify: Json
  readonly duplicates: Json | null
}

/** まとめるのに渡すもの */
export interface UnifyInput extends UnifyConfigFiles {
  /** 登録にある ID の手がかり。null なら、タグに書いてある物はどれもあるとみなす */
  readonly registry: ScriptRegistry | null
}

/** まとめる設定を読んだ結果。reason は、読めなかった理由 */
export type UnifyConfigResult = { readonly config: UnifyConfigFiles; readonly reason: null } | { readonly config: null; readonly reason: string }

const strings = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x) => typeof x === 'string') : [])

/** 設定の JSON を確かめる。まとめるのに要る項目がなければ、当てはめない */
export function unifyConfigOf(mod: Pick<ModInfo, 'version' | 'loader'>, unify: unknown, duplicates: unknown): UnifyConfigResult {
  const no = (reason: string): UnifyConfigResult => ({ config: null, reason })
  if (mod.loader !== 'forge' || !/^(?:1\.20\.1-)?0\./.test(mod.version ?? '')) return no(`Almost Unified ${mod.version ?? '（版が分からない）'} の決まりは調べていません。素材をまとめずに計算します`)
  const missing = ['modPriorities', 'tags', 'materials'].filter((k) => !isObject(unify) || !Array.isArray(unify[k]))
  if (!isObject(unify) || missing.length > 0) return no(`${ALMOST_UNIFIED_DIR}/unify.json を読めません。素材をまとめずに計算します。Modpack を 1 回起動すると、設定ファイルができます`)
  return { config: { unify, duplicates: isObject(duplicates) ? duplicates : null }, reason: null }
}

// ---- 設定の読み方 ----

/** 全体に合うかを見る、正規表現の並び（Java の書き方）。直せない書き方は、どれにも合わないとする */
function patterns(v: unknown): (text: string) => boolean {
  const list = strings(v).flatMap((p) => {
    const re = javaRegexToJs(p, '')
    return re ? [new RegExp(`^(?:${re.source})$`, re.flags)] : []
  })
  return (text) => list.some((re) => re.test(text))
}

const withNamespace = (id: string): string => (id.includes(':') ? id : `minecraft:${id}`)

/** `{ タグ: [ID か正規表現] }` */
const lists = (v: unknown): [string, string[]][] => (isObject(v) ? Object.entries(v).map(([k, list]) => [withNamespace(k), strings(list)]) : [])

/** 物 → 入っているタグ（タグの名前の順） */
function tagsByEntry(tags: Readonly<Record<string, readonly string[]>>): Map<string, string[]> {
  const out = new Map<string, string[]>()
  for (const tag of Object.keys(tags).sort()) {
    for (const id of tags[tag]!) {
      const list = out.get(id)
      if (list) list.push(tag)
      else out.set(id, [tag])
    }
  }
  return out
}

/** 物とタグの置き換え方（AU-PREFER） */
interface Replacements {
  /** 物が入っている、まとめるタグ */
  readonly tagOf: (item: string) => string | undefined
  /** 持ち主のタグ。参照のタグでなければ undefined */
  readonly ownerOf: (tag: string) => string | undefined
  /** タグの優先の物 */
  readonly preferred: (tag: string) => string | undefined
  /** 物の代わりに使う、優先の物 */
  readonly replacement: (item: string) => string | undefined
}

const ORE_TAG = /^forge:ores\/.+$/

/** まとめるタグと、優先の物の決め方（AU-TAGS・AU-PREFER・AU-STRATA）。tags は、物のタグを平らにしたもの */
function replacementsOf(unify: Json, tags: Readonly<Record<string, readonly string[]>>, used: readonly string[], owners: ReadonlyMap<string, string>): Replacements & { readonly unified: Readonly<Record<string, readonly string[]>> } {
  const ignoredItem = patterns(unify.ignoredItems)
  const unified = Object.fromEntries(used.map((t) => [t, tags[t]!.filter((id) => !ignoredItem(id))]))
  const tagsOf = tagsByEntry(unified)
  const priorities = strings(unify.modPriorities)
  const overrides = new Map(Object.entries(isObject(unify.priorityOverrides) ? unify.priorityOverrides : {}).map(([t, mod]) => [withNamespace(t), String(mod)]))
  const strata = strings(unify.stoneStrata).sort((a, b) => b.length - a.length)
  const strataByTag = new Map(strata.flatMap((s) => (tags[`forge:ores_in_ground/${s}`] ?? []).map((id) => [id, s] as const)))
  const stoneOf = (item: string): string => {
    const stone = strataByTag.get(item) ?? strata.find((s) => item.slice(item.indexOf(':') + 1).includes(`${s}_`)) ?? 'stone'
    return stone === 'stone' ? '' : stone
  }
  const pick = (tag: string, accept: (item: string) => boolean): string | undefined => {
    const owner = owners.get(tag) ?? tag
    const items = (unified[owner] ?? []).filter(accept).sort((a, b) => a.length - b.length)
    const override = overrides.get(owner)
    return [...(override === undefined ? [] : [override]), ...priorities].flatMap((mod) => items.find((id) => id.startsWith(`${mod}:`)) ?? [])[0]
  }
  const tagOf = (item: string) => tagsOf.get(item)?.[0]
  return {
    unified,
    tagOf,
    ownerOf: (tag) => owners.get(tag),
    preferred: (tag) => pick(tag, () => true),
    replacement: (item) => {
      const tag = tagOf(item)
      if (tag === undefined) return undefined
      if (!ORE_TAG.test(tag)) return pick(tag, () => true)
      const stone = stoneOf(item)
      return pick(tag, (id) => stoneOf(id) === stone)
    },
  }
}

// ---- タグの段階 ----

/** まとめたあとのタグと、レシピの段階で使う置き換え方 */
export interface UnifiedTags {
  readonly itemTags: ItemTagFiles
  readonly blockTags: ItemTagFiles
  readonly replacements: Replacements
}

/** 入れ子をたどったあとに足す物を書いたタグの集まり。ゲームも、たどり終えたタグに足すので、入れ子の先には広がらない */
class LateTags {
  readonly flat: Record<string, string[]>
  private readonly late = new Map<string, string[]>()

  constructor(
    private readonly files: Readonly<ItemTagFiles>,
    exists: (id: string) => boolean,
  ) {
    this.flat = Object.fromEntries(Object.entries(flattenItemTags(files)).map(([t, ids]) => [t, ids.filter(exists)]))
  }

  add(tag: string, id: string): void {
    const ids = Object.hasOwn(this.flat, tag) ? this.flat[tag]! : []
    if (ids.includes(id)) return
    this.flat[tag] = [...ids, id]
    this.late.set(tag, [...(this.late.get(tag) ?? []), id])
  }

  all(): ItemTagFiles {
    const added = [...this.late].map(([tag, late]): [string, ItemTagFile] => [tag, { ...(Object.hasOwn(this.files, tag) ? this.files[tag]! : { replace: false, values: [] }), late }])
    return { ...this.files, ...Object.fromEntries(added) }
  }
}

/** 登録にある物か */
function existsIn(registry: ScriptRegistry | null): (id: string) => boolean {
  if (!registry) return () => true
  const known = new Set([...registry.items, ...registry.blocks])
  return (id) => known.has(registryKey(id))
}

/** タグの段階（AU-CUSTOM・AU-OWNER・AU-INHERIT） */
export function unifyTags({ unify, registry }: UnifyInput, itemFiles: Readonly<ItemTagFiles>, blockFiles: Readonly<ItemTagFiles>): UnifiedTags {
  const exists = existsIn(registry)
  const items = new LateTags(itemFiles, exists)
  const blocks = new LateTags(blockFiles, exists)
  for (const [tag, ids] of lists(unify.customTags)) for (const id of ids.map(withNamespace)) if (exists(id)) items.add(tag, id)

  const ignored = new Set(strings(unify.ignoredTags).map(withNamespace))
  const materials = strings(unify.materials)
  const baked = strings(unify.tags).flatMap((t) => materials.map((m) => withNamespace(t.replaceAll('{material}', m))))
  const used = [...new Set(baked)].filter((t) => !ignored.has(t) && Object.hasOwn(items.flat, t))
  const isUsed = new Set(used)

  const owners = new Map<string, string>()
  for (const [owner, refs] of lists(unify.tagOwnerships)) {
    for (const ref of refs.map(withNamespace)) {
      if (!isUsed.has(owner) || isUsed.has(ref)) continue
      owners.set(ref, owner)
      for (const id of Object.hasOwn(items.flat, ref) ? items.flat[ref]! : []) items.add(owner, id)
    }
  }

  inherit(unify, items, blocks, replacementsOf(unify, items.flat, used, owners))
  return { itemTags: items.all(), blockTags: blocks.all(), replacements: replacementsOf(unify, items.flat, used, owners) }
}

/** 優先の物に、まとめる相手の物のタグを足す（AU-INHERIT） */
function inherit(unify: Json, items: LateTags, blocks: LateTags, { unified, preferred }: ReturnType<typeof replacementsOf>): void {
  const rule = (mode: unknown, table: unknown) => {
    const allowed = new Map(lists(table).map(([tag, list]) => [tag, patterns(list)]))
    const deny = String(mode).toUpperCase() === 'DENY'
    return (tag: string, dominantTags: readonly string[]) => dominantTags.some((t) => allowed.get(tag)?.(t) ?? false) !== deny
  }
  const itemRule = rule(unify.itemTagInheritanceMode, unify.itemTagInheritance)
  const blockRule = rule(unify.blockTagInheritanceMode, unify.blockTagInheritance)
  const itemTags = tagsByEntry(items.flat)
  const blockTags = tagsByEntry(blocks.flat)
  for (const [tag, ids] of Object.entries(unified)) {
    const dominant = preferred(tag)
    if (dominant === undefined || new Set(ids.map((id) => id.slice(0, id.indexOf(':')))).size < 2) continue
    const own = itemTags.get(dominant)!
    for (const id of ids.filter((x) => x !== dominant)) {
      for (const t of itemTags.get(id)!) if (itemRule(t, own)) items.add(t, dominant)
      // ブロックのタグに 1 つも入っていない物には、ブロックのタグを足さない
      if (blockTags.has(dominant)) for (const t of blockTags.get(id) ?? []) if (blockRule(t, own)) blocks.add(t, dominant)
    }
  }
}

// ---- レシピの段階 ----

/** できる物の項目の読み方。keys は、中をたどる項目。tags は、タグの出力を物にするか */
interface ResultField {
  readonly keys: readonly string[]
  readonly tags: boolean
}

/** 置き換える項目。inputs は材料、results はできる物 */
interface UnifyFields {
  readonly inputs: Readonly<Record<string, readonly string[]>>
  readonly results: Readonly<Record<string, ResultField>>
}

const INPUT_KEYS = ['value', 'base', 'ingredient'] as const
const ITEM_RESULT: ResultField = { keys: ['item'], tags: true }

const fields = <T>(names: readonly string[], value: T): Record<string, T> => Object.fromEntries(names.map((n) => [n, value]))

/** どの種類でも置き換える項目（AU-FIELDS） */
const COMMON: UnifyFields = {
  inputs: fields(['input', 'inputs', 'ingredient', 'ingredients', 'inputItems'], INPUT_KEYS),
  results: fields(['output', 'outputs', 'result', 'results', 'outputItems'], ITEM_RESULT),
}

/** Mod ごとに足す項目。種類の namespace → 項目。同じ名前の項目は、こちらを使う */
const BY_MOD: Readonly<Record<string, UnifyFields>> = {
  ad_astra: { inputs: {}, results: { result: { keys: ['item', 'id'], tags: false } } },
  ae2: { inputs: { ingredients: ['top', 'middle', 'bottom'], ammo: INPUT_KEYS }, results: {} },
  mekanism: { inputs: fields(['mainInput', 'itemInput'], INPUT_KEYS), results: fields(['mainOutput', 'itemOutput', 'secondaryOutput'], ITEM_RESULT) },
}

/** 材料を置き換える。物はまとめるタグに、参照のタグは持ち主のタグにする */
function unifyInput(v: unknown, keys: readonly string[], r: Replacements): unknown {
  if (Array.isArray(v)) return v.map((x) => unifyInput(x, keys, r))
  if (!isObject(v)) return v
  const out: Json = { ...v }
  for (const k of keys) if (Object.hasOwn(out, k)) out[k] = unifyInput(out[k], keys, r)
  if (typeof out.tag === 'string') out.tag = r.ownerOf(withNamespace(out.tag)) ?? out.tag
  const tag = typeof out.item === 'string' ? r.tagOf(withNamespace(out.item)) : undefined
  if (tag === undefined) return out
  const { item: _, ...rest } = out
  return { ...rest, tag }
}

/** できる物を優先の物に置き換える。置き換える相手がなければ null */
function unifyResult(v: unknown, field: ResultField, r: Replacements): unknown {
  if (typeof v === 'string') return r.replacement(withNamespace(v)) ?? null
  if (Array.isArray(v)) return v.map((x) => unifyResult(x, field, r) ?? (x as unknown))
  if (!isObject(v)) return null
  for (const k of field.keys) {
    const inner = Object.hasOwn(v, k) ? unifyResult(v[k], field, r) : null
    if (inner !== null) return { ...v, [k]: inner }
  }
  const item = field.tags && typeof v.tag === 'string' ? r.preferred(withNamespace(v.tag)) : undefined
  if (item === undefined) return null
  const { tag: _, ...rest } = v
  return { ...rest, item }
}

/** レシピの JSON を置き換える（AU-FIELDS）。変わらなければ null */
export function unifyRecipeJson(json: Json, r: Replacements): Json | null {
  const type = withNamespace(String(json.type))
  const mod = BY_MOD[type.slice(0, type.indexOf(':'))]
  const has = (...names: string[]) => names.every((n) => Object.hasOwn(json, n))
  const smithing = has('addition', 'base', 'result') ? fields(['addition', 'base'], INPUT_KEYS) : {}
  const inputs: Readonly<Record<string, readonly string[]>> = { ...COMMON.inputs, ...smithing, ...mod?.inputs }
  const results: Readonly<Record<string, ResultField>> = { ...COMMON.results, ...mod?.results }
  const out: Json = {}
  for (const [name, value] of Object.entries(json)) {
    if (name === 'key' && has('pattern') && isObject(value)) out[name] = Object.fromEntries(Object.entries(value).map(([k, v]) => [k, unifyInput(v, INPUT_KEYS, r)]))
    else if (Object.hasOwn(inputs, name)) out[name] = unifyInput(value, inputs[name]!, r)
    else if (Object.hasOwn(results, name)) out[name] = unifyResult(value, results[name]!, r) ?? value
    else out[name] = value
  }
  return canonical(out) === canonical(json) ? null : out
}

/** 項目の順によらない文字にする。同じ中身なら同じ文字になる */
function canonical(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(canonical).join(',')}]`
  if (!isObject(v)) return JSON.stringify(v)
  const keys = Object.keys(v).sort()
  return `{${keys.map((k) => `${JSON.stringify(k)}:${canonical(v[k])}`).join(',')}}`
}

/** 個数 1 の省略をそろえる（AU-DUPLICATE の shouldSanitize） */
function sanitize(v: unknown): unknown {
  if (typeof v === 'string') return { stack: v, count: 1 }
  if (Array.isArray(v)) return v.map(sanitize)
  if (!isObject(v)) return v
  const named = ['item', 'tag', 'id'].filter((k) => Object.hasOwn(v, k))
  if (named.length !== 1 || typeof v[named[0]!] !== 'string' || (Object.hasOwn(v, 'count') && v.count !== 1)) return v
  const { [named[0]!]: stack, ...rest } = v
  return { ...rest, stack, count: 1 }
}

/** 重なるレシピの比べ方 */
interface DuplicateRules {
  readonly ignored: ReadonlySet<string>
  /** 残すほうを決める項目。1 なら大きいほう、-1 なら小さいほう */
  readonly order: readonly (readonly [string, 1 | -1])[]
  readonly sanitize: boolean
}

const IGNORED_FIELDS = ['conditions', 'group', 'category', 'show_notification']
const DEFAULT_RULES: Json = { ignoredFields: IGNORED_FIELDS, rules: fields(['cookingtime', 'energy', 'experience'], 'HigherRule') }
const DEFAULT_OVERRIDES: Json = { 'minecraft:crafting_shaped': { ignoredFields: [...IGNORED_FIELDS, 'pattern', 'key'], rules: {} } }

function rulesOf(v: unknown): DuplicateRules {
  const raw = isObject(v) ? v : {}
  const order = Object.entries(isObject(raw.rules) ? raw.rules : {}).map(([k, rule]) => [k, rule === 'HigherRule' ? 1 : -1] as const)
  return { ignored: new Set([...strings(raw.ignoredFields), ...order.map(([k]) => k)]), order, sanitize: raw.shouldSanitize === true }
}

const CRAFTING = new Set(['minecraft:crafting_shaped', 'minecraft:crafting_shapeless'])

/** 同じレシピなら同じになる文字（AU-DUPLICATE）。作業台の並びに、key にない字があれば、どれとも同じにならないので null */
function duplicateKey(type: string, json: Json, rules: DuplicateRules): string | null {
  const text = (v: unknown) => canonical(rules.sanitize ? sanitize(v) : v)
  const rest = Object.keys(json)
    .filter((k) => !rules.ignored.has(k))
    .sort()
    .map((k) => `${k}=${text(json[k])}`)
  if (!CRAFTING.has(type)) return rest.join('\n')
  const key = isObject(json.key) ? json.key : {}
  const rows = strings(json.pattern).map((row) => [...row].map((c) => (c === ' ' ? ' ' : Object.hasOwn(key, c) ? canonical(key[c]) : null)))
  if (rows.some((row) => row.includes(null))) return null
  const result = isObject(json.result) ? json.result.item : undefined
  return [...rest, canonical(result ?? null), ...rows.map((row) => row.join('|'))].join('\n')
}

/** レシピの段階に渡すもの */
export interface UnifyRecipesInput {
  readonly recipes: Iterable<ProcessingRecipe>
  readonly otherRecipes: Iterable<OtherRecipe>
  /** 条件に合わずに登録しないレシピ。重なりを比べるときには、まだある */
  readonly unregistered: readonly OtherRecipe[]
}

/**
 * まとめたあとのレシピ（AU-RECIPES・AU-DUPLICATE）。JSON を持たないレシピ（スクリプトなどが作ったもの）は、そのまま返す。
 * keepSource なら、置き換えたあとの JSON の文字を残す（スクリプトの `recipe.json`。TP-KJS-FOR-EACH）
 */
export function unifyRecipes({ unify, duplicates }: UnifyInput, r: Replacements, input: UnifyRecipesInput, keepSource = false): { recipes: ProcessingRecipe[]; otherRecipes: OtherRecipe[] } {
  const ignoredId = patterns(unify.ignoredRecipes)
  const ignoredType = patterns(unify.ignoredRecipeTypes)
  const comparedOut = { id: patterns(duplicates?.ignoredRecipes), type: patterns(duplicates?.ignoredRecipeTypes) }
  const defaults = rulesOf(duplicates?.defaultDuplicateRules ?? DEFAULT_RULES)
  const overrides = new Map(Object.entries((isObject(duplicates?.overrideDuplicateRules) ? duplicates.overrideDuplicateRules : DEFAULT_OVERRIDES) as Json).map(([t, v]) => [withNamespace(t), rulesOf(v)]))

  /** 同じレシピのまとまり。キーは種類と中身 */
  const groups = new Map<string, { id: string; json: Json; rules: DuplicateRules; unified: boolean }[]>()
  const compare = (id: string, type: string, json: Json, unified: boolean): void => {
    if (comparedOut.id(id) || comparedOut.type(type)) return
    const rules = overrides.get(type) ?? defaults
    const key = duplicateKey(type, json, rules)
    if (key === null) return
    const group = groups.get(`${type}\n${key}`)
    const entry = { id, json, rules, unified: unified || duplicates?.strictMode === true }
    if (group) group.push(entry)
    else groups.set(`${type}\n${key}`, [entry])
  }
  /** 置き換えた JSON の文字。変わらなければ null */
  const unifyText = (id: string, text: string, compared: boolean): string | null => {
    const json = JSON.parse(text) as Json
    const type = withNamespace(String(json.type))
    if (ignoredId(id) || ignoredType(type)) return null
    const changed = unifyRecipeJson(json, r)
    if (compared) compare(id, type, changed ?? json, changed !== null)
    return changed && JSON.stringify(changed)
  }
  const unifyOne = (recipe: ProcessingRecipe): ProcessingRecipe => {
    const { source, ...rest } = recipe
    // forge:conditional の中のレシピは、置き換えるだけで、重なりは比べない
    const changed = source === undefined ? null : unifyText(recipe.id, source, !recipe.wrapper)
    const read = changed === null ? null : readRecipe(recipe.id, JSON.parse(changed))
    const { conditions, wrapper, otherwise } = recipe
    return {
      ...(read ?? rest),
      ...(keepSource && source !== undefined ? { source: changed ?? source } : {}),
      ...(conditions ? { conditions } : {}),
      ...(wrapper ? { wrapper } : {}),
      ...(otherwise ? { otherwise: unifyOne(otherwise) } : {}),
    }
  }
  const recipes = [...input.recipes].map(unifyOne)
  const otherRecipes = [...input.otherRecipes].map((o) => ({ ...o, json: unifyText(o.id, o.json, true) ?? o.json }))
  for (const o of input.unregistered) unifyText(o.id, o.json, true)

  const removed = new Set([...groups.values()].flatMap(duplicatesOf))
  const kept = (x: { readonly id: string }) => !removed.has(x.id)
  return { recipes: recipes.filter(kept), otherRecipes: otherRecipes.filter(kept) }
}

/** 同じレシピのまとまりのうち、消すものの ID。置き換えたレシピが 1 つもなければ、消さない */
function duplicatesOf(group: readonly { id: string; json: Json; rules: DuplicateRules; unified: boolean }[]): string[] {
  const sorted = [...group].sort((a, b) => (a.id < b.id ? -1 : 1))
  const first = sorted.find((e) => e.unified)
  if (!first) return []
  const number = (json: Json, k: string) => Number(json[k] ?? 0)
  // 置き換えた最初のレシピから始めて、はっきり良いものがあれば、残すものを替える
  const kept = sorted.reduce((best, e) => {
    const rule = e.rules.order.find(([k]) => number(e.json, k) !== number(best.json, k))
    return rule && (number(e.json, rule[0]) - number(best.json, rule[0])) * rule[1] > 0 ? e : best
  }, first)
  return sorted.filter((e) => e !== kept).map((e) => e.id)
}
