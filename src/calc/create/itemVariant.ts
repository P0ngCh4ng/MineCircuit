// 通り道の物と液体の、ID のほかの区別（variant。docs/design.md「物と液体の ID のほかの区別」。#308）。
// 区別の文字列の形は Create の計算が決め、ここで作る・読む・名前を付ける。区別のない物は variant を持たない。
//
// - 組み立て工程の途中の物：`seq:<レシピ ID>:<段>`（段は次に行う段の番号。0 始まり）
// - 薬の物：`potion:<薬の ID>`
// - 薬の液体：`potion:<薬の ID>:<瓶の種類>`（`regular`・`splash`・`lingering`）
// - 液体の入った缶：`fluid:<液体の ID>`（fluidCans.ts。空の缶は区別を持たない）

const SEQ = 'seq:'
const POTION = 'potion:'
const CAN = 'fluid:'

/** 薬の液体の瓶の種類（`PotionFluid.BottleType`） */
export type BottleType = 'regular' | 'splash' | 'lingering'
export const BOTTLE_TYPES: readonly BottleType[] = ['regular', 'splash', 'lingering']

/** 瓶の種類 → その薬の物（`PotionFluidHandler.itemFromBottleType`） */
export const BOTTLE_ITEMS: Readonly<Record<BottleType, string>> = {
  regular: 'minecraft:potion',
  splash: 'minecraft:splash_potion',
  lingering: 'minecraft:lingering_potion',
}

/** 組み立て工程の途中の物の区別。step は次に行う段の番号 */
export function seqVariant(recipeId: string, step: number): string {
  return `${SEQ}${recipeId}:${step}`
}

/** 組み立て工程の途中の物の区別を読む。違う形なら null */
export function parseSeqVariant(variant: string | undefined): { readonly recipe: string; readonly step: number } | null {
  if (!variant?.startsWith(SEQ)) return null
  const rest = variant.slice(SEQ.length)
  const i = rest.lastIndexOf(':')
  const step = Number(rest.slice(i + 1))
  return i > 0 && Number.isInteger(step) && step >= 0 ? { recipe: rest.slice(0, i), step } : null
}

/** 薬の物の区別 */
export function potionItemVariant(potion: string): string {
  return `${POTION}${potion}`
}

/** 薬の物の区別から、薬の ID を読む。違う形なら null */
export function parsePotionItemVariant(variant: string | undefined): string | null {
  if (!variant?.startsWith(POTION) || parsePotionFluidVariant(variant)) return null
  return variant.slice(POTION.length)
}

/** 薬の液体の区別 */
export function potionFluidVariant(potion: string, bottle: BottleType): string {
  return `${POTION}${potion}:${bottle}`
}

/** 薬の液体の区別を読む。違う形なら null */
export function parsePotionFluidVariant(variant: string | undefined): { readonly potion: string; readonly bottle: BottleType } | null {
  if (!variant?.startsWith(POTION)) return null
  const rest = variant.slice(POTION.length)
  const i = rest.lastIndexOf(':')
  const bottle = rest.slice(i + 1) as BottleType
  const potion = rest.slice(0, i)
  return BOTTLE_TYPES.includes(bottle) && potion.includes(':') ? { potion, bottle } : null
}

/** 液体の入った缶の区別 */
export function canVariant(fluid: string): string {
  return `${CAN}${fluid}`
}

/** 液体の入った缶の区別から、液体の ID を読む。違う形なら null */
export function parseCanVariant(variant: string | undefined): string | null {
  return variant?.startsWith(CAN) ? variant.slice(CAN.length) : null
}

/** 瓶の種類の名前（プローブの文） */
const BOTTLE_NAMES: Readonly<Record<BottleType, string>> = { regular: '飲む瓶', splash: 'スプラッシュ', lingering: '残留' }

/** 区別の名前（プローブの文に使う）。組み立て工程の途中の物は「create:… の組み立て 3 段まで済み」、薬は薬の ID、缶は「minecraft:lava 入り」 */
export function variantName(variant: string): string {
  const seq = parseSeqVariant(variant)
  if (seq) return `${seq.recipe} の組み立て ${seq.step} 段まで済み`
  const fluid = parsePotionFluidVariant(variant)
  if (fluid) return `${fluid.potion}・${BOTTLE_NAMES[fluid.bottle]}`
  const can = parseCanVariant(variant)
  if (can) return `${can} 入り`
  return parsePotionItemVariant(variant) ?? variant
}

/** 物の名前（ID と、区別があればその名前） */
export function itemLabel(item: string, variant: string | undefined): string {
  return variant === undefined ? item : `${item}（${variantName(variant)}）`
}
