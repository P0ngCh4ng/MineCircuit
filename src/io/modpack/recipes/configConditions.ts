// Mod の設定で登録するかが決まるレシピの条件（TP-RECIPE-CONDITIONS。#376）。
// 条件の種類ごとに、設定ファイルと項目の名前を持つ。項目は true か false だけなので、TOML と JSON のどちらも「名前 と 値」で読む。
// 設定ファイルや項目がなければ、Mod の初期値が false と分かっているもの（off）は false。ほかは決められないとして null を返す（レシピは登録するとみなす）。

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

/** 条件を決めるために読む設定ファイル。入っている Mod のものだけ（条件の種類の namespace が Mod の ID） */
export function conditionConfigPaths(mods: ReadonlySet<string>): string[] {
  return Object.entries(CONFIG_CONDITIONS).flatMap(([type, c]) => (mods.has(type.slice(0, type.indexOf(':'))) ? [c.path] : []))
}

/** 設定ファイルのパス → 中身 */
export type ConditionConfigs = Readonly<Record<string, string>>

/** 設定で決まる条件なら、その値。設定で決まる条件でなければ undefined、設定を読めなければ null */
export function configCondition(type: string, raw: Readonly<Record<string, unknown>>, configs: ConditionConfigs): boolean | null | undefined {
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
