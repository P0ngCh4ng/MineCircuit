// 状態ごとにゲームと比べるための一覧と集計（docs/create-verification.md「状態ごとにゲームと比べる」）。
import type { BlockState } from '../../src/domain/blockState'
import { isKineticBlock } from '../../src/calc/create/kineticBlocks'
import { FLUID_BLOCKS } from '../fixtures/create/fluidStateRigs'
import { beltItemRigs, fanStateRigs, filterAmountRigs, fluidStateRigs, itemStateRigs, type ItemStateRig } from '../fixtures/create/itemStateRigs'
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
  /** 物の通り道でたどるブロックの状態と、その試験台。回るブロックでもあるもの（ベルトなど）は kinetic にも入る */
  readonly items: readonly BlockState[]
  readonly itemRigs: readonly ItemStateRig[]
  readonly itemMissing: ReadonlyMap<string, string>
  /** 液体を通すブロックの状態と、その試験台 */
  readonly fluids: readonly BlockState[]
  readonly fluidRigs: readonly ItemStateRig[]
  readonly fluidMissing: ReadonlyMap<string, string>
  /** 状態でなく、生データの値を変えた試験台（書類の表には数えない） */
  /** 扇風機の風で物を加工する試験台（書類の表には数えない） */
  readonly fanRigs: readonly ItemStateRig[]
  readonly nbtRigs: readonly ItemStateRig[]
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
    missing.set(s.key, ownLayoutReason(s) ?? '')
  }
  const traced = new Set(tracedBlocks())
  const items = ids.filter((id) => traced.has(id)).flatMap((id) => statesToCompare(c, id))
  const made = items.map((s) => ({ s, ...itemStateRigs(s, dataVersion) }))
  const itemRigs = [...made.flatMap((m) => m.rigs), ...beltItemRigs(dataVersion)]
  const itemCovered = new Set(itemRigs.flatMap((r) => r.states))
  const itemMissing = new Map(made.filter((m) => !itemCovered.has(m.s.key)).map((m) => [m.s.key, m.reason]))
  const fluids = ids.filter((id) => FLUID_BLOCKS.has(id)).flatMap((id) => statesToCompare(c, id))
  const piped = fluids.map((s) => ({ s, ...fluidStateRigs(s, dataVersion) }))
  const fluidRigs = piped.flatMap((m) => m.rigs)
  const fluidMissing = new Map(piped.filter((m) => m.rigs.length === 0).map((m) => [m.s.key, m.reason]))
  return { catalog: c, rigs, kinetic, missing, items, itemRigs, itemMissing, fluids, fluidRigs, fluidMissing, nbtRigs: filterAmountRigs(dataVersion), fanRigs: fanStateRigs(dataVersion) }
}

export const STATE_COVERAGE: readonly StateCoverage[] = CATALOGS.map(stateCoverage)
