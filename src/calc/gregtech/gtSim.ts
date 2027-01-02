// 電気の動きを、ゲームの決まりで 1 tick ずつ調べる（docs/gregtech.md「電気」「調べ方」）。
// 出どころの並びや待ち時間で結果が決まるので、つり合いの式では出せない。

import { DIRECTIONS, oppositeDirection, type Direction } from '../../domain/direction'
import type { Vec3 } from '../../domain/vec3'
import { voltageOf } from './gtBlocks'
import { ItemNet } from './gtItemPipes'
import { CableNet, neighbor, posKey, type CableNode, type Port } from './gtNet'
import type { Outbox } from './gtOutbox'

/** 電池 1 つ */
export interface Battery {
  readonly id: string
  readonly tier: number
  readonly capacity: number
  charge: number
  /** 減らない（クリエイティブの電池） */
  readonly infinite: boolean
}

/** 機械がしている仕事。段を上げたあとの値（GT-OVERCLOCK） */
export interface Work {
  /** 1 tick に使う電気の電圧と電流 */
  readonly voltage: number
  readonly amps: number
  readonly duration: number
}

/** 電気を受け渡すブロック 1 つ。調べた間の合計を持つ */
export abstract class Device implements Port {
  stored: number
  /** 受けた電気と出した電気の合計 */
  received = 0
  sent = 0
  /** 爆発したときに来た電圧 */
  exploded: number | null = null
  protected taken = 0

  constructor(
    readonly pos: Vec3,
    readonly capacity: number,
    stored: number,
  ) {
    this.stored = Math.min(stored, capacity)
  }

  /** 電気を出す面 */
  readonly outputs: readonly Direction[] = []

  abstract accepts(side: Direction): boolean
  abstract tick(world: GtWorld): void
  /** 受ける電圧と、1 tick に受ける電流 */
  abstract input(): readonly [voltage: number, amps: number]
  /** face の面から液体を入れる。入る量を返す。execute でなければ、調べるだけ */
  pour(_face: Direction, _fluid: string, _amount: number, _execute: boolean): number {
    return 0
  }
  /** 高い電圧で爆発するか */
  protected readonly explodes: boolean = true

  hasSpace(): boolean {
    return this.capacity > this.stored
  }

  startTick(): void {
    this.taken = 0
  }

  /** 調べた間の合計を 0 に戻す */
  reset(): void {
    this.received = this.sent = 0
  }

  /** GT-ENERGY-IN・GT-OVERVOLTAGE */
  accept(_side: Direction, voltage: number, amps: number): number {
    const [limit, most] = this.input()
    if (this.taken >= most) return 0
    if (voltage > limit && this.explodes) {
      this.exploded = voltage
      return Math.min(amps, most - this.taken)
    }
    const used = Math.min(Math.floor((this.capacity - this.stored) / voltage), amps, most - this.taken)
    if (used <= 0) return 0
    this.stored += voltage * used
    this.received += voltage * used
    this.taken += used
    return used
  }

  /** ためた電気を、面の順に出す（GT-ENERGY-OUT） */
  protected push(world: GtWorld, sides: readonly Direction[], voltage: number, most: number): void {
    const amps = Math.min(Math.floor(this.stored / voltage), most)
    let used = 0
    for (const side of sides) {
      if (used >= amps) break
      used += world.send(this.pos, side, voltage, amps - used)
    }
    this.stored -= used * voltage
    this.sent += used * voltage
  }
}

/** 変圧器・ダイオード・外枠（GT-TRANSFORMER・GT-DIODE・GT-HULL） */
export class Converter extends Device {
  constructor(
    pos: Vec3,
    capacity: number,
    stored: number,
    private readonly rate: { readonly input: readonly [number, number]; readonly output: readonly [number, number] },
    override readonly outputs: readonly Direction[],
    private readonly inputs: readonly Direction[],
    protected override readonly explodes: boolean,
  ) {
    super(pos, capacity, stored)
  }
  accepts(side: Direction): boolean {
    return this.exploded === null && this.inputs.includes(side)
  }
  input(): readonly [number, number] {
    return this.rate.input
  }
  tick(world: GtWorld): void {
    this.push(world, this.outputs, ...this.rate.output)
  }
}

/** クリエイティブの電源（GT-CREATIVE） */
export class Creative extends Device {
  override readonly outputs: readonly Direction[]
  constructor(
    pos: Vec3,
    private readonly voltage: number,
    private readonly amps: number,
    readonly source: boolean,
  ) {
    super(pos, 0, 0)
    this.outputs = source ? DIRECTIONS : []
  }
  accepts(): boolean {
    return !this.source
  }
  override hasSpace(): boolean {
    return true
  }
  input(): readonly [number, number] {
    return [this.voltage, this.amps]
  }
  override accept(_side: Direction, voltage: number, amps: number): number {
    const used = Math.min(amps, this.amps - this.taken)
    if (used <= 0) return 0
    if (voltage > this.voltage) {
      this.exploded = voltage
      return used
    }
    this.taken += used
    this.received += used * voltage
    return used
  }
  tick(world: GtWorld): void {
    if (!this.source) return
    let used = 0
    for (const side of DIRECTIONS) {
      if (used >= this.amps) break
      used += world.send(this.pos, side, this.voltage, this.amps - used)
    }
    this.sent += used * this.voltage
  }
}

type Chore = 'recipe' | 'output' | 'battery'

/** 1 tick にする事の並び。止めた事は、次に要るときに並びの最後に入る。並びで、同じ tick の中の順が決まる（GT-TICK-ORDER） */
class Chores {
  private running: Chore[] = []
  constructor(private waiting: Chore[]) {}
  set(chore: Chore, on: boolean): void {
    if (!on) {
      this.running = this.running.filter((c) => c !== chore)
      this.waiting = this.waiting.filter((c) => c !== chore)
    } else if (!this.running.includes(chore) && !this.waiting.includes(chore)) this.waiting.push(chore)
  }
  run(f: (chore: Chore) => void): void {
    this.running.push(...this.waiting.splice(0))
    for (const c of [...this.running]) if (this.running.includes(c)) f(c)
  }
}

/** 発電機（GT-GENERATOR） */
export class Generator extends Device {
  /** 燃料を燃やしていた tick の数 */
  burning = 0
  /** 燃料を使った量。1 回分を、並べた数だけ数える */
  batches = 0
  /** 燃料が足りず、並べる数を減らしたか、止まった回数 */
  hungry = 0
  override readonly outputs: readonly Direction[]
  private readonly chores: Chores
  /** 並べている数。0 なら、止まって燃料を調べている */
  private parallel = 0
  /** 覚えているレシピの、並べる数。空きがなくて止まると 1 になる。0 なら、燃料を探し直す */
  private remembered = 0
  private reused = false
  private progress = 0
  constructor(
    pos: Vec3,
    readonly tier: number,
    stored: number,
    front: Direction,
    /** 燃料 1 回分が 1 tick に作る電気と、燃える時間。燃料がなければ null */
    private readonly fuel: { readonly power: number; readonly ticks: number } | null,
    /** 燃料のタンク。来た分だけを燃やす。null なら、燃料が足りるだけ来る */
    readonly tank: { readonly fluid: string; amount: number; readonly each: number; readonly size: number } | null = null,
  ) {
    super(pos, voltageOf(tier) * 64, stored)
    this.outputs = [front]
    this.chores = new Chores(this.stored >= voltageOf(tier) ? ['recipe', 'output'] : ['recipe'])
  }
  /** いっぱいでないときに、1 tick に作る電気 */
  get power(): number {
    return this.fuel ? this.most(this.fuel.power) * this.fuel.power : 0
  }
  private most(power: number): number {
    return Math.floor(voltageOf(this.tier) / power)
  }
  accepts(): boolean {
    return false
  }
  input(): readonly [number, number] {
    return [0, 0]
  }
  override reset(): void {
    super.reset()
    this.burning = this.batches = this.hungry = 0
  }
  override pour(_face: Direction, fluid: string, amount: number, execute: boolean): number {
    const { tank } = this
    if (tank?.fluid !== fluid) return 0
    const taken = Math.min(amount, tank.size - tank.amount)
    if (execute && taken > 0) {
      tank.amount += taken
      this.chores.set('recipe', true)
    }
    return taken
  }
  /** 中の燃料で、並べて燃やせる数 */
  private get fuelled(): number {
    return this.tank ? Math.floor(this.tank.amount / this.tank.each) : Infinity
  }
  private use(batches: number): void {
    this.batches += batches
    if (this.tank) this.tank.amount -= batches * this.tank.each
  }
  tick(world: GtWorld): void {
    this.chores.run((c) => (c === 'recipe' ? this.burn() : this.give(world)))
  }
  private give(world: GtWorld): void {
    const before = this.stored
    this.push(world, this.outputs, voltageOf(this.tier), 1)
    if (this.stored !== before) this.changed()
  }
  private changed(): void {
    this.chores.set('output', this.stored >= voltageOf(this.tier))
    this.chores.set('recipe', true)
  }
  private burn(): void {
    const { fuel } = this
    if (!fuel) return this.chores.set('recipe', false)
    if (this.parallel === 0) return this.relight(fuel.power)
    const made = this.parallel * fuel.power
    if (this.capacity - this.stored < made) return
    this.stored += made
    this.burning++
    this.progress++
    this.changed()
    if (this.progress < fuel.ticks) return
    this.progress = 0
    if (this.reused) {
      this.reused = false
      this.parallel = 0
      return
    }
    if (!this.light(fuel.power)) this.remembered = 1
  }
  /** 止まっているとき。前と同じ数で入るなら、そのまま始める（終わると、次を始めるまでに 1 tick 余る） */
  private relight(power: number): void {
    if (this.remembered > 0 && this.capacity - this.stored >= this.remembered * power && this.fuelled >= this.remembered) {
      this.parallel = this.remembered
      this.use(this.parallel)
      this.reused = true
    } else if (!this.light(power)) this.chores.set('recipe', false)
    this.remembered = 0
  }
  /** 次の燃料を使い始める。並べる数は、空きに入り、燃料が足りるまで半分にする */
  private light(power: number): boolean {
    const room = Math.min(this.most(power), Math.floor((this.capacity - this.stored) / power))
    if (this.fuelled < room) this.hungry++
    this.parallel = this.most(power)
    while (this.parallel > 0 && (this.capacity - this.stored < this.parallel * power || this.fuelled < this.parallel)) this.parallel = Math.floor(this.parallel / 2)
    this.use(this.parallel)
    return this.parallel > 0
  }
}

/** レシピで動く機械（GT-RECIPE-RUN・GT-CHARGER-SLOT） */
export class Machine extends Device {
  /** 終わった回数、動いた tick の数、電気がなくて止まった回数、進みのいちばん大きい値 */
  finished = 0
  working = 0
  starved = 0
  furthest = 0
  /** 中の物で、あと何回動けるか。材料が来続けるとみなすので、初めは限りがない */
  runsLeft = Infinity
  /** 前に動いたレシピを覚えている。受ける電流が、そのレシピの電流になる */
  private remembers = false
  /** 覚えているレシピで始め直した。そのレシピが終わると、次を始めるまでに 1 tick 余る（GT-RECIPE-RUN） */
  private reused = false
  /** 次に始めるときは、レシピを探し直す */
  private stale = false
  private status: 'idle' | 'working' | 'waiting' = 'idle'
  private progress = 0
  private attempts = 0
  private delay = 0
  private readonly chores = new Chores(['recipe'])
  constructor(
    pos: Vec3,
    readonly tier: number,
    stored: number,
    readonly work: Work | null,
    readonly battery: Battery | null,
    capacity = voltageOf(tier) * 64,
    /** できた物を自動で出す機械だけが持つ。ほかの機械の、できた物の行き先は調べない */
    readonly outbox: Outbox | null = null,
  ) {
    super(pos, capacity, stored)
    this.chores.set('battery', this.batteryMoves() !== 0)
  }
  accepts(): boolean {
    return this.exploded === null
  }
  input(): readonly [number, number] {
    const extra = this.status !== 'idle' && this.stored < this.capacity / 2 ? 1 : 0
    return [voltageOf(this.tier), (this.remembers ? this.work!.amps : 1) + extra]
  }
  override accept(side: Direction, voltage: number, amps: number): number {
    const used = super.accept(side, voltage, amps)
    if (used > 0 && this.exploded === null) this.changed()
    return used
  }
  override reset(): void {
    super.reset()
    this.finished = this.working = this.starved = this.furthest = 0
    this.outbox?.reset()
  }
  tick(world: GtWorld): void {
    this.chores.run((c) => (c === 'recipe' ? this.step() : this.useBattery()))
    if (this.outbox?.tick(world)) this.changed()
  }
  protected changed(): void {
    this.chores.set('recipe', true)
    this.chores.set('battery', this.batteryMoves() !== 0)
  }
  private step(): void {
    if (!this.work) return
    const use = this.work.voltage * this.work.amps
    if (this.status === 'idle') {
      const started = this.start(use)
      this.reused = started && this.remembers && !this.stale
      this.stale = false
      this.remembers = started
      if (!started) this.chores.set('recipe', false)
      return
    }
    if (this.delay > 0) this.delay--
    else if (this.stored >= use) {
      this.stored -= use
      if (use > 0) this.changed()
      this.status = 'working'
      this.working++
      this.furthest = Math.max(this.furthest, ++this.progress)
    } else {
      this.status = 'waiting'
      this.starved++
      this.attempts = Math.min(5, this.attempts + 1)
      this.delay = this.attempts * 60
      // 始めた次の tick は必ず動くので、進みは 1 より小さくならない
      this.progress = 1
    }
    if (this.progress < this.work.duration) return
    this.finished++
    this.outbox?.put()
    this.runsLeft--
    this.attempts = this.delay = 0
    if (this.reused) {
      this.status = 'idle'
      this.progress = 0
      this.stale = true
      this.reused = false
    } else this.start(use)
  }
  /** 始めるには、1 tick 分の電気が要る */
  private start(use: number): boolean {
    const starts = this.stored >= use && this.runsLeft > 0 && (this.outbox?.fits() ?? true)
    this.status = starts ? 'working' : 'idle'
    this.progress = 0
    return starts
  }
  /** 電池から機械へ動く電気。機械から電池へなら負の数（GT-CHARGER-SLOT） */
  private batteryMoves(): number {
    const b = this.battery
    if (!b) return 0
    const filled = this.stored / this.capacity
    if (b.tier === this.tier && filled <= 0.33) return Math.min(this.capacity - this.stored, voltageOf(b.tier), b.charge)
    return filled > 0.66 && b.tier <= this.tier ? -Math.min(this.stored, voltageOf(b.tier), b.capacity - b.charge) : 0
  }
  private useBattery(): void {
    const b = this.battery!
    const moved = this.batteryMoves()
    if (!b.infinite) b.charge -= moved
    this.stored += moved
    this.changed()
  }
}

/** 電池箱と充電器（GT-BUFFER-IN・GT-BUFFER-OUT・GT-CHARGER） */
export class Buffer extends Device {
  override readonly outputs: readonly Direction[]
  /** 入っていた電気がなくなった tick */
  emptiedAt: number | null = null
  private ticks = 0
  private readonly charged: boolean
  constructor(
    pos: Vec3,
    readonly tier: number,
    stored: number,
    readonly batteries: readonly Battery[],
    /** 出す面。充電器は null */
    private readonly front: Direction | null,
    private readonly enabled: boolean,
  ) {
    super(pos, Infinity, stored)
    this.outputs = front ? [front] : []
    this.each = front ? 2 : 4
    this.charged = this.charge >= voltageOf(tier)
  }
  /** 電池 1 つが受ける電流 */
  private readonly each: number
  accepts(side: Direction): boolean {
    return this.exploded === null && this.enabled && side !== this.front
  }
  override hasSpace(): boolean {
    return this.batteries.some((b) => b.charge < b.capacity)
  }
  input(): readonly [number, number] {
    return [voltageOf(this.tier), this.batteries.length * this.each]
  }
  /** 電池の中身の合計 */
  get charge(): number {
    return this.batteries.reduce((n, b) => n + b.charge, 0)
  }
  override accept(_side: Direction, voltage: number, amps: number): number {
    const open = this.batteries.filter((b) => b.charge < b.capacity)
    const left = open.length * this.each - this.taken
    if (left <= 0) return 0
    if (voltage > voltageOf(this.tier)) {
      this.exploded = voltage
      return Math.min(left, amps)
    }
    const internal = Math.min(left, Math.max(0, Math.trunc(this.stored / voltage)))
    const used = Math.min(amps, left - internal)
    this.taken += used
    this.received += used * voltage
    const energy = (used + internal) * voltage
    const share = Math.floor(energy / open.length)
    let charged = 0
    for (const b of open) {
      if (b.tier > this.tier) continue
      const moved = Math.min(share, voltageOf(b.tier) * this.each, b.capacity - b.charge)
      b.charge += moved
      charged += moved
    }
    this.stored += energy - charged - internal * voltage
    return used
  }
  tick(world: GtWorld): void {
    const voltage = voltageOf(this.tier)
    this.ticks++
    if (this.charge < voltage) {
      if (this.charged) this.emptiedAt ??= this.ticks
      return
    }
    if (this.front === null || !this.enabled) return
    const ready = this.batteries.filter((b) => b.charge > 0)
    if (ready.length === 0 || !world.reaches(this.pos, this.front)) return
    const internal = Math.abs(Math.min(0, Math.trunc(this.stored / voltage)))
    const most = Math.max(0, ready.length - internal)
    const used = most > 0 ? world.send(this.pos, this.front, voltage, most) : 0
    if (used === 0 && internal === 0) return
    this.sent += used * voltage
    const energy = (used + internal) * voltage
    const share = Math.floor(energy / ready.length)
    let given = 0
    for (const b of ready) {
      if (b.tier > this.tier) continue
      const moved = Math.min(share, voltageOf(b.tier), b.charge)
      if (!b.infinite) b.charge -= moved
      given += moved
    }
    this.stored += internal * voltage - (energy - given)
  }
}

/** 液体を配るもの */
export interface Pipe {
  readonly pos: Vec3
  moved: number
  pour(face: Direction, fluid: string, amount: number, execute: boolean): number
  tick(world: GtWorld): void
}

export class GtWorld {
  private readonly pipeAt: ReadonlyMap<string, Pipe>
  private readonly order: readonly (Device | Pipe)[]
  readonly net: CableNet
  private readonly byPos = new Map<string, Device>()
  private now = 0
  constructor(
    readonly devices: readonly Device[],
    cables: readonly CableNode[],
    readonly pipes: readonly Pipe[] = [],
    readonly items: ItemNet = new ItemNet(new Map(), new Map()),
  ) {
    this.order = [...devices, ...pipes]
    this.pipeAt = new Map(pipes.map((p) => [posKey(p.pos), p]))
    for (const d of devices) this.byPos.set(posKey(d.pos), d)
    this.net = new CableNet(cables, (key) => {
      const d = this.byPos.get(key)
      return d?.exploded === null ? d : undefined
    })
  }

  /** pos の side の面から隣へ液体を出す。入った量を返す */
  pour(pos: Vec3, side: Direction, fluid: string, amount: number, execute: boolean): number {
    const key = posKey(neighbor(pos, side))
    const to = this.pipeAt.get(key) ?? this.byPos.get(key)
    return amount > 0 && to ? to.pour(oppositeDirection(side), fluid, amount, execute) : 0
  }

  /** pos の side の面から隣へ物を出す。出した個数と、届いた個数を返す */
  give(pos: Vec3, side: Direction, item: string, amount: number): { readonly sent: number; readonly arrived: number } {
    return this.items.give(pos, side, item, amount, this.now)
  }

  /** pos の side の面の隣に、電線か、電気を受け渡すブロックがあるか */
  reaches(pos: Vec3, side: Direction): boolean {
    const to = neighbor(pos, side)
    return this.net.at(to, oppositeDirection(side)) !== undefined || this.byPos.has(posKey(to))
  }

  /** pos の side の面から隣へ電気を出す。流れた電流を返す */
  send(pos: Vec3, side: Direction, voltage: number, amps: number): number {
    const to = neighbor(pos, side)
    const face = oppositeDirection(side)
    const cable = this.net.at(to, face)
    if (cable) return this.net.accept(cable, face, voltage, amps)
    const port = this.byPos.get(posKey(to))
    return port?.accepts(face) && port.hasSpace() ? port.accept(face, voltage, amps) : 0
  }

  /** order は動かす順。ゲームでは、読み込む順で変わる */
  tick(order: readonly (Device | Pipe)[] = this.order): void {
    this.now++
    for (const d of this.devices) d.startTick()
    for (const x of order) if (!('exploded' in x) || x.exploded === null) x.tick(this)
    this.net.endTick()
  }

  run(ticks: number): void {
    for (let t = 0; t < ticks; t++) this.tick()
  }

  /** 調べた間の合計を 0 に戻す。温度と、起きたことは残す */
  reset(): void {
    for (const d of this.devices) d.reset()
    for (const p of [...this.pipes, ...this.items.pipes.values()]) p.moved = 0
    for (const c of this.net.cables) c.totalAmps = c.totalEnergy = c.peakAmps = 0
  }
}
