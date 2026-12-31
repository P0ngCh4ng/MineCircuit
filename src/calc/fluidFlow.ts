// 液体の広がりと流れの向き。Mod によらない。
// 規則は docs/create-stress.md「水車の水の流れ」の ST-FLUID-SPREAD・ST-FLUID-FLOW。
import type { Blueprint } from '../domain/blueprint'
import { HORIZONTAL_DIRECTIONS, directionVector, type Direction } from '../domain/direction'
import { addVec3, type Vec3 } from '../domain/vec3'

export type FluidKind = 'water' | 'lava'

/** 1マスの液体。amount は 1〜8（水源と落ちる液体は 8） */
export interface FluidCell {
  readonly kind: FluidKind
  readonly amount: number
  readonly source: boolean
  readonly falling: boolean
}

/** 広げる計算の上限（マスを調べ直す回数の合計）。超えたら、そこまでの状態を使う */
const MAX_TICKS = 2_000_000

const DOWN: Vec3 = [0, -1, 0]
const UP: Vec3 = [0, 1, 0]
const WEST_EAST_NORTH_SOUTH: readonly Vec3[] = [
  [-1, 0, 0],
  [1, 0, 0],
  [0, 0, -1],
  [0, 0, 1],
]

function key(p: Vec3): string {
  return `${p[0]},${p[1]},${p[2]}`
}

/** 液体ごとの広がり方（ST-FLUID-SPREAD）。loss は1マス横へ進むと減る量、search は下へ落ちられる所を探す遠さ、ticks は1マス進む間隔（オーバーワールド） */
type SpreadRules = Readonly<Record<FluidKind, { readonly loss: number; readonly search: number; readonly ticks: number }>>
const SPREAD_RULES: SpreadRules = {
  water: { loss: 1, search: 4, ticks: 5 },
  lava: { loss: 2, search: 2, ticks: 30 },
}
const NETHER_SPREAD_RULES: SpreadRules = { ...SPREAD_RULES, lava: { loss: 1, search: 4, ticks: 10 } }

/** ブロックが変わったことが伝わる順（西・東・下・上・北・南） */
const AROUND: readonly Vec3[] = [[-1, 0, 0], [1, 0, 0], DOWN, UP, [0, 0, -1], [0, 0, 1]]

/** 4つの横の隣の位置 */
function sidesOf(pos: Vec3): Vec3[] {
  return HORIZONTAL_DIRECTIONS.map((dir) => addVec3(pos, directionVector(dir)))
}

function sameCell(a: FluidCell | null, b: FluidCell | null): boolean {
  if (a === null || b === null) return a === b
  return a.kind === b.kind && a.amount === b.amount && a.source === b.source && a.falling === b.falling
}

function flowing(kind: FluidKind, amount: number, falling: boolean): FluidCell {
  return { kind, amount, source: false, falling }
}

function sourceCell(kind: FluidKind): FluidCell {
  return { kind, amount: 8, source: true, falling: false }
}

/** 液体のブロック（level の付いた水・溶岩）の液体。level がなければ水源 */
function fluidBlockCell(kind: FluidKind, level: string | undefined): FluidCell {
  const n = level === undefined ? 0 : Number(level)
  if (!Number.isInteger(n) || n <= 0) return sourceCell(kind)
  return n >= 8 ? flowing(kind, 8, true) : flowing(kind, 8 - n, false)
}

type CellKind =
  /** 液体を入れられる（空気か、液体のブロック） */
  | 'open'
  /** 液体を通さない固いブロック。水浸しなら水源を持つ */
  | 'solid'
  /** 泡の柱。水源で、液体は入れられない */
  | 'bubble'

/**
 * 設計図の水・溶岩を、Minecraft の決まりで落ち着くまで広げた結果（ST-FLUID-SPREAD）。
 * 液体を入れられるのは空気と液体のブロックだけ。ほかのブロックは固いとみなす。
 * 設計図の外は、横と上は空気（液体は出ていくが数えない）、一番下の段の下は地面。
 * sideBarrier は、Mod が横への広がりを止めるところ（Create の水車の上など）。from から dir の向きへ広がらないなら true
 */
export type SideBarrier = (bp: Blueprint, from: Vec3, dir: Direction) => boolean

/** 溶岩が水などに触れて固まったマス（CG-MEET）。from は、触れたときの溶岩（top は、溶岩が上から水に入った） */
export interface HardenedCell {
  readonly pos: Vec3
  readonly from: 'source' | 'flowing' | 'top'
}
/** 溶岩が固まる条件 */
export interface LavaHardening {
  /** pos の溶岩が固まるか。true なら、そのマスは固いブロックになる */
  hardens(field: FluidField, pos: Vec3): boolean
  /** ネザーか。溶岩が速く、遠くまで広がる */
  readonly nether: boolean
}

export class FluidField {
  /** 固まったマス */
  private readonly hard = new Map<string, HardenedCell>()
  /** 変わる液体（設計図の中の、空気か液体のブロックのマス） */
  private readonly cells = new Map<string, FluidCell>()
  /** 変わらない水源（水浸しのブロック・泡の柱） */
  private readonly fixed = new Map<string, FluidCell>()
  /** 設計図にあったときの液体 */
  private readonly original = new Map<string, FluidCell>()
  /** 設計図にあった液体の位置 */
  private readonly starts: Vec3[] = []
  private readonly done: boolean
  private readonly spreadRules: SpreadRules
  private stepCount = 0

  constructor(
    private readonly bp: Blueprint,
    maxTicks = MAX_TICKS,
    private readonly sideBarrier: SideBarrier | null = null,
    /** 溶岩が固まる条件。省略は、固まることを考えない */
    private readonly hardening: LavaHardening | null = null,
  ) {
    this.spreadRules = hardening?.nether ? NETHER_SPREAD_RULES : SPREAD_RULES
    for (const region of bp.regions) {
      region.forEachBlock((x, y, z, state) => {
        const pos = addVec3([x, y, z], region.offset)
        if (bp.locate(pos)?.region !== region) return
        const k = key(pos)
        const id = state.id.toString()
        let cell: FluidCell | null = null
        if (id === 'minecraft:water' || id === 'minecraft:lava') {
          cell = fluidBlockCell(id === 'minecraft:water' ? 'water' : 'lava', state.properties.level)
          this.cells.set(k, cell)
        } else if (id === 'minecraft:bubble_column' || state.properties.waterlogged === 'true') {
          cell = sourceCell('water')
          this.fixed.set(k, cell)
        }
        if (cell) {
          this.original.set(k, cell)
          this.starts.push(pos)
        }
      })
    }
    this.done = hardening ? this.spreadTimed(hardening, maxTicks) : this.spreadAll(maxTicks)
  }

  /** 落ち着くまで広げられたか。上限で止めたときは false */
  get settled(): boolean {
    return this.done
  }

  /** 溶岩が固まるかを調べながら広げたときに、マスを調べ直した回数 */
  get steps(): number {
    return this.stepCount
  }

  /** 溶岩が水などに触れて固まったマス */
  get hardened(): readonly HardenedCell[] {
    return [...this.hard.values()]
  }

  /** pos の液体。なければ null */
  at(pos: Vec3): FluidCell | null {
    const k = key(pos)
    return this.cells.get(k) ?? this.fixed.get(k) ?? null
  }

  /** pos の液体が、設計図にあったものと違う（広げる計算で決めた）か */
  simulated(pos: Vec3): boolean {
    const now = this.at(pos)
    return now !== null && !sameCell(now, this.original.get(key(pos)) ?? null)
  }

  /** pos の液体の流れの向き（ST-FLUID-FLOW）。長さ 1 か 0 */
  flow(pos: Vec3): Vec3 {
    const cell = this.at(pos)
    if (!cell) return [0, 0, 0]
    // 高さは 1/9 ブロックを単位にした整数。向きだけを使うので、単位は結果に関わらない
    const [west, east, north, south] = WEST_EAST_NORTH_SOUTH.map((d) => this.surfaceBeside(addVec3(pos, d), cell)) as [number, number, number, number]
    const [x, , z] = normalize([west - east, 0, north - south])
    return cell.falling && this.touchesWall(pos, cell.kind) ? normalize([x, -6, z]) : [x, 0, z]
  }

  /** cell の横の隣 side の液面の高さ。1段下にあれば 8 低い。流れに関わらない隣は、cell と同じ高さとする */
  private surfaceBeside(side: Vec3, cell: FluidCell): number {
    const beside = this.at(side)
    if (beside) return beside.kind === cell.kind ? beside.amount : cell.amount
    const lower = this.cellKind(side) === 'solid' ? null : this.at(addVec3(side, DOWN))
    return lower?.kind === cell.kind ? lower.amount - 8 : cell.amount
  }

  /** 横の隣か、その1つ上に、固いブロックがあるか */
  private touchesWall(pos: Vec3, kind: FluidKind): boolean {
    return [pos, addVec3(pos, UP)].some((level) => sidesOf(level).some((side) => this.solidFace(side, kind)))
  }

  private cellKind(pos: Vec3): CellKind {
    if (pos[1] < 0 || this.hard.has(key(pos))) return 'solid'
    const state = this.bp.get(pos)
    if (!state) return 'open'
    const id = state.id.toString()
    if (id === 'minecraft:water' || id === 'minecraft:lava') return 'open'
    if (id === 'minecraft:bubble_column') return 'bubble'
    return 'solid'
  }

  private inside(pos: Vec3): boolean {
    return this.bp.locate(pos) !== null
  }

  /** 横から液体を受け止める固いブロックか。同じ液体を持つマスは受け止めない */
  private solidFace(pos: Vec3, kind: FluidKind): boolean {
    return this.cellKind(pos) === 'solid' && this.at(pos)?.kind !== kind
  }

  private canHold(pos: Vec3): boolean {
    return this.cellKind(pos) === 'open'
  }

  private isSource(pos: Vec3, kind: FluidKind): boolean {
    const f = this.at(pos)
    return f !== null && f.kind === kind && f.source
  }

  /** pos から横へ、kind の液体が進める隣。止められる向き・同じ液体の水源・液体を入れられないブロックは除く */
  private waysOut(pos: Vec3, kind: FluidKind): Vec3[] {
    return HORIZONTAL_DIRECTIONS.filter((dir) => !this.sideBarrier?.(this.bp, pos, dir))
      .map((dir) => addVec3(pos, directionVector(dir)))
      .filter((side) => this.canHold(side) && !this.isSource(side, kind))
  }

  /** pos から下へ落ちられるか（下が同じ液体か、液体を入れられる所） */
  private drains(pos: Vec3, kind: FluidKind): boolean {
    const below = addVec3(pos, DOWN)
    return this.canHold(below) || this.at(below)?.kind === kind
  }

  private sourcesBeside(pos: Vec3, kind: FluidKind): number {
    return sidesOf(pos).filter((side) => this.isSource(side, kind)).length
  }

  /** まわりの液体から決まる、pos の液体（水源でないマス）。入ってこなければ null */
  private incoming(pos: Vec3, kind: FluidKind): FluidCell | null {
    if (kind === 'water' && this.sourcesBeside(pos, kind) >= 2) {
      const floor = addVec3(pos, DOWN)
      if (this.cellKind(floor) === 'solid' || this.isSource(floor, kind)) return sourceCell(kind)
    }
    if (this.at(addVec3(pos, UP))?.kind === kind) return flowing(kind, 8, true)
    const beside = sidesOf(pos).map((side) => this.at(side))
    const amount = Math.max(0, ...beside.map((f) => (f?.kind === kind ? f.amount : 0))) - this.spreadRules[kind].loss
    return amount > 0 ? flowing(kind, amount, false) : null
  }

  /**
   * pos から横へ広がる先。下へ落ちられる所に一番近い隣だけで、どこにもなければ進める隣の全部。
   * pos から1マスずつ広げて探す。マスごとに、一番近い道の最初の1歩（ways の番号）を持ち、
   * 落ちられる所に初めて届いたところで、その1歩を返す
   */
  private sideTargets(pos: Vec3, kind: FluidKind): Vec3[] {
    const ways = this.waysOut(pos, kind)
    const seen = new Set([key(pos)])
    let ring = new Map(ways.map((p, i) => [key(p), { pos: p, first: new Set([i]) }]))
    for (let distance = 0; distance <= this.spreadRules[kind].search && ring.size > 0; distance++) {
      const reached = new Set<number>()
      for (const [k, cell] of ring) {
        seen.add(k)
        if (this.drains(cell.pos, kind)) for (const i of cell.first) reached.add(i)
      }
      if (reached.size > 0) return ways.filter((_, i) => reached.has(i))
      const outer: typeof ring = new Map()
      for (const cell of ring.values()) {
        for (const next of this.waysOut(cell.pos, kind)) {
          const k = key(next)
          if (seen.has(k)) continue
          const known = outer.get(k)
          if (known) for (const i of cell.first) known.first.add(i)
          else outer.set(k, { pos: next, first: new Set(cell.first) })
        }
      }
      ring = outer
    }
    return ways
  }

  /** pos の液体を、下と横の空いたマスへ広げる */
  private pour(pos: Vec3, cell: FluidCell, changed: Vec3[]): void {
    const { kind } = cell
    const below = addVec3(pos, DOWN)
    // 溶岩は、下の水のマスに入って固まる
    const hardensBelow = this.hardening !== null && kind === 'lava' && this.canHold(below) && this.at(below)?.kind === 'water'
    const falls = hardensBelow || this.isFree(below)
    if (hardensBelow) this.harden(below, 'top', changed)
    // 真上（pos）に液体があるので、下に入るのは必ず落ちる液体
    else if (falls) this.put(below, flowing(kind, 8, true), changed)
    const sideways = falls ? this.sourcesBeside(pos, kind) >= 3 : cell.source || !this.drains(pos, kind)
    // 落ちる液体は、水でも溶岩でも横へ出られる。ほかは、減らすと残らない量なら出ない
    if (!sideways || (!cell.falling && cell.amount <= this.spreadRules[kind].loss)) return
    for (const side of this.sideTargets(pos, kind)) {
      const liquid = this.isFree(side) ? this.incoming(side, kind) : null
      if (liquid) this.put(side, liquid, changed)
    }
  }

  /** 空いていて、液体を入れられるか */
  private isFree(pos: Vec3): boolean {
    return this.at(pos) === null && this.canHold(pos)
  }

  /** 液体を置く。設計図の外は数えない */
  private put(pos: Vec3, cell: FluidCell, changed: Vec3[]): void {
    if (!this.inside(pos)) return
    this.cells.set(key(pos), cell)
    changed.push(pos)
  }

  private harden(pos: Vec3, from: HardenedCell['from'], changed: Vec3[]): void {
    this.cells.delete(key(pos))
    this.hard.set(key(pos), { pos, from })
    changed.push(pos)
  }

  /** 液体のある1マスを調べ直す。水源（水浸しのブロック・泡の柱を含む）は変わらず、広がるだけ */
  private revisit(pos: Vec3, cell: FluidCell, changed: Vec3[]): void {
    const now = cell.source ? cell : this.incoming(pos, cell.kind)
    if (!sameCell(now, cell)) {
      if (now) this.cells.set(key(pos), now)
      else this.cells.delete(key(pos))
      changed.push(pos)
    }
    if (now) this.pour(pos, now, changed)
  }

  /**
   * 溶岩が固まるときの広がり方（CG-ORDER）。固まる順で結果が変わるので、ゲームと同じ間隔で、時間の順に進める。
   * 調べ直すのは、変わったマスとその隣だけ。溶岩は、置かれたときと隣が変わったときに、すぐ固まる
   */
  private spreadTimed(hardening: LavaHardening, limit: number): boolean {
    const due = new Map<number, Vec3[]>()
    const queued = new Set<string>()
    let now = 0
    let last = 0
    const schedule = (p: Vec3): void => {
      const kind = this.at(p)?.kind
      const k = key(p)
      if (kind === undefined || queued.has(k)) return
      queued.add(k)
      const time = now + this.spreadRules[kind].ticks
      last = Math.max(last, time)
      const list = due.get(time)
      if (list) list.push(p)
      else due.set(time, [p])
    }
    /** 変わったマスとその隣で、溶岩を固めてから、次に調べる時刻を決める */
    const settle = (changed: Vec3[]): void => {
      for (let i = 0; i < changed.length; i++) {
        for (const p of [changed[i]!, ...AROUND.map((d) => addVec3(changed[i]!, d))]) {
          const cell = this.at(p)
          if (cell?.kind === 'lava' && this.canHold(p) && hardening.hardens(this, p)) this.harden(p, cell.source ? 'source' : 'flowing', changed)
          else schedule(p)
        }
      }
    }
    // ストラクチャーブロックは、固いブロックのあと、下の段から x・z の順に液体を置く。溶岩は、置いたときにもう固まることがある
    const order = [...this.starts].sort((a, b) => a[1] - b[1] || a[0] - b[0] || a[2] - b[2])
    this.cells.clear()
    for (const p of order) {
      if (this.fixed.has(key(p))) continue
      const cell = this.original.get(key(p))!
      this.cells.set(key(p), cell)
      if (cell.kind === 'lava' && hardening.hardens(this, p)) this.harden(p, cell.source ? 'source' : 'flowing', [])
    }
    settle(order)
    for (; now <= last; now++) {
      const batch = due.get(now) ?? []
      // 同じ時刻に調べるマスは、先に全部を列から出す。その間に隣が変われば、もう一度あとで調べる
      for (const pos of batch) queued.delete(key(pos))
      for (const pos of batch) {
        if (this.stepCount++ >= limit) return false
        const cell = this.at(pos)
        // 待っている間に固まったか、なくなったマス
        if (!cell) continue
        const changed: Vec3[] = []
        this.revisit(pos, cell, changed)
        settle(changed)
      }
      due.delete(now)
    }
    return true
  }

  /** 落ち着くまで調べ直す。変わったマスの近く（横に5・上下に2）だけをもう一度調べる */
  private spreadAll(limit: number): boolean {
    const queue: Vec3[] = []
    const queued = new Set<string>()
    const enqueue = (p: Vec3): void => {
      const k = key(p)
      if (queued.has(k) || this.at(p) === null) return
      queued.add(k)
      queue.push(p)
    }
    for (const p of this.starts) enqueue(p)
    let next = 0
    while (next < queue.length) {
      if (next >= limit) return false
      const pos = queue[next++]!
      queued.delete(key(pos))
      const changed: Vec3[] = []
      const cell = this.at(pos)
      /* v8 ignore next -- 順番に入れるのは液体のあるマスだけで、液体が消えるのは自分のマスを調べ直すときだけ */
      if (!cell) continue
      this.revisit(pos, cell, changed)
      for (const c of changed) {
        for (let dy = -2; dy <= 2; dy++) {
          for (let dx = -5; dx <= 5; dx++) {
            for (let dz = -5 + Math.abs(dx); dz <= 5 - Math.abs(dx); dz++) enqueue([c[0] + dx, c[1] + dy, c[2] + dz])
          }
        }
      }
    }
    return true
  }
}

function normalize(v: Vec3): Vec3 {
  const len = Math.hypot(v[0], v[1], v[2])
  return len < 1e-4 ? [0, 0, 0] : [v[0] / len, v[1] / len, v[2] / len]
}
