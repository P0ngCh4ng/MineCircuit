// Mod の設定で登録するかが決まるレシピの条件（TP-RECIPE-CONDITIONS。#376）。
// 条件の種類ごとに、設定ファイルと項目の名前を持つ。項目は true か false だけなので、TOML と JSON のどちらも「名前 と 値」で読む。
// 設定ファイルや項目がなければ、Mod の初期値が false と分かっているもの（off）は false。ほかは決められないとして null を返す（レシピは登録するとみなす）。

import { SLICE_AND_DICE, SLICE_AND_DICE_CONFIG } from './sliceAndDiceRecipes'

interface ConfigCondition {
  /** 設定ファイル（Modpack のフォルダからのパス） */
  readonly path: string
  /** 条件の JSON で、設定の名前を書く項目 */
  readonly field: string
  /** 条件に書く名前 → 設定ファイルの項目の名前。同じ名前なら書かない */
  readonly keys?: Readonly<Record<string, string>>
  /** Mod の初期値が false の項目（設定ファイルの項目の名前） */
  readonly off?: readonly string[]
}

const CONFIG_CONDITIONS: Readonly<Record<string, ConfigCondition>> = {
  'createdeco:config': { path: 'config/createdeco-common.toml', field: 'config', off: ['can_press_coins'] },
  'dustrial_decor:config_enabled': { path: 'config/dustrial_decor.json', field: 'config', off: ['enableVerticalSlabs'] },
  'tconstruct:config': {
    path: 'config/tconstruct-common.toml',
    field: 'prop',
    keys: {
      gravel_to_flint: 'addGravelToFlintRecipe',
      cheaper_netherite_alloy: 'cheaperNetheriteAlloy',
      wither_bone_conversion: 'witherBoneConversion',
      slime_recipe_fix: 'slimeRecipeFix',
      glass_recipe_fix: 'glassRecipeFix',
    },
  },
}

/** Quark の条件の名前 → 設定の項目の名前から作った名前（flagName）。同じ名前になるものは書かない */
const QUARK_FLAGS: Readonly<Record<string, string>> = {
  bamboo_mat: 'bamboo_mats',
  paper_decor: 'paper_blocks',
  cocoa_beans_sack: 'cocoa_bean_sack',
  glowberry_sack: 'glow_berry_sack',
  iron_metal_button: 'iron',
  gold_metal_button: 'gold',
  minecart_upgrade: 'minecarts',
  direct_chest_boat: 'chest_boats',
  charcoal_to_dye: 'charcoal_to_black_dye',
  smelt_ore_blocks: 'smelt_raw_ore_blocks',
  repeater_and_torches: 'repeater',
  better_stone_tools: 'better_stone_tool_crafting',
  chest_reversion: 'reverting_wooden_chests',
}

/** 設定の項目の名前を、条件の名前の書き方にする（`"Enable Charcoal Block"` → `charcoal_block`） */
const flagName = (title: string): string => title.toLowerCase().replaceAll("'", '').replace(/^enable /, '').replace(/[^a-z0-9]+/g, '_')

/** TOML の `[a.b]` と、true か false の項目を、上から順に読む */
function tomlFlags(text: string): { section: string; key: string; on: boolean }[] {
  let section = ''
  return text.split(/\r?\n/).flatMap((line) => {
    const head = /^\s*\[([^\]]+)\]/.exec(line)
    if (head) section = head[1]!
    const m = /^\s*(?:"([^"]+)"|([\w-]+))\s*=\s*(true|false)\b/.exec(line)
    return m ? [{ section, key: m[1] ?? m[2]!, on: m[3] === 'true' }] : []
  })
}

/**
 * Quark の `quark:flag`。名前は、機能の項目（`[building]` の `"Variant Chests"`）か、その中の細かい項目（`[building.compressed_blocks]` の `"Enable Charcoal Block"`）。
 * 分類（`[categories]`）・機能・細かい項目の全部が true なら使う。oddities の分類は、別の Mod（Quark Oddities）が入っているときだけ
 */
export function quarkFlag(text: string, flag: string, mods: ReadonlySet<string>): boolean | null {
  const entries = tomlFlags(text)
  const wanted = QUARK_FLAGS[flag] ?? flag
  const enabled = (section: string, name: string) => entries.find((e) => e.section === section && flagName(e.key) === name)?.on ?? true
  const categories = new Set(entries.flatMap((e) => (e.section === 'categories' ? [e.key] : [])))
  const inCategory = (category: string) => enabled('categories', category) && (category !== 'oddities' || mods.has('quarkoddities'))
  const named = entries.filter((e) => categories.has(e.section.split('.')[0]!) && flagName(e.key) === wanted)
  // 機能の項目を先に見る
  const found = named.find((e) => !e.section.includes('.')) ?? named[0]
  if (!found) return null
  const [category, feature] = found.section.split('.') as [string, string?]
  return found.on && inCategory(category) && (feature === undefined || enabled(category, feature))
}

/** Create: Connected の `feature_enabled`。機能（`[features]`）と、機能の分類（`[feature_categories]`）の両方が true なら使う。分類が分かるのは copycat だけ */
function connectedFeature(text: string, feature: string): boolean | null {
  const entries = tomlFlags(text)
  const name = feature.slice(feature.indexOf(':') + 1)
  const of = (section: string, key: string) => entries.find((e) => e.section === section && e.key === key)?.on
  if (of('features', name) === false) return false
  return name.startsWith('copycat_') && of('feature_categories', 'copycats') === false ? false : null
}

/** 項目の名前だけでは決まらない条件。種類 → 設定ファイルと、値の決め方 */
const NESTED_CONDITIONS: Readonly<Record<string, { readonly path: string; readonly read: (text: string, raw: Readonly<Record<string, unknown>>, mods: ReadonlySet<string>) => boolean | null }>> = {
  'quark:flag': { path: 'config/quark-common.toml', read: (text, raw, mods) => quarkFlag(text, String(raw.flag), mods) },
  'create_connected:feature_enabled': { path: 'config/create_connected-common.toml', read: (text, raw) => connectedFeature(text, String(raw.feature)) },
}

/** 条件と、起動のときに作るレシピを決めるために読む設定ファイル。入っている Mod のものだけ（条件の種類の namespace が Mod の ID） */
export function conditionConfigPaths(mods: ReadonlySet<string>): string[] {
  const made = mods.has(SLICE_AND_DICE) ? [SLICE_AND_DICE_CONFIG] : []
  return Object.entries({ ...CONFIG_CONDITIONS, ...NESTED_CONDITIONS }).flatMap(([type, c]) => (mods.has(type.slice(0, type.indexOf(':'))) ? [c.path] : [])).concat(made)
}

/** 設定ファイルのパス → 中身 */
export type ConditionConfigs = Readonly<Record<string, string>>

/** 設定で決まる条件なら、その値。設定で決まる条件でなければ undefined、設定を読めなければ null */
export function configCondition(type: string, raw: Readonly<Record<string, unknown>>, configs: ConditionConfigs, mods: ReadonlySet<string>): boolean | null | undefined {
  if (Object.hasOwn(NESTED_CONDITIONS, type)) {
    const { path, read } = NESTED_CONDITIONS[type]!
    return read(configs[path] ?? '', raw, mods)
  }
  if (!Object.hasOwn(CONFIG_CONDITIONS, type)) return undefined
  const { path, field, keys = {}, off = [] } = CONFIG_CONDITIONS[type]!
  const name = String(raw[field])
  const key = Object.hasOwn(keys, name) ? keys[name]! : name
  for (const line of (configs[path] ?? '').split(/\r?\n/)) {
    const m = /^\s*"?([\w.-]+)"?\s*[=:]\s*(true|false)\b/.exec(line)
    if (m?.[1] === key) return m[2] === 'true'
  }
  return off.includes(key) ? false : null
}
