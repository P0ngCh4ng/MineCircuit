// 設計図から、電気を受け渡すブロックと電線を作り、動かして調べる（docs/gregtech.md「調べ方」）。

import type { BlockState } from '../../domain/blockState'
import type { Blueprint } from '../../domain/blueprint'
import { DIRECTIONS, isDirection, oppositeDirection, type Direction } from '../../domain/direction'
import type { RawNbt } from '../../domain/nbt'
import type { Vec3 } from '../../domain/vec3'
import type { RecipeBook } from '../../io/modpack/recipes'
import type { AssumptionLog } from '../assumptionLog'
import { nbtBoolean, nbtCompound, nbtNumber, nbtString } from '../nbtValues'
import type { Provenance } from '../provenance'
import { generatorTank, GT_NAMESPACE, gtBlockOf, tankSize, voltageOf, type GtBlock, type MachineSpec, type SteamBlock } from './gtBlocks'
import { batteryOf, readFluids, readStacks } from './gtItems'
import { cableNode, neighbor, posKey, COLD, type CableNode } from './gtNet'
import { boilerFuelOf, fuelOf, limitOutputs, overclock, pickRecipe, tiedOutput, type BoilerBurn, type Fuel, type GtRecipe } from './gtRecipes'
import { Buffer, Converter, Creative, Device, Generator, GtWorld, Machine } from './gtSim'
import { ENDLESS, ItemNet, ItemPipe, SlotStore, type ItemPipeSpec, type ItemStore } from './gtItemPipes'
import { Outbox } from './gtOutbox'
import { Drum, FluidPipe, reachedFrom, type PipeSpec } from './gtPipes'
import { Boiler, boilerSpec, STEAM, SteamMachine, steamWork } from './gtSteam'
import { portOf } from './gtTransport'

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
  readonly block: Exclude<GtBlock, { readonly kind: 'cable' | 'pipe' | 'itemPipe' }>
  readonly device: Device
  /** 機械だけが持つ */
  readonly job?: Job
  /** できた物を自動で出す設定なのに、出す面の先に受けるものがない */
  readonly nowhere?: readonly ('items' | 'fluids')[]
  /** 発電機だけが持つ。燃料が分からなければ null */
  readonly fuel?: { readonly fluid: string; readonly use: Fuel } | null
  /** 発電機の、止まっている理由 */
  readonly stopped?: 'suspended' | 'badFuel' | 'noSky'
  /** ボイラーだけが持つ。中の燃料が分からなければ null */
  readonly burn?: BoilerBurn | null
  /** 蒸気の機械だけが持つ。排気の面がふさがっている */
  readonly ventBlocked?: boolean
  /** 調べ始めの電池の中身 */
  charge: number
}

export interface GtNetwork {
  readonly devices: readonly GtDevice[]
  readonly cables: readonly CableNode[]
}

export interface GtEvaluation {
  readonly bp: Blueprint
  readonly world: GtWorld
  readonly devices: readonly GtDevice[]
  readonly networks: readonly GtNetwork[]
  readonly pipes: readonly FluidPipe[]
  readonly itemPipes: readonly ItemPipe[]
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
  /** 蒸気のボイラーが、いちばん熱くなったあとを見る。水と燃料は来続けるとみなす */
  readonly steady?: boolean
  /** 0 から n - 1 の数を選ぶ。ゲームでは乱数 */
  readonly pick?: (n: number) => number
  /** ボイラーの数える tick の始まり。ゲームでは決まっていないので、試験台で全部を試す */
  readonly clock?: number
}

const NO_CONNECTIONS = 'つながりの生データのない電線は、隣の電線と機械の全部につながるとみなした。ゲームで生データのない電線を置くと、どこにもつながらない'
const NO_PIPE_CONNECTIONS = 'つながりの生データのない液体のパイプは、隣のブロックの全部につながるとみなした'
const NO_ITEM_CONNECTIONS = 'つながりの生データのない物のパイプは、隣のブロックの全部につながるとみなした'
const EMPTIED = '自動で出した物が届く入れ物は、いっぱいにならないとみなした。物は、いつも 1 番目の先に届く'
const FOREIGN_STORE = 'ほかの Mod のブロックは、生データがあれば物を受けるとみなした'
const COVERS = 'カバーの動き（機械を止める・電気を作るなど）は数えていない'
const FUELED = '燃料の入っていない発電機に、燃料が足りるだけ来るとみなした'
const FED = '機械の中の材料が、使う速さで来続けるとみなした'
const BOILED = '蒸気のボイラーは、水と燃料が来続けて、いちばん熱くなったあとの量で計算した。作る蒸気の量は、GregTech の初めの設定の値'
const SUNNY = '太陽光のボイラーは、晴れた昼が続いて、いちばん熱くなったあとの量で計算した。夜と雨の間は冷える'
const STEAM_USERS: ReadonlySet<string> = new Set(['steam', 'generator', 'pipe', 'drum'])
const STEAM_AWAY = 'ボイラーから、蒸気の機械・発電機・パイプ・ドラムのほかのブロック（組み立てる機械の口など）に流れる蒸気は数えていない'
const STEAMED = 'ボイラーの蒸気が届かない蒸気の機械は、蒸気が足りるとみなした'
const DRUMMED = '自動の搬出があるドラムは、中の液体が来続けるとみなした。ほかのドラムは、いっぱいにならないとみなした'
/** 届いた液体を使う計算がないもの */
const UNUSED = 'パイプかドラムから、電気の機械とボイラーに入る液体は計算していない。機械は中に入っている物で動き、ボイラーは水と燃料が足りるとみなした'
const FIXED_FUEL = 'パイプかボイラーから燃料が届く発電機は、届いた分だけで動くとみなした'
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

type Worker = { readonly name: string; readonly tier: number; readonly spec: MachineSpec }

function noteTied(block: Worker, recipe: GtRecipe, pos: Vec3, log: AssumptionLog): void {
  const tied = tiedOutput(block.name, block.tier, recipe)
  if (tied) log.add(`この段の粉砕機は、できる物の一部だけを出す。量の同じ ${tied} が代わりに出ることがある。どちらが出るかは、ゲームの起動ごとに変わりうる`, pos)
}

function jobOf(block: Worker, pos: Vec3, data: RawNbt | null, { book, loads, log }: GtContext): Job {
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
    // 自動で出すなら、中にあっても空く
    itemsOut: nbtBoolean(data, 'autoOutputItems') ? [] : readStacks(nbtCompound(data, 'exportItems')),
    fluidsOut: nbtBoolean(data, 'autoOutputFluids') ? [] : readFluids(nbtCompound(data, 'exportFluids')),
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

/** 自動で出す面（GT-AUTO-OUTPUT）。設定がないか、枠がなければ null */
function exitOf(block: Extract<GtBlock, { kind: 'machine' }>, data: RawNbt | null, front: Direction, what: 'Items' | 'Fluids'): Direction | null {
  if (block.spec.slots[what === 'Items' ? 1 : 3] === 0 || !nbtBoolean(data, `autoOutput${what}`)) return null
  return facingOf(data, front, what)
}

/** できた物の出口の面。自動で出さない設定でも、この面からは入らない */
function facingOf(data: RawNbt | null, front: Direction, what: 'Items' | 'Fluids'): Direction {
  const side = nbtString(data, `outputFacing${what}`)
  return side !== null && isDirection(side) ? side : oppositeDirection(front)
}

function machineOf(block: Extract<GtBlock, { kind: 'machine' }>, pos: Vec3, data: RawNbt | null, stored: number, front: Direction, ctx: Setting): GtDevice {
  const job = ctx.jobs(block, pos, data)
  const work = job.recipe && overclock(job.recipe, block.tier, Math.min(block.tier, nbtNumber(data, 'overclockTier') ?? block.tier))
  const slot = readStacks(nbtCompound(data, 'chargerInventory'))[0]
  const { steady, items, log } = ctx
  const outputs = limitOutputs(block.name, block.tier, job.recipe?.outputs ?? [])
  const fluids = job.recipe?.fluidsOut ?? []
  let [itemSide, fluidSide] = [exitOf(block, data, front, 'Items'), exitOf(block, data, front, 'Fluids')]
  const nowhere: ('items' | 'fluids')[] = []
  if (steady) {
    // できる物がなければ、出すものもない。行き先のない物と、行き先を計算しない液体は、ほかの方法で取り出すとみなす
    if (outputs.length === 0) itemSide = null
    if (fluids.length === 0) fluidSide = null
    if (itemSide && destinations(items, pos, itemSide).length === 0) {
      nowhere.push('items')
      itemSide = null
    }
    if (itemSide) log.add(EMPTIED)
    const ends = fluidSide ? ctx.fluidEnds(pos, fluidSide) : []
    const takers = ends.filter((to) => takesFluids(ctx.bp, to))
    if (fluidSide && takers.length === 0) nowhere.push('fluids')
    if (!takers.some((to) => FLUID_USERS.has(gtBlockOf(ctx.bp.get(to)!.id)?.kind ?? ''))) fluidSide = null
  }
  const room = { slots: block.spec.slots[1], tanks: block.spec.slots[3], size: tankSize(block.spec.tank, block.tier) }
  const outbox =
    itemSide || fluidSide
      ? new Outbox(
          pos, itemSide, fluidSide, outputs, fluids, steady ? null : room,
          steady ? [] : readStacks(nbtCompound(data, 'exportItems')).map((s) => ({ id: s.id, count: s.count })),
          steady ? [] : readFluids(nbtCompound(data, 'exportFluids')).map((f) => ({ id: f.id, count: f.amount })),
          ctx.pick(5),
        )
      : null
  const device = new Machine(pos, block.tier, stored, work, slot ? batteryOf(slot) : null, undefined, outbox)
  return { pos, block, device, job: job.recipe && !work ? { ...job, problem: 'lowTier' } : job, charge: device.battery?.charge ?? 0, ...(nowhere.length > 0 ? { nowhere } : {}) }
}

/** 届いた液体を、計算で使うもの */
const FLUID_USERS: ReadonlySet<string> = new Set(['generator', 'drum'])

/** 液体を受けるブロックか。ほかの Mod は、生データがあれば受けるとみなす */
function takesFluids(bp: Blueprint, pos: Vec3): boolean {
  const state = bp.get(pos)
  if (!state || isAir(bp, pos)) return false
  const { namespace } = state.id
  return namespace === GT_NAMESPACE ? Boolean(portOf(state)?.fluids) : namespace !== 'minecraft' && bp.blockEntityAt(pos) !== null
}

/** pos の side の面から出した物が届く先。届く順 */
export function destinations(items: ItemNet, pos: Vec3, side: Direction): readonly Vec3[] {
  const to = items.next(pos, side)
  if (!to) return []
  const face = oppositeDirection(side)
  if ('store' in to) return to.store.take(face, '', 1, false) > 0 ? [neighbor(pos, side)] : []
  if (to.pipe.blocked.has(face)) return []
  return items.routesFrom(to.pipe, face).flatMap((r) => (items.stores.get(posKey(r.to))!.take(r.face, '', 1, false) > 0 ? [r.to] : []))
}

/** 本体の入れ物と、枠の数 */
const STORES: readonly (readonly [RegExp, number])[] = [
  [/^((trapped_)?chest|barrel|(\w+_)?shulker_box)$/, 27],
  [/^(dispenser|dropper)$/, 9],
  [/^hopper$/, 5],
  [/^((blast_)?furnace|smoker|brewing_stand)$/, 3],
]

/** 物を入れられる GregTech のブロック。ほかは、物の口があっても入らない（出すだけの口など） */
const TAKES_ITEMS = /(_(crate|super_chest|quantum_chest|buffer|input_bus|dual_input_hatch)|^(creative_chest|coke_oven(_hatch)?|primitive_blast_furnace|[lh]p_steam_solid_boiler|[lh]p_steam_(alloy_smelter|compressor|extractor|forge_hammer|furnace|macerator|rock_crusher)))$/
const CLOSED: ItemStore = { take: () => 0 }

/** 物の口があるブロック。なければ null（GT-ITEM-STORE） */
function storeAt(bp: Blueprint, pos: Vec3, state: BlockState, { log, steady }: GtContext): ItemStore | null {
  const { namespace, path } = state.id
  const data = bp.blockEntityAt(pos)
  if (namespace === GT_NAMESPACE) {
    if (!portOf(state)?.items) return null
    const block = gtBlockOf(state.id)
    if (block?.kind !== 'machine') return TAKES_ITEMS.test(path) ? ENDLESS : CLOSED
    const [size, out] = block.spec.slots
    const closed = out > 0 && !nbtBoolean(data, 'allowInputFromOutputSideItems') ? facingOf(data, state.properties.facing as Direction, 'Items') : null
    if (!steady) return new SlotStore(size, readStacks(nbtCompound(data, 'importItems')), closed)
    return { take: (face, _item, amount) => (face === closed ? 0 : amount) }
  }
  if (namespace !== 'minecraft') {
    if (data === null) return null
    log.add(FOREIGN_STORE)
    return ENDLESS
  }
  const size = STORES.find(([r]) => r.test(path))?.[1]
  return size === undefined ? null : steady ? ENDLESS : new SlotStore(size, readStacks(data))
}

function generatorOf(block: Extract<GtBlock, { kind: 'generator' }>, pos: Vec3, data: RawNbt | null, stored: number, front: Direction, { book, log, steady, supplied }: Setting): GtDevice {
  const inside = readFluids(nbtCompound(data, 'importFluids'))[0]
  // 燃料でない液体も入り、タンクをふさぐ
  const coming = supplied(pos).find((id) => fuelOf(book, block.recipe, id)) ?? supplied(pos)[0]
  const fluid = inside ?? (coming === undefined ? undefined : { id: coming, amount: 0 })
  const use = fluid ? fuelOf(book, block.recipe, fluid.id) : null
  const suspended = nbtString(nbtCompound(data, 'recipeLogic'), 'status') === 'suspend'
  const stopped = suspended ? 'suspended' : fluid && !use ? 'badFuel' : undefined
  if (!fluid && !stopped) log.add(FUELED)
  const tank = fluid && fluid.id === coming ? { fluid: coming, amount: steady ? 0 : fluid.amount, each: use?.amount ?? 1, size: generatorTank(block.name, block.tier) } : null
  if (tank && use && steady) log.add(FIXED_FUEL)
  const device = new Generator(pos, block.tier, stored, front, stopped ? null : (use ?? { power: 32, ticks: 20 }), tank)
  return { pos, block, device, fuel: fluid && use ? { fluid: fluid.id, use } : null, ...(stopped ? { stopped } : {}), charge: 0 }
}

function drumOf(block: Extract<GtBlock, { kind: 'drum' }>, pos: Vec3, data: RawNbt | null, { log, steady, pick }: Setting): GtDevice {
  const inside = readFluids(nbtCompound(data, 'cache'))[0]
  const emits = nbtBoolean(data, 'autoOutputFluids') === true && inside !== undefined
  if (steady) log.add(DRUMMED)
  const amount = inside?.amount ?? 0
  const device = new Drum(pos, steady ? Infinity : block.capacity, block.proof, inside?.id ?? '', steady && emits ? Infinity : amount, emits, pick(5))
  return { pos, block, device, charge: 0 }
}

/** 光が通り、上にあっても空が見えるもの */
const CLEAR = /(^|_)(glass|glass_pane|barrier|light)$|_(cable|wire|pipe)$/
/** 当たり判定がなく、排気の面の前にあってもふさがないもの。雪は、排気で壊れる（GT-STEAM-VENT） */
const OPEN = /(^|_)(snow|snow_block|water|lava|torch|rail|button|lever|sign|pressure_plate|grass|fern|flower|sapling|redstone_wire|tripwire|vine|fire)$/

function ventBlocked(bp: Blueprint, pos: Vec3): boolean {
  const state = bp.get(pos)
  return state !== null && !isAir(bp, pos) && !OPEN.test(state.id.path)
}

/** 上の全部のブロックが、空の光を通すか（GT-BOILER-SOLAR） */
function seesSky(bp: Blueprint, [x, y, z]: Vec3): boolean {
  for (let up = y + 1; up < bp.size[1]; up++) if (!isAir(bp, [x, up, z]) && !CLEAR.test(bp.get([x, up, z])!.id.path)) return false
  return true
}

function boilerOf(block: Extract<SteamBlock, { kind: 'boiler' }>, pos: Vec3, data: RawNbt | null, front: Direction, { bp, book, log, steady, clock = 0 }: GtContext): GtDevice {
  const solar = block.fuel === 'solar'
  const fuel = block.fuel === 'solid' ? readStacks(nbtCompound(data, 'fuelHandler'))[0] : solar ? undefined : readFluids(nbtCompound(data, 'fuelTank'))[0]
  const burn = fuel ? boilerFuelOf(book, fuel, block.tier) : null
  const suspended = nbtString(nbtCompound(data, 'recipeLogic'), 'status') === 'suspend'
  const stopped = solar ? (seesSky(bp, pos) ? undefined : 'noSky') : suspended ? 'suspended' : burn === 'unusable' ? 'badFuel' : undefined
  const spec = boilerSpec(block.fuel, block.tier)
  const tankOf = (key: string): number => readFluids(nbtCompound(data, key))[0]?.amount ?? 0
  // 設計図を調べるときは、水と燃料が来続けて、いちばん熱くなったあとを見る
  const known = burn !== 'unusable' && burn ? burn : null
  const lasts = solar || steady ? Infinity : known && fuel ? Math.floor(('count' in fuel ? fuel.count : fuel.amount) / known.amount) * known.ticks : 0
  const burning = stopped ? 0 : lasts
  const device = steady
    ? new Boiler(pos, spec, solar ? 'up' : front, 0, stopped ? 0 : spec.hottest, Infinity, burning)
    : new Boiler(pos, spec, solar ? 'up' : front, tankOf('steamTank'), nbtNumber(data, 'currentTemperature') ?? 0, tankOf('waterTank'), burning, clock)
  device.wait = steady ? 0 : (nbtNumber(data, 'timeBeforeCoolingDown') ?? 0)
  if (steady) log.add(solar ? SUNNY : BOILED)
  if (steady && device.exits.some((d) => !isAir(bp, neighbor(pos, d)) && !STEAM_USERS.has(gtBlockOf(bp.get(neighbor(pos, d))!.id)?.kind ?? ''))) log.add(STEAM_AWAY)
  return { pos, block, device, burn: known, ...(stopped ? { stopped } : {}), charge: 0 }
}

function steamOf(block: Extract<SteamBlock, { kind: 'steam' }>, pos: Vec3, data: RawNbt | null, front: Direction, ctx: Setting): GtDevice {
  const { bp, log, steady, supplied } = ctx
  const job = ctx.jobs(block, pos, data)
  const work = job.recipe && steamWork(job.recipe, block.tier)
  const fed = steady === true && !supplied(pos).includes(STEAM)
  if (fed && work) log.add(STEAMED)
  const side = nbtString(data, 'outputFacing')
  const blocked = ventBlocked(bp, neighbor(pos, side !== null && isDirection(side) ? side : oppositeDirection(front)))
  const device = new SteamMachine(pos, block.tier, steady ? 0 : (readFluids(nbtCompound(data, 'steamTank'))[0]?.amount ?? 0), work, fed)
  // ふさがっていても、次の排気が要るまでの 1 回は動く
  if (blocked) device.runsLeft = nbtBoolean(data, 'needsVenting') ? 0 : 1
  return { pos, block, device, ventBlocked: blocked, job: job.recipe && !work ? { ...job, problem: 'lowTier' } : job, charge: 0 }
}

function deviceOf(pos: Vec3, state: BlockState, block: GtDevice['block'], data: RawNbt | null, ctx: Setting): GtDevice {
  const front = state.properties.facing as Direction
  const stored = nbtNumber(nbtCompound(data, 'energyContainer'), 'energyStored') ?? 0
  const others = DIRECTIONS.filter((d) => d !== front)
  const plain = (device: Device): GtDevice => ({ pos, block, device, charge: 0 })
  if ((block.kind === 'machine' || block.kind === 'boiler') && ctx.supplied(pos).length > 0) ctx.log.add(UNUSED)
  switch (block.kind) {
    case 'machine':
      return machineOf(block, pos, data, stored, front, ctx)
    case 'steam':
      return steamOf(block, pos, data, front, ctx)
    case 'boiler':
      return boilerOf(block, pos, data, front, ctx)
    case 'generator':
      return generatorOf(block, pos, data, stored, front, ctx)
    case 'drum':
      return drumOf(block, pos, data, ctx)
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

/** 電気を受け渡さないもの */
const isFluid = (d: GtDevice): boolean => isSteam(d) || d.block.kind === 'drum'
export const isSteam = (d: GtDevice): boolean => d.block.kind === 'steam' || d.block.kind === 'boiler'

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
  readonly pipes: ReadonlyMap<string, FluidPipe>
}

type Setting = GtContext & {
  readonly pick: (n: number) => number
  /** ボイラー・ドラム・機械から、その位置に届く液体 */
  readonly supplied: (pos: Vec3) => readonly string[]
  readonly jobs: (block: Worker, pos: Vec3, data: RawNbt | null) => Job
  readonly items: ItemNet
  /** pos の side の面から出した液体が届く位置 */
  readonly fluidEnds: (pos: Vec3, side: Direction) => readonly Vec3[]
}

/** ボイラー・ドラム・液体を自動で出す機械から、直接かパイプで届く先を集める */
function suppliesOf(bp: Blueprint, pipes: ReadonlyMap<string, FluidPipe>, jobs: Setting['jobs'], steady: boolean): Setting['supplied'] {
  const found = new Map<string, string[]>()
  const give = (pos: Vec3, d: Direction, fluid: string): void => {
    for (const to of reachedFrom(pipes, pos, d)) {
      const key = posKey(to)
      const list = found.get(key) ?? []
      found.set(key, list)
      if (!list.includes(fluid)) list.push(fluid)
    }
  }
  bp.forEachBlock((at, state) => {
    const pos: Vec3 = [...at]
    const block = gtBlockOf(state.id)
    if (block?.kind === 'boiler') {
      const front = block.fuel === 'solar' ? 'up' : state.properties.facing
      for (const d of DIRECTIONS) if (d !== front && d !== 'down') give(pos, d, STEAM)
    } else if (block?.kind === 'drum') {
      const data = bp.blockEntityAt(pos)
      const fluid = readFluids(nbtCompound(data, 'cache'))[0]
      if (fluid && nbtBoolean(data, 'autoOutputFluids')) give(pos, 'down', fluid.id)
    } else if (block?.kind === 'machine') {
      const data = bp.blockEntityAt(pos)
      const side = exitOf(block, data, state.properties.facing as Direction, 'Fluids')
      if (!side) return
      for (const f of jobs(block, pos, data).recipe?.fluidsOut ?? []) if (f.fluids[0]) give(pos, side, f.fluids[0])
      // 前からタンクに入っている液体は、1 回で出きる
      if (!steady) for (const f of readFluids(nbtCompound(data, 'exportFluids'))) give(pos, side, f.id)
    }
  })
  return (pos) => found.get(posKey(pos)) ?? []
}

/** 物のパイプ 1 つ（GT-PIPE-CONNECT） */
function itemPipeAt(bp: Blueprint, pos: Vec3, spec: ItemPipeSpec, log: AssumptionLog): ItemPipe {
  const data = bp.blockEntityAt(pos)
  const bits = nbtNumber(data, 'connections')
  if (bits === null) log.add(NO_ITEM_CONNECTIONS)
  const sides = bits === null ? new Set(DIRECTIONS.filter((d) => !isAir(bp, neighbor(pos, d)))) : sidesOf(bits)
  return new ItemPipe(pos, spec, sides, sidesOf(nbtNumber(data, 'blockedConnections') ?? 0))
}

/** 液体のパイプ 1 つ（GT-PIPE-CONNECT） */
function pipeAt(bp: Blueprint, pos: Vec3, spec: PipeSpec, log: AssumptionLog, pick: (n: number) => number): FluidPipe {
  const data = bp.blockEntityAt(pos)
  const bits = nbtNumber(data, 'connections')
  if (bits === null) log.add(NO_PIPE_CONNECTIONS)
  const sides = bits === null ? new Set(DIRECTIONS.filter((d) => !isAir(bp, neighbor(pos, d)))) : sidesOf(bits)
  const list = data?.value.get('Fluids')
  const contents = (list?.type === 'list' ? list.value : []).filter((f) => f.type === 'compound').map((f) => ({ fluid: nbtString(f, 'FluidName') ?? '', amount: nbtNumber(f, 'Amount') ?? 0 }))
  return new FluidPipe(pos, spec, sides, sidesOf(nbtNumber(data, 'blockedConnections') ?? 0), contents, pick)
}

/** アプリで使う、いつも同じ並びの乱数 */
function steadyPick(): (n: number) => number {
  let seed = 1
  return (n) => {
    seed = (seed * 48_271) % 2_147_483_647
    return seed % n
  }
}

/** 設計図に入っている始めの値で、動かす前の形を作る */
export function setUpGt(ctx: GtContext): GtSetup {
  const { bp, log } = ctx
  const pick = ctx.pick ?? steadyPick()
  const pipes = new Map<string, FluidPipe>()
  bp.forEachBlock((pos, state) => {
    const block = gtBlockOf(state.id)
    if (block?.kind === 'pipe') pipes.set(posKey([...pos]), pipeAt(bp, [...pos], block.spec, log, pick))
  })
  const itemPipes = new Map<string, ItemPipe>()
  const stores = new Map<string, ItemStore>()
  bp.forEachBlock((at, state) => {
    const block = gtBlockOf(state.id)
    if (block?.kind === 'itemPipe') itemPipes.set(posKey([...at]), itemPipeAt(bp, [...at], block.spec, log))
    const store = storeAt(bp, [...at], state, ctx)
    if (store) stores.set(posKey([...at]), store)
  })
  const items = new ItemNet(itemPipes, stores)
  const known = new Map<string, Job>()
  const jobs: Setting['jobs'] = (block, pos, data) => {
    const key = posKey(pos)
    const job = known.get(key) ?? jobOf(block, pos, data, ctx)
    known.set(key, job)
    return job
  }
  const setting: Setting = { ...ctx, pick, jobs, items, supplied: suppliesOf(bp, pipes, jobs, ctx.steady === true), fluidEnds: (pos, side) => reachedFrom(pipes, pos, side) }
  const devices: GtDevice[] = []
  const wires: { pos: Vec3; block: Extract<GtBlock, { kind: 'cable' }>; data: RawNbt | null }[] = []
  bp.forEachBlock((pos, state) => {
    const block = gtBlockOf(state.id)
    if (!block) return
    const data = bp.blockEntityAt(pos)
    if (nbtCompound(data, 'cover')?.value.size) log.add(COVERS)
    if (block.kind === 'pipe' || block.kind === 'itemPipe') return
    if (block.kind === 'cable') wires.push({ pos: [...pos], block, data })
    else devices.push(deviceOf([...pos], state, block, data, setting))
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
  return { world: new GtWorld(devices.map((d) => d.device), [...cables.values()], [...pipes.values()], items), devices, cables, pipes }
}

export function evaluateGt(ctx: GtContext): GtEvaluation {
  const { world, devices, cables, pipes } = setUpGt({ ...ctx, steady: true })
  const ticks = ticksFor(world, cables)
  world.run(Math.min(WARM_UP, ticks))
  world.reset()
  for (const d of devices) d.charge = chargeOf(d)
  world.run(ticks)
  return { bp: ctx.bp, world, devices, networks: networksOf(devices.filter((d) => !isFluid(d)), cables), pipes: [...pipes.values()], itemPipes: [...world.items.pipes.values()], ticks }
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
  let effort = world.devices.length + cables.size + world.pipes.length * 2 + world.items.pipes.size
  for (const d of world.devices) {
    for (const side of d.outputs) {
      const start = world.net.at(neighbor(d.pos, side), oppositeDirection(side))
      if (start) effort += world.net.routesFrom(start).reduce((n, r) => n + 1 + r.cables.length, 0)
    }
  }
  return Math.max(FEWEST_TICKS, Math.min(MOST_TICKS, Math.floor(EFFORT / Math.max(1, effort))))
}
