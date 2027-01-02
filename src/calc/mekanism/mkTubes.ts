// 組み立てる形の口から、気体の管で届く口（docs/mekanism.md「組み立てる形」。MK-STEAM）。

import type { Blueprint } from '../../domain/blueprint'
import { directionVector, DIRECTIONS, oppositeDirection, type Direction } from '../../domain/direction'
import { addVec3, type Vec3 } from '../../domain/vec3'
import { nbtNumber } from '../nbtValues'
import { powered, type DeviceContext } from './mkDevices'
import type { Shape } from './mkShape'

/** 管の面の設定。1 送る、2 引き出す、3 つながない */
const [PUSH, PULL, NONE] = [1, 2, 3]
const key = (p: Vec3): string => p.join()

/** 出す設定の口か。ゲームは、生データがあればその値を使う */
export function isOut(bp: Blueprint, pos: Vec3): boolean {
  const data = bp.blockEntityAt(pos)
  return data === null ? bp.get(pos)!.properties.active === 'true' : nbtNumber(data, 'activeState') === 1
}

export type Valve = Shape['valves'][number]
/** 口の位置と外向きの面 → 形の番号 */
export type Inlets = ReadonlyMap<string, number>
export const inletsOf = (shapes: readonly { readonly valves: readonly Valve[] }[]): Inlets => new Map(shapes.flatMap((s, i) => s.valves.map((v) => [`${key(v.pos)} ${v.side}`, i] as const)))

/** 出す口から、じかに、または気体の管で届く形の番号 */
export function reachOf(ctx: DeviceContext, outlets: readonly Valve[], inlets: Inlets): ReadonlySet<number> {
  const { bp } = ctx
  const side = (pos: Vec3, d: Direction): number => {
    const data = bp.blockEntityAt(pos)
    return nbtNumber(data, 'redstone') === 1 && powered(ctx, pos) ? NONE : (nbtNumber(data, `connection${DIRECTIONS.indexOf(d)}`) ?? 0)
  }
  const isTube = (p: Vec3): boolean => /^mekanism:\w+_pressurized_tube$/.test(bp.get(p)?.id.toString() ?? '')
  const found = new Set<number>()
  const tubes: Vec3[] = []
  const seen = new Set<string>()
  const visit = (from: Vec3, d: Direction, first: boolean): void => {
    const at = addVec3(from, directionVector(d))
    const back = oppositeDirection(d)
    const inlet = inlets.get(`${key(at)} ${back}`)
    if (inlet !== undefined && (first || side(from, d) !== PULL)) found.add(inlet)
    if (!isTube(at) || seen.has(key(at)) || side(at, back) === NONE || (first && side(at, back) === PUSH)) return
    seen.add(key(at))
    tubes.push(at)
  }
  for (const v of outlets) visit(v.pos, v.side, true)
  for (const t of tubes) for (const d of DIRECTIONS) if (side(t, d) !== NONE) visit(t, d, false)
  return found
}
