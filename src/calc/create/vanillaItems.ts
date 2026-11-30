// 本体（Minecraft）の物の、物の ID で決まる性質（docs/create-throughput.md の TP-FILTER-ATTRIBUTE。#323）。
// 最大の数・最大の耐久・食べ物・ブロックを置く物・装備の場所・燃料・染料の物。
// Minecraft 1.18.2 と 1.21.1 の値を、利用者の PC にある Minecraft の jar で調べ、物の ID の表に書き直したもの（出典は README の「注記」）。
// 1.21.1 の燃料は NeoForge の data map（furnace_fuels）。両方の版にある物は、燃料と装備の場所のほかは同じ値だった。
// 表は本体の物（minecraft:）だけを持つ。Mod の物は分からないので、どの関数も null を返す。

import type { CreateVersion } from './createVersion'

const set = (names: string): ReadonlySet<string> => new Set(names.split(' ').map((n) => `minecraft:${n}`))

/** 最大の数が 1 の物（ほかは 16 の物を除いて 64） */
const STACK_1 = set(
  [
    'acacia_boat acacia_chest_boat axolotl_bucket bamboo_chest_raft bamboo_raft beetroot_soup birch_boat birch_chest_boat black_bed black_shulker_box',
    'blue_bed blue_shulker_box bow brown_bed brown_shulker_box brush bundle cake carrot_on_a_stick chainmail_boots chainmail_chestplate chainmail_helmet',
    'chainmail_leggings cherry_boat cherry_chest_boat chest_minecart cod_bucket command_block_minecart creeper_banner_pattern crossbow cyan_bed',
    'cyan_shulker_box dark_oak_boat dark_oak_chest_boat debug_stick diamond_axe diamond_boots diamond_chestplate diamond_helmet diamond_hoe',
    'diamond_horse_armor diamond_leggings diamond_pickaxe diamond_shovel diamond_sword elytra enchanted_book fishing_rod flint_and_steel',
    'flow_banner_pattern flower_banner_pattern furnace_minecart globe_banner_pattern goat_horn golden_axe golden_boots golden_chestplate golden_helmet',
    'golden_hoe golden_horse_armor golden_leggings golden_pickaxe golden_shovel golden_sword gray_bed gray_shulker_box green_bed green_shulker_box',
    'guster_banner_pattern hopper_minecart iron_axe iron_boots iron_chestplate iron_helmet iron_hoe iron_horse_armor iron_leggings iron_pickaxe iron_shovel',
    'iron_sword jungle_boat jungle_chest_boat knowledge_book lava_bucket leather_boots leather_chestplate leather_helmet leather_horse_armor',
    'leather_leggings light_blue_bed light_blue_shulker_box light_gray_bed light_gray_shulker_box lime_bed lime_shulker_box lingering_potion mace',
    'magenta_bed magenta_shulker_box mangrove_boat mangrove_chest_boat milk_bucket minecart mojang_banner_pattern mushroom_stew music_disc_11 music_disc_13',
    'music_disc_5 music_disc_blocks music_disc_cat music_disc_chirp music_disc_creator music_disc_creator_music_box music_disc_far music_disc_mall',
    'music_disc_mellohi music_disc_otherside music_disc_pigstep music_disc_precipice music_disc_relic music_disc_stal music_disc_strad music_disc_wait',
    'music_disc_ward netherite_axe netherite_boots netherite_chestplate netherite_helmet netherite_hoe netherite_leggings netherite_pickaxe',
    'netherite_shovel netherite_sword oak_boat oak_chest_boat orange_bed orange_shulker_box piglin_banner_pattern pink_bed pink_shulker_box potion',
    'powder_snow_bucket pufferfish_bucket purple_bed purple_shulker_box rabbit_stew red_bed red_shulker_box saddle salmon_bucket shears shield shulker_box',
    'skull_banner_pattern splash_potion spruce_boat spruce_chest_boat spyglass stone_axe stone_hoe stone_pickaxe stone_shovel stone_sword suspicious_stew',
    'tadpole_bucket tnt_minecart totem_of_undying trident tropical_fish_bucket turtle_helmet warped_fungus_on_a_stick water_bucket white_bed',
    'white_shulker_box wolf_armor wooden_axe wooden_hoe wooden_pickaxe wooden_shovel wooden_sword writable_book yellow_bed yellow_shulker_box',
  ].join(' '),
)

/** 最大の数が 16 の物 */
const STACK_16 = set(
  [
    'acacia_hanging_sign acacia_sign armor_stand bamboo_hanging_sign bamboo_sign birch_hanging_sign birch_sign black_banner blue_banner brown_banner bucket',
    'cherry_hanging_sign cherry_sign crimson_hanging_sign crimson_sign cyan_banner dark_oak_hanging_sign dark_oak_sign egg ender_pearl gray_banner',
    'green_banner honey_bottle jungle_hanging_sign jungle_sign light_blue_banner light_gray_banner lime_banner magenta_banner mangrove_hanging_sign',
    'mangrove_sign oak_hanging_sign oak_sign orange_banner pink_banner purple_banner red_banner snowball spruce_hanging_sign spruce_sign',
    'warped_hanging_sign warped_sign white_banner written_book yellow_banner',
  ].join(' '),
)

/** 耐久のある物と、最大の耐久 */
const MAX_DAMAGE: ReadonlyMap<string, number> = new Map(
  (
    [
  [25, 'carrot_on_a_stick'],
  [32, 'golden_axe golden_hoe golden_pickaxe golden_shovel golden_sword'],
  [55, 'leather_helmet'],
  [59, 'wooden_axe wooden_hoe wooden_pickaxe wooden_shovel wooden_sword'],
  [64, 'brush fishing_rod flint_and_steel wolf_armor'],
  [65, 'leather_boots'],
  [75, 'leather_leggings'],
  [77, 'golden_helmet'],
  [80, 'leather_chestplate'],
  [91, 'golden_boots'],
  [100, 'warped_fungus_on_a_stick'],
  [105, 'golden_leggings'],
  [112, 'golden_chestplate'],
  [131, 'stone_axe stone_hoe stone_pickaxe stone_shovel stone_sword'],
  [165, 'chainmail_helmet iron_helmet'],
  [195, 'chainmail_boots iron_boots'],
  [225, 'chainmail_leggings iron_leggings'],
  [238, 'shears'],
  [240, 'chainmail_chestplate iron_chestplate'],
  [250, 'iron_axe iron_hoe iron_pickaxe iron_shovel iron_sword trident'],
  [275, 'turtle_helmet'],
  [336, 'shield'],
  [363, 'diamond_helmet'],
  [384, 'bow'],
  [407, 'netherite_helmet'],
  [429, 'diamond_boots'],
  [432, 'elytra'],
  [465, 'crossbow'],
  [481, 'netherite_boots'],
  [495, 'diamond_leggings'],
  [500, 'mace'],
  [528, 'diamond_chestplate'],
  [555, 'netherite_leggings'],
  [592, 'netherite_chestplate'],
  [1561, 'diamond_axe diamond_hoe diamond_pickaxe diamond_shovel diamond_sword'],
  [2031, 'netherite_axe netherite_hoe netherite_pickaxe netherite_shovel netherite_sword'],
    ] as const
  ).flatMap(([n, names]) => names.split(' ').map((id) => [`minecraft:${id}`, n] as const)),
)

/** 食べ物（1.18.2 は FoodProperties、1.21.1 は minecraft:food を持つ物） */
const FOOD = set(
  [
    'apple baked_potato beef beetroot beetroot_soup bread carrot chicken chorus_fruit cod cooked_beef cooked_chicken cooked_cod cooked_mutton',
    'cooked_porkchop cooked_rabbit cooked_salmon cookie dried_kelp enchanted_golden_apple glow_berries golden_apple golden_carrot honey_bottle melon_slice',
    'mushroom_stew mutton ominous_bottle poisonous_potato porkchop potato pufferfish pumpkin_pie rabbit rabbit_stew rotten_flesh salmon spider_eye',
    'suspicious_stew sweet_berries tropical_fish',
  ].join(' '),
)

/** ブロックを置く物（BlockItem）でない物。ほかの本体の物は、ブロックを置く物 */
const NOT_BLOCK_ITEM = set(
  [
    'acacia_boat acacia_chest_boat allay_spawn_egg amethyst_shard angler_pottery_sherd apple archer_pottery_sherd armadillo_scute armadillo_spawn_egg',
    'armor_stand arms_up_pottery_sherd arrow axolotl_bucket axolotl_spawn_egg baked_potato bamboo_chest_raft bamboo_raft bat_spawn_egg bee_spawn_egg beef',
    'beetroot beetroot_soup birch_boat birch_chest_boat black_dye blade_pottery_sherd blaze_powder blaze_rod blaze_spawn_egg blue_dye bogged_spawn_egg',
    'bolt_armor_trim_smithing_template bone bone_meal book bow bowl bread breeze_rod breeze_spawn_egg brewer_pottery_sherd brick brown_dye brush bucket',
    'bundle burn_pottery_sherd camel_spawn_egg carrot_on_a_stick cat_spawn_egg cave_spider_spawn_egg chainmail_boots chainmail_chestplate chainmail_helmet',
    'chainmail_leggings charcoal cherry_boat cherry_chest_boat chest_minecart chicken chicken_spawn_egg chorus_fruit clay_ball clock coal',
    'coast_armor_trim_smithing_template cod cod_bucket cod_spawn_egg command_block_minecart compass cooked_beef cooked_chicken cooked_cod cooked_mutton',
    'cooked_porkchop cooked_rabbit cooked_salmon cookie copper_ingot cow_spawn_egg creeper_banner_pattern creeper_spawn_egg crossbow cyan_dye',
    'danger_pottery_sherd dark_oak_boat dark_oak_chest_boat debug_stick diamond diamond_axe diamond_boots diamond_chestplate diamond_helmet diamond_hoe',
    'diamond_horse_armor diamond_leggings diamond_pickaxe diamond_shovel diamond_sword disc_fragment_5 dolphin_spawn_egg donkey_spawn_egg dragon_breath',
    'dried_kelp drowned_spawn_egg dune_armor_trim_smithing_template echo_shard egg elder_guardian_spawn_egg elytra emerald enchanted_book',
    'enchanted_golden_apple end_crystal ender_dragon_spawn_egg ender_eye ender_pearl enderman_spawn_egg endermite_spawn_egg evoker_spawn_egg',
    'experience_bottle explorer_pottery_sherd eye_armor_trim_smithing_template feather fermented_spider_eye filled_map fire_charge firework_rocket',
    'firework_star fishing_rod flint flint_and_steel flow_armor_trim_smithing_template flow_banner_pattern flow_pottery_sherd flower_banner_pattern',
    'fox_spawn_egg friend_pottery_sherd frog_spawn_egg furnace_minecart ghast_spawn_egg ghast_tear glass_bottle glistering_melon_slice globe_banner_pattern',
    'glow_ink_sac glow_item_frame glow_squid_spawn_egg glowstone_dust goat_horn goat_spawn_egg gold_ingot gold_nugget golden_apple golden_axe golden_boots',
    'golden_carrot golden_chestplate golden_helmet golden_hoe golden_horse_armor golden_leggings golden_pickaxe golden_shovel golden_sword gray_dye',
    'green_dye guardian_spawn_egg gunpowder guster_banner_pattern guster_pottery_sherd heart_of_the_sea heart_pottery_sherd heartbreak_pottery_sherd',
    'hoglin_spawn_egg honey_bottle honeycomb hopper_minecart horse_spawn_egg host_armor_trim_smithing_template howl_pottery_sherd husk_spawn_egg ink_sac',
    'iron_axe iron_boots iron_chestplate iron_golem_spawn_egg iron_helmet iron_hoe iron_horse_armor iron_ingot iron_leggings iron_nugget iron_pickaxe',
    'iron_shovel iron_sword item_frame jungle_boat jungle_chest_boat knowledge_book lapis_lazuli lava_bucket lead leather leather_boots leather_chestplate',
    'leather_helmet leather_horse_armor leather_leggings light_blue_dye light_gray_dye lime_dye lingering_potion llama_spawn_egg mace magenta_dye',
    'magma_cream magma_cube_spawn_egg mangrove_boat mangrove_chest_boat map melon_slice milk_bucket minecart miner_pottery_sherd mojang_banner_pattern',
    'mooshroom_spawn_egg mourner_pottery_sherd mule_spawn_egg mushroom_stew music_disc_11 music_disc_13 music_disc_5 music_disc_blocks music_disc_cat',
    'music_disc_chirp music_disc_creator music_disc_creator_music_box music_disc_far music_disc_mall music_disc_mellohi music_disc_otherside',
    'music_disc_pigstep music_disc_precipice music_disc_relic music_disc_stal music_disc_strad music_disc_wait music_disc_ward mutton name_tag',
    'nautilus_shell nether_brick nether_star netherite_axe netherite_boots netherite_chestplate netherite_helmet netherite_hoe netherite_ingot',
    'netherite_leggings netherite_pickaxe netherite_scrap netherite_shovel netherite_sword netherite_upgrade_smithing_template oak_boat oak_chest_boat',
    'ocelot_spawn_egg ominous_bottle ominous_trial_key orange_dye painting panda_spawn_egg paper parrot_spawn_egg phantom_membrane phantom_spawn_egg',
    'pig_spawn_egg piglin_banner_pattern piglin_brute_spawn_egg piglin_spawn_egg pillager_spawn_egg pink_dye plenty_pottery_sherd poisonous_potato',
    'polar_bear_spawn_egg popped_chorus_fruit porkchop potion prismarine_crystals prismarine_shard prize_pottery_sherd pufferfish pufferfish_bucket',
    'pufferfish_spawn_egg pumpkin_pie purple_dye quartz rabbit rabbit_foot rabbit_hide rabbit_spawn_egg rabbit_stew raiser_armor_trim_smithing_template',
    'ravager_spawn_egg raw_copper raw_gold raw_iron recovery_compass red_dye rib_armor_trim_smithing_template rotten_flesh saddle salmon salmon_bucket',
    'salmon_spawn_egg scrape_pottery_sherd scute sentry_armor_trim_smithing_template shaper_armor_trim_smithing_template sheaf_pottery_sherd shears',
    'sheep_spawn_egg shelter_pottery_sherd shield shulker_shell shulker_spawn_egg silence_armor_trim_smithing_template silverfish_spawn_egg',
    'skeleton_horse_spawn_egg skeleton_spawn_egg skull_banner_pattern skull_pottery_sherd slime_ball slime_spawn_egg sniffer_spawn_egg snort_pottery_sherd',
    'snout_armor_trim_smithing_template snow_golem_spawn_egg snowball spectral_arrow spider_eye spider_spawn_egg spire_armor_trim_smithing_template',
    'splash_potion spruce_boat spruce_chest_boat spyglass squid_spawn_egg stick stone_axe stone_hoe stone_pickaxe stone_shovel stone_sword stray_spawn_egg',
    'strider_spawn_egg sugar suspicious_stew tadpole_bucket tadpole_spawn_egg tide_armor_trim_smithing_template tipped_arrow tnt_minecart totem_of_undying',
    'trader_llama_spawn_egg trial_key trident tropical_fish tropical_fish_bucket tropical_fish_spawn_egg turtle_helmet turtle_scute turtle_spawn_egg',
    'vex_armor_trim_smithing_template vex_spawn_egg villager_spawn_egg vindicator_spawn_egg wandering_trader_spawn_egg ward_armor_trim_smithing_template',
    'warden_spawn_egg warped_fungus_on_a_stick water_bucket wayfinder_armor_trim_smithing_template wheat white_dye wild_armor_trim_smithing_template',
    'wind_charge witch_spawn_egg wither_skeleton_spawn_egg wither_spawn_egg wolf_armor wolf_spawn_egg wooden_axe wooden_hoe wooden_pickaxe wooden_shovel',
    'wooden_sword writable_book written_book yellow_dye zoglin_spawn_egg zombie_horse_spawn_egg zombie_spawn_egg zombie_villager_spawn_egg',
    'zombified_piglin_spawn_egg',
  ].join(' '),
)

/** 装備の場所が手でない物（1.18.2 の LivingEntity.getEquipmentSlotForItem、1.21.1 の Equipable.get） */
const EQUIPABLE = set(
  [
    'carved_pumpkin chainmail_boots chainmail_chestplate chainmail_helmet chainmail_leggings creeper_head diamond_boots diamond_chestplate diamond_helmet',
    'diamond_leggings dragon_head elytra golden_boots golden_chestplate golden_helmet golden_leggings iron_boots iron_chestplate iron_helmet iron_leggings',
    'leather_boots leather_chestplate leather_helmet leather_leggings netherite_boots netherite_chestplate netherite_helmet netherite_leggings piglin_head',
    'player_head skeleton_skull turtle_helmet wither_skeleton_skull wolf_armor zombie_head',
  ].join(' '),
)

/** 1.21.1 だけ、装備の場所が手でない物（体。絨毯はラマ、馬鎧は馬） */
const EQUIPABLE_1_21 = set(
  [
    'black_carpet blue_carpet brown_carpet cyan_carpet diamond_horse_armor golden_horse_armor gray_carpet green_carpet iron_horse_armor leather_horse_armor',
    'light_blue_carpet light_gray_carpet lime_carpet magenta_carpet orange_carpet pink_carpet purple_carpet red_carpet white_carpet yellow_carpet',
  ].join(' '),
)

/** 燃料の物と、燃料のタグ（タグの物は minecraft:non_flammable_wood に入るものを除く） */
const FUEL: Readonly<Record<CreateVersion, { readonly items: ReadonlySet<string>; readonly tags: readonly string[] }>> = {
  '0.5.1': {
    items: set(
      [
        'acacia_fence acacia_fence_gate azalea bamboo barrel birch_fence birch_fence_gate blaze_rod bookshelf bow bowl cartography_table charcoal chest coal',
        'coal_block composter crafting_table crossbow dark_oak_fence dark_oak_fence_gate daylight_detector dead_bush dried_kelp_block fishing_rod',
        'fletching_table flowering_azalea jukebox jungle_fence jungle_fence_gate ladder lava_bucket lectern loom note_block oak_fence oak_fence_gate',
        'scaffolding smithing_table spruce_fence spruce_fence_gate stick trapped_chest wooden_axe wooden_hoe wooden_pickaxe wooden_shovel wooden_sword',
      ].join(' '),
    ),
    tags: 'banners boats carpets logs planks saplings signs wooden_buttons wooden_doors wooden_pressure_plates wooden_slabs wooden_stairs wooden_trapdoors wool'.split(' ').map((t) => `minecraft:${t}`),
  },
  '6.0': {
    items: set(
      [
        'azalea bamboo bamboo_mosaic bamboo_mosaic_slab bamboo_mosaic_stairs barrel blaze_rod bookshelf bow bowl cartography_table charcoal chest',
        'chiseled_bookshelf coal coal_block composter crafting_table crossbow daylight_detector dead_bush dried_kelp_block fishing_rod fletching_table',
        'flowering_azalea jukebox ladder lava_bucket lectern loom mangrove_roots note_block scaffolding smithing_table stick trapped_chest wooden_axe',
        'wooden_hoe wooden_pickaxe wooden_shovel wooden_sword',
      ].join(' '),
    ),
    tags: 'bamboo_blocks banners boats fence_gates hanging_signs logs planks saplings signs wooden_buttons wooden_doors wooden_fences wooden_pressure_plates wooden_slabs wooden_stairs wooden_trapdoors wool wool_carpets'
      .split(' ')
      .map((t) => `minecraft:${t}`),
  },
}

/** 燃料にならない木のタグ */
export const NON_FLAMMABLE_WOOD = 'minecraft:non_flammable_wood'

/** 染料の色（DyeColor の番号の順） */
export const DYE_COLORS = [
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
] as const
export type DyeColor = (typeof DYE_COLORS)[number]

const isVanilla = (id: string): boolean => id.startsWith('minecraft:')

/** 最大の数。Mod の物は null */
export function maxStackSize(id: string): number | null {
  if (!isVanilla(id)) return null
  return STACK_1.has(id) ? 1 : STACK_16.has(id) ? 16 : 64
}

/** 最大の耐久（耐久のない物は 0）。Mod の物は null */
export function maxDamage(id: string): number | null {
  if (!isVanilla(id)) return null
  return MAX_DAMAGE.get(id) ?? 0
}

/** 食べ物か。Mod の物は null */
export function isFood(id: string): boolean | null {
  return isVanilla(id) ? FOOD.has(id) : null
}

/** ブロックを置く物（BlockItem）か。Mod の物は null */
export function isBlockItem(id: string): boolean | null {
  return isVanilla(id) ? !NOT_BLOCK_ITEM.has(id) : null
}

/** 装備の場所が手でないか。Mod の物は null */
export function isEquipable(id: string, version: CreateVersion): boolean | null {
  if (!isVanilla(id)) return null
  return EQUIPABLE.has(id) || (version === '6.0' && EQUIPABLE_1_21.has(id))
}

/** 燃料の表にある物か（タグは fuelTags）。Mod の物は null */
export function isFuelItem(id: string, version: CreateVersion): boolean | null {
  return isVanilla(id) ? FUEL[version].items.has(id) : null
}

/** 燃料のタグ */
export function fuelTags(version: CreateVersion): readonly string[] {
  return FUEL[version].tags
}

/** 染料の物（DyeItem）の色。染料の物でない本体の物は null、Mod の物は undefined（分からない） */
export function dyeItemColor(id: string): DyeColor | null | undefined {
  if (!isVanilla(id)) return undefined
  return DYE_COLORS.find((c) => id === `minecraft:${c}_dye`) ?? null
}

/** 本体のシュルカーボックス（ShulkerBoxBlock を置く物）か。Mod の物は null */
export function isShulkerBox(id: string): boolean | null {
  if (!isVanilla(id)) return null
  return id === 'minecraft:shulker_box' || DYE_COLORS.some((c) => id === `minecraft:${c}_shulker_box`)
}
