// 状態ごとにゲームと比べるための一覧と集計（docs/create-verification.md「状態ごとにゲームと比べる」）。
import type { BlockState } from '../../src/domain/blockState'
import { isKineticBlock } from '../../src/calc/create/kineticBlocks'
import type { BlueprintFixture } from '../fixtures/blueprintFixture'
import { forgeFluids } from '../fixtures/create/forgeFluids'
import { FLUID_BLOCKS } from '../fixtures/create/fluidStateRigs'
import { inertStateRig, type InertStateRig } from '../fixtures/create/inertStateRigs'
import { beltItemRigs, fanStateRigs, filterAmountRigs, fluidStateRigs, itemStateRigs, type ItemStateRig } from '../fixtures/create/itemStateRigs'
import { beltStateRigs, kineticStateRigs, ownLayoutReason, type StateRig } from '../fixtures/create/stateRigs'
import { CATALOGS, FORGE_1_20_1, stateCombinations, type Catalog } from './createBlockCatalog'
import { tracedBlocks } from './itemPathCompare'

/** 版ごとの DataVersion（1.18.2・1.21.1・1.20.1） */
const DATA_VERSIONS: Readonly<Record<string, number>> = { 'create-0.5.1-fabric': 2975, 'create-6.0.10': 3955, 'create-6.0.8-forge': 3465 }

const path = (id: string) => id.slice('create:'.length)

/** 版ごとの DataVersion */
export const dataVersionOf = (c: Catalog): number => DATA_VERSIONS[c.name]!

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

/** 回らない・物を運ばない・液体を通さないブロックの、状態と試験台 */
export interface InertCoverage {
  readonly catalog: Catalog
  readonly states: readonly BlockState[]
  readonly rigs: readonly InertStateRig[]
  readonly missing: ReadonlyMap<string, string>
}

/** 上の3種類（回る・物を運ぶ・液体を通す）のどれにも入らないブロック */
export function inertBlocks(c: Catalog): string[] {
  const traced = new Set(tracedBlocks())
  return Object.keys(c.blocks).filter((id) => !isKineticBlock(path(id)) && !traced.has(id) && !FLUID_BLOCKS.has(id))
}

/** shift を変えると、水とモーターを付ける面が変わる */
export function inertCoverage(c: Catalog, shift = 0): InertCoverage {
  const states: BlockState[] = []
  const rigs: InertStateRig[] = []
  const missing = new Map<string, string>()
  inertBlocks(c).forEach((id, n) => {
    statesToCompare(c, id).forEach((s, i) => {
      states.push(s)
      // 似た形のブロック（石材の階段など）で、水とモーターを付ける面を変える
      const made = inertStateRig(s, dataVersionOf(c), n + i + shift)
      if (typeof made === 'string') missing.set(s.key, made)
      else rigs.push(made)
    })
  })
  return { catalog: c, states, rigs, missing }
}

export const STATE_COVERAGE: readonly StateCoverage[] = CATALOGS.map(stateCoverage)

/** Forge 1.20.1 の試験台。置き方は 6.0.10 と同じで、生データの形だけが違う */
export const FORGE_STATE_COVERAGE: StateCoverage = stateCoverage(FORGE_1_20_1)

/** 試験台の生データを、その版のゲームが読む形にする */
export const forGameOf = (c: Catalog, fx: BlueprintFixture): BlueprintFixture => (c.name.replace(/-addons$/, '') === FORGE_1_20_1.name ? fx.mapNbt(forgeFluids) : fx)
