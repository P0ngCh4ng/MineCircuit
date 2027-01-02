// 規則を、間違えたときの影響で2つに分ける（docs/verification.md「完了の基準」の条件 3）。
// - run：動くか止まるか、物の種類と行き先を変える。すべてゲームの値と比べる
// - detail：それを変えない（数値・表示・置く操作だけ）。数を画面に出すものは、比べていなければ「ゲームで未確認」と出す
// ここに書くのは detail だけ。書いていない規則は run になるので、足した規則を分け忘れても、ゲームと比べる側に入る。
// 応力の値・供給の値は、過負荷で止まるかを変えるので detail に入れない。ポンプの量も、ボイラーが動くかを変えるので入れない。

import { ADDON_RULES } from './createAddonRules'
import { CREATE_CONNECTED_RULES } from './createConnectedRules'
import { CA_RULES } from './createAdditionRules'
import { EXTRUDER_RULES } from './extruderRules'
import { CUSTOM_MACHINERY_RULES } from './customMachineryRules'
import { AE2_RULES } from './ae2Rules'
import { ASTRAL_ADDITIONS_RULES } from './astralAdditionsRules'
import { ASTRAL_GENERATORS_RULES } from './astralGeneratorsRules'
import { COBBLEGEN_RULES } from './cobblegenRules'
import { CONTAINER_RULES } from './containerRules'
import { COOKING_FOR_BLOCKHEADS_RULES } from './cookingForBlockheadsRules'
import { VINERY_RULES } from './vineryRules'
import { EXTENDED_DRAWERS_RULES } from './extendedDrawersRules'
import { EXTRACTINATOR_RULES } from './extractinatorRules'
import { FARMERS_DELIGHT_RULES } from './farmersDelightRules'
import { HEPHAESTUS_RULES } from './hephaestusRules'
import { TECH_REBORN_RULES } from './techRebornRules'
import { AD_ASTRA_RULES } from './adAstraRules'
import { YTTR_RULES } from './yttrRules'
import { GREGTECH_RULES } from './gregtechRules'
import { MEKANISM_RULES } from './mekanismRules'
import { INDUSTRIAL_FOREGOING_RULES } from './industrialForegoingRules'
import { POWAH_RULES } from './powahRules'
import { RULES as CREATE_RULES, type Rule } from './rules'

/** すべての規則。Create、Crafts & Additions（#286）、ほかのアドオン（#362）、Custom Machinery（#363）、AE2（#441）、TechReborn（#443）、Astral Generators（#446）、Hephaestus（#449）、Extractinator（#451）、Extended Drawers（#453）、入れ物の Mod（#456）、溶岩が固まる所（#458）、Farmer's Delight（#460）、Astral Additions（#464）、Yttr（#466）、Ad Astra（#468）、Cooking for Blockheads（#470）、Mekanism・Powah・GregTech（#494） */
export const ALL_RULES: Readonly<Record<string, Rule>> = { ...CREATE_RULES, ...CA_RULES, ...ADDON_RULES, ...CREATE_CONNECTED_RULES, ...EXTRUDER_RULES, ...CUSTOM_MACHINERY_RULES, ...AE2_RULES, ...TECH_REBORN_RULES, ...ASTRAL_GENERATORS_RULES, ...HEPHAESTUS_RULES, ...EXTRACTINATOR_RULES, ...EXTENDED_DRAWERS_RULES, ...CONTAINER_RULES, ...COBBLEGEN_RULES, ...FARMERS_DELIGHT_RULES, ...ASTRAL_ADDITIONS_RULES, ...YTTR_RULES, ...AD_ASTRA_RULES, ...COOKING_FOR_BLOCKHEADS_RULES, ...VINERY_RULES, ...MEKANISM_RULES, ...POWAH_RULES, ...INDUSTRIAL_FOREGOING_RULES, ...GREGTECH_RULES }

export type RuleEffect = 'run' | 'detail'

const TIME = '処理の時間・間隔だけを決める'
const AMOUNT = '1分あたりの数・1回の量だけを決める'
const MOTION = '物の動きの表示（位置と時間）だけを決める。行き先は TP-BLOCK-… などの規則が決める'
const HELPER = '置く操作の補助。置いた結果は設計図に見えていて、計算は変えない'

/** 数値・表示の時間だけを決める規則 → 理由。画面に出す数に、比べるまで「ゲームで未確認」の印を付ける */
export const NUMBER_RULES: Readonly<Record<string, string>> = {
  'ST-FACE-OWN-SPEED': 'Create のブロックでは、ブロック自身の回転数の表示だけを決める。面の回転数と応力は変えない',
  'TP-BELT-RATE': AMOUNT,
  'TP-BELT-ENTRY': AMOUNT,
  'TP-LUMP': AMOUNT,
  'TP-TRANSPORT-LIMIT': AMOUNT,
  'TP-ARM-RATE': AMOUNT,
  'TP-FUNNEL-RATE': AMOUNT,
  'TP-CHUTE-RATE': AMOUNT,
  'TP-CHUTE-PASS': AMOUNT,
  'TP-PRESS-TIME': TIME,
  'TP-MIXER-TIME': TIME,
  'TP-MIXER-REFILL': TIME,
  'TP-CRUSHING-OUTLET': TIME,
  'TP-BELT-MACHINE-GAP': TIME,
  'TP-MILLSTONE-TIME': TIME,
  'TP-CRUSHING-TIME': TIME,
  'TP-SAW-TIME': TIME,
  'TP-SAW-PASS': TIME,
  'TP-DEPLOYER-TIME': TIME,
  'TP-RECIPE-TIME-FIELD': TIME,
  'TP-KJS-PROCESSING-TIME': TIME,
  'TP-KJS-TIME': TIME,
  'TP-SAW-BULK': AMOUNT,
  'TP-BASIN-COUNT': AMOUNT,
  'TP-SPOUT-RATE': AMOUNT,
  'TP-ITEM-DRAIN-AMOUNT': AMOUNT,
  'TP-BASIN-FLUID-RATE': AMOUNT,
  'TP-MOTION-THROWN': MOTION,
  'TP-MOTION-FUNNEL-INSERT': MOTION,
  'TP-MOTION-FUNNEL-EXTRACT': MOTION,
  'TP-MOTION-BELT-FUNNEL': MOTION,
  'TP-MOTION-CHUTE': MOTION,
  'TP-MOTION-DEPLOYER-HAND': MOTION,
  'TP-MOTION-ARM': MOTION,
  'TP-MOTION-DEPOT': MOTION,
  'TP-MOTION-BELT-MACHINE': MOTION,
  'TP-MOTION-MILLSTONE': MOTION,
  'TP-MOTION-CRUSHING': MOTION,
  'TP-MOTION-SAW': MOTION,
  'TP-MOTION-BASIN': MOTION,
  'TP-MOTION-CRAFTER': MOTION,
  'CM-TIME': TIME,
  'AE-PW-IDLE': '待機の消費の量だけを決める',
  'AE-PW-CELL': '待機の消費の量だけを決める',
  'AE-PW-CHANNEL': 'チャンネルの分の消費の量だけを決める',
}

/** 数を出さない規則（見た目・置く操作の補助）→ 理由。結果は設計図に見えているので、印は付けない */
export const LOOK_RULES: Readonly<Record<string, string>> = {
  'TF-TANK-WINDOW': 'タンクの窓の見た目だけを決める',
  'TF-GIRDER': '桁の横のつながりの見た目だけを決める',
  'TF-PILLAR': '並べた柱のつながりの見た目だけを決める',
  'TF-TUNNEL-SIDE': 'トンネルの横の出口の見た目だけを決める。物の行き先は、まわりのベルトとトンネルで決まる',
  'TF-WHEEL-EXTENSION': '並んだ大きな水車の、つなぎ目の見た目だけを決める',
  'TF-NBT-DISPLAY-LINK': '表示板に文字を送る先だけを決める。機械は動かさない',
  'PL-HELPER-ORDER': HELPER,
  'PL-HELPER-SMALL': HELPER,
  'PL-HELPER-LARGE': HELPER,
  'PL-HELPER-MIXED': HELPER,
  'PL-HELPER-SKIP': HELPER,
  'PL-BELT-SAME': HELPER,
}

/** detail の規則 → 理由 */
export const DETAIL_RULES: Readonly<Record<string, string>> = { ...NUMBER_RULES, ...LOOK_RULES }

/** このアプリが決めた規則か。ゲームに比べる相手がないので、完了の基準の条件 3 から除く */
export function isAppRule(rule: Rule): boolean {
  return rule.source.startsWith('このアプリ')
}

/** ゲームが決めた規則の影響。このアプリが決めた規則は null */
export function ruleEffect(id: string): RuleEffect | null {
  const rule = ALL_RULES[id]
  if (!rule || isAppRule(rule)) return null
  return id in DETAIL_RULES ? 'detail' : 'run'
}

/** ゲームの値と比べたか（ゲームが保存した値と比べた C か、ゲームで測った D） */
export function comparedWithGame(rule: Rule): boolean {
  return rule.stages.includes('C') || rule.stages.includes('D')
}
