// AE2 の比べる処理（scripts/gameCheck/ae2Compare.mjs）が、違いを見落とさないこと。
import { describe, expect, it } from 'vitest'
// @ts-expect-error 型のない .mjs（scripts/ は Node で直に動かす）
import { compareAe2 } from '../../scripts/gameCheck/ae2Compare.mjs'

const node = (x: number, network: number, more = {}) => ({ pos: [x, 0, 0], place: null, outer: false, id: 'interface', network, used: 1, active: true, idle: 1, ...more })
const rig = (nodes: unknown[], networks: unknown[] = [{ channels: [1, 2], channelPower: [0.5, 0.5] }]) => [{ id: 'r', nodes, networks }]
const compare = (rigs: unknown[], lines: string[]) => compareAe2(rigs, lines, (_i: number, p: number[]) => p)
const GRID = 'GRID 0|2|0.5|1.0E-1|CONTROLLER_ONLINE'

describe('AE2 の比べる処理', () => {
  it('全部合えば違いはない。null の値は比べず、数える', () => {
    const r = compare(rig([node(0, 0), node(1, 0, { used: null })]), ['x: NODE 0,0,0|block|false|0|1|true|1', 'x: NODE 1,0,0|block|false|0|7|true|1.0', GRID])
    expect([r.differ, r.open, r.nodes]).toEqual([[], 1, 2])
  })

  it.each([
    ['チャンネル', '0|0|true|1'],
    ['動くか', '0|1|false|1'],
    ['待機の消費', '0|1|true|2'],
    ['読めない', 'missing'],
  ])('%s の違いを出す', (text, values) => {
    expect(compare(rig([node(0, 0)]), [`NODE 0,0,0|block|false|${values}`, GRID]).differ.join()).toContain(text)
  })

  it('行のない節、ネットワークの分かれ方、合計の違いを出す', () => {
    expect(compare(rig([node(0, 0)]), [GRID]).differ.join()).toContain('行がない')
    const line = (x: number, net: number): string => `NODE ${x},0,0|block|false|${net}|1|true|1`
    expect(compare(rig([node(0, 0), node(1, 1)], []), [line(0, 0), line(1, 0)]).differ.join()).toContain('つながるネットワークが違う')
    expect(compare(rig([node(0, 0), node(1, 0)], []), [line(0, 0), line(1, 1)]).differ.join()).toContain('つながるネットワークが違う')
    expect(compare(rig([node(0, 0)]), [line(0, 0), 'GRID 0|3|0.5|0|NO_CONTROLLER']).differ).toEqual([expect.stringContaining('1〜2')])
  })
})
