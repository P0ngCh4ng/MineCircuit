import { describe, expect, it } from 'vitest'
import { state } from '../../../tests/fixtures/blueprintFixture'
import type { MirrorAxis, QuarterTurns } from '../../domain/blockTransform'
import { createBuiltinRegistry } from '../builtinPlugins'
import { transformCopycatState } from './copycatsTransform'

type Props = Record<string, string>
const move = (quarterTurns: QuarterTurns, mirror: MirrorAxis = 'none') => ({ translate: [0, 0, 0], pivot: [0, 0, 0], quarterTurns, mirror }) as const
const go = (id: string, props: Props, quarterTurns: QuarterTurns, mirror: MirrorAxis = 'none'): Props =>
  transformCopycatState(state(`copycats:copycat_${id}`, props), move(quarterTurns, mirror)).properties

const CORNERS = ['northwest', 'northeast', 'southeast', 'southwest']
const byte = (on: string): Props => Object.fromEntries(['top', 'bottom'].flatMap((h) => CORNERS.map((c) => [`${h}_${c}`, String(`${h}_${c}` === on)])))
const panel = (facing: string, on: string): Props => ({
  facing,
  ...Object.fromEntries(['top_left', 'top_right', 'bottom_left', 'bottom_right'].map((k) => [k, String(k === on)])),
})

describe('Copycats+ の回転・反転（AD-CC-TRANSFORM）', () => {
  it('[AD-CC-TRANSFORM] byte は、角の値を行き先の角へ移す', () => {
    expect(go('byte', byte('top_southwest'), 1)).toEqual(byte('top_northwest'))
    expect(go('byte', byte('top_southwest'), 2)).toEqual(byte('top_northeast'))
    expect(go('byte', byte('bottom_southwest'), 0, 'x')).toEqual(byte('bottom_southeast'))
    expect(go('byte', byte('top_southeast'), 1, 'x')).toEqual(byte('top_northwest'))
  })

  it('[AD-CC-TRANSFORM] byte_panel は、上下向きなら角を移し、横向きなら反転でだけ左右が入れ替わる', () => {
    expect(go('byte_panel', panel('down', 'top_right'), 1)).toEqual(panel('down', 'bottom_right'))
    expect(go('byte_panel', panel('up', 'top_right'), 1)).toEqual(panel('up', 'top_left'))
    expect(go('byte_panel', panel('east', 'top_right'), 1)).toEqual(panel('south', 'top_right'))
    expect(go('byte_panel', panel('east', 'bottom_left'), 0, 'x')).toEqual(panel('west', 'bottom_right'))
  })

  it('[AD-CC-TRANSFORM] facing が角を指すブロックは、反転で隣の角へ移る', () => {
    for (const id of ['corner_slice', 'vertical_slice', 'vertical_slope', 'vertical_step']) {
      expect(go(id, { facing: 'east' }, 1)).toEqual({ facing: 'south' })
      expect(go(id, { facing: 'east' }, 0, 'x')).toEqual({ facing: 'north' })
      expect(go(id, { facing: 'south' }, 0, 'x')).toEqual({ facing: 'west' })
    }
    // 向きのない・読めない状態はそのまま
    expect(go('vertical_step', {}, 1)).toEqual({})
    expect(go('vertical_step', { facing: 'up' }, 1)).toEqual({ facing: 'up' })
  })

  it('[AD-CC-TRANSFORM] 半分の段とハーフブロックは、軸の正の側が負の側へ移ると入れ替わる', () => {
    const layers = (axis: string, n: string, p: string): Props => ({ axis, negative_layers: n, positive_layers: p })
    expect(go('half_layer', layers('x', '0', '1'), 1)).toEqual(layers('z', '0', '1'))
    expect(go('half_layer', layers('z', '0', '1'), 1)).toEqual(layers('x', '1', '0'))
    expect(go('half_layer', layers('x', '0', '1'), 0, 'x')).toEqual(layers('x', '1', '0'))
    expect(go('slab', { axis: 'x', type: 'bottom' }, 2)).toEqual({ axis: 'x', type: 'top' })
    expect(go('slab', { axis: 'z', type: 'top' }, 1)).toEqual({ axis: 'x', type: 'bottom' })
    expect(go('slab', { axis: 'x', type: 'double' }, 2)).toEqual({ axis: 'x', type: 'double' })
    expect(go('slab', { axis: 'y', type: 'top' }, 2)).toEqual({ axis: 'y', type: 'top' })
    const upright = (facing: string, n: string, p: string): Props => ({ facing, negative_layers: n, positive_layers: p })
    expect(go('vertical_half_layer', upright('east', '0', '1'), 1)).toEqual(upright('south', '0', '1'))
    expect(go('vertical_half_layer', upright('east', '0', '1'), 0, 'x')).toEqual(upright('west', '1', '0'))
  })

  it('[AD-CC-TRANSFORM] 縦の階段の side と、角の形の上下は、反転で入れ替わる', () => {
    expect(go('vertical_stairs', { facing: 'east', side: 'left' }, 0, 'x')).toEqual({ facing: 'west', side: 'right' })
    expect(go('vertical_stairs', { facing: 'east', side: 'right' }, 1, 'x')).toEqual({ facing: 'north', side: 'left' })
    expect(go('vertical_stairs', { facing: 'east', side: 'left' }, 1)).toEqual({ facing: 'south', side: 'left' })
    const stairs = (facing: string, side: string, shape: string): Props => ({ facing, side, vertical_stair_shape: shape })
    expect(go('vertical_stairs', stairs('south', 'left', 'inner_bottom'), 0, 'x')).toEqual(stairs('south', 'right', 'inner_top'))
    expect(go('vertical_stairs', stairs('south', 'right', 'outer_top'), 0, 'x')).toEqual(stairs('south', 'left', 'outer_bottom'))
    expect(go('vertical_stairs', stairs('south', 'left', 'straight'), 0, 'x')).toEqual(stairs('south', 'right', 'straight'))
    expect(go('vertical_stairs', stairs('south', 'left', 'inner_top'), 1)).toEqual(stairs('west', 'left', 'inner_top'))
  })

  it('[AD-CC-TRANSFORM] ハーフパネルの offset は、横向きで facing と同じ軸なら上下を保つ', () => {
    const half = (facing: string, offset: string): Props => ({ facing, offset })
    expect(go('half_panel', half('down', 'east'), 1)).toEqual(half('down', 'south'))
    expect(go('half_panel', half('north', 'east'), 1)).toEqual(half('east', 'south'))
    expect(go('half_panel', half('north', 'north'), 1)).toEqual(half('east', 'west'))
    expect(go('half_panel', half('north', 'south'), 1)).toEqual(half('east', 'east'))
    expect(go('half_panel', half('east', 'east'), 1)).toEqual(half('south', 'south'))
    expect(go('half_panel', half('east', 'west'), 1)).toEqual(half('south', 'north'))
    expect(go('half_panel', { facing: 'north' }, 1)).toEqual({ facing: 'east' })
  })

  it('[AD-CC-TRANSFORM] ほかのブロックは共通の規則だけで変わり、登録した計算プラグインから使える', () => {
    expect(go('shaft', { axis: 'x' }, 1)).toEqual({ axis: 'z' })
    const side = { facing: 'east', side: 'left' }
    expect(createBuiltinRegistry().transformState(state('copycats:copycat_vertical_stairs', side), move(0, 'x')).properties).toEqual({ facing: 'west', side: 'right' })
  })
})
