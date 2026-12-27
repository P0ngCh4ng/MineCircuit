// アドオンの回るブロックの、状態の一覧と試験台（docs/create-verification.md「状態ごとにゲームと比べる」）。
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { COPYCATS_KINETICS } from '../../src/calc/copycats/copycatsKinetics'
import { CREATE_ADDITION_KINETICS } from '../../src/calc/createaddition/createAdditionKinetics'
import { BIG_CANNONS_KINETICS } from '../../src/calc/createbigcannons/bigCannonsKinetics'
import { ENDER_TRANSMISSION_KINETICS } from '../../src/calc/createendertransmission/enderTransmissionKinetics'
import type { CreateKineticAddon } from '../../src/calc/create/createAddons'
import { ESTROGEN_KINETICS } from '../../src/calc/estrogen/estrogenKinetics'
import type { BlockState } from '../../src/domain/blockState'
import { addonLayoutReason, addonStateRigs, type AddonKineticBlock } from '../fixtures/create/addonStateRigs'
import type { StateRig } from '../fixtures/create/stateRigs'
import { blueprintFixture } from '../fixtures/blueprintFixture'
import { stateCombinations, type CatalogBlock } from './createBlockCatalog'

const ADDONS: readonly CreateKineticAddon[] = [COPYCATS_KINETICS, ENDER_TRANSMISSION_KINETICS, ESTROGEN_KINETICS, BIG_CANNONS_KINETICS, CREATE_ADDITION_KINETICS]

/** Create の版の名前 → いっしょに比べるアドオンの一覧と DataVersion */
export const ADDON_FILES: Readonly<Record<string, { readonly dataVersion: number; readonly files: readonly string[] }>> = {
  'create-0.5.1-fabric': {
    dataVersion: 2975,
    files: ['copycats-1.18.2', 'createendertransmission-1.18.2', 'estrogen-1.18.2', 'createbigcannons-1.18.2', 'createaddition-1.18.2'],
  },
  'create-6.0.10': { dataVersion: 3955, files: ['createaddition-1.21.1'] },
}

/** blockstates の見た目に出てこないので、一覧にないプロパティ */
const HIDDEN: Readonly<Record<string, CatalogBlock['properties']>> = {
  'copycats:copycat_shaft': { axis: ['x', 'y', 'z'] },
  'copycats:copycat_cogwheel': { axis: ['x', 'y', 'z'] },
  'copycats:copycat_large_cogwheel': { axis: ['x', 'y', 'z'] },
}

export interface AddonCoverage {
  readonly states: readonly BlockState[]
  readonly rigs: readonly StateRig[]
  /** 試験台のない状態 → 理由 */
  readonly missing: ReadonlyMap<string, string>
}

export async function addonCoverage(createCatalog: string): Promise<AddonCoverage> {
  const { dataVersion, files } = ADDON_FILES[createCatalog]!
  const states: BlockState[] = []
  const rigs: StateRig[] = []
  const missing = new Map<string, string>()
  const empty = blueprintFixture({ dataVersion }).toBlueprint()
  for (const file of files) {
    const catalog = JSON.parse(readFileSync(join(process.cwd(), 'tests', 'verification', 'blocks', 'addons', `${file}.json`), 'utf8')) as {
      readonly namespace: string
      readonly blocks: Readonly<Record<string, CatalogBlock>>
    }
    const table = await ADDONS.find((a) => a.namespace === catalog.namespace)!.load(null, empty)
    for (const [id, b] of Object.entries(catalog.blocks)) {
      for (const s of stateCombinations(id, { ...b, properties: { ...b.properties, ...HIDDEN[id] } })) {
        const block = table.block(s, null, 'saved', [0, 0, 0]) as AddonKineticBlock | null
        if (!block || s.properties.waterlogged === 'true') continue
        states.push(s)
        const made = addonStateRigs(s, block, dataVersion)
        rigs.push(...made)
        if (made.length === 0) missing.set(s.key, addonLayoutReason(s) ?? '')
      }
    }
  }
  return { states, rigs, missing }
}
