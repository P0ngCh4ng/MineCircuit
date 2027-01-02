// Mekanism の試験台のテストと書き出し（docs/mekanism.md「ゲームと比べる」）。
// 環境変数 MINECIRCUIT_MEKANISM_OUT（書き出すフォルダ。リポジトリの外）と MINECIRCUIT_MODPACK（サーバーのフォルダ）を渡したときだけ書き出す。
// 比べるのは scripts/gameCheck/astralGenerators.mjs（試験台の形が同じ）。
import { mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { nbt, type NbtCompound } from '../../src/domain/nbt'
import { serializeNbtFile } from '../../src/io/nbt'
import { UNCALCULATED_TABLES } from '../../src/calc/builtinPlugins'
import { loadMkValues, mkConfigPath } from '../../src/calc/mekanism/mkValues'
import { uncalculatedReason } from '../../src/calc/uncalculated'
import { inlineScriptRunner } from '../../src/io/modpack/kubejsScripts/runScripts'
import { ModpackLoader } from '../../src/io/modpack/modpackLoader'
import { mkCatalog } from '../fixtures/mekanism/mkBuild'
import { faceRigs, flowRigs, fluxRecipeRigs, fluxRigs, generatorRigs, machineRigs, otherRigs, plantRigs, randomRigs, recipeRigs, TEST_BOOK, TEST_RECIPES, type MkRig } from '../fixtures/mekanism/mkRigs'
import { heatRigs, preheat } from '../fixtures/mekanism/mkHeatRigs'
import { binRigs, itemRandomRigs, itemRigs, itemSideRigs, sorterRigs } from '../fixtures/mekanism/mkItemRigs'
import { shapeRigs } from '../fixtures/mekanism/mkShapeRigs'
import { ownFrequency, qioRigs } from '../fixtures/mekanism/mkQioRigs'
import { laserRigs } from '../fixtures/mekanism/mkLaserRigs'
import { reactorRigs } from '../fixtures/mekanism/mkReactorRigs'
import { turbineRigs } from '../fixtures/mekanism/mkTurbineRigs'
import { thermalRigs } from '../fixtures/mekanism/mkThermalRigs'
import { pipeRigs, pipeTierRigs } from '../fixtures/mekanism/mkPipeRigs'
import type { CatalogBlock } from './createBlockCatalog'
import { COMMANDS, evaluateRig, FAST_SNAPSHOTS, mekanismChecks, RIG_HEIGHT, SNAPSHOTS } from './mekanismExpected'
import { PLAIN } from './modBlockReasons'
import { placeable, savedStateRigs } from './modStates'
import { NodeFileSource } from './nodeFileSource'

const OUT = process.env.MINECIRCUIT_MEKANISM_OUT ?? ''
const MODPACK_DIR = process.env.MINECIRCUIT_MODPACK ?? ''
const BLOCKS = { ...mkCatalog('mekanism'), ...mkCatalog('mekanismgenerators') } as Record<string, CatalogBlock>
const rules = (): MkRig[] => [...machineRigs(), ...fluxRigs(), ...faceRigs(), ...flowRigs(), ...generatorRigs()]

/** 溶岩に浸かった熱の発電機。溶岩が隣へ流れて、隣の溶岩の数が変わる。囲んだもの（heat-logged）で比べる */
const flows = (r: MkRig): boolean => r.fixture.sortedBlocks().some(({ state }) => state.id.path === 'heat_generator' && state.properties.fluid_logged === 'lava')

/** 初期値と違う設定 */
const CHANGED: Readonly<Record<string, string>> = {
  'machine-usage': '[usage]\n\tchemicalInfuser = "130"\n\tpaintingMachine = "70"\n\tpressurizedReactionBase = "25"\n\tcrusher = "80"\n\tprecisionSawmill = "30.5"\n\tlaser = "7000"\n\tosmiumCompressor = "120"\n',
  'machine-storage': '[storage]\n\tchemicalWasher = "500"\n\telectrolyticSeparator = "3000"\n\tcrusher = "9000"\n\tcombiner = "60"\n\tlaserAmplifier = "6000000"\n',
  tiers: '[tier]\n\t[tier.induction]\n\t\tbasicOutput = "50000"\n\t\tadvancedStorage = "700000000"\n\t[tier.energy_cubes]\n\t\tbasicOutput = "5000"\n\t[tier.transmitters]\n\t\t[tier.transmitters.energy]\n\t\t\tbasicCapacity = "3000"\n\t\t\tultimateCapacity = "9000"\n\t\t[tier.transmitters.fluid]\n\t\t\tbasicCapacity = 3000\n\t\t\tbasicPullAmount = 300\n\t\t[tier.transmitters.chemical]\n\t\t\tbasicCapacity = 5000\n\t\t\tbasicPullAmount = 900\n\t\t[tier.transmitters.heat]\n\t\t\tbasicInverseConduction = 7.0\n\t\t\tbasicHeatCapacity = 2.0\n\t\t\tadvancedInsulation = 900.0\n\t\t[tier.transmitters.items]\n\t\t\tbasicPullAmount = 3\n\t\t\tbasicSpeed = 8\n\t\t\tultimateSpeed = 40\n\t\t\tultimatePullAmount = 20\n\t[tier.fluid_tanks]\n\t\tbasicOutput = 1300\n\t[tier.chemical_tanks]\n\t\tbasicOutput = 700\n',
  general: '[general]\n\tmaxUpgradeMultiplier = 4\n\tmaxSolarNeutronActivatorRate = 9\n\theatPerFuelTick = 250.0\n\tfuelwoodTickMultiplier = 2\n\tresistiveHeaterEfficiency = 0.4\n\tsuperheatingHeatTransfer = 3000.0\n\tboilerWaterConductivity = 0.5\n\t[general.thermal_evaporation]\n\t\theatDissipation = 1.0\n\t\ttempMultiplier = 0.6\n\t\tsolarMultiplier = 10.0\n\t\theatCapacity = 20.0\n\t[general.dynamic_tank]\n\t\tfluidPerTank = 400\n\t\tchemicalPerTank = 1000\n\t[general.auto_eject]\n\t\tdumpExcessKeepRatio = 0.95\n\t[general.energy_conversion]\n\t\tHydrogenEnergyDensity = "150"\n\t[general.laser]\n\t\trange = 5\n\t[general.sps]\n\t\tinputPerAntimatter = 10\n\t\tenergyPerInput = "100000"\n',
  generators: '[generators]\n\tsolarGeneration = "70"\n\tadvancedSolarGeneration = "200"\n\t[generators.bio_generator]\n\t\tbioGeneration = "500"\n\t[generators.heat_generator]\n\t\theatGeneration = "300"\n\t\theatGenerationLava = "50"\n\t[generators.wind_generator]\n\t\twindGenerationMin = "100"\n\t\tgenerationMax = "900"\n\t\tminY = 10\n\t\tmaxY = 200\n\t[generators.turbine]\n\t\tturbineBladesPerCoil = 2\n\t\tturbineVentGasFlow = 20000.0\n\t\tturbineDisperserGasFlow = 700.0\n\t\tenergyCapacityPerVolume = "300000"\n\t\tgasPerTank = 9000\n\t\tcondenserRate = 3000\n\t[generators.fission_reactor]\n\t\tenergyPerFissionFuel = "500000"\n\t\tcasingHeatCapacity = 500.0\n\t\tsurfaceAreaTarget = 5.0\n\t\tdefaultBurnRate = 0.3\n\t\tburnPerAssembly = 2\n\t[generators.fusion_reactor]\n\t\tthermocoupleEfficiency = 0.04\n',
}

/** ワールドに保存される、組み立てる形の中身（名前 → base64） */
async function worldOf(rigs: readonly MkRig[]): Promise<Record<string, string>> {
  const files = new Map<string, NbtCompound[]>()
  for (const { world } of rigs) if (world) files.set(world.manager, [...(files.get(world.manager) ?? []), nbt.compound({ inventoryID: nbt.intArray([0, 0, 0, world.id]), ...world.data })])
  return Object.fromEntries(await Promise.all([...files].map(async ([name, cache]) => [`mekanism_${name}.dat`, Buffer.from(await serializeNbtFile({ name: '', root: nbt.compound({ data: nbt.compound({ cache: nbt.list('compound', cache) }), DataVersion: nbt.int(3465) }) })).toString('base64')])))
}

const INITIAL = await loadMkValues(null)
/** 物の着く先が 1 つに決まり、着いた物がまた引き出されない試験台か */
function settles(r: MkRig): boolean {
  const { flows } = evaluateRig(r.fixture.toBlueprint(), INITIAL, TEST_BOOK).items
  const from = new Set(flows.map((f) => f.from.join()))
  const lists = flows.flatMap((f) => f.items.map((i) => i.ends))
  return lists.some((l) => l.length > 1) && lists.every((l) => l.length === 0 || (!from.has(l[0]!.pos.join()) && (l.length === 1 || l[0]!.cost < l[1]!.cost)))
}

describe('Mekanism の試験台', () => {
  it('ID が重ならず、どの試験台にも比べる値がある', { timeout: 30_000 }, async () => {
    const values = await loadMkValues(null)
    const rigs = [...rules(), ...pipeRigs(), ...pipeTierRigs(), ...heatRigs(), ...itemRigs(), ...itemSideRigs(), ...sorterRigs(), ...qioRigs().filter((r) => !/^qio-(rate|types)-/.test(r.id)), ...shapeRigs(), ...thermalRigs(), ...turbineRigs(), ...reactorRigs(), ...laserRigs(), ...randomRigs(10), ...plantRigs()]
    expect(new Set(rigs.map((r) => r.id)).size).toBe(rigs.length)
    expect(rigs.filter((r) => mekanismChecks(r, values, TEST_BOOK).length === 0).map((r) => r.id)).toEqual([])
  })

  it('計算するブロックの全部の状態を、規則の試験台から作れる', () => {
    const { noTemplate } = savedStateRigs([...rules(), ...otherRigs(), ...pipeRigs(), ...heatRigs(), ...itemRigs(), ...binRigs(), ...sorterRigs(), ...qioRigs().filter((r) => !/^qio-(rate|types)-/.test(r.id)), ...shapeRigs(), ...thermalRigs(), ...turbineRigs(), ...reactorRigs(), ...laserRigs()], BLOCKS)
    const left = noTemplate.filter((id) => {
      const [ns, path] = id.split(':') as [string, string]
      return uncalculatedReason(UNCALCULATED_TABLES, ns, path) === null && !(PLAIN[ns] ?? []).some(([r]) => r.test(path))
    })
    expect(left).toEqual([])
  })
})

describe.skipIf(!OUT || !MODPACK_DIR)('Mekanism の試験台の書き出し', () => {
  it('.nbt と期待値を書き出す', { timeout: 600_000 }, async () => {
    const pack = await new ModpackLoader(new NodeFileSource(MODPACK_DIR), { scripts: inlineScriptRunner }).load()
    const full = await pack.recipeBook()
    const changed = { hasNamespace: () => true, config: (path: string) => Promise.resolve(Object.entries(CHANGED).find(([f]) => mkConfigPath(f as 'general') === path)?.[1] ?? null) }
    const changeable = (r: MkRig): boolean => !/^(gas-|out-rate|up-.*factory)/.test(r.id)
    const states = savedStateRigs([...rules(), ...otherRigs(), ...pipeRigs(), ...heatRigs(), ...itemRigs(), ...binRigs(), ...sorterRigs(), ...qioRigs().filter((r) => !/^qio-(rate|types)-/.test(r.id)), ...shapeRigs(), ...thermalRigs(), ...turbineRigs(), ...reactorRigs(), ...laserRigs()], BLOCKS).rigs.filter((r) => !flows(r))
    const sets: readonly (readonly [string, readonly MkRig[], Parameters<typeof loadMkValues>[0], (readonly number[])?])[] = [
      ['rules', rules(), pack],
      ['fast', fluxRigs().filter((r) => !r.id.startsWith('flux-dry')), pack, FAST_SNAPSHOTS],
      ['heat', heatRigs(), pack],
      ['items', [...itemRigs(), ...itemRandomRigs(150, settles)], pack],
      ['sorters', sorterRigs(), pack],
      ['item-sides', itemSideRigs(), pack],
      ['shapes', shapeRigs(), pack],
      ['thermal', thermalRigs(), pack],
      ['turbine', turbineRigs(), pack],
      ['qio', qioRigs(), pack],
      ['lasers', laserRigs(), pack],
      ['reactor', reactorRigs(), pack],
      ['pipes', pipeRigs(), pack],
      ['pipes-fast', pipeTierRigs(), pack, FAST_SNAPSHOTS],
      ['random', randomRigs(200), pack],
      ['states', states.filter((r) => !r.id.startsWith('s_qio_')), pack],
      ['qio-states', states.filter((r) => r.id.startsWith('s_qio_')).map(ownFrequency), pack],
      ['recipes', [...recipeRigs(full), ...fluxRecipeRigs(full)], pack],
      ['plants', plantRigs(), pack],
      ['changed', [...rules().filter(changeable), ...pipeRigs(), ...heatRigs(), ...itemRigs().filter((r) => r.items), ...sorterRigs().filter((r) => r.items), ...shapeRigs(), ...thermalRigs(), ...turbineRigs(), ...reactorRigs(), ...laserRigs().filter((r) => !r.id.includes('-ignite-'))], changed],
    ]
    for (const [name, all, config, snapshots = SNAPSHOTS] of sets) {
      const rigs = placeable(all, pack)
      const values = await loadMkValues(config)
      const dir = join(OUT, name)
      rmSync(dir, { recursive: true, force: true })
      mkdirSync(dir, { recursive: true })
      if (name === 'changed') for (const [file, text] of Object.entries(CHANGED)) writeFileSync(join(dir, `${file}.toml`), text)
      const rows = []
      for (const r of rigs) {
        writeFileSync(join(dir, `${r.id}.nbt`), await r.fixture.toNbtBytes())
        const after = r.heat || r.collects ? { after: preheat(evaluateRig(r.fixture.toBlueprint(), values, TEST_BOOK).heat) } : {}
        rows.push({ id: r.id, ...after, rules: r.rules, size: r.fixture.toBlueprint().size, checks: mekanismChecks(r, values, name === 'recipes' ? full : TEST_BOOK, snapshots) })
      }
      writeFileSync(join(dir, 'expected.json'), JSON.stringify({ rigs: rows, snapshots, recipe: name === 'recipes' ? [] : TEST_RECIPES, commands: COMMANDS, y: RIG_HEIGHT, worldData: await worldOf(rigs) }), 'utf8')
      console.log(name, rigs.length, rows.reduce((n, r) => n + r.checks.length, 0))
    }
  })
})
