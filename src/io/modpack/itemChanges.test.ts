import { describe, expect, it } from 'vitest'
import { changesFoods, durabilityItems, itemChanges } from './itemChanges'

describe('Mod とスクリプトが変えた物の決まり（#494）', () => {
  const compost = (minecraft: string | null, mods: string[], toml?: string) => itemChanges(minecraft, new Set(mods), toml === undefined ? {} : { 'config/quark-common.toml': toml }, [])?.compost
  const toxins = (on: boolean) => `[categories]\n"tweaks" = true\n[tweaks]\n"Utility Recipes" = true\n[tweaks.utility_recipes]\n"Compostable Toxins" = ${on}\n`

  it('[TP-COMPOSTER-MODS] 1.20.1 の Immersive Weathering と、Quark の設定で変わる', () => {
    expect(compost('1.20.1', ['immersive_weathering'])).toEqual({ 'minecraft:hanging_roots': null })
    const both = { 'minecraft:poisonous_potato': 0.85, 'minecraft:rotten_flesh': 0.3 }
    expect(compost('1.20.1', ['quark'])).toEqual(both)
    expect(compost('1.20.1', ['quark'], toxins(true))).toEqual(both)
    expect(compost('1.20.1', ['quark'], toxins(false))).toBeUndefined()
    expect(compost('1.18.2', ['quark', 'immersive_weathering'])).toBeUndefined()
    expect(itemChanges('1.20.1', new Set(), {}, ['a:b'])).toEqual({ compost: {}, durability: ['a:b'], foods: false })
    expect(itemChanges('1.20.1', new Set(), {}, [], true)).toEqual({ compost: {}, durability: [], foods: true })
  })

  it('[TP-ITEM-DURABILITY] 最大の耐久を変えるスクリプトにある物の ID', () => {
    expect(durabilityItems(`const a = ["minecraft:iron_axe", 'a:b', 'a:b']; ItemEvents.modification(e => a.forEach(t => e.modify(t, i => { i.maxDamage = 1 })))`)).toEqual(['minecraft:iron_axe', 'a:b'])
    expect(durabilityItems(`e.create('a:b').maxDamage(16)`)).toEqual([])
  })

  it('[MK-FOOD-SCRIPT] 食べ物の栄養の値を変えるスクリプト', () => {
    expect(changesFoods('food.nutrition = Math.round(food.nutrition * 0.5)')).toBe(true)
    expect(changesFoods('item.foodProperties = f => f.hunger(2)')).toBe(true)
    expect(changesFoods('if (food.nutrition == 2) event.create("a").food(f => f.hunger(2))')).toBe(false)
  })
})
