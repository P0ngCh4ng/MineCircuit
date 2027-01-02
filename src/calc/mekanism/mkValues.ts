// Mekanism の設定（docs/mekanism.md「設定と生データ」。MK-CONFIG）。Modpack の config/Mekanism/*.toml → 内蔵の初期値の順。

import type { CalcModpack } from '../calcPlugin'
import type { Provenance } from '../provenance'
import { parseTomlSubset } from '../tomlSubset'

export const MK_CONFIG_FILES = ['general', 'machine-usage', 'machine-storage', 'tiers', 'generators', 'generator-storage'] as const
export const mkConfigPath = (file: (typeof MK_CONFIG_FILES)[number]): string => `config/Mekanism/${file}.toml`

const USAGE = {
  enrichmentChamber: 50, osmiumCompressor: 100, combiner: 50, crusher: 50, metallurgicInfuser: 50, purificationChamber: 200, energizedSmelter: 50,
  digitalMiner: 1000, electricPump: 100, chargePad: 1_024_000, rotaryCondensentrator: 50, oxidationChamber: 200, chemicalInfuser: 200,
  chemicalInjectionChamber: 400, precisionSawmill: 50, chemicalDissolutionChamber: 400, chemicalWasher: 200, chemicalCrystallizer: 400,
  seismicVibrator: 50, pressurizedReactionBase: 5, fluidicPlenisher: 100, laser: 10_000, formulaicAssemblicator: 100, modificationStation: 100,
  isotopicCentrifuge: 200, nutritionalLiquifier: 200, antiprotonicNucleosynthesizer: 100_000, pigmentExtractor: 200, pigmentMixer: 200,
  paintingMachine: 100, dimensionalStabilizer: 5000, 'teleporter.teleporterBase': 1000,
} as const

const STORAGE = {
  enrichmentChamber: 20_000, osmiumCompressor: 80_000, combiner: 40_000, crusher: 20_000, metallurgicInfuser: 20_000, purificationChamber: 80_000,
  energizedSmelter: 20_000, digitalMiner: 50_000, electricPump: 40_000, chargePad: 2_048_000, rotaryCondensentrator: 20_000, oxidationChamber: 80_000,
  chemicalInfuser: 80_000, chemicalInjectionChamber: 160_000, electrolyticSeparator: 160_000, precisionSawmill: 20_000,
  chemicalDissolutionChamber: 160_000, chemicalWasher: 80_000, chemicalCrystallizer: 160_000, seismicVibrator: 20_000, pressurizedReactionBase: 2000,
  fluidicPlenisher: 40_000, laser: 2_000_000, formulaicAssemblicator: 40_000, teleporter: 5_000_000, modificationStation: 40_000,
  isotopicCentrifuge: 80_000, nutritionalLiquifier: 40_000, antiprotonicNucleosynthesizer: 1_000_000_000, pigmentExtractor: 40_000,
  pigmentMixer: 80_000, paintingMachine: 40_000, dimensionalStabilizer: 40_000, laserAmplifier: 5_000_000_000, spsPort: 1_000_000_000,
  // generator-storage.toml。ほかと名前が重ならない
  heatGenerator: 160_000, bioGenerator: 160_000, solarGenerator: 96_000, advancedSolarGenerator: 200_000, windGenerator: 200_000,
} as const

const CUBES = {
  basicStorage: 4_000_000, basicOutput: 4000, advancedStorage: 16_000_000, advancedOutput: 16_000, eliteStorage: 64_000_000, eliteOutput: 64_000,
  ultimateStorage: 256_000_000, ultimateOutput: 256_000,
} as const

const CABLES = { basicCapacity: 8000, advancedCapacity: 128_000, eliteCapacity: 1_024_000, ultimateCapacity: 8_192_000 } as const

const FLUID_TANKS = { basicOutput: 1000, advancedOutput: 4000, eliteOutput: 16_000, ultimateOutput: 64_000, creativeOutput: 1_073_741_823 } as const
const CHEMICAL_TANKS = { basicOutput: 1000, advancedOutput: 16_000, eliteOutput: 128_000, ultimateOutput: 512_000, creativeOutput: 2 ** 62 } as const
const PIPES = {
  basicCapacity: 2000, basicPullAmount: 250, advancedCapacity: 8000, advancedPullAmount: 1000, eliteCapacity: 32_000, elitePullAmount: 8000, ultimateCapacity: 128_000,
  ultimatePullAmount: 32_000,
} as const
const TUBES = {
  basicCapacity: 4000, basicPullAmount: 750, advancedCapacity: 16_000, advancedPullAmount: 2000, eliteCapacity: 256_000, elitePullAmount: 64_000, ultimateCapacity: 1_024_000,
  ultimatePullAmount: 256_000,
} as const

const TRANSPORTERS = { basicPullAmount: 1, basicSpeed: 5, advancedPullAmount: 16, advancedSpeed: 10, elitePullAmount: 32, eliteSpeed: 20, ultimatePullAmount: 64, ultimateSpeed: 50 } as const

const INDUCTION = {
  basicStorage: 8e9, basicOutput: 256_000, advancedStorage: 64e9, advancedOutput: 2_048_000, eliteStorage: 512e9, eliteOutput: 16_384_000, ultimateStorage: 4e12,
  ultimateOutput: 131_072_000,
} as const

const CONDUCTORS = {
  basicInverseConduction: 5, basicHeatCapacity: 1, basicInsulation: 10, advancedInverseConduction: 5, advancedHeatCapacity: 1, advancedInsulation: 400,
  eliteInverseConduction: 5, eliteHeatCapacity: 1, eliteInsulation: 8000, ultimateInverseConduction: 5, ultimateHeatCapacity: 1, ultimateInsulation: 100_000,
} as const

const GENERAL = { maxUpgradeMultiplier: 10, 'energy_conversion.HydrogenEnergyDensity': 200, maxSolarNeutronActivatorRate: 64, 'auto_eject.dumpExcessKeepRatio': 0.9, 'auto_eject.fluid': 1024, 'auto_eject.chemical': 1024, heatPerFuelTick: 400, fuelwoodTickMultiplier: 1, resistiveHeaterEfficiency: 0.6, 'dynamic_tank.fluidPerTank': 350_000, 'dynamic_tank.chemicalPerTank': 16_000_000,
  boilerWaterConductivity: 0.7, superheatingHeatTransfer: 16_000_000, 'energy_conversion.maxEnergyPerSteam': 10, 'boiler.waterPerTank': 16_000, 'boiler.steamPerTank': 160_000,
  'thermal_evaporation.heatDissipation': 0.02, 'thermal_evaporation.tempMultiplier': 0.4, 'thermal_evaporation.solarMultiplier': 0.2, 'thermal_evaporation.heatCapacity': 100,
  'thermal_evaporation.fluidPerTank': 64_000, 'sps.inputPerAntimatter': 1000, 'sps.energyPerInput': 1_000_000, 'laser.range': 64,
} as const

const GENERATORS = {
  solarGeneration: 50, advancedSolarGeneration: 300, 'bio_generator.bioGeneration': 350, 'heat_generator.heatGeneration': 200,
  'heat_generator.heatGenerationLava': 30, 'heat_generator.heatGenerationNether': 100, 'heat_generator.heatGenerationFluidRate': 10, 'gas_generator.tankCapacity': 18_000,
  'gas_generator.ethyleneBurnTicks': 40, 'gas_generator.ethyleneDensityMultiplier': 40, 'wind_generator.windGenerationMin': 60,
  'wind_generator.generationMax': 480, 'wind_generator.minY': 24, 'wind_generator.maxY': 2031,
  'turbine.turbineBladesPerCoil': 4, 'turbine.turbineVentGasFlow': 32_000, 'turbine.turbineDisperserGasFlow': 1280, 'turbine.energyCapacityPerVolume': 16_000_000, 'turbine.gasPerTank': 64_000,
  'turbine.condenserRate': 64_000, energyPerFusionFuel: 10_000_000, 'fusion_reactor.thermocoupleEfficiency': 0.05, 'fusion_reactor.casingThermalConductivity': 0.1, 'fusion_reactor.waterHeatingRatio': 0.3,
  'fusion_reactor.energyCapacity': 1_000_000_000, 'fission_reactor.energyPerFissionFuel': 1_000_000, 'fission_reactor.casingHeatCapacity': 1000, 'fission_reactor.surfaceAreaTarget': 4, 'fission_reactor.defaultBurnRate': 0.1,
  'fission_reactor.burnPerAssembly': 1,
} as const

const TABLES = { usage: USAGE, storage: STORAGE, 'tier.energy_cubes': CUBES, 'tier.transmitters.energy': CABLES, 'tier.fluid_tanks': FLUID_TANKS, 'tier.chemical_tanks': CHEMICAL_TANKS, 'tier.transmitters.fluid': PIPES, 'tier.transmitters.chemical': TUBES, 'tier.transmitters.heat': CONDUCTORS, 'tier.transmitters.items': TRANSPORTERS, 'tier.induction': INDUCTION, general: GENERAL, generators: GENERATORS } as const

type Tables = typeof TABLES
/** 設定の名前（`usage.crusher`） */
export type MkKey = { [T in keyof Tables]: `${T}.${keyof Tables[T] & string}` }[keyof Tables]

const DEFAULTS: ReadonlyMap<string, number> = new Map(Object.entries(TABLES).flatMap(([t, list]) => Object.entries(list).map(([k, v]) => [`${t}.${k}`, v as number])))

export interface MkValues {
  get(key: MkKey): number
  /** 画面に出す値の出どころ。設定ファイルが1つでも読めれば Modpack */
  readonly source: Provenance
  readonly notes: readonly string[]
}

export async function loadMkValues(pack: CalcModpack | null): Promise<MkValues> {
  const found = new Map<string, number>()
  const missing: string[] = []
  for (const file of MK_CONFIG_FILES) {
    const text = pack ? await pack.config(mkConfigPath(file)) : null
    if (text === null) missing.push(mkConfigPath(file))
    // 電気の量は、数を文字で書いてある
    else for (const [key, v] of parseTomlSubset(text)) if (typeof v !== 'boolean' && v !== '' && Number.isFinite(Number(v))) found.set(key, Number(v))
  }
  const notes = !pack ? ['Modpack がないので、Mekanism の内蔵の初期値を使った'] : missing.length > 0 ? [`${missing.join('・')} がないので、Mekanism の内蔵の初期値を使った`] : []
  return { get: (key) => found.get(key) ?? DEFAULTS.get(key)!, source: found.size > 0 ? 'modpack' : 'builtin', notes }
}
