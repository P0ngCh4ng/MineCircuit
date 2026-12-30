import { describe, expect, it } from 'vitest'
import { blueprintFixture, state, type BlueprintFixture } from '../../../tests/fixtures/blueprintFixture'
import { BlockVolume } from '../../domain/blockVolume'
import { Blueprint } from '../../domain/blueprint'
import type { Vec3 } from '../../domain/vec3'
import { AssumptionLog } from '../assumptionLog'
import { BELT_OUTSIDE_NOTE, BROKEN_BELT_MESSAGE, beltChains, beltSegment } from './beltChain'

const belt = (facing: string, part: string, slope = 'horizontal') => state('create:belt', { facing, slope, part })

function run(fx: BlueprintFixture | Blueprint) {
  const log = new AssumptionLog()
  const bp = fx instanceof Blueprint ? fx : fx.toBlueprint()
  const chains = beltChains(bp, log)
  return { chains, log: log.list().map((a) => a.message) }
}

const broken = (r: ReturnType<typeof run>, pos: Vec3) => r.chains.isBroken(pos)

describe('ベルトの並び（ST-LINK-BELT-CHAIN）', () => {
  it('[ST-LINK-BELT] 前の区間の位置は、次の区間の位置の逆（BeltBlock.nextSegmentPosition の forward=false）', () => {
    const back = (facing: string, slope: string) => beltSegment([5, 5, 5], belt(facing, 'middle', slope), false)
    expect(back('east', 'horizontal')).toEqual([4, 5, 5])
    expect(back('north', 'upward')).toEqual([5, 4, 6])
    expect(back('south', 'downward')).toEqual([5, 6, 4])
    expect(back('east', 'vertical')).toEqual([5, 4, 5])
    expect(back('west', 'vertical')).toEqual([5, 6, 5])
    expect(back('up', 'horizontal')).toBeNull()
  })

  it('[ST-LINK-BELT-CHAIN] start から end まで続くベルトは壊れない', () => {
    const r = run(
      blueprintFixture()
        .place([0, 0, 0], belt('east', 'start'))
        .place([1, 0, 0], belt('east', 'middle'))
        .place([2, 0, 0], belt('east', 'end')),
    )
    expect(r.chains.chains).toEqual([
      [
        [0, 0, 0],
        [1, 0, 0],
        [2, 0, 0],
      ],
    ])
    expect(r.chains.issues).toEqual([])
    expect(r.log).toEqual([])
  })

  it('[ST-LINK-BELT-CHAIN] 1区間だけのベルトは壊れる', () => {
    const r = run(blueprintFixture().place([0, 0, 0], belt('east', 'start')))
    expect(r.chains.chains).toEqual([])
    expect(r.chains.issues).toEqual([{ pos: [0, 0, 0], message: BROKEN_BELT_MESSAGE, positions: [[0, 0, 0]] }])
  })

  it('[ST-LINK-BELT-CHAIN] end に届かなくても、start から2区間以上続けば壊れない。続きが設計図の外なら空気とみなして仮定に載せる', () => {
    const r = run(
      blueprintFixture({ size: [2, 1, 1] })
        .place([0, 0, 0], belt('east', 'start'))
        .place([1, 0, 0], belt('east', 'middle')),
    )
    expect(r.chains.chains).toHaveLength(1)
    expect(r.chains.issues).toEqual([])
    expect(r.log).toEqual([BELT_OUTSIDE_NOTE])
  })

  it('[ST-LINK-BELT-CHAIN] start に戻れない区間は壊れ、前と次の区間も壊れる。切れた手前の並びは残る', () => {
    const r = run(
      blueprintFixture({ size: [5, 1, 1] })
        .place([0, 0, 0], belt('east', 'start'))
        .place([1, 0, 0], belt('east', 'middle'))
        .place([3, 0, 0], belt('east', 'middle'))
        .place([4, 0, 0], belt('east', 'end')),
    )
    expect(r.chains.chains).toEqual([
      [
        [0, 0, 0],
        [1, 0, 0],
      ],
    ])
    expect(broken(r, [0, 0, 0])).toBe(false)
    expect(broken(r, [3, 0, 0])).toBe(true)
    expect(broken(r, [4, 0, 0])).toBe(true)
    expect(r.chains.issues).toHaveLength(1)
    expect(r.chains.issues[0]!.positions).toHaveLength(2)
  })

  it('[ST-LINK-BELT-CHAIN] 前へ戻ると輪になる区間は、start に届かないので壊れる', () => {
    // 西を向く区間の前は東、東を向く区間の前は西。互いに前の区間になる
    const r = run(
      blueprintFixture({ size: [2, 1, 1] })
        .place([0, 0, 0], belt('west', 'middle'))
        .place([1, 0, 0], belt('east', 'middle')),
    )
    expect(broken(r, [0, 0, 0])).toBe(true)
    expect(broken(r, [1, 0, 0])).toBe(true)
    expect(r.chains.issues).toHaveLength(1)
  })

  it('[ST-LINK-BELT-CHAIN] 2つの区間から同じ区間をたどっても、壊れるのは1回だけ', () => {
    // 輪の途中の区間は、前からも次からもたどられる
    const cells: Vec3[] = [
      [0, 0, 0],
      [1, 0, 0],
      [1, 1, 0],
      [1, 2, 0],
      [2, 1, 0],
    ]
    const r = run(
      blueprintFixture({ size: [3, 3, 1] })
        .place(cells[0]!, belt('east', 'middle', 'upward'))
        .place(cells[1]!, belt('east', 'middle', 'downward'))
        .place(cells[2]!, belt('east', 'pulley', 'vertical'))
        .place(cells[3]!, belt('west', 'middle', 'upward'))
        .place(cells[4]!, belt('west', 'middle', 'downward')),
    )
    expect(r.chains.issues).toHaveLength(1)
    const positions = r.chains.issues[0]!.positions!
    expect(positions).toHaveLength(cells.length)
    expect(positions).toEqual(expect.arrayContaining(cells))
  })

  it('[ST-LINK-BELT-CHAIN] 次へ進んで start に戻る並びは、輪のまま組み立つ。start を先に調べれば壊れない', () => {
    const r = run(
      blueprintFixture({ size: [3, 1, 1] })
        .place([0, 0, 0], belt('east', 'start'))
        .place([1, 0, 0], belt('west', 'middle')),
    )
    expect(r.chains.chains).toEqual([
      [
        [0, 0, 0],
        [1, 0, 0],
      ],
    ])
    expect(r.chains.issues).toEqual([])
  })

  it('[ST-LINK-BELT-CHAIN] 巻き込まれて壊れた区間は、軸の口があればシャフトになる。先に壊れた区間と途中の区間は残らない', () => {
    const r = run(
      blueprintFixture({ size: [6, 2, 1] })
        .place([1, 0, 0], belt('east', 'middle'))
        .place([2, 0, 0], belt('east', 'pulley'))
        .place([3, 0, 0], belt('east', 'end'))
        .place([5, 0, 0], belt('north', 'middle', 'vertical'))
        .place([5, 1, 0], belt('north', 'end', 'sideways')),
    )
    expect(r.chains.shaftAt([1, 0, 0])).toBeNull()
    expect(r.chains.shaftAt([2, 0, 0])).toMatchObject({ properties: { axis: 'z', waterlogged: 'false' } })
    expect(r.chains.shaftAt([3, 0, 0])?.properties.axis).toBe('z')
    expect(r.chains.shaftAt([5, 0, 0])).toBeNull()
  })

  it('[ST-LINK-BELT-CHAIN] 残るシャフトの軸は、横倒しのベルトなら縦、南北に進むベルトなら東西', () => {
    const r = run(
      blueprintFixture({ size: [4, 1, 3] })
        .place([0, 0, 0], belt('south', 'middle', 'sideways'))
        .place([0, 0, 1], belt('south', 'end', 'sideways'))
        .place([2, 0, 0], belt('south', 'middle'))
        .place([2, 0, 1], belt('south', 'end')),
    )
    expect(r.chains.shaftAt([0, 0, 1])?.properties.axis).toBe('y')
    expect(r.chains.shaftAt([2, 0, 1])?.properties.axis).toBe('x')
  })

  it('[ST-LINK-BELT-CHAIN] 先頭の区間が1区間だけで壊れたら、残った区間をもう一度調べて壊す', () => {
    const r = run(
      blueprintFixture({ size: [3, 1, 1] })
        .place([0, 0, 0], belt('west', 'pulley'))
        .place([1, 0, 0], belt('east', 'start')),
    )
    expect(broken(r, [0, 0, 0])).toBe(true)
    expect(broken(r, [1, 0, 0])).toBe(true)
    expect(r.chains.shaftAt([0, 0, 0])).toBeNull()
  })

  it('[ST-LINK-BELT-CHAIN] 向き（facing）のないベルトは並びにならず、壊れる。前の区間が設計図の外なら仮定に載せる', () => {
    const r = run(
      blueprintFixture({ size: [3, 1, 2] })
        .place([0, 0, 0], state('create:belt', { slope: 'horizontal', part: 'start' }))
        .place([2, 0, 0], state('create:belt', { slope: 'horizontal', part: 'middle' }))
        .place([0, 0, 1], belt('east', 'end')),
    )
    expect(broken(r, [0, 0, 0])).toBe(true)
    expect(broken(r, [2, 0, 0])).toBe(true)
    expect(broken(r, [0, 0, 1])).toBe(true)
    expect(r.chains.issues).toHaveLength(3)
    expect(r.log).toEqual([BELT_OUTSIDE_NOTE])
  })

  it('[ST-LINK-BELT-CHAIN] リージョンが重なる位置は、先のリージョンのブロックで調べる', () => {
    const a = new BlockVolume({ name: 'a', size: [2, 1, 1], palette: [belt('east', 'start'), belt('east', 'end')], cells: Int32Array.of(0, 1) })
    const b = new BlockVolume({ name: 'b', size: [1, 1, 1], offset: [1, 0, 0], palette: [belt('east', 'start')], cells: Int32Array.of(0) })
    const r = run(new Blueprint('two', 'litematic', 0, [a, b]))
    expect(r.chains.chains).toHaveLength(1)
    expect(r.chains.issues).toEqual([])
  })
})
