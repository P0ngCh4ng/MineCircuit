// 粉砕ホイールの中心が処理するか、どちら向きか（docs/create-throughput.md「機械が処理を始める条件」の
// TP-CRUSHING-PAIR・TP-CRUSHING-FACING。#283）。保存した `valid`・`facing` ではなく、2つのホイールの回る向きから決める。

import type { Blueprint } from '../../domain/blueprint'
import type { Direction } from '../../domain/direction'
import { addVec3, type Vec3 } from '../../domain/vec3'
import { AXES, axisDirections, axisIndex, type Axis } from './kineticBlocks'

/** 中心の両側のホイールの組で決まること */
export type CrushingSetup =
  | {
      readonly valid: true
      /** 中心の向き。下なら上から入った物を処理して下へ出す */
      readonly facing: Direction
      /** 処理に使う回転数の大きさ（2つのホイールの小さい方） */
      readonly rpm: number
      /** 当てはまる組の数。2つ以上なら最初の組を使った */
      readonly pairs: number
    }
  | {
      readonly valid: false
      /** 処理しない理由（プローブに出す文。物はそこで止まる） */
      readonly reason: string
    }

function unit(axis: Axis): Vec3 {
  const v: [number, number, number] = [0, 0, 0]
  v[axisIndex(axis)] = 1
  return v
}

function cross(a: Vec3, b: Vec3): Vec3 {
  return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]
}

/** 長さ1の軸の向きのベクトル → 向き */
function directionOf(v: Vec3): Direction {
  const axis = AXES[v.findIndex((c) => c !== 0)]!
  const [positive, negative] = axisDirections(axis)
  return v[axisIndex(axis)]! > 0 ? positive : negative
}

function wheelAxis(bp: Blueprint, pos: Vec3): Axis | null {
  const s = bp.get(pos)
  if (s?.id.toString() !== 'create:crushing_wheel') return null
  const a = s.properties.axis
  return a === 'x' || a === 'y' || a === 'z' ? a : null
}

/**
 * 粉砕ホイールの中心 pos の組（CrushingWheelBlock.updateControllers）。組は、中心の両側（d と −d）の、
 * 同じ axis で d の軸と違う粉砕ホイール。軸の順（x・y・z）で見る。
 * 2つの回転数がどちらも 0 でなく、符号が逆なら処理する。向きは、−d の側のホイールの回転数の符号を、
 * ホイールの軸 × d の軸（外積。d は軸の正の向き）に掛けた向き
 */
export function crushingSetup(bp: Blueprint, pos: Vec3, rpmAt: (pos: Vec3) => number): CrushingSetup {
  const valid: { facing: Direction; rpm: number }[] = []
  let reason: string | null = null
  for (const side of AXES) {
    const step = unit(side)
    const a = addVec3(pos, [-step[0], -step[1], -step[2]])
    const b = addVec3(pos, step)
    const axisA = wheelAxis(bp, a)
    const axisB = wheelAxis(bp, b)
    if (axisA === null || axisB === null) continue
    if (axisA !== axisB || axisA === side) {
      reason ??= '両側の粉砕ホイールの軸がそろっていなくて処理しないので、物はここで止まる'
      continue
    }
    const ra = rpmAt(a)
    const rb = rpmAt(b)
    if (ra === 0 || rb === 0) {
      reason ??= '粉砕ホイールが止まっているので、物はここで止まる'
      continue
    }
    if (ra > 0 === rb > 0) {
      reason ??= '2つの粉砕ホイールが同じ向きに回っていて処理しないので、物はここで止まる（逆向きに回す）'
      continue
    }
    const v = cross(unit(axisA), unit(side))
    // d は軸の正の向きなので、掛ける符号は −d の側のホイールの回転数の符号だけ
    const sign = Math.sign(ra)
    valid.push({ facing: directionOf([v[0] * sign, v[1] * sign, v[2] * sign]), rpm: Math.min(Math.abs(ra), Math.abs(rb)) })
  }
  const first = valid[0]
  if (first) return { valid: true, facing: first.facing, rpm: first.rpm, pairs: valid.length }
  return { valid: false, reason: reason ?? '両側に粉砕ホイールがなくて処理しないので、物はここで止まる' }
}
