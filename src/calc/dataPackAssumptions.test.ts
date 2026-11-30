// データパックの仮定（TP-RECIPE-DATAPACKS。#334）
import { describe, expect, it } from 'vitest'
import { dataPackAssumptions } from './dataPackAssumptions'

describe('dataPackAssumptions', () => {
  it('[TP-RECIPE-DATAPACKS] 選んだワールド・読んだパック・読まなかったパックを仮定に載せる', () => {
    expect(dataPackAssumptions({ world: null, worlds: 0, packs: [], skipped: [] })).toEqual([])
    expect(dataPackAssumptions({ world: null, worlds: 1, packs: [], skipped: [] })).toEqual([
      'データパックを読むワールドを選んでいないので、ワールドのデータパックのレシピ・タグは入っていない',
    ])
    const many = Array.from({ length: 10 }, (_, i) => `file/p${i}`)
    expect(dataPackAssumptions({ world: 'A', worlds: 1, packs: ['file/a', 'file/b'], skipped: many })).toEqual([
      'ワールド「A」のデータパックを読んだ',
      'データパックのレシピ・タグを使った（下から順に）：file/a、file/b',
      '読まなかったデータパック：file/p0、file/p1、file/p2、file/p3、file/p4、file/p5、file/p6、file/p7、ほか 2 件',
    ])
  })
})
