// Mod と KubeJS のスクリプトが変えた、Minecraft 本体の物の決まり（docs/create-throughput.md の TP-COMPOSTER-MODS・TP-ITEM-DURABILITY と、docs/mekanism.md の MK-FOOD-SCRIPT。#494）。
// どちらもコードの中で変わり、データのファイルには出ない。1.20.1 の Forge で、ゲームの表を書き出して確かめたものだけを持つ。

import { quarkFlag, type ConditionConfigs } from './recipes/configConditions'

/** 変わった決まり */
export interface ItemChanges {
  /** 堆肥にできる確率が変わった物 → 確率。堆肥にできなくなった物は null */
  readonly compost: Readonly<Record<string, number | null>>
  /** 起動のスクリプトが最大の耐久を変えたかもしれない物。変えた値は分からない */
  readonly durability: readonly string[]
  /** 起動のスクリプトが食べ物の栄養の値を変えたかもしれない。どの物をいくつにしたかは分からない */
  readonly foods: boolean
}

/** Immersive Weathering は垂れ根を自分の物に置き換えるので、本体の堆肥の表に合わなくなる */
const IMMERSIVE_WEATHERING = { 'minecraft:hanging_roots': null }
/** Quark の設定「Compostable Toxins」 */
const QUARK_TOXINS = { 'minecraft:poisonous_potato': 0.85, 'minecraft:rotten_flesh': 0.3 }
const QUARK_CONFIG = 'config/quark-common.toml'

/** 入っている Mod と設定から、変わった決まりを集める。なければ null。minecraft は Minecraft の版 */
export function itemChanges(minecraft: string | null, mods: ReadonlySet<string>, configs: ConditionConfigs, durability: readonly string[], foods = false): ItemChanges | null {
  const known = minecraft === '1.20.1'
  const toxins = known && mods.has('quark') && quarkFlag(configs[QUARK_CONFIG] ?? '', 'compostable_toxins', mods) !== false
  const compost = { ...(known && mods.has('immersive_weathering') ? IMMERSIVE_WEATHERING : {}), ...(toxins ? QUARK_TOXINS : {}) }
  return Object.keys(compost).length + durability.length > 0 || foods ? { compost, durability, foods } : null
}

const ITEM_ID = /(["'`])([a-z0-9_.-]+:[a-z0-9_./-]+)\1/g

/** 起動のスクリプトの文字列から、最大の耐久を変えたかもしれない物の ID を取り出す。スクリプトは動かさないので、変える物を絞り込めない */
export function durabilityItems(script: string): string[] {
  if (!/\.maxDamage\s*=/.test(script)) return []
  return [...new Set([...script.matchAll(ITEM_ID)].map((m) => m[2]!))]
}

/** 起動のスクリプトが、食べ物の栄養の値を変えるか（`food.nutrition = …`・`item.foodProperties = …`） */
export const changesFoods = (script: string): boolean => /\.(nutrition|foodProperties)\s*=(?!=)/.test(script)
