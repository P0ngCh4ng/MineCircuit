import { describe, expect, it } from 'vitest'
import type { BlockState } from '../../domain/blockState'
import { nbt } from '../../domain/nbt'
import { blueprintFixture, state } from '../../../tests/fixtures/blueprintFixture'
import { readBlueprint } from '../readers/readBlueprint'
import type { FileSink } from '../fileSink'
import { compareBlueprints } from './compareBlueprints'
import { exportBlueprint } from './exportBlueprint'
import { replaceForExport } from './replaceForExport'

const data = nbt.compound({ id: nbt.string('x:old') })
const replace = (s: BlockState) => (s.id.toString() === 'x:old' ? state('x:new', s.properties) : null)
const source = () =>
  blueprintFixture({ size: [3, 1, 1] })
    .place([0, 0, 0], 'x:old', { axis: 'x' }, data)
    .place([1, 0, 0], 'x:keep', {}, nbt.compound({ id: nbt.string('x:keep') }))
    .place([2, 0, 0], 'x:old', { axis: 'z' }, data)
    .toBlueprint()

describe('replaceForExport', () => {
  it('答えたブロックだけを替え、その生データは付けない。元の設計図は変えない', () => {
    const bp = source()
    const { blueprint, replaced } = replaceForExport(bp, replace)
    expect(blueprint.get([0, 0, 0])?.key).toBe('x:new[axis=x]')
    expect(blueprint.get([2, 0, 0])?.key).toBe('x:new[axis=z]')
    expect(blueprint.blockEntityAt([0, 0, 0])).toBeNull()
    expect(blueprint.blockEntityAt([1, 0, 0])).toBe(bp.blockEntityAt([1, 0, 0]))
    expect(replaced).toEqual([{ from: 'x:old', to: 'x:new', count: 2 }])
    expect(compareBlueprints(bp, source())).toEqual([])
  })

  it('替えるものがなければ、同じ設計図を返す', () => {
    const bp = source()
    expect(replaceForExport(bp, () => null)).toEqual({ blueprint: bp, replaced: [] })
    expect(replaceForExport(bp, () => null).blueprint).toBe(bp)
  })

  it('書き出しに渡すと、替えたものがファイルに入り、数を返す', async () => {
    let saved = new Uint8Array()
    const sink: FileSink = {
      save: async (_name, bytes) => {
        saved = new Uint8Array(bytes)
        return 'saved'
      },
    }
    const result = await exportBlueprint(source(), sink, { replace })
    expect(result.replaced).toEqual([{ from: 'x:old', to: 'x:new', count: 2 }])
    const reread = await readBlueprint('a.nbt', saved)
    expect(reread.get([0, 0, 0])?.key).toBe('x:new[axis=x]')
    expect((await exportBlueprint(source(), sink)).replaced).toEqual([])
  })
})
