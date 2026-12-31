// 設計図の TechReborn のブロックを、電気を受ける面・出す面・量に直す（docs/techreborn.md「電気の口」）。

import type { BlockState } from '../../domain/blockState'
import type { Blueprint } from '../../domain/blueprint'
import { DIRECTIONS, directionVector, HORIZONTAL_DIRECTIONS, oppositeDirection, type Direction } from '../../domain/direction'
import type { RawNbt } from '../../domain/nbt'
import { addVec3, type Vec3 } from '../../domain/vec3'
import type { RecipeBook } from '../../io/modpack/recipes'
import type { AssumptionLog } from '../assumptionLog'
import type { CalcMode } from '../calcPlugin'
import { nbtCompound, nbtNumber, nbtString } from '../nbtValues'
import { FUSION, GENERATORS, MACHINES, SPECIAL_STORAGES, STORAGES, TIERS, TRANSFORMERS, TR_NAMESPACE, type GeneratorSpec, type MachineSpec, type ShapeId } from './trBlocks'
import { cycleTicks, findJob, machineLimits, readStacks, readUpgrades, type Job, type JobResult, type Stack } from './trMachines'
import { furnaceHeat, shapeProblems, type ShapeProblem } from './trShapes'
import type { TrValues } from './trValues'

export interface TrDevice {
  readonly pos: Vec3
  readonly id: string
  readonly kind: 'generator' | 'storage' | 'transformer' | 'machine'
  /** 面ごとの、1 tick に受け取れる量と出せる量 */
  readonly input: Readonly<Record<Direction, number>>
  readonly output: Readonly<Record<Direction, number>>
  readonly capacity: number
  readonly stored: number
  /** 1 tick に作る量 */
  readonly make: number
  /** 1 tick に使う量（平均） */
  readonly use: number
  /** 使う量が決まらない機械の、いちばん多いときの量 */
  readonly unknownUse: number
  /** 同じ持ち主の interdimensional_su は、中身が同じ */
  readonly owner?: string
  readonly job?: Job
  readonly problem?: Exclude<JobResult, { job: Job }>['problem'] | 'paused' | 'noRing'
  /** 高炉の熱と、要る熱 */
  readonly heat?: number
  readonly heatNeeded?: number
  readonly shape?: { readonly id: ShapeId; readonly problems: readonly ShapeProblem[] }
  /** 夜の太陽光の量 */
  readonly night?: number
  /** 核融合炉の点火に要る量 */
  readonly ignition?: number
  /** 中の物・アップグレード・設定のどれかがある。スキーマティキャノンで置くと消える（TR-CANNON） */
  readonly configured: boolean
}

export interface DeviceContext {
  readonly bp: Blueprint
  readonly values: TrValues
  readonly book: RecipeBook | null
  readonly mode: CalcMode
  readonly log: AssumptionLog
  /** 仮の入出力で機械に入れた物。位置 → 枠の番号 → 物 */
  readonly given: ReadonlyMap<string, ReadonlyMap<number, Stack>>
}

type Faces = Record<Direction, number>
const faces = (f: (d: Direction) => number): Faces => Object.fromEntries(DIRECTIONS.map((d) => [d, f(d)])) as Faces
const NONE = faces(() => 0)

const blockAt = (bp: Blueprint, pos: Vec3): string => bp.get(pos)?.id.toString() ?? 'minecraft:air'

/** 赤石の設定（TR-REDSTONE）。0 は無視、1 は信号があるとき、2 は信号がないときだけ動く */
function allowed(ctx: DeviceContext, pos: Vec3, data: RawNbt | null, part: 'power_io' | 'recipe_processing'): boolean {
  const mode = nbtNumber(nbtCompound(data, 'redstoneConfig'), part) ?? 0
  if (mode === 0) return true
  const signal = DIRECTIONS.some((d) => ctx.bp.neighbor(pos, d)?.id.toString() === 'minecraft:redstone_block')
  ctx.log.add('赤石の信号は、隣のレッドストーンブロックだけを調べた。ほかの出どころはないとみなした', pos)
  return (mode === 1) === signal
}

export function readDevice(ctx: DeviceContext, pos: Vec3, state: BlockState, data: RawNbt | null): TrDevice | null {
  const id = state.id.path
  const base: Common = {
    pos,
    id,
    // 向きのプロパティがない書き方の設計図は、ゲームの既定の北とみなす
    facing: (state.properties.facing ?? 'north') as Direction,
    data,
    io: 1,
    stored: nbtNumber(nbtCompound(data, 'PowerAcceptor'), 'energy') ?? 0,
    configured: readStacks(data, 'Items').size > 0 || readStacks(data, 'Upgrades').size > 0 || isConfigured(data),
  }
  if (id in GENERATORS) return generator(ctx, withIo(ctx, base), GENERATORS[id]!)
  if (id in TRANSFORMERS) return transformer(ctx, withIo(ctx, base), TRANSFORMERS[id]!)
  if (id in STORAGES || (SPECIAL_STORAGES as readonly string[]).includes(id)) return storage(ctx, withIo(ctx, base))
  if (id in MACHINES) return machine(ctx, withIo(ctx, base), MACHINES[id]!)
  return id === FUSION ? fusion(ctx, withIo(ctx, base)) : null
}

interface Common {
  readonly pos: Vec3
  readonly id: string
  readonly facing: Direction
  readonly data: RawNbt | null
  /** 赤石の設定で電気の出し入れが止まっていれば 0 */
  readonly io: 0 | 1
  readonly stored: number
  readonly configured: boolean
}

const withIo = (ctx: DeviceContext, c: Common): Common => ({ ...c, io: allowed(ctx, c.pos, c.data, 'power_io') ? 1 : 0 })

/** 初期値と違う設定がある。赤石、物と液体の自動の出し入れ、adjustable_su の出力、核融合炉の大きさ */
function isConfigured(data: RawNbt | null): boolean {
  if ((nbtNumber(data, 'output') ?? 64) !== 64 || (nbtNumber(data, 'size') ?? 6) !== 6) return true
  const redstone = nbtCompound(data, 'redstoneConfig')
  if (redstone && [...redstone.value.keys()].some((k) => nbtNumber(redstone, k) !== 0)) return true
  const slots = nbtCompound(data, 'slotConfig')
  return ([...(slots?.value.values() ?? []), ...[nbtCompound(data, 'fluidConfig')]] as (RawNbt | null)[]).some(
    (s) => s?.type === 'compound' && (nbtNumber(s, 'input') === 1 || nbtNumber(s, 'output') === 1),
  )
}

function common(c: Common): Pick<TrDevice, 'pos' | 'id' | 'stored' | 'configured' | 'make' | 'use' | 'unknownUse'> {
  return { pos: c.pos, id: c.id, stored: c.stored, configured: c.configured, make: 0, use: 0, unknownUse: 0 }
}

function generator(ctx: DeviceContext, c: Common, spec: GeneratorSpec): TrDevice {
  const read = (key: GeneratorSpec['output'] | undefined): number => (key === undefined ? 0 : typeof key === 'number' ? key : ctx.values.get(key))
  const make = read(spec.make)
  const output = read(spec.output) * c.io
  const made = generated(ctx, c, spec, make)
  return {
    ...common(c),
    kind: 'generator',
    input: NONE,
    output: faces(() => output),
    capacity: spec.kind === 'creative' ? Infinity : spec.kind === 'sun' ? make * read(spec.capacity) : read(spec.capacity),
    make: made,
    ...(spec.night && made > 0 ? { night: read(spec.night) } : {}),
  }
}

/** 発電機が 1 tick に作る量 */
function generated(ctx: DeviceContext, c: Common, spec: GeneratorSpec, make: number): number {
  const { bp, log, mode } = ctx
  switch (spec.kind) {
    case 'creative':
      return Infinity
    case 'solid':
    case 'fluid': {
      const fueled = spec.kind === 'solid' ? (nbtNumber(c.data, 'BurnTime') ?? 0) > 0 || readStacks(c.data, 'Items').has(0) : hasFuel(c.data, spec)
      if (fueled) return make
      if (mode === 'saved') return 0
      log.add('燃料の入っていない発電機に、燃料が足りるだけ入るとみなした')
      return make
    }
    case 'water':
      return HORIZONTAL_DIRECTIONS.filter((d) => blockAt(bp, addVec3(c.pos, directionVector(d))) === 'minecraft:water').length * make
    case 'wind':
      log.add('風車は、高さ 65 以上に置くとみなした。それより低いと電気を作らない')
      return make
    case 'egg':
      return blockAt(bp, addVec3(c.pos, [0, 1, 0])) === 'minecraft:dragon_egg' ? make : 0
    case 'sun':
      if (!underSky(bp, c.pos)) {
        log.add('ソーラーパネルの上に光を通すか分からないブロックがあるので、空が見えないとみなした', c.pos)
        return 0
      }
      log.add('ソーラーパネルの作る量は、晴れた日の正午の量とみなした。朝と夕方は減り、夜と雨の日は夜の量になる')
      return make
    case 'rod':
      log.add('避雷針の電気は雷雨のときだけなので、0 とした', c.pos)
      return 0
  }
}

function hasFuel(data: RawNbt | null, spec: GeneratorSpec): boolean {
  const tank = nbtCompound(data, spec.tank!)
  return (nbtNumber(tank, 'Amount') ?? 0) > 0 && (nbtString(tank, 'Fluid') ?? '') in spec.fuels!
}

/** 上のマスが全部、光を通すと分かっているブロックか（TR-GEN-SUN） */
function underSky(bp: Blueprint, pos: Vec3): boolean {
  for (let y = pos[1] + 1; y < bp.size[1]; y++) {
    if (!/^minecraft:(air|(?!tinted)(\w+_)?glass(_pane)?|\w*(torch|lantern|rail)|chain|iron_bars|ladder|lever|redstone_wire)$|^techreborn:\w+_cable$/.test(blockAt(bp, [pos[0], y, pos[2]]))) return false
  }
  return true
}

function transformer(ctx: DeviceContext, c: Common, tier: number): TrDevice {
  const [high, low] = [TIERS[tier]!, TIERS[tier - 1]!]
  const front = ctx.values.get('misc.general.IC2TransformersStyle') === 1
  return {
    ...common(c),
    kind: 'transformer',
    input: faces((d) => ((d === c.facing) === front ? high * c.io : 0)),
    output: faces((d) => ((d === c.facing) === front ? 0 : low * c.io)),
    capacity: high * 2,
  }
}

function storage(ctx: DeviceContext, c: Common): TrDevice {
  const { values } = ctx
  let limits: { input: number; output: number; capacity: number; owner?: string }
  if (c.id === 'adjustable_su') {
    // TR-AESU
    const extra = readUpgrades(c.data, values).superconductors
    const most = TIERS[5]! * (extra > 0 ? 1 + 2 ** (extra + 2) : 1)
    limits = { input: most, output: Math.min(c.data ? (nbtNumber(c.data, 'output') ?? 0) : 64, most), capacity: values.get('machines.aesu.AesuMaxEnergy') }
  } else if (c.id === 'interdimensional_su') {
    // TR-IDSU。持ち主がいないと、電気の口がない
    const owner = nbtString(c.data, 'ownerUdid') ?? ''
    if (owner === '') ctx.log.add('持ち主のいない interdimensional_su は、電気を出し入れしない。置いた人が持ち主になる', c.pos)
    else ctx.log.add('interdimensional_su の中身は持ち主ごとに共有で、設計図では分からない。空とみなした', c.pos)
    const rate = owner === '' ? 0 : TIERS[5]!
    limits = { input: rate, output: rate, capacity: values.get('machines.idsu.IdsuMaxEnergy'), owner }
  } else if (c.id === 'lapotronic_su') limits = lapotronic(ctx, c.pos)
  else limits = { input: TIERS[STORAGES[c.id]!.tier]!, output: TIERS[STORAGES[c.id]!.tier]!, capacity: STORAGES[c.id]!.capacity }
  return {
    ...common(c),
    kind: 'storage',
    input: faces((d) => (d === c.facing ? 0 : limits.input * c.io)),
    output: faces((d) => (d === c.facing ? limits.output * c.io : 0)),
    capacity: limits.capacity,
    ...(limits.owner ? { owner: limits.owner } : {}),
  }
}

const LSU_STORAGE = `${TR_NAMESPACE}:lsu_storage`

/** lapotronic_su（TR-LESU）。隣の lsu_storage のかたまり1つだけを数える */
function lapotronic(ctx: DeviceContext, pos: Vec3): { input: number; output: number; capacity: number } {
  const { bp, values, log } = ctx
  const groups: Vec3[][] = []
  for (const d of DIRECTIONS) {
    const start = addVec3(pos, directionVector(d))
    if (blockAt(bp, start) !== LSU_STORAGE || groups.some((g) => g.some((p) => p.join() === start.join()))) continue
    groups.push(connected(bp, start))
  }
  if (groups.length > 1) log.add('lapotronic_su は、隣の lsu_storage のかたまりを1つだけ使う。下・上・北・南・西・東の順で最初のものとみなした', pos)
  const cells = groups[0] ?? []
  const controllers = new Set(cells.flatMap((p) => DIRECTIONS.map((d) => addVec3(p, directionVector(d))).filter((n) => blockAt(bp, n) === `${TR_NAMESPACE}:lapotronic_su`).map((n) => n.join())))
  if (controllers.size > 1) log.add('同じ lsu_storage のかたまりに lapotronic_su が2つ以上ある。先に動いた1つだけが使うので、どれも使えたときの量を出した', pos)
  const count = cells.length
  // ゲームは 32 ビットの整数で計算し、あふれて負になったら最大の値にする
  const capacity = Math.imul(count + 1, values.get('machines.lesu.LesuMaxEnergyPerBlock'))
  return {
    input: count < 32 ? TIERS[1]! : count < 128 ? TIERS[2]! : TIERS[3]!,
    output: values.get('machines.lesu.LesuBaseOutput') + count * values.get('machines.lesu.LesuExtraIO'),
    capacity: capacity < 0 ? 2147483647 : capacity,
  }
}

function connected(bp: Blueprint, start: Vec3): Vec3[] {
  const cells = [start]
  const seen = new Set([start.join()])
  for (const c of cells) {
    for (const d of DIRECTIONS) {
      const next = addVec3(c, directionVector(d))
      if (seen.has(next.join()) || blockAt(bp, next) !== LSU_STORAGE) continue
      seen.add(next.join())
      cells.push(next)
    }
  }
  return cells
}

function machine(ctx: DeviceContext, c: Common, spec: MachineSpec): TrDevice {
  const { values, bp } = ctx
  const upgrades = readUpgrades(spec.fixed ? null : c.data, values)
  const limits = machineLimits(spec, upgrades, values)
  const input = limits.input * c.io
  const base = {
    ...common(c),
    kind: 'machine' as const,
    input: spec.backOnly ? faces((d) => (d === oppositeDirection(c.facing) ? input : 0)) : faces(() => input),
    output: NONE,
    capacity: limits.capacity,
  }
  const { use } = spec
  const amount = (v: Extract<MachineSpec['use'], { amount: unknown }>['amount']): number => Math.trunc((typeof v === 'number' ? v : values.get(v)) * upgrades.power)
  if (use.kind === 'always') return { ...base, use: amount(use.amount) / (use.every ?? 1) }
  if (use.kind === 'upTo') return { ...base, unknownUse: amount(use.amount) }
  const shape = spec.shape && { id: spec.shape, problems: shapeProblems(bp, c.pos, c.facing, spec.shape) }
  if (use.kind === 'input') return { ...base, unknownUse: input, ...(shape ? { shape } : {}) }
  const back = directionVector(oppositeDirection(c.facing))
  const shaped = !shape || shape.problems.length === 0
  const heat = spec.shape === 'blastFurnace' && shaped ? furnaceHeat(bp, c.pos, c.facing) : 0
  const found = findJob(
    { use, capacity: limits.capacity, upgrades, data: c.data, stacks: ctx.given.get(c.pos.join()) ?? readStacks(c.data, 'Items') },
    { shaped, heat, pool: blockAt(bp, addVec3(c.pos, [back[0] * 2, 0, back[2] * 2])) },
    ctx.book,
  )
  const extra = { ...(shape ? { shape } : {}), ...(spec.shape === 'blastFurnace' ? { heat } : {}) }
  if (!('job' in found)) {
    const waiting = found.problem === 'empty' || found.problem === 'noBook'
    return { ...base, ...extra, problem: found.problem, unknownUse: waiting && shaped ? input : 0, ...(found.heat !== undefined ? { heatNeeded: found.heat } : {}) }
  }
  // 電気炉・圧延機・自動作業台は、recipe_processing の設定を見ない
  if (use.kind === 'recipe' && !allowed(ctx, c.pos, c.data, 'recipe_processing')) return { ...base, ...extra, problem: 'paused' }
  return { ...base, ...extra, job: found.job, use: (found.job.power * found.job.ticks) / cycleTicks(found.job) }
}

/** 核融合炉（TR-FUSION-RING・TR-FUSION-RUN） */
function fusion(ctx: DeviceContext, c: Common): TrDevice {
  const { values, bp, mode, log, data = c.data } = { ...ctx, data: c.data }
  const size = Math.min(nbtNumber(data, 'size') ?? 6, values.get('machines.fusion_reactor.FusionReactorMaxCoilSize'))
  const problems = shapeProblems(bp, c.pos, c.facing, 'fusion', size)
  const strength = Math.max(Math.round(0.5 * Math.max(size - 5, 0) ** 1.8 * 100) / 100, 1)
  const base = { ...common(c), kind: 'generator' as const, input: NONE, output: NONE, capacity: Math.trunc(values.get('machines.fusion_reactor.FusionReactorMaxEnergy') * strength), shape: { id: 'fusion' as const, problems } }
  const stacks = ctx.given.get(c.pos.join()) ?? readStacks(data, 'Items')
  const found = findJob(
    { use: { kind: 'recipe', type: `${TR_NAMESPACE}:fusion_reactor`, inputs: [0, 1], outputs: [2] }, capacity: Infinity, upgrades: readUpgrades(null, values), data, stacks },
    { shaped: true, heat: 0, pool: '' },
    ctx.book,
  )
  const input = values.get('machines.fusion_reactor.FusionReactorMaxInput') * c.io
  const vertical = (d: Direction): boolean => d === 'up' || d === 'down'
  const charging = { input: faces((d) => (vertical(d) ? 0 : input)), unknownUse: input }
  // 輪ができていなくても、電気は受け取る。いっぱいになるまで
  if (problems.length > 0) return { ...base, input: charging.input, problem: 'noRing' }
  if (!('job' in found)) return { ...base, ...charging, problem: found.problem }
  if (!allowed(ctx, c.pos, data, 'recipe_processing')) return { ...base, ...charging, problem: 'paused' }
  const { recipe } = found.job
  const ignition = recipe.powered!.startPower ?? 0
  if (mode === 'saved' && nbtNumber(data, 'hasStartedCrafting') !== 1) return { ...base, ...charging, ignition }
  if (mode === 'running') log.add('核融合炉は、点火が済んで動いているとみなした', c.pos)
  const power = recipe.powered!.power
  return {
    ...base,
    output: faces((d) => (vertical(d) ? values.get('machines.fusion_reactor.FusionReactorMaxOutput') * c.io : 0)),
    job: { recipe, ticks: recipe.duration, power: 0 },
    make: power > 0 ? Math.trunc(power * strength) : Math.abs(power),
    ignition,
  }
}
