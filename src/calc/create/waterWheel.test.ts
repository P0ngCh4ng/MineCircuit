import { describe, expect, it } from 'vitest'
import { blueprintFixture } from '../../../tests/fixtures/blueprintFixture'
import type { Vec3 } from '../../domain/vec3'
import type { FluidField } from '../fluidFlow'
import type { Axis } from './kineticBlocks'
import { clockwiseAround, structureMaster, waterWheelFlow, waterWheelOffsets, waterWheelSideBarrier } from './waterWheel'

/** 決めたマスだけに流れがある液体（広げる計算を通さない） */
function fakeField(flows: Record<string, Vec3>, simulated = false): FluidField {
  return {
    flow: (pos: Vec3) => flows[pos.join()] ?? [0, 0, 0],
    simulated: () => simulated,
  } as unknown as FluidField
}

const bp = blueprintFixture().size([5, 5, 5]).toBlueprint()
const center: Vec3 = [2, 2, 2]

describe('水車の FlowScore（ST-WATER-WHEEL-FLOW）', () => {
  it('[ST-WATER-WHEEL-FLOW] 見るマスは、小さい水車は軸に垂直な4つ、大きい水車は2つ先の12', () => {
    expect(waterWheelOffsets('y', false).map((o) => o.join())).toEqual(['1,0,0', '-1,0,0', '0,0,1', '0,0,-1'])
    const large = waterWheelOffsets('x', true)
    expect(large).toHaveLength(12)
    expect(large.every((o) => o[0] === 0 && Math.max(Math.abs(o[1]), Math.abs(o[2])) === 2)).toBe(true)
  })

  // 羽の進む向き：中心からマスへの向きを軸のまわりに 90° 回したもの
  const cases: [Axis, Vec3, Vec3][] = [
    ['x', [2, 3, 2], [0, 0, 1]],
    ['y', [3, 2, 2], [0, 0, -1]],
    ['z', [2, 3, 2], [-1, 0, 0]],
  ]
  for (const [axis, cell, motion] of cases) {
    it(`[ST-WATER-WHEEL-FLOW] 軸 ${axis}：${cell.join()} で ${motion.join()} に流れれば +1、逆なら −1`, () => {
      expect(waterWheelFlow(bp, fakeField({ [cell.join()]: motion }), center, axis, false).score).toBe(1)
      const back: Vec3 = [-motion[0], -motion[1], -motion[2]]
      expect(waterWheelFlow(bp, fakeField({ [cell.join()]: back }), center, axis, false).score).toBe(-1)
    })
  }

  it('[ST-WATER-WHEEL-FLOW] 軸の向きの流れは数えず、羽の進む向きと 60° 以上ずれた流れも数えない', () => {
    expect(waterWheelFlow(bp, fakeField({ '2,3,2': [0, 0, 1] }), center, 'z', false).score).toBe(0)
    expect(waterWheelFlow(bp, fakeField({ '2,3,2': [-0.5, 0.87, 0] }), center, 'z', false).score).toBe(0)
    expect(waterWheelFlow(bp, fakeField({ '2,3,2': [-0.6, 0.8, 0] }), center, 'z', false).score).toBe(1)
  })

  it('[ST-WATER-WHEEL-FLOW] 広げる計算で決めた流れを数えたことと、設計図の外を見たことを返す', () => {
    const r = waterWheelFlow(bp, fakeField({ '2,3,2': [-1, 0, 0] }, true), center, 'z', false)
    expect(r).toEqual({ score: 1, outside: false, simulated: true })
    expect(waterWheelFlow(bp, fakeField({}), [0, 0, 0], 'z', false).outside).toBe(true)
  })
})

describe('水車の上の液体（ST-FLUID-SPREAD。WaterWheelFluidSpreadMixin）', () => {
  it('[ST-WATER-WHEEL-LARGE-SPACE] 軸のまわりの時計回り（Direction.getClockWise(Axis)）', () => {
    expect(clockwiseAround('north', 'x')).toBe('down')
    expect(clockwiseAround('up', 'x')).toBe('north')
    expect(clockwiseAround('north', 'y')).toBe('east')
    expect(clockwiseAround('west', 'y')).toBe('north')
    expect(clockwiseAround('up', 'z')).toBe('east')
    expect(clockwiseAround('west', 'z')).toBe('up')
  })

  it('[ST-FLUID-SPREAD] 真下が小さい水車なら、水車の軸（facing の軸）の向きへは広がらない', () => {
    const small = (props: Record<string, string>) =>
      blueprintFixture().size([3, 3, 3]).place([1, 0, 1], 'create:water_wheel', props).toBlueprint()
    const east = small({ facing: 'east' })
    expect(waterWheelSideBarrier(east, [1, 1, 1], 'east')).toBe(true)
    expect(waterWheelSideBarrier(east, [1, 1, 1], 'west')).toBe(true)
    expect(waterWheelSideBarrier(east, [1, 1, 1], 'north')).toBe(false)
    expect(waterWheelSideBarrier(small({}), [1, 1, 1], 'east')).toBe(false)
    // 真下が水車でない・大きな水車の中心のブロックそのものなら止めない
    expect(waterWheelSideBarrier(bp, [1, 1, 1], 'east')).toBe(false)
    const large = blueprintFixture().size([3, 3, 3]).place([1, 0, 1], 'create:large_water_wheel', { axis: 'x' }).toBlueprint()
    expect(waterWheelSideBarrier(large, [1, 1, 1], 'east')).toBe(false)
  })

  it('[ST-FLUID-SPREAD] 真下が大きな水車につながった羽の台なら、その水車の軸の向きへは広がらない', () => {
    // 大きな水車 [1,1,1]（軸 z）。上の羽の台 [1,2,1] は下へ、角の [2,2,1] は西（上の台）へ向く
    const fx = () =>
      blueprintFixture()
        .size([3, 4, 3])
        .place([1, 1, 1], 'create:large_water_wheel', { axis: 'z' })
        .place([1, 2, 1], 'create:water_wheel_structure', { facing: 'down' })
        .place([2, 2, 1], 'create:water_wheel_structure', { facing: 'west' })
    const ok = fx().toBlueprint()
    expect(structureMaster(ok, [2, 2, 1], ok.get([2, 2, 1])!)).toEqual([1, 1, 1])
    for (const from of [[1, 3, 1], [2, 3, 1]] as Vec3[]) {
      expect(waterWheelSideBarrier(ok, from, 'north')).toBe(true)
      expect(waterWheelSideBarrier(ok, from, 'east')).toBe(false)
    }
    // つながっていない羽の台は止めない
    const broken: [Vec3, Record<string, string>][] = [
      [[2, 2, 1], {}],
      [[2, 2, 1], { facing: 'up' }],
      [[1, 2, 1], { facing: 'north' }],
      [[1, 2, 1], {}],
    ]
    for (const [p, props] of broken) {
      const bp2 = fx().place(p, 'create:water_wheel_structure', props).toBlueprint()
      expect(waterWheelSideBarrier(bp2, [2, 3, 1], 'north')).toBe(false)
    }
    // 向く先の水車の軸が、台の向きの軸と同じならつながらない
    const sameAxis = blueprintFixture()
      .size([3, 4, 3])
      .place([1, 1, 1], 'create:large_water_wheel', { axis: 'y' })
      .place([1, 2, 1], 'create:water_wheel_structure', { facing: 'down' })
      .toBlueprint()
    expect(waterWheelSideBarrier(sameAxis, [1, 3, 1], 'north')).toBe(false)
  })
})
