// つながった金庫の組（docs/create-throughput.md の TP-BLOCK-VAULT・TP-VAULT-SAVED・TP-VAULT-FORM）。
// ゲームは置いたあとに組み直すので、ゲームの組み方（ConnectivityHandler.formMulti）をなぞる。生データの組は、違いを知らせるためだけに読む。

import type { Blueprint } from '../../domain/blueprint'
import { addVec3, equalsVec3, type Vec3 } from '../../domain/vec3'
import { nbtNumber, nbtPos } from '../nbtValues'
import { addonView } from './addonView'

/** 金庫 */
export const VAULT = 'create:item_vault'

/** 組の幅（断面の一辺）の上限（ItemVaultBlockEntity.getMaxWidth） */
const MAX_WIDTH = 3

/** 組の長さの上限。幅の 3 倍（ItemVaultBlockEntity.getMaxLength） */
const maxLength = (width: number): number => width * 3

/** 長さに垂直な負の向きに探す深さ（formMulti の minY − getMaxWidth など） */
const SEARCH_DEPTH = MAX_WIDTH

/** 金庫のつながり1つ分の組 */
export interface VaultLayout {
  /** 位置 → 同じ組の金庫の位置（自分を含む） */
  readonly groups: ReadonlyMap<string, readonly Vec3[]>
  /** 仮定に載せること。null なら載せない */
  readonly assumption: string | null
}

type Axis = 'x' | 'y' | 'z'

/** 長さの向きに垂直な、断面の 2 つの軸の番号（x=0・y=1・z=2） */
const ACROSS: Readonly<Record<Axis, readonly [number, number]>> = { x: [1, 2], y: [0, 2], z: [0, 1] }

/** ゲームの ItemVaultBlockEntity の、組に関わる値 */
interface Part {
  readonly pos: Vec3
  readonly axis: Axis
  controller: Vec3 | null
  width: number
  height: number
  /** 組み直しを待っている（updateConnectivity） */
  pending: boolean
}

const key = (p: Vec3): string => p.join(',')

/** controller から、長さの向きに l、断面に a・b 進んだ位置（ConnectivityHandler の offset。axis=x は (l, a, b)、y は (a, l, b)、z は (a, b, l)） */
function offset(origin: Vec3, axis: Axis, l: number, a: number, b: number): Vec3 {
  return addVec3(origin, axis === 'x' ? [l, a, b] : axis === 'y' ? [a, l, b] : [a, b, l])
}

/** 組になる入れ物の種類。金庫か、アドオンの金庫（AD-VAULT）。ほかは null */
export function vaultKind(bp: Blueprint, pos: Vec3): string | null {
  const id = bp.get(pos)?.id.toString()
  return id === VAULT || addonView(bp)?.vaultAxisAt(pos) ? id! : null
}

function vaultAxis(bp: Blueprint, pos: Vec3): Axis {
  return addonView(bp)?.vaultAxisAt(pos) ?? (bp.get(pos)?.properties.axis === 'z' ? 'z' : 'x')
}

/** pos を含む、面で隣り合う金庫のつながり（向きは問わない）。y・z・x の小さい順 */
function component(bp: Blueprint, pos: Vec3): Vec3[] {
  const kind = vaultKind(bp, pos)
  const list: Vec3[] = [pos]
  const seen = new Set([key(pos)])
  for (let i = 0; i < list.length; i++) {
    for (const d of NEIGHBORS) {
      const n = addVec3(list[i]!, d)
      if (seen.has(key(n)) || vaultKind(bp, n) !== kind) continue
      seen.add(key(n))
      list.push(n)
    }
  }
  return list.sort((a, b) => a[1] - b[1] || a[2] - b[2] || a[0] - b[0])
}

const NEIGHBORS: readonly Vec3[] = [
  [-1, 0, 0],
  [1, 0, 0],
  [0, -1, 0],
  [0, 1, 0],
  [0, 0, -1],
  [0, 0, 1],
]

/** 位置の一覧を、組ごとの位置の一覧にする（組の名前は controller の位置） */
function toGroups(members: readonly Vec3[], controllerOf: (p: Vec3) => Vec3): Map<string, Vec3[]> {
  const byController = new Map<string, Vec3[]>()
  for (const p of members) {
    const c = key(controllerOf(p))
    const list = byController.get(c) ?? []
    list.push(p)
    byController.set(c, list)
  }
  const groups = new Map<string, Vec3[]>()
  for (const list of byController.values()) for (const p of list) groups.set(key(p), list)
  return groups
}

/** 同じ組み方か */
function sameGroups(a: ReadonlyMap<string, readonly Vec3[]>, b: ReadonlyMap<string, readonly Vec3[]>): boolean {
  for (const [k, g] of a) {
    const h = b.get(k)!
    if (g.length !== h.length || !g.every((p) => h.some((q) => equalsVec3(p, q)))) return false
  }
  return true
}

/**
 * 生データの組（TP-VAULT-SAVED）。どれかの金庫の生データが足りないか合わなければ null。
 * 返すのは、位置 → controller の位置
 */
function savedControllers(bp: Blueprint, members: readonly Vec3[]): Map<string, Vec3> | null {
  const boxes = new Map<string, { size: number; length: number }>()
  const controllers = new Map<string, Vec3>()
  for (const p of members) {
    const be = bp.blockEntityAt(p)
    if (!be) return null
    const ctrl = nbtPos(be, 'Controller')
    const last = nbtPos(be, 'LastKnownPos')
    if (!ctrl || (last && equalsVec3(ctrl, last))) {
      const size = nbtNumber(be, 'Size') ?? 0
      const length = nbtNumber(be, 'Length') ?? 0
      if (size < 1 || length < 1) return null
      boxes.set(key(p), { size, length })
      controllers.set(key(p), p)
      continue
    }
    if (!last) return null
    controllers.set(key(p), addVec3(p, [ctrl[0] - last[0], ctrl[1] - last[1], ctrl[2] - last[2]]))
  }
  for (const p of members) {
    const c = controllers.get(key(p))!
    const box = boxes.get(key(c))
    if (!box || vaultAxis(bp, c) !== vaultAxis(bp, p)) return null
    const r = [p[0] - c[0], p[1] - c[1], p[2] - c[2]]
    const axis = vaultAxis(bp, c)
    const [l, a, b] = [r[axis === 'x' ? 0 : axis === 'y' ? 1 : 2]!, r[ACROSS[axis][0]]!, r[ACROSS[axis][1]]!]
    if (l < 0 || l >= box.length || a < 0 || a >= box.size || b < 0 || b >= box.size) return null
  }
  return controllers
}

/**
 * 数の多い順に取り出す入れ物。同じ数のときの順も TP-VAULT-FORM の決まりにそろえる。
 * 番号 i の子は 2i+1（左）と 2i+2（右）で、親の数は子の数より小さくならない。数が同じなら入れ替えない
 */
class LargestFirst {
  private readonly entries: { readonly amount: number; readonly part: Part }[] = []

  get size(): number {
    return this.entries.length
  }

  /** 最後の番号に入れ、親より多い間だけ、親と入れ替える */
  add(amount: number, part: Part): void {
    this.entries.push({ amount, part })
    for (let i = this.entries.length - 1; i > 0; ) {
      const parent = Math.floor((i - 1) / 2)
      if (!this.swapIfLarger(i, parent)) return
      i = parent
    }
  }

  /** 番号 0 を取り出す。最後の番号のものを 0 に移し、子の方が多い間だけ、多い方の子（同じなら左）と入れ替える */
  takeLargest(): Part {
    const last = this.entries.length - 1
    ;[this.entries[0], this.entries[last]] = [this.entries[last]!, this.entries[0]!]
    const { part } = this.entries.pop()!
    for (let i = 0; ; ) {
      const left = 2 * i + 1
      const child = this.amountAt(left + 1) > this.amountAt(left) ? left + 1 : left
      if (!this.swapIfLarger(child, i)) return part
      i = child
    }
  }

  private amountAt(i: number): number {
    return this.entries[i]?.amount ?? 0
  }

  private swapIfLarger(child: number, parent: number): boolean {
    if (this.amountAt(child) <= this.amountAt(parent)) return false
    ;[this.entries[child], this.entries[parent]] = [this.entries[parent]!, this.entries[child]!]
    return true
  }
}

/** ゲームの組み方（TP-VAULT-FORM）をなぞる。ConnectivityHandler の formMulti・tryToFormNewMulti・splitMultiAndInvalidate */
class VaultFormer {
  readonly parts = new Map<string, Part>()

  constructor(bp: Blueprint, members: readonly Vec3[]) {
    // 置いた位置が保存した位置と違うので、どの金庫も組を外して組み直しを待つ（onPositionChanged）
    for (const p of members) this.parts.set(key(p), { pos: p, axis: vaultAxis(bp, p), controller: null, width: 1, height: 1, pending: true })
  }

  /** ブロックエンティティが順に動き、組み直しを待つ金庫がなくなるまで組む */
  run(order: readonly Vec3[]): void {
    for (let busy = true; busy; ) {
      busy = false
      for (const p of order) {
        const part = this.parts.get(key(p))!
        if (!part.pending) continue
        busy = true
        part.pending = false
        /* v8 ignore next -- 組み直しを待つのは組を外された金庫だけなので、いつも controller（ゲームの updateConnectivity と同じく調べておく） */
        if (this.isController(part)) this.formMulti(part)
      }
    }
  }

  controllerOf(part: Part): Vec3 {
    return part.controller ?? part.pos
  }

  private isController(part: Part): boolean {
    return part.controller === null || equalsVec3(part.controller, part.pos)
  }

  /** 組の controller。組むのは、つながりの中の金庫を controller にするときだけなので、いつもある */
  private controllerPart(part: Part): Part {
    return this.isController(part) ? part : this.parts.get(key(part.controller!))!
  }

  private formMulti(start: Part): void {
    const queue = new LargestFirst()
    const cache = new Map<string, Part | null>()
    const visited = new Set<string>()
    // 横に長い組は y の負の向き、縦に長い組は x・z の負の向きに、幅の上限まで探す
    const limited = start.axis === 'y' ? [0, 2] : [1]
    const frontier: Part[] = [start]
    while (frontier.length > 0) {
      const part = frontier.shift()!
      if (visited.has(key(part.pos))) continue
      visited.add(key(part.pos))
      const amount = this.tryToForm(part, cache, true)
      if (amount > 1) queue.add(amount, part)
      // x・y・z の負の向きの隣へ（Iterate.axes の順）
      for (const d of [
        [-1, 0, 0],
        [0, -1, 0],
        [0, 0, -1],
      ] as const) {
        const next = addVec3(part.pos, d)
        if (limited.some((i) => next[i]! <= start.pos[i]! - SEARCH_DEPTH) || visited.has(key(next))) continue
        const n = this.parts.get(key(next))
        if (n) frontier.push(n)
      }
    }
    visited.clear()
    while (queue.size > 0) {
      const part = queue.takeLargest()
      /* v8 ignore next -- 待ち行列には同じ金庫を1度しか入れない（ゲームの処理と同じく調べておく） */
      if (visited.has(key(part.pos))) continue
      visited.add(key(part.pos))
      this.tryToForm(part, cache, false)
    }
  }

  private tryToForm(be: Part, cache: Map<string, Part | null>, simulate: boolean): number {
    if (!this.isController(be)) return 0
    let bestWidth = 1
    let bestAmount = -1
    for (let w = 1; w <= MAX_WIDTH; w++) {
      const amount = this.tryWidth(be, w, cache, true)
      if (amount < bestAmount) continue
      bestWidth = w
      bestAmount = amount
    }
    if (!simulate) {
      if (be.width === bestWidth && be.width * be.width * be.height === bestAmount) return bestAmount
      this.split(be, cache)
      this.tryWidth(be, bestWidth, cache, false)
      be.pending = false
      be.width = bestWidth
      be.height = Math.trunc(bestAmount / bestWidth / bestWidth)
    }
    return bestAmount
  }

  /** pos の金庫の controller（SearchCache.getOrCache） */
  private cachedController(pos: Vec3, cache: Map<string, Part | null>): Part | null {
    const k = key(pos)
    if (cache.has(k)) return cache.get(k)!
    const part = this.parts.get(k)
    const controller = part ? this.parts.get(key(this.controllerOf(part)))! : null
    cache.set(k, controller)
    return controller
  }

  private tryWidth(be: Part, width: number, cache: Map<string, Part | null>, simulate: boolean): number {
    let amount = 0
    let height = 0
    const origin = be.pos
    const axis = be.axis
    search: for (let l = 0; l < maxLength(width); l++) {
      for (let a = 0; a < width; a++) {
        for (let b = 0; b < width; b++) {
          const controller = this.cachedController(offset(origin, axis, l, a, b), cache)
          if (!controller) break search
          const other = controller.width
          if (other > width) break search
          if (other === width && controller.height === maxLength(width)) break search
          if (controller.axis !== axis) break search
          const c = controller.pos
          if (!equalsVec3(c, origin)) {
            // 断面の2つの軸で、controller が origin より小さい側や、幅の外にはみ出さないこと
            if (ACROSS[axis].some((i) => c[i]! < origin[i]! || c[i]! + other > origin[i]! + width)) break search
          }
        }
      }
      amount += width * width
      height++
    }
    if (simulate) return amount
    for (let l = 0; l < height; l++) {
      for (let a = 0; a < width; a++) {
        for (let b = 0; b < width; b++) {
          const pos = offset(origin, axis, l, a, b)
          const part = this.parts.get(key(pos))!
          if (part === be) continue
          this.split(part, cache)
          part.controller = origin
          part.pending = false
          cache.set(key(pos), be)
          part.height = height
          part.width = width
        }
      }
    }
    return amount
  }

  /** part の入っている組をばらす（splitMultiAndInvalidate。組み直しはしない） */
  private split(part: Part, cache: Map<string, Part | null>): void {
    const be = this.controllerPart(part)
    if (be.width === 1 && be.height === 1) return
    const origin = be.pos
    const { width, height, axis } = be
    for (let l = 0; l < height; l++) {
      for (let a = 0; a < width; a++) {
        for (let b = 0; b < width; b++) {
          const pos = offset(origin, axis, l, a, b)
          const p = this.parts.get(key(pos))
          /* v8 ignore next -- 組の範囲は、組んだときに全部その組に入れ、外すときは組ごと外すので、いつもこの組の金庫（ゲームと同じく調べておく） */
          if (!p || !equalsVec3(this.controllerOf(p), origin)) continue
          // removeController：組を外し、組み直しを待つ
          p.controller = null
          p.width = 1
          p.height = 1
          p.pending = true
          cache.set(key(pos), p)
        }
      }
    }
  }
}

/**
 * つながった金庫 members を、ゲームの組み方（TP-VAULT-FORM）で組む。order は金庫が動き出す順。
 * 返すのは、位置 → 同じ組の金庫の位置
 */
export function formVaultGroups(bp: Blueprint, members: readonly Vec3[], order: readonly Vec3[]): Map<string, Vec3[]> {
  const former = new VaultFormer(bp, members)
  former.run(order)
  return toGroups(members, (p) => former.controllerOf(former.parts.get(key(p))!))
}

/** pos の金庫を含むつながりの組（TP-VAULT-SAVED・TP-VAULT-FORM） */
export function vaultLayout(bp: Blueprint, pos: Vec3): VaultLayout {
  const members = component(bp, pos)
  const formed = formVaultGroups(bp, members, members)
  const formedCount = new Set(formed.values()).size
  const controllers = savedControllers(bp, members)
  if (controllers) {
    const saved = toGroups(members, (p) => controllers.get(key(p))!)
    const assumption = sameGroups(saved, formed)
      ? null
      : `金庫は、設計図に保存された組（${new Set(saved.values()).size} 組）でなく、ゲームが置いたあとに組み直す組（${formedCount} 組）とした。保存した元の所では、物の行き先が違うことがある`
    return { groups: formed, assumption }
  }
  const assumption =
    formedCount > 1
      ? `つながった金庫 ${members.length} 個を、ゲームの組み方をなぞって ${formedCount} 組に分けた（幅 3 まで、長さは幅の 3 倍まで）。ゲームでは、金庫が動き出す順で組み方が変わることがある（計算では y・z・x の小さい順とした）`
      : null
  return { groups: formed, assumption }
}
