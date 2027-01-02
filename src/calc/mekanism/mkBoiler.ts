// ボイラーの形（docs/mekanism.md「組み立てる形」。MK-BOILER）。圧力分散器の段で、下の水と上の蒸気に分かれる。

import type { Blueprint } from '../../domain/blueprint'
import { DIRECTIONS, directionVector } from '../../domain/direction'
import { addVec3, type Vec3 } from '../../domain/vec3'
import { findShapes, type Shape, type ShapeProblem, type ShapeSpec } from './mkShape'
import type { MkValues } from './mkValues'

const BOILER: ShapeSpec = { frame: 'boiler_casing', valve: 'boiler_valve', inner: /^mekanism:(pressure_disperser|superheating_element)$/ }

export type BoilerProblem = 'disperser' | 'element'

export interface Boiler extends Shape {
  readonly elements: number
  /** 入る量（mB） */
  readonly water: number
  readonly steam: number
  /** 水と熱いナトリウムを入れる口 */
  readonly inlets: Shape['valves']
  /** 蒸気を出す口 */
  readonly outlets: Shape['valves']
  /** 冷えたナトリウムを出す口がある */
  readonly returns: boolean
}

const key = (p: Vec3): string => p.join()

/** from からつながった、test に合う位置 */
export function connected(from: Vec3, test: (p: Vec3) => boolean): readonly Vec3[] {
  const seen = new Map([[key(from), from]])
  for (const p of seen.values()) {
    for (const d of DIRECTIONS) {
      const next = addVec3(p, directionVector(d))
      if (!seen.has(key(next)) && test(next)) seen.set(key(next), next)
    }
  }
  return [...seen.values()]
}

export function findBoilers(bp: Blueprint, values: MkValues): { readonly formed: readonly Boiler[]; readonly broken: readonly { readonly pos: Vec3; readonly problem: ShapeProblem | BoilerProblem }[] } {
  const shapes = findShapes(bp, BOILER)
  const made = shapes.formed.map((s) => boilerOf(bp, s, values))
  return { formed: made.flatMap((m) => ('problem' in m ? [] : [m])), broken: [...shapes.broken, ...made.flatMap((m) => ('problem' in m ? [m] : []))] }
}

function boilerOf(bp: Blueprint, s: Shape, values: MkValues): Boiler | { readonly pos: Vec3; readonly problem: BoilerProblem } {
  const dispersers = s.inner.filter((p) => bp.get(p)!.id.path === 'pressure_disperser')
  const elements = s.inner.filter((p) => !dispersers.includes(p))
  const [length, height, width] = s.size
  const level = dispersers[0]?.[1]
  if (level === undefined || dispersers.length !== (length - 2) * (width - 2) || dispersers.some((p) => p[1] !== level)) return { pos: dispersers[0] ?? s.min, problem: 'disperser' }
  const placed = new Set(elements.map(key))
  const first = elements[0]
  if (!first || elements.some((p) => p[1] > level) || connected(first, (p) => placed.has(key(p))).length !== elements.length) return { pos: first ?? s.min, problem: 'element' }
  // 水の入る所は、分散器より下の、壁と、壁につながった空気
  const inside = (p: Vec3): boolean => p.every((v, a) => v >= s.min[a]! && v < s.min[a]! + s.size[a]!) && p[1] < level && !placed.has(key(p))
  const water = connected(s.min, inside).length
  const mode = (v: Shape['valves'][number]): string | undefined => bp.get(v.pos)!.properties.mode
  return {
    ...s,
    elements: elements.length,
    water: water * values.get('general.boiler.waterPerTank'),
    steam: length * width * (s.min[1] + height - 1 - level) * values.get('general.boiler.steamPerTank'),
    inlets: s.valves.filter((v) => mode(v) === 'input'),
    outlets: s.valves.filter((v) => mode(v) === 'output_steam'),
    returns: s.valves.some((v) => mode(v) === 'output_coolant'),
  }
}
