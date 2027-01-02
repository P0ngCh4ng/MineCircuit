// GregTech CEu Modern の、電気に関わるブロックの表（docs/gregtech.md「ブロック」。GT-BLOCKS・GT-WIRE-VALUES）。
// 数値は GregTech CEu Modern 7.5.3（LGPL-3.0）のソースから書き出した（README の注記）。

import type { ResourceLocation } from '../../domain/resourceLocation'

import type { ItemPipeSpec } from './gtItemPipes'
import type { PipeProof, PipeSpec } from './gtPipes'

export const GT_NAMESPACE = 'gtceu'

/** 電圧の段の名前。番号が段 */
export const TIERS = ['ULV', 'LV', 'MV', 'HV', 'EV', 'IV', 'LuV', 'ZPM', 'UV', 'UHV', 'UEV', 'UIV', 'UXV', 'OpV', 'MAX'] as const

/** 段の電圧（EU。GT-TIERS） */
export function voltageOf(tier: number): number {
  return 8 * 4 ** tier
}

/** その電圧が入る段。段の電圧がその電圧以上になる、いちばん下の段（GT-TIERS） */
export function tierOf(voltage: number): number {
  const tier = TIERS.findIndex((_, t) => voltage <= voltageOf(t))
  return tier < 0 ? 14 : tier
}

export interface Cable {
  readonly kind: 'cable'
  readonly material: string
  readonly voltage: number
  readonly amps: number
  /** 1 ブロックで下がる電圧 */
  readonly loss: number
  /** 被覆が溶けて裸の電線になったときに下がる電圧。被覆のないものは持たない */
  readonly bareLoss?: number
}

/** 素材 → 段・電流・損失（1 本の、被覆のある電線の値） */
const WIRES: Readonly<Record<string, readonly [tier: number, amps: number, loss: number]>> = {
  aluminium: [4, 1, 1], annealed_copper: [2, 1, 1], black_steel: [4, 3, 2], blue_alloy: [3, 2, 1], cobalt: [1, 2, 2],
  copper: [2, 1, 2], cupronickel: [2, 1, 1], electrum: [3, 2, 2], enriched_naquadah_trinium_europium_duranide: [8, 16, 0], europium: [9, 2, 32],
  gold: [3, 3, 2], graphene: [5, 1, 1], hssg: [6, 4, 2], indium_tin_barium_titanium_cuprate: [6, 8, 0], iron: [2, 2, 3],
  kanthal: [3, 4, 3], lead: [0, 2, 2], magnesium_diboride: [2, 4, 0], manganese_phosphide: [1, 2, 0], mercury_barium_calcium_cuprate: [3, 4, 0],
  naquadah: [7, 2, 2], naquadah_alloy: [8, 2, 4], nichrome: [4, 4, 4], nickel: [1, 3, 3], niobium_nitride: [6, 1, 1],
  niobium_titanium: [6, 4, 2], osmium: [6, 4, 2], platinum: [5, 2, 1], red_alloy: [0, 1, 0], rtm_alloy: [4, 6, 2],
  ruthenium_trinium_americium_neutronate: [9, 24, 0], samarium_iron_arsenic_oxide: [5, 6, 0], silver: [3, 1, 1], steel: [4, 2, 2], tin: [1, 1, 1],
  trinium: [7, 6, 4], tritanium: [8, 1, 8], tungsten: [5, 2, 2], tungsten_steel: [5, 3, 2], uranium_rhodium_dinaquadide: [7, 8, 0],
  uranium_triplatinum: [4, 6, 0], vanadium_gallium: [7, 4, 2], yttrium_barium_cuprate: [8, 4, 4],
}
const SUPERCONDUCTORS: ReadonlySet<string> = new Set(Object.keys(WIRES).filter((m) => WIRES[m]![2] === 0 && m !== 'red_alloy'))

/** 太さ → 本数と、被覆のない電線の損失の倍率 */
const SIZES: Readonly<Record<string, readonly [count: number, bare: number]>> = { single: [1, 2], double: [2, 2], quadruple: [4, 3], octal: [8, 3], hex: [16, 3] }

function cableOf(path: string): Cable | null {
  const m = /^(.+)_(single|double|quadruple|octal|hex)_(wire|cable)$/.exec(path)
  const wire = m && Object.hasOwn(WIRES, m[1]!) ? WIRES[m[1]!]! : null
  if (!m || !wire) return null
  const material = m[1]!
  const superconductor = SUPERCONDUCTORS.has(material)
  if (superconductor && m[3] === 'cable') return null
  const [tier, amps, loss] = wire
  const [count, bare] = SIZES[m[2]!]!
  // 損失が 0 で超伝導でない素材は、倍率の 0.75 倍（切り捨て）になる
  const lossOf = (factor: number): number => (superconductor ? 0 : loss === 0 ? Math.floor(0.75 * factor) : loss * factor)
  const base = { kind: 'cable', material, voltage: voltageOf(tier), amps: amps * count } as const
  return m[3] === 'wire' ? { ...base, loss: lossOf(bare) } : { ...base, loss: lossOf(1), bareLoss: lossOf(bare) }
}

/** 枠の数（物の材料・物のできる物・液体の材料・液体のできる物）と、タンクの大きさの決まり */
export interface MachineSpec {
  readonly recipe: string
  readonly slots: readonly [itemsIn: number, itemsOut: number, fluidsIn: number, fluidsOut: number]
  readonly tank: 'default' | 'capped' | 'large' | 'fixed'
}

const spec = (slots: MachineSpec['slots'], recipe: string, tank: MachineSpec['tank'] = 'default'): MachineSpec => ({ slots, recipe: `${GT_NAMESPACE}:${recipe}`, tank })

/** 名前 → 機械（GT-SLOTS） */
export const MACHINES: Readonly<Record<string, MachineSpec>> = {
  air_scrubber: spec([1, 3, 1, 3], 'air_scrubber'),
  alloy_smelter: spec([2, 1, 0, 0], 'alloy_smelter'),
  arc_furnace: spec([1, 4, 1, 1], 'arc_furnace', 'capped'),
  assembler: spec([9, 1, 1, 0], 'assembler', 'capped'),
  autoclave: spec([2, 2, 1, 1], 'autoclave', 'capped'),
  bender: spec([2, 1, 0, 0], 'bender'),
  brewery: spec([1, 0, 1, 1], 'brewery', 'capped'),
  canner: spec([2, 2, 1, 1], 'canner'),
  centrifuge: spec([2, 6, 1, 6], 'centrifuge', 'large'),
  chemical_bath: spec([1, 6, 1, 1], 'chemical_bath', 'capped'),
  chemical_reactor: spec([2, 2, 3, 2], 'chemical_reactor', 'fixed'),
  circuit_assembler: spec([6, 1, 1, 0], 'circuit_assembler'),
  compressor: spec([1, 1, 0, 0], 'compressor'),
  cutter: spec([1, 2, 1, 0], 'cutter'),
  distillery: spec([1, 1, 1, 1], 'distillery', 'capped'),
  electric_furnace: { recipe: 'minecraft:smelting', slots: [1, 1, 0, 0], tank: 'default' },
  electrolyzer: spec([2, 6, 1, 6], 'electrolyzer', 'large'),
  electromagnetic_separator: spec([1, 3, 0, 0], 'electromagnetic_separator'),
  extractor: spec([1, 1, 0, 1], 'extractor'),
  extruder: spec([2, 1, 0, 0], 'extruder'),
  fermenter: spec([1, 1, 1, 1], 'fermenter', 'capped'),
  fluid_heater: spec([1, 0, 1, 1], 'fluid_heater', 'capped'),
  fluid_solidifier: spec([1, 1, 1, 0], 'fluid_solidifier', 'capped'),
  forge_hammer: spec([1, 1, 0, 0], 'forge_hammer'),
  forming_press: spec([6, 1, 0, 0], 'forming_press'),
  gas_collector: spec([1, 0, 0, 1], 'gas_collector', 'large'),
  laser_engraver: spec([2, 1, 0, 0], 'laser_engraver'),
  lathe: spec([1, 2, 0, 0], 'lathe'),
  macerator: spec([1, 4, 0, 0], 'macerator'),
  mixer: spec([6, 1, 2, 1], 'mixer', 'capped'),
  ore_washer: spec([2, 3, 1, 0], 'ore_washer'),
  packer: spec([2, 2, 0, 0], 'packer'),
  polarizer: spec([1, 1, 0, 0], 'polarizer'),
  rock_crusher: spec([1, 4, 0, 0], 'rock_breaker'),
  scanner: spec([2, 1, 1, 0], 'scanner'),
  sifter: spec([1, 6, 0, 0], 'sifter'),
  thermal_centrifuge: spec([1, 3, 0, 0], 'thermal_centrifuge'),
  wiremill: spec([2, 1, 0, 0], 'wiremill'),
}

/** 蒸気で動く機械の名前 → 機械（GT-STEAM-SLOTS）。液体の枠はない */
export const STEAM_MACHINES: Readonly<Record<string, MachineSpec>> = {
  alloy_smelter: MACHINES.alloy_smelter!,
  compressor: MACHINES.compressor!,
  extractor: spec([1, 1, 0, 0], 'extractor'),
  forge_hammer: MACHINES.forge_hammer!,
  furnace: MACHINES.electric_furnace!,
  macerator: MACHINES.macerator!,
  rock_crusher: MACHINES.rock_crusher!,
}

export type BoilerFuel = 'solid' | 'liquid' | 'solar'

/** 発電機の名前 → レシピの種類（GT-GENERATOR） */
export const GENERATORS: Readonly<Record<string, string>> = { combustion: 'combustion_generator', steam_turbine: 'steam_turbine', gas_turbine: 'gas_turbine' }

/** タンク 1 つの大きさ（mB。GT-SLOTS） */
export function tankSize(tank: MachineSpec['tank'], tier: number): number {
  if (tank === 'fixed') return 16_000
  const step = Math.min(tier, 3) - 1
  if (tank === 'large') return 32_000 + 16_000 * step
  return tank === 'default' && tier > 3 ? (tier === 4 ? 32_000 : 64_000) : 8000 + 4000 * step
}

/** 発電機の燃料のタンク（mB。GT-GENERATOR） */
export function generatorTank(name: string, tier: number): number {
  return name === 'steam_turbine' ? Math.min(16 * 2 ** (tier - 1), 64) * 1000 : Math.min(4 * 2 ** (tier - 1), 16) * 1000
}

/** 蒸気の機械。段は、低圧が 0、高圧が 1 */
export type SteamBlock =
  | { readonly kind: 'steam'; readonly tier: 0 | 1; readonly name: string; readonly spec: MachineSpec }
  | { readonly kind: 'boiler'; readonly tier: 0 | 1; readonly fuel: BoilerFuel }

/** 素材 → 耐える温度（K）・流せる量・耐えるもの（g 気体、a 酸、c 低温、p プラズマ。GT-PIPE-VALUES） */
export const PIPES: Readonly<Record<string, readonly [heat: number, flow: number, proof: string]>> = {
  aluminium: [1166, 100, 'g'], bronze: [1696, 20, 'g'], chromium: [2180, 35, 'ga'], copper: [1696, 6, 'g'], duranium: [9625, 500, 'gacp'],
  europium: [7750, 300, 'g'], gold: [1671, 25, 'ga'], iridium: [3398, 250, 'gc'], lead: [1200, 32, 'g'], naquadah: [3776, 200, 'gcp'],
  neutronium: [100_000, 5000, 'gacp'], niobium_titanium: [5900, 175, 'g'], polybenzimidazole: [1000, 350, 'g'], polyethylene: [370, 60, 'g'],
  polytetrafluoroethylene: [600, 100, 'ga'], potin: [1456, 40, 'g'], stainless_steel: [2428, 75, 'gac'], steel: [1855, 50, 'g'], tin_alloy: [1572, 20, 'g'],
  titanium: [2426, 150, 'g'], treated_wood: [340, 10, ''], tungsten: [4618, 50, 'gap'], tungsten_carbide: [3837, 200, 'g'], tungsten_steel: [3587, 225, 'g'],
  vanadium_steel: [2073, 50, 'ga'], wood: [340, 5, ''],
}
/** 太さ → 流せる量の倍率と、別々に通せる本数 */
const PIPE_SIZES: Readonly<Record<string, readonly [flow: number, channels: number]>> = { tiny: [1, 1], small: [2, 1], normal: [6, 1], large: [12, 1], huge: [24, 1], quadruple: [2, 4], nonuple: [2, 9] }
/** 素材 → 物のパイプの優先の値と、1 秒に通せる量（64 個が 1。GT-ITEM-PIPE-VALUES） */
const ITEM_PIPES: Readonly<Record<string, readonly [priority: number, rate: number]>> = {
  americium: [64, 64], black_bronze: [1024, 2], brass: [2048, 1], cobalt: [2560, 2], cobalt_brass: [2048, 1], cupronickel: [2048, 1],
  electrum: [1024, 2], magnalium: [1024, 2], nickel: [2048, 1], osmiridium: [64, 32], osmium: [256, 8], platinum: [512, 4],
  polyvinyl_chloride: [512, 4], rose_gold: [1024, 2], sterling_silver: [1024, 2], tin: [4096, 0.5], ultimet: [128, 16],
}
/** 太さ → 通せる量の倍率と、優先の値の倍率。制限つきは、優先の値がさらに 100 倍 */
const ITEM_PIPE_SIZES: Readonly<Record<string, readonly [rate: number, priority: number]>> = { small: [0.5, 1.5], normal: [1, 1], large: [2, 0.75], huge: [4, 0.5] }

function itemPipeOf(path: string): GtBlock | null {
  const m = /^(.+)_(small|normal|large|huge)(_restrictive)?_item_pipe$/.exec(path)
  if (!m || !Object.hasOwn(ITEM_PIPES, m[1]!)) return null
  const [priority, rate] = ITEM_PIPES[m[1]!]!
  const [faster, farther] = ITEM_PIPE_SIZES[m[2]!]!
  return { kind: 'itemPipe', spec: { priority: Math.trunc(priority * farther * (m[3] ? 100 : 1) + 0.5), rate: rate * faster } }
}

/** ドラムの素材 → 入る量（mB。GT-DRUM） */
const DRUMS: Readonly<Record<string, number>> = { wood: 16_000, bronze: 32_000, gold: 32_000, steel: 64_000, aluminium: 128_000, stainless_steel: 256_000, titanium: 512_000, tungsten_steel: 1_024_000 }
/** ドラムの名前の素材 */
const DRUM_NAMES: Readonly<Record<string, string>> = { wooden: 'wood', tungstensteel: 'tungsten_steel' }

function proofOf(material: string): PipeProof {
  const [heat, , proof] = PIPES[material]!
  return { heat, gas: proof.includes('g'), acid: proof.includes('a'), cold: proof.includes('c'), plasma: proof.includes('p') }
}

function pipeOf(path: string): GtBlock | null {
  const m = /^(.+)_(tiny|small|normal|large|huge|quadruple|nonuple)_fluid_pipe$/.exec(path)
  if (m && Object.hasOwn(PIPES, m[1]!)) {
    const [times, channels] = PIPE_SIZES[m[2]!]!
    return { kind: 'pipe', spec: { ...proofOf(m[1]!), capacity: PIPES[m[1]!]![1] * times * 20, channels } }
  }
  const name = /^(.+)_drum$/.exec(path)?.[1]
  const material = name === undefined ? '' : (DRUM_NAMES[name] ?? name)
  return Object.hasOwn(DRUMS, material) ? { kind: 'drum', capacity: DRUMS[material]!, proof: proofOf(material) } : null
}

export type GtBlock =
  | { readonly kind: 'pipe'; readonly spec: PipeSpec }
  | { readonly kind: 'itemPipe'; readonly spec: ItemPipeSpec }
  | { readonly kind: 'drum'; readonly capacity: number; readonly proof: PipeProof }
  | Cable
  | { readonly kind: 'machine'; readonly tier: number; readonly name: string; readonly spec: MachineSpec }
  | { readonly kind: 'generator'; readonly tier: number; readonly name: string; readonly recipe: string }
  | { readonly kind: 'buffer' | 'charger'; readonly tier: number; readonly slots: number }
  | { readonly kind: 'transformer'; readonly tier: number; readonly amps: number }
  | { readonly kind: 'diode' | 'hull'; readonly tier: number }
  | { readonly kind: 'creative' }
  | SteamBlock

function steamOf(path: string): SteamBlock | null {
  const m = /^([lh])p_steam_(.+)$/.exec(path)
  if (!m) return null
  const tier = m[1] === 'h' ? 1 : 0
  const boiler = /^(solid|liquid|solar)_boiler$/.exec(m[2]!)
  if (boiler) return { kind: 'boiler', tier, fuel: boiler[1] as BoilerFuel }
  return Object.hasOwn(STEAM_MACHINES, m[2]!) ? { kind: 'steam', tier, name: m[2]!, spec: STEAM_MACHINES[m[2]!]! } : null
}

const TIERED = /^(ulv|lv|mv|hv|ev|iv|luv|zpm|uv|uhv)_(.+)$/

function parse(path: string): GtBlock | null {
  if (path === 'creative_energy') return { kind: 'creative' }
  const m = TIERED.exec(path)
  if (!m) return steamOf(path) ?? cableOf(path) ?? pipeOf(path) ?? itemPipeOf(path)
  const tier = TIERS.findIndex((t) => t.toLowerCase() === m[1])
  const name = m[2]!
  if (Object.hasOwn(MACHINES, name)) return { kind: 'machine', tier, name, spec: MACHINES[name]! }
  if (Object.hasOwn(GENERATORS, name)) return { kind: 'generator', tier, name, recipe: GENERATORS[name]! }
  const sized = /^(battery_buffer|charger|transformer)_(\d+)[xa]$/.exec(name)
  if (sized) {
    const n = Number(sized[2])
    return sized[1] === 'transformer' ? { kind: 'transformer', tier, amps: n } : { kind: sized[1] === 'charger' ? 'charger' : 'buffer', tier, slots: n }
  }
  return name === 'diode' ? { kind: 'diode', tier } : name === 'machine_hull' ? { kind: 'hull', tier } : null
}

const cache = new Map<string, GtBlock | null>()

/** 電気の計算で扱うブロック。ほかは null */
export function gtBlockOf(id: ResourceLocation): GtBlock | null {
  if (id.namespace !== GT_NAMESPACE) return null
  let block = cache.get(id.path)
  if (block === undefined) cache.set(id.path, (block = parse(id.path)))
  return block
}
