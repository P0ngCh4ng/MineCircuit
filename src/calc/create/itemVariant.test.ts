import { describe, expect, it } from 'vitest'
import {
  itemLabel,
  parsePotionFluidVariant,
  parsePotionItemVariant,
  parseSeqVariant,
  potionFluidVariant,
  potionItemVariant,
  seqVariant,
  variantName,
} from './itemVariant'

// 通り道の物と液体の、ID のほかの区別（docs/design.md「物と液体の ID のほかの区別」。#308）

describe('物の区別', () => {
  it('組み立て工程の途中の物は、レシピ ID と次の段の番号を持つ', () => {
    const v = seqVariant('create:sequenced_assembly/precision_mechanism', 3)
    expect(v).toBe('seq:create:sequenced_assembly/precision_mechanism:3')
    expect(parseSeqVariant(v)).toEqual({ recipe: 'create:sequenced_assembly/precision_mechanism', step: 3 })
    expect(parseSeqVariant('seq:x:-1')).toBeNull()
    expect(parseSeqVariant('seq:x:a')).toBeNull()
    expect(parseSeqVariant('seq::1')).toBeNull()
    expect(parseSeqVariant('potion:minecraft:water')).toBeNull()
    expect(parseSeqVariant(undefined)).toBeNull()
  })

  it('薬の物は薬の ID、薬の液体は薬の ID と瓶の種類を持つ', () => {
    expect(potionItemVariant('minecraft:swiftness')).toBe('potion:minecraft:swiftness')
    expect(parsePotionItemVariant('potion:minecraft:swiftness')).toBe('minecraft:swiftness')
    expect(parsePotionItemVariant('potion:minecraft:swiftness:splash')).toBeNull()
    expect(parsePotionItemVariant('seq:x:1')).toBeNull()
    const f = potionFluidVariant('minecraft:swiftness', 'splash')
    expect(f).toBe('potion:minecraft:swiftness:splash')
    expect(parsePotionFluidVariant(f)).toEqual({ potion: 'minecraft:swiftness', bottle: 'splash' })
    expect(parsePotionFluidVariant('potion:minecraft:swiftness')).toBeNull()
    expect(parsePotionFluidVariant('potion:swiftness:regular')).toBeNull()
    expect(parsePotionFluidVariant(undefined)).toBeNull()
  })

  it('プローブの名前は、区別がなければ ID だけ、あれば区別の名前を添える', () => {
    expect(itemLabel('minecraft:wheat', undefined)).toBe('minecraft:wheat')
    expect(itemLabel('create:incomplete_precision_mechanism', seqVariant('create:pm', 2))).toBe(
      'create:incomplete_precision_mechanism（create:pm の組み立て 2 段まで済み）',
    )
    expect(variantName(potionItemVariant('minecraft:swiftness'))).toBe('minecraft:swiftness')
    expect(variantName(potionFluidVariant('minecraft:swiftness', 'regular'))).toBe('minecraft:swiftness・飲む瓶')
    expect(variantName(potionFluidVariant('minecraft:swiftness', 'lingering'))).toBe('minecraft:swiftness・残留')
    expect(variantName('other')).toBe('other')
  })
})
