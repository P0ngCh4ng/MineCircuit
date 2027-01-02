// GregTech の液体の温度・気体・酸の表（docs/gregtech.md「液体のパイプ」。GT-PIPE-FIT）。
// 数値は GregTech CEu Modern 7.5.3（LGPL-3.0）のゲームに聞いて書き出した（README の注記）。

const names = (text: string): readonly string[] => text.trim().split(/\s+/)

const GASES: ReadonlySet<string> = new Set(names(`
  air ammonia ammonium_formate argon arsenic butadiene butane butene carbon_dioxide carbon_monoxide chlorine chloromethane coal_gas cumene depleted_uranium_hexafluoride
  deuterium dimethylamine dimethyldichlorosilane dinitrogen_tetroxide ender_air enriched_uranium_hexafluoride ethane ethylene fluorine helium helium_3
  hydro_cracked_butadiene hydro_cracked_butane hydro_cracked_butene hydro_cracked_ethane hydro_cracked_ethylene hydro_cracked_propane hydro_cracked_propene hydrogen
  hydrogen_cyanide hydrogen_sulfide krypton lightly_hydro_cracked_gas lightly_steam_cracked_gas methane monochloramine natural_gas neon nether_air nitric_oxide
  nitrobenzene nitrogen nitrogen_dioxide nitrosyl_chloride nitrous_oxide oxygen propane propene radon refinery_gas severely_hydro_cracked_gas severely_steam_cracked_gas
  steam steam_cracked_butadiene steam_cracked_butane steam_cracked_butene steam_cracked_ethane steam_cracked_ethylene steam_cracked_propane steam_cracked_propene
  sulfur_dioxide sulfur_trioxide sulfuric_gas tetrafluoroethylene tritium uranium_hexafluoride vinyl_chloride wood_gas xenon
`))

const ACIDS: ReadonlySet<string> = new Set(names(`
  acetic_acid acidic_enriched_naquadah_solution acidic_naquadria_solution acidic_osmium_solution aqua_regia bromine diluted_hydrochloric_acid diluted_sulfuric_acid
  fluoroantimonic_acid formic_acid hydrochloric_acid hydrofluoric_acid hypochlorous_acid indium_concentrate nitration_mixture nitric_acid phosphoric_acid phthalic_acid
  sulfuric_acid sulfuric_copper_solution sulfuric_nickel_solution
`))

/** 温度（K）→ 液体。ここにないものは 293 */
export const HEAT: ReadonlyMap<string, number> = new Map(
  Object.entries({
    4: `liquid_helium`,
    36: `liquid_ender_air`,
    58: `liquid_nether_air`,
    85: `liquid_oxygen`,
    97: `liquid_air`,
    273: `ice`,
    286: `concrete`,
    300: `fermented_biomass potion uu_matter`,
    303: `gallium`,
    337: `potassium`,
    350: `indium_gallium_phosphide`,
    373: `polyvinyl_chloride steam`,
    400: `epoxy rubber`,
    408: `polyethylene`,
    430: `indium`,
    454: `lithium`,
    493: `polycaprolactam`,
    500: `glowstone polyphenylene_sulfide redstone`,
    505: `tin`,
    544: `soldering_alloy`,
    545: `bismuth`,
    600: `lead polytetrafluoroethylene reinforced_epoxy_resin`,
    660: `battery_alloy`,
    693: `zinc`,
    775: `cracked_bauxite_slurry hydro_cracked_butadiene hydro_cracked_butane hydro_cracked_butene hydro_cracked_ethane hydro_cracked_ethylene hydro_cracked_propane hydro_cracked_propene lightly_hydro_cracked_gas lightly_hydro_cracked_heavy_fuel lightly_hydro_cracked_light_fuel lightly_hydro_cracked_naphtha lightly_steam_cracked_gas lightly_steam_cracked_heavy_fuel lightly_steam_cracked_light_fuel lightly_steam_cracked_naphtha severely_hydro_cracked_gas severely_hydro_cracked_heavy_fuel severely_hydro_cracked_light_fuel severely_hydro_cracked_naphtha severely_steam_cracked_gas severely_steam_cracked_heavy_fuel severely_steam_cracked_light_fuel severely_steam_cracked_naphtha steam_cracked_butadiene steam_cracked_butane steam_cracked_butene steam_cracked_ethane steam_cracked_ethylene steam_cracked_propane steam_cracked_propene`,
    887: `arsenic`,
    900: `silicone_rubber`,
    904: `antimony`,
    913: `plutonium plutonium_241`,
    923: `magnesium`,
    929: `magnalium`,
    933: `aluminium`,
    1000: `styrene_butadiene_rubber`,
    1012: `indium_tin_barium_titanium_cuprate`,
    1036: `bismuth_bronze`,
    1068: `cerium`,
    1075: `mercury_barium_calcium_cuprate`,
    1084: `potin`,
    1099: `europium`,
    1100: `molten_bismuth_bronze`,
    1103: `magnesium_diboride`,
    1128: `rhodium_sulfate`,
    1160: `brass`,
    1193: `lanthanum`,
    1200: `darmstadtium glass molten_gallium_arsenide molten_manganese_phosphide polyvinyl_butyral wax`,
    1202: `cobalt_brass`,
    1235: `silver`,
    1258: `sterling_silver tin_alloy`,
    1285: `electrum`,
    1297: `neodymium`,
    1328: `black_bronze`,
    1337: `gold`,
    1341: `rose_gold`,
    1345: `samarium`,
    1347: `samarium_iron_arsenic_oxide`,
    1357: `bronze`,
    1358: `annealed_copper copper`,
    1368: `manganese_phosphide`,
    1400: `blue_alloy red_alloy`,
    1405: `uranium uranium_235`,
    1410: `nickel_zinc_ferrite`,
    1449: `americium`,
    1450: `polybenzimidazole`,
    1453: `molten_vanadium_steel`,
    1500: `damascus_steel`,
    1511: `gallium_arsenide`,
    1519: `manganese`,
    1542: `cupronickel`,
    1560: `beryllium`,
    1600: `molten_rose_gold`,
    1700: `molten_stainless_steel molten_sterling_silver`,
    1708: `kanthal`,
    1711: `hsla_steel molten_hsla_steel`,
    1712: `vanadium_gallium`,
    1728: `nickel`,
    1758: `black_steel molten_black_steel`,
    1768: `cobalt`,
    1799: `yttrium yttrium_barium_cuprate`,
    1800: `molten_kanthal`,
    1811: `iron`,
    1813: `blue_steel molten_blue_steel molten_red_steel red_steel`,
    1818: `nichrome`,
    1828: `palladium`,
    1882: `uranium_triplatinum`,
    1916: `invar`,
    1921: `borosilicate_glass`,
    1925: `lutetium`,
    1941: `titanium`,
    1980: `ultimet`,
    2000: `molten_black_bronze`,
    2011: `stainless_steel wrought_iron`,
    2023: `thorium`,
    2041: `platinum`,
    2046: `steel`,
    2073: `vanadium_steel`,
    2180: `chromium`,
    2183: `vanadium`,
    2237: `rhodium`,
    2273: `silicon`,
    2300: `molten_molybdenum_disilicide molybdenum_disilicide`,
    2345: `niobium_titanium`,
    2500: `molten_magnesium_diboride`,
    2607: `ruthenium`,
    2700: `molten_nichrome molten_ultimet`,
    2719: `iridium`,
    2750: `niobium`,
    2846: `molten_niobium_nitride niobium_nitride`,
    2896: `molybdenum`,
    3000: `molten_rtm_alloy molten_tungsten_steel rtm_alloy tungsten_steel`,
    3012: `osmiridium`,
    3058: `molten_tungsten_carbide tungsten_carbide`,
    3290: `tantalum`,
    3300: `molten_mercury_barium_calcium_cuprate`,
    3306: `osmium`,
    3410: `uranium_rhodium_dinaquadide`,
    3430: `molten_titanium_carbide titanium_carbide`,
    3652: `incoloy_ma_956 molten_incoloy_ma_956`,
    3693: `molten_zeron_100 zeron_100`,
    3695: `tungsten`,
    3790: `molten_stellite_100 stellite_100`,
    3800: `hastelloy_c_276 molten_hastelloy_c_276 molten_titanium_tungsten_carbide titanium_tungsten_carbide`,
    3850: `molten_watertight_steel watertight_steel`,
    4000: `blaze maraging_steel_300 molten_maraging_steel_300`,
    4120: `molten_tantalum_carbide tantalum_carbide`,
    4200: `hastelloy_x hssg molten_hastelloy_x molten_hssg`,
    4400: `molten_uranium_triplatinum`,
    4500: `molten_niobium_titanium molten_osmiridium molten_rhodium_plated_palladium molten_ruridit molten_vanadium_gallium molten_yttrium_barium_cuprate rhodium_plated_palladium ruridit`,
    4600: `carbon`,
    5000: `hsse hsss molten_hsse molten_hsss naquadah`,
    5200: `molten_samarium_iron_arsenic_oxide`,
    5930: `enriched_naquadah_trinium_europium_duranide`,
    6000: `molten_indium_tin_barium_titanium_cuprate`,
    7000: `enriched_naquadah`,
    7200: `molten_naquadah_alloy naquadah_alloy trinium`,
    7500: `duranium`,
    9000: `molten_uranium_rhodium_dinaquadide naquadria`,
    9900: `molten_enriched_naquadah_trinium_europium_duranide`,
    10293: `argon_plasma helium_plasma nitrogen_plasma oxygen_plasma`,
    10505: `tin_plasma`,
    10800: `molten_ruthenium_trinium_americium_neutronate`,
    11449: `americium_plasma`,
    11728: `nickel_plasma`,
    11811: `iron_plasma`,
    23691: `ruthenium_trinium_americium_neutronate`,
    25000: `tritanium`,
    100000: `neutronium`,
  }).flatMap(([t, list]) => names(list).map((name) => [name, Number(t)] as const)),
)

export interface FluidNature {
  readonly temperature: number
  readonly state: 'liquid' | 'gas' | 'plasma'
  readonly acid: boolean
}

/** 液体の性質。表にない、ほかの Mod の液体は null */
export function fluidNature(id: string): FluidNature | null {
  if (id === 'minecraft:water') return { temperature: 300, state: 'liquid', acid: false }
  if (id === 'minecraft:lava') return { temperature: 1300, state: 'liquid', acid: false }
  if (!id.startsWith('gtceu:')) return null
  const name = id.slice(6)
  return { temperature: HEAT.get(name) ?? 293, state: name.endsWith('_plasma') ? 'plasma' : GASES.has(name) ? 'gas' : 'liquid', acid: ACIDS.has(name) }
}
