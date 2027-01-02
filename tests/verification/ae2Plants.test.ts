// 実際に使う規模の AE2 の設計図 5 つ（tests/fixtures/ae2/ae2Plants.ts）。期待値は手で数えた。ゲームとの比較は scripts/gameCheck/ae2.mjs。
import { describe, expect, it } from 'vitest'
import { CANNON_MESSAGE, runAe2 } from '../../src/calc/ae2/ae2Plugin'
import { AE2_PLANTS } from '../fixtures/ae2/ae2Plants'
import { Ae2Build } from '../fixtures/ae2/ae2Build'

describe.each(['11', '15'] as const)('AE2 %s の実際に使う規模の設計図', (version) => {
  it.each(AE2_PLANTS.map((p) => [p.title, p] as const))('%s', async (_title, plant) => {
    const b = new Ae2Build(version)
    plant.build(b)
    const r = await runAe2(b.fx.toBlueprint(), { pack: null, ports: [] })
    const text = r.issues.map((i) => i.message).filter((m) => m !== CANNON_MESSAGE[version])
    if (plant.stopped === 0) expect(text).toEqual([])
    else expect(text.join()).toContain('チャンネルが足りず')
    expect(r.summary.filter((s) => s.network).length).toBeGreaterThan(0)
  })
})
