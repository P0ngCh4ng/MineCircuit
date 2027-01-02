// 規則の影響の分け方（ruleEffects.ts）の抜けと、書類の数（docs/verification.md「規則の影響と、比べた数」）を調べる。
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { TEST_RIGS } from '../fixtures/create/testRigs'
import { CREATE_UNVERIFIED } from '../../src/calc/create/createUnverified'
import { CUSTOM_MACHINERY_UNVERIFIED } from '../../src/calc/custommachinery/customMachineryPlugin'
import { ALL_RULES, comparedWithGame, DETAIL_RULES, isAppRule, NUMBER_RULES, ruleEffect } from './ruleEffects'

/** 書類の表の行 → 規則 ID の頭 */
const GROUPS: readonly (readonly [string, RegExp])[] = [
  ['回転と応力（ST）', /^ST-/],
  ['物の流れと処理時間（TP）', /^TP-/],
  ['設計図の回転と反転（TF）', /^TF-/],
  ['置き方（PL）', /^PL-/],
  ['アドオンと Custom Machinery（CA・AD・CM）', /^(CA|AD|CM)-/],
  ['AE2（AE）', /^AE-/],
  ['TechReborn（TR）', /^TR-/],
  ['Astral Generators（AG）', /^AG-/],
  ['Hephaestus（HP）', /^HP-/],
  ['Extractinator（EX）', /^EX-/],
  ['Extended Drawers（ED）', /^ED-/],
  ['入れ物の Mod（CT）', /^CT-/],
  ['溶岩が固まる所（CG）', /^CG-/],
  ["Farmer's Delight（FD）", /^FD-/],
  ['Astral Additions（AA）', /^AA-/],
  ['Yttr（YT）', /^YT-/],
  ['Ad Astra（AS）', /^AS-/],
  ['Cooking for Blockheads（CB）', /^CB-/],
  ['Vinery（VN）', /^VN-/],
  ['Mekanism（MK）', /^MK-/],
  ['Powah（PW）', /^PW-/],
  ['Industrial Foregoing（IF）', /^IF-/],
  ['GregTech（GT）', /^GT-/],
  ['合計', /^/],
]

const inRigs = new Set(TEST_RIGS.flatMap((r) => r.rules))

function row(label: string, pattern: RegExp): string {
  const ids = Object.keys(ALL_RULES).filter((id) => pattern.test(id))
  const run = ids.filter((id) => ruleEffect(id) === 'run')
  const left = run.filter((id) => !comparedWithGame(ALL_RULES[id]!))
  const withRig = left.filter((id) => inRigs.has(id))
  const detail = ids.filter((id) => ruleEffect(id) === 'detail')
  return `| ${label} | ${run.length} | ${run.length - left.length} | ${withRig.length} | ${left.length - withRig.length} | ${detail.length} |`
}

describe('規則の影響', () => {
  it('detail に書いた規則は、どれも一覧にあり、ゲームが決めた規則で、理由がある', () => {
    const wrong = Object.entries(DETAIL_RULES).filter(([id, reason]) => !ALL_RULES[id] || isAppRule(ALL_RULES[id]) || reason.trim() === '')
    expect(wrong.map(([id]) => id)).toEqual([])
  })

  it('アプリが「ゲームで未確認」の印を付ける規則は、まだ比べていない数値の規則と一致する', () => {
    const waiting = Object.keys(NUMBER_RULES).filter((id) => !comparedWithGame(ALL_RULES[id]!))
    expect([...CREATE_UNVERIFIED, ...CUSTOM_MACHINERY_UNVERIFIED].sort()).toEqual(waiting.sort())
  })

  it('書類の表の数が、一覧から数えた数と一致する', () => {
    const doc = readFileSync(join(process.cwd(), 'docs', 'verification.md'), 'utf8').split('\n')
    const expected = GROUPS.map(([label, pattern]) => row(label, pattern))
    expect(GROUPS.map(([label]) => doc.find((l) => l.startsWith(`| ${label} |`)) ?? `${label} の行がない`)).toEqual(expected)
  })
})
