// 実際に使う規模の TechReborn の設計図 5 つ（docs/verification.md「完了の基準」の条件 4）。コードで組む。
import { nbt } from '../../../src/domain/nbt'
import type { Vec3 } from '../../../src/domain/vec3'
import { shapeCells } from '../../../src/calc/techreborn/trShapes'
import { cell, type ItemSpec, type MachineOptions, type TrBuild } from './trBuild'

export interface TrPlant {
  readonly id: string
  readonly title: string
  /** 作る量（E/t） */
  readonly made: number
  /** 電気が足りないはずの機械の数 */
  readonly short: number
  build(b: TrBuild): void
}

const COBBLE: Record<number, ItemSpec> = { 0: { id: 'minecraft:cobblestone', count: 64 } }
const COAL: MachineOptions = { items: { 0: { id: 'minecraft:coal', count: 64 } } }
const fluid = (name: string, id: string): MachineOptions => ({ tank: { name, fluid: id, mb: 16_000 } })

/** 電線の片側に、機械を並べる */
function row(b: TrBuild, from: Vec3, count: number, id: string, o: MachineOptions = {}): void {
  for (let i = 0; i < count; i++) b.machine([from[0] + i, from[1], from[2]], id, o)
}

/** 北向きの高炉。工業用のケーシングで組む */
function blastFurnace(b: TrBuild, pos: Vec3): void {
  b.machine(pos, 'industrial_blast_furnace', { items: { 0: { id: 'techreborn:refined_iron_ingot', count: 64 }, 1: { id: 'techreborn:coal_dust', count: 64 } } })
  for (const c of shapeCells(pos, 'north', 'blastFurnace')) if (c.wants === '機械ケーシング') b.casing(c.pos, 'industrial')
}

export const TR_PLANTS: readonly TrPlant[] = [
  {
    id: 'plant-solar',
    title: '太陽光 12 枚と蓄電機、変圧器で動かす粉砕機と電気炉 16 台',
    made: 12 * 24,
    short: 0,
    build: (b) => {
      for (let i = 0; i < 2; i++) row(b, [0, 1, i * 2], 6, 'industrial_solar_panel')
      b.line([0, 1, 1], 0, 7, 'gold_cable')
      b.machine([7, 1, 1], 'medium_voltage_su', { facing: 'east', energy: 1_000_000 }).cable([8, 1, 1], 'copper_cable')
      b.machine([9, 1, 1], 'lv_transformer', { facing: 'west' }).line([10, 1, 1], 0, 8)
      row(b, [10, 1, 0], 8, 'grinder', { items: COBBLE })
      row(b, [10, 1, 2], 8, 'electric_furnace', { items: COBBLE })
    },
  },
  {
    id: 'plant-steel',
    title: 'ガスタービン 10 台と、高炉、圧縮機の製鉄所',
    made: 160,
    short: 0,
    build: (b) => {
      b.line([0, 3, 1], 0, 12, 'gold_cable')
      row(b, [0, 3, 0], 10, 'gas_turbine', fluid('GasTurbineBlockEntity', 'techreborn:methane'))
      blastFurnace(b, [5, 3, 2])
      row(b, [0, 3, 2], 3, 'grinder', { items: COBBLE, upgrades: ['overclocker'] })
      row(b, [9, 3, 2], 3, 'electric_furnace', { items: COBBLE, upgrades: ['overclocker', 'overclocker'] })
    },
  },
  {
    id: 'plant-ore',
    title: 'ディーゼル発電機 8 台と、工業用粉砕機、真空冷凍庫の鉱石処理',
    made: 160,
    short: 0,
    build: (b) => {
      b.line([0, 6, 1], 0, 16, 'copper_cable')
      row(b, [0, 6, 0], 8, 'diesel_generator', fluid('DieselGeneratorBlockEntity', 'techreborn:diesel'))
      b.machine([3, 6, 2], 'industrial_grinder', { items: { 0: { id: 'minecraft:gold_ore', count: 64 } }, ...fluid('IndustrialGrinderBlockEntity', 'minecraft:water') })
      for (const c of shapeCells([3, 6, 2], 'north', 'grinder')) {
        if (c.wants === '水') b.block(c.pos, 'minecraft:water', { level: '0' })
        else b.casing(c.pos, c.wants.startsWith('基本') ? 'basic' : 'advanced')
      }
      b.machine([12, 6, 2], 'vacuum_freezer', { items: { 0: { id: 'minecraft:ice', count: 64 } } })
      for (const c of shapeCells([12, 6, 2], 'north', 'vacuumFreezer')) if (c.wants !== '空気') b.casing(c.pos, c.wants.startsWith('発展') ? 'advanced' : 'industrial')
    },
  },
  {
    id: 'plant-short',
    title: '燃料の発電機 3 台に、粉砕機 20 台をつないだ、電気の足りない工場',
    made: 30,
    short: 20,
    build: (b) => {
      b.line([0, 1, 1], 0, 12)
      row(b, [0, 1, 0], 3, 'solid_fuel_generator', COAL)
      row(b, [3, 1, 0], 9, 'grinder', { items: COBBLE })
      row(b, [0, 1, 2], 11, 'grinder', { items: COBBLE })
    },
  },
  {
    id: 'plant-fusion',
    title: '動いている核融合炉と、lapotronic_su、粉砕機 11 台',
    made: 16_384,
    short: 0,
    build: (b) => {
      const pos: Vec3 = [8, 2, 8]
      b.machine(pos, 'fusion_control_computer', { items: { 0: cell('techreborn:deuterium'), 1: cell('techreborn:tritium') }, data: { size: nbt.int(6), hasStartedCrafting: nbt.byte(1), hasActiveRecipe: nbt.byte(1) } }).ring(pos, 6)
      b.line([8, 3, 8], 0, 8, 'superconductor_cable')
      b.machine([16, 3, 8], 'lapotronic_su', { facing: 'south', energy: 1_000_000 })
      for (let x = 16; x < 20; x++) for (let y = 4; y < 8; y++) for (let z = 6; z < 8; z++) b.block([x, y, z], 'techreborn:lsu_storage')
      b.block([16, 4, 8], 'techreborn:lsu_storage')
      b.line([11, 3, 9], 0, 6)
      row(b, [11, 3, 10], 6, 'grinder', { items: COBBLE })
      row(b, [11, 4, 9], 5, 'grinder', { items: COBBLE })
    },
  },
]
