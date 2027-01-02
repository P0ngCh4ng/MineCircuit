// Forge 1.20.1 の Mod を 1 つのワールドで確かめる設計図の区画（docs/verification.md「Forge 1.20.1 の Mod を 1 つのワールドで試す」）。
// Mod を足すときは、FORGE_SUITES に 1 つ足す。試験台・期待値・レシピは、その Mod の試験台のものをそのまま使う。
import { ae2VersionOf } from '../../src/calc/ae2/ae2Version'
import { loadAe2Values } from '../../src/calc/ae2/ae2Values'
import type { CalcModpack } from '../../src/calc/calcPlugin'
import { loadIfValues } from '../../src/calc/industrialforegoing/ifValues'
import { loadMkValues } from '../../src/calc/mekanism/mkValues'
import { loadPwValues } from '../../src/calc/powah/pwValues'
import { nbt, type NbtCompound } from '../../src/domain/nbt'
import type { Vec3 } from '../../src/domain/vec3'
import { serializeNbtFile } from '../../src/io/nbt'
import { ae2Rigs, ae2SeenRigs } from '../fixtures/ae2/ae2Rigs'
import type { BlueprintFixture } from '../fixtures/blueprintFixture'
import { AE2_SNAPSHOTS, ae2Sections, perRule } from '../fixtures/createastral/modPlant'
import * as ind from '../fixtures/industrialforegoing/ifRigs'
import { heatRigs, preheat } from '../fixtures/mekanism/mkHeatRigs'
import { itemRigs, itemSideRigs, sorterRigs } from '../fixtures/mekanism/mkItemRigs'
import { laserRigs } from '../fixtures/mekanism/mkLaserRigs'
import { pipeRigs } from '../fixtures/mekanism/mkPipeRigs'
import { qioRigs } from '../fixtures/mekanism/mkQioRigs'
import { reactorRigs } from '../fixtures/mekanism/mkReactorRigs'
import * as mk from '../fixtures/mekanism/mkRigs'
import { shapeRigs } from '../fixtures/mekanism/mkShapeRigs'
import { thermalRigs } from '../fixtures/mekanism/mkThermalRigs'
import { turbineRigs } from '../fixtures/mekanism/mkTurbineRigs'
import * as pw from '../fixtures/powah/pwRigs'
import { ae2Expected } from './ae2Expected'
import { ifChecks, SNAPSHOTS as IF_SNAPSHOTS } from './industrialForegoingExpected'
import { evaluateRig, mekanismChecks, SNAPSHOTS as MK_SNAPSHOTS } from './mekanismExpected'
import { powahChecks, SNAPSHOTS as PW_SNAPSHOTS } from './powahExpected'
import type { RigCheck, RigPart } from './rigPack'

export interface ForgeSection extends Omit<RigPart, 'number' | 'origin' | 'biome' | 'size'> {
  readonly build: BlueprintFixture
  readonly rules: readonly string[]
}

export interface ForgeSuite {
  readonly name: string
  readonly title: string
  /** 試験台を比べたときのバイオーム。気温と、レーザーで出る物が変わる */
  readonly biome: string
  /** 試験台だけのレシピと、物のタグ */
  readonly recipes: readonly { readonly id: string; readonly json: object }[]
  readonly tags?: Readonly<Record<string, readonly string[]>>
  /** ワールドに先に置く、Mod の保存した値（data の中の名前 → base64） */
  world?(sections: readonly ForgeSection[]): Promise<Readonly<Record<string, string>>>
  sections(pack: CalcModpack | null): Promise<readonly ForgeSection[]>
}

const VOID = 'minecraft:the_void'
const atOf = (pos: Vec3): string => pos.join()

/** 動いているかが、ブロックの状態に出る AE2 のブロック。生データには、つながりも電力も出ない */
const AE2_SEEN: Readonly<Record<string, (active: boolean, conflict: boolean) => string>> = {
  controller: (a, conflict) => `state=${!a ? 'offline' : conflict ? 'conflicted' : 'online'}`,
  ...Object.fromEntries(['growth_accelerator', 'molecular_assembler', 'io_port', 'spatial_io_port', 'spatial_anchor'].map((id) => [id, (a: boolean) => `powered=${a}`])),
}

async function ae2Parts(pack: CalcModpack | null): Promise<readonly ForgeSection[]> {
  const plants = ae2Sections('15').map((s): ForgeSection => ({ ...s, id: `ae2-${s.id}`, rules: [], snapshots: AE2_SNAPSHOTS }))
  const seen: ForgeSection[] = []
  for (const r of [...ae2Rigs('15'), ...ae2SeenRigs()]) {
    if (/^(random_|plant_)/.test(r.id)) continue
    const bp = r.fixture.toBlueprint()
    const e = ae2Expected(r, await loadAe2Values(pack, ae2VersionOf(bp)))
    const checks = e.nodes.flatMap((n): RigCheck[] => {
      const id = bp.get(n.pos)!.id.path
      return n.place === null && id in AE2_SEEN && n.active !== null ? [{ at: 0, pos: n.pos, block: `ae2:${id}[${AE2_SEEN[id]!(n.active, e.networks[n.network]!.conflict)}]` }] : []
    })
    if (checks.length > 0) seen.push({ id: `ae2-${r.id.replace(/_/g, '-')}`, title: `AE2：${r.id}`, rules: r.rules, build: r.fixture, snapshots: [900], checks })
  }
  return [...plants, ...perRule(seen, 5)]
}

const mekanismRigs = (): mk.MkRig[] => [
  ...mk.machineRigs(), ...mk.fluxRigs(), ...mk.faceRigs(), ...mk.flowRigs(), ...mk.generatorRigs(), ...pipeRigs(), ...heatRigs(), ...itemRigs(), ...itemSideRigs(), ...sorterRigs(),
  ...qioRigs(), ...shapeRigs(), ...thermalRigs(), ...turbineRigs(), ...reactorRigs(), ...laserRigs(), ...mk.plantRigs(),
]
/** Mekanism の電気は、文字列で書いてある */
const isText = (path: string): boolean => path.startsWith('EnergyContainers[') || path === 'energy'

/** 設計図の位置 → 置いたあとに置き直すブロック */
const blockOf = (fx: BlueprintFixture, pos: Vec3): string => fx.sortedBlocks().find((b) => atOf(b.pos) === atOf(pos))!.state.key

/** ワールドに保存される、組み立てる形の中身 */
async function mekanismWorld(ids: ReadonlySet<string>): Promise<Record<string, string>> {
  const files = new Map<string, NbtCompound[]>()
  for (const { id, world } of mekanismRigs()) {
    if (world && ids.has(`mekanism-${id}`)) files.set(world.manager, [...(files.get(world.manager) ?? []), nbt.compound({ inventoryID: nbt.intArray([0, 0, 0, world.id]), ...world.data })])
  }
  const bytes = (cache: NbtCompound[]): Promise<Uint8Array> => serializeNbtFile({ name: '', root: nbt.compound({ data: nbt.compound({ cache: nbt.list('compound', cache) }), DataVersion: nbt.int(3465) }) })
  return Object.fromEntries(await Promise.all([...files].map(async ([name, cache]) => [`mekanism_${name}.dat`, Buffer.from(await bytes(cache)).toString('base64')])))
}

export const FORGE_SUITES: readonly ForgeSuite[] = [
  { name: 'ae2', title: 'AE2', biome: VOID, recipes: [], sections: ae2Parts },
  {
    name: 'mekanism',
    title: 'Mekanism',
    biome: VOID,
    recipes: mk.TEST_RECIPES,
    world: (sections) => mekanismWorld(new Set(sections.map((s) => s.id))),
    sections: async (pack) => {
      const values = await loadMkValues(pack)
      return perRule(mekanismRigs(), 4).map((r): ForgeSection => {
        const after = r.heat || r.collects ? { after: preheat(evaluateRig(r.fixture.toBlueprint(), values, mk.TEST_BOOK).heat) } : {}
        const checks = mekanismChecks(r, values, mk.TEST_BOOK).map((c): RigCheck => (c.block ? { at: c.at!, pos: c.pos!, block: c.block } : { ...c, terms: c.terms.map((t) => (isText(t.path) ? { ...t, text: true as const } : t)) }))
        return { id: `mekanism-${r.id}`, title: `Mekanism：${r.id}`, rules: r.rules, build: r.fixture, snapshots: MK_SNAPSHOTS, checks, ...after }
      })
    },
  },
  {
    name: 'powah',
    title: 'Powah',
    biome: VOID,
    recipes: pw.TEST_RECIPES,
    sections: async (pack) => {
      const values = await loadPwValues(pack)
      return perRule([...pw.generatorRigs(), ...pw.flowRigs(), ...pw.orbRigs(), ...pw.plantRigs()], 6).map((r) => ({
        id: `powah-${r.id}`,
        title: `Powah：${r.id}`,
        rules: r.rules,
        build: r.fixture,
        snapshots: PW_SNAPSHOTS,
        checks: powahChecks(r, values, pw.TEST_BOOK),
        ...(r.replace ? { after: r.replace.flatMap((pos) => [{ pos, block: 'minecraft:air' }, { pos, block: blockOf(r.fixture, pos) }]) } : {}),
      }))
    },
  },
  {
    name: 'industrialforegoing',
    title: 'Industrial Foregoing',
    biome: 'minecraft:plains',
    recipes: ind.TEST_RECIPES,
    tags: ind.TEST_TAGS,
    sections: async (pack) => {
      const values = await loadIfValues(pack)
      // 動物の要る試験台は入れない。同じ規則を、動物の要らない試験台で見る
      const rigs = [...ind.ruleRigs(), ...ind.addonRigs(), ...ind.plantRigs()].filter((r) => !r.entities)
      return perRule(rigs, 5).map((r) => ({ id: `industrialforegoing-${r.id}`, title: `Industrial Foregoing：${r.id}`, rules: r.rules, build: r.fixture, snapshots: IF_SNAPSHOTS, checks: ifChecks(r, values, ind.TEST_BOOK) }))
    },
  },
]
