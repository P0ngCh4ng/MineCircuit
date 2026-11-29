import { describe, expect, it } from 'vitest'
import { blueprintFixture } from '../../../tests/fixtures/blueprintFixture'
import type { Vec3 } from '../../domain/vec3'
import { armPointProblem } from './armPoints'

const POS: Vec3 = [1, 0, 1]
/** 6.0 の設計図（1.21.1）と、0.5.1 の設計図（1.18.2）の DataVersion */
const DATA_VERSION_1_21_1 = 3955
const DATA_VERSION_1_18_2 = 2975

/** POS に id（状態 props）を置き、その上に above を置いた設計図で、点の種類 type を調べる */
function problem(
  type: string | null,
  id: string | null,
  props: Record<string, string> = {},
  above: string | null = null,
  dataVersion = DATA_VERSION_1_21_1,
) {
  const fx = blueprintFixture({ size: [3, 2, 3], dataVersion })
  if (id) fx.place(POS, id, props)
  if (above) fx.place([POS[0], POS[1] + 1, POS[2]], above)
  return armPointProblem(fx.toBlueprint(), type, POS)
}

describe('機械アームの点（TP-ARM-POINT）', () => {
  it('[TP-ARM-POINT] 点の種類と、その位置のブロックが合えば使う', () => {
    const ok: [string, string, Record<string, string>?][] = [
      ['basin', 'create:basin'],
      ['belt', 'create:belt', { slope: 'horizontal' }],
      ['belt', 'create:belt', { slope: 'upward' }],
      ['blaze_burner', 'create:blaze_burner'],
      ['chute', 'create:chute'],
      ['chute', 'create:smart_chute'],
      ['crafter', 'create:mechanical_crafter'],
      ['crushing_wheels', 'create:crushing_wheel_controller'],
      ['deployer', 'create:deployer'],
      ['depot', 'create:depot'],
      ['depot', 'create:weighted_ejector'],
      ['depot', 'create:track_station'],
      ['funnel', 'create:andesite_funnel', { extracting: 'false' }],
      ['funnel', 'create:brass_belt_funnel', { shape: 'pulling' }],
      ['millstone', 'create:millstone'],
      ['packager', 'create:packager'],
      ['packager', 'create:repackager'],
      ['saw', 'create:mechanical_saw', { facing: 'up' }],
      ['campfire', 'minecraft:campfire'],
      ['campfire', 'minecraft:soul_campfire'],
      ['composter', 'minecraft:composter'],
      ['jukebox', 'minecraft:jukebox'],
      ['respawn_anchor', 'minecraft:respawn_anchor'],
    ]
    for (const [type, id, props] of ok) expect(problem(`create:${type}`, id, props), `${type} ${id}`).toBeNull()
  })

  it('[TP-ARM-POINT] チェスト・ホッパー・空気、取り出すファンネル、縦・横向き（6.0）やトンネルの下のベルト、上を向かないソーは点にならない', () => {
    const bad: [string, string | null, Record<string, string>?, string?][] = [
      ['depot', 'minecraft:chest'],
      ['depot', 'minecraft:hopper'],
      ['depot', null],
      ['funnel', 'create:andesite_funnel', { extracting: 'true' }],
      ['funnel', 'create:brass_belt_funnel', { shape: 'pushing' }],
      ['funnel', 'create:depot'],
      ['belt', 'create:depot'],
      ['belt', 'create:belt', { slope: 'vertical' }],
      ['belt', 'create:belt', { slope: 'sideways' }],
      ['belt', 'create:belt', { slope: 'horizontal' }, 'create:andesite_tunnel'],
      ['belt', 'create:belt', { slope: 'horizontal' }, 'create:brass_tunnel'],
      ['saw', 'create:mechanical_saw', { facing: 'north' }],
      ['saw', 'create:depot'],
    ]
    for (const [type, id, props, above] of bad) {
      expect(problem(`create:${type}`, id, props, above ?? null), `${type} ${id}`).toBe(
        `機械アームの点の種類 create:${type} に、この位置のブロックが合わないので、ゲームはこの点を使わない。この点を使わないとした`,
      )
    }
    // 0.5.1（1.18.2）は縦・横向きのベルトも点になる（Fabric 0.5.1-f の BeltType.canCreatePoint は向きを見ない）
    expect(problem('create:belt', 'create:belt', { slope: 'vertical' }, null, DATA_VERSION_1_18_2)).toBeNull()
    expect(problem('create:belt', 'create:belt', { slope: 'sideways' }, null, DATA_VERSION_1_18_2)).toBeNull()
    // 上にトンネルでないブロックがあるベルトは点になる
    expect(problem('create:belt', 'create:belt', { slope: 'horizontal' }, 'minecraft:stone')).toBeNull()
  })

  it('[TP-ARM-POINT] 種類がない・知らない種類・設計図の外の点は使わない', () => {
    expect(problem(null, 'create:depot')).toBe('機械アームの点に種類（Type）がないので、ゲームはこの点を使わない。この点を使わないとした')
    expect(problem('other:depot', 'create:depot')).toBe('機械アームの点の種類 other:depot を知らないので、この点を使わないとした')
    expect(problem('create:chest', 'minecraft:chest')).toBe('機械アームの点の種類 create:chest を知らないので、この点を使わないとした')
    const bp = blueprintFixture({ size: [1, 1, 1] }).toBlueprint()
    expect(armPointProblem(bp, 'create:depot', [5, 0, 0])).toBe('機械アームの点が設計図の外にあるので、この点を使わないとした')
  })
})
