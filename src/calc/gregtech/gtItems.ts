// GregTech の電池の表と、物と液体のタグ（docs/gregtech.md「物」。GT-BATTERY-VALUES・GT-TAGS）。

import type { NbtCompound, NbtTag, RawNbt } from '../../domain/nbt'
import type { RecipeBook } from '../../io/modpack/recipes'
import { nbtBoolean, nbtCompound, nbtNumber, nbtString } from '../nbtValues'
import { maxStackSize } from '../vanillaStackSize'
import type { Battery } from './gtSim'

/** 電池 → 段と容量（EU） */
const BATTERIES: Readonly<Record<string, readonly [tier: number, capacity: number]>> = {
  tantalum_capacitor: [0, 1000],
  lv_sodium_battery: [1, 80_000],
  lv_cadmium_battery: [1, 100_000],
  lv_lithium_battery: [1, 120_000],
  mv_sodium_battery: [2, 360_000],
  mv_cadmium_battery: [2, 400_000],
  mv_lithium_battery: [2, 420_000],
  hv_sodium_battery: [3, 1_200_000],
  hv_cadmium_battery: [3, 1_600_000],
  hv_lithium_battery: [3, 1_800_000],
  energy_crystal: [3, 6_400_000],
  lapotron_crystal: [4, 25_000_000],
  ev_vanadium_battery: [4, 10_240_000],
  iv_vanadium_battery: [5, 40_960_000],
  luv_vanadium_battery: [6, 163_840_000],
  zpm_naquadria_battery: [7, 655_360_000],
  uv_naquadria_battery: [8, 2_621_440_000],
  lapotronic_energy_orb: [5, 250_000_000],
  lapotronic_energy_orb_cluster: [6, 1_000_000_000],
  energy_module: [7, 4_000_000_000],
  energy_cluster: [8, 20_000_000_000],
  zero_point_module: [7, 2_000_000_000_000],
  max_battery: [9, 2 ** 63],
}

export interface Stack {
  readonly id: string
  readonly count: number
  readonly tag: NbtCompound | null
}

const entries = (data: RawNbt | null, key: string): readonly NbtTag[] => {
  const list = data?.value.get(key)
  return list?.type === 'list' ? list.value : []
}

/** 物の入れ物（`{ Size, Items }`。機械の枠は `storage` の中）の中身 */
export function readStacks(data: RawNbt | null): Stack[] {
  return entries(nbtCompound(data, 'storage') ?? data, 'Items').flatMap((t) => {
    const id = t.type === 'compound' ? nbtString(t, 'id') : null
    if (t.type !== 'compound' || id === null) return []
    return [{ id, count: nbtNumber(t, 'Count') ?? 1, tag: nbtCompound(t, 'tag') }]
  })
}

export interface Fluid {
  readonly id: string
  readonly amount: number
}

/** 液体の入れ物（`{ storages: [{ p: { FluidName, Amount } }] }`）の中身 */
export function readFluids(data: RawNbt | null): Fluid[] {
  return entries(data, 'storages').flatMap((t) => {
    const p = t.type === 'compound' ? nbtCompound(t, 'p') : null
    const id = nbtString(p, 'FluidName')
    const amount = nbtNumber(p, 'Amount') ?? 0
    return id !== null && id !== 'minecraft:empty' && amount > 0 ? [{ id, amount }] : []
  })
}

/** 電池として読む。電池でないか、2 個以上の山なら null（GT-BATTERY-VALUES） */
export function batteryOf(s: Stack): Battery | null {
  const name = s.id.startsWith('gtceu:') ? s.id.slice(6) : ''
  if (!Object.hasOwn(BATTERIES, name) || s.count !== 1) return null
  const [tier, initial] = BATTERIES[name]!
  const capacity = nbtNumber(s.tag, 'MaxCharge') ?? initial
  const infinite = nbtBoolean(s.tag, 'Infinite') ?? false
  return { id: s.id, tier, capacity, charge: infinite ? capacity : Math.min(nbtNumber(s.tag, 'Charge') ?? 0, capacity), infinite }
}

/** タグの組 → 物の名前。`%` に素材の名前が入る */
const FORMS: Readonly<Record<string, string>> = {
  raw_materials: 'raw_%',
  refined_ores: 'refined_%_ore',
  purified_ores: 'purified_%_ore',
  crushed_ores: 'crushed_%_ore',
  hot_ingots: 'hot_%_ingot',
  dense_plates: 'dense_%_plate',
  double_plates: 'double_%_plate',
  'rods/long': 'long_%_rod',
  small_springs: 'small_%_spring',
  fine_wires: 'fine_%_wire',
  small_gears: 'small_%_gear',
  lenses: '%_lens',
  storage_blocks: '%_block',
  ...Object.fromEntries(['ingot', 'gem', 'dust', 'nugget', 'plate', 'round', 'foil', 'rod', 'bolt', 'screw', 'ring', 'spring', 'rotor', 'gear', 'frame'].map((n) => [`${n}s`, `%_${n}`])),
  ...Object.fromEntries(['chipped', 'flawed', 'flawless', 'exquisite'].map((n) => [`${n}_gems`, `${n}_%_gem`])),
  ...Object.fromEntries(['small', 'tiny', 'impure', 'pure'].map((n) => [`${n}_dusts`, `${n}_%_dust`])),
}

const mc = (path: string): string => `minecraft:${path}`
const gt = (path: string): string => `gtceu:${path}`
const METALS = ['copper', 'gold', 'iron'] as const

/** 名前の決まりに合わないタグ（GT-TAGS）。Minecraft の物を素材にするものと、回路など */
const SPECIAL: Readonly<Record<string, readonly string[]>> = {
  'forge:dusts/blaze': [mc('blaze_powder')],
  'forge:dusts/bone': [mc('bone_meal')],
  'forge:dusts/glowstone': [mc('glowstone_dust')],
  'forge:dusts/gunpowder': [mc('gunpowder')],
  'forge:dusts/redstone': [mc('redstone')],
  'forge:dusts/sugar': [mc('sugar')],
  'forge:gems/amethyst': [mc('amethyst_shard')],
  'forge:gems/lapis': [mc('lapis_lazuli')],
  'forge:gems/nether_quartz': [mc('quartz')],
  ...Object.fromEntries(['charcoal', 'coal', 'diamond', 'echo_shard', 'emerald', 'ender_eye', 'ender_pearl', 'flint', 'nether_star'].map((n) => [`forge:gems/${n}`, [mc(n)]])),
  ...Object.fromEntries([...METALS, 'netherite'].map((n) => [`forge:ingots/${n}`, [mc(`${n}_ingot`)]])),
  ...Object.fromEntries(METALS.map((n) => [`forge:raw_materials/${n}`, [mc(`raw_${n}`)]])),
  ...Object.fromEntries(METALS.map((n) => [`forge:storage_blocks/raw_${n}`, [mc(`raw_${n}_block`)]])),
  ...Object.fromEntries(['amethyst', 'coal', 'copper', 'diamond', 'emerald', 'gold', 'iron', 'lapis', 'redstone'].map((n) => [`forge:storage_blocks/${n}`, [mc(`${n}_block`)]])),
  'forge:storage_blocks/nether_quartz': [mc('quartz_block')],
  'forge:storage_blocks/wax': [mc('honeycomb_block')],
  'forge:storage_blocks/glass': [mc('glass')],
  'forge:storage_blocks/glowstone': [mc('glowstone')],
  'forge:storage_blocks/ice': [mc('ice')],
  'forge:storage_blocks/concrete': [gt('light_concrete'), gt('dark_concrete')],
  'forge:ingots/wax': [mc('honeycomb')],
  'forge:nuggets/gold': [mc('gold_nugget')],
  'forge:nuggets/iron': [mc('iron_nugget')],
  'forge:plates/paper': [mc('paper')],
  'forge:rods/blaze': [mc('blaze_rod')],
  'forge:rods/wood': [mc('stick')],
  'forge:grain/wheat': [gt('wheat_dust')],
  'forge:dough': [gt('dough')],
  ...Object.fromEntries(
    ['black', 'blue', 'brown', 'cyan', 'gray', 'green', 'light_blue', 'light_gray', 'lime', 'magenta', 'orange', 'pink', 'purple', 'red', 'white', 'yellow'].map((c) => [
      `forge:dyes/${c}`,
      [mc(`${c}_dye`), gt(`chemical_${c}_dye`)],
    ]),
  ),
  ...Object.fromEntries(
    Object.entries({ black: [], blue: ['sapphire'], brown: [], cyan: [], gray: [], green: ['emerald'], light_blue: ['diamond'], lime: [], orange: [], pink: [], purple: ['amethyst'], red: ['ruby'], yellow: [] }).map(
      ([color, gems]: [string, string[]]) => [`forge:lenses/${color}`, [...gems, `${color}_glass`].map((n) => gt(`${n}_lens`))],
    ),
  ),
  'forge:lenses/white': [gt('glass_lens'), gt('nether_star_lens')],
  ...Object.fromEntries(
    Object.entries({
      ulv: 'vacuum_tube nand_chip',
      lv: 'basic_electronic_circuit basic_integrated_circuit microchip_processor',
      mv: 'good_electronic_circuit good_integrated_circuit micro_processor',
      hv: 'advanced_integrated_circuit micro_processor_assembly nano_processor',
      ev: 'micro_processor_computer nano_processor_assembly quantum_processor',
      iv: 'micro_processor_mainframe nano_processor_computer quantum_processor_assembly crystal_processor',
      luv: 'nano_processor_mainframe quantum_processor_computer crystal_processor_assembly wetware_processor',
      zpm: 'quantum_processor_mainframe crystal_processor_computer wetware_processor_assembly',
      uv: 'crystal_processor_mainframe wetware_processor_computer',
      uhv: 'wetware_processor_mainframe',
    }).map(([tier, ids]) => [`gtceu:circuits/${tier}`, ids.split(' ').map(gt)]),
  ),
  ...Object.fromEntries(['capacitor', 'diode', 'inductor', 'resistor', 'transistor'].map((n) => [`gtceu:${n}s`, [gt(n), gt(`smd_${n}`)]])),
  'gtceu:rubber_logs': ['rubber_log', 'stripped_rubber_log', 'rubber_wood', 'stripped_rubber_wood'].map(gt),
}

/** GregTech の物の名前の決まりで、タグに入る物。決まりになければ null */
function formOf(tag: string): string | null {
  const m = /^forge:(.+)\/([^/]+)$/.exec(tag)
  return m && Object.hasOwn(FORMS, m[1]!) ? gt(FORMS[m[1]!]!.replace('%', m[2]!)) : null
}

/** タグに入る物（GT-TAGS）。GregTech は起動のときにタグを作るので、jar のタグのほかに、名前の決まりで調べる */
export function itemsOfTag(book: RecipeBook | null, tag: string): readonly string[] {
  const made = Object.hasOwn(SPECIAL, tag) ? SPECIAL[tag]! : [formOf(tag)].filter((id) => id !== null)
  return [...(book?.itemTags[tag] ?? []), ...made]
}
export const itemInTag = (book: RecipeBook | null, tag: string, id: string): boolean => itemsOfTag(book, tag).includes(id)

/** 液体がタグに入るか（GT-TAGS） */
export function fluidInTag(book: RecipeBook | null, tag: string, id: string): boolean {
  if (book?.fluidTags?.[tag]?.includes(id)) return true
  return fluidOfTag(tag) === id
}

/** 液体のタグと同じ名前の液体 */
export function fluidOfTag(tag: string): string | null {
  const name = tag.startsWith('forge:') ? tag.slice(6) : null
  return name === null ? null : name === 'water' || name === 'lava' ? mc(name) : gt(name)
}

/** GT の物の重なる最大の数が 64 でないもの。名前の終わり方で決まる（GT-STACK） */
const STACKS: readonly (readonly [RegExp, number])[] = [
  [/_spray_can$|_(helmet|boots|leggings|chestplate|headpiece|chestpiece|lighter|bucket)$|^(matchbox|mask_filter|turbine_rotor)$/, 1],
  [/^dense_.*_plate$/, 7],
  [/^(double_.*_plate|flawless_.*_gem|tungsten_steel_fluid_cell)$/, 32],
  [/^exquisite_.*_gem$|^(?!small_).*_(gear|rotor|screwdriver_tip|drill_head|chainsaw_head|wrench_tip|wire_cutter_head|buzz_saw_blade)$/, 16],
]

/** 1つの枠に重なる最大の数 */
export function stackSize(id: string): number {
  const name = id.startsWith('gtceu:') ? id.slice(6) : null
  if (name === null) return maxStackSize(id) ?? 64
  return name === 'empty_spray_can' ? 64 : (STACKS.find(([pattern]) => pattern.test(name))?.[1] ?? 64)
}
