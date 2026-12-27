// 状態ごとにゲームと比べるための一覧と集計（docs/create-verification.md「状態ごとにゲームと比べる」）。
import type { BlockState } from '../../src/domain/blockState'
import { isKineticBlock } from '../../src/calc/create/kineticBlocks'
import { beltStateRigs, kineticStateRigs, ownLayoutReason, type StateRig } from '../fixtures/create/stateRigs'
import { CATALOGS, stateCombinations, type Catalog } from './createBlockCatalog'
import { tracedBlocks } from './itemPathCompare'

/** 版ごとの DataVersion（1.18.2 と 1.21.1） */
const DATA_VERSIONS: Readonly<Record<string, number>> = { 'create-0.5.1-fabric': 2975, 'create-6.0.10': 3955 }

const path = (id: string) => id.slice('create:'.length)

/** 比べる状態。水の有無（waterlogged）は、ない方だけにする */
export function statesToCompare(c: Catalog, id: string): BlockState[] {
  return stateCombinations(id, c.blocks[id]!).filter((s) => s.properties.waterlogged !== 'true')
}

export interface StateCoverage {
  readonly catalog: Catalog
  readonly rigs: readonly StateRig[]
  readonly kinetic: readonly BlockState[]
  /** 回るブロックのうち、まだ試験台のない状態 → 理由 */
  readonly missing: ReadonlyMap<string, string>
  /** 物の通り道でたどるブロックの状態。物の試験台はまだない */
  readonly items: readonly BlockState[]
}

export function stateCoverage(c: Catalog): StateCoverage {
  const dataVersion = DATA_VERSIONS[c.name]!
  const ids = Object.keys(c.blocks)
  const kinetic = ids.filter((id) => isKineticBlock(path(id))).flatMap((id) => statesToCompare(c, id))
  const rigs = [...kinetic.flatMap((s) => kineticStateRigs(s, dataVersion)), ...beltStateRigs(dataVersion)]
  const covered = new Set(rigs.flatMap((r) => r.states))
  const missing = new Map<string, string>()
  for (const s of kinetic) {
    if (covered.has(s.key)) continue
    missing.set(s.key, ownLayoutReason(s.id.path) ?? '')
  }
  const traced = new Set(tracedBlocks())
  return { catalog: c, rigs, kinetic, missing, items: ids.filter((id) => traced.has(id)).flatMap((id) => statesToCompare(c, id)) }
}

export const STATE_COVERAGE: readonly StateCoverage[] = CATALOGS.map(stateCoverage)
