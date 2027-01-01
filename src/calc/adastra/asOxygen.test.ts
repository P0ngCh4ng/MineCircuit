import { describe, expect, it } from 'vitest'
import { blueprintFixture, state, type BlueprintFixture } from '../../../tests/fixtures/blueprintFixture'
import { adAstraRigs } from '../../../tests/fixtures/adastra/asRigs'
import game from '../../../tests/verification/blocks/ad_astra-oxygen-1.18.2.json'
import { fillOxygen, oxygenShape } from './asOxygen'

describe('酸素の通り方', () => {
  it.each(['open', 'edge', 'wall'] as const)('[AS-OXYGEN-BLOCKS] ゲームに聞いた形と合う（%s）', (shape) => {
    expect(game[shape].filter((id) => oxygenShape(state(id)) !== shape)).toEqual([])
  })

  it('[AS-OXYGEN-BLOCKS] 状態で変わるブロック', () => {
    expect(
      ['stone_slab[type=double]', 'stone_slab[type=top]', 'piston[extended=true]', 'sticky_piston[extended=false]', 'oak_door[open=true]', 'oak_door[open=false]', 'oak_trapdoor[open=true]'].map((s) => oxygenShape(state(`minecraft:${s}`))),
    ).toEqual(['wall', 'edge', 'edge', 'wall', 'open', 'edge', 'open'])
    expect(oxygenShape(state('ad_astra:airlock[open=false]'))).toBe('edge')
    expect([oxygenShape(null), oxygenShape(state('create:shaft'))]).toEqual(['open', 'unknown'])
  })
})

describe('酸素の広がり', () => {
  const at = (id: string): BlueprintFixture => adAstraRigs().find((r) => r.id === id)!.build
  it('[AS-OXYGEN-FILL] 部屋の広さ、漏れ、上限', () => {
    expect(fillOxygen(at('air-room').toBlueprint(), [1, 1, 1], 2000)).toEqual({ count: 124, leaks: false, capped: false, assumed: [] })
    expect(fillOxygen(at('air-room').toBlueprint(), [1, 1, 1], 100)).toMatchObject({ count: 100, leaks: false, capped: true })
    expect(fillOxygen(at('air-leak').toBlueprint(), [1, 1, 1], 2000)).toMatchObject({ count: 2000, leaks: true })
    const wall = (id: string) => fillOxygen(at(`wall-${id}`).toBlueprint(), [1, 1, 1], 2000).count
    expect(['stone', 'glass', 'vent', 'packed-ice', 'slab', 'stairs', 'pane', 'trapdoor', 'ice', 'bars', 'trapdoor-open'].map(wall)).toEqual([49, 49, 49, 49, 74, 74, 74, 74, 74, 124, 124])
    expect(fillOxygen(blueprintFixture().place([0, 0, 0], 'ad_astra:oxygen_distributor').place([0, 1, 0], 'create:shaft').toBlueprint(), [0, 0, 0], 2000)).toMatchObject({ count: 0, assumed: ['create:shaft'] })
  })
})
