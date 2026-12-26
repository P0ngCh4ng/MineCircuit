import { describe, expect, it } from 'vitest'
import { blueprintFixture, state } from '../../../tests/fixtures/blueprintFixture'
import { nbt } from '../../domain/nbt'
import { createBuiltinRegistry } from '../builtinPlugins'
import { runPlugins } from '../pluginRegistry'
import { copycatsKineticBlock } from './copycatsKinetics'

async function rpms(bp: ReturnType<typeof blueprintFixture>): Promise<Record<string, number>> {
  const [create] = await runPlugins(createBuiltinRegistry(), bp.toBlueprint(), null, [])
  if (create?.status !== 'ok') throw new Error('計算できない')
  return Object.fromEntries((create.result.rotations ?? []).map((r) => [r.pos.join(','), r.rpm]))
}

describe('Copycats+ の回るブロック（#362）', () => {
  it('[AD-CC-SHAFT] シャフトは Create のシャフトと同じにつながり、応力を使わない', async () => {
    const bp = blueprintFixture()
      .place([0, 0, 0], 'create:creative_motor', { facing: 'east' }, nbt.compound({ ScrollValue: nbt.int(32) }))
      .place([1, 0, 0], 'copycats:copycat_shaft', { axis: 'x' })
      .place([2, 0, 0], 'create:shaft', { axis: 'x' })
    expect(await rpms(bp)).toEqual({ '0,0,0': 32, '1,0,0': 32, '2,0,0': 32 })
    expect(copycatsKineticBlock(state('copycats:copycat_shaft', { axis: 'x' }))?.impact.value).toBe(0)
  })

  it('[AD-CC-COG] 歯車・大歯車は、Create の歯車とかみ合う', async () => {
    const bp = blueprintFixture()
      .place([0, 0, 0], 'create:creative_motor', { facing: 'up' }, nbt.compound({ ScrollValue: nbt.int(32) }))
      .place([0, 1, 0], 'copycats:copycat_large_cogwheel', { axis: 'y' })
      .place([1, 1, 1], 'create:cogwheel', { axis: 'y' })
      .place([2, 1, 1], 'copycats:copycat_cogwheel', { axis: 'y' })
    expect(await rpms(bp)).toEqual({ '0,0,0': 32, '0,1,0': 32, '1,1,1': -64, '2,1,1': 64 })
  })

  it('回らないブロックと、軸の読めないブロックは null', () => {
    expect(copycatsKineticBlock(state('copycats:copycat_slab', { axis: 'x' }))).toBeNull()
    expect(copycatsKineticBlock(state('copycats:copycat_shaft'))).toBeNull()
    expect(copycatsKineticBlock(state('copycats:copycat_shaft', { axis: 'z' }))?.shaftFaces).toEqual(['south', 'north'])
  })
})
