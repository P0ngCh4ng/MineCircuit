// Hephaestus のレシピの選び方（docs/hephaestus.md「レシピ」）。

import type { MoltenIngredient, MoltenRecipe, ProcessingRecipe, RecipeBook } from '../../io/modpack/recipes'
import { gameRecipeOrder, unknownOrder } from '../recipeOrder'
import type { Fluid, Stack } from './hpBlocks'
import { HP } from './hpBlocks'

export type HpRecipe = ProcessingRecipe & { readonly molten: MoltenRecipe }

export interface Picked {
  readonly recipe: HpRecipe
  /** 合うレシピが2つ以上あり、ゲームがどれを使うか分からない */
  readonly uncertain: boolean
}

/** ゲームを起動したときには登録されず、/reload のあとにだけ使えるレシピ（HP-RECIPE-CONDITIONS）。ふつうの鉱石を溶かすレシピがこれ */
export const needsReload = (recipe: HpRecipe): boolean => JSON.stringify(recipe.conditions ?? {}).includes('tag_difference_present')

/** タグで書いたできる物を選ぶときに、先に見る Mod（HP-TAG-RESULT） */
const PREFERRED = ['minecraft', 'tconstruct', 'tmechworks', 'create', 'immersiveengineering', 'mekanism', 'thermal']

export class HpRecipes {
  private readonly byType = new Map<string, HpRecipe[]>()

  constructor(readonly book: RecipeBook) {
    for (const r of book.recipes) {
      if (!r.molten) continue
      // 溶かすレシピの 3 種類は、ゲームの中では 1 つの種類
      const type = r.type.endsWith('melting') ? 'melting' : r.type.slice(HP.length)
      const list = this.byType.get(type)
      if (list) list.push(r as HpRecipe)
      else this.byType.set(type, [r as HpRecipe])
    }
  }

  /** 種類は melting・alloy・melting_fuel・casting_table・casting_basin */
  of(type: string): readonly HpRecipe[] {
    return this.byType.get(type) ?? []
  }

  /**
   * ゲームが使うレシピ（HP-RECIPE-PICK）。KubeJS は種類ごとに表を作り直す。Hephaestus の種類には、アプリが読まないレシピも
   * 入っていて数が分からないので、KubeJS があるときは順が分からないとする
   */
  pick(candidates: readonly HpRecipe[]): Picked | null {
    const order = this.book.order?.kubejs ? unknownOrder(candidates, null) : gameRecipeOrder(this.book, candidates)
    const recipe = order.recipes[0] as HpRecipe | undefined
    return recipe ? { recipe, uncertain: candidates.length > 1 && !order.known } : null
  }

  private hasItem(want: { readonly items: readonly string[]; readonly tags: readonly string[] }, id: string): boolean {
    return want.items.includes(id) || want.tags.some((t) => this.book.itemTags[t]?.includes(id))
  }

  matchesItem(wants: readonly MoltenIngredient[], stack: Stack): boolean {
    return wants.some((w) => !(w.plain && stack.tagged) && w.every.every((c) => this.hasItem(c, stack.id)) && !w.except?.some((c) => this.hasItem(c, stack.id)))
  }

  /** 液体の材料 1 つに合えば、要る量。合わなければ null */
  fluidAmount(options: HpRecipe['molten']['fluids'][number], id: string): number | null {
    return options.find((o) => o.id === id || (o.tag !== undefined && this.book.fluidTags?.[o.tag]?.includes(id)))?.amount ?? null
  }

  melting(stack: Stack): Picked | null {
    return this.pick(this.of('melting').filter((r) => this.matchesItem(r.molten.item, stack)))
  }

  /** 燃料にしたときの、1 回に使う量・続く長さ・温度（HP-FUEL）。同じ液体の燃料が 2 つ以上あれば、先に読んだもの */
  fuel(id: string): { readonly amount: number; readonly duration: number; readonly temperature: number } | null {
    for (const r of this.of('melting_fuel')) {
      const amount = this.fluidAmount(r.molten.fluids[0]!, id)
      if (amount !== null) return { amount, duration: r.duration, temperature: r.molten.temperature }
    }
    return null
  }

  /** 型に流すレシピ（HP-CAST）。cast は型の枠の物 */
  casting(kind: 'table' | 'basin', cast: Stack | null, fluid: string): (Picked & { readonly amount: number }) | null {
    const found = this.pick(
      this.of(`casting_${kind}`).filter((r) => {
        const { item, fluids } = r.molten
        return this.fluidAmount(fluids[0]!, fluid) !== null && (cast ? this.matchesItem(item, cast) : item.length === 0)
      }),
    )
    return found && { ...found, amount: this.fluidAmount(found.recipe.molten.fluids[0]!, fluid)! }
  }

  /** 型からできる物（HP-TAG-RESULT）。タグに物がなければ null */
  result(recipe: HpRecipe): string | null {
    const [made] = recipe.results
    if (made) return `${made.item}${made.count === 1 ? '' : ` ×${made.count}`}`
    const rank = (id: string): number => (PREFERRED.indexOf(id.split(':')[0]!) + PREFERRED.length + 1) % (PREFERRED.length + 1)
    const items = [...(this.book.itemTags[recipe.molten.resultTag!] ?? [])]
    return items.sort((a, b) => rank(a) - rank(b) || (a < b ? -1 : 1))[0] ?? null
  }

  /** 混ぜるレシピの材料が、入れ物のどれに当たるか（HP-ALLOY）。sized なら量も調べる。合わなければ null */
  alloyUse(recipe: HpRecipe, tanks: readonly (Fluid | null)[], sized: boolean): Map<number, number> | null {
    const used = new Map<number, number>()
    for (const options of recipe.molten.fluids) {
      const at = tanks.findIndex((f, i) => {
        const need = f && !used.has(i) ? this.fluidAmount(options, f.id) : null
        return need !== null && (!sized || f!.amount >= need)
      })
      if (at < 0) return null
      used.set(at, this.fluidAmount(options, tanks[at]!.id)!)
    }
    return used
  }
}
