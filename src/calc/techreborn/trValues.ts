// TechReborn の設定（docs/techreborn.md「値の出どころ」。TR-CONFIG）。Modpack の config/techreborn/*.json → 内蔵の初期値の順。

import type { CalcModpack } from '../calcPlugin'
import type { Provenance } from '../provenance'

export const TR_CONFIG_FILES = ['generators', 'machines', 'items', 'misc'] as const
type ConfigFile = (typeof TR_CONFIG_FILES)[number]

export const trConfigPath = (file: ConfigFile): string => `config/techreborn/${file}.json`

/** 計算に使う項目と初期値。ファイル → 分類 → 項目 */
const DEFAULTS = {
  generators: {
    generator: { GeneratorEnergyOutput: 10, GeneratorMaxOutput: 32, GeneratorMaxEnergy: 10_000 },
    thermal_generator: { ThermalGeneratorEnergyPerTick: 16, ThermalGeneratorMaxOutput: 128, ThermalGeneratorMaxEnergy: 1_000_000 },
    gas_generator: { GasGeneratorEnergyPerTick: 16, GasGeneratorMaxOutput: 128, GasGeneratorMaxEnergy: 1_000_000 },
    diesel_generator: { DieselGeneratorEnergyPerTick: 20, DieselGeneratorMaxOutput: 32, DieselGeneratorMaxEnergy: 10_000 },
    semifluid_generator: { SemifluidGeneratorEnergyPerTick: 8, SemifluidGeneratorMaxOutput: 128, SemifluidGeneratorMaxEnergy: 1_000_000 },
    plasma_generator: { PlasmaGeneratorEnergyPerTick: 400, PlasmaGeneratorMaxOutput: 2048, PlasmaGeneratorMaxEnergy: 500_000_000 },
    water_mill: { WaterMillEnergyPerTick: 0.1, WaterMillMaxOutput: 32, WaterMillMaxEnergy: 1000 },
    wind_mill: { WindMillEnergyPerTick: 2, WindMillMaxOutput: 128, WindMillMaxEnergy: 10_000 },
    dragon_egg_siphoner: { DragonEggSiphonerEnergyPerTick: 4, DragonEggSiphonerMaxOutput: 128, DragonEggSiphonerMaxEnergy: 1000 },
    lightning_rod: { LightningRodMaxOutput: 2048, LightningRodMaxEnergy: 100_000_000 },
    solarPanelBasic: { basicDayRate: 3, basicNightRate: 0 },
    solarPanelAdvanced: { advancedDayRate: 12, advancedNightRate: 0 },
    solarPanelIndustrial: { industrialDayRate: 24, industrialNightRate: 4 },
    solarPanelUltimate: { ultimateDayRate: 48, ultimateNightRate: 8 },
    solarPanelQuantum: { quantumDayRate: 512, quantumNightRate: 32 },
    solarPanelGeneral: { internalCapacity: 2000 },
  },
  machines: {
    alloy_smelter: { AlloySmelterMaxInput: 32, AlloySmelterMaxEnergy: 1000 },
    assembling_machine: { AssemblingMachineMaxInput: 128, AssemblingMachineMaxEnergy: 10_000 },
    chemical_reactor: { ChemicalReactorMaxInput: 128, ChemicalReactorMaxEnergy: 10_000 },
    compressor: { CompressorInput: 32, CompressorMaxEnergy: 1000 },
    extractor: { ExtractorInput: 32, ExtractorMaxEnergy: 1000 },
    solid_canning_machine: { solidCanningMachineMaxInput: 32, solidCanningMachineMaxEnergy: 1000 },
    recycler: { RecyclerInput: 32, RecyclerMaxEnergy: 1000, RecyclerChance: 6 },
    scrapboxinator: { ScrapboxinatorMaxInput: 32, ScrapboxinatorMaxEnergy: 1000 },
    electric_furnace: { ElectricFurnaceInput: 32, ElectricFurnaceMaxEnergy: 1000 },
    rolling_machine: { RollingMachineMaxInput: 32, RollingMachineMaxEnergy: 10_000 },
    autocrafter: { AutoCrafterInput: 32, AutoCrafterMaxEnergy: 10_000 },
    greenhouse_controller: { GreenhouseControllerMaxInput: 32, GreenhouseControllerMaxEnergy: 1000 },
    player_detector: { PlayerDetectorMaxInput: 32, PlayerDetectorMaxEnergy: 10_000, PlayerDetectorEnergyUsage: 1 },
    block_breaker: { BlockBreakerMaxInput: 32, BlockBreakerMaxEnergy: 1000, BlockBreakerEnergyPerTick: 5 },
    block_placer: { BlockPlacerMaxInput: 32, BlockPlacerMaxEnergy: 1000, BlockPlacerEnergyPerTick: 5 },
    centrifuge: { CentrifugeMaxInput: 32, CentrifugeMaxEnergy: 10_000 },
    industrial_electrolyzer: { IndustrialElectrolyzerMaxInput: 128, IndustrialElectrolyzerMaxEnergy: 10_000 },
    industrial_furnace: { IndustrialFurnaceMaxInput: 128, IndustrialFurnaceMaxEnergy: 40_000 },
    industrial_grinder: { IndustrialGrinderMaxInput: 128, IndustrialGrinderMaxEnergy: 10_000 },
    industrial_sawmill: { IndustrialSawmillMaxInput: 128, IndustrialSawmillMaxEnergy: 10_000 },
    Distillation_tower: { DistillationTowerMaxInput: 128, DistillationTowerMaxEnergy: 10_000 },
    vacuumfreezer: { VacuumFreezerInput: 64, VacuumFreezerMaxEnergy: 64_000 },
    implosion_compressor: { ImplosionCompressorMaxInput: 64, ImplosionCompressorMaxEnergy: 64_000 },
    fluidreplicator: { FluidReplicatorMaxInput: 256, FluidReplicatorMaxEnergy: 400_000 },
    matter_fabricator: { MatterFabricatorMaxInput: 8192, MatterFabricatorMaxEnergy: 10_000_000, MatterFabricatorEnergyPerAmp: 5, MatterFabricatorFabricationRate: 6000 },
    fusion_reactor: { FusionReactorMaxInput: 8192, FusionReactorMaxOutput: 1_000_000, FusionReactorMaxEnergy: 100_000_000, FusionReactorMaxCoilSize: 50 },
    charge_bench: { ChargeBenchMaxInput: 512, ChargeBenchMaxEnergy: 100_000_000 },
    lesu: { LesuMaxEnergyPerBlock: 1_000_000, LesuBaseOutput: 5, LesuExtraIO: 1 },
    aesu: { AesuMaxEnergy: 100_000_000 },
    idsu: { IdsuMaxEnergy: 1_000_000_000 },
  },
  items: { upgrades: { overclocker_speed: 0.25, overclocker_power: 0.75, energy_storage: 40_000, super_conductor: 1 } },
  // 真なら 1
  misc: { general: { IC2TransformersStyle: 1 } },
} as const satisfies Record<ConfigFile, Record<string, Record<string, number>>>

type Defaults = typeof DEFAULTS
type KeysOf<F extends ConfigFile> = { [C in keyof Defaults[F]]: `${F}.${C & string}.${keyof Defaults[F][C] & string}` }[keyof Defaults[F]]
/** 設定の名前（`machines.compressor.CompressorInput`） */
export type TrKey = { [F in ConfigFile]: KeysOf<F> }[ConfigFile]

export interface TrValues {
  get(key: TrKey): number
  /** 画面に出す値の出どころ。設定ファイルが1つでも読めれば Modpack */
  readonly source: Provenance
  readonly notes: readonly string[]
}

function at(v: unknown, key: string): unknown {
  return typeof v === 'object' && v !== null && Object.hasOwn(v, key) ? (v as Record<string, unknown>)[key] : undefined
}

export async function loadTrValues(pack: CalcModpack | null): Promise<TrValues> {
  const roots = new Map<string, unknown>()
  const missing: string[] = []
  const broken: string[] = []
  for (const file of TR_CONFIG_FILES) {
    const text = pack ? await pack.config(trConfigPath(file)) : null
    if (text === null) {
      missing.push(trConfigPath(file))
      continue
    }
    try {
      roots.set(file, JSON.parse(text))
    } catch {
      broken.push(trConfigPath(file))
    }
  }
  const notes: string[] = []
  if (!pack) notes.push('Modpack がないので、TechReborn の内蔵の初期値を使った')
  else if (missing.length > 0) notes.push(`${missing.join('・')} がないので、TechReborn の内蔵の初期値を使った`)
  if (broken.length > 0) notes.push(`${broken.join('・')} を読めないので、TechReborn の内蔵の初期値を使った`)
  /** 項目は `{ comment, value }` の形で書いてある */
  const raw = (file: string, category: string, key: string): unknown => at(at(at(roots.get(file), category), key), 'value')
  return {
    get(key) {
      const [file, category, name] = key.split('.') as [ConfigFile, string, string]
      const v = raw(file, category, name)
      if (typeof v === 'boolean') return v ? 1 : 0
      if (typeof v === 'number' && Number.isFinite(v)) return v
      return (DEFAULTS[file] as Record<string, Record<string, number>>)[category]![name]!
    },
    source: roots.size > 0 ? 'modpack' : 'builtin',
    notes,
  }
}
