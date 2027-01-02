// 菌糸の発電機の燃料の、燃える時間（tick）と 1 tick に作る電気（docs/industrial-foregoing.md「菌糸の発電機」。IF-MYCELIAL）。

import type { NbtCompound } from '../../domain/nbt'
import { furnaceTicks } from '../furnaceFuel'
import { nbtBoolean, nbtCompound, nbtNumber, nbtString } from '../nbtValues'
import type { Mycelial } from './ifBlocks'
import type { IfFluid, IfStack } from './ifStores'

/** 燃える時間と、1 tick に作る電気 */
export type Burn = readonly [ticks: number, make: number]

const all = (ids: string, burn: Burn): Record<string, Burn> => Object.fromEntries(ids.split(' ').map((id) => [`minecraft:${id}`, burn]))
/** 物の種類だけで決まる燃料 */
const ITEMS: Readonly<Partial<Record<Mycelial, Readonly<Record<string, Burn>>>>> = {
  ender: { ...all('ender_pearl', [1600, 40]), ...all('ender_eye', [3200, 80]) },
  explosive: { ...all('gunpowder', [400, 160]), ...all('tnt', [3200, 160]) },
  frosty: { ...all('ice packed_ice', [400, 40]), ...all('blue_ice', [3600, 40]), ...all('snowball', [400, 5]), ...all('snow_block', [400, 20]), ...all('snow', [500, 2]) },
  halitosis: all('dragon_breath', [12_000, 40]),
  netherstar: all('nether_star', [2400, 4000]),
  death: all('rotten_flesh bone bone_block wither_skeleton_skull', [200, 20]),
  crimed: { ...all('crimson_fungus crimson_roots weeping_vines warped_fungus warped_roots nether_sprouts twisting_vines', [200, 20]), ...all('shroomlight', [200, 40]), ...all('nether_wart_block warped_wart_block', [400, 40]) },
}

/** 本体の食べ物の、満腹度と、隠し満腹度の倍率 */
const FOODS: Readonly<Record<string, readonly [nutrition: number, saturation: number]>> = {
  apple: [4, 0.3], baked_potato: [5, 0.6], beef: [3, 0.3], beetroot: [1, 0.6], beetroot_soup: [6, 0.6], bread: [5, 0.6], carrot: [3, 0.6], chicken: [2, 0.3],
  chorus_fruit: [4, 0.3], cod: [2, 0.1], cooked_beef: [8, 0.8], cooked_chicken: [6, 0.6], cooked_cod: [5, 0.6], cooked_mutton: [6, 0.8], cooked_porkchop: [8, 0.8],
  cooked_rabbit: [5, 0.6], cooked_salmon: [6, 0.8], cookie: [2, 0.1], dried_kelp: [1, 0.3], enchanted_golden_apple: [4, 1.2], golden_apple: [4, 1.2], golden_carrot: [6, 1.2],
  honey_bottle: [6, 0.1], melon_slice: [2, 0.3], mushroom_stew: [6, 0.6], mutton: [2, 0.3], poisonous_potato: [2, 0.3], porkchop: [3, 0.3], potato: [1, 0.3], pufferfish: [1, 0.1],
  pumpkin_pie: [8, 0.3], rabbit: [3, 0.3], rabbit_stew: [10, 0.6], rotten_flesh: [4, 0.1], salmon: [2, 0.1], spider_eye: [2, 0.8], suspicious_stew: [6, 0.6], sweet_berries: [2, 0.1],
  glow_berries: [2, 0.1], tropical_fish: [1, 0.1],
}

/** 薬の効果の、時間の合計と、強さの合計 */
const POTIONS: Readonly<Record<string, readonly [duration: number, amplifier: number]>> = {
  water: [0, 0], mundane: [0, 0], thick: [0, 0], awkward: [0, 0],
  night_vision: [3600, 0], long_night_vision: [9600, 0], invisibility: [3600, 0], long_invisibility: [9600, 0],
  leaping: [3600, 0], long_leaping: [9600, 0], strong_leaping: [1800, 1], fire_resistance: [3600, 0], long_fire_resistance: [9600, 0],
  swiftness: [3600, 0], long_swiftness: [9600, 0], strong_swiftness: [1800, 1], slowness: [1800, 0], long_slowness: [4800, 0], strong_slowness: [400, 3],
  turtle_master: [800, 5], long_turtle_master: [1600, 5], strong_turtle_master: [800, 8], water_breathing: [3600, 0], long_water_breathing: [9600, 0],
  healing: [1, 0], strong_healing: [1, 1], harming: [1, 0], strong_harming: [1, 1], poison: [900, 0], long_poison: [1800, 0], strong_poison: [432, 1],
  regeneration: [900, 0], long_regeneration: [1800, 0], strong_regeneration: [450, 1], strength: [3600, 0], long_strength: [9600, 0], strong_strength: [1800, 1],
  weakness: [1800, 0], long_weakness: [4800, 0], luck: [6000, 0], slow_falling: [1800, 0], long_slow_falling: [4800, 0],
}
const POTION_POWER: Readonly<Record<string, number>> = { 'minecraft:potion': 2, 'minecraft:splash_potion': 2.5, 'minecraft:lingering_potion': 3 }

/** 本体のエンチャントの、希少度の重みと、最大の段 */
const ENCHANTMENTS: Readonly<Record<string, readonly [weight: number, most: number]>> = {
  protection: [10, 4], fire_protection: [5, 4], feather_falling: [5, 4], blast_protection: [2, 4], projectile_protection: [5, 4], respiration: [2, 3], aqua_affinity: [2, 1], thorns: [1, 3],
  depth_strider: [2, 3], frost_walker: [2, 2], binding_curse: [1, 1], soul_speed: [1, 3], swift_sneak: [1, 3], sharpness: [10, 5], smite: [5, 5], bane_of_arthropods: [5, 5], knockback: [5, 2],
  fire_aspect: [2, 2], looting: [2, 3], sweeping: [2, 3], efficiency: [10, 5], silk_touch: [1, 1], unbreaking: [5, 3], fortune: [2, 3], power: [10, 5], punch: [2, 2], flame: [2, 1], infinity: [1, 1],
  luck_of_the_sea: [2, 3], lure: [2, 3], loyalty: [5, 3], impaling: [2, 5], riptide: [2, 3], channeling: [1, 1], multishot: [2, 1], quick_charge: [5, 3], piercing: [10, 4], mending: [2, 1], vanishing_curse: [1, 1],
}

/** 表に持つ燃料（ゲームと全部比べる） */
export const KNOWN_FUELS = { items: ITEMS, foods: FOODS, potions: POTIONS, containers: POTION_POWER, enchantments: ENCHANTMENTS } as const

const compounds = (tag: NbtCompound | null, key: string): NbtCompound[] => {
  const list = tag?.value.get(key)
  return list?.type === 'list' ? list.value.filter((v) => v.type === 'compound') : []
}
const vanilla = <T>(table: Readonly<Record<string, T>>, id: string): T | undefined => (id.startsWith('minecraft:') && Object.hasOwn(table, id.slice(10)) ? table[id.slice(10)] : undefined)

/** 物に付いたエンチャント。なければ空 */
export const enchantmentsOf = ({ id, tag }: IfStack): { readonly id: string; readonly level: number }[] =>
  compounds(tag, id === 'minecraft:enchanted_book' ? 'StoredEnchantments' : 'Enchantments').map((e) => ({ id: nbtString(e, 'id') ?? '', level: nbtNumber(e, 'lvl') ?? 0 }))

function disenchant(s: IfStack): Burn | null {
  const found = enchantmentsOf(s).map((e) => ({ level: e.level, known: vanilla(ENCHANTMENTS, e.id) }))
  if (found.length === 0 || found.some((e) => !e.known)) return null
  const rarity = found.reduce((n, e) => n + 14 - e.known![0], 0)
  return [rarity * 80, Math.trunc(160 * found.reduce((n, e) => n + e.level / e.known![1], 0))]
}

function potion({ id, tag }: IfStack): Burn | null {
  const power = POTION_POWER[id]
  const known = vanilla(POTIONS, nbtString(tag, 'Potion') ?? '')
  return power && known ? [80 + known[0], Math.trunc((1 + known[1]) ** power * 10)] : null
}

/** 爆発の形の番号ごとの倍率。小玉・大玉・星・クリーパー・破裂 */
const SHAPES = [1.01, 1.1, 1.2, 1.5, 1.05]
const length = (tag: NbtCompound, key: string): number => {
  const v = tag.value.get(key)
  return v?.type === 'intArray' ? v.value.length : 0
}

function rocket({ id, tag }: IfStack): Burn | null {
  const fireworks = nbtCompound(tag, 'Fireworks')
  if (id !== 'minecraft:firework_rocket' || !fireworks) return null
  let power = 1
  for (const e of compounds(fireworks, 'Explosions')) {
    power *= SHAPES[nbtNumber(e, 'Type') ?? 0] ?? SHAPES[0]!
    power *= 1 + length(e, 'Colors') / 100
    power *= 1 + length(e, 'FadeColors') / 90
    if (nbtBoolean(e, 'Trail')) power *= 1.6
    if (nbtBoolean(e, 'Flicker')) power *= 1.4
  }
  return [Math.trunc(80 * power), 60 * (nbtNumber(fireworks, 'Flight') ?? 0)]
}

function food(s: IfStack): Burn | null {
  const known = vanilla(FOODS, s.id)
  return known ? [known[0] * 160, Math.trunc(Math.fround(Math.fround(known[1]) * 80))] : null
}

const SPECIAL: Readonly<Partial<Record<Mycelial, (s: IfStack) => Burn | null>>> = {
  furnace: (s) => {
    const ticks = furnaceTicks(s.id)
    return ticks === null ? null : [ticks, 80]
  },
  culinary: food,
  potion,
  disenchantment: disenchant,
  rocket,
  pink: (s) => (s.id.slice(s.id.indexOf(':')).includes('pink') ? [69, 135] : null),
}

/** 液体を使う発電機の、液体と 1 回の量、もう 1 つの物のタグ */
export const WET = {
  magma: { fluid: 'minecraft:lava', amount: 250, tag: 'forge:dusts/redstone' },
  slimey: { fluid: 'minecraft:milk', amount: 250, tag: 'forge:slimeballs' },
  meatallurgic: { fluid: 'industrialforegoing:meat', amount: 250, tag: 'forge:ingots' },
} as const
export const isWet = (type: Mycelial): type is keyof typeof WET => type in WET

/** 燃料 1 個（液体なら 1 回分）の、時間と電気。燃料でないか、分からなければ null */
export function burnOf(type: Mycelial, item: IfStack | undefined, tank: IfFluid | null): Burn | null {
  if (isWet(type)) {
    const { fluid, amount } = WET[type]
    if (tank?.id !== fluid || tank.amount < amount) return null
    if (type === 'magma') return [500, item ? 100 : 50]
    return item ? [400, 200] : null
  }
  return item ? (SPECIAL[type]?.(item) ?? ITEMS[type]?.[item.id] ?? null) : null
}
