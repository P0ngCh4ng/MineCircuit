// アドオンの回るブロックの、状態の一覧と試験台（docs/create-verification.md「状態ごとにゲームと比べる」）。
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { COPYCATS_KINETICS } from '../../src/calc/copycats/copycatsKinetics'
import { CREATE_ADDITION_KINETICS } from '../../src/calc/createaddition/createAdditionKinetics'
import { BIG_CANNONS_KINETICS } from '../../src/calc/createbigcannons/bigCannonsKinetics'
import { CREATE_CONNECTED_KINETICS } from '../../src/calc/createconnected/ccKinetics'
import { ENDER_TRANSMISSION_KINETICS } from '../../src/calc/createendertransmission/enderTransmissionKinetics'
import type { CreateKineticAddon } from '../../src/calc/create/createAddons'
import { CUSTOM_MACHINERY_KINETICS } from '../../src/calc/custommachinery/machineKinetics'
import { ESTROGEN_KINETICS } from '../../src/calc/estrogen/estrogenKinetics'
import type { BlockState } from '../../src/domain/blockState'
import { addonLayoutReason, addonStateRigs, type AddonKineticBlock } from '../fixtures/create/addonStateRigs'
import { inertStateRig, type InertStateRig } from '../fixtures/create/inertStateRigs'
import { EXTRUDER_KINETICS } from '../../src/calc/createextruder/exKinetics'
import { itemStateRigs, type ItemStateRig } from '../fixtures/create/itemStateRigs'
import type { StateRig } from '../fixtures/create/stateRigs'
import { blueprintFixture } from '../fixtures/blueprintFixture'
import { stateCombinations, type CatalogBlock } from './createBlockCatalog'
import type { InertCoverage } from './stateCoverage'

/** Create の計算に渡すアドオンの全部 */
export const ADDONS: readonly CreateKineticAddon[] = [COPYCATS_KINETICS, ENDER_TRANSMISSION_KINETICS, ESTROGEN_KINETICS, BIG_CANNONS_KINETICS, CREATE_ADDITION_KINETICS, CUSTOM_MACHINERY_KINETICS, CREATE_CONNECTED_KINETICS, EXTRUDER_KINETICS]

/** Create の版の名前 → いっしょに比べるアドオンの一覧と DataVersion */
export const ADDON_FILES: Readonly<Record<string, { readonly dataVersion: number; readonly files: readonly string[] }>> = {
  'create-0.5.1-fabric': {
    dataVersion: 2975,
    files: ['copycats-1.18.2', 'createendertransmission-1.18.2', 'estrogen-1.18.2', 'createbigcannons-1.18.2', 'createaddition-1.18.2', 'custommachinery-1.18.2'],
  },
  'create-6.0.8-forge': { dataVersion: 3465, files: ['create_connected-1.20.1', 'createaddition-1.20.1'] },
  'create-6.0.10': { dataVersion: 3955, files: ['createaddition-1.21.1'] },
}

export interface AddonCatalog {
  readonly source: string
  readonly namespace: string
  readonly blocks: Readonly<Record<string, CatalogBlock>>
}

export const loadAddonCatalog = (file: string): AddonCatalog =>
  JSON.parse(readFileSync(join(process.cwd(), 'tests', 'verification', 'blocks', 'addons', `${file}.json`), 'utf8')) as AddonCatalog

/** 一覧の namespace のアドオンの表 */
export const addonFor = (catalog: AddonCatalog): CreateKineticAddon => ADDONS.find((a) => a.namespace === catalog.namespace)!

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
    const catalog = loadAddonCatalog(file)
    const table = await addonFor(catalog).load(null, empty)
    for (const [id, b] of Object.entries(catalog.blocks)) {
      for (const s of stateCombinations(id, b)) {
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

export interface AddonChuteCoverage {
  readonly states: readonly BlockState[]
  readonly rigs: readonly ItemStateRig[]
  readonly missing: ReadonlyMap<string, string>
}

/** Create のシュートと同じに扱うアドオンのシュート（真鍮のシュート）の、状態と試験台。Create のシュートの試験台の、シュートだけを替える */
export async function addonChuteCoverage(createCatalog: string): Promise<AddonChuteCoverage> {
  const { dataVersion, files } = ADDON_FILES[createCatalog]!
  const empty = blueprintFixture({ dataVersion }).toBlueprint()
  const states: BlockState[] = []
  const rigs: ItemStateRig[] = []
  const missing = new Map<string, string>()
  for (const file of files) {
    const catalog = loadAddonCatalog(file)
    const table = await addonFor(catalog).load(null, empty)
    for (const s of Object.entries(catalog.blocks).flatMap(([id, b]) => stateCombinations(id, b))) {
      if (!table.chuteAmount?.(s) || s.properties.waterlogged === 'true') continue
      states.push(s)
      const plain = table.asCreate!(s)!
      const made = itemStateRigs(plain, dataVersion)
      if (made.rigs.length === 0) missing.set(s.key, made.reason)
      rigs.push(...made.rigs.map((r) => ({
        ...r,
        id: `addon-${s.id.path}-${r.id}`,
        states: r.states.map((k) => (k === plain.key ? s.key : k)),
        build: () => {
          const fx = r.build()
          for (const b of fx.sortedBlocks()) if (b.state.key === plain.key) fx.place(b.pos, s)
          return fx
        },
      })))
    }
  }
  return { states, rigs, missing }
}

/**
 * アドオンのブロックのうち、回らず、Create の管やシュートと同じに扱うのでもないものの、状態と試験台（docs/create-verification.md「状態ごとにゲームと比べる」）。
 * shift を変えると、水とモーターを付ける面が変わる
 */
export async function addonInertCoverage(createCatalog: string, shift = 0): Promise<InertCoverage> {
  const { dataVersion, files } = ADDON_FILES[createCatalog]!
  const empty = blueprintFixture({ dataVersion }).toBlueprint()
  const states: BlockState[] = []
  const rigs: InertStateRig[] = []
  const missing = new Map<string, string>()
  const blocks: Record<string, CatalogBlock> = {}
  let n = 0
  for (const file of files) {
    const catalog = loadAddonCatalog(file)
    const table = await addonFor(catalog).load(null, empty)
    for (const [id, b] of Object.entries(catalog.blocks)) {
      blocks[id] = b
      n++
      stateCombinations(id, b).filter((s) => s.properties.waterlogged !== 'true').forEach((s, i) => {
        if (table.block(s, null, 'saved', [0, 0, 0]) || (table.asCreate?.(s) && !table.tank?.(s))) return
        states.push(s)
        const made = inertStateRig(s, dataVersion, n + i + shift)
        if (typeof made === 'string') missing.set(s.key, made)
        else rigs.push(made)
      })
    }
  }
  return { catalog: { name: `${createCatalog}-addons`, source: '', createSource: '', blocks }, states, rigs, missing }
}
