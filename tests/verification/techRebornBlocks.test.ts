// TechReborn のブロックの一覧（ゲームに聞いたもの。scripts/gameCheck/blockDump.mjs）と、計算の表を突き合わせる（docs/techreborn.md「対象外」）。
import { describe, expect, it } from 'vitest'
import { CABLE_RATES, CASING_HEAT, FUSION, GENERATORS, MACHINES, SPECIAL_STORAGES, STORAGES, TRANSFORMERS } from '../../src/calc/techreborn/trBlocks'
import catalog from './blocks/techreborn-1.18.2.json'

/** ブロックエンティティを持つが、電気の計算に関わらないブロック → 理由 */
const TANK = '液体の入れ物。電気を使わない'
const STORE = '物の入れ物。電気を使わない'
const OUTSIDE: Readonly<Record<string, string>> = {
  ...Object.fromEntries(['basic', 'advanced', 'industrial', 'quantum', 'creative'].flatMap((t) => [[`${t}_tank_unit`, TANK], [`${t}_storage_unit`, STORE]])),
  crude_storage_unit: STORE,
  storage_buffer: STORE,
  alarm: '音を鳴らす。電気を使わない',
  chunk_loader: 'チャンクを読み込ませる。電気を使わない',
  drain: '上の液体を取り込む。電気を使わない',
  iron_furnace: '燃料で動くかまど。電気を使わない',
  iron_alloy_furnace: '燃料で動く合金のかまど。電気を使わない',
  resin_basin: '樹脂を取る。電気を使わない',
  lsu_storage: 'lapotronic_su が数える。それだけでは電気の口がない',
}

const TABLES = [CABLE_RATES, GENERATORS, TRANSFORMERS, STORAGES, MACHINES, Object.fromEntries([...SPECIAL_STORAGES, FUSION].map((id) => [id, true])), Object.fromEntries(Object.keys(CASING_HEAT).map((id) => [id.replace('techreborn:', ''), true])), OUTSIDE]

describe('TechReborn のブロックの一覧', () => {
  const blocks = Object.entries(catalog.blocks as Record<string, { blockEntityId?: string }>).map(([id, b]) => [id.replace('techreborn:', ''), b] as const)

  it('ブロックエンティティを持つブロックは、計算の表か、関わらないものの一覧のどれか1つだけにある', () => {
    expect(blocks.filter(([id, b]) => b.blockEntityId && TABLES.filter((t) => id in t).length !== 1).map(([id]) => id)).toEqual([])
  })

  it('計算の表と一覧のブロックは、どれもゲームにある', () => {
    const inGame = new Set(blocks.map(([id]) => id))
    expect(TABLES.flatMap((t) => Object.keys(t)).filter((id) => !inGame.has(id))).toEqual([])
  })
})
