import { describe, expect, it } from 'vitest'
import { nbt } from '../../../src/domain/nbt'
import { forgeFluids } from './forgeFluids'
import { tankData } from './conditionRigs/boilerFlow'

describe('試験台の液体を、1.20.1 の Forge の形に直す（#494）', () => {
  it('Variant と Fluid を、FluidName・Tag・Amount（mB）にする。液体でない所は変えない', () => {
    const lava = nbt.compound({ FluidName: nbt.string('minecraft:lava'), Amount: nbt.int(8000) })
    const tank = (content: typeof lava) => nbt.compound({ id: nbt.string('create:fluid_tank'), Size: nbt.int(1), Height: nbt.int(1), TankContent: content })
    expect(forgeFluids(tankData('create:fluid_tank', 'minecraft:lava', undefined, 'x:other'))).toEqual(tank(lava))
    const potion = nbt.compound({
      FluidName: nbt.string('create:potion'),
      Tag: nbt.compound({ Potion: nbt.string('minecraft:swiftness'), Bottle: nbt.string('REGULAR') }),
      Amount: nbt.int(8000),
    })
    expect(forgeFluids(nbt.compound({ Tanks: nbt.list('compound', [tankData('create:fluid_tank', 'create:potion', 'minecraft:swiftness')]) }))).toEqual(
      nbt.compound({ Tanks: nbt.list('compound', [tank(potion)]) }),
    )
  })
})
