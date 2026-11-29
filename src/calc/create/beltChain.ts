// ベルトの並びがそろっているか（ST-LINK-BELT-CHAIN、#285）。docs/create-stress.md「7. ベルト」。
// ゲームは区間ごとに、前へ戻って part=start に届くか、start から2区間以上続くかを調べ、
// そろっていなければ壊す（BeltBlock.initBelt）。壊れた区間は、前と次の区間も壊す（BeltBlock.onRemove）。

import type { BlockState } from '../../domain/blockState'
import type { Blueprint } from '../../domain/blueprint'
import { directionVector } from '../../domain/direction'
import { addVec3, type Vec3 } from '../../domain/vec3'
import type { AssumptionLog } from '../assumptionLog'
import type { CalcIssue } from '../calcPlugin'
import { isPositive } from './kineticBlocks'

const BELT_ID = 'create:belt'
/** ゲームが壊さないベルトの区間の数の下限（BeltBlock.initBelt の beltChain.size() < 2） */
const MIN_BELT_LENGTH = 2

export const BELT_OUTSIDE_NOTE = 'ベルトの続きが設計図の外にある。範囲外は空気とみなした'
export const BROKEN_BELT_MESSAGE =
  'ベルトがつながっていません（区間が start から途切れているか、1区間しかありません）。ゲームでは壊れて落ちます。ベルトを敷き直してください'

export interface BeltChains {
  /** 壊れないベルトの並び。start から次の区間への順 */
  readonly chains: readonly (readonly Vec3[])[]
  /** 位置（posKey）が、壊れるベルトの区間か */
  isBroken(pos: Vec3): boolean
  /** 壊れるベルトのまとまりごとの問題 */
  readonly issues: readonly CalcIssue[]
}

function key(p: Vec3): string {
  return `${p[0]},${p[1]},${p[2]}`
}

/**
 * ベルトの区間 pos の次（forward）か前の区間の位置（BeltBlock.nextSegmentPosition の規則。part は見ない）。
 * facing が水平の向きでなければ null
 */
export function beltSegment(pos: Vec3, state: BlockState, forward: boolean): Vec3 | null {
  const facing = state.properties.facing
  const dir = (['north', 'south', 'east', 'west'] as const).find((f) => f === facing)
  if (!dir) return null
  const step = forward ? 1 : -1
  const slope = state.properties.slope
  if (slope === 'vertical') return addVec3(pos, [0, isPositive(dir) ? step : -step, 0])
  const v = directionVector(dir)
  const next = addVec3(pos, [v[0] * step, 0, v[2] * step])
  if (slope === 'upward') return addVec3(next, [0, step, 0])
  if (slope === 'downward') return addVec3(next, [0, -step, 0])
  return next
}

/** ベルトの次の区間の位置（part は見ない） */
export function nextBeltSegment(pos: Vec3, state: BlockState): Vec3 | null {
  return beltSegment(pos, state, true)
}

/** part を見て、つながる向きの区間（end の次・start の前はない） */
function linked(pos: Vec3, state: BlockState, forward: boolean): Vec3 | null {
  const part = state.properties.part
  if ((forward && part === 'end') || (!forward && part === 'start')) return null
  return beltSegment(pos, state, forward)
}

/** 設計図の中のベルトの区間を調べ、壊れないベルトの並びと、壊れる区間を返す */
export function beltChains(bp: Blueprint, log: AssumptionLog): BeltChains {
  const cells = new Map<string, { pos: Vec3; state: BlockState }>()
  for (const region of bp.regions) {
    region.forEachBlock((x, y, z, state) => {
      if (state.id.toString() !== BELT_ID) return
      const pos = addVec3([x, y, z], region.offset)
      if (bp.locate(pos)?.region !== region) return
      cells.set(key(pos), { pos, state })
    })
  }
  // 区間 from から見た隣 p がベルトの区間か。設計図の外なら空気とみなして仮定に載せる
  const beltAt = (from: Vec3, p: Vec3): { pos: Vec3; state: BlockState } | null => {
    if (bp.locate(p) === null) {
      log.add(BELT_OUTSIDE_NOTE, from)
      return null
    }
    return cells.get(key(p)) ?? null
  }

  const seeds: Vec3[] = []
  // 前へ戻って start に届くか（輪になっていたら届かない）
  for (const cell of cells.values()) {
    const seen = new Set<string>()
    let cur = cell
    while (cur.state.properties.part !== 'start') {
      seen.add(key(cur.pos))
      const prev = beltSegment(cur.pos, cur.state, false)
      const next = prev ? beltAt(cur.pos, prev) : null
      if (!next || seen.has(key(next.pos))) {
        seeds.push(cell.pos)
        break
      }
      cur = next
    }
  }
  // start から、ベルトである間だけ次へ進んだ並び
  const chains: Vec3[][] = []
  for (const cell of cells.values()) {
    if (cell.state.properties.part !== 'start') continue
    const chain: Vec3[] = []
    const seen = new Set<string>()
    let cur: { pos: Vec3; state: BlockState } | null = cell
    while (cur && !seen.has(key(cur.pos))) {
      seen.add(key(cur.pos))
      chain.push(cur.pos)
      const next = linked(cur.pos, cur.state, true)
      cur = next ? beltAt(cur.pos, next) : null
    }
    if (chain.length < MIN_BELT_LENGTH) seeds.push(cell.pos)
    else chains.push(chain)
  }

  // 壊れる区間から、前と次の区間へ広げる（どちらから見たつながりも使う）
  const neighbors = new Map<string, Vec3[]>()
  const link = (a: Vec3, b: Vec3): void => {
    for (const [x, y] of [[a, b], [b, a]] as const) {
      const list = neighbors.get(key(x))
      if (list) list.push(y)
      else neighbors.set(key(x), [y])
    }
  }
  for (const cell of cells.values()) {
    for (const forward of [true, false]) {
      const p = linked(cell.pos, cell.state, forward)
      const n = p ? cells.get(key(p)) : undefined
      if (n) link(cell.pos, n.pos)
    }
  }
  const broken = new Set<string>()
  const issues: CalcIssue[] = []
  for (const seed of seeds) {
    if (broken.has(key(seed))) continue
    const group: Vec3[] = []
    const stack = [seed]
    broken.add(key(seed))
    while (stack.length > 0) {
      const p = stack.pop()!
      group.push(p)
      for (const n of neighbors.get(key(p)) ?? []) {
        if (broken.has(key(n))) continue
        broken.add(key(n))
        stack.push(n)
      }
    }
    issues.push({ pos: group[0]!, message: BROKEN_BELT_MESSAGE, positions: group })
  }
  return {
    chains: chains.filter((c) => !broken.has(key(c[0]!))),
    isBroken: (pos) => broken.has(key(pos)),
    issues,
  }
}
