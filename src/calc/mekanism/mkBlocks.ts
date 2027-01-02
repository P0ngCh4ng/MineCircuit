// Mekanism の電気のブロックの表（docs/mekanism.md「機械」「発電機」）。

import type { MkKey } from './mkValues'

export const MK_NAMESPACE = 'mekanism'
export const MKG_NAMESPACE = 'mekanismgenerators'

/** 段の名前。CREATIVE はエネルギーキューブだけ */
export const TIERS = ['basic', 'advanced', 'elite', 'ultimate'] as const
export type Tier = (typeof TIERS)[number]

/** ブロックの正面から見た面。並びは、生データの `side<番号>` の番号（MK-SIDES） */
export const SIDES = ['front', 'left', 'right', 'back', 'top', 'bottom'] as const
export type Side = (typeof SIDES)[number]

/** 機械がレシピで行う処理 */
export type Process = 'enriching' | 'crushing' | 'smelting' | 'compressing' | 'purifying' | 'injecting' | 'infusing' | 'combining' | 'sawing'

export type UpgradeName = 'speed' | 'energy' | 'gas'
/** 生データの `type` の番号（MK-UPGRADE） */
export const UPGRADE_IDS: Readonly<Record<UpgradeName, number>> = { speed: 0, energy: 1, gas: 3 }

export interface ProcessSpec {
  readonly recipe: string
  /** 1 台のときの枠の番号。extra は、注入物になる物・気体になる物・結合の 2 つ目の材料 */
  readonly slots: { readonly input: number; readonly output: number; readonly extra?: number; readonly secondary?: number }
  /** 気体か注入物の入れ物 */
  readonly tank?: 'gas' | 'infusion'
  /** 物をその気体か注入物に変えるレシピ */
  readonly conversion?: string
  readonly upgrades: readonly UpgradeName[]
  readonly usage: MkKey
  readonly storage: MkKey
}

const TWO: readonly UpgradeName[] = ['speed', 'energy']
const THREE: readonly UpgradeName[] = ['speed', 'energy', 'gas']
const GAS = { tank: 'gas', conversion: 'mekanism:gas_conversion' } as const

export const PROCESSES: Readonly<Record<Process, ProcessSpec>> = {
  enriching: { recipe: 'mekanism:enriching', slots: { input: 0, output: 1 }, upgrades: TWO, usage: 'usage.enrichmentChamber', storage: 'storage.enrichmentChamber' },
  crushing: { recipe: 'mekanism:crushing', slots: { input: 0, output: 1 }, upgrades: TWO, usage: 'usage.crusher', storage: 'storage.crusher' },
  smelting: { recipe: 'minecraft:smelting', slots: { input: 0, output: 1 }, upgrades: TWO, usage: 'usage.energizedSmelter', storage: 'storage.energizedSmelter' },
  compressing: { recipe: 'mekanism:compressing', slots: { input: 0, extra: 1, output: 2 }, ...GAS, upgrades: TWO, usage: 'usage.osmiumCompressor', storage: 'storage.osmiumCompressor' },
  purifying: { recipe: 'mekanism:purifying', slots: { input: 0, extra: 1, output: 2 }, ...GAS, upgrades: THREE, usage: 'usage.purificationChamber', storage: 'storage.purificationChamber' },
  injecting: { recipe: 'mekanism:injecting', slots: { input: 0, extra: 1, output: 2 }, ...GAS, upgrades: THREE, usage: 'usage.chemicalInjectionChamber', storage: 'storage.chemicalInjectionChamber' },
  infusing: { recipe: 'mekanism:metallurgic_infusing', slots: { extra: 0, input: 1, output: 2 }, tank: 'infusion', conversion: 'mekanism:infusion_conversion', upgrades: TWO, usage: 'usage.metallurgicInfuser', storage: 'storage.metallurgicInfuser' },
  combining: { recipe: 'mekanism:combining', slots: { input: 0, extra: 1, output: 2 }, upgrades: TWO, usage: 'usage.combiner', storage: 'storage.combiner' },
  sawing: { recipe: 'mekanism:sawing', slots: { input: 0, output: 1, secondary: 2 }, upgrades: TWO, usage: 'usage.precisionSawmill', storage: 'storage.precisionSawmill' },
}

/** 工場が同時に処理する数（MK-FACTORY） */
export const FACTORY_PROCESSES: Readonly<Record<Tier, number>> = { basic: 3, advanced: 5, elite: 7, ultimate: 9 }

export interface ProcessMachine {
  readonly process: Process
  /** 工場の処理の数。1 台の機械は null */
  readonly lanes: number | null
}

/** レシピで動く機械と工場 */
export const PROCESS_MACHINES: Readonly<Record<string, ProcessMachine>> = {
  enrichment_chamber: { process: 'enriching', lanes: null },
  crusher: { process: 'crushing', lanes: null },
  energized_smelter: { process: 'smelting', lanes: null },
  osmium_compressor: { process: 'compressing', lanes: null },
  purification_chamber: { process: 'purifying', lanes: null },
  chemical_injection_chamber: { process: 'injecting', lanes: null },
  metallurgic_infuser: { process: 'infusing', lanes: null },
  combiner: { process: 'combining', lanes: null },
  precision_sawmill: { process: 'sawing', lanes: null },
  ...Object.fromEntries(TIERS.flatMap((t) => (Object.keys(PROCESSES) as Process[]).map((process) => [`${t}_${process}_factory`, { process, lanes: FACTORY_PROCESSES[t] }]))),
}

/** 使う量だけを出す機械（MK-OTHER）。faces を書かないものは、面の設定か、全部の面で受ける */
export interface OtherMachine {
  readonly usage: MkKey | 'separator' | 'heater'
  readonly storage: MkKey | 'heater'
  readonly faces?: readonly Side[]
  readonly upgrades?: readonly UpgradeName[]
  /** 使う量が、設定・距離・レシピで usage より増える */
  readonly more?: true
}

export const OTHER_MACHINES: Readonly<Record<string, OtherMachine>> = {
  antiprotonic_nucleosynthesizer: { usage: 'usage.antiprotonicNucleosynthesizer', storage: 'storage.antiprotonicNucleosynthesizer' },
  chargepad: { usage: 'usage.chargePad', storage: 'storage.chargePad', faces: ['back', 'bottom'] },
  chemical_crystallizer: { usage: 'usage.chemicalCrystallizer', storage: 'storage.chemicalCrystallizer', upgrades: TWO },
  chemical_dissolution_chamber: { usage: 'usage.chemicalDissolutionChamber', storage: 'storage.chemicalDissolutionChamber', upgrades: THREE },
  chemical_infuser: { usage: 'usage.chemicalInfuser', storage: 'storage.chemicalInfuser', upgrades: TWO },
  chemical_oxidizer: { usage: 'usage.oxidationChamber', storage: 'storage.oxidationChamber', upgrades: TWO },
  chemical_washer: { usage: 'usage.chemicalWasher', storage: 'storage.chemicalWasher', upgrades: TWO },
  digital_miner: { usage: 'usage.digitalMiner', storage: 'storage.digitalMiner', faces: ['left', 'right', 'bottom'], upgrades: TWO, more: true },
  dimensional_stabilizer: { usage: 'usage.dimensionalStabilizer', storage: 'storage.dimensionalStabilizer', upgrades: ['energy'], more: true },
  electric_pump: { usage: 'usage.electricPump', storage: 'storage.electricPump', faces: ['back'], upgrades: TWO },
  electrolytic_separator: { usage: 'separator', storage: 'storage.electrolyticSeparator', upgrades: TWO, more: true },
  fluidic_plenisher: { usage: 'usage.fluidicPlenisher', storage: 'storage.fluidicPlenisher', faces: ['back'], upgrades: TWO },
  formulaic_assemblicator: { usage: 'usage.formulaicAssemblicator', storage: 'storage.formulaicAssemblicator', upgrades: TWO },
  isotopic_centrifuge: { usage: 'usage.isotopicCentrifuge', storage: 'storage.isotopicCentrifuge', upgrades: TWO },
  laser: { usage: 'usage.laser', storage: 'storage.laser', faces: ['back'] },
  modification_station: { usage: 'usage.modificationStation', storage: 'storage.modificationStation', faces: ['back'] },
  nutritional_liquifier: { usage: 'usage.nutritionalLiquifier', storage: 'storage.nutritionalLiquifier', upgrades: TWO },
  painting_machine: { usage: 'usage.paintingMachine', storage: 'storage.paintingMachine', upgrades: TWO },
  pigment_extractor: { usage: 'usage.pigmentExtractor', storage: 'storage.pigmentExtractor', upgrades: TWO },
  pigment_mixer: { usage: 'usage.pigmentMixer', storage: 'storage.pigmentMixer', upgrades: TWO },
  pressurized_reaction_chamber: { usage: 'usage.pressurizedReactionBase', storage: 'storage.pressurizedReactionBase', upgrades: TWO, more: true },
  resistive_heater: { usage: 'heater', storage: 'heater', faces: ['left', 'right'] },
  rotary_condensentrator: { usage: 'usage.rotaryCondensentrator', storage: 'storage.rotaryCondensentrator', upgrades: TWO },
  seismic_vibrator: { usage: 'usage.seismicVibrator', storage: 'storage.seismicVibrator', faces: ['back'] },
  teleporter: { usage: 'usage.teleporter.teleporterBase', storage: 'storage.teleporter', more: true },
}

export type GeneratorKind = 'solar' | 'advancedSolar' | 'wind' | 'bio' | 'heat' | 'gas'

export interface GeneratorSpec {
  readonly kind: GeneratorKind
  /** 電気を出す面（MK-GEN-OUT） */
  readonly faces: readonly Side[]
  readonly storage: MkKey | 'gas'
}

export const GENERATORS: Readonly<Record<string, GeneratorSpec>> = {
  solar_generator: { kind: 'solar', faces: ['bottom'], storage: 'storage.solarGenerator' },
  advanced_solar_generator: { kind: 'advancedSolar', faces: ['front', 'bottom'], storage: 'storage.advancedSolarGenerator' },
  wind_generator: { kind: 'wind', faces: ['front', 'bottom'], storage: 'storage.windGenerator' },
  bio_generator: { kind: 'bio', faces: ['front'], storage: 'storage.bioGenerator' },
  heat_generator: { kind: 'heat', faces: ['front'], storage: 'storage.heatGenerator' },
  gas_burning_generator: { kind: 'gas', faces: ['front'], storage: 'gas' },
}

/** 段ごとのエネルギーキューブとケーブル。ID → 段 */
export const CUBES: Readonly<Record<string, Tier | 'creative'>> = Object.fromEntries([...TIERS, 'creative' as const].map((t) => [`${t}_energy_cube`, t]))
export const CABLES: Readonly<Record<string, Tier>> = Object.fromEntries(TIERS.map((t) => [`${t}_universal_cable`, t]))

/** 電気を出すかもしれないが、作る量を計算しないブロック（MK-OUTSIDE） */
export const POWER_PORTS = /^(mekanism:(induction_port|quantum_entangloporter|laser_amplifier|laser_tractor_beam)|mekanismgenerators:(turbine_valve|fusion_reactor_port))$/

export const isMekanism = (namespace: string): boolean => namespace === MK_NAMESPACE || namespace === MKG_NAMESPACE

const POWER_TABLES: readonly object[] = [GENERATORS, PROCESS_MACHINES, OTHER_MACHINES, CUBES, CABLES]
/** 電気の計算に関わるブロックか。2 つの namespace の名前は重ならない */
export const isPowerBlock = (namespace: string, path: string): boolean => isMekanism(namespace) && POWER_TABLES.some((t) => path in t)
