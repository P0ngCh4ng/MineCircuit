// AE2 のブロックの一覧（ゲームに聞いたもの。scripts/gameCheck/blockDump.mjs）と、計算の表を突き合わせる（docs/ae2.md「ブロックと部品」）。
import { describe, expect, it } from 'vitest'
import { BLOCK_DEVICES, CABLE_BUS } from '../../src/calc/ae2/ae2Blocks'
import { ONLY_IN } from '../../src/calc/ae2/ae2Blocks'
import old from './blocks/ae2-fabric-1.18.2.json'
import now from './blocks/mods/ae2-15.4.12.json'

/** ブロックエンティティを持つが、ネットワークに関わらないブロック → 理由 */
const OUTSIDE: Readonly<Record<string, string>> = {
  cell_workbench: 'セルの設定をする作業台。ネットワークの節を持たない',
  condenser: '物を消す。ネットワークの節を持たない',
  light_detector: '明かりを赤石の信号にする',
  paint: '塗料の見た目',
  sky_compass: '隕石の方向を示す',
  crank: '手で回して、充電器と刻印機に電力を送る',
  sky_stone_chest: '物の入れ物',
  smooth_sky_stone_chest: '物の入れ物',
  sky_stone_tank: '液体の入れ物',
  debug_chunk_loader: '開発用',
  debug_cube_gen: '開発用',
  debug_energy_gen: '開発用',
  debug_item_gen: '開発用',
  debug_phantom_node: '開発用',
}

/** 片方の版にしかない、関わらないブロック */
const ONLY_OUTSIDE: Readonly<Record<string, string>> = { sky_compass: '11', crank: '15' }

describe.each([['11', old], ['15', now]] as const)('AE2 %s のブロックの一覧', (version, catalog) => {
  const blocks = Object.entries(catalog.blocks as Record<string, { blockEntityId?: string }>).map(([id, b]) => [id.replace('ae2:', ''), b] as const)

  it('ブロックエンティティを持つブロックは、計算の表か、関わらないものの一覧のどちらかにある', () => {
    const known = (id: string): number => [id in BLOCK_DEVICES, id === CABLE_BUS, id in OUTSIDE].filter(Boolean).length
    expect(blocks.filter(([id, b]) => b.blockEntityId && known(id) !== 1).map(([id]) => id)).toEqual([])
  })

  it('計算の表と一覧のブロックは、どれもゲームにある', () => {
    const inGame = new Set(blocks.map(([id]) => id))
    const only = { ...ONLY_IN, ...ONLY_OUTSIDE }
    for (const id of [...Object.keys(BLOCK_DEVICES), CABLE_BUS, ...Object.keys(OUTSIDE)]) expect(inGame.has(id), id).toBe((only[id] ?? version) === version)
  })
})
