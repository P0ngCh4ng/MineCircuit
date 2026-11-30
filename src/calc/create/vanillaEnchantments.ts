// 本体（Minecraft）のエンチャントの最大のレベル（docs/create-throughput.md の TP-FILTER-ATTRIBUTE「エンチャントの最大のレベル」。#333）。
// Minecraft 1.18.2 は Enchantments と各エンチャントのクラスの getMaxLevel、1.21.1 は data/minecraft/enchantment/ の max_level を、
// 利用者の PC にある Minecraft の jar で調べ、エンチャントの ID と数の表に書き直したもの（出典は README の「注記」）。
// 両方の版にあるエンチャントは同じ値。1.18.2 の範囲攻撃は sweeping（1.21.1 は sweeping_edge）。

import type { CreateVersion } from './createVersion'

/** 最大のレベル → エンチャント（両方の版にあるもの。範囲攻撃は版で名前が違うので別に持つ） */
const COMMON: readonly (readonly [number, string])[] = [
  [1, 'aqua_affinity binding_curse channeling flame infinity mending multishot silk_touch vanishing_curse'],
  [2, 'fire_aspect frost_walker knockback punch'],
  [3, 'depth_strider fortune looting loyalty luck_of_the_sea lure quick_charge respiration riptide soul_speed thorns unbreaking'],
  [4, 'blast_protection feather_falling fire_protection piercing projectile_protection protection'],
  [5, 'bane_of_arthropods efficiency impaling power sharpness smite'],
]

const table = (extra: readonly (readonly [number, string])[]): ReadonlyMap<string, number> =>
  new Map([...COMMON, ...extra].flatMap(([level, names]) => names.split(' ').map((n) => [`minecraft:${n}`, level] as const)))

const MAX_LEVELS: Readonly<Record<CreateVersion, ReadonlyMap<string, number>>> = {
  '0.5.1': table([[3, 'sweeping']]),
  '6.0': table([
    [3, 'sweeping_edge swift_sneak wind_burst'],
    [4, 'breach'],
    [5, 'density'],
  ]),
}

/** 本体のエンチャントの最大のレベル。表になければ null */
export function vanillaMaxLevel(id: string, version: CreateVersion): number | null {
  return MAX_LEVELS[version].get(id) ?? null
}
