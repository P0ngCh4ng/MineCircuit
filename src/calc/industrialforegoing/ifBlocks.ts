// Industrial Foregoing のブロックと、機械ごとの数（docs/industrial-foregoing.md「扱うブロック」）。

import type { BlockState } from '../../domain/blockState'

export const IF_NAMESPACE = 'industrialforegoing'

/** 設定のファイルの中の表。ファイルの名前と、表の名前の前の部分 */
export const IF_SECTIONS = {
  agriculture: ['machine-agriculture-husbandry', 'MachineAgricultureHusbandryConfig'],
  core: ['machine-core', 'MachineCoreConfig'],
  generator: ['machine-generator', 'MachineGeneratorConfig'],
  misc: ['machine-misc', 'MachineMiscConfig'],
  resource: ['machine-resource-production', 'MachineResourceProductionConfig'],
} as const
export type IfSection = keyof typeof IF_SECTIONS

/** 仕事をする所。向きで決まる（IF-RANGE） */
export type RangeType = 'behind' | 'top' | 'topUp' | 'bottom' | 'laser'

/** 設定の項目と初期値。null は、設定を使わない数 */
type Config = Readonly<Record<string, number>>

export interface IfMachine {
  /** processing は電気が来ている間だけ進み、working は終わりにまとめて電気を使う（IF-PROCESS・IF-WORK） */
  readonly type: 'processing' | 'working'
  readonly section: IfSection
  /** 設定の表の名前（`Config` の前） */
  readonly table: string
  readonly config: Config
  /** 設定の maxProgress を使わず、いつも 100 */
  readonly fixedTicks?: true
  /** 設定の powerPerTick を使わず、いつもこの量 */
  readonly fixedPower?: number
  /** 仕事をしたあとの待ち時間の割合（IF-WORK-WAIT） */
  readonly wait?: number
  readonly range?: RangeType
  /** 範囲アドオンを入れられる */
  readonly ranged?: true
  /** 何をするかが、生き物・植物・ほかのブロックで決まる。使う電気は、仕事が続いたときの量だけを出す */
  readonly needs?: string
  /** 1 回分の電気がたまっていないと動かないが、減らない（IF-PLACER） */
  readonly free?: true
}

const machine = (type: IfMachine['type'], section: IfSection, table: string, maxProgress: number | null, power: number, more: Config = {}, rest: Partial<IfMachine> = {}): IfMachine => ({
  type,
  section,
  table,
  config: { maxProgress: maxProgress ?? 100, [type === 'processing' ? 'powerPerTick' : 'powerPerOperation']: power, maxStoredPower: 10_000, ...more },
  ...(maxProgress === null ? { fixedTicks: true } : {}),
  ...rest,
})
const processing = machine.bind(null, 'processing')
const working = machine.bind(null, 'working')

const ANIMALS = '範囲の中の生き物'
const PLANTS = '範囲の中の植物'
const BLOCKS = '向いている先の反対側のブロック'

export const IF_MACHINES: Readonly<Record<string, IfMachine>> = {
  dissolution_chamber: processing('core', 'DissolutionChamber', 100, 90, { maxInputTankSize: 8000, maxOutputTankSize: 16_000 }),
  latex_processing_unit: processing('core', 'LatexProcessingUnit', null, 20, { maxLatexTankSize: 16_000, maxWaterTankSize: 16_000 }),
  resourceful_furnace: processing('resource', 'ResourcefulFurnace', null, 40, { maxEssenceTankSize: 16_000 }),
  sludge_refiner: processing('resource', 'SludgeRefiner', null, 40, { maxSludgeTankSize: 8000 }),
  spores_recreator: processing('resource', 'SporeRecreator', null, 40, { maxWaterTankSize: 1000 }),
  washing_factory: processing('resource', 'WashingFactory', 100, 60, { maxTankSize: 8000, maxOutputSize: 8000 }),
  fluid_sieving_machine: processing('resource', 'FluidSievingMachine', 100, 40, { maxTankSize: 8000 }),
  fermentation_station: processing('resource', 'FermentationStation', null, 40, { ticksFor2XProduction: 100, ticksFor3XProduction: 900, ticksFor4XProduction: 2400, ticksFor5XProduction: 6000 }),
  dye_mixer: processing('resource', 'DyeMixer', null, 30, {}, { fixedPower: 30 }),
  material_stonework_factory: processing('resource', 'MaterialStoneWorkFactory', 60, 60, { maxWaterTankSize: 2000, maxLavaTankSize: 2000 }),
  // 醸造機の容量は、資源かまどの設定を使う
  potion_brewer: processing('resource', 'ResourcefulFurnace', null, 80, {}, { fixedPower: 80, needs: '中の材料' }),
  sewage_composter: processing('agriculture', 'SewageComposter', 100, 40, { maxTankSize: 8000 }),
  enchantment_applicator: processing('misc', 'EnchantmentApplicator', 50, 40, { tankSize: 64_000 }, { needs: '中のエンチャントの組み合わせ' }),
  enchantment_extractor: processing('misc', 'EnchantmentExtractor', 50, 40, { tankSize: 32_000 }, { needs: '中の物のエンチャント' }),
  enchantment_factory: processing('misc', 'EnchantmentFactory', 50, 40, { tankSize: 32_000 }),
  enchantment_sorter: processing('misc', 'EnchantmentSorter', 50, 40),

  bioreactor: working('generator', 'BioReactor', 100, 400, { maxWaterTankStorage: 16_000, maxBioFuelTankStorage: 16_000 }),
  water_condensator: working('resource', 'WaterCondensator', 100, 1000, { maxWaterTankSize: 16_000 }, { wait: 0.1 }),
  fluid_extractor: working('core', 'FluidExtractor', 100, 500, { maxLatexTankSize: 1000 }, { wait: 0.4, range: 'behind' }),
  marine_fisher: working('resource', 'MarineFisher', 100, 5000, { maxStoredPower: 20_000 }, { range: 'bottom' }),
  laser_drill: working('resource', 'LaserDrill', 50, 1000, {}, { range: 'laser' }),
  block_breaker: working('resource', 'BlockBreaker', 100, 1000, {}, { range: 'behind', needs: BLOCKS }),
  block_placer: working('resource', 'BlockPlacer', 100, 1000, {}, { range: 'behind', needs: BLOCKS, free: true }),
  fluid_collector: working('resource', 'FluidCollector', 100, 1000, { maxOutputTankSize: 16_000 }, { range: 'behind', needs: BLOCKS }),
  fluid_placer: working('resource', 'FluidPlacer', 100, 1000, { maxInputTankSize: 16_000 }, { range: 'behind', needs: BLOCKS }),
  stasis_chamber: working('misc', 'StasisChamber', 50, 1000, {}, { wait: 0.5, range: 'top' }),
  mechanical_dirt: working('resource', 'MechanicalDirt', 100, 1000, { maxMeatTankSize: 4000 }, { wait: 0.5 }),
  hydroponic_bed: working('resource', 'HydroponicBed', 100, 1000, {}, { needs: '上の植物と、中の水' }),
  simulated_hydroponic_bed: working('resource', 'SimulatedHydroponicBed', 200, 3000, { maxStoredPower: 20_000 }, { needs: '中の種と記録' }),
  plant_sower: working('agriculture', 'PlantSower', 40, 1000, {}, { wait: 0.2, range: 'topUp', ranged: true, needs: '範囲の中の空いた畑と、中の種' }),
  plant_gatherer: working('agriculture', 'PlantGatherer', 40, 400, { maxSludgeTankSize: 8000, maxEtherTankSize: 1000 }, { wait: 0.3, range: 'behind', ranged: true, needs: PLANTS }),
  plant_fertilizer: working('agriculture', 'PlantFertilizer', 50, 1000, {}, { wait: 0.25, range: 'behind', ranged: true, needs: PLANTS }),
  sewer: working('agriculture', 'Sewer', 100, 10, { maxSewageTankSize: 8000, maxEssenceTankSize: 8000 }, { range: 'top', ranged: true, needs: '範囲の中の動物の数' }),
  animal_baby_separator: working('agriculture', 'AnimalBabySeparator', 100, 400, {}, { wait: 0.25, range: 'behind', ranged: true, needs: ANIMALS }),
  animal_feeder: working('agriculture', 'AnimalFeeder', 100, 400, { maxAnimalInTheArea: 35 }, { wait: 0.5, range: 'behind', ranged: true, needs: ANIMALS }),
  animal_rancher: working('agriculture', 'AnimalRancher', 100, 400, { maxTankSize: 8000 }, { wait: 0.35, range: 'behind', ranged: true, needs: ANIMALS }),
  mob_crusher: working('agriculture', 'MobCrusher', 100, 50, { tankSize: 32_000 }, { wait: 0.1, range: 'behind', ranged: true, needs: ANIMALS }),
  mob_slaughter_factory: working('agriculture', 'SlaughterFactory', 100, 400, { maxMeatTankSize: 8000, maxPinkSlimeTankSize: 8000 }, { wait: 0.2, range: 'behind', ranged: true, needs: ANIMALS }),
  mob_duplicator: working('agriculture', 'MobDuplicator', 62, 5000, { maxStoredPower: 50_000, tankSize: 8000 }, { range: 'topUp', ranged: true, needs: '中の道具と、エッセンス' }),
  wither_builder: working('agriculture', 'WitherBuilder', 40, 20_000, { maxStoredPower: 70_000 }, { range: 'topUp', ranged: true, needs: '中の頭とソウルサンド' }),
}

/** レーザーの基部。電気は持たず、レーザードリルが進める（IF-LASER） */
export const IF_BASES = {
  ore_laser_base: { section: 'resource', table: 'OreLaserBase', config: { maxProgress: 100, catalystModifier: 8 } },
  fluid_laser_base: { section: 'resource', table: 'FluidLaserBase', config: { maxProgress: 20 } },
} as const satisfies Readonly<Record<string, Pick<IfMachine, 'section' | 'table' | 'config'>>>

/** 発電機のうち、設定のあるもの。ためる量・送る量・作る量 */
export const IF_GENERATORS = {
  pitiful_generator: { section: 'generator', table: 'PitifulGenerator', config: { powerPerTick: 30, maxStoredPower: 100_000, extractionRate: 1000 } },
  biofuel_generator: { section: 'generator', table: 'BiofuelGenerator', config: { powerPerTick: 160, maxStoredPower: 1_000_000, extractionRate: 500, maxBiofuelTankSize: 4000 } },
} as const satisfies Readonly<Record<string, Pick<IfMachine, 'section' | 'table' | 'config'>>>

/** 菌糸の発電機の種類。全部そろうと、菌糸リアクターが動く */
export const MYCELIAL = ['furnace', 'slimey', 'culinary', 'potion', 'disenchantment', 'ender', 'explosive', 'frosty', 'halitosis', 'magma', 'pink', 'netherstar', 'death', 'rocket', 'crimed', 'meatallurgic'] as const
export type Mycelial = (typeof MYCELIAL)[number]
export const MYCELIAL_STORE = 100_000
export const REACTOR_ID = 'mycelial_reactor'
export const REACTOR = { make: 25_000_000, capacity: 100_000_000 } as const

export const CHARGER = 'infinity_charger'
export const CHARGER_STORE = 1e12

/** 横に隣り合う同じブロックと、電気を分け合うブロック（IF-SHARE） */
export const SHARING: readonly string[] = ['mechanical_dirt', 'hydroponic_bed']

/** 計算するブロックなら、namespace を除いた名前 */
export function ifBlock(state: BlockState | null): string | null {
  if (state?.id.namespace !== IF_NAMESPACE) return null
  const id = state.id.path
  return id in IF_MACHINES || id in IF_BASES || id in IF_GENERATORS || id === CHARGER || id === REACTOR_ID || mycelialOf(id) ? id : null
}

export const mycelialOf = (id: string): Mycelial | null => MYCELIAL.find((m) => id === `mycelial_${m}`) ?? null

const LIQUIDS: readonly string[] = ['biofuel', 'essence', 'ether_gas', 'fermented_ore_meat', 'latex', 'meat', 'pink_slime', 'raw_ore_meat', 'sewage', 'sludge']
/** 置いた液体のブロック */
export const isLiquid = (path: string): boolean => LIQUIDS.includes(path)
