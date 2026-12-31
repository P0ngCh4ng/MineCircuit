// Astral Generators の試験台（docs/astral-generators.md「ゲームと比べる」）。期待値は、アプリの計算の関数から作る。
import { nbt, type NbtTag } from '../../../src/domain/nbt'
import type { Vec3 } from '../../../src/domain/vec3'
import { DIRECTIONS, directionVector, oppositeDirection } from '../../../src/domain/direction'
import { addVec3 } from '../../../src/domain/vec3'
import type { RecipeBook } from '../../../src/io/modpack/recipes'
import { assemblerRecipe, boilerRate, turbineStep, waterAtHeat, MAX_HEAT } from '../../../src/calc/astralgenerators/agMachines'
import { readStructure, structureCells, type PortKind, type StructureKind } from '../../../src/calc/astralgenerators/agShapes'
import type { AgValues } from '../../../src/calc/astralgenerators/agValues'
import { AgBuild, port, standardPorts, type StructureOptions } from './agBuild'

/** 置いてから、生データを写す tick */
export const SNAPSHOTS = [3, 8, 40, 205] as const
const WINDOW = 32

export type AgCheck =
  /** 写した時点の値。value が null なら、その項目がない */
  | { readonly at: number; readonly pos: Vec3; readonly path: string; readonly value: number | string | null }
  /** 2 つの時点の間に変わった量。within までの差は許す */
  | { readonly from: number; readonly to: number; readonly pos: Vec3; readonly path: string; readonly change: number; readonly within?: number }
  /** 1 tick ずつの値の並び。from の値を並びの中で探し、そこから to までの tick だけ進んだ所と比べる */
  | { readonly from: number; readonly to: number; readonly track: readonly (readonly number[])[]; readonly cells: readonly (readonly [Vec3, string])[] }
  /** 値が 0 でないのは、1 か所だけ */
  | { readonly at: number; readonly onlyOne: readonly Vec3[]; readonly path: string }

export interface AgLink {
  readonly pos: Vec3
  readonly block: string
  readonly sends?: boolean
  /** 試験台の中の位置。置くときに、ワールドでの位置に直す */
  readonly links: readonly Vec3[]
}

export interface AgRig {
  readonly id: string
  readonly rules: readonly string[]
  readonly build: AgBuild
  readonly checks: readonly AgCheck[]
  /** ストラクチャーブロックでなく、コマンドで置くレゾリス */
  readonly links?: readonly AgLink[]
}

const AT: Vec3 = [1, 1, 1]
const OFF = { autoImport: nbt.int(1), autoExport: nbt.int(1) }
const energy = (n: number): Record<string, NbtTag> => ({ ...OFF, energyContainer: nbt.long(BigInt(n)) })
const fluid = (id: string, n: number): Record<string, NbtTag> => ({ ...OFF, fluidContainer: nbt.compound({ amount: nbt.long(BigInt(n)), variant: nbt.compound({ fluid: nbt.string(id) }) }) })
const items = (id: string, n: number): Record<string, NbtTag> => ({ ...OFF, Items: nbt.list('compound', [nbt.compound({ Slot: nbt.byte(0), id: nbt.string(id), Count: nbt.byte(n) })]) })
const WATER = 'minecraft:water'
const STEAM = 'astralgenerators:steam'
const HEATED = { heat: nbt.int(MAX_HEAT), burnTime: nbt.int(2000), maxBurnTime: nbt.int(2000) }

type Fill = Partial<Record<PortKind, Record<string, NbtTag>>>
interface Built {
  readonly build: AgBuild
  readonly pos: Vec3
  readonly ports: Partial<Record<PortKind, Vec3>>
  readonly sizes: Partial<Record<PortKind, number>>
}

/** 口の中身を入れた機械。at は制御器の位置 */
function machine(kind: StructureKind, fill: (sizes: Record<PortKind, number>) => Fill, o: StructureOptions & { tier?: string } = {}, build = new AgBuild(), pos: Vec3 = [3, 1, 3]): Built {
  const facing = o.facing ?? 'north'
  const swap = o.swap ?? standardPorts(kind, o.tier)
  build.structure(pos, kind, { ...o, swap })
  const found = readStructure(build.fx.toBlueprint(), pos, facing, kind).ports
  const ports = Object.fromEntries(found.map((p) => [p.kind, p.pos])) as Partial<Record<PortKind, Vec3>>
  const sizes = Object.fromEntries(found.map((p) => [p.kind, p.size])) as Record<PortKind, number>
  const data = fill(sizes)
  structureCells(pos, facing, kind).forEach((c, i) => {
    const p = found.find((f) => f.pos.join() === c.at.join())
    if (p && data[p.kind] && swap[i]) build.block(c.at, swap[i], {}, data[p.kind])
  })
  return { build, pos, ports, sizes }
}

const FLUID = 'fluidContainer.amount'
const ENERGY = 'energyContainer'

function boilerRigs(values: AgValues): AgRig[] {
  const rigs: AgRig[] = []
  for (const [i, tier] of ['basic', 'advanced', 'industrial'].entries()) {
    const facing = ['east', 'south', 'west'][i]!
    const m = machine('boiler', (s) => ({ fluidInput: fluid(WATER, s.fluidInput) }), { tier, facing, data: HEATED })
    const rate = boilerRate(values, m.sizes.fluidInput!, m.sizes.fluidOutput!)
    rigs.push({
      id: `boiler_hot_${tier}`,
      rules: ['AG-BOILER', 'AG-SHAPE'],
      build: m.build,
      checks: [
        { from: 1, to: 2, pos: m.ports.fluidInput!, path: FLUID, change: -rate.water * WINDOW },
        { from: 1, to: 2, pos: m.ports.fluidOutput!, path: FLUID, change: rate.steam * WINDOW },
        { from: 1, to: 2, pos: m.pos, path: 'heat', change: 0 },
        { from: 1, to: 2, pos: m.pos, path: 'burnTime', change: -WINDOW },
      ],
    })
    // 口がいっぱいになると止まる
    const full = machine('boiler', (s) => ({ fluidInput: fluid(WATER, s.fluidInput), fluidOutput: fluid(STEAM, s.fluidOutput - 1000) }), { tier, facing, data: HEATED })
    rigs.push({
      id: `boiler_full_${tier}`,
      rules: ['AG-PORT-SIZE', 'AG-BOILER'],
      build: full.build,
      checks: [
        { at: 2, pos: full.ports.fluidOutput!, path: FLUID, value: full.sizes.fluidOutput! },
        { from: 1, to: 2, pos: full.pos, path: 'heat', change: -WINDOW },
        { from: 1, to: 2, pos: full.pos, path: 'burnTime', change: -WINDOW },
      ],
    })
  }
  for (const start of [0, 80, 300, 580]) {
    const m = machine('boiler', (s) => ({ fluidInput: fluid(WATER, s.fluidInput) }), { tier: 'industrial', data: { ...HEATED, heat: nbt.int(start) } })
    let [heat, water, steam] = [start, m.sizes.fluidInput!, 0]
    const track = [[heat, water, steam]]
    for (let t = 0; t < 60; t++) {
      heat = Math.min(MAX_HEAT, heat + 1)
      const used = waterAtHeat(values, heat)
      water -= used
      steam += used * values.get('steamExpansionRatio')
      track.push([heat, water, steam])
    }
    rigs.push({ id: `boiler_warm_${start}`, rules: ['AG-BOILER'], build: m.build, checks: [{ from: 1, to: 2, track, cells: [[m.pos, 'heat'], [m.ports.fluidInput!, FLUID], [m.ports.fluidOutput!, FLUID]] }] })
  }
  const dry = machine('boiler', () => ({}), { data: { ...HEATED, heat: nbt.int(500) } })
  rigs.push({ id: 'boiler_dry', rules: ['AG-BOILER'], build: dry.build, checks: ['heat', 'burnTime'].map((path) => ({ from: 1, to: 2, pos: dry.pos, path, change: -WINDOW })) })
  const FUELS: readonly (readonly [string, number])[] = [['coal', 1600], ['charcoal', 1600], ['oak_log', 800], ['oak_planks', 400], ['crimson_planks', 400], ['crimson_stem', 0], ['stick', 0], ['coal_block', 0]]
  for (const [fuel, ticks] of FUELS) {
    const m = machine('boiler', (s) => ({ fluidInput: fluid(WATER, s.fluidInput), itemInput: items(`minecraft:${fuel}`, 5) }))
    rigs.push({
      id: `boiler_fuel_${fuel}`,
      rules: ['AG-BOILER'],
      build: m.build,
      checks: [
        { at: 1, pos: m.pos, path: 'maxBurnTime', value: ticks },
        { at: 2, pos: m.ports.itemInput!, path: 'Items[0].Count', value: ticks > 0 ? 4 : 5 },
      ],
    })
  }
  const off = machine('boiler', (s) => ({ fluidInput: fluid(WATER, s.fluidInput) }), { data: { ...HEATED, isEnabled: nbt.int(1) } })
  rigs.push({ id: 'boiler_off', rules: ['AG-SWITCH'], build: off.build, checks: [{ at: 2, pos: off.pos, path: 'heat', value: MAX_HEAT }, { at: 2, pos: off.ports.fluidInput!, path: FLUID, value: off.sizes.fluidInput! }] })
  return rigs
}

function turbineRigs(values: AgValues): AgRig[] {
  const rigs: AgRig[] = []
  for (const tier of ['basic', 'advanced', 'industrial']) {
    for (const start of [0, 100, 3500, 3700]) {
      const m = machine('turbine', (s) => ({ fluidInput: fluid(STEAM, s.fluidInput) }), { tier, facing: start === 100 ? 'west' : 'north', data: { rotorSpeed: nbt.int(start) } })
      let [rotor, steam, stored, water] = [start, m.sizes.fluidInput!, 0, 0]
      const track = [[rotor, steam, stored, water]]
      for (let t = 0; t < 60; t++) {
        const step = turbineStep(values, rotor, steam, m.sizes.energyOutput! - stored)
        if (rotor - Math.max(1, Math.trunc(rotor * values.get('dragCoefficient'))) > 0) water = Math.min(m.sizes.fluidOutput!, water + values.get('maxSteamIntake'))
        rotor = step.rotor
        steam -= step.steam
        stored += step.energy
        track.push([rotor, steam, stored, water])
      }
      const cells: [Vec3, string][] = [[m.pos, 'rotorSpeed'], [m.ports.fluidInput!, FLUID], [m.ports.energyOutput!, ENERGY], [m.ports.fluidOutput!, FLUID]]
      rigs.push({ id: `turbine_${tier}_${start}`, rules: ['AG-TURBINE', 'AG-PORT-SIZE'], build: m.build, checks: [{ from: 0, to: 1, track, cells }, { from: 1, to: 2, track, cells }] })
    }
    const full = machine('turbine', (s) => ({ energyOutput: energy(s.energyOutput - 10) }), { tier, data: { rotorSpeed: nbt.int(3000) } })
    rigs.push({ id: `turbine_full_${tier}`, rules: ['AG-PORT-SIZE'], build: full.build, checks: [{ at: 1, pos: full.ports.energyOutput!, path: ENERGY, value: full.sizes.energyOutput! }] })
  }
  const off = machine('turbine', () => ({}), { data: { rotorSpeed: nbt.int(3000), isEnabled: nbt.int(1) } })
  rigs.push({ id: 'turbine_off', rules: ['AG-SWITCH'], build: off.build, checks: [{ at: 2, pos: off.pos, path: 'rotorSpeed', value: 3000 }] })
  return rigs
}

/** マスを 1 つずつ、空けるか、口に替える。形ができているかと、口がそろっているかは、値の動きで分かる */
function shapeRigs(): AgRig[] {
  const rigs: AgRig[] = []
  const kinds: readonly PortKind[] = ['itemInput', 'fluidInput', 'fluidOutput', 'energyOutput']
  for (const kind of ['boiler', 'turbine'] as const) {
    const data: Record<string, NbtTag> = kind === 'boiler' ? { heat: nbt.int(150) } : { rotorSpeed: nbt.int(150) }
    const add = (id: string, o: StructureOptions): void => {
      const m = machine(kind, () => ({}), { ...o, data })
      const s = readStructure(m.build.fx.toBlueprint(), m.pos, o.facing ?? 'north', kind)
      const path = kind === 'boiler' ? 'heat' : 'rotorSpeed'
      // ボイラーは形ができていなければ熱が 0 になる。口が足りなければ何も変わらない。動いていれば 1 ずつ減る
      const change = s.problems.length === 0 && s.missing.length === 0 ? -WINDOW : 0
      const checks: AgCheck[] = [{ from: 1, to: 2, pos: m.pos, path, change }]
      if (kind === 'boiler' && change === 0) checks.push({ at: 2, pos: m.pos, path, value: s.problems.length > 0 ? 0 : 150 })
      rigs.push({ id: `shape_${kind}_${id}`, rules: ['AG-SHAPE', 'AG-PORT'], build: m.build, checks })
    }
    const base = standardPorts(kind)
    for (const facing of ['north', 'east', 'south', 'west']) add(facing, { facing })
    structureCells([0, 0, 0], 'north', kind).forEach((_, i) => {
      add(`empty_${i}`, { swap: { ...base, [i]: null } })
      for (const k of kinds) add(`${k.toLowerCase()}_${i}`, { swap: { ...base, [i]: port(k) } })
    })
  }
  // 2 台のボイラーが、口を 1 つ共有する。x が 1 の列を両方が使う
  const build = new AgBuild()
  const [a, b]: Vec3[] = [[2, 1, 2], [4, 1, 2]]
  const cells = (at: Vec3): readonly { readonly at: Vec3; readonly port: boolean }[] => structureCells(at, 'north', 'boiler')
  const index = (at: Vec3, pos: Vec3): number => cells(at).findIndex((c) => c.at.join() === pos.join())
  const shared: Vec3 = [3, 1, 2]
  machine('boiler', () => ({}), { data: { heat: nbt.int(150) }, swap: { [index(a!, shared)]: port('fluidInput'), [index(a!, [1, 1, 2])]: port('itemInput'), [index(a!, [1, 1, 3])]: port('fluidOutput') } }, build, a)
  machine('boiler', () => ({}), { data: { heat: nbt.int(150) }, swap: { [index(b!, shared)]: port('fluidInput'), [index(b!, [5, 1, 2])]: port('itemInput'), [index(b!, [5, 1, 3])]: port('fluidOutput') } }, build, b)
  rigs.push({ id: 'shape_shared_port', rules: ['AG-PORT-SHARED'], build, checks: [{ at: 2, onlyOne: [a!, b!], path: 'heat' }] })
  return rigs
}

/** 試験台だけのレシピ。データパックに入れて使う。ほかのレシピと重ならない物を使う */
export const LOOP_RECIPE = {
  id: 'rigs:loop',
  json: { type: 'astralgenerators:assembler', duration: 10, energy: 50, fluid_input: { fluid: 'minecraft:lava', amount: 100 }, item_inputs: [{ item: 'minecraft:bedrock', amount: 3 }], item_output: { item: 'minecraft:barrier', amount: 2 } },
} as const
const TANK = 'fluidContainer.amount'
const OUT = 'Items[{Slot:9b}].Count'

function assemblerRigs(book: RecipeBook): AgRig[] {
  const rigs: AgRig[] = []
  const loop = (id: string, slots: Readonly<Record<number, readonly [string, number]>>, stored: number, checks: readonly AgCheck[], more: Record<string, NbtTag> = {}): void => {
    rigs.push({ id: `assembler_${id}`, rules: ['AG-ASSEMBLER-TIME', 'AG-ASSEMBLER-PICK'], build: new AgBuild().assembler(AT, slots, ['minecraft:lava', 81_000], { energyContainer: nbt.long(BigInt(stored)), ...more }), checks })
  }
  // 1 回は 10 + 1 tick。165 tick で 15 回
  loop('loop', { 0: ['minecraft:bedrock', 64], 3: ['minecraft:bedrock', 64] }, 100_000, [
    { from: 2, to: 3, pos: AT, path: ENERGY, change: -15 * 10 * 50 },
    { from: 2, to: 3, pos: AT, path: TANK, change: -15 * 100 },
    { from: 2, to: 3, pos: AT, path: OUT, change: 15 * 2 },
  ])
  loop('split', { 0: ['minecraft:bedrock', 1], 8: ['minecraft:bedrock', 2] }, 100_000, [{ at: 2, pos: AT, path: OUT, value: 2 }, { at: 2, pos: AT, path: ENERGY, value: 99_500 }])
  loop('low_power', { 0: ['minecraft:bedrock', 64] }, 120, [{ at: 2, pos: AT, path: OUT, value: null }, { at: 2, pos: AT, path: ENERGY, value: 20 }, { at: 2, pos: AT, path: 'progress', value: 0 }, { at: 2, pos: AT, path: 'Items[{Slot:0b}].Count', value: 61 }])
  loop('blocked', { 0: ['minecraft:bedrock', 64], 9: ['minecraft:stone', 1] }, 100_000, [{ at: 2, pos: AT, path: ENERGY, value: 100_000 }])
  loop('few', { 0: ['minecraft:bedrock', 2] }, 100_000, [{ at: 2, pos: AT, path: ENERGY, value: 100_000 }])
  loop('off', { 0: ['minecraft:bedrock', 64] }, 100_000, [{ at: 2, pos: AT, path: ENERGY, value: 100_000 }], { isEnabled: nbt.int(1) })
  // Modpack のレシピを 1 つずつ
  book.recipes.filter((r) => r.type === 'astralgenerators:assembler').forEach((r, n) => {
    const { inputs, tank, power } = r.powered!
    const slots = Object.fromEntries(inputs.map((w, i) => [i, [w.items[0] ?? book.itemTags[w.tags[0]!]?.[0] ?? 'minecraft:air', w.count] as const]))
    const build = new AgBuild().assembler(AT, slots, [tank!.fluid, tank!.amount], energy(100_000))
    const found = assemblerRecipe(build.fx.toBlueprint().regions[0]!.blockEntityAt(...AT), book)
    const works = 'recipe' in found
    // 写している間に終わるレシピと、電気が足りなくなるレシピは、進みでは比べない
    const steady = works && found.recipe.duration > 50 && power * 50 < 100_000
    rigs.push({
      id: `recipe_${n}`,
      rules: ['AG-ASSEMBLER-READ', 'AG-ASSEMBLER-PICK'],
      build,
      checks: works
        ? steady
          ? [{ at: 2, pos: AT, path: 'saved_recipe_id', value: found.recipe.id }, { at: 2, pos: AT, path: 'maxProgress', value: found.recipe.duration }, { from: 1, to: 2, pos: AT, path: 'progress', change: WINDOW }, { from: 1, to: 2, pos: AT, path: ENERGY, change: -WINDOW * found.recipe.powered!.power }]
          : [{ at: 1, pos: AT, path: TANK, value: 0 }]
        : [{ at: 2, pos: AT, path: ENERGY, value: 100_000 }],
    })
  })
  return rigs
}

function resolithRigs(values: AgValues): AgRig[] {
  const rigs: AgRig[] = []
  const FULL = 256_000
  for (const tier of ['iron', 'electrum'] as const) {
    const rate = values.get(`${tier}TransceiverTransferRate`)
    const box = `astralgenerators:${tier}_resolith_transceiver`
    // 鉄は遅いので長く、エレクトラムは中身がなくなる前に短く見る
    const [from, to] = tier === 'iron' ? [1, 2] : [0, 1]
    const ticks = SNAPSHOTS[to]! - SNAPSHOTS[from]!
    const hub = (id: string, facings: readonly string[], relay: boolean, reached: boolean): void => {
      const S: Vec3 = [3, 3, 3]
      const M: Vec3 = [3, 6, 3]
      const back = (pos: Vec3, facing: string): Vec3 => addVec3(pos, directionVector(oppositeDirection(facing as 'up')))
      const build = new AgBuild().block(back(S, facings[0]!), port('energyOutput', 'industrial'), {}, energy(FULL))
      const ends = facings.slice(1).map((facing, i): AgLink => ({ pos: [8 + 4 * i, 3, 3], block: `${box}[facing=${facing}]`, sends: false, links: [relay ? M : S] }))
      for (const [i, e] of ends.entries()) build.assembler(back(e.pos, facings[i + 1]!), {}, null)
      const far = ends.map((e) => e.pos)
      const links: AgLink[] = [{ pos: S, block: `${box}[facing=${facings[0]!}]`, sends: true, links: reached ? (relay ? [M] : far) : [] }, ...ends]
      if (relay) links.push({ pos: M, block: `astralgenerators:${tier}_resolith_relay`, links: [S, ...far] })
      const n = ends.length
      rigs.push({
        id: `resolith_${tier}_${id}`,
        rules: ['AG-RESOLITH-NET'],
        build,
        links,
        checks: [
          { from, to, pos: back(S, facings[0]!), path: ENERGY, change: reached ? -rate * ticks : 0 },
          ...ends.map((e, i): AgCheck => ({ from, to, pos: back(e.pos, facings[i + 1]!), path: ENERGY, change: reached ? Math.floor(rate / n) * ticks : 0, within: reached ? n * ticks : 0 })),
        ],
      })
    }
    for (const d of DIRECTIONS) hub(`one_${d}`, [d, oppositeDirection(d)], false, true)
    hub('two', ['up', 'up', 'north'], false, true)
    hub('three_relay', ['up', 'up', 'down', 'up'], true, true)
    // 送る側に相手が書いていなければ、受ける側にだけ書いてあっても届かない
    hub('one_way', ['up', 'up'], false, false)
  }
  rigs.push({
    id: 'resolith_moved',
    rules: ['AG-RESOLITH-PLACE'],
    build: new AgBuild().resolith(AT, 'iron_resolith_transceiver', [[5, 6, 7]], true, 'up'),
    checks: [['X', 5], ['Y', 6], ['Z', 7]].map(([k, value]) => ({ at: 2, pos: AT, path: `connectedNodes[0].${k}`, value: value as number })),
  })
  return rigs
}

export const astralRigs = (values: AgValues, book: RecipeBook): AgRig[] => [...boilerRigs(values), ...turbineRigs(values), ...shapeRigs(), ...assemblerRigs(book), ...resolithRigs(values)]
