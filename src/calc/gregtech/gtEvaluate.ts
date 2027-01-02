// 設計図から、電気を受け渡すブロックと電線を作り、動かして調べる（docs/gregtech.md「調べ方」）。

import type { BlockState } from '../../domain/blockState'
import type { Blueprint } from '../../domain/blueprint'
import { DIRECTIONS, oppositeDirection, type Direction } from '../../domain/direction'
import type { RawNbt } from '../../domain/nbt'
import type { Vec3 } from '../../domain/vec3'
import type { RecipeBook } from '../../io/modpack/recipes'
import type { AssumptionLog } from '../assumptionLog'
import { nbtBoolean, nbtCompound, nbtNumber, nbtString } from '../nbtValues'
import type { Provenance } from '../provenance'
import { gtBlockOf, voltageOf, type GtBlock } from './gtBlocks'
import { batteryOf, readFluids, readStacks } from './gtItems'
import { cableNode, neighbor, posKey, COLD, type CableNode } from './gtNet'
import { fuelOf, overclock, pickRecipe, tiedOutput, type Fuel, type GtRecipe } from './gtRecipes'
import { Buffer, Converter, Creative, Device, Generator, GtWorld, Machine } from './gtSim'

/** 仮の入出力で決めた、機械の使う電気（EU/t） */
export type GivenLoads = ReadonlyMap<string, number>

export type JobProblem = 'noBook' | 'noRecipe' | 'full' | 'lowTier' | 'suspended'

/** 機械がする仕事 */
export interface Job {
  readonly recipe: GtRecipe | null
  readonly problem: JobProblem | null
  /** 材料が入っていない */
  readonly empty: boolean
  readonly source: Provenance
  /** 合うレシピのうち、選ばなかったものの数 */
  readonly others: number
}

export interface GtDevice {
  readonly pos: Vec3
  readonly block: Exclude<GtBlock, { readonly kind: 'cable' }>
  readonly device: Device
  /** 機械だけが持つ */
  readonly job?: Job
  /** 発電機だけが持つ。燃料が分からなければ null */
  readonly fuel?: { readonly fluid: string; readonly use: Fuel } | null
  /** 発電機の、止まっている理由 */
  readonly stopped?: 'suspended' | 'badFuel'
  /** 調べ始めの電池の中身 */
  charge: number
}

export interface GtNetwork {
  readonly devices: readonly GtDevice[]
  readonly cables: readonly CableNode[]
}

export interface GtEvaluation {
  readonly world: GtWorld
  readonly devices: readonly GtDevice[]
  readonly networks: readonly GtNetwork[]
  /** 調べた tick の数 */
  readonly ticks: number
}

/** 落ち着くまで待つ tick の数。電気が足りない機械は、最大 300 tick 待ってからやり直す */
const WARM_UP = 1200
const MOST_TICKS = 6000
const FEWEST_TICKS = 600
/** 調べるのに使う手間の上限（受け渡しの回数のおおよその数） */
const EFFORT = 2e7

/** `connections` の 1 ビット目から：下・上・北・南・西・東（GT-CABLE-CONNECT） */
const sidesOf = (bits: number): Set<Direction> => new Set(DIRECTIONS.filter((_, i) => bits & (1 << i)))

export interface GtContext {
  readonly bp: Blueprint
  readonly book: RecipeBook | null
  readonly log: AssumptionLog
  readonly loads: GivenLoads
}

const NO_CONNECTIONS = 'つながりの生データのない電線は、隣の電線と機械の全部につながるとみなした。ゲームで生データのない電線を置くと、どこにもつながらない'
const COVERS = 'カバーの動き（機械を止める・電気を作るなど）は数えていない'
const FUELED = '燃料の入っていない発電機に、燃料が足りるだけ来るとみなした'
const FED = '機械の中の材料が、使う速さで来続けるとみなした'
const SCRUBBER = '空気清浄機は、ワールドの空気の汚れで動くので、止まっているとみなした'
const OUTSIDE = 'ほかの Mod のブロックと、まだ計算しない GregTech のブロック（組み立てる機械の電気の口など）に流れる電気は数えていない'

/** 保存されている、動いている途中のレシピ（GT-RECIPE-PICK） */
function savedRecipe(logic: RawNbt | null, book: RecipeBook | null): GtRecipe | null {
  const saved = nbtCompound(logic, 'lastOriginRecipe') ?? nbtCompound(logic, 'lastRecipe')
  const body = nbtCompound(saved, 'recipe')
  const id = nbtString(saved, 'id')
  if (!body || id === null) return null
  const eu = nbtCompound(body, 'tickInputs')?.value.get('eu')
  const first = eu?.type === 'list' ? eu.value[0] : undefined
  const entry = first?.type === 'compound' ? first : null
  const pair = nbtCompound(entry, 'content')
  const known = book?.recipes.find((r) => r.id === id)?.tiered
  return {
    id,
    duration: nbtNumber(body, 'duration') ?? 1,
    voltage: nbtNumber(pair, 'voltage') ?? nbtNumber(entry, 'content') ?? 0,
    amps: nbtNumber(pair, 'amperage') ?? 1,
    outputs: known?.outputs ?? [],
    fluidsOut: known?.fluidsOut ?? [],
    conditions: known?.conditions ?? [],
  }
}

const IDLE: Job = { recipe: null, problem: null, empty: true, source: 'blueprint', others: 0 }

function noteTied(block: Extract<GtBlock, { kind: 'machine' }>, recipe: GtRecipe, pos: Vec3, log: AssumptionLog): void {
  const tied = tiedOutput(block.name, block.tier, recipe)
  if (tied) log.add(`この段の粉砕機は、できる物の一部だけを出す。量の同じ ${tied} が代わりに出ることがある。どちらが出るかは、ゲームの起動ごとに変わりうる`, pos)
}

function jobOf(block: Extract<GtBlock, { kind: 'machine' }>, pos: Vec3, data: RawNbt | null, { book, loads, log }: GtContext): Job {
  const load = loads.get(posKey(pos))
  if (load !== undefined) {
    return { ...IDLE, empty: false, source: 'virtual', recipe: { id: '', duration: 200, voltage: load, amps: 1, outputs: [], fluidsOut: [], conditions: [] } }
  }
  if (block.name === 'air_scrubber') {
    log.add(SCRUBBER)
    return IDLE
  }
  const logic = nbtCompound(data, 'recipeLogic')
  const status = nbtString(logic, 'status')
  if (status === 'suspend') return { ...IDLE, problem: 'suspended' }
  if (status === 'working' || status === 'waiting') {
    const recipe = savedRecipe(logic, book)
    if (recipe) {
      log.add(FED)
      noteTied(block, recipe, pos, log)
      return { ...IDLE, empty: false, recipe }
    }
  }
  const circuit = readStacks(nbtCompound(data, 'circuitInventory'))[0]
  const contents = {
    items: readStacks(nbtCompound(data, 'importItems')),
    fluids: readFluids(nbtCompound(data, 'importFluids')),
    circuit: circuit ? (nbtNumber(circuit.tag, 'Configuration') ?? 0) : null,
    itemsOut: readStacks(nbtCompound(data, 'exportItems')),
    fluidsOut: readFluids(nbtCompound(data, 'exportFluids')),
  }
  if (contents.items.length + contents.fluids.length === 0) return IDLE
  if (!book?.recipes.some((r) => r.type === block.spec.recipe)) return { ...IDLE, empty: false, problem: 'noBook' }
  const picked = pickRecipe(book, block.name, block.spec, block.tier, contents, nbtString(nbtCompound(logic, 'lastOriginRecipe'), 'id'))
  if ('problem' in picked) return { ...IDLE, empty: false, problem: picked.problem }
  log.add(FED)
  if (picked.others > 0) log.add(`中の物に合うレシピが ${picked.others + 1} 個あり、ゲームがどれを使うか分からない。${picked.found.id} とみなした`, pos)
  noteTied(block, picked.found, pos, log)
  return { ...IDLE, empty: false, source: 'modpack', recipe: picked.found, others: picked.others }
}

function machineOf(block: Extract<GtBlock, { kind: 'machine' }>, pos: Vec3, data: RawNbt | null, stored: number, ctx: GtContext): GtDevice {
  const job = jobOf(block, pos, data, ctx)
  const work = job.recipe && overclock(job.recipe, block.tier, Math.min(block.tier, nbtNumber(data, 'overclockTier') ?? block.tier))
  const slot = readStacks(nbtCompound(data, 'chargerInventory'))[0]
  const device = new Machine(pos, block.tier, stored, work, slot ? batteryOf(slot) : null)
  return { pos, block, device, job: job.recipe && !work ? { ...job, problem: 'lowTier' } : job, charge: device.battery?.charge ?? 0 }
}

function generatorOf(block: Extract<GtBlock, { kind: 'generator' }>, pos: Vec3, data: RawNbt | null, stored: number, front: Direction, { book, log }: GtContext): GtDevice {
  const fluid = readFluids(nbtCompound(data, 'importFluids'))[0]
  const use = fluid ? fuelOf(book, block.recipe, fluid.id) : null
  const suspended = nbtString(nbtCompound(data, 'recipeLogic'), 'status') === 'suspend'
  const stopped = suspended ? 'suspended' : fluid && !use ? 'badFuel' : undefined
  if (!fluid && !stopped) log.add(FUELED)
  const device = new Generator(pos, block.tier, stored, front, stopped ? null : (use ?? { power: 32, ticks: 20 }))
  return { pos, block, device, fuel: fluid && use ? { fluid: fluid.id, use } : null, ...(stopped ? { stopped } : {}), charge: 0 }
}

function deviceOf(pos: Vec3, state: BlockState, block: GtDevice['block'], data: RawNbt | null, ctx: GtContext): GtDevice {
  const front = state.properties.facing as Direction
  const stored = nbtNumber(nbtCompound(data, 'energyContainer'), 'energyStored') ?? 0
  const others = DIRECTIONS.filter((d) => d !== front)
  const plain = (device: Device): GtDevice => ({ pos, block, device, charge: 0 })
  switch (block.kind) {
    case 'machine':
      return machineOf(block, pos, data, stored, ctx)
    case 'generator':
      return generatorOf(block, pos, data, stored, front, ctx)
    case 'creative': {
      const active = nbtBoolean(data, 'active') ?? false
      return plain(new Creative(pos, nbtNumber(data, 'voltage') ?? 0, active ? (nbtNumber(data, 'amps') ?? 1) : 0, nbtBoolean(data, 'source') ?? true))
    }
    case 'buffer':
    case 'charger': {
      const charger = block.kind === 'charger'
      const batteries = readStacks(nbtCompound(data, charger ? 'chargerInventory' : 'batteryInventory')).map(batteryOf).filter((b) => b !== null)
      const device = new Buffer(pos, block.tier, stored, batteries, charger ? null : front, nbtBoolean(data, 'isWorkingEnabled') ?? true)
      return { ...plain(device), charge: device.charge }
    }
    case 'transformer': {
      const [low, high] = [[voltageOf(block.tier), block.amps * 4], [voltageOf(block.tier + 1), block.amps]] as const
      const up = nbtBoolean(data, 'isTransformUp') ?? false
      const [input, output] = up ? [low, high] : [high, low]
      const on = nbtBoolean(data, 'isWorkingEnabled') ?? true
      const [inSides, outSides] = up ? [others, [front]] : [[front], others]
      return plain(new Converter(pos, low[0] * 8 * low[1], stored, { input, output }, on ? outSides : [], on ? inSides : [], true))
    }
    case 'diode':
    case 'hull': {
      const diode = block.kind === 'diode'
      const voltage = voltageOf(block.tier)
      const rate = [voltage, diode ? (nbtNumber(data, 'amp_mode') ?? 1) : 1] as const
      const on = !diode || (nbtBoolean(data, 'workingEnabled') ?? true)
      return plain(new Converter(pos, voltage * (diode ? 32 : 16), stored, { input: rate, output: rate }, on ? [front] : [], others, false))
    }
  }
}

/** 電線と、つながったブロックのまとまり */
function networksOf(devices: readonly GtDevice[], cables: ReadonlyMap<string, CableNode>): GtNetwork[] {
  const byKey = new Map(devices.map((d) => [posKey(d.pos), d]))
  const near = new Map<string, Set<string>>([...byKey.keys(), ...cables.keys()].map((k) => [k, new Set()]))
  const join = (a: string, b: string): void => {
    near.get(a)!.add(b)
    near.get(b)!.add(a)
  }
  for (const [key, c] of cables) {
    for (const side of c.sides) {
      const to = posKey(neighbor(c.pos, side))
      if (byKey.has(to) || cables.get(to)?.sides.has(oppositeDirection(side))) join(key, to)
    }
  }
  for (const [key, d] of byKey) {
    for (const side of d.device.outputs) {
      const to = posKey(neighbor(d.pos, side))
      if (byKey.get(to)?.device.accepts(oppositeDirection(side))) join(key, to)
    }
  }
  const seen = new Set<string>()
  const out: GtNetwork[] = []
  for (const start of near.keys()) {
    if (seen.has(start)) continue
    seen.add(start)
    const keys = [start]
    for (const key of keys) {
      for (const next of near.get(key)!) {
        if (seen.has(next)) continue
        seen.add(next)
        keys.push(next)
      }
    }
    out.push({ devices: keys.flatMap((k) => byKey.get(k) ?? []), cables: keys.flatMap((k) => cables.get(k) ?? []) })
  }
  return out
}

export interface GtSetup {
  readonly world: GtWorld
  readonly devices: readonly GtDevice[]
  readonly cables: ReadonlyMap<string, CableNode>
}

/** 設計図に入っている始めの値で、動かす前の形を作る */
export function setUpGt(ctx: GtContext): GtSetup {
  const { bp, log } = ctx
  const devices: GtDevice[] = []
  const wires: { pos: Vec3; block: Extract<GtBlock, { kind: 'cable' }>; data: RawNbt | null }[] = []
  bp.forEachBlock((pos, state) => {
    const block = gtBlockOf(state.id)
    if (!block) return
    const data = bp.blockEntityAt(pos)
    if (block.kind === 'cable') wires.push({ pos: [...pos], block, data })
    else {
      if (nbtCompound(data, 'cover')?.value.size) log.add(COVERS)
      devices.push(deviceOf([...pos], state, block, data, ctx))
    }
  })
  // ゲームは、置いた順にブロックを動かす。ストラクチャーブロックと同じ、段・x・z の順とみなす（GT-TICK-ORDER）
  devices.sort((a, b) => a.pos[1] - b.pos[1] || a.pos[0] - b.pos[0] || a.pos[2] - b.pos[2])
  const occupied = new Set([...devices, ...wires].map((d) => posKey(d.pos)))
  const outside = (pos: Vec3, sides: Iterable<Direction>): boolean => [...sides].some((d) => !occupied.has(posKey(neighbor(pos, d))) && !isAir(bp, neighbor(pos, d)))
  const cables = new Map<string, CableNode>()
  for (const { pos, block, data } of wires) {
    const bits = nbtNumber(data, 'connections')
    if (bits === null) log.add(NO_CONNECTIONS)
    const sides = bits === null ? new Set(DIRECTIONS.filter((d) => occupied.has(posKey(neighbor(pos, d))))) : sidesOf(bits)
    if (outside(pos, sides)) log.add(OUTSIDE)
    cables.set(posKey(pos), cableNode(pos, block, sides, nbtNumber(data, 'temperature') ?? COLD))
  }
  if (devices.some((d) => d.block.kind !== 'creative' && outside(d.pos, d.device.outputs))) log.add(OUTSIDE)
  return { world: new GtWorld(devices.map((d) => d.device), [...cables.values()]), devices, cables }
}

export function evaluateGt(ctx: GtContext): GtEvaluation {
  const { world, devices, cables } = setUpGt(ctx)
  const ticks = ticksFor(world, cables)
  world.run(Math.min(WARM_UP, ticks))
  world.reset()
  for (const d of devices) d.charge = chargeOf(d)
  world.run(ticks)
  return { world, devices, networks: networksOf(devices, cables), ticks }
}

export function chargeOf({ device }: Pick<GtDevice, 'device'>): number {
  return device instanceof Buffer ? device.charge : device instanceof Machine ? (device.battery?.charge ?? 0) : 0
}

function isAir(bp: Blueprint, pos: Vec3): boolean {
  const state = bp.get(pos)
  return state === null || /^minecraft:(cave_|void_)?air$/.test(state.id.toString())
}

/** 設計図が大きいほど、調べる tick を減らす */
function ticksFor(world: GtWorld, cables: ReadonlyMap<string, CableNode>): number {
  let effort = world.devices.length + cables.size
  for (const d of world.devices) {
    for (const side of d.outputs) {
      const start = world.net.at(neighbor(d.pos, side), oppositeDirection(side))
      if (start) effort += world.net.routesFrom(start).reduce((n, r) => n + 1 + r.cables.length, 0)
    }
  }
  return Math.max(FEWEST_TICKS, Math.min(MOST_TICKS, Math.floor(EFFORT / Math.max(1, effort))))
}
