// TechReborn の試験台。1つずつ画面なしのサーバーに置いて、計算の値と比べる（docs/techreborn.md「ゲームと比べる」）。
import { HORIZONTAL_DIRECTIONS, DIRECTIONS, directionVector, oppositeDirection, type Direction } from '../../../src/domain/direction'
import { nbt } from '../../../src/domain/nbt'
import { addVec3, type Vec3 } from '../../../src/domain/vec3'
import { CABLE_RATES, GENERATORS, MACHINES, TRANSFORMERS, type ShapeId } from '../../../src/calc/techreborn/trBlocks'
import { fusionRing, shapeCells } from '../../../src/calc/techreborn/trShapes'
import { parseSnbtCompound } from '../../../src/io/nbt/snbt'
import type { PoweredIngredient, ProcessingRecipe, RecipeBook } from '../../../src/io/modpack/recipes'
import type { BlueprintFixture } from '../blueprintFixture'
import { TR_PLANTS } from './trPlants'
import { cell, TrBuild, type ItemSpec, type MachineOptions } from './trBuild'

export interface TrRig {
  readonly id: string
  readonly rules: readonly string[]
  readonly fixture: BlueprintFixture
  /** 測り終える前に材料がなくなるか、できた物の枠がふさがる。動いた長さは比べない */
  readonly runsOut?: true
}

const DOWNLINE: Vec3 = [1, 1, 1]
const rig = (id: string, rules: readonly string[], build: (b: TrBuild) => void): TrRig => {
  const b = new TrBuild()
  build(b)
  return { id, rules, fixture: b.done() }
}
const at = (pos: Vec3, d: Direction, n = 1): Vec3 => addVec3(pos, directionVector(d).map((v) => v * n) as unknown as Vec3)

/** 電気が尽きない出どころ。north から出す */
const battery = (b: TrBuild, pos: Vec3, output: number, facing: Direction = 'north'): TrBuild =>
  b.machine(pos, 'adjustable_su', { facing, energy: 100_000_000, data: { output: nbt.int(output) } })
/** 空の蓄電機。north 以外で受ける */
const sink = (b: TrBuild, pos: Vec3, facing: Direction = 'north'): TrBuild => b.machine(pos, 'adjustable_su', { facing, data: { output: nbt.int(0) } })
/** 圧縮機に入れて長く動かす物 */
const WORK: Record<number, ItemSpec> = { 0: { id: 'minecraft:cobblestone', count: 64 } }
const worker = (b: TrBuild, pos: Vec3, o: MachineOptions = {}): TrBuild => b.machine(pos, 'grinder', { items: WORK, ...o })

function sourceRigs(): TrRig[] {
  const rigs: TrRig[] = []
  for (const [id, spec] of Object.entries(GENERATORS)) {
    const fuels = spec.kind === 'fluid' ? Object.keys(spec.fuels!) : [null]
    for (const [i, fluid] of fuels.entries()) {
      const o: MachineOptions = fluid ? { tank: { name: spec.tank!, fluid, mb: 10_000 } } : spec.kind === 'solid' ? { items: { 0: { id: 'minecraft:coal', count: 64 } } } : {}
      const rule = { solid: 'FUEL', fluid: 'FLUID', water: 'WATER', wind: 'WIND', egg: 'EGG', sun: 'SUN', creative: 'SUN', rod: 'ROD' }[spec.kind]
      rigs.push(rig(`gen-${id}-${i}`, [`TR-GEN-${rule}`], (b) => b.machine([1, 1, 1], id, o)))
      rigs.push(rig(`gen-${id}-${i}-sink`, [`TR-GEN-${rule}`, 'TR-DIRECT'], (b) => sink(b.machine([1, 1, 1], id, o), [2, 1, 1])))
    }
  }
  rigs.push(rig('gen-solid-empty', ['TR-GEN-FUEL'], (b) => b.machine([1, 1, 1], 'solid_fuel_generator')))
  rigs.push(rig('gen-solid-burning', ['TR-GEN-FUEL'], (b) => b.machine([1, 1, 1], 'solid_fuel_generator', { data: { BurnTime: nbt.int(30_000), TotalBurnTime: nbt.int(30_000) } })))
  rigs.push(rig('gen-fluid-empty', ['TR-GEN-FLUID'], (b) => b.machine([1, 1, 1], 'thermal_generator')))
  rigs.push(rig('gen-fluid-wrong', ['TR-GEN-FLUID'], (b) => b.machine([1, 1, 1], 'thermal_generator', { tank: { name: 'ThermalGeneratorBlockEntity', fluid: 'minecraft:water', mb: 8000 } })))
  for (let n = 1; n <= 4; n++) {
    rigs.push(rig(`gen-water-${n}`, ['TR-GEN-WATER'], (b) => {
      const mill: Vec3 = [2, 1, 2]
      b.machine(mill, 'water_mill')
      // 水が流れ出さないように、周りと下をガラスで囲む
      for (let x = 0; x <= 4; x++) for (let z = 0; z <= 4; z++) b.block([x, 0, z], 'minecraft:glass')
      HORIZONTAL_DIRECTIONS.forEach((d, i) => {
        const p = at(mill, d)
        if (i >= n) return
        b.block(p, 'minecraft:water', { level: '0' })
        for (const e of HORIZONTAL_DIRECTIONS) if (e !== oppositeDirection(d)) b.block(at(p, e), 'minecraft:glass')
      })
    }))
  }
  rigs.push(rig('gen-water-logged', ['TR-GEN-WATER'], (b) => b.machine([1, 1, 1], 'water_mill').block([2, 1, 1], 'minecraft:oak_slab', { type: 'bottom', waterlogged: 'true' }).block([1, 0, 1], 'minecraft:water', { level: '0' })))
  rigs.push(rig('gen-egg', ['TR-GEN-EGG'], (b) => b.machine([1, 1, 1], 'dragon_egg_syphon').block([1, 2, 1], 'minecraft:dragon_egg')))
  return rigs
}

function flowRigs(): TrRig[] {
  const rigs: TrRig[] = []
  // 電線の太さと長さ。片側から入れて、反対側の蓄電機で受ける
  for (const id of Object.keys(CABLE_RATES)) {
    for (const length of [1, 5]) {
      rigs.push(rig(`cable-${id}-${length}`, ['TR-CABLE-RATE', 'TR-CABLE-NET'], (b) => sink(battery(b, [0, 1, 1], 8192, 'east').line([1, 1, 1], 0, length, id), [length + 1, 1, 1])))
    }
  }
  // 入れる口が2つ・3つ。1面ずつの上限と、電線1本の容量の上限
  for (const [id, length] of [['tin_cable', 1], ['copper_cable', 1], ['copper_cable', 4]] as const) {
    for (const sides of [2, 3]) {
      rigs.push(rig(`cable-many-${id}-${length}-${sides}`, ['TR-CABLE-RATE'], (b) => {
        b.line([1, 1, 1], 0, length, id)
        battery(b, [0, 1, 1], 8192, 'east')
        if (sides > 1) battery(b, [1, 2, 1], 8192, 'down')
        if (sides > 2) battery(b, [1, 0, 1], 8192, 'up')
        sink(b, [length + 1, 1, 1])
        sink(b, [length, 1, 2])
        if (sides > 2) sink(b, [length, 1, 0], 'up')
      }))
    }
  }
  // 種類の違う電線の境目
  const ids = Object.keys(CABLE_RATES)
  for (const a of ids) {
    for (const c of ids) {
      if (a >= c) continue
      rigs.push(rig(`joint-${a}-${c}`, ['TR-CABLE-NET', 'TR-CABLE-LOOK'], (b) => sink(battery(b, [0, 1, 1], 8192, 'east').cable([1, 1, 1], a).cable([2, 1, 1], c), [3, 1, 1])))
    }
  }
  // 電線を枝分かれさせて、機械を並べる
  for (const n of [1, 3, 6, 9]) {
    rigs.push(rig(`branch-${n}`, ['TR-FLOW'], (b) => {
      battery(b, [0, 1, 1], 32, 'east').line([1, 1, 1], 0, n)
      for (let i = 0; i < n; i++) worker(b, [1 + i, 1, 2])
    }))
  }
  // 隣どうしで渡す。蓄電機と変圧器の向き
  for (const facing of DIRECTIONS) {
    for (const id of ['low_voltage_su', 'medium_voltage_su', 'high_voltage_su', 'adjustable_su', 'interdimensional_su', 'lapotronic_su']) {
      rigs.push(rig(`storage-${id}-${facing}`, ['TR-STORAGE', 'TR-DIRECT', 'TR-NO-SOURCE'], (b) => {
        b.machine(DOWNLINE, id, { facing, energy: id === 'interdimensional_su' ? 0 : 40_000 })
        for (const d of DIRECTIONS) worker(b, at(DOWNLINE, d))
      }))
    }
    for (const id of Object.keys(TRANSFORMERS)) {
      rigs.push(rig(`transformer-${id}-${facing}`, ['TR-TRANSFORMER'], (b) => {
        battery(b, at(DOWNLINE, 'up'), 8192, 'down')
        b.machine(DOWNLINE, id, { facing })
        for (const d of DIRECTIONS) if (d !== 'up') sink(b, at(DOWNLINE, d), d)
      }))
    }
  }
  for (const id of Object.keys(TRANSFORMERS)) {
    rigs.push(rig(`transformer-rate-${id}`, ['TR-TRANSFORMER'], (b) => {
      battery(b, [1, 1, 0], 8192, 'south').machine([1, 1, 1], id, { facing: 'north' })
      sink(b, [1, 1, 2], 'south')
    }))
  }
  rigs.push(rig('idsu-pair', ['TR-IDSU'], (b) => {
    const owner = { ownerUdid: nbt.string('00000000-0000-0000-0000-00000000000a') }
    battery(b, [0, 1, 0], 8192, 'east').machine([1, 1, 0], 'interdimensional_su', { facing: 'up', data: owner })
    b.machine([5, 1, 0], 'interdimensional_su', { facing: 'east', data: owner })
    sink(b, [6, 1, 0])
  }))
  for (const upgrades of [0, 1, 2, 4]) {
    rigs.push(rig(`aesu-super-${upgrades}`, ['TR-AESU'], (b) => b.machine([1, 1, 1], 'adjustable_su', { energy: 1000, upgrades: Array<string>(upgrades).fill('superconductor'), data: { output: nbt.int(1_000_000) } })))
  }
  rigs.push(rig('aesu-empty', ['TR-AESU'], (b) => b.machine([1, 1, 1], 'adjustable_su')))
  for (const n of [0, 1, 31, 32, 127, 128]) {
    rigs.push(rig(`lesu-${n}`, ['TR-LESU'], (b) => {
      b.machine([0, 1, 0], 'lapotronic_su', { facing: 'west', energy: 5000 })
      for (let i = 0; i < n; i++) b.block([1 + (i % 6), 1 + Math.floor(i / 36), Math.floor((i % 36) / 6)], 'techreborn:lsu_storage')
    }))
  }
  // 発電機と機械の数の組み合わせ。足りる・ためた分だけ・足りない
  for (const [name, gens, machines, energy] of [['enough', 2, 1, 0], ['short', 1, 4, 0], ['battery', 1, 4, 30_000], ['none', 0, 2, 0]] as const) {
    rigs.push(rig(`supply-${name}`, ['TR-FLOW', 'TR-NO-SOURCE'], (b) => {
      b.line([0, 1, 1], 0, 6)
      for (let i = 0; i < gens; i++) b.machine([i, 1, 0], 'solid_fuel_generator', { items: { 0: { id: 'minecraft:coal', count: 64 } } })
      for (let i = 0; i < machines; i++) worker(b, [i, 1, 2])
      if (energy) b.machine([6, 1, 1], 'low_voltage_su', { facing: 'west', energy })
    }))
  }
  // 変圧器を逆に置いて、届かない機械
  for (const facing of ['east', 'west'] as const) {
    rigs.push(rig(`transformer-turned-${facing}`, ['TR-TRANSFORMER', 'TR-FLOW'], (b) => worker(battery(b, [0, 1, 1], 128, 'east').machine([1, 1, 1], 'lv_transformer', { facing }), [2, 1, 1])))
  }
  for (const facing of DIRECTIONS) {
    for (const id of ['lamp_incandescent', 'lamp_led']) {
      rigs.push(rig(`lamp-${id}-${facing}`, ['TR-LAMP'], (b) => {
        b.machine(DOWNLINE, id, { facing })
        battery(b, at(DOWNLINE, oppositeDirection(facing)), 32, facing)
        b.machine([5, 1, 1], id, { facing })
        battery(b, at([5, 1, 1], facing), 32, oppositeDirection(facing))
      }))
    }
  }
  return rigs
}

const UPGRADE_SETS: readonly (readonly string[])[] = [
  [],
  ['overclocker'],
  ['overclocker', 'overclocker'],
  ['overclocker', 'overclocker', 'overclocker', 'overclocker'],
  ['transformer'],
  ['transformer', 'transformer', 'transformer', 'transformer'],
  ['transformer', 'overclocker', 'energy_storage'],
  ['energy_storage', 'energy_storage'],
  ['muffler', 'superconductor'],
]

/** 機械ごとの、アップグレード・赤石・受け取り */
function machineRigs(): TrRig[] {
  const rigs: TrRig[] = []
  for (const id of Object.keys(MACHINES)) {
    UPGRADE_SETS.forEach((upgrades, i) => {
      rigs.push(rig(`upgrade-${id}-${i}`, ['TR-UPGRADE', 'TR-TIER', 'TR-MACHINE-IN'], (b) => b.block([0, 0, 0], 'minecraft:stone').machine([0, 1, 0], id, { upgrades, energy: 500 })))
    })
  }
  for (const [i, upgrades] of UPGRADE_SETS.entries()) {
    const line: [string, Record<number, ItemSpec>][] = [
      ['grinder', WORK],
      ['electric_furnace', WORK],
      ['rolling_machine', { 0: { id: 'minecraft:iron_ingot', count: 64 }, 2: { id: 'minecraft:iron_ingot', count: 64 }, 4: { id: 'minecraft:iron_ingot', count: 64 }, 6: { id: 'minecraft:iron_ingot', count: 64 }, 8: { id: 'minecraft:iron_ingot', count: 64 } }],
      ['recycler', WORK],
    ]
    for (const [id, items] of line) {
      const r = rig(`speed-${id}-${i}`, ['TR-UPGRADE', 'TR-RECIPE-TIME'], (b) => battery(b.machine([0, 1, 0], id, { upgrades, items }), [0, 1, 1], 8192))
      rigs.push(i === 3 ? { ...r, runsOut: true } : r)
    }
  }
  for (const part of ['recipe_processing', 'power_io'] as const) {
    for (const mode of [0, 1, 2]) {
      for (const signal of [false, true]) {
        for (const id of ['grinder', 'electric_furnace']) {
          rigs.push(rig(`redstone-${part}-${mode}-${signal}-${id}`, ['TR-REDSTONE'], (b) => {
            battery(b.machine([0, 1, 0], id, { redstone: { [part]: mode }, items: WORK }), [0, 1, 1], 32)
            if (signal) b.block([0, 0, 0], 'minecraft:redstone_block')
          }))
        }
      }
    }
  }
  for (const [i, items] of (
    [
      { 0: { id: 'minecraft:oak_planks', count: 64 }, 3: { id: 'minecraft:oak_planks', count: 64 } },
      { 0: { id: 'minecraft:diamond', count: 64 } },
      { 0: { id: 'minecraft:cobblestone', count: 1 }, 1: { id: 'minecraft:cobblestone', count: 1 } },
      { 4: { id: 'minecraft:oak_log', count: 64 } },
      { 1: { id: 'minecraft:paper', count: 64 }, 2: { id: 'minecraft:leather', count: 64 }, 7: { id: 'minecraft:paper', count: 64 }, 8: { id: 'minecraft:paper', count: 64 } },
      { 2: { id: 'minecraft:oak_planks', count: 64 }, 4: { id: 'minecraft:oak_planks', count: 64 }, 5: { id: 'minecraft:oak_planks', count: 64 }, 6: { id: 'minecraft:oak_planks', count: 64 }, 7: { id: 'minecraft:oak_planks', count: 64 }, 8: { id: 'minecraft:oak_planks', count: 64 } },
      { 4: { id: 'minecraft:oak_log', count: 64 }, 9: { id: 'minecraft:oak_planks', count: 60 } },
    ] as Record<number, ItemSpec>[]
  ).entries()) {
    rigs.push(rig(`autocraft-${i}`, ['TR-AUTOCRAFT'], (b) => battery(b.machine([0, 1, 0], 'auto_crafting_table', { items }), [0, 1, 1], 32)))
  }
  rigs.push(rig('recycler-stick', ['TR-RECYCLER'], (b) => battery(b.machine([0, 1, 0], 'recycler', { items: { 0: { id: 'minecraft:stick', count: 64 } } }), [0, 1, 1], 32)))
  rigs.push({ runsOut: true, ...rig('recycler-snowball', ['TR-RECYCLER'], (b) => battery(b.machine([0, 1, 0], 'recycler', { items: { 0: { id: 'minecraft:snowball', count: 16 } } }), [0, 1, 1], 32)) })
  return rigs
}

/** 形を組む機械 → 機械の ID（1つの形に2つあるものは、両方で確かめる） */
const SHAPED: readonly (readonly [Exclude<ShapeId, 'fusion'>, string])[] = Object.entries(MACHINES).flatMap(([id, m]) => (m.shape ? [[m.shape as Exclude<ShapeId, 'fusion'>, id] as const] : []))

/** 形のマスに置くブロック。wants は画面に出す名前 */
function fill(b: TrBuild, pos: Vec3, wants: string, tier: 'basic' | 'advanced' | 'industrial' = 'basic'): void {
  if (wants.startsWith('基本')) b.casing(pos, 'basic')
  else if (wants.startsWith('発展')) b.casing(pos, 'advanced')
  else if (wants.startsWith('工業')) b.casing(pos, 'industrial')
  else if (wants === '機械ケーシング') b.casing(pos, tier)
  else if (wants === '水') b.block(pos, 'minecraft:water', { level: '0' })
  else if (wants.includes('ランプ')) b.machine(pos, 'lamp_led', { facing: 'down', energy: 33, props: { active: 'true' } })
}

const ORIGIN: Vec3 = [10, 5, 10]

function shaped(b: TrBuild, id: string, shape: Exclude<ShapeId, 'fusion'>, facing: Direction, o: MachineOptions = {}, tier: 'basic' | 'advanced' | 'industrial' = 'basic', skip = -1): TrBuild {
  b.machine(ORIGIN, id, { facing, ...o })
  shapeCells(ORIGIN, facing, shape).forEach((c, i) => i !== skip && fill(b, c.pos, c.wants, tier))
  if (shape === 'greenhouse') for (const c of shapeCells(ORIGIN, facing, shape)) battery(b, at(c.pos, 'up'), 32, 'down')
  return b
}

function shapeRigs(): TrRig[] {
  const rigs: TrRig[] = []
  for (const [shape, id] of SHAPED) {
    for (const facing of HORIZONTAL_DIRECTIONS) {
      rigs.push(rig(`shape-${id}-${facing}`, ['TR-SHAPE'], (b) => shaped(b, id, shape, facing)))
    }
    shapeCells(ORIGIN, 'east', shape).forEach((_, i) => {
      rigs.push(rig(`shape-${id}-missing-${i}`, ['TR-SHAPE'], (b) => shaped(b, id, shape, 'east', {}, 'basic', i)))
      rigs.push(rig(`shape-${id}-wrong-${i}`, ['TR-SHAPE'], (b) => {
        shaped(b, id, shape, 'south', {}, 'basic', i)
        b.block(shapeCells(ORIGIN, 'south', shape)[i]!.pos, 'minecraft:stone')
      }))
    })
  }
  const inner = shapeCells(ORIGIN, 'north', 'blastFurnace').filter((c) => c.wants.includes('溶岩')).map((c) => c.pos)
  for (const tier of ['basic', 'advanced', 'industrial'] as const) {
    for (const lava of [[], [0], [0, 1]]) {
      rigs.push(rig(`heat-${tier}-${lava.length}`, ['TR-HEAT'], (b) => {
        shaped(b, 'industrial_blast_furnace', 'blastFurnace', 'north', {}, tier)
        for (const i of lava) b.block(inner[i]!, 'minecraft:lava', { level: '0' })
      }))
    }
    rigs.push(rig(`heat-${tier}-neighbor`, ['TR-HEAT'], (b) => {
      shaped(b, 'industrial_blast_furnace', 'blastFurnace', 'north', {}, tier)
      const top = Math.max(...shapeCells(ORIGIN, 'north', 'blastFurnace').map((c) => c.pos[1]))
      b.casing([ORIGIN[0], top + 1, inner[0]![2]], 'basic')
    }))
  }
  rigs.push(rig('heat-mixed', ['TR-HEAT'], (b) => {
    shaped(b, 'industrial_blast_furnace', 'blastFurnace', 'west', {}, 'industrial')
    shapeCells(ORIGIN, 'west', 'blastFurnace').forEach((c, i) => c.wants === '機械ケーシング' && i % 3 === 0 && b.casing(c.pos, 'advanced'))
  }))
  return rigs
}

/** 上をふさいだ太陽光。明るさの計算はほかのチャンクの分を待つので、数の少ない組に入れる */
export function sunRigs(): TrRig[] {
  const rigs: TrRig[] = []
  for (const [i, [above, props]] of (
    [
      ['minecraft:glass', {}],
      ['minecraft:stone', {}],
      ['minecraft:white_stained_glass', {}],
      ['minecraft:glass_pane', { east: 'false', north: 'false', south: 'false', west: 'false', waterlogged: 'false' }],
      ['minecraft:iron_bars', { east: 'false', north: 'false', south: 'false', west: 'false', waterlogged: 'false' }],
      ['minecraft:chain', { axis: 'y', waterlogged: 'false' }],
      ['minecraft:lantern', { hanging: 'false', waterlogged: 'false' }],
      ['minecraft:tinted_glass', {}],
    ] as [string, Record<string, string>][]
  ).entries()) {
    rigs.push(rig(`gen-sun-under-${i}`, ['TR-GEN-SUN'], (b) => b.machine([1, 1, 1], 'quantum_solar_panel').block([1, 3, 1], above, props)))
  }
  rigs.push(rig('gen-sun-under-cable', ['TR-GEN-SUN'], (b) => b.machine([1, 1, 1], 'quantum_solar_panel').cable([1, 3, 1])))
  return rigs
}

/** 核融合炉。輪が大きいので、別の組にする */
export function fusionRigs(): TrRig[] {
  const rigs: TrRig[] = []
  const fuel = { 0: cell('techreborn:deuterium'), 1: cell('techreborn:tritium') }
  const place = (b: TrBuild, size: number, o: MachineOptions = {}, skip = -1): TrBuild => b.machine([20, 5, 20], 'fusion_control_computer', { ...o, data: { size: nbt.int(size), ...o.data } }).ring([20, 5, 20], size, skip)
  const running = { hasStartedCrafting: nbt.byte(1), hasActiveRecipe: nbt.byte(1) }
  for (const size of [6, 7, 8, 9, 10, 12, 15, 18]) {
    rigs.push(rig(`fusion-ring-${size}`, ['TR-FUSION-RING'], (b) => place(b, size)))
    rigs.push(rig(`fusion-gap-${size}`, ['TR-FUSION-RING'], (b) => place(b, size, {}, size)))
    rigs.push(rig(`fusion-run-${size}`, ['TR-FUSION-RUN'], (b) => place(b, size, { items: fuel, data: running })))
  }
  fusionRing(6).forEach((_, i) => rigs.push(rig(`fusion-missing-${i}`, ['TR-FUSION-RING'], (b) => place(b, 6, {}, i))))
  rigs.push(rig('fusion-idle', ['TR-FUSION-RUN'], (b) => battery(place(b, 6, { items: fuel }), [21, 5, 20], 8192, 'west')))
  rigs.push(rig('fusion-out', ['TR-FUSION-RUN'], (b) => sink(place(b, 6, { items: fuel, data: running }), [20, 6, 20], 'up')))
  rigs.push(rig('fusion-paused', ['TR-FUSION-RUN', 'TR-REDSTONE'], (b) => place(b, 6, { items: fuel, data: running, redstone: { recipe_processing: 1 } })))
  return rigs
}

/** 材料 want に合う物を1つ選ぶ */
function pick(book: RecipeBook, want: PoweredIngredient): ItemSpec | null {
  if (want.fluid) return want.fluid.holders && !want.fluid.holders.includes('techreborn:cell') ? null : cell(want.fluid.id)
  const id = want.items[0] ?? want.tags.flatMap((t) => book.itemTags[t] ?? [])[0]
  if (!id) return null
  const tag = typeof want.nbt === 'object' ? parseSnbtCompound(want.nbt.snbt)! : undefined
  return { id, count: 64, ...(tag ? { tag } : {}) }
}

/** レシピの種類 → 機械 */
const MACHINE_OF = new Map(Object.entries(MACHINES).flatMap(([id, m]) => (m.use.kind === 'recipe' ? [[m.use.type, { id, spec: m, use: m.use }] as const] : [])))

/** Modpack のレシピ1つずつ。全部の種類を、機械に材料を入れて動かす */
export function recipeRigs(book: RecipeBook): TrRig[] {
  const rigs: TrRig[] = []
  const add = (r: ProcessingRecipe, rule: string, build: (b: TrBuild) => void): void => void rigs.push({ runsOut: true, ...rig(`recipe-${rigs.length}`, [rule, r.id], build) })
  let smelting = 0
  for (const r of book.recipes) {
    const target = MACHINE_OF.get(r.type)
    if (target) {
      const picked = r.powered!.inputs.map((want) => pick(book, want))
      if (picked.some((p) => p === null)) continue
      const { id, spec, use } = target
      const items = Object.fromEntries(picked.map((p, i) => [use.inputs[i]!, p!]))
      const tank = r.powered!.tank
      const o: MachineOptions = { items, energy: 1_000_000, ...(tank && use.tank && !use.makesFluid ? { tank: { name: use.tank, fluid: tank.fluid, mb: 16_000 } } : {}) }
      add(r, 'TR-RECIPE-READ', (b) => {
        if (!spec.shape || spec.shape === 'fusion') {
          b.machine([0, 1, 0], id, o)
          return
        }
        shaped(b, id, spec.shape, 'north', o, 'industrial')
        const cells = shapeCells(ORIGIN, 'north', spec.shape)
        if (spec.shape === 'blastFurnace' && (r.powered!.heat ?? 0) > 1800) for (const c of cells) if (c.wants.includes('溶岩')) b.block(c.pos, 'minecraft:lava', { level: '0' })
        if (use.makesFluid && tank) b.block(cells.find((c) => c.wants.startsWith('作る'))!.pos, tank.fluid, { level: '0' })
      })
    } else if (r.type === 'techreborn:rolling_machine') {
      const items: Record<number, ItemSpec> = {}
      r.grid!.rows!.forEach((row, y) => row.forEach((c, x) => {
        const id = c && (c.items[0] ?? c.tags.flatMap((t) => book.itemTags[t] ?? [])[0])
        if (id) items[y * 3 + x] = { id, count: 64 }
      }))
      add(r, 'TR-ROLLING', (b) => b.machine([0, 1, 0], 'rolling_machine', { items, energy: 10_000 }))
    } else if (r.type === 'minecraft:smelting' && smelting++ < 80) {
      const id = r.items[0] ?? r.tags.flatMap((t) => book.itemTags[t] ?? [])[0]
      if (id) add(r, 'TR-FURNACE', (b) => b.machine([0, 1, 0], 'electric_furnace', { items: { 0: { id, count: 64 } }, energy: 1000 }))
    }
  }
  // 材料の選び方の細かい違い
  const variants: [string, string, MachineOptions][] = [
    ['TR-RECIPE-PICK', 'alloy_smelter', { items: { 0: { id: 'minecraft:copper_ingot', count: 64 }, 1: { id: 'minecraft:copper_ingot', count: 64 } } }],
    ['TR-RECIPE-PICK', 'alloy_smelter', { items: { 1: { id: 'minecraft:copper_ingot', count: 64 }, 0: { id: 'techreborn:tin_ingot', count: 64 } } }],
    ['TR-RECIPE-PICK', 'alloy_smelter', { items: { 0: { id: 'minecraft:copper_ingot', count: 1 }, 1: { id: 'techreborn:tin_ingot', count: 1 } } }],
    ['TR-RECIPE-OUTPUT', 'grinder', { items: { ...WORK, 1: { id: 'minecraft:sand', count: 64 } } }],
    ['TR-RECIPE-OUTPUT', 'grinder', { items: { ...WORK, 1: { id: 'minecraft:gravel', count: 1 } } }],
    ['TR-RECIPE-OUTPUT', 'grinder', { items: { ...WORK, 1: { id: 'minecraft:dirt', count: 1 } } }],
    ['TR-RECIPE-OUTPUT', 'electric_furnace', { items: { ...WORK, 1: { id: 'minecraft:stone', count: 64 } } }],
    ['TR-RECIPE-OUTPUT', 'electric_furnace', { items: { ...WORK, 1: { id: 'minecraft:dirt', count: 1 } } }],
    ['TR-RECIPE-PICK', 'extractor', { items: { 0: { id: 'techreborn:cell', count: 64 } } }],
    ['TR-RECIPE-PICK', 'grinder', { items: { 0: { id: 'minecraft:dragon_egg', count: 1 } } }],
  ]
  variants.forEach(([rule, id, o], i) => rigs.push({ runsOut: true, ...rig(`pick-${i}`, [rule], (b) => b.machine([0, 1, 0], id, { energy: 1000, ...o })) }))
  for (const [i, tank] of [undefined, { fluid: 'minecraft:water', mb: 1 }, { fluid: 'minecraft:lava', mb: 16_000 }, { fluid: 'techreborn:mercury', mb: 16_000 }].entries()) {
    rigs.push({ runsOut: true, ...rig(`tank-${i}`, ['TR-RECIPE-TANK'], (b) =>
      shaped(b, 'industrial_grinder', 'grinder', 'north', { energy: 10_000, items: { 0: { id: 'minecraft:gold_ore', count: 64 } }, ...(tank ? { tank: { name: 'IndustrialGrinderBlockEntity', ...tank } } : {}) }),
    ) })
  }
  return rigs
}

/** 決まった順の、でたらめな数（0 以上 1 未満） */
function sequence(seed: number): () => number {
  let s = seed * 2654435761
  return () => {
    s = (Math.imul(s ^ (s >>> 15), 2246822519) + 1013904223) | 0
    return ((s ^ (s >>> 13)) >>> 0) / 4294967296
  }
}

/** 発電機・電線・変圧器・蓄電機・機械を、でたらめに並べる */
export function randomRigs(count: number): TrRig[] {
  return Array.from({ length: count }, (_, k) =>
    rig(`random-${k}`, ['TR-FLOW', 'TR-CABLE-NET', 'TR-DIRECT'], (b) => {
      const next = sequence(k + 1)
      const one = <T>(list: readonly T[]): T => list[Math.floor(next() * list.length)]!
      const cables = [one(['tin_cable', 'copper_cable', 'insulated_copper_cable']), one(Object.keys(CABLE_RATES).slice(0, 5))]
      for (let x = 0; x < 6; x++) {
        for (let y = 1; y < 3; y++) {
          for (let z = 0; z < 5; z++) {
            const p: Vec3 = [x, y, z]
            const r = next()
            if (r < 0.42) b.cable(p, r < 0.36 ? cables[0] : cables[1])
            else if (r < 0.52) worker(b, p, { upgrades: Array<string>(Math.floor(next() * 2)).fill('overclocker') })
            else if (r < 0.58) b.machine(p, 'electric_furnace', { items: WORK, facing: one(HORIZONTAL_DIRECTIONS) })
            else if (r < 0.66) b.machine(p, 'solid_fuel_generator', { items: { 0: { id: 'minecraft:coal', count: 64 } } })
            else if (r < 0.7) b.machine(p, one(['lv_transformer', 'mv_transformer']), { facing: one(DIRECTIONS) })
            else if (r < 0.73) b.machine(p, 'low_voltage_su', { facing: one(DIRECTIONS), energy: 40_000 })
          }
        }
      }
    }),
  )
}

export const powerRigs = (): TrRig[] => [...sourceRigs(), ...flowRigs(), ...machineRigs()]
export { shapeRigs }
export const plantRigs = (): TrRig[] => TR_PLANTS.map((p) => rig(p.id, ['TR-FLOW'], p.build))
