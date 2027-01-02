// GregTech の試験台の、最後に比べる tick の値（docs/gregtech.md「ゲームと比べる」）。画面なしのサーバーのゲームと合った値を、そのまま書き写した。
import { describe, expect, it } from 'vitest'
import { blastRigs, boxRigs, cableRigs, generatorRigs, heatRigs, itemRigs, machineRigs, outputRigs, pipeRigs, proofRigs, randomRigs, steamRigs, TEST_BOOK, wireRigs } from '../fixtures/gregtech/gtRigs'
import { EARLY_SNAPSHOTS, gregtechChecks, SNAPSHOTS, type GtCheck } from './gregtechExpected'

/** 規則・試験台・値。電池は、始めの量から増えた電気。同じ値が続けば 1 つにまとめ、初めの 12 個だけを書く。確率でできる物は、標準偏差の 5 倍まで多いときの数 */
const VALUES: readonly (readonly [rule: string, rig: string, values: readonly (number | string)[]])[] = [
  ['GT-TIERS', 'box-tier-ulv', [0, 19554]],
  ['GT-TIERS', 'box-tier-hv', [0, 1251456]],
  ['GT-ENERGY-IN', 'idle-lv', [2048]],
  ['GT-ENERGY-IN', 'amps-long', [2004, 8]],
  ['GT-ENERGY-OUT', 'box-out-4', [0, -104288]],
  ['GT-OVERVOLTAGE', 'blast-box', [0, 'minecraft:air']],
  ['GT-OVERVOLTAGE', 'diode-high', [896, 0, 26072]],
  ['GT-TICK-ORDER', 'random-0', [32, 999999782, 0, 3136, 16628, 42, 120000, 80000, 2048, 999999917, 2048, 0]],
  ['GT-CABLE-CONNECT', 'side-closed', [0]],
  ['GT-CABLE-CONNECT', 'side-mixed', [11, 3462]],
  ['GT-CABLE-ROUTE', 'route-near', [31, 5905, 0]],
  ['GT-CABLE-ROUTE', 'route-loop', [22, 10183]],
  ['GT-CABLE-LOSS', 'loss-5', [9, 5499]],
  ['GT-CABLE-LOSS', 'loss-32', [0]],
  ['GT-WIRE-VALUES', 'wire-aluminium_double_wire', [1870, 415813]],
  ['GT-CABLE-HEAT', 'heat-covered', ['gtceu:lv_battery_buffer_16x', 'minecraft:air']],
  ['GT-CABLE-HEAT', 'heat-volts-part', [0, 152, 293, 0, 293, 'gtceu:mv_battery_buffer_16x', 'minecraft:air']],
  ['GT-TRANSFORMER', 'transformer-1a-down', [0, 26072, 0]],
  ['GT-TRANSFORMER', 'transformer-2a-down', [0, 52144, 0]],
  ['GT-DIODE', 'diode-4', [0, 26072]],
  ['GT-HULL', 'hull-mv', [0, 26072]],
  ['GT-CREATIVE', 'creative-sides', [0, 208576, 0, 104288, 0, 208576]],
  ['GT-BUFFER-IN', 'box-in-4', [0, 208576]],
  ['GT-BUFFER-OUT', 'box-front-up', [0, -52144]],
  ['GT-CHARGER', 'charger-more', [0, 417152]],
  ['GT-CHARGER-SLOT', 'slot-give', [658, 1632, 81]],
  ['GT-CHARGER-SLOT', 'slot-fill', [1332, 7232, 81]],
  ['GT-BATTERY-VALUES', 'box-uneven', [4, 1000, 155930]],
  ['GT-GENERATOR', 'gen-combustion-hv', [512, 999996512, 0, 104224]],
  ['GT-GENERATOR', 'gen-slow', [2048, 999999964, 2016, 32]],
  ['GT-FUELS', 'fuel-toluene-combustion', [32, 999999674, 0, 6514]],
  ['GT-RECIPE-RUN', 'oc-ulv-lv', [2040, 32]],
  ['GT-RECIPE-WAIT', 'short-20', [410, 53]],
  ['GT-OVERCLOCK', 'oc-long-lv', [2004, 8]],
  ['GT-OVERCLOCK', 'oc-two-mv', [8040, 81]],
  ['GT-MACERATOR', 'macerator-hv', [32768, 64]],
  ['GT-OUTPUT', 'out-room', [2048, 64, 18]],
  ['GT-SMELTING', 'smelt-hv', [32768, 64]],
  ['GT-RECIPE-PICK', 'lathe-2', [2048, 1, 2]],
  ['GT-RECIPE-PICK', 'mixer-split', [2048, 1]],
  ['GT-SLOTS', 'out-tank', [2048, 8000]],
  ['GT-STACK', 'stack-forge_hammer', [2048, 16]],
  ['GT-BOILER-HEAT', 'boiler-lp_steam_solid_boiler-heat-0', [136.5, 15910.5, 1227]],
  ['GT-BOILER-HEAT', 'boiler-hp_steam_liquid_boiler-cold', [220, 15674.5, 12891]],
  ['GT-BOILER-OUTPUT', 'boiler-hp_steam_solid_boiler-full', [1000, 15674.5, 14325]],
  ['GT-BOILER-OUTPUT', 'boiler-lp_steam_liquid_boiler-dry', [500, 0, 3600]],
  ['GT-BOILER-FUEL', 'boiler-hp_steam_liquid_boiler-heat-250', [521.5, 15674.5, 12234]],
  ['GT-BOILER-SOLAR', 'boiler-hp_steam_solar_boiler-heat-250', [521.5, 15674.5, 14197]],
  ['GT-BOILER-SOLAR', 'boiler-hp_steam_solar_boiler-roof', [118.5, 15674.5, 12304.5]],
  ['GT-BOILER-EXPORT', 'export-lp_steam_solid_boiler-up', [500, 15674.5, 0, 7581, 64]],
  ['GT-BOILER-EXPORT', 'export-lp_steam_solid_boiler-down', [0, 500, 15674.5, 15450, 0]],
  ['GT-STEAM-RUN', 'steam-lp-lv-1000', [10, 0]],
  ['GT-STEAM-RUN', 'steam-hp-two-16000', [40, 3]],
  ['GT-STEAM-VENT', 'vent-lp-stone', [15818, 1]],
  ['GT-STEAM-VENT', 'vent-lp-stone-needs', [16000, 0]],
  ['GT-STEAM-VENT', 'vent-hp-snow', [4352, 64]],
  ['GT-STEAM-SLOTS', 'steam-lp-macerator', [9484, 32]],
  ['GT-PIPE-VALUES', 'pipe-line-tiny-90000', [64000, 24600, 300, 90000]],
  ['GT-PIPE-VALUES', 'size-aluminium_huge_fluid_pipe', [999952000, 48000, 1000000000]],
  ['GT-PIPE-VALUES', 'pipe-channels-nonuple', [235, 150, 10, 235, 0, 630]],
  ['GT-PIPE-CONNECT', 'pipe-side-north', [0, 1500, 0, 1500]],
  ['GT-PIPE-CONNECT', 'pipe-blocked-in-east', [2250, 0, 9000]],
  ['GT-PIPE-CONNECT', 'pipe-blocked-out-east', [1500, 0, 1500]],
  ['GT-PIPE-SPREAD', 'pipe-split-3-1003', [401.5, 31700.5, 401.5, 0, 32503]],
  ['GT-PIPE-SPREAD', 'pipe-loop', [9000, 0, 9000]],
  ['GT-PIPE-FIT', 'proof-bronze-sulfuric_acid', ['minecraft:air']],
  ['GT-PIPE-FIT', 'proof-gold-sulfuric_acid', ['gtceu:gold_huge_fluid_pipe']],
  ['GT-PIPE-FIT', 'proof-wood_drum-oxygen', [0, 1000000000]],
  ['GT-DRUM', 'drum-from-up', [1700, 0, 1700]],
  ['GT-DRUM', 'drum-from-down', [0, 1700]],
  ['GT-GENERATOR-TANK', 'fuel-tank-steam_turbine-mv', [8192, 32000, 999968000]],
  ['GT-GENERATOR-TANK', 'fuel-wrong', [0, 4000, 999996000]],
  ['GT-GENERATOR-TANK', 'fuel-pipe-combustion-hv-37', [352, 0, 1088, 0]],
  ['GT-ITEM-PIPE-VALUES', 'item-priority-3', [0, 5, 0]],
  ['GT-ITEM-ROUTE', 'item-blocked-in-up', [0, 64, 16, 1, 64]],
  ['GT-ITEM-ROUTE', 'item-random-7', [0, 64, 6, 64, 0, 27, 0]],
  ['GT-ITEM-RATE', 'item-rate-tin_small_item_pipe', [0, 384, 0]],
  ['GT-ITEM-RATE', 'item-two-shared', [0, 768, 0]],
  ['GT-ITEM-TWICE', 'item-twice-1-1', [0, 256, 248]],
  ['GT-ITEM-TWICE', 'item-twice-2-1', [0, 256, 240]],
  ['GT-ITEM-STORE', 'into-machine-east-front-0', [0, 10, 0, 64, 16, 1, 64]],
  ['GT-ITEM-STORE', 'into-machine-east-front-1', [0, 74, 64, 16, 1, 0, 64]],
  ['GT-AUTO-OUTPUT', 'exit-running-1', [2048, 0, 32, 0, 64]],
  ['GT-AUTO-OUTPUT', 'exit-fuel-direct', [0, 32, 2071, 0, 6500, 0]],
  ['GT-CHANCE', 'chance-mv-warped_button', [247, 541, 881]],
]

const rigs = new Map([...cableRigs(), ...boxRigs(), ...generatorRigs(), ...machineRigs(), ...outputRigs(), ...heatRigs(), ...blastRigs(), ...wireRigs(), ...steamRigs(), ...pipeRigs(), ...itemRigs(), ...proofRigs(), ...randomRigs(1)].map((r) => [r.id, r]))
/** 電池に始めに入っている電気 */
const HALF = 2 ** 49

function lastValues(id: string): unknown[] {
  const r = rigs.get(id)!
  const checks = gregtechChecks(r, TEST_BOOK, r.early ? EARLY_SNAPSHOTS : SNAPSHOTS)
  const at = (c: GtCheck): unknown => c.at ?? c.to
  const last = Math.max(...checks.map((c) => Number(at(c))))
  const values = checks.filter((c) => at(c) === last).map((c) => c.block ?? c.change ?? c.max)
  return values.map((v) => (typeof v === 'number' && v > HALF / 2 ? v - HALF : v)).filter((v, i, all) => v !== all[i - 1]).slice(0, 12)
}

describe('GregTech の試験台の値', () => {
  for (const [rule, rig, values] of VALUES) it(`[${rule}] ${rig}`, () => expect(lastValues(rig)).toEqual(values))
})
