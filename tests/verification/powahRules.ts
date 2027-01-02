// Powah の規則の一覧（docs/powah.md。#494）。rules.ts と同じ形で、rules.test.ts が一緒に調べる。
// 出典のパスは common/src/main/java/owmii/powah/ から。

import type { Rule } from './rules'

/** ソースと照合し、固定のテストがあり、画面なしのサーバーのゲームと合った（docs/powah.md「ゲームと比べる」） */
const compared = (source: string): Rule => ({ doc: 'powah.md', source, stages: ['A', 'B', 'D'] })
/** このアプリが決めた規則 */
const app = (source: string): Rule => ({ doc: 'powah.md', source: `このアプリの決めごと（${source}）`, stages: ['B'] })

const STORAGE = 'lib/block/AbstractEnergyStorage.java'
const REACTOR = 'block/reactor/ReactorTile.java'
const ORB = 'block/energizing/EnergizingOrbTile.java'

export const POWAH_RULES: Readonly<Record<string, Rule>> = {
  'PW-CONFIG': compared('config/v2/PowahConfig.java'),
  'PW-NBT': compared('lib/block/AbstractTileEntity.java・lib/logistics/energy/'),
  'PW-NBT-TURN': app('ゲームは、設計図を回しても面の設定を変えない。回した形が正しくなるように直す'),
  'PW-SIDES': compared('lib/logistics/energy/SideConfig.java・lib/logistics/Transfer.java'),
  'PW-GEN-SIDES': compared('block/solar/・block/energizing/EnergizingRodTile.java・block/ender/EnderGateTile.java'),
  'PW-REDSTONE': compared(`lib/logistics/Redstone.java・${STORAGE}`),
  'PW-PUSH': compared(STORAGE),
  'PW-RECEIVE': compared(STORAGE),
  'PW-CREATIVE': compared('block/energycell/EnergyCellTile.java'),
  'PW-SURVIVE': compared('block/energizing/EnergizingRodBlock.java・block/ender/EnderGateBlock.java'),
  'PW-CABLE-NET': compared('block/cable/CableNet.java'),
  'PW-CABLE-RATE': compared('block/cable/CableTile.java'),
  'PW-CABLE-SIDE': compared('block/cable/CableTile.java'),
  'PW-FLOW': compared(`${STORAGE}・block/cable/CableTile.java`),
  'PW-FILLING': compared(STORAGE),
  'PW-OUTSIDE': app('作る量を計算しない電気の口につながった網は、足りるとみなす'),
  'PW-ENDER': compared('block/ender/AbstractEnderTile.java・block/ender/EnderNetwork.java'),
  'PW-DISCHARGER': compared('block/discharger/EnergyDischargerTile.java'),
  'PW-CHARGER': compared('block/hopper/EnergyHopperTile.java。送信機は人が要るので、受ける量だけを比べた'),
  'PW-FURNATOR': compared('block/furnator/FurnatorTile.java'),
  'PW-MAGMATOR': compared('block/magmator/MagmatorTile.java'),
  'PW-THERMO': compared('block/thermo/ThermoTile.java'),
  'PW-SOLAR': compared('block/solar/SolarTile.java'),
  'PW-SKY': compared('block/solar/SolarTile.java'),
  'PW-REACTOR-MAKE': compared(REACTOR),
  'PW-REACTOR-FUEL': compared(REACTOR),
  'PW-REACTOR-HEAT': compared(REACTOR),
  'PW-REACTOR-COOL': compared(REACTOR),
  'PW-REACTOR-OUT': compared(REACTOR),
  'PW-ROD-LINK': compared('block/energizing/EnergizingRodTile.java・EnergizingOrbBlock.java'),
  'PW-ROD-RATE': compared('block/energizing/EnergizingRodTile.java'),
  'PW-ORB-READ': compared('block/energizing/EnergizingRecipe.java'),
  'PW-ORB-MATCH': compared('block/energizing/EnergizingRecipe.java'),
  'PW-ORB-ENERGY': compared('block/energizing/EnergizingRecipe.java'),
  'PW-ORB-TIME': compared(ORB),
  'PW-PORTS': compared('ForgeCapabilities（blockDump.mjs でゲームに聞いた面と、modBlocks.test.ts で比べる）'),
}
