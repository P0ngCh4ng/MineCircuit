// TechReborn の、電気に関わるブロックの表（docs/techreborn.md「ブロック」）。数は設定の項目の名前で持つ。

import type { TrKey } from './trValues'

export const TR_NAMESPACE = 'techreborn'

/** 電圧の段（TR-TIER）。入力の上限と出力の上限は同じ値 */
export const TIERS: readonly number[] = [8, 32, 128, 512, 2048, 8192, 2147483647]

/** 電線1本の面が 1 tick に通す量（TR-CABLE-RATE） */
export const CABLE_RATES: Readonly<Record<string, number>> = {
  tin_cable: 32,
  copper_cable: 128,
  insulated_copper_cable: 128,
  gold_cable: 512,
  insulated_gold_cable: 512,
  hv_cable: 2048,
  insulated_hv_cable: 2048,
  glassfiber_cable: 8192,
  superconductor_cable: Math.floor(2147483647 / 4),
}

/** 燃える液体 → 1 mB で作る電気（E）（TR-GEN-FLUID） */
type FluidFuels = Readonly<Record<string, number>>

export type GeneratorKind = 'solid' | 'fluid' | 'water' | 'wind' | 'egg' | 'sun' | 'creative' | 'rod'

export interface GeneratorSpec {
  readonly kind: GeneratorKind
  /** 1 tick に作る量。水車は水 1 つあたり、太陽光は昼の最大 */
  readonly make?: TrKey
  readonly night?: TrKey
  /** 面 1 つから出す上限。設定にないものは数 */
  readonly output: TrKey | number
  /** ためられる量。太陽光は昼の最大に掛ける数 */
  readonly capacity?: TrKey
  /** 液体の発電機のタンクの名前と、燃える液体 */
  readonly tank?: string
  readonly fuels?: FluidFuels
}

function solar(name: 'Basic' | 'Advanced' | 'Industrial' | 'Ultimate' | 'Quantum'): GeneratorSpec {
  const key = (part: string): TrKey => `generators.solarPanel${name}.${name.toLowerCase()}${part}Rate` as TrKey
  return { kind: 'sun', make: key('Day'), night: key('Night'), output: 2048, capacity: 'generators.solarPanelGeneral.internalCapacity' }
}

export const GENERATORS: Readonly<Record<string, GeneratorSpec>> = {
  solid_fuel_generator: { kind: 'solid', make: 'generators.generator.GeneratorEnergyOutput', output: 'generators.generator.GeneratorMaxOutput', capacity: 'generators.generator.GeneratorMaxEnergy' },
  thermal_generator: {
    kind: 'fluid',
    make: 'generators.thermal_generator.ThermalGeneratorEnergyPerTick',
    output: 'generators.thermal_generator.ThermalGeneratorMaxOutput',
    capacity: 'generators.thermal_generator.ThermalGeneratorMaxEnergy',
    tank: 'ThermalGeneratorBlockEntity',
    fuels: { 'minecraft:lava': 60 },
  },
  gas_turbine: {
    kind: 'fluid',
    make: 'generators.gas_generator.GasGeneratorEnergyPerTick',
    output: 'generators.gas_generator.GasGeneratorMaxOutput',
    capacity: 'generators.gas_generator.GasGeneratorMaxEnergy',
    tank: 'GasTurbineBlockEntity',
    fuels: { 'techreborn:hydrogen': 15, 'techreborn:methane': 45 },
  },
  diesel_generator: {
    kind: 'fluid',
    make: 'generators.diesel_generator.DieselGeneratorEnergyPerTick',
    output: 'generators.diesel_generator.DieselGeneratorMaxOutput',
    capacity: 'generators.diesel_generator.DieselGeneratorMaxEnergy',
    tank: 'DieselGeneratorBlockEntity',
    fuels: { 'techreborn:nitrofuel': 24, 'techreborn:nitrocoal_fuel': 48, 'techreborn:diesel': 128, 'techreborn:nitro_diesel': 400 },
  },
  semi_fluid_generator: {
    kind: 'fluid',
    make: 'generators.semifluid_generator.SemifluidGeneratorEnergyPerTick',
    output: 'generators.semifluid_generator.SemifluidGeneratorMaxOutput',
    capacity: 'generators.semifluid_generator.SemifluidGeneratorMaxEnergy',
    tank: 'SemiFluidGeneratorBlockEntity',
    fuels: { 'techreborn:sodium': 30, 'techreborn:lithium': 60, 'techreborn:oil': 16, 'techreborn:biofuel': 6 },
  },
  plasma_generator: {
    kind: 'fluid',
    make: 'generators.plasma_generator.PlasmaGeneratorEnergyPerTick',
    output: 'generators.plasma_generator.PlasmaGeneratorMaxOutput',
    capacity: 'generators.plasma_generator.PlasmaGeneratorMaxEnergy',
    tank: 'PlasmaGeneratorBlockEntity',
    fuels: { 'techreborn:heliumplasma': 8192 },
  },
  water_mill: { kind: 'water', make: 'generators.water_mill.WaterMillEnergyPerTick', output: 'generators.water_mill.WaterMillMaxOutput', capacity: 'generators.water_mill.WaterMillMaxEnergy' },
  wind_mill: { kind: 'wind', make: 'generators.wind_mill.WindMillEnergyPerTick', output: 'generators.wind_mill.WindMillMaxOutput', capacity: 'generators.wind_mill.WindMillMaxEnergy' },
  dragon_egg_syphon: {
    kind: 'egg',
    make: 'generators.dragon_egg_siphoner.DragonEggSiphonerEnergyPerTick',
    output: 'generators.dragon_egg_siphoner.DragonEggSiphonerMaxOutput',
    capacity: 'generators.dragon_egg_siphoner.DragonEggSiphonerMaxEnergy',
  },
  lightning_rod: { kind: 'rod', output: 'generators.lightning_rod.LightningRodMaxOutput', capacity: 'generators.lightning_rod.LightningRodMaxEnergy' },
  basic_solar_panel: solar('Basic'),
  advanced_solar_panel: solar('Advanced'),
  industrial_solar_panel: solar('Industrial'),
  ultimate_solar_panel: solar('Ultimate'),
  quantum_solar_panel: solar('Quantum'),
  creative_solar_panel: { kind: 'creative', output: 8192 },
}

/** 変圧器 → 高い側の段の番号（TIERS）。低い側は1つ下（TR-TRANSFORMER） */
export const TRANSFORMERS: Readonly<Record<string, number>> = { lv_transformer: 2, mv_transformer: 3, hv_transformer: 4, ev_transformer: 5 }

/** 入力と出力の上限が決まっている蓄電機（TR-STORAGE）。ほかの3種は trDevices.ts */
export const STORAGES: Readonly<Record<string, { readonly tier: number; readonly capacity: number }>> = {
  low_voltage_su: { tier: 1, capacity: 40_000 },
  medium_voltage_su: { tier: 2, capacity: 4_000_000 },
  high_voltage_su: { tier: 3, capacity: 40_000_000 },
}
export const SPECIAL_STORAGES = ['adjustable_su', 'interdimensional_su', 'lapotronic_su'] as const

export type ShapeId = 'grinder' | 'blastFurnace' | 'distillationTower' | 'vacuumFreezer' | 'implosionCompressor' | 'fluidReplicator' | 'greenhouse' | 'fusion'

/**
 * 使う量の決め方。recipe はレシピ、smelting は本体のかまどのレシピ、grid は並べた物のレシピ、
 * always はいつも同じ量、upTo は動いている間だけこの量、input は決まらないので受け取れる上限
 */
export type MachineUse =
  | { readonly kind: 'recipe'; readonly type: string; readonly inputs: readonly number[]; readonly outputs: readonly number[]; readonly tank?: string; readonly makesFluid?: true; readonly random?: true }
  | { readonly kind: 'smelting' }
  | { readonly kind: 'rolling' }
  | { readonly kind: 'crafting' }
  | { readonly kind: 'always'; readonly amount: TrKey | number; readonly every?: number }
  | { readonly kind: 'upTo'; readonly amount: TrKey }
  | { readonly kind: 'input' }

export interface MachineSpec {
  /** 受け取れる量（E/t） */
  readonly input: TrKey | number
  readonly capacity: TrKey | number
  readonly use: MachineUse
  readonly shape?: ShapeId
  /** アップグレードを入れられない */
  readonly fixed?: true
  /** facing の反対の面だけで受け取る（ランプ。TR-LAMP） */
  readonly backOnly?: true
}

const recipe = (type: string, inputs: readonly number[], outputs: readonly number[], more: { tank?: string; makesFluid?: true; random?: true } = {}): MachineUse => ({ kind: 'recipe', type: `${TR_NAMESPACE}:${type}`, inputs, outputs, ...more })

export const MACHINES: Readonly<Record<string, MachineSpec>> = {
  alloy_smelter: { input: 'machines.alloy_smelter.AlloySmelterMaxInput', capacity: 'machines.alloy_smelter.AlloySmelterMaxEnergy', use: recipe('alloy_smelter', [0, 1], [2]) },
  assembly_machine: { input: 'machines.assembling_machine.AssemblingMachineMaxInput', capacity: 'machines.assembling_machine.AssemblingMachineMaxEnergy', use: recipe('assembling_machine', [0, 1], [2]) },
  chemical_reactor: { input: 'machines.chemical_reactor.ChemicalReactorMaxInput', capacity: 'machines.chemical_reactor.ChemicalReactorMaxEnergy', use: recipe('chemical_reactor', [0, 1], [2]) },
  compressor: { input: 'machines.compressor.CompressorInput', capacity: 'machines.compressor.CompressorMaxEnergy', use: recipe('compressor', [0], [1]) },
  extractor: { input: 'machines.extractor.ExtractorInput', capacity: 'machines.extractor.ExtractorMaxEnergy', use: recipe('extractor', [0], [1]) },
  grinder: { input: 32, capacity: 1000, use: recipe('grinder', [0], [1]) },
  wire_mill: { input: 32, capacity: 1000, use: recipe('wire_mill', [0], [1]) },
  solid_canning_machine: { input: 'machines.solid_canning_machine.solidCanningMachineMaxInput', capacity: 'machines.solid_canning_machine.solidCanningMachineMaxEnergy', use: recipe('solid_canning_machine', [0, 1], [2]) },
  recycler: { input: 'machines.recycler.RecyclerInput', capacity: 'machines.recycler.RecyclerMaxEnergy', use: recipe('recycler', [0], [1]) },
  scrapboxinator: { input: 'machines.scrapboxinator.ScrapboxinatorMaxInput', capacity: 'machines.scrapboxinator.ScrapboxinatorMaxEnergy', use: recipe('scrapbox', [0], [1], { random: true }), fixed: true },
  industrial_centrifuge: { input: 'machines.centrifuge.CentrifugeMaxInput', capacity: 'machines.centrifuge.CentrifugeMaxEnergy', use: recipe('centrifuge', [0, 1], [2, 3, 4, 5]) },
  industrial_electrolyzer: {
    input: 'machines.industrial_electrolyzer.IndustrialElectrolyzerMaxInput',
    capacity: 'machines.industrial_electrolyzer.IndustrialElectrolyzerMaxEnergy',
    use: recipe('industrial_electrolyzer', [0, 1], [2, 3, 4, 5]),
  },
  industrial_blast_furnace: { input: 'machines.industrial_furnace.IndustrialFurnaceMaxInput', capacity: 'machines.industrial_furnace.IndustrialFurnaceMaxEnergy', use: recipe('blast_furnace', [0, 1], [2, 3]), shape: 'blastFurnace' },
  industrial_grinder: {
    input: 'machines.industrial_grinder.IndustrialGrinderMaxInput',
    capacity: 'machines.industrial_grinder.IndustrialGrinderMaxEnergy',
    use: recipe('industrial_grinder', [0, 1], [2, 3, 4, 5], { tank: 'IndustrialGrinderBlockEntity' }),
    shape: 'grinder',
  },
  industrial_sawmill: {
    input: 'machines.industrial_sawmill.IndustrialSawmillMaxInput',
    capacity: 'machines.industrial_sawmill.IndustrialSawmillMaxEnergy',
    use: recipe('industrial_sawmill', [0, 1], [2, 3, 4], { tank: 'SawmillBlockEntity' }),
    shape: 'grinder',
  },
  distillation_tower: {
    input: 'machines.Distillation_tower.DistillationTowerMaxInput',
    capacity: 'machines.Distillation_tower.DistillationTowerMaxEnergy',
    use: recipe('distillation_tower', [0, 1], [2, 3, 4, 5]),
    shape: 'distillationTower',
  },
  vacuum_freezer: { input: 'machines.vacuumfreezer.VacuumFreezerInput', capacity: 'machines.vacuumfreezer.VacuumFreezerMaxEnergy', use: recipe('vacuum_freezer', [0], [1]), shape: 'vacuumFreezer' },
  implosion_compressor: {
    input: 'machines.implosion_compressor.ImplosionCompressorMaxInput',
    capacity: 'machines.implosion_compressor.ImplosionCompressorMaxEnergy',
    use: recipe('implosion_compressor', [0, 1], [2, 3]),
    shape: 'implosionCompressor',
  },
  fluid_replicator: {
    input: 'machines.fluidreplicator.FluidReplicatorMaxInput',
    capacity: 'machines.fluidreplicator.FluidReplicatorMaxEnergy',
    use: recipe('fluid_replicator', [0], [], { tank: 'FluidReplicatorBlockEntity', makesFluid: true }),
    shape: 'fluidReplicator',
  },
  electric_furnace: { input: 'machines.electric_furnace.ElectricFurnaceInput', capacity: 'machines.electric_furnace.ElectricFurnaceMaxEnergy', use: { kind: 'smelting' } },
  rolling_machine: { input: 'machines.rolling_machine.RollingMachineMaxInput', capacity: 'machines.rolling_machine.RollingMachineMaxEnergy', use: { kind: 'rolling' } },
  auto_crafting_table: { input: 'machines.autocrafter.AutoCrafterInput', capacity: 'machines.autocrafter.AutoCrafterMaxEnergy', use: { kind: 'crafting' }, fixed: true },
  greenhouse_controller: { input: 'machines.greenhouse_controller.GreenhouseControllerMaxInput', capacity: 'machines.greenhouse_controller.GreenhouseControllerMaxEnergy', use: { kind: 'input' }, shape: 'greenhouse' },
  matter_fabricator: { input: 'machines.matter_fabricator.MatterFabricatorMaxInput', capacity: 'machines.matter_fabricator.MatterFabricatorMaxEnergy', use: { kind: 'input' }, fixed: true },
  charge_o_mat: { input: 'machines.charge_bench.ChargeBenchMaxInput', capacity: 'machines.charge_bench.ChargeBenchMaxEnergy', use: { kind: 'input' }, fixed: true },
  player_detector: {
    input: 'machines.player_detector.PlayerDetectorMaxInput',
    capacity: 'machines.player_detector.PlayerDetectorMaxEnergy',
    use: { kind: 'always', amount: 'machines.player_detector.PlayerDetectorEnergyUsage', every: 20 },
    fixed: true,
  },
  block_breaker: { input: 'machines.block_breaker.BlockBreakerMaxInput', capacity: 'machines.block_breaker.BlockBreakerMaxEnergy', use: { kind: 'upTo', amount: 'machines.block_breaker.BlockBreakerEnergyPerTick' } },
  block_placer: { input: 'machines.block_placer.BlockPlacerMaxInput', capacity: 'machines.block_placer.BlockPlacerMaxEnergy', use: { kind: 'upTo', amount: 'machines.block_placer.BlockPlacerEnergyPerTick' } },
  lamp_incandescent: { input: 32, capacity: 33, use: { kind: 'always', amount: 4 }, backOnly: true },
  lamp_led: { input: 32, capacity: 33, use: { kind: 'always', amount: 1 }, backOnly: true },
}

/** 核融合炉（TR-FUSION-RING・TR-FUSION-RUN）。電気を作るので MACHINES には入れない */
export const FUSION = 'fusion_control_computer'

/** 高炉の熱（TR-HEAT） */
export const CASING_HEAT: Readonly<Record<string, number>> = {
  'techreborn:basic_machine_casing': 40,
  'techreborn:advanced_machine_casing': 68,
  'techreborn:industrial_machine_casing': 95,
}

export function isPowerBlock(id: string): boolean {
  return id in CABLE_RATES || id in GENERATORS || id in TRANSFORMERS || id in STORAGES || id in MACHINES || id === FUSION || (SPECIAL_STORAGES as readonly string[]).includes(id)
}
