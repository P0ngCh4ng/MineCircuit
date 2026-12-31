// 液体の缶（docs/create-throughput.md の TP-FLUID-CAN。#462）
import { describe, expect, it } from 'vitest'
import { blueprintFixture } from '../../../tests/fixtures/blueprintFixture'
import { nbt, type NbtCompound } from '../../domain/nbt'
import type { RecipeBook } from '../../io/modpack/recipes'
import { AssumptionLog } from '../assumptionLog'
import { traceItemPaths } from './createItemPath'
import { savedCanFluid } from './fluidCans'
import { itemLabel } from './itemVariant'
import { testFluidFilter } from './smartFluidPipe'
import { canBeFilled, drainedAmount, emptyItem, fillItem, requiredFluidAmount } from './spoutDrain'

const CAN = 'morefluidcans:copper_can'
const LAVA = 'minecraft:lava'
const BOOK: RecipeBook = { recipes: [], scriptsChangeRecipes: false, itemTags: {} }
const stack = (fluid?: string): NbtCompound =>
  nbt.compound({ id: nbt.string(CAN), Count: nbt.byte(1), ...(fluid ? { tag: nbt.compound({ fluid: nbt.string(fluid) }) } : {}) })

/** 東へ進むベルト（x = 0〜2）。真ん中の上にスパウト、端の先にアイテムドレインとデポ。ドレインの液体はポンプが設計図の外へ送る */
function line(fluid: string, droplets: number) {
  const content = nbt.compound({ Variant: nbt.compound({ fluid: nbt.string(fluid) }), Amount: nbt.long(BigInt(droplets)) })
  const fx = blueprintFixture({ size: [5, 3, 2] })
  ;['start', 'middle', 'end'].forEach((part, x) => fx.place([x, 0, 0], 'create:belt', { facing: 'east', slope: 'horizontal', part }))
  fx.place([1, 2, 0], 'create:spout', {}, nbt.compound({ Tanks: nbt.list('compound', [nbt.compound({ TankContent: content })]) }))
    .place([3, 0, 0], 'create:item_drain')
    .place([3, 0, 1], 'create:mechanical_pump', { facing: 'south', waterlogged: 'false' })
    .place([4, 0, 0], 'create:depot')
  const log = new AssumptionLog()
  const speeds: Record<string, number> = { '0,0,0': -32, '1,0,0': -32, '2,0,0': -32, '3,0,1': 256 }
  const result = traceItemPaths(
    [{ id: 'p', pos: [0, 0, 0], pluginId: 'create-stress', kind: 'item-input', params: { rate: 0.1 }, items: { item: CAN } }],
    { bp: fx.toBlueprint(), recipes: BOOK, log, rpmAt: (p) => speeds[p.join(',')] ?? null, bulkPressing: false, bulkCutting: false },
  )
  const at = (pos: string) => result.records.find((r) => r.pos.join(',') === pos)
  return { at, messages: log.list().map((a) => a.message) }
}

describe('液体の缶', () => {
  it('[TP-FLUID-CAN] 空の缶だけに、缶ごとに決まった量を入れる。入った缶だけから、同じ量を抜く', () => {
    for (const [can, droplets] of [['tconstruct:copper_can', 9000], [CAN, 9000], ['morefluidcans:emerald_can', 8100], ['morefluidcans:brick_can', 20250]] as const) {
      const filled = fillItem(can, 'minecraft:flowing_lava', BOOK)!
      expect(requiredFluidAmount(filled, 'droplet')).toBe(droplets)
      expect(requiredFluidAmount(filled, 'mB')).toBeCloseTo(droplets / 81)
      expect(filled.recipe.results).toEqual([{ item: can, count: 1, chance: 1, nbt: { key: 'tag', snbt: `{fluid:"${LAVA}"}` } }])
      expect(filled.resultVariant).toBe(`fluid:${LAVA}`)
      expect(fillItem(can, LAVA, BOOK, undefined, LAVA)).toBeNull()
      expect(canBeFilled(can, null)).toBe(true)
      expect(drainedAmount(emptyItem(can, BOOK, LAVA)!, 'droplet')).toBe(droplets)
      expect(emptyItem(can, BOOK)).toBeNull()
    }
    expect(itemLabel(CAN, `fluid:${LAVA}`)).toBe(`${CAN}（${LAVA} 入り）`)
    expect([savedCanFluid(undefined), savedCanFluid(stack()), savedCanFluid(stack('minecraft:empty')), savedCanFluid(stack(LAVA))]).toEqual([null, null, null, LAVA])
  })

  it('[TP-FLUID-CAN] 薬の液体を入れた缶は、薬の種類が書かれるので、NBT を分からないままにする', () => {
    const p = fillItem(CAN, 'create:potion', BOOK, 'potion:minecraft:swiftness:regular')!
    expect(p.recipe.results).toEqual([{ item: CAN, count: 1, chance: 1 }])
    expect(p.resultVariant).toBe('fluid:create:potion')
  })

  it('[TP-FLUID-CAN] スパウトで液体を入れた缶は、アイテムドレインで空の缶に戻る', () => {
    const { at, messages } = line(LAVA, 81000)
    expect(at('1,2,0')?.recipes[0]?.outputs).toMatchObject([{ item: CAN, variant: `fluid:${LAVA}` }])
    expect(at('3,0,0')?.recipes[0]).toMatchObject({ inputVariant: `fluid:${LAVA}`, outputs: [{ item: CAN }] })
    expect(at('4,0,0')?.sinks).toMatchObject([{ item: CAN, rate: 0.1 }])
    expect(at('4,0,0')?.sinks[0]?.variant).toBeUndefined()
    expect(messages).toContain('スパウトは、缶が来るまでに缶1個分の液体をためているとした。ゲームでは、足りないときに来た缶は、空のまま通る')
  })

  it('[TP-FLUID-CAN] タンクの液体が缶に入る量より少なければ、缶は空のまま止まらずに通る', () => {
    const { at } = line(LAVA, 8919)
    expect(at('1,2,0')?.notes).toContain('タンクの液体（8919）が缶に入る量（9000）より少ないので、缶は空のまま、止まらずに通る')
    expect(at('3,0,0')?.recipes).toEqual([])
    expect(at('4,0,0')?.sinks).toMatchObject([{ item: CAN, rate: 0.1 }])
  })

  it('[TP-FLUID-CAN] スマートな液体の管のフィルターの缶は、入っている液体だけを通す。空の缶は何も通さない', () => {
    expect(testFluidFilter(stack(LAVA), LAVA, undefined, null).pass).toBe(true)
    expect(testFluidFilter(stack(LAVA), 'minecraft:water', undefined, null).pass).toBe(false)
    expect(testFluidFilter(stack(), LAVA, undefined, null).pass).toBe(false)
  })
})
