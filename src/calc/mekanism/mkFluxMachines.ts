// 気体・液体・スラリー・顔料を使う機械の表（docs/mekanism.md「気体と液体の機械」）。

import type { Substance } from '../../io/modpack/recipes'
import type { UpgradeName } from './mkBlocks'
import type { MkKey } from './mkValues'

/** 入れ物。中身の種類 → 生データの並びの `Tank` の番号。種類が 2 つ以上なら、そのうち 1 つだけが入る */
export interface Tank {
  readonly at: Readonly<Partial<Record<Substance, number>>>
  readonly capacity: number
}

export interface FluxMachine {
  readonly recipe: string
  /**
   * 速さ。数なら 1 回の tick。`many` は 1 tick に 2^スピードの個数 回。`recipe` はレシピの時間。
   * `charge` はレシピの時間で、ためた電気が多いほど速い。`sun` は太陽の光で決まる
   */
  readonly speed: number | 'many' | 'recipe' | 'charge' | 'sun'
  /** 枠の番号。extra は、気体になる物 */
  readonly slots?: { readonly input?: number; readonly output?: number; readonly extra?: number }
  readonly inputs: readonly Tank[]
  readonly outputs: readonly Tank[]
  /** 左右のどちらに入れてもよい */
  readonly either?: true
  /** 気体を 1 tick ごとに使う（MK-GAS-USE） */
  readonly perTick?: true
  /** 向きを変えられる（生データの `mode`） */
  readonly twoWay?: true
  /** 出口の中身を捨てる設定の名前 */
  readonly dumps?: readonly string[]
  readonly upgrades: readonly UpgradeName[]
  /** 太陽の光で動く機械は、電気を使わない */
  readonly power?: { readonly usage: MkKey | 'separator'; readonly storage: MkKey }
}

const TWO: readonly UpgradeName[] = ['speed', 'energy']
const K10 = 10_000
const gas = (i: number, capacity = K10): Tank => ({ at: { gas: i }, capacity })
const fluid = (capacity = K10): Tank => ({ at: { fluid: 0 }, capacity })
const slurry = (i: number): Tank => ({ at: { slurry: i }, capacity: K10 })
const pigment = (i: number, capacity: number): Tank => ({ at: { pigment: i }, capacity })

/** 気体・液体を使う機械（MK-FLUX-TANKS） */
export const FLUX_MACHINES: Readonly<Record<string, FluxMachine>> = {
  electrolytic_separator: { recipe: 'mekanism:separating', speed: 'many', inputs: [fluid(24_000)], outputs: [gas(0, 2400), gas(1, 2400)], dumps: ['dumpLeft', 'dumpRight'], upgrades: TWO, power: { usage: 'separator', storage: 'storage.electrolyticSeparator' } },
  chemical_infuser: { recipe: 'mekanism:chemical_infusing', speed: 'many', inputs: [gas(0), gas(1)], outputs: [gas(2)], either: true, upgrades: TWO, power: { usage: 'usage.chemicalInfuser', storage: 'storage.chemicalInfuser' } },
  chemical_washer: { recipe: 'mekanism:washing', speed: 'many', inputs: [fluid(), slurry(0)], outputs: [slurry(1)], upgrades: TWO, power: { usage: 'usage.chemicalWasher', storage: 'storage.chemicalWasher' } },
  rotary_condensentrator: { recipe: 'mekanism:rotary', speed: 'many', inputs: [fluid()], outputs: [gas(0)], twoWay: true, upgrades: TWO, power: { usage: 'usage.rotaryCondensentrator', storage: 'storage.rotaryCondensentrator' } },
  isotopic_centrifuge: { recipe: 'mekanism:centrifuging', speed: 'many', inputs: [gas(0)], outputs: [gas(1)], upgrades: TWO, power: { usage: 'usage.isotopicCentrifuge', storage: 'storage.isotopicCentrifuge' } },
  pigment_mixer: { recipe: 'mekanism:pigment_mixing', speed: 'many', inputs: [pigment(0, 1000), pigment(1, 1000)], outputs: [pigment(2, 2000)], either: true, upgrades: TWO, power: { usage: 'usage.pigmentMixer', storage: 'storage.pigmentMixer' } },
  solar_neutron_activator: { recipe: 'mekanism:activating', speed: 'sun', inputs: [gas(0)], outputs: [gas(1)], upgrades: [] },
  chemical_oxidizer: { recipe: 'mekanism:oxidizing', speed: 100, slots: { input: 0 }, inputs: [], outputs: [gas(0)], upgrades: TWO, power: { usage: 'usage.oxidationChamber', storage: 'storage.oxidationChamber' } },
  pigment_extractor: { recipe: 'mekanism:pigment_extracting', speed: 100, slots: { input: 0 }, inputs: [], outputs: [pigment(0, 20_000)], upgrades: TWO, power: { usage: 'usage.pigmentExtractor', storage: 'storage.pigmentExtractor' } },
  nutritional_liquifier: { recipe: 'mekanism:liquifying', speed: 100, slots: { input: 0 }, inputs: [], outputs: [fluid()], upgrades: TWO, power: { usage: 'usage.nutritionalLiquifier', storage: 'storage.nutritionalLiquifier' } },
  chemical_dissolution_chamber: {
    recipe: 'mekanism:dissolution', speed: 100, slots: { extra: 0, input: 1 }, inputs: [gas(0)], outputs: [{ at: { gas: 1, infusion: 0, pigment: 0, slurry: 0 }, capacity: K10 }], perTick: true,
    upgrades: ['speed', 'energy', 'gas'], power: { usage: 'usage.chemicalDissolutionChamber', storage: 'storage.chemicalDissolutionChamber' },
  },
  chemical_crystallizer: { recipe: 'mekanism:crystallizing', speed: 200, slots: { output: 1 }, inputs: [{ at: { gas: 0, infusion: 0, pigment: 0, slurry: 0 }, capacity: K10 }], outputs: [], upgrades: TWO, power: { usage: 'usage.chemicalCrystallizer', storage: 'storage.chemicalCrystallizer' } },
  painting_machine: { recipe: 'mekanism:painting', speed: 200, slots: { input: 1, output: 2 }, inputs: [pigment(0, 15_000)], outputs: [], upgrades: TWO, power: { usage: 'usage.paintingMachine', storage: 'storage.paintingMachine' } },
  pressurized_reaction_chamber: { recipe: 'mekanism:reaction', speed: 'recipe', slots: { input: 0, output: 1 }, inputs: [fluid(), gas(0)], outputs: [gas(1)], upgrades: TWO, power: { usage: 'usage.pressurizedReactionBase', storage: 'storage.pressurizedReactionBase' } },
  antiprotonic_nucleosynthesizer: { recipe: 'mekanism:nucleosynthesizing', speed: 'charge', slots: { extra: 0, input: 1, output: 2 }, inputs: [gas(0)], outputs: [], upgrades: [], power: { usage: 'usage.antiprotonicNucleosynthesizer', storage: 'storage.antiprotonicNucleosynthesizer' } },
}
