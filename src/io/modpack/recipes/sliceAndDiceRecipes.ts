// Create Slice & Dice が、調理鍋のレシピから作るミキサーのレシピ（docs/create-throughput.md `TP-RECIPE-SLICE-DICE`。#494）。
// ゲームは、スクリプトとタグのあとに作る。jar にも KubeJS の一覧にもないので、できあがったレシピから同じ規則で作る。

import { servingOf } from './farmersDelightRecipes'
import type { CraftingIngredient, FluidIngredient, HeatRequirement, ProcessingRecipe } from './recipeFormat'

export const SLICE_AND_DICE = 'sliceanddice'
export const SLICE_AND_DICE_CONFIG = 'config/sliceanddice-common.toml'
/** 作るレシピに入る液体の種類の上限。超えると、液体に替えないレシピを 1 つだけ作る */
const MAX_FLUIDS = 2
const BUCKET = 1000
const BUCKETS: Readonly<Record<string, string>> = { 'minecraft:water_bucket': 'minecraft:water', 'minecraft:lava_bucket': 'minecraft:lava', 'minecraft:milk_bucket': 'minecraft:milk' }

interface Settings {
  readonly enabled: boolean
  /** 液体の入った物の材料を、液体に替える */
  readonly replacesFluids: boolean
  readonly heat: HeatRequirement | null
}

/** `[basin_cooking]` の設定。書いていないものは初期値 */
function settings(text: string): Settings {
  const section = /^\s*\[basin_cooking\]([^[]*)/m.exec(text)?.[1] ?? ''
  const value = (key: string) => new RegExp(`^\\s*${key}\\s*=\\s*"?(\\w+)`, 'm').exec(section)?.[1]
  const heat = value('heat_condition')
  return {
    enabled: value('enabled') !== 'false',
    replacesFluids: value('replace_fluid_containers') !== 'false',
    heat: heat === 'NONE' ? null : heat === 'SUPERHEATED' ? 'superheated' : 'heated',
  }
}

interface Fluid {
  readonly id: string
  readonly amount: number
}
interface Variant {
  /** 元の材料の番号（入れ物は最後の番号）と材料。液体に替えたものはなくなる */
  readonly items: readonly (readonly [number, CraftingIngredient])[]
  readonly fluids: readonly Fluid[]
}

const withFluid = (v: Variant, at: number, { id, amount }: Fluid): Variant => ({
  items: v.items.filter(([i]) => i !== at),
  fluids: v.fluids.some((f) => f.id === id) ? v.fluids.map((f) => (f.id === id ? { id, amount: f.amount + amount } : f)) : [...v.fluids, { id, amount }],
})

/** 調理鍋のレシピから作るミキサーのレシピ。itemTags は平らにしたアイテムのタグ */
export function sliceAndDiceRecipes(recipes: readonly ProcessingRecipe[], itemTags: Readonly<Record<string, readonly string[]>>, config: string | undefined): ProcessingRecipe[] {
  const { enabled, replacesFluids, heat } = settings(config ?? '')
  if (!enabled) return []
  const emptying = recipes.filter((r) => r.type === 'create:emptying')
  const idsOf = (i: Pick<CraftingIngredient, 'items' | 'tags'>) => [...new Set([...i.items, ...i.tags.flatMap((t) => itemTags[t] ?? [])])]
  const fluidOf = (item: string): Fluid | null => {
    const id = emptying.find((r) => idsOf(r).includes(item))
    if (id?.fluidResults?.[0]) return { id: id.fluidResults[0], amount: id.fluidResultAmount ?? BUCKET }
    return BUCKETS[item] ? { id: BUCKETS[item], amount: BUCKET } : null
  }
  const variantsOf = (ingredients: readonly CraftingIngredient[]): readonly Variant[] => {
    const initial: Variant = { items: ingredients.map((x, i) => [i, x]), fluids: [] }
    if (!replacesFluids) return [initial]
    let variants: readonly Variant[] = [initial]
    for (const [at, ingredient] of initial.items) {
      const least = new Map<string, Fluid>()
      const others: string[] = []
      for (const item of idsOf(ingredient)) {
        const fluid = fluidOf(item)
        if (!fluid) others.push(item)
        else if (fluid.amount < (least.get(fluid.id)?.amount ?? Infinity)) least.set(fluid.id, fluid)
      }
      if (least.size === 0) continue
      const before = variants
      variants = [
        ...[...least.values()].flatMap((f) => before.map((v) => withFluid(v, at, f))),
        // 液体の入っていない物もあれば、その物だけの材料を並びの最後に置いたものも作る
        ...(others.length === 0 ? [] : before.map((v): Variant => ({ ...v, items: [...v.items.filter(([i]) => i !== at), [at, { items: others, tags: [] }]] }))),
      ]
    }
    return variants.some((v) => v.fluids.length > MAX_FLUIDS) ? [initial] : variants
  }
  return recipes.flatMap((r) => {
    if (r.type !== 'farmersdelight:cooking' || !r.ingredients || r.id.endsWith('_manual_only')) return []
    const container = servingOf(r)
    const ingredients = container === null ? r.ingredients : [...r.ingredients, { items: [container], tags: [] }]
    return variantsOf(ingredients).map(({ items, fluids }, n): ProcessingRecipe => {
      const list = items.map(([, i]) => i)
      const fluidIngredients = fluids.map((f): FluidIngredient => ({ fluids: [f.id], fluidTags: [] }))
      return {
        id: `${SLICE_AND_DICE}:cooking/${r.id.replace(':', '/')}_${n}`,
        type: 'create:mixing',
        items: [...new Set(list.flatMap((i) => i.items))],
        tags: [...new Set(list.flatMap((i) => i.tags))],
        duration: r.duration,
        results: r.results,
        fluids: fluids.map((f) => f.id),
        fluidTags: [],
        ...(fluids[0] ? { fluidAmount: fluids[0].amount } : {}),
        ...(heat ? { heat } : {}),
        ingredients: list,
        fluidIngredients,
      }
    })
  })
}
