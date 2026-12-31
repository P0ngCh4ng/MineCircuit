// 溶岩が水や決まったブロックに触れて固まる所を探す（docs/cobblegen.md「固まる所」。#458）。

import type { BlockState } from '../../domain/blockState'
import { Blueprint } from '../../domain/blueprint'
import { addVec3, type Vec3 } from '../../domain/vec3'
import { FluidField, type LavaHardening } from '../fluidFlow'
import { heightsOf, NETHER, outcomes, possibleBlocks, solidTriggers, type HardenRules, type Surroundings } from './cgConfig'

/** 壊したあとにまた固まるかを調べるブロックの数の上限 */
const MAX_TRIALS = 100
/** 広がりの計算で、マスを調べ直す回数の合計の上限 */
const MAX_STEPS = 400_000

const DOWN: Vec3 = [0, -1, 0]
/** 溶岩が触れて固まる向き。Minecraft が調べる順。下は関係しない（CG-MEET） */
const TOUCHING: readonly Vec3[] = [[0, 1, 0], [0, 0, -1], [0, 0, 1], [-1, 0, 0], [1, 0, 0]]

export interface HardenSpot {
  readonly pos: Vec3
  readonly around: Surroundings
  /** 今そこにあるブロック。空いていれば null */
  readonly now: string | null
}

export interface HardenSearch {
  readonly spots: readonly HardenSpot[]
  /** 落ち着いたあとの溶岩と水 */
  readonly field: FluidField
  /** 広がりの計算を途中で止めたか、調べきれなかった */
  readonly cut: boolean
}

const same = (a: Vec3, b: Vec3): boolean => a[0] === b[0] && a[1] === b[1] && a[2] === b[2]

/** 1 マスを空けた設計図 */
class OpenedBlueprint extends Blueprint {
  constructor(
    bp: Blueprint,
    private readonly opened: Vec3,
  ) {
    super(bp.name, bp.format, bp.dataVersion, bp.regions, bp.meta)
  }

  override get(pos: Vec3): BlockState | null {
    return same(pos, this.opened) ? null : super.get(pos)
  }
}

/** dimension に置いたときに、溶岩が固まる所。高さは分からないので、どれかの高さで固まるなら固まるとする */
export function findHardenSpots(bp: Blueprint, rules: HardenRules, dimension: string): HardenSearch {
  const triggers = new Set(solidTriggers(rules))
  const heights = heightsOf(rules)
  const idAt = (view: Blueprint, pos: Vec3): string => view.get(pos)?.id.toString() ?? 'minecraft:air'
  const surroundings = (view: Blueprint, field: FluidField, pos: Vec3, kind: Surroundings['kind']): Surroundings => {
    const near = TOUCHING.map((d) => addVec3(pos, d))
    const first = near.find((p) => field.at(p)?.kind === 'water' || idAt(view, p) === 'minecraft:blue_ice')
    return { kind, water: near.some((p) => field.at(p)?.kind === 'water'), iceFirst: first !== undefined && idAt(view, first) === 'minecraft:blue_ice', beside: new Set(near.map((p) => idAt(view, p)).filter((id) => triggers.has(id))), below: idAt(view, addVec3(pos, DOWN)) }
  }
  const canHarden = (s: Surroundings): boolean => s.water || (s.beside.size > 0 && heights.some((h) => outcomes(rules, s, Math.max(h.from, Math.min(h.to, 0)), dimension) !== null))
  const spread = (view: Blueprint): { field: FluidField; spots: HardenSpot[] } => {
    const found = new Map<string, Surroundings>()
    const hardening: LavaHardening = {
      nether: dimension === NETHER,
      hardens: (field, pos) => {
        const around = surroundings(view, field, pos, field.at(pos)!.source ? 'source' : 'flowing')
        if (!canHarden(around)) return false
        found.set(pos.join(), around)
        return true
      },
    }
    const field = new FluidField(view, left, null, hardening)
    left -= field.steps
    const spots = field.hardened.map((h): HardenSpot => ({ pos: h.pos, around: h.from === 'top' ? surroundings(view, field, h.pos, 'top') : found.get(h.pos.join())!, now: null }))
    return { field, spots }
  }

  let left = MAX_STEPS
  const base = spread(bp)
  let cut = !base.field.settled
  const spots = [...base.spots]
  const blocks = possibleBlocks(rules)
  let trials = 0
  for (const region of bp.regions) {
    region.forEachBlock((x, y, z, state) => {
      const id = state.id.toString()
      if (!blocks.has(id)) return
      const pos = addVec3([x, y, z], region.offset)
      const near = TOUCHING.map((d) => addVec3(pos, d))
      if (!near.some((p) => base.field.at(p)?.kind === 'lava')) return
      if (!near.some((p) => base.field.at(p)?.kind === 'water' || triggers.has(idAt(bp, p)))) return
      if (trials++ >= MAX_TRIALS || left <= 0) {
        cut = true
        return
      }
      // このブロックを壊すと、溶岩が入ってまた固まるか
      const opened = spread(new OpenedBlueprint(bp, pos))
      const again = opened.spots.find((s) => same(s.pos, pos))
      if (again) spots.push({ ...again, now: id })
    })
  }
  return { spots, field: base.field, cut }
}
