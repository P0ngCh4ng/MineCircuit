// ベルトの並びがそろっているか（ST-LINK-BELT-CHAIN、#285）。docs/create-stress.md「7. ベルト」。
// ゲームは区間ごとに、前へ戻って part=start に届くか、start から2区間以上続くかを調べ、
// そろっていなければ壊す（BeltBlock.initBelt）。壊れた区間は、前と次の区間も壊す（BeltBlock.onRemove）。
// 巻き込まれて壊れた、軸の口のある区間はシャフトになる。

import { BlockState } from '../../domain/blockState'
import type { Blueprint } from '../../domain/blueprint'
import { directionVector } from '../../domain/direction'
import { ResourceLocation } from '../../domain/resourceLocation'
import { addVec3, type Vec3 } from '../../domain/vec3'
import type { AssumptionLog } from '../assumptionLog'
import type { CalcIssue } from '../calcPlugin'
import { isPositive } from './kineticBlocks'

const BELT_ID = 'create:belt'
/** ゲームが壊さないベルトの区間の数の下限（BeltBlock.initBelt の beltChain.size() < 2） */
const MIN_BELT_LENGTH = 2
/** ゲームが前と次の区間をたどる回数の上限（BeltBlock.initBelt・getBeltChain） */
const SEARCH_LIMIT = 1000

export const BELT_OUTSIDE_NOTE = 'ベルトの続きが設計図の外にある。範囲外は空気とみなした'
export const BROKEN_BELT_MESSAGE =
  'ベルトがつながっていません（区間が start から途切れているか、1区間しかありません）。ゲームでは壊れて落ちます。ベルトを敷き直してください'

export interface BeltChains {
  /** 壊れないベルトの並び。start から次の区間への順 */
  readonly chains: readonly (readonly Vec3[])[]
  /** 位置（posKey）が、壊れるベルトの区間か */
  isBroken(pos: Vec3): boolean
  /** 壊れたあとに残るシャフト。残らない位置なら null */
  shaftAt(pos: Vec3): BlockState | null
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

interface BeltCell {
  readonly pos: Vec3
  readonly state: BlockState
}

/** 壊れたベルトの、軸の口のある区間に残るシャフト。軸の向きは BeltBlock.getRotationAxis */
function pulleyShaft(state: BlockState): BlockState {
  const { slope, facing } = state.properties
  const axis = slope === 'sideways' ? 'y' : facing === 'east' || facing === 'west' ? 'z' : 'x'
  return new BlockState(ResourceLocation.parse('create:shaft'), { axis, waterlogged: 'false' })
}

/** 設計図の中のベルトの区間を調べ、壊れないベルトの並びと、壊れる区間を返す */
export function beltChains(bp: Blueprint, log: AssumptionLog): BeltChains {
  const cells = new Map<string, BeltCell>()
  for (const region of bp.regions) {
    region.forEachBlock((x, y, z, state) => {
      if (state.id.toString() !== BELT_ID) return
      const pos = addVec3([x, y, z], region.offset)
      if (bp.locate(pos)?.region !== region) return
      cells.set(key(pos), { pos, state })
    })
  }
  // 区間 from から見た隣 p がベルトの区間か。設計図の外なら空気とみなして仮定に載せる
  const beltAt = (from: Vec3, p: Vec3): BeltCell | null => {
    if (bp.locate(p) === null) {
      log.add(BELT_OUTSIDE_NOTE, from)
      return null
    }
    return cells.get(key(p)) ?? null
  }

  // 置いた順（下の段から、北から、西から）に、まだ組み立てていない区間を調べる（BeltBlock.initBelt）。
  // 壊れるときの形は、どの区間が先に壊れるかで決まるので、ゲームと同じ順に行う
  const controllers = new Map<string, Vec3>()
  const members = new Map<string, Vec3[]>()
  const broken = new Set<string>()
  const shafts = new Map<string, BlockState>()
  const issues: CalcIssue[] = []
  const linked = (cell: BeltCell, forward: boolean): Vec3 | null =>
    cell.state.properties.part === (forward ? 'end' : 'start') ? null : beltSegment(cell.pos, cell.state, forward)

  /** 区間を壊し、次と前の区間も壊す（BeltBlock.onRemove）。軸の口のある区間は、巻き込まれたときだけシャフトになる */
  const remove = (seed: BeltCell): void => {
    const group: Vec3[] = []
    const stack = [seed]
    while (stack.length > 0) {
      const cell = stack.pop()!
      // 次の区間から先を壊し終えてから、前の区間を壊す
      if (!cells.delete(key(cell.pos))) continue
      group.push(cell.pos)
      broken.add(key(cell.pos))
      if (cell !== seed && cell.state.properties.part !== 'middle') shafts.set(key(cell.pos), pulleyShaft(cell.state))
      for (const forward of [false, true]) {
        const p = linked(cell, forward)
        const n = p ? cells.get(key(p)) : undefined
        if (n) stack.push(n)
      }
    }
    issues.push({ pos: seed.pos, message: BROKEN_BELT_MESSAGE, positions: group })
  }

  const order = [...cells.values()].sort((a, b) => a.pos[1] - b.pos[1] || a.pos[2] - b.pos[2] || a.pos[0] - b.pos[0])
  // 先頭の区間が壊れても残った区間は、次の tick でもう一度調べる
  const queue = [...order]
  for (const cell of queue) {
    if (!cells.has(key(cell.pos)) || controllers.has(key(cell.pos))) continue
    // 前へ戻る。輪になっていれば、数の上限で止まった区間を先頭にする
    let head: BeltCell | null = cell
    for (let i = 0; i < SEARCH_LIMIT && head && head.state.properties.part !== 'start'; i++) {
      const prev = beltSegment(head.pos, head.state, false)
      head = prev && beltAt(head.pos, prev)
    }
    if (!head) {
      remove(cell)
      continue
    }
    // 先頭から、ベルトである間だけ次へ進んだ並び
    const chain: Vec3[] = []
    let cur: BeltCell | null = head
    for (let i = 0; i < SEARCH_LIMIT && cur; i++) {
      chain.push(cur.pos)
      const next = linked(cur, true)
      cur = next && beltAt(cur.pos, next)
    }
    if (chain.length < MIN_BELT_LENGTH) {
      remove(head)
      queue.push(cell)
      continue
    }
    members.set(key(head.pos), chain)
    for (const p of chain) controllers.set(key(p), head.pos)
  }

  // あとから別の並びに入った区間と、輪で2回出る区間を除く
  const chains = [...members].map(([head, chain]) => {
    const seen = new Set<string>()
    return chain.filter((p) => {
      const k = key(p)
      if (seen.has(k) || !cells.has(k) || key(controllers.get(k)!) !== head) return false
      seen.add(k)
      return true
    })
  })
  return {
    chains: chains.filter((c) => c.length > 0),
    isBroken: (pos) => broken.has(key(pos)),
    shaftAt: (pos) => shafts.get(key(pos)) ?? null,
    issues,
  }
}
