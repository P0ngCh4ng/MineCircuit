// Mekanism の試験台（docs/mekanism.md「ゲームと比べる」）。期待値は tests/verification/mekanismExpected.ts がアプリの計算から作る。
import { DIRECTIONS, directionVector, oppositeDirection, type Direction } from '../../../src/domain/direction'
import { addVec3, type Vec3 } from '../../../src/domain/vec3'
import { CUBES, FACTORY_PROCESSES, OTHER_MACHINES, PROCESS_MACHINES, PROCESSES, SIDES, TIERS, type Process, type Side } from '../../../src/calc/mekanism/mkBlocks'
import { FOOD_RECIPES } from '../../../src/calc/mekanism/mkFoods'
import { loadMkValues } from '../../../src/calc/mekanism/mkValues'
import { FLUX_MACHINES, type FluxMachine } from '../../../src/calc/mekanism/mkFluxMachines'
import { TAGGED } from '../../../src/calc/mekanism/mkMachines'
import { gameRecipeOrder } from '../../../src/calc/recipeOrder'
import { readRecipe, type FluxAmount, type ProcessingRecipe, type RecipeBook } from '../../../src/io/modpack/recipes'
import type { MkCheck } from '../../verification/mekanismExpected'
import type { BlueprintFixture } from '../blueprintFixture'
import { nbt, type NbtTag } from '../../../src/domain/nbt'
import { MkBuild, NONE, PULL, PUSH, type MkItem, type MkOptions, type MkTank } from './mkBuild'

export interface MkRig {
  readonly id: string
  readonly rules: readonly string[]
  readonly build: MkBuild
  readonly fixture: BlueprintFixture
  /** 電気が流れ込む量を比べるキューブ */
  readonly sink?: Vec3
  /** 電気がたまる量を比べる機械 */
  readonly stores?: Vec3
  /** 全部の機械が、始めから満杯 */
  readonly full?: true
  /** 管から届く量を比べるタンク */
  readonly drain?: Vec3
  /** 輸送管と自動の搬出で、物が着く所を比べる */
  readonly items?: true
  /** 組み立てる形に入る電気・液体・気体を比べる */
  readonly shapes?: true
  /** 蒸発塔かボイラーの、できた物がたまるタンク */
  readonly collects?: Vec3
  /** ボイラーの蒸気だけで回るタービン。sink に入る量は、つり合いに近づいている途中なので、1% まで違ってよい */
  readonly boils?: true
  /** 組み立てる形の、ワールドに保存される中身。壁のブロックの番号（reactorId）と組にする */
  readonly world?: { readonly manager: 'fissionreactor' | 'fusionreactor' | 'sps'; readonly id: number; readonly data: Readonly<Record<string, NbtTag>> }
  /** ワールドに保存される、原子炉の速さ */
  readonly rates?: ReadonlyMap<string, number>
  /** 核分裂炉の、熱くなった冷却材・廃棄物・できた蒸気がたまるタンク */
  readonly reactor?: { readonly coolant?: Vec3; readonly waste?: Vec3; readonly steam?: Vec3; readonly power?: Vec3; readonly lamp?: Vec3 }
  /** レーザーを受けてためる増幅器と、壊れるか残るブロック */
  readonly laser?: { readonly held?: Vec3; readonly block?: Vec3; /** 炉へ燃料を入れるタンクと、撃つ量（J）・間隔（tick） */ readonly fuel?: { readonly tank: Vec3; readonly shot: number; readonly period: number } }
  /** SPS へ入れるポロニウムのタンクと、反物質のタンク */
  readonly sps?: { readonly from: Vec3; readonly to: Vec3 }
  /** 蒸気タービンから戻った水がたまるタンク */
  readonly water?: readonly Vec3[]
  /** つり合いの熱が変わらないことを比べる */
  readonly heat?: true
  readonly drainKind?: 'slurry'
  /** 管から届く量で決まる、機械の速さを比べる */
  readonly flows?: true
  /** 管が出し入れするので、動かない機械としては比べない */
  readonly piped?: true
  /** 1 回で止まる機械。できた物だけを比べる */
  readonly once?: true
  /** 電気の合計の変化が、作る量と使う量の差になる */
  readonly balance?: true
  readonly checks?: readonly MkCheck[]
}

// ほかのレシピに使わない物
const [A, B, C, D, CONV, ACID] = ['minecraft:echo_shard', 'minecraft:nether_star', 'minecraft:heart_of_the_sea', 'minecraft:name_tag', 'minecraft:dragon_breath', 'minecraft:nautilus_shell']
const item = (id: string, amount?: number) => ({ ingredient: { item: id }, ...(amount ? { amount } : {}) })
const out = (id: string, count = 1) => ({ item: `minecraft:${id}`, count })
const test = (name: string, type: string, json: object) => ({ id: `rigs:${name}`, json: { type, ...json } })
/** 試験台のワールドに足すレシピ */
export const TEST_RECIPES = [
  test('enrich', 'mekanism:enriching', { input: item(A), output: out('coal', 2) }),
  test('enrich_many', 'mekanism:enriching', { input: item(B, 3), output: out('diamond') }),
  test('crush', 'mekanism:crushing', { input: item(A), output: out('emerald') }),
  test('smelt', 'minecraft:smelting', { ingredient: { item: A }, result: 'minecraft:lapis_lazuli', experience: 0, cookingtime: 77 }),
  test('compress', 'mekanism:compressing', { itemInput: item(A), chemicalInput: { gas: 'mekanism:oxygen', amount: 1 }, output: out('coal') }),
  test('compress_double', 'mekanism:compressing', { itemInput: item(B), chemicalInput: { gas: 'mekanism:hydrogen', amount: 2 }, output: out('diamond') }),
  test('purify', 'mekanism:purifying', { itemInput: item(A), chemicalInput: { gas: 'mekanism:oxygen', amount: 1 }, output: out('coal', 3) }),
  test('inject', 'mekanism:injecting', { itemInput: item(A), chemicalInput: { gas: 'mekanism:hydrogen_chloride', amount: 2 }, output: out('coal') }),
  test('inject_steam', 'mekanism:injecting', { itemInput: item(B), chemicalInput: { tag: 'mekanism:water_vapor', amount: 1 }, output: out('diamond') }),
  test('infuse', 'mekanism:metallurgic_infusing', { itemInput: item(A), chemicalInput: { infuse_type: 'mekanism:redstone', amount: 10 }, output: out('coal') }),
  test('infuse_carbon', 'mekanism:metallurgic_infusing', { itemInput: item(A, 2), chemicalInput: { infuse_type: 'mekanism:carbon', amount: 25 }, output: out('diamond') }),
  test('combine', 'mekanism:combining', { mainInput: item(A, 2), extraInput: item(B), output: out('coal') }),
  test('combine_other', 'mekanism:combining', { mainInput: item(A), extraInput: item(C, 3), output: out('diamond') }),
  test('saw', 'mekanism:sawing', { input: item(A), mainOutput: out('coal'), secondaryOutput: out('diamond'), secondaryChance: 1 }),
  test('saw_plain', 'mekanism:sawing', { input: item(B), mainOutput: out('emerald', 2) }),
  // 気体・液体の機械。Mekanism のレシピと材料が重ならない
  test('separate', 'mekanism:separating', { input: { amount: 1, fluid: 'minecraft:lava' }, leftGasOutput: { amount: 2, gas: 'mekanism:hydrogen' }, rightGasOutput: { amount: 1, gas: 'mekanism:oxygen' }, energyMultiplier: 1.5 }),
  test('mix_gas', 'mekanism:chemical_infusing', { leftInput: { amount: 2, gas: 'mekanism:hydrogen' }, rightInput: { amount: 1, gas: 'mekanism:sodium' }, output: { amount: 3, gas: 'mekanism:ethene' } }),
  test('wash', 'mekanism:washing', { fluidInput: { amount: 2, fluid: 'minecraft:lava' }, slurryInput: { amount: 1, slurry: 'mekanism:dirty_iron' }, output: { amount: 2, slurry: 'mekanism:clean_tin' } }),
  test('rotary', 'mekanism:rotary', { fluidInput: { amount: 2, fluid: 'minecraft:lava' }, gasOutput: { amount: 3, gas: 'mekanism:antimatter' }, gasInput: { amount: 3, gas: 'mekanism:antimatter' }, fluidOutput: { amount: 2, fluid: 'minecraft:lava' } }),
  test('centrifuge', 'mekanism:centrifuging', { input: { amount: 2, gas: 'mekanism:hydrogen' }, output: { amount: 1, gas: 'mekanism:oxygen' } }),
  test('activate', 'mekanism:activating', { input: { amount: 2, gas: 'mekanism:hydrogen' }, output: { amount: 1, gas: 'mekanism:oxygen' } }),
  test('mix_color', 'mekanism:pigment_mixing', { leftInput: { amount: 2, pigment: 'mekanism:brown' }, rightInput: { amount: 1, pigment: 'mekanism:cyan' }, output: { amount: 3, pigment: 'mekanism:lime' } }),
  test('oxidize', 'mekanism:oxidizing', { input: item(A, 2), output: { amount: 100, gas: 'mekanism:hydrogen' } }),
  test('extract', 'mekanism:pigment_extracting', { input: item(A), output: { amount: 200, pigment: 'mekanism:red' } }),
  test('dissolve', 'mekanism:dissolution', { itemInput: item(A, 2), gasInput: { amount: 1, gas: 'mekanism:oxygen' }, output: { amount: 500, chemicalType: 'slurry', slurry: 'mekanism:dirty_iron' } }),
  test('dissolve_gas', 'mekanism:dissolution', { itemInput: item(B), gasInput: { amount: 2, gas: 'mekanism:hydrogen' }, output: { amount: 700, chemicalType: 'gas', gas: 'mekanism:chlorine' } }),
  test('crystal_gas', 'mekanism:crystallizing', { chemicalType: 'gas', input: { amount: 50, gas: 'mekanism:hydrogen' }, output: out('coal', 2) }),
  test('crystal_slurry', 'mekanism:crystallizing', { chemicalType: 'slurry', input: { amount: 100, slurry: 'mekanism:dirty_iron' }, output: out('diamond') }),
  test('crystal_color', 'mekanism:crystallizing', { chemicalType: 'pigment', input: { amount: 30, pigment: 'mekanism:red' }, output: out('emerald') }),
  test('crystal_infuse', 'mekanism:crystallizing', { chemicalType: 'infuse_type', input: { amount: 20, infuse_type: 'mekanism:redstone' }, output: out('lapis_lazuli') }),
  test('paint', 'mekanism:painting', { itemInput: item(A), chemicalInput: { amount: 40, pigment: 'mekanism:red' }, output: out('coal') }),
  test('paint_except', 'mekanism:painting', { itemInput: { ingredient: { type: 'forge:difference', base: [{ item: B }, { item: C }], subtracted: { item: C } } }, chemicalInput: { amount: 40, pigment: 'mekanism:red' }, output: out('diamond') }),
  test('react', 'mekanism:reaction', { itemInput: item(A, 2), fluidInput: { amount: 20, fluid: 'minecraft:lava' }, gasInput: { amount: 10, gas: 'mekanism:hydrogen' }, duration: 40, energyRequired: 60, itemOutput: out('coal', 2), gasOutput: { amount: 30, gas: 'mekanism:oxygen' } }),
  test('react_gas', 'mekanism:reaction', { itemInput: item(B), fluidInput: { amount: 20, fluid: 'minecraft:lava' }, gasInput: { amount: 10, gas: 'mekanism:hydrogen' }, duration: 70, gasOutput: { amount: 30, gas: 'mekanism:oxygen' } }),
  test('react_item', 'mekanism:reaction', { itemInput: item(C), fluidInput: { amount: 20, fluid: 'minecraft:lava' }, gasInput: { amount: 10, gas: 'mekanism:hydrogen' }, duration: 30, itemOutput: out('emerald') }),
  test('nucleo', 'mekanism:nucleosynthesizing', { itemInput: item(A), gasInput: { amount: 4, gas: 'mekanism:hydrogen' }, output: out('coal'), duration: 50 }),
  test('to_oxygen', 'mekanism:gas_conversion', { input: item(CONV), output: { gas: 'mekanism:oxygen', amount: 150 } }),
  test('to_acid', 'mekanism:gas_conversion', { input: item(ACID), output: { gas: 'mekanism:hydrogen_chloride', amount: 150 } }),
  test('to_redstone', 'mekanism:infusion_conversion', { input: item(CONV, 2), output: { infuse_type: 'mekanism:redstone', amount: 30 } }),
]
export const TEST_BOOK: RecipeBook = { recipes: TEST_RECIPES.map((r) => readRecipe(r.id, r.json)!), itemTags: { 'minecraft:coals': ['minecraft:coal', 'minecraft:charcoal'] }, scriptsChangeRecipes: false }

/** どの処理も動く中身 */
const READY: Readonly<Record<Process, MkOptions>> = {
  enriching: {},
  crushing: {},
  smelting: {},
  compressing: { gas: ['mekanism:oxygen', 210] },
  purifying: { gas: ['mekanism:oxygen', 210] },
  injecting: { gas: ['mekanism:hydrogen_chloride', 210] },
  infusing: { infusion: ['mekanism:redstone', 1000] },
  combining: {},
  sawing: {},
}
/** 追加の枠に入れる物 */
const EXTRA: Readonly<Partial<Record<Process, MkItem>>> = { combining: [B, 64], compressing: [CONV, 64], purifying: [CONV, 64], injecting: [ACID, 64] }
/** 材料の枠（工場では全部）と、追加の枠 */
function filled(id: string, input: MkItem, extra?: MkItem): Record<number, MkItem> {
  const { process, lanes } = PROCESS_MACHINES[id]!
  const { slots } = PROCESSES[process]
  const width = slots.secondary === undefined ? 2 : 3
  const items: Record<number, MkItem> = {}
  if (lanes === null) items[slots.input] = input
  else for (let i = 0; i < lanes; i++) items[i * width] = input
  if (extra) items[lanes === null ? slots.extra! : lanes * width] = extra
  return items
}
export const ready = (id: string): MkOptions => {
  const { process } = PROCESS_MACHINES[id]!
  return { ...READY[process], items: filled(id, [A, 64], EXTRA[process]) }
}

export const rig = (id: string, rules: readonly string[], f: (b: MkBuild) => void, more: Partial<MkRig> = {}): MkRig => {
  const build = new MkBuild()
  f(build)
  return { id, rules, build, fixture: build.fx, ...more }
}

const CHARGE = 200_000_000
const FULL: Readonly<Record<string, number>> = { basic: 4_000_000, advanced: 16_000_000, elite: 64_000_000, ultimate: CHARGE, creative: 1000 }
/** 電気を出すキューブ。facing の面から出す */
export const source = (b: MkBuild, pos: Vec3, facing: Direction, o: MkOptions = {}, tier = 'ultimate'): MkBuild => b.device(pos, `${tier}_energy_cube`, { facing, energy: FULL[tier]!, ...o })
/** 電気を受けるだけのキューブ */
const SINK: MkOptions = { ejects: false, sides: Object.fromEntries(SIDES.map((s) => [s, 1])) }
export const sink = (b: MkBuild, pos: Vec3, o: MkOptions = {}): MkBuild => b.device(pos, 'ultimate_energy_cube', { ...SINK, energy: 1000, ...o })

/** キューブの隣に機械 1 台 */
const powered = (id: string, rules: readonly string[], machine: string, o: MkOptions, balance = true): MkRig =>
  rig(id, rules, (b) => source(b, [0, 0, 0], 'east').device([1, 0, 0], machine, o), balance ? { balance: true } : {})

export function machineRigs(): MkRig[] {
  const rigs: MkRig[] = []
  for (const id of Object.keys(PROCESS_MACHINES)) rigs.push(powered(`run-${id}`, ['MK-RUN', 'MK-SLOTS', 'MK-FACTORY'], id, ready(id)))
  for (const [id, { process }] of Object.entries(PROCESS_MACHINES)) {
    if (/^(advanced|elite|ultimate)/.test(id)) continue
    const gas = PROCESSES[process].upgrades.includes('gas')
    const sets = [gas || process === 'compressing' ? { speed: 4 } : { speed: 8 }, { speed: 4, energy: 8 }, { energy: 3 }, { speed: 1, energy: 1 }, ...(gas ? [{ gas: 8 }, { speed: 8, gas: 8 }, { speed: 4, gas: 3 }] : [])]
    sets.forEach((upgrades, i) => rigs.push(powered(`up-${id}-${i}`, ['MK-UPGRADE', 'MK-AMOUNT', 'MK-GAS-USE'], id, { ...ready(id), upgrades })))
  }
  const one = (name: string, rules: readonly string[], id: string, items: Record<number, MkItem>, o: MkOptions = {}): void => void rigs.push(powered(`slot-${name}`, rules, id, { ...o, items }))
  one('count3', ['MK-RECIPE-PICK'], 'enrichment_chamber', { 0: [B, 9] })
  one('count2', ['MK-RECIPE-PICK'], 'enrichment_chamber', { 0: [B, 2] })
  one('wrong', ['MK-RECIPE-PICK'], 'enrichment_chamber', { 0: [D, 9] })
  one('full', ['MK-OUTPUT'], 'enrichment_chamber', { 0: [A, 9], 1: ['minecraft:coal', 63] })
  one('room', ['MK-OUTPUT'], 'enrichment_chamber', { 0: [A, 9], 1: ['minecraft:coal', 58] })
  one('other', ['MK-OUTPUT'], 'enrichment_chamber', { 0: [A, 9], 1: ['minecraft:diamond', 1] })
  one('saw-second-full', ['MK-OUTPUT'], 'precision_sawmill', { 0: [A, 9], 2: ['minecraft:diamond', 64] })
  one('saw-second-other', ['MK-OUTPUT'], 'precision_sawmill', { 0: [A, 9], 2: ['minecraft:stick', 1] })
  one('saw-plain-second', ['MK-OUTPUT'], 'precision_sawmill', { 0: [B, 9], 2: ['minecraft:stick', 1] })
  one('combine-other', ['MK-RECIPE-PICK'], 'combiner', { 0: [A, 9], 1: [C, 9] })
  one('combine-few', ['MK-RECIPE-PICK'], 'combiner', { 0: [A, 1], 1: [B, 9] })
  one('combine-none', ['MK-RECIPE-PICK'], 'combiner', { 0: [A, 9] })
  one('gas-item', ['MK-CHEMICAL'], 'purification_chamber', { 0: [A, 9], 1: [CONV, 20] })
  one('gas-none', ['MK-CHEMICAL'], 'purification_chamber', { 0: [A, 9] })
  one('gas-wrong', ['MK-CHEMICAL'], 'purification_chamber', { 0: [A, 9] }, { gas: ['mekanism:hydrogen', 210] })
  one('gas-compress', ['MK-CHEMICAL', 'MK-GAS-USE'], 'osmium_compressor', { 0: [A, 9], 1: [CONV, 20] })
  one('gas-double', ['MK-GAS-USE'], 'osmium_compressor', { 0: [B, 9] }, { gas: ['mekanism:hydrogen', 210] })
  one('gas-tag-steam', ['MK-CHEMICAL'], 'chemical_injection_chamber', { 0: [B, 9] }, { gas: ['mekanism:steam', 210] })
  one('gas-tag-vapor', ['MK-CHEMICAL'], 'chemical_injection_chamber', { 0: [B, 9] }, { gas: ['mekanism:water_vapor', 210] })
  one('infuse-item', ['MK-CHEMICAL'], 'metallurgic_infuser', { 0: [CONV, 20], 1: [A, 9] })
  one('infuse-other', ['MK-RECIPE-PICK', 'MK-CHEMICAL'], 'metallurgic_infuser', { 1: [A, 9] }, { infusion: ['mekanism:carbon', 500] })
  one('infuse-few', ['MK-CHEMICAL'], 'metallurgic_infuser', { 1: [A, 9] }, { infusion: ['mekanism:redstone', 9] })
  one('infuse-wrong', ['MK-CHEMICAL'], 'metallurgic_infuser', { 1: [A, 9] }, { infusion: ['mekanism:gold', 900] })
  // 工場の枠ごとに違う材料
  one('factory-mixed', ['MK-FACTORY', 'MK-RECIPE-PICK'], 'basic_enriching_factory', { 0: [A, 20], 2: [B, 30], 4: [D, 5] })
  one('factory-one', ['MK-FACTORY'], 'advanced_crushing_factory', { 4: [A, 20] })
  one('factory-full', ['MK-FACTORY', 'MK-OUTPUT'], 'basic_sawing_factory', { 0: [A, 20], 1: ['minecraft:coal', 64], 3: [A, 20], 6: [B, 9] })
  one('factory-item', ['MK-FACTORY', 'MK-CHEMICAL'], 'basic_infusing_factory', { 0: [A, 20], 2: [A, 20], 4: [A, 20], 6: [CONV, 40] })
  // 電気が届かない・出どころがない
  rigs.push(rig('run-no-source', ['MK-RUN'], (b) => b.device([0, 0, 0], 'crusher', ready('crusher'))))
  for (const [i, control] of [1, 2, 3].entries()) {
    for (const on of [false, true]) {
      rigs.push(rig(`redstone-${i}-${on}`, ['MK-REDSTONE'], (b) => {
        source(b, [0, 0, 0], 'east').device([1, 0, 0], 'crusher', { ...ready('crusher'), control })
        if (on) b.block([1, 1, 0], 'minecraft:redstone_block')
      }, { balance: true }))
    }
  }
  return rigs
}

/** 気体・液体の機械が動く中身 */
const LAVA_IN = (n: number): MkTank => ['fluid', 0, 'minecraft:lava', n]
const gasIn = (i: number, id: string, n = 10_000): MkTank => ['gas', i, `mekanism:${id}`, n]
const FLUX_READY: Readonly<Record<string, MkOptions>> = {
  electrolytic_separator: { tanks: [LAVA_IN(24_000)] },
  chemical_infuser: { tanks: [gasIn(0, 'hydrogen'), gasIn(1, 'sodium')] },
  chemical_washer: { tanks: [LAVA_IN(10_000), ['slurry', 0, 'mekanism:dirty_iron', 10_000]] },
  rotary_condensentrator: { tanks: [LAVA_IN(10_000)], data: { mode: nbt.byte(1) } },
  isotopic_centrifuge: { tanks: [gasIn(0, 'hydrogen')] },
  pigment_mixer: { tanks: [['pigment', 0, 'mekanism:brown', 1000], ['pigment', 1, 'mekanism:cyan', 1000]] },
  solar_neutron_activator: { tanks: [gasIn(0, 'hydrogen')] },
  chemical_oxidizer: { items: { 0: [A, 64] } },
  pigment_extractor: { items: { 0: [A, 64] } },
  nutritional_liquifier: { items: { 0: ['minecraft:bread', 64] } },
  chemical_dissolution_chamber: { items: { 1: [A, 64] }, tanks: [gasIn(0, 'oxygen')] },
  chemical_crystallizer: { tanks: [['slurry', 0, 'mekanism:dirty_iron', 10_000]] },
  painting_machine: { items: { 1: [A, 64] }, tanks: [['pigment', 0, 'mekanism:red', 10_000]] },
  pressurized_reaction_chamber: { items: { 0: [A, 64] }, tanks: [LAVA_IN(10_000), gasIn(0, 'hydrogen')] },
  antiprotonic_nucleosynthesizer: { items: { 1: [A, 64] }, tanks: [gasIn(0, 'hydrogen')] },
}

const DEFAULT_VALUES = await loadMkValues(null)
const FLUX_ENERGY = (m: FluxMachine): number => DEFAULT_VALUES.get(m.power!.storage)

/** 気体・液体を使う機械 */
export function fluxRigs(): MkRig[] {
  const rigs: MkRig[] = []
  const add = (name: string, rules: readonly string[], id: string, o: MkOptions = {}, f: (b: MkBuild) => void = () => {}): void =>
    void rigs.push(rig(`flux-${name}`, rules, (b) => {
      source(b, [0, 0, 0], 'east').device([1, 0, 0], id, { ...FLUX_READY[id], ...o })
      f(b)
    }))
  for (const [id, m] of Object.entries(FLUX_MACHINES)) {
    add(`run-${id}`, ['MK-FLUX-TANKS', 'MK-FLUX-SPEED', 'MK-FLUX-POWER', 'MK-FLUX-PICK'], id)
    if (m.upgrades.length === 0) continue
    const sets = [{ speed: 1 }, { speed: 4 }, { speed: 8 }, { speed: 7, energy: 8 }, { speed: 3, energy: 5 }, { energy: 8 }, ...(m.perTick ? [{ gas: 8 }, { speed: 4, gas: 4 }] : [])]
    sets.forEach((upgrades, i) => add(`up-${id}-${i}`, ['MK-FLUX-SPEED', 'MK-FLUX-POWER', 'MK-UPGRADE'], id, { upgrades }))
    for (const control of [1, 2]) add(`redstone-${id}-${control}`, ['MK-REDSTONE'], id, { control })
  }
  const pick = (name: string, id: string, o: MkOptions): void => add(name, ['MK-FLUX-PICK'], id, o)
  const room = (name: string, id: string, o: MkOptions): void => add(name, ['MK-FLUX-ROOM'], id, o)
  const more = (id: string, ...tanks: MkTank[]): MkOptions => ({ tanks: [...(FLUX_READY[id]!.tanks ?? []), ...tanks] })
  // 左右を入れ替える
  pick('swap-infuser', 'chemical_infuser', { tanks: [gasIn(0, 'sodium'), gasIn(1, 'hydrogen')] })
  pick('swap-mixer', 'pigment_mixer', { tanks: [['pigment', 0, 'mekanism:cyan', 1000], ['pigment', 1, 'mekanism:brown', 1000]] })
  pick('one-infuser', 'chemical_infuser', { tanks: [gasIn(0, 'hydrogen')] })
  pick('same-infuser', 'chemical_infuser', { tanks: [gasIn(0, 'hydrogen'), gasIn(1, 'hydrogen')] })
  pick('few-infuser', 'chemical_infuser', { tanks: [gasIn(0, 'hydrogen', 1), gasIn(1, 'sodium')] })
  pick('wrong-separator', 'electrolytic_separator', { tanks: [['fluid', 0, 'minecraft:milk', 5000]] })
  pick('wrong-wash', 'chemical_washer', { tanks: [LAVA_IN(10_000), ['slurry', 0, 'mekanism:clean_gold', 5000]] })
  pick('no-fluid-wash', 'chemical_washer', { tanks: [['slurry', 0, 'mekanism:dirty_iron', 5000]] })
  pick('few-centrifuge', 'isotopic_centrifuge', { tanks: [gasIn(0, 'hydrogen', 1)] })
  for (const mode of [0, 1]) {
    pick(`rotary-fluid-${mode}`, 'rotary_condensentrator', { data: { mode: nbt.byte(mode) } })
    pick(`rotary-gas-${mode}`, 'rotary_condensentrator', { tanks: [gasIn(0, 'antimatter', 9000)], data: { mode: nbt.byte(mode) } })
  }
  pick('crystal-gas', 'chemical_crystallizer', { tanks: [gasIn(0, 'hydrogen')] })
  pick('crystal-color', 'chemical_crystallizer', { tanks: [['pigment', 0, 'mekanism:red', 9000]] })
  pick('crystal-infuse', 'chemical_crystallizer', { tanks: [['infusion', 0, 'mekanism:redstone', 9000]] })
  pick('crystal-few', 'chemical_crystallizer', { tanks: [gasIn(0, 'hydrogen', 49)] })
  pick('crystal-wrong', 'chemical_crystallizer', { tanks: [gasIn(0, 'chlorine')] })
  for (const { items } of FOOD_RECIPES) add(`food-${items[0]!.split(':')[1]!}`, ['MK-FOOD'], 'nutritional_liquifier', { items: { 0: [items[0]!, /(soup|stew)$/.test(items[0]!) ? 1 : 16] } })
  for (const id of ['cake', 'dirt']) add(`food-${id}`, ['MK-FOOD'], 'nutritional_liquifier', { items: { 0: [`minecraft:${id}`, 1] } })
  add('food-room', ['MK-FOOD'], 'nutritional_liquifier', { tanks: [['fluid', 0, 'mekanism:nutritional_paste', 9800]] })
  pick('oxidizer-few', 'chemical_oxidizer', { items: { 0: [A, 1] } })
  pick('oxidizer-wrong', 'chemical_oxidizer', { items: { 0: [D, 9] } })
  pick('dissolve-gas', 'chemical_dissolution_chamber', { items: { 1: [B, 9] }, tanks: [gasIn(0, 'hydrogen')] })
  pick('dissolve-none', 'chemical_dissolution_chamber', { tanks: [] })
  pick('dissolve-wrong', 'chemical_dissolution_chamber', { tanks: [gasIn(0, 'hydrogen')] })
  add('dissolve-item', ['MK-CHEMICAL'], 'chemical_dissolution_chamber', { items: { 0: [CONV, 20], 1: [A, 64] }, tanks: [] })
  pick('paint-except', 'painting_machine', { items: { 1: [B, 9] } })
  pick('paint-excepted', 'painting_machine', { items: { 1: [C, 9] } })
  pick('paint-few', 'painting_machine', { tanks: [['pigment', 0, 'mekanism:red', 39]] })
  pick('react-gas', 'pressurized_reaction_chamber', { items: { 0: [B, 9] } })
  pick('react-item', 'pressurized_reaction_chamber', { items: { 0: [C, 20] } })
  pick('react-few', 'pressurized_reaction_chamber', { items: { 0: [A, 1] } })
  pick('react-no-gas', 'pressurized_reaction_chamber', { tanks: [LAVA_IN(10_000)] })
  pick('nucleo-few', 'antiprotonic_nucleosynthesizer', { tanks: [gasIn(0, 'hydrogen', 3)] })
  // 出口
  room('separator-left', 'electrolytic_separator', more('electrolytic_separator', gasIn(0, 'hydrogen', 2399)))
  room('separator-right', 'electrolytic_separator', more('electrolytic_separator', gasIn(1, 'oxygen', 2400)))
  room('separator-other', 'electrolytic_separator', more('electrolytic_separator', gasIn(0, 'chlorine', 5)))
  const dump = (left: number, right: number): MkOptions => ({ data: { dumpLeft: nbt.int(left), dumpRight: nbt.int(right) } })
  for (const [l, r] of [[1, 0], [0, 1], [2, 0], [0, 2], [2, 2], [1, 2]] as const) {
    add(`dump-${l}-${r}`, ['MK-FLUX-DUMP'], 'electrolytic_separator', { ...more('electrolytic_separator', gasIn(0, 'hydrogen', 2399), gasIn(1, 'oxygen', 2400)), ...dump(l, r) })
  }
  add('dump-both-excess', ['MK-FLUX-DUMP'], 'electrolytic_separator', { ...more('electrolytic_separator', gasIn(0, 'hydrogen', 2160), gasIn(1, 'oxygen', 2160)), ...dump(1, 1) })
  for (const speed of [6, 8]) add(`dump-fast-${speed}`, ['MK-FLUX-DUMP', 'MK-FLUX-POWER'], 'electrolytic_separator', { ...FLUX_READY.electrolytic_separator, ...dump(2, 2), upgrades: { speed } })
  room('infuser-full', 'chemical_infuser', more('chemical_infuser', gasIn(2, 'ethene', 9998)))
  room('infuser-other', 'chemical_infuser', more('chemical_infuser', gasIn(2, 'oxygen', 1)))
  room('infuser-same', 'chemical_infuser', more('chemical_infuser', gasIn(2, 'ethene', 500)))
  room('rotary-full', 'rotary_condensentrator', { ...more('rotary_condensentrator', gasIn(0, 'antimatter', 9998)), data: { mode: nbt.byte(1) } })
  room('dissolve-other', 'chemical_dissolution_chamber', more('chemical_dissolution_chamber', gasIn(1, 'chlorine', 1)))
  room('dissolve-full', 'chemical_dissolution_chamber', more('chemical_dissolution_chamber', ['slurry', 0, 'mekanism:dirty_iron', 9501]))
  room('dissolve-room', 'chemical_dissolution_chamber', more('chemical_dissolution_chamber', ['slurry', 0, 'mekanism:dirty_iron', 100]))
  room('crystal-full', 'chemical_crystallizer', { items: { 1: ['minecraft:diamond', 64] } })
  room('react-item-full', 'pressurized_reaction_chamber', { items: { 0: [A, 64], 1: ['minecraft:coal', 63] } })
  room('react-gas-full', 'pressurized_reaction_chamber', more('pressurized_reaction_chamber', gasIn(1, 'oxygen', 9971)))
  // 太陽の光で動く機械
  const roof = (id: string, y: number): ((b: MkBuild) => void) => (b) => void b.block([1, y, 0], id)
  add('sun-roof', ['MK-FLUX-SUN'], 'solar_neutron_activator', {}, roof('minecraft:stone', 3))
  add('sun-glass', ['MK-FLUX-SUN'], 'solar_neutron_activator', {}, roof('minecraft:glass', 3))
  for (const control of [1, 2]) add(`sun-redstone-${control}`, ['MK-FLUX-SUN', 'MK-REDSTONE'], 'solar_neutron_activator', { control })
  // たくさん電気をためた合成機
  rigs.push(rig('flux-charged', ['MK-FLUX-CHARGE'], (b) => b.device([0, 0, 0], 'antiprotonic_nucleosynthesizer', { ...FLUX_READY.antiprotonic_nucleosynthesizer, energy: 1e9 })))
  // 電気が来ない
  for (const id of ['chemical_washer', 'chemical_oxidizer']) rigs.push(rig(`flux-dry-${id}`, ['MK-FLUX-POWER'], (b) => b.device([0, 0, 0], id, FLUX_READY[id])))
  return rigs
}

/** 電気を受ける面。機械の向きと、つなぐ面を全部変える */
export function faceRigs(): MkRig[] {
  const rigs: MkRig[] = []
  const at: Readonly<Record<Direction, Vec3>> = { down: [2, 1, 2], up: [2, 3, 2], north: [2, 2, 1], south: [2, 2, 3], west: [1, 2, 2], east: [3, 2, 2] }
  const back: Readonly<Record<Direction, Direction>> = { down: 'up', up: 'down', north: 'south', south: 'north', west: 'east', east: 'west' }
  const reaches = (name: string, rules: readonly string[], id: string, o: MkOptions): void => {
    for (const d of DIRECTIONS) {
      rigs.push(rig(`${name}-${d}`, rules, (b) => source(b, at[d], back[d]).device([2, 2, 2], id, o)))
    }
  }
  const only = (on: Side): MkOptions => ({ sides: Object.fromEntries(SIDES.map((s) => [s, s === on ? 1 : 0])) })
  for (const side of SIDES) reaches(`side-${side}`, ['MK-SIDES'], 'crusher', { ...ready('crusher'), facing: 'east', ...only(side) })
  for (const facing of ['north', 'south', 'west'] as const) reaches(`side-left-${facing}`, ['MK-SIDES'], 'crusher', { ...ready('crusher'), facing, ...only('left') })
  return rigs
}

/** 使う量だけを出す機械。受ける面は、電気が入ったかで比べる */
export function otherRigs(): MkRig[] {
  const rigs: MkRig[] = []
  for (const id of [...Object.keys(OTHER_MACHINES), ...Object.entries(FLUX_MACHINES).flatMap(([k, m]) => (m.power ? [k] : []))]) {
    // 採掘機は 3 × 2 × 3。口は外枠の外側にある
    const far = id === 'digital_miner' ? 2 : 1
    for (const d of DIRECTIONS) {
      const flat = d !== 'up' && d !== 'down'
      const move = (pos: Vec3, n: number): Vec3 => addVec3(pos, directionVector(d).map((v) => v * n) as unknown as Vec3)
      rigs.push(rig(`other-${id}-${d}`, ['MK-OTHER', ...(far === 2 ? ['MK-MINER-PORT'] : [])], (b) => {
        const cable = move([3, 2, 3], flat || d === 'up' ? far : 1)
        b.device([3, 2, 3], id, { facing: 'east' }).cable(cable, 'ultimate')
        // 下は、横から入れる
        if (d === 'down') source(b, [4, 1, 3], 'west')
        else source(b, move(cable, 1), oppositeDirection(d))
      }, { stores: [3, 2, 3] }))
    }
  }
  return rigs
}

/** エネルギーキューブとケーブルの流れ */
export function flowRigs(): MkRig[] {
  const rigs: MkRig[] = []
  const flow = (id: string, rules: readonly string[], to: Vec3, f: (b: MkBuild) => void, more: Partial<MkRig> = {}): void => void rigs.push(rig(id, rules, f, { sink: to, ...more }))
  for (const tier of Object.values(CUBES)) {
    flow(`cube-${tier}`, ['MK-CUBE', 'MK-EJECT'], [1, 0, 0], (b) => source(sink(b, [1, 0, 0]), [0, 0, 0], 'east', {}, tier))
  }
  for (const tier of TIERS) {
    flow(`net-${tier}`, ['MK-CABLE-NET', 'MK-CABLE-RATE'], [3, 0, 0], (b) => source(sink(b, [3, 0, 0]).line([1, 0, 0], 0, 2, tier), [0, 0, 0], 'east'))
  }
  flow('net-mixed', ['MK-CABLE-RATE'], [4, 0, 0], (b) => source(sink(b, [4, 0, 0]).cable([1, 0, 0]).cable([2, 0, 0], 'advanced').cable([3, 0, 0]), [0, 0, 0], 'east'))
  flow('net-two-sources', ['MK-FLOW', 'MK-CABLE-RATE'], [3, 0, 0], (b) => {
    sink(b, [3, 0, 0]).line([1, 0, 0], 0, 2, 'advanced')
    source(source(b, [0, 0, 0], 'east', {}, 'basic'), [1, 0, 1], 'north', {}, 'basic')
  })
  // 枝分かれした線も、網の合計だけが上限
  flow('net-branch', ['MK-CABLE-RATE'], [3, 0, 0], (b) => source(sink(b, [3, 0, 0]).line([1, 0, 0], 0, 2).line([1, 0, 1], 2, 4), [0, 0, 0], 'east'))
  for (const facing of DIRECTIONS) {
    // 前の面だけから出す
    flow(`cube-turn-${facing}`, ['MK-CUBE', 'MK-SIDES'], [1, 1, 0], (b) => source(sink(b, [1, 1, 0]), [0, 1, 0], facing))
  }
  for (const side of SIDES) {
    for (const facing of ['up', 'down', 'south', 'west'] as const) {
      flow(`cube-${side}-${facing}`, ['MK-SIDES', 'MK-CUBE'], [1, 0, 0], (b) => source(sink(b, [1, 0, 0]), [0, 0, 0], facing, { sides: Object.fromEntries(SIDES.map((s) => [s, s === side ? 4 : 1])) }))
    }
  }
  const off: MkOptions = { ejects: false }
  flow('eject-off', ['MK-EJECT'], [1, 0, 0], (b) => source(sink(b, [1, 0, 0]), [0, 0, 0], 'east', off))
  flow('eject-off-cable', ['MK-EJECT', 'MK-PULL'], [2, 0, 0], (b) => source(sink(b, [2, 0, 0]).cable([1, 0, 0]), [0, 0, 0], 'east', off))
  flow('eject-two-faces', ['MK-EJECT'], [1, 0, 0], (b) => {
    sink(b, [1, 0, 0])
    sink(b, [2, 0, 1])
    source(b, [0, 0, 0], 'east', { sides: { front: 4, left: 4 } }, 'basic')
  })
  for (const [name, type] of [['none', 0], ['both', 7], ['output2', 5]] as const) flow(`type-${name}`, ['MK-SIDES'], [1, 0, 0], (b) => source(sink(b, [1, 0, 0]), [0, 0, 0], 'east', { sides: { front: type } }))
  for (const [name, type] of [['none', 0], ['both', 7], ['output', 4], ['input2', 2], ['input3', 3]] as const) flow(`sink-${name}`, ['MK-SIDES'], [1, 0, 0], (b) => source(sink(b, [1, 0, 0], { facing: 'west', sides: { front: type } }), [0, 0, 0], 'east'))
  // 引き出す面は、キューブの自動の搬出と別に取り出す
  for (const [cube, tier] of [['basic', 'basic'], ['elite', 'advanced']] as const) {
    for (const ejects of [true, false]) {
      flow(`pull-${tier}-${ejects}`, ['MK-PULL'], [2, 0, 0], (b) => source(sink(b, [2, 0, 0]).cable([1, 0, 0], tier, { west: PULL }), [0, 0, 0], 'east', { ejects }, cube))
    }
  }
  flow('pull-two', ['MK-PULL'], [1, 0, 2], (b) => source(source(sink(b, [1, 0, 2]).cable([1, 0, 0], 'advanced', { west: PULL }).cable([1, 0, 1], 'advanced', { west: PULL }), [0, 0, 0], 'east', off), [0, 0, 1], 'east', off))
  flow('pull-wrong-face', ['MK-PULL'], [2, 0, 0], (b) => source(sink(b, [2, 0, 0]).cable([1, 0, 0], 'basic', { west: PULL }), [0, 0, 0], 'north'))
  flow('pull-solar', ['MK-PULL', 'MK-GEN-OUT'], [1, 0, 0], (b) => sink(b, [1, 0, 0]).cable([0, 0, 0], 'basic', { up: PULL }).device([0, 1, 0], 'solar_generator'))
  for (const [name, v] of [['push', PUSH], ['pull', PULL], ['none', NONE]] as const) {
    flow(`out-${name}`, ['MK-CABLE-SIDE'], [2, 0, 0], (b) => source(sink(b, [2, 0, 0]).cable([1, 0, 0], 'basic', { east: v }), [0, 0, 0], 'east'))
    flow(`in-${name}`, ['MK-CABLE-SIDE'], [2, 0, 0], (b) => source(sink(b, [2, 0, 0]).cable([1, 0, 0], 'basic', { west: v }), [0, 0, 0], 'east'))
    flow(`joint-${name}`, ['MK-CABLE-SIDE', 'MK-CABLE-NET'], [3, 0, 0], (b) => source(sink(b, [3, 0, 0]).cable([1, 0, 0], 'basic', { east: v }).cable([2, 0, 0]), [0, 0, 0], 'east'))
  }
  for (const on of [false, true]) {
    for (const reacts of [false, true]) {
      flow(`cable-redstone-${reacts}-${on}`, ['MK-CABLE-REDSTONE'], [2, 0, 0], (b) => {
        source(sink(b, [2, 0, 0]).cable([1, 0, 0], 'basic', {}, reacts), [0, 0, 0], 'east')
        if (on) b.block([1, 1, 0], 'minecraft:redstone_block')
      })
    }
    for (const control of [1, 2, 3]) {
      flow(`cube-redstone-${control}-${on}`, ['MK-REDSTONE', 'MK-CUBE'], [1, 0, 0], (b) => {
        source(sink(b, [1, 0, 0]), [0, 0, 0], 'east', { control })
        if (on) b.block([0, 1, 0], 'minecraft:redstone_block')
      })
      flow(`cube-redstone-pull-${control}-${on}`, ['MK-REDSTONE', 'MK-PULL'], [2, 0, 0], (b) => {
        source(sink(b, [2, 0, 0]).cable([1, 0, 0], 'basic', { west: PULL }), [0, 0, 0], 'east', { control })
        if (on) b.block([0, 1, 0], 'minecraft:redstone_block')
      })
    }
  }
  flow('creative-empty', ['MK-CUBE'], [1, 0, 0], (b) => sink(b, [1, 0, 0]).device([0, 0, 0], 'creative_energy_cube', { facing: 'east' }))
  return rigs
}

const BIO: MkOptions = { fluid: ['mekanismgenerators:bioethanol', 20_000] }
const LAVA: MkOptions = { fluid: ['minecraft:lava', 20_000] }

/** 発電機。作った電気を全部キューブに入れる */
export function generatorRigs(): MkRig[] {
  const rigs: MkRig[] = []
  const gen = (name: string, rules: readonly string[], id: string, o: MkOptions, f: (b: MkBuild) => void = () => {}): void => {
    // 発電機は [2, 1, 2]。前（西）か下のキューブで受ける
    const down = id.endsWith('solar_generator') || id === 'wind_generator'
    const to: Vec3 = down ? [2, 0, 2] : [1, 1, 2]
    rigs.push(rig(name, rules, (b) => {
      sink(b, to).device([2, 1, 2], id, { facing: 'west', ...o })
      f(b)
    }, { sink: to }))
  }
  const roof = (b: MkBuild, ps: readonly (readonly [number, number])[], id = 'minecraft:stone', y = 4): void => ps.forEach(([x, z]) => b.block([x, y, z], id))
  gen('solar', ['MK-SOLAR', 'MK-CLIMATE', 'MK-GEN-OUT'], 'solar_generator', {})
  gen('solar-roof', ['MK-SKY'], 'solar_generator', {}, (b) => roof(b, [[2, 2]]))
  gen('solar-glass', ['MK-SKY'], 'solar_generator', {}, (b) => roof(b, [[2, 2]], 'minecraft:glass'))
  gen('solar-roof-beside', ['MK-SKY'], 'solar_generator', {}, (b) => roof(b, [[2, 1]]))
  gen('advanced', ['MK-SOLAR', 'MK-CLIMATE'], 'advanced_solar_generator', {})
  const nine = [1, 2, 3].flatMap((x) => [1, 2, 3].map((z) => [x, z] as const))
  for (const n of [1, 3, 4, 5, 9]) gen(`advanced-roof-${n}`, ['MK-SOLAR', 'MK-SKY'], 'advanced_solar_generator', {}, (b) => roof(b, nine.slice(0, n), 'minecraft:stone', 5))
  gen('wind', ['MK-WIND'], 'wind_generator', {})
  gen('wind-roof', ['MK-WIND', 'MK-SKY'], 'wind_generator', {}, (b) => roof(b, [[2, 2]], 'minecraft:stone', 7))
  rigs.push(rig('wind-high', ['MK-WIND'], (b) => sink(b, [0, 20, 0]).device([0, 21, 0], 'wind_generator').block([0, 0, 0], 'minecraft:stone'), { sink: [0, 20, 0] }))
  gen('bio', ['MK-BIO'], 'bio_generator', BIO)
  gen('bio-empty', ['MK-BIO'], 'bio_generator', {})
  gen('bio-item', ['MK-BIO'], 'bio_generator', { items: { 0: ['mekanism:bio_fuel', 64] } })
  gen('heat', ['MK-HEAT', 'MK-CLIMATE'], 'heat_generator', LAVA)
  gen('heat-few', ['MK-HEAT'], 'heat_generator', { fluid: ['minecraft:lava', 9] })
  gen('heat-coal', ['MK-HEAT'], 'heat_generator', { items: { 0: ['minecraft:coal', 64] } })
  gen('heat-empty', ['MK-HEAT'], 'heat_generator', {})
  const lava = (b: MkBuild, n: number): void => ([[2, 0, 2], [3, 1, 2], [2, 1, 3], [2, 1, 1]] as Vec3[]).slice(0, n).forEach((p) => b.block(p, 'minecraft:lava', { level: '0' }))
  for (const n of [1, 2, 4]) {
    gen(`heat-around-${n}`, ['MK-HEAT'], 'heat_generator', {}, (b) => lava(b, n))
    gen(`heat-both-${n}`, ['MK-HEAT'], 'heat_generator', LAVA, (b) => lava(b, n))
  }
  gen('heat-logged', ['MK-HEAT'], 'heat_generator', { props: { fluid_logged: 'lava' } }, (b) => ([[2, 0, 2], [3, 1, 2], [2, 1, 3], [2, 1, 1]] as Vec3[]).forEach((p) => b.block(p, 'minecraft:glass')))
  gen('heat-logged-beside', ['MK-HEAT'], 'heat_generator', {}, (b) => b.device([3, 1, 2], 'basic_energy_cube', { props: { fluid_logged: 'lava' } }).block([3, 0, 2], 'minecraft:glass').block([4, 1, 2], 'minecraft:glass').block([3, 1, 1], 'minecraft:glass').block([3, 1, 3], 'minecraft:glass'))
  for (const [name, id, o] of [['solar', 'solar_generator', {}], ['bio', 'bio_generator', BIO], ['heat', 'heat_generator', LAVA]] as const) {
    for (const control of [1, 2, 3]) gen(`${name}-redstone-${control}`, ['MK-REDSTONE'], id, { ...o, control }, (b) => void (name === 'heat' && lava(b, 1)))
  }
  // 電気を出す面
  const places: readonly (readonly [Direction, Vec3])[] = [['down', [2, 0, 2]], ['up', [2, 2, 2]], ['north', [2, 1, 1]], ['south', [2, 1, 3]], ['west', [1, 1, 2]], ['east', [3, 1, 2]]]
  for (const [id, o] of [['solar_generator', {}], ['advanced_solar_generator', {}], ['wind_generator', {}], ['bio_generator', BIO], ['heat_generator', LAVA]] as const) {
    for (const [d, to] of places) {
      // 上に置くと空がふさがる
      if (d === 'up' && id.match(/solar|wind/)) continue
      rigs.push(rig(`out-${id}-${d}`, ['MK-GEN-OUT'], (b) => sink(b, to).device([2, 1, 2], id, { facing: 'south', ...o }), { sink: to }))
    }
  }
  // 出す量の上限は、作る量の 2 倍。ためた電気も出る
  for (const [id, o] of [['solar_generator', {}], ['bio_generator', BIO], ['heat_generator', LAVA]] as const) {
    rigs.push(rig(`out-rate-${id}`, ['MK-GEN-OUT'], (b) => sink(b, id === 'solar_generator' ? [1, 0, 1] : [1, 1, 0]).device([1, 1, 1], id, { facing: 'north', energy: 95_000, ...o }), {
      checks: [{ name: '出した電気', terms: [{ k: 1, pos: id === 'solar_generator' ? [1, 0, 1] : [1, 1, 0], path: 'EnergyContainers[0].stored' }], from: 0, to: 1, change: 2 * { solar_generator: 50 * 1.09, bio_generator: 350, heat_generator: 510 }[id] * 40, within: 1 }],
    }))
  }
  // 気体の発電機は、燃やすほど中身が減る。電気の合計と、減る速さを比べる
  for (const [name, gas, each, ticks] of [['hydrogen', 'mekanism:hydrogen', 200, 1], ['ethene', 'mekanism:ethene', 705, 40]] as const) {
    for (const amount of [18_000, 4000]) {
      const left = [amount]
      for (let t = 1; t <= 400; t++) left.push(Math.max(0, left[t - 1]! - Math.min(Math.ceil((256 * Math.ceil(left[t - 1]!)) / 18_000), left[t - 1]! * ticks) / ticks))
      const at: Vec3 = [1, 0, 1]
      // どちらを向いても、電気を受け取れるようにする
      const around: readonly Vec3[] = [[0, 0, 1], [2, 0, 1], [1, 0, 0], [1, 0, 2]]
      const tank = { pos: at, path: 'GasTanks[0].stored.amount' }
      rigs.push(rig(`gas-${name}-${amount}`, ['MK-GAS-BURN'], (b) => around.reduce((x, p) => sink(x, p), b).device(at, 'gas_burning_generator', { facing: 'west', gas: [gas, amount] }), {
        checks: [
          { name: '気体と電気の合計', terms: [{ k: each * ticks, ...tank }, ...around.map((pos) => ({ k: 1, pos, path: 'EnergyContainers[0].stored' })), { k: 1, pos: at, path: 'EnergyContainers[0].stored' }, { k: each, pos: at, path: 'burnTicks' }], from: 0, to: 1, change: 0, within: each * ticks * 2 },
          { name: '気体の減り方', terms: [{ k: 1, ...tank }], from: 0, to: 1, change: left[60]! - left[20]!, within: Math.max(3, (left[20]! - left[60]!) * 0.05) },
        ],
      }))
    }
  }
  return rigs
}

function seeded(seed: number): () => number {
  let s = seed
  return () => {
    s = (s + 0x6d2b79f5) | 0
    let t = Math.imul(s ^ (s >>> 15), 1 | s)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296
  }
}

/** でたらめに並べた網。機械は、始めから電気を満たす */
export function randomRigs(amount: number): MkRig[] {
  return Array.from({ length: amount }, (_, k) => {
    const next = seeded(k + 1)
    const pick = <T>(list: readonly T[]): T => list[Math.floor(next() * list.length)]!
    return rig(`random-${k}`, ['MK-FLOW', 'MK-FLOW-ORDER', 'MK-CABLE-NET', 'MK-CABLE-SIDE'], (b) => {
      b.block([0, 0, 0], 'minecraft:stone')
      for (let y = 1; y <= 2; y++) for (let x = 0; x < 4; x++) for (let z = 0; z < 4; z++) {
        const at: Vec3 = [x, y, z]
        const r = next()
        const facing = pick(['north', 'south', 'west', 'east'] as const)
        if (r < 0.45) b.cable(at, pick(TIERS), Object.fromEntries(DIRECTIONS.map((d) => [d, next() < 0.85 ? 0 : pick([PUSH, PULL, NONE])])))
        else if (r < 0.55) b.device(at, `${pick(TIERS)}_energy_cube`, { facing: pick(DIRECTIONS), ...(next() < 0.4 ? { energy: 2_000_000 } : {}), ejects: next() < 0.8 })
        else if (r < 0.62) b.device(at, 'bio_generator', { facing, ...BIO })
        else if (r < 0.68) b.device(at, 'solar_generator')
        else if (r < 0.9) {
          const id = pick(['crusher', 'enrichment_chamber', 'precision_sawmill', 'basic_crushing_factory', 'advanced_enriching_factory'])
          const { process, lanes } = PROCESS_MACHINES[id]!
          b.device(at, id, { ...ready(id), facing, energy: process === 'sawing' || lanes === null ? 20_000 : 10_000 * lanes, ...(next() < 0.4 ? { sides: Object.fromEntries(SIDES.map((s) => [s, next() < 0.6 ? 1 : 0])) } : {}) })
        }
      }
    }, { full: true })
  })
}

/** 始めから電気を満たした機械 */
const charged = (id: string, o: MkOptions = {}): MkOptions => {
  const { process, lanes } = PROCESS_MACHINES[id]!
  const one = { enriching: 20_000, crushing: 20_000, smelting: 20_000, sawing: 20_000, infusing: 20_000, combining: 40_000, compressing: 80_000, purifying: 80_000, injecting: 160_000 }[process]
  // エネルギーのアップグレードで、ためられる量が増える
  const more = 10 ** ((o.upgrades?.energy ?? 0) / 8)
  return { ...ready(id), energy: Math.floor((lanes === null ? one : (one / 2) * lanes) * more), ...o }
}

/** 実際に使う規模の設計図（docs/verification.md「完了の基準」の条件 4） */
export function plantRigs(): MkRig[] {
  const plant = (id: string, f: (b: MkBuild) => void): MkRig => rig(`plant-${id}`, ['MK-FLOW', 'MK-RUN'], f, { full: true })
  const ground = (b: MkBuild): MkBuild => b.block([0, 0, 0], 'minecraft:stone')
  return [
    // 風力 3 台で、始めの 4 台を動かす
    plant('start', (b) => {
      ground(b).line([0, 1, 2], 0, 10)
      for (const x of [0, 3, 6]) b.device([x, 1, 1], 'wind_generator', { facing: 'south' })
      ;['enrichment_chamber', 'crusher', 'metallurgic_infuser', 'energized_smelter'].forEach((id, i) => b.device([i * 2 + 1, 1, 3], id, charged(id, { facing: 'south' })))
    }),
    // 鉱石を 3 倍にする。電池を発電機と機械の間に置く
    plant('triple', (b) => {
      ground(b).line([0, 1, 1], 0, 6, 'advanced').device([6, 1, 1], 'advanced_energy_cube', { facing: 'east', energy: 8_000_000 }).line([7, 1, 1], 0, 8, 'advanced')
      for (let x = 0; x < 5; x++) b.device([x, 1, 0], 'bio_generator', { facing: 'south', ...BIO })
      ;['purification_chamber', 'crusher', 'enrichment_chamber', 'energized_smelter'].forEach((id, i) => b.device([8 + i * 2, 1, 2], id, charged(id, { facing: 'south', upgrades: { speed: 4 } })))
    }),
    // 工場の列。出す量の大きいキューブから、太いケーブルで分ける
    plant('factories', (b) => {
      source(ground(b).line([1, 1, 1], 0, 11, 'elite'), [0, 1, 1], 'east')
      ;['basic_enriching_factory', 'advanced_crushing_factory', 'elite_smelting_factory', 'ultimate_sawing_factory', 'advanced_combining_factory'].forEach((id, i) => b.device([2 + i * 2, 1, 0], id, charged(id, { upgrades: { speed: 2, energy: 2 } })).device([2 + i * 2, 1, 2], id, charged(id, { facing: 'south' })))
    }),
    // 2 つの建物。片方は発電機が足りない
    plant('short', (b) => {
      ground(b).line([0, 1, 1], 0, 6).line([0, 1, 6], 0, 6)
      for (const x of [0, 2, 4]) b.device([x, 1, 0], 'bio_generator', { facing: 'south', ...BIO })
      for (const x of [0, 2, 4]) b.device([x, 1, 2], 'basic_crushing_factory', charged('basic_crushing_factory', { facing: 'south' }))
      b.device([0, 2, 6], 'solar_generator').device([2, 2, 6], 'solar_generator')
      for (const x of [0, 2, 4]) b.device([x, 1, 7], 'precision_sawmill', charged('precision_sawmill', { facing: 'south' }))
    }),
    // 屋上の発電機から、床下のケーブルを通して、上下の階に分ける
    plant('tower', (b) => {
      ground(b).line([1, 1, 1], 1, 8, 'advanced')
      for (const z of [0, 2]) b.cable([1, 8, z], 'advanced').device([1, 9, z], 'advanced_solar_generator', { facing: 'north' })
      b.device([2, 8, 1], 'heat_generator', { facing: 'west', ...LAVA }).device([0, 8, 1], 'bio_generator', { facing: 'east', ...BIO })
      for (const y of [2, 4]) b.device([0, y, 1], 'osmium_compressor', charged('osmium_compressor', { facing: 'west' })).device([2, y, 1], 'chemical_injection_chamber', charged('chemical_injection_chamber', { facing: 'east', upgrades: { energy: 8 } }))
      b.device([1, 1, 0], 'combiner', charged('combiner'))
    }),
    // 気体と液体の機械の列
    plant('chemistry', (b) => {
      source(ground(b).line([1, 1, 1], 0, 15, 'elite'), [0, 1, 1], 'east')
      Object.entries(FLUX_MACHINES).filter(([, m]) => m.power && m.speed !== 'charge').forEach(([id, m], i) => b.device([2 + i, 1, (i % 2) * 2], id, { facing: i % 2 ? 'south' : 'north', energy: FLUX_ENERGY(m), ...FLUX_READY[id], upgrades: i % 3 ? {} : { speed: 2 } }))
    }),
  ]
}

const FACTORY = FACTORY_PROCESSES.ultimate
/** 気体・液体を使う、jar の全部のレシピ。1 回分の材料だけを入れて、できた物を比べる */
export function fluxRecipeRigs(book: RecipeBook): MkRig[] {
  const idOf = (a: FluxAmount): string => (!a.tag ? a.id : a.kind === 'fluid' ? book.fluidTags?.[a.id]?.[0] ?? a.id : TAGGED[a.id]?.[0] ?? a.id)
  const jobs: { readonly id: string; readonly o: MkOptions }[] = []
  for (const [id, m] of Object.entries(FLUX_MACHINES)) {
    for (const r of book.recipes.filter((x) => x.type === m.recipe)) {
      const want = r.measured?.except
      const among = (from: { items: readonly string[]; tags: readonly string[] }): readonly string[] => [...from.items, ...from.tags.flatMap((t) => book.itemTags[t] ?? [])]
      const out = want ? among(want) : []
      const input = m.slots?.input === undefined ? null : among(r).find((i) => !out.includes(i))
      if (input === undefined) continue
      for (const back of m.twoWay ? [false, true] : [false]) {
        const side = back ? r.flux!.back : r.flux
        if (!side || side.inputs.length + side.outputs.length === 0) continue
        const tanks = side.inputs.map((a, i): MkTank => [a.kind, (back ? m.outputs : m.inputs)[i]!.at[a.kind]!, idOf(a), m.perTick ? 10_000 : a.amount])
        jobs.push({
          id,
          o: {
            ...(input === null ? {} : { items: { [m.slots!.input!]: [input, r.measured!.counts[0]!] } }),
            tanks,
            ...(m.upgrades.length > 0 ? { upgrades: { speed: 7, energy: 8 } } : {}),
            ...(m.speed === 'charge' ? { energy: 1e9 } : {}),
            ...(m.twoWay ? { data: { mode: nbt.byte(back ? 0 : 1) } } : {}),
          },
        })
      }
    }
  }
  const size = FACTORY * 7
  return Array.from({ length: Math.ceil(jobs.length / size) }, (_, k) =>
    rig(`recipes-flux-${k}`, ['MK-FLUX-READ', 'MK-FLUX-PICK'], (b) => jobs.slice(k * size, (k + 1) * size).forEach((j, i) => {
      const [x, z] = [(i % FACTORY) * 3, Math.floor(i / FACTORY) * 2]
      source(b, [x, 0, z], 'east').device([x + 1, 0, z], j.id, j.o)
    }), { once: true }))
}

/** jar の全部のレシピ。満杯の機械で 1 回だけ動かして、できた物を比べる */
export function recipeRigs(book: RecipeBook): MkRig[] {
  const machines = Object.entries(PROCESS_MACHINES).filter(([, m]) => m.lanes === null)
  const jobs: { id: string; o: MkOptions; r: ProcessingRecipe; output: number; second?: number }[] = []
  for (const [id, { process }] of machines) {
    const spec = PROCESSES[process]
    const stack = (r: ProcessingRecipe, i: number): MkItem | null => {
      const from = r.ingredients?.[i] ?? r
      const found = from.items[0] ?? from.tags.flatMap((t) => book.itemTags[t] ?? [])[0]
      const count = r.measured?.counts[i] ?? 1
      return found && !/^(minecraft:(air|.*_potion|potion))$/.test(found) ? [found, count] : null
    }
    const all = book.recipes.filter((r) => r.type === spec.recipe)
    for (const r of all) {
      const input = stack(r, 0)
      const extra = process === 'combining' ? stack(r, 1) : undefined
      if (!input || extra === null) continue
      const chemical = r.measured?.chemical
      const has = (x: ProcessingRecipe, i: number, s: MkItem): boolean => {
        const want = x.ingredients?.[i] ?? x
        return want.items.includes(s[0]) || want.tags.some((t) => book.itemTags[t]?.includes(s[0]))
      }
      const same = all.filter((x) => has(x, 0, input) && (!extra || has(x, 1, extra)) && (!chemical || x.measured?.chemical?.id === chemical.id))
      if (gameRecipeOrder(book, same).recipes[0] !== r) continue
      const gas = chemical?.id
      jobs.push({
        id,
        r,
        output: spec.slots.output,
        ...(spec.slots.secondary === undefined ? {} : { second: spec.slots.secondary }),
        o: {
          items: { [spec.slots.input]: input, ...(extra ? { [spec.slots.extra!]: extra } : {}) },
          energy: 20_000,
          // 気体を 1 回分だけ入れておけるように、使う量を減らす
          upgrades: { energy: 8, gas: 8 },
          ...(spec.tank === 'gas' ? { gas: [gas!, 210] as const } : spec.tank === 'infusion' ? { infusion: [gas!, 900] as const } : {}),
        },
      })
    }
  }
  const size = FACTORY * 7
  return Array.from({ length: Math.ceil(jobs.length / size) }, (_, k) => {
    const list = jobs.slice(k * size, (k + 1) * size).map((j, i) => ({ ...j, pos: [(i % FACTORY) * 2, 0, Math.floor(i / FACTORY) * 2] as Vec3 }))
    return rig(`recipes-${k}`, ['MK-RECIPE-READ', 'MK-RECIPE-PICK'], (b) => list.forEach((j) => b.device(j.pos, j.id, j.o)), {
      once: true,
      checks: list.flatMap(({ pos, r, output, second }) => {
        const main = r.results[0]
        const extra = r.measured?.secondary
        const at = (slot: number, name: string, count: number): MkCheck => ({ name, terms: [{ k: 1, pos, path: `Items[{Slot:${slot}b,Item:{id:"${name.split(' ')[1]!}"}}].Item.Count` }], to: 3, change: count })
        return [...(main ? [at(output, `${r.id} ${main.item}`, main.count)] : []), ...(extra?.chance === 1 && second !== undefined ? [at(second, `${r.id} ${extra.item}`, extra.count)] : [])]
      }),
    })
  })
}
