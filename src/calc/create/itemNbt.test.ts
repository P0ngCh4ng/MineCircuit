import { describe, expect, it } from 'vitest'
import { nbt } from '../../domain/nbt'
import { resultFilterItem, resultItemNbt } from './itemNbt'

describe('レシピのできる物の NBT（#328）', () => {
  it('[TP-FILTER-ATTRIBUTE] 書いてある NBT をアイテムスタックの tag・components に入れる。なければ NBT の分からない物', () => {
    const tag = { item: 'minecraft:paper', count: 1, chance: 1, nbt: { key: 'tag' as const, snbt: '{Damage:1}' } }
    expect(resultItemNbt(tag)).toEqual({ stack: nbt.compound({ id: nbt.string('minecraft:paper'), tag: nbt.compound({ Damage: nbt.int(1) }) }), key: 'tag|{Damage:1}' })
    // 2回目は読んだものを使う
    expect(resultFilterItem(tag)).toEqual({ id: 'minecraft:paper', stack: resultItemNbt(tag)!.stack })
    const comp = { item: 'minecraft:paper', count: 1, chance: 1, nbt: { key: 'components' as const, snbt: '{"minecraft:damage":1}' } }
    expect(resultItemNbt(comp)?.stack.value.has('components')).toBe(true)
    const plain = { item: 'minecraft:paper', count: 1, chance: 1 }
    expect(resultItemNbt(plain)).toBeNull()
    expect(resultFilterItem(plain)).toEqual({ id: 'minecraft:paper' })
    // 読めない SNBT（保存した結果を書き換えたときだけ）は、書いていないのと同じ
    expect(resultItemNbt({ ...plain, nbt: { key: 'tag', snbt: '{' } })).toBeNull()
  })
})
