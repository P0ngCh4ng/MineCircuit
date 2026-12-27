import { describe, expect, it } from 'vitest'
import { blueprintFixture, state } from '../../../tests/fixtures/blueprintFixture'
import { nbt, type RawNbt } from '../../domain/nbt'
import type { QuarterTurns } from '../../domain/blockTransform'
import type { CalcModpack } from '../calcPlugin'
import { BUILTIN_PLUGINS } from '../builtinPlugins'
import { BIG_CANNONS_KINETICS, cbcKineticTable, readCbcImpacts, transformCbcState } from './bigCannonsKinetics'

const EMPTY = blueprintFixture().place([0, 0, 0], 'minecraft:stone').toBlueprint()
const TABLE = cbcKineticTable(EMPTY, null, null)

function block(id: string, props: Record<string, string> = {}, be: RawNbt | null = null) {
  return TABLE.block(state(`createbigcannons:${id}`, props), be, 'saved', [0, 0, 0])
}

const RUNNING = nbt.compound({ Running: nbt.byte(1), Network: nbt.compound({ AddedStress: nbt.float(24) }) })

describe('Create Big Cannons の回るブロック（#362）', () => {
  it('[AD-BC-STRESS] 応力はワールドの設定ファイルの値を使い、なければ内蔵の初期値を使う', async () => {
    const toml = [
      '[kinetics.stressValues.v1.impact]',
      'cannon_loader = 99.0',
      '[kinetics.stressValues.v2.impact]',
      'cannon_loader = 6.0',
      'cannon_drill = "x"',
      'cannon_builder = 7.0',
      '[kinetics.stressValues.v1.impact2]',
      '[kinetics]',
      'maxLoaderLength = 64',
    ].join('\n')
    const pack: CalcModpack = {
      hasNamespace: () => true,
      config: async (p) => (p === 'saves/a/serverconfig/createbigcannons-server.toml' ? toml : null),
      list: async () => ['a/'],
    }
    const table = await BIG_CANNONS_KINETICS.load(pack, EMPTY)
    expect(table.notes).toEqual([])
    const loader = state('createbigcannons:cannon_loader', { facing: 'east' })
    expect(table.block(loader, null, 'saved', [0, 0, 0])?.impact).toMatchObject({ value: 6, source: 'modpack' })
    expect(table.block(state('createbigcannons:cannon_drill', { facing: 'east' }), null, 'saved', [0, 0, 0])?.impact).toMatchObject({ value: 8, source: 'builtin' })
    const none = await BIG_CANNONS_KINETICS.load(null, EMPTY)
    expect(none.notes).toHaveLength(1)
    expect(none.block(loader, null, 'saved', [0, 0, 0])?.impact).toMatchObject({ value: 4, source: 'builtin' })
    expect(cbcKineticTable(EMPTY, new Map([['cannon_loader', 5]]), null).block(loader, null, 'saved', [0, 0, 0])?.impact.value).toBe(5)
    // 古い版の表が後ろにあっても、番号の大きい版を使う
    expect(readCbcImpacts('[kinetics.stressValues.v2.impact]\na = 1.0\n[kinetics.stressValues.v1.impact]\na = 2.0').get('a')).toBe(1)
  })

  it('[AD-BC-AXIS] 装填機などの軸は、facing と axis_along_first で決まる', () => {
    const axis = (facing: string, along: string) => block('steel_sliding_breech', { facing, axis_along_first: along })?.axis
    expect(['east', 'up', 'north'].flatMap((f) => [axis(f, 'true'), axis(f, 'false')])).toEqual(['y', 'z', 'x', 'z', 'x', 'y'])
    expect(block('cannon_builder', { facing: 'east', axis_along_first: 'true' })?.shaftFaces).toEqual(['up', 'down'])
  })

  it('[AD-BC-SCREW] ねじ式の砲尾は、向いた面だけに軸の口がある', () => {
    const b = block('nethersteel_screw_breech', { facing: 'west' })
    expect([b?.axis, b?.shaftFaces, b?.impact.value]).toEqual(['x', ['west'], 40])
  })

  it('[AD-BC-DRILL] 穴を開けているドリルは、生データの Network の AddedStress（足したあとの値）を使う', () => {
    const props = { facing: 'east', axis_along_first: 'true' }
    expect(block('cannon_drill', props)?.impact.value).toBe(8)
    expect(block('cannon_drill', props, nbt.compound({ Network: nbt.compound({ AddedStress: nbt.float(12) }) }))?.impact).toMatchObject({ value: 12, source: 'blueprint' })
    expect(block('cannon_drill', props, nbt.compound({ Network: nbt.compound({ AddedStress: nbt.float(8) }) }))?.impact.source).toBe('builtin')
  })

  it('[AD-BC-MOUNT] 砲台の軸は facing に垂直で、大砲を組み立てているときだけ応力を使う', () => {
    expect(block('cannon_mount', { facing: 'east' })).toMatchObject({ axis: 'z', shaftFaces: ['south', 'north'], impact: { value: 0 }, notes: [] })
    expect(block('cannon_mount', { facing: 'north' })?.axis).toBe('x')
    expect(block('cannon_mount', { facing: 'north' }, RUNNING)?.impact).toMatchObject({ value: 24, source: 'blueprint' })
    const unknown = block('cannon_mount', { facing: 'north' }, nbt.compound({ Running: nbt.byte(1) }))
    expect(unknown?.impact.source).toBe('assumed')
    expect(unknown?.notes).toHaveLength(1)
  })

  it('[AD-BC-YAW] 旋回の台は下の軸で回り、応力は真上の砲台と同じ', () => {
    const bp = blueprintFixture()
      .place([0, 0, 0], 'createbigcannons:yaw_controller')
      .place([0, 1, 0], 'createbigcannons:cannon_mount', { facing: 'north' }, RUNNING)
      .toBlueprint()
    const yaw = state('createbigcannons:yaw_controller')
    expect(cbcKineticTable(bp, null, null).block(yaw, null, 'saved', [0, 0, 0])).toMatchObject({ axis: 'y', shaftFaces: ['down'], impact: { value: 24 } })
    expect(block('yaw_controller')?.impact.value).toBe(0)
  })

  it('回らないブロックと、向きの読めないブロックは null', () => {
    expect(block('steel_cannon_barrel', { facing: 'up' })).toBeNull()
    expect(block('cannon_loader')).toBeNull()
    expect(block('cannon_loader', { facing: 'x' })).toBeNull()
  })

  it('[AD-BC-TRANSFORM] 90° 回すと axis_along_first が入れ替わる。反転と 180° では変わらない', () => {
    const t = (quarterTurns: QuarterTurns, mirror: 'none' | 'x' = 'none') => ({ translate: [0, 0, 0], pivot: [0, 0, 0], quarterTurns, mirror }) as const
    const loader = state('createbigcannons:cannon_loader', { facing: 'east', axis_along_first: 'true' })
    expect(transformCbcState(loader, t(1)).properties).toEqual({ facing: 'south', axis_along_first: 'false' })
    expect(transformCbcState(transformCbcState(loader, t(1)), t(3)).properties).toEqual(loader.properties)
    expect(transformCbcState(loader, t(2)).properties).toEqual({ facing: 'west', axis_along_first: 'true' })
    expect(transformCbcState(loader, t(0, 'x')).properties).toEqual({ facing: 'west', axis_along_first: 'true' })
    expect(transformCbcState(state('createbigcannons:cannon_mount', { facing: 'east' }), t(1)).properties).toEqual({ facing: 'south' })
    // 応力のプラグインが、アドオンの規則に渡す。規則のないアドオンは null（共通の規則で変える）
    const plugin = BUILTIN_PLUGINS[0]!()
    expect(plugin.transformState?.(loader, t(1))?.properties.axis_along_first).toBe('false')
    expect(plugin.transformState?.(state('copycats:copycat_shaft', { axis: 'x' }), t(1))).toBeNull()
  })

  it('[AD-SUPPORTS] Create のブロックがなくても、アドオンのブロックがあれば計算する', () => {
    const plugin = BUILTIN_PLUGINS[0]!()
    expect(plugin.supports(blueprintFixture().place([0, 0, 0], 'createbigcannons:cannon_loader', { facing: 'east' }).toBlueprint(), null)).toBe(true)
    expect(plugin.supports(EMPTY, null)).toBe(false)
  })
})
