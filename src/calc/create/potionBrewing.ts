// ミキサーの醸造（docs/create-throughput.md の TP-BREWING-*。#308）。
// Create はミキサーで、ベイスンの薬の液体（1 バケツ）に材料を1つ混ぜて、別の薬の液体（1 バケツ）にする（`PotionMixingRecipes`）。
// 組み合わせは Minecraft のコード（`PotionBrewing`）にあり、データのファイルにないので、ここに事実の表として書く。
// 表は、利用者の PC にある Minecraft 1.18.2（0.5.1）・1.21.1（6.0）の jar のクラスファイルから読み取ったもの（出典は README の「注記」）。
// 薬と材料の ID の `minecraft:` は省いて書く。表の1行は「元の薬 材料 できる薬」。

import type { CreateVersion } from './createVersion'
import { BOTTLE_TYPES, potionFluidVariant, type BottleType } from './itemVariant'

/** 薬の組み合わせ（`PotionBrewing.bootStrap`。Minecraft 1.18.2） */
const MIXES_1_18: readonly string[] = [
  'water glistering_melon_slice mundane', 'water ghast_tear mundane', 'water rabbit_foot mundane',
  'water blaze_powder mundane', 'water spider_eye mundane', 'water sugar mundane',
  'water magma_cream mundane', 'water glowstone_dust thick', 'water redstone mundane',
  'water nether_wart awkward', 'awkward golden_carrot night_vision', 'night_vision redstone long_night_vision',
  'night_vision fermented_spider_eye invisibility', 'long_night_vision fermented_spider_eye long_invisibility', 'invisibility redstone long_invisibility',
  'awkward magma_cream fire_resistance', 'fire_resistance redstone long_fire_resistance', 'awkward rabbit_foot leaping',
  'leaping redstone long_leaping', 'leaping glowstone_dust strong_leaping', 'leaping fermented_spider_eye slowness',
  'long_leaping fermented_spider_eye long_slowness', 'slowness redstone long_slowness', 'slowness glowstone_dust strong_slowness',
  'awkward turtle_helmet turtle_master', 'turtle_master redstone long_turtle_master', 'turtle_master glowstone_dust strong_turtle_master',
  'swiftness fermented_spider_eye slowness', 'long_swiftness fermented_spider_eye long_slowness', 'awkward sugar swiftness',
  'swiftness redstone long_swiftness', 'swiftness glowstone_dust strong_swiftness', 'awkward pufferfish water_breathing',
  'water_breathing redstone long_water_breathing', 'awkward glistering_melon_slice healing', 'healing glowstone_dust strong_healing',
  'healing fermented_spider_eye harming', 'strong_healing fermented_spider_eye strong_harming', 'harming glowstone_dust strong_harming',
  'poison fermented_spider_eye harming', 'long_poison fermented_spider_eye harming', 'strong_poison fermented_spider_eye strong_harming',
  'awkward spider_eye poison', 'poison redstone long_poison', 'poison glowstone_dust strong_poison',
  'awkward ghast_tear regeneration', 'regeneration redstone long_regeneration', 'regeneration glowstone_dust strong_regeneration',
  'awkward blaze_powder strength', 'strength redstone long_strength', 'strength glowstone_dust strong_strength',
  'water fermented_spider_eye weakness', 'weakness redstone long_weakness', 'awkward phantom_membrane slow_falling',
  'slow_falling redstone long_slow_falling',
]

/** 薬の組み合わせ（`PotionBrewing.addVanillaMixes`。Minecraft 1.21.1。`addStartMix` は「水 → 平凡」と「奇妙 → その薬」の2行にした） */
const MIXES_1_21: readonly string[] = [
  'water glowstone_dust thick', 'water redstone mundane', 'water nether_wart awkward',
  'water breeze_rod mundane', 'awkward breeze_rod wind_charged', 'water slime_block mundane',
  'awkward slime_block oozing', 'water stone mundane', 'awkward stone infested',
  'water cobweb mundane', 'awkward cobweb weaving', 'awkward golden_carrot night_vision',
  'night_vision redstone long_night_vision', 'night_vision fermented_spider_eye invisibility', 'long_night_vision fermented_spider_eye long_invisibility',
  'invisibility redstone long_invisibility', 'water magma_cream mundane', 'awkward magma_cream fire_resistance',
  'fire_resistance redstone long_fire_resistance', 'water rabbit_foot mundane', 'awkward rabbit_foot leaping',
  'leaping redstone long_leaping', 'leaping glowstone_dust strong_leaping', 'leaping fermented_spider_eye slowness',
  'long_leaping fermented_spider_eye long_slowness', 'slowness redstone long_slowness', 'slowness glowstone_dust strong_slowness',
  'awkward turtle_helmet turtle_master', 'turtle_master redstone long_turtle_master', 'turtle_master glowstone_dust strong_turtle_master',
  'swiftness fermented_spider_eye slowness', 'long_swiftness fermented_spider_eye long_slowness', 'water sugar mundane',
  'awkward sugar swiftness', 'swiftness redstone long_swiftness', 'swiftness glowstone_dust strong_swiftness',
  'awkward pufferfish water_breathing', 'water_breathing redstone long_water_breathing', 'water glistering_melon_slice mundane',
  'awkward glistering_melon_slice healing', 'healing glowstone_dust strong_healing', 'healing fermented_spider_eye harming',
  'strong_healing fermented_spider_eye strong_harming', 'harming glowstone_dust strong_harming', 'poison fermented_spider_eye harming',
  'long_poison fermented_spider_eye harming', 'strong_poison fermented_spider_eye strong_harming', 'water spider_eye mundane',
  'awkward spider_eye poison', 'poison redstone long_poison', 'poison glowstone_dust strong_poison',
  'water ghast_tear mundane', 'awkward ghast_tear regeneration', 'regeneration redstone long_regeneration',
  'regeneration glowstone_dust strong_regeneration', 'water blaze_powder mundane', 'awkward blaze_powder strength',
  'strength redstone long_strength', 'strength glowstone_dust strong_strength', 'water fermented_spider_eye weakness',
  'weakness redstone long_weakness', 'awkward phantom_membrane slow_falling', 'slow_falling redstone long_slow_falling',
]

/** 薬の一覧（`Potions` の登録の順。空の `empty` は入れ物を変える組み合わせに使わないので除く）。Minecraft 1.18.2 */
const POTIONS_1_18: readonly string[] = [
  'water', 'mundane', 'thick', 'awkward', 'night_vision', 'long_night_vision',
  'invisibility', 'long_invisibility', 'leaping', 'long_leaping', 'strong_leaping', 'fire_resistance',
  'long_fire_resistance', 'swiftness', 'long_swiftness', 'strong_swiftness', 'slowness', 'long_slowness',
  'strong_slowness', 'turtle_master', 'long_turtle_master', 'strong_turtle_master', 'water_breathing', 'long_water_breathing',
  'healing', 'strong_healing', 'harming', 'strong_harming', 'poison', 'long_poison',
  'strong_poison', 'regeneration', 'long_regeneration', 'strong_regeneration', 'strength', 'long_strength',
  'strong_strength', 'weakness', 'long_weakness', 'luck', 'slow_falling', 'long_slow_falling',
]

/** 薬の一覧。Minecraft 1.21.1 */
const POTIONS_1_21: readonly string[] = [
  'water', 'mundane', 'thick', 'awkward', 'night_vision', 'long_night_vision',
  'invisibility', 'long_invisibility', 'leaping', 'long_leaping', 'strong_leaping', 'fire_resistance',
  'long_fire_resistance', 'swiftness', 'long_swiftness', 'strong_swiftness', 'slowness', 'long_slowness',
  'strong_slowness', 'turtle_master', 'long_turtle_master', 'strong_turtle_master', 'water_breathing', 'long_water_breathing',
  'healing', 'strong_healing', 'harming', 'strong_harming', 'poison', 'long_poison',
  'strong_poison', 'regeneration', 'long_regeneration', 'strong_regeneration', 'strength', 'long_strength',
  'strong_strength', 'weakness', 'long_weakness', 'luck', 'slow_falling', 'long_slow_falling',
  'wind_charged', 'weaving', 'oozing', 'infested',
]

/** 入れ物を変える組み合わせ（`addContainerRecipe`）：元の瓶の種類、材料、できる瓶の種類。1.18.2・1.21.1 で同じ */
const CONTAINER_MIXES: readonly (readonly [BottleType, string, BottleType])[] = [
  ['regular', 'minecraft:gunpowder', 'splash'],
  ['splash', 'minecraft:dragon_breath', 'lingering'],
]

/** 醸造の液体（ID と、薬なら区別） */
export interface BrewingFluid {
  readonly fluid: string
  readonly variant?: string
}

/** 醸造の組み合わせ1つ */
export interface BrewingMix {
  readonly from: BrewingFluid
  readonly ingredient: string
  readonly to: BrewingFluid
}

const MC = 'minecraft:'
/** 水（`Potions.WATER`）の飲む瓶は、薬の液体でなく水になる（`PotionFluidHandler.getFluidFromPotion`） */
const WATER_POTION = 'minecraft:water'

/** 薬と瓶の種類の液体 */
export function potionFluid(potion: string, bottle: BottleType): BrewingFluid {
  if (potion === WATER_POTION && bottle === 'regular') return { fluid: WATER_POTION }
  return { fluid: 'create:potion', variant: potionFluidVariant(potion, bottle) }
}

function sameFluid(a: BrewingFluid, b: BrewingFluid): boolean {
  return a.fluid === b.fluid && a.variant === b.variant
}

/**
 * 版ごとの、醸造の組み合わせの全部。`PotionMixingRecipes.createRecipes` と同じ順（ミキサーはこの順に探す。TP-BREWING-MIX）：
 * 瓶の種類（飲む瓶・スプラッシュ・残留）ごとに薬の組み合わせを並べ、そのあとに、入れ物を変える組み合わせ × 薬
 */
function allMixes(version: CreateVersion): BrewingMix[] {
  const mixes = version === '0.5.1' ? MIXES_1_18 : MIXES_1_21
  const potions = version === '0.5.1' ? POTIONS_1_18 : POTIONS_1_21
  const list: BrewingMix[] = []
  for (const bottle of BOTTLE_TYPES) {
    for (const line of mixes) {
      const [from, ingredient, to] = line.split(' ') as [string, string, string]
      list.push({ from: potionFluid(MC + from, bottle), ingredient: MC + ingredient, to: potionFluid(MC + to, bottle) })
    }
  }
  for (const [from, ingredient, to] of CONTAINER_MIXES) {
    for (const potion of potions) list.push({ from: potionFluid(MC + potion, from), ingredient, to: potionFluid(MC + potion, to) })
  }
  return list
}

const CACHE = new Map<CreateVersion, BrewingMix[]>()

function mixesOf(version: CreateVersion): BrewingMix[] {
  let mixes = CACHE.get(version)
  if (!mixes) {
    mixes = allMixes(version)
    CACHE.set(version, mixes)
  }
  return mixes
}

/** ベイスンの液体 fluid と材料 ingredient で醸造したときの組み合わせ（TP-BREWING-MIX）。なければ null */
export function brewingMix(fluid: BrewingFluid, ingredient: string, version: CreateVersion): BrewingMix | null {
  return brewingMixOf([fluid], ingredient, version)
}

/**
 * ベイスンの液体 fluids のどれかと材料 ingredient で醸造したときの組み合わせ（TP-BREWING-MIX）。2つ以上の液体で醸造できれば、
 * ミキサーが探す順（`PotionMixingRecipes` の並び）で最初のもの。なければ null
 */
export function brewingMixOf(fluids: readonly BrewingFluid[], ingredient: string, version: CreateVersion): BrewingMix | null {
  return mixesOf(version).find((m) => m.ingredient === ingredient && fluids.some((f) => sameFluid(m.from, f))) ?? null
}

/** 醸造の元になる液体か（水と Create の薬の液体。Mod が足した組み合わせも、この液体から作る） */
export function isBrewingFluid(fluid: BrewingFluid): boolean {
  return fluid.fluid === WATER_POTION || fluid.fluid === 'create:potion'
}
