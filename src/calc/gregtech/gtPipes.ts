// 液体のパイプとドラムの動き（docs/gregtech.md「液体のパイプ」）。

import { DIRECTIONS, oppositeDirection, type Direction } from '../../domain/direction'
import type { Vec3 } from '../../domain/vec3'
import { fluidNature } from './gtFluids'
import { neighbor, posKey } from './gtNet'
import { Device, type GtWorld } from './gtSim'

/** パイプが耐えるもの（GT-PIPE-VALUES） */
export interface PipeProof {
  readonly heat: number
  readonly gas: boolean
  readonly acid: boolean
  readonly cold: boolean
  readonly plasma: boolean
}

export interface PipeSpec extends PipeProof {
  /** 1 本に入る量（mB） */
  readonly capacity: number
  /** 別々の液体を通せる本数 */
  readonly channels: number
}

/** 低温の液体とみなす温度 */
const CRYOGENIC = 120
/** 配る間隔（tick） */
const PERIOD = 5

export type Misfit = 'hot' | 'gas' | 'acid' | 'cold' | 'plasma'

/** 液体を通すと壊れる理由（GT-PIPE-FIT）。壊れないか、性質が分からなければ null */
export function misfitOf(proof: PipeProof, fluid: string): Misfit | null {
  const nature = fluidNature(fluid)
  if (!nature) return null
  const { temperature, state, acid } = nature
  if (state === 'plasma' && !proof.plasma) return 'plasma'
  if (state !== 'plasma' && temperature > proof.heat) return 'hot'
  if (acid && !proof.acid) return 'acid'
  if (state === 'gas' && !proof.gas) return 'gas'
  return temperature < CRYOGENIC && !proof.cold ? 'cold' : null
}

interface Channel {
  fluid: string
  amount: number
}

/** 液体のパイプ 1 つ（GT-PIPE-SPREAD） */
export class FluidPipe {
  readonly channels: Channel[]
  /** 配った量の合計 */
  moved = 0
  /** 通れない液体が来て、壊れた */
  broken: { readonly fluid: string; readonly why: Misfit } | null = null
  /** 液体が来た面と、前に調べたときの面 */
  private from = new Set<Direction>()
  private before = ''

  constructor(
    readonly pos: Vec3,
    readonly spec: PipeSpec,
    readonly sides: ReadonlySet<Direction>,
    /** 入れない面。出すことはできる */
    readonly blocked: ReadonlySet<Direction>,
    contents: readonly Channel[],
    /** 0 から n - 1 の数を選ぶ。ゲームでは乱数 */
    private readonly pick: (n: number) => number,
    private clock = pick(PERIOD),
  ) {
    this.channels = Array.from({ length: spec.channels }, (_, i) => contents[i] ?? { fluid: '', amount: 0 })
  }

  /** face の面から入れる。入る量を返す */
  pour(face: Direction, fluid: string, amount: number, execute: boolean): number {
    if (this.broken || !this.sides.has(face) || this.blocked.has(face)) return 0
    const channel = this.channels.find((c) => c.amount > 0 && c.fluid === fluid) ?? this.channels.find((c) => c.amount === 0)
    if (!channel) return 0
    const taken = Math.min(amount, Math.max(0, this.spec.capacity - channel.amount))
    if (!execute || taken <= 0) return taken
    channel.fluid = fluid
    channel.amount += taken
    this.from.add(face)
    const why = misfitOf(this.spec, fluid)
    if (why) this.broken = { fluid, why }
    return taken
  }

  tick(world: GtWorld): void {
    if (this.broken || ++this.clock % PERIOD !== 0) return
    if (this.from.size === DIRECTIONS.length) this.from.clear()
    // 来た面が前と変わったときは、次まで配らない
    const settled = this.key() === this.before
    const first = this.pick(this.channels.length)
    this.channels.forEach((_, i) => {
      const channel = this.channels[(i + first) % this.channels.length]!
      if (channel.amount === 0 || !settled) return
      this.spread(world, channel)
      this.from.clear()
    })
    this.before = this.key()
  }

  private key(): string {
    return DIRECTIONS.filter((d) => this.from.has(d)).join()
  }

  private spread(world: GtWorld, channel: Channel): void {
    const first = this.pick(DIRECTIONS.length)
    const targets = DIRECTIONS.map((_, i) => DIRECTIONS[(i + first) % DIRECTIONS.length]!)
      .filter((d) => this.sides.has(d) && !this.from.has(d))
      .map((d) => ({ d, room: world.pour(this.pos, d, channel.fluid, channel.amount, false) }))
      .filter((t) => t.room > 0)
    const room = targets.reduce((n, t) => n + t.room, 0)
    const most = Math.min(this.spec.capacity / 2, channel.amount)
    for (const t of targets) {
      if (channel.amount === 0) return
      // 空きの割合で分ける。1 mB より少なくても、1 mB は出す
      const share = room > most ? Math.max(1, Math.floor((t.room * most) / room)) : t.room
      const moved = world.pour(this.pos, t.d, channel.fluid, Math.min(share, channel.amount), true)
      channel.amount -= moved
      this.moved += moved
    }
  }
}

/** ドラム。自動の搬出は下の面だけ（GT-DRUM） */
export class Drum extends Device {
  constructor(
    pos: Vec3,
    capacity: number,
    private readonly proof: PipeProof,
    public fluid: string,
    stored: number,
    readonly emits: boolean,
    private clock = 0,
  ) {
    super(pos, capacity, stored)
    // 上限より多く入っていても、減らない
    this.stored = stored
  }
  accepts(): boolean {
    return false
  }
  input(): readonly [number, number] {
    return [0, 0]
  }
  override pour(face: Direction, fluid: string, amount: number, execute: boolean): number {
    // 出す面の下からは、止めていても入らない
    if (face === 'down' || (this.stored > 0 && this.fluid !== fluid) || misfitOf(this.proof, fluid)) return 0
    const taken = Math.min(amount, Math.max(0, this.capacity - this.stored))
    if (!execute || taken <= 0) return taken
    this.fluid = fluid
    this.stored += taken
    this.received += taken
    return taken
  }
  tick(world: GtWorld): void {
    if (++this.clock % PERIOD !== 0 || !this.emits || this.stored === 0) return
    const moved = world.pour(this.pos, 'down', this.fluid, this.stored, true)
    this.stored -= moved
    this.sent += moved
  }
}

/** start の side の面から出した液体が届く、パイプでないブロックの位置 */
export function reachedFrom(pipes: ReadonlyMap<string, FluidPipe>, start: Vec3, side: Direction): readonly Vec3[] {
  const ends: Vec3[] = []
  const seen = new Set<FluidPipe>()
  const enter = (from: Vec3, d: Direction): void => {
    const to = neighbor(from, d)
    const pipe = pipes.get(posKey(to))
    const face = oppositeDirection(d)
    if (!pipe) ends.push(to)
    else if (pipe.sides.has(face) && !pipe.blocked.has(face)) seen.add(pipe)
  }
  enter(start, side)
  for (const pipe of seen) for (const d of pipe.sides) enter(pipe.pos, d)
  return ends
}
