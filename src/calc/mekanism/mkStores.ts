// 物の輸送管から見た入れ物。どの面で、何を受けて、何を出すか（docs/mekanism.md「物の輸送管」。MK-ITEM-SIDES）。

import type { BlockState } from '../../domain/blockState'
import type { Direction } from '../../domain/direction'
import type { Vec3 } from '../../domain/vec3'
import type { ProcessingRecipe, RecipeBook } from '../../io/modpack/recipes'
import { nbtCompound, nbtNumber, nbtString } from '../nbtValues'
import { isMekanism, PROCESSES, SIDES, type Side } from './mkBlocks'
import { unknownFood } from './mkFoods'
import { directionOf, type DeviceContext, type MkDevice } from './mkDevices'
import { accepts, ingredientOf, nbtEntries, readStacks, readTank, slotsOf, takesChemical, type Stack } from './mkMachines'

export interface Store {
  readonly pos: Vec3
  /** 面 side から、item を受けるか。color は運んでいる物の色 */
  readonly takes: (side: Direction, item: string, color: number) => boolean
  /** 面 side が、2 つ目の材料の枠の面か */
  readonly extraAt: (side: Direction) => boolean
  /** 面 side から引き出せる物。引き出す順（後ろの枠から） */
  readonly holds: (side: Direction) => readonly string[]
  /** 自分から出す面と、出す物 */
  readonly ejects: readonly { readonly side: Direction; readonly items: readonly string[] }[]
  /** 出す物に付く色 */
  readonly color: number
  /** 自分から出す間隔（tick） */
  readonly period: number
  /** 入った物が消える */
  readonly voids?: true
  /** 受けるかを計算しない入れ物。何でも受けるとみなす */
  readonly unknown?: true
}

/** 色なし。生データの番号と同じ */
export const PLAIN_COLOR = -1
/** 生データの面の種類の番号 */
const [INPUT, OUTPUT, BOTH, ENERGY, EXTRA] = [1, 4, 7, 8, 9]
const MAX_STACK = 64
/** 機械と、物の箱が自分から出す間隔（MK-ITEM-EJECT） */
const [EJECT_PERIOD, BIN_PERIOD] = [11, 6]

/** どの面からも出し入れできる入れ物と、枠の数 */
const PLAIN: readonly (readonly [RegExp, number])[] = [
  [/^minecraft:((trapped_)?chest|barrel|(\w+_)?shulker_box)$/, 27],
  [/^minecraft:hopper$/, 5],
  [/^minecraft:(dispenser|dropper)$/, 9],
  [/^mekanism:personal_(barrel|chest)$/, 54],
]
/** 面や中身で決まる、本体の入れ物 */
const SIDED = /^minecraft:((blast_)?furnace|smoker|brewing_stand)$/
export const BIN = /^mekanism:(basic|advanced|elite|ultimate|creative)_bin$/

const ids = (list: Iterable<Stack>): string[] => [...new Set([...list].map((s) => s.id))]
const roomIn = (s: Stack | undefined, item: string): boolean => s === undefined || (s.id === item && !s.tagged && s.count < MAX_STACK)

export function storeOf(ctx: DeviceContext, pos: Vec3, state: BlockState, device: MkDevice | null): Store | null {
  const id = state.id.toString()
  const data = ctx.bp.blockEntityAt(pos)
  const plain = { pos, ejects: [], extraAt: () => false, color: PLAIN_COLOR, period: EJECT_PERIOD }
  const size = PLAIN.find(([r]) => r.test(id))?.[1]
  if (size !== undefined) {
    const stacks = isMekanism(state.id.namespace) ? readStacks(data) : vanillaStacks(data)
    const held = ids([...stacks].sort(([a], [b]) => b - a).map(([, s]) => s))
    return { ...plain, takes: (_, item) => stacks.size < size || [...stacks.values()].some((s) => roomIn(s, item)), holds: () => held }
  }
  if (BIN.test(id)) {
    // 箱は 1 種類だけが入る。動いている状態なら、下へ出す。固定した箱は、空でも固定した物だけ
    const held = ids(readStacks(data).values())
    const wants = held[0] ?? nbtString(nbtCompound(nbtEntries(data, 'Items')[0] ?? null, 'lockStack'), 'id')
    const voids = held.length === 0 && state.id.path === 'creative_bin' ? { voids: true as const } : {}
    const active = data === null ? state.properties.active === 'true' : nbtNumber(data, 'activeState') === 1
    return { ...plain, ...voids, period: BIN_PERIOD, takes: (_, item) => wants === null || wants === item, holds: () => held, ejects: active && held.length > 0 ? [{ side: 'down', items: held }] : [] }
  }
  if (device?.process || device?.flux) return machineStore(ctx, device, (state.properties.facing ?? 'north') as Direction)
  // ほかの Mod は、生データのあるブロックだけ
  return SIDED.test(id) || (!isMekanism(state.id.namespace) && state.id.namespace !== 'minecraft' && data !== null) ? { ...plain, takes: () => true, holds: () => [], unknown: true } : null
}

/** 本体の入れ物の中身 */
function vanillaStacks(data: Parameters<typeof nbtEntries>[0]): ReadonlyMap<number, Stack> {
  return new Map(
    nbtEntries(data, 'Items').flatMap((e) => {
      const [slot, id, count] = [nbtNumber(e, 'Slot'), nbtString(e, 'id'), nbtNumber(e, 'Count') ?? 0]
      return slot !== null && id !== null && count > 0 ? [[slot, { id, count, tagged: e.value.has('tag') }] as const] : []
    }),
  )
}

interface Slots {
  readonly input: readonly number[]
  readonly output: readonly number[]
  readonly extra?: number
}

function slotsFor(d: MkDevice): Slots {
  if (d.process) {
    const { lanes, extra } = slotsOf(d.process.machine)
    return { input: lanes.map((l) => l.input), output: lanes.flatMap((l) => (l.secondary === undefined ? [l.output] : [l.output, l.secondary])), ...(extra === undefined ? {} : { extra }) }
  }
  const { input, output, extra } = d.flux!.machine.slots ?? {}
  return { input: input === undefined ? [] : [input], output: output === undefined ? [] : [output], ...(extra === undefined ? {} : { extra }) }
}

/** 下の面が 2 つ目の材料の面になる機械。塗装機は、顔料の入れ物だけが入る枠 */
const hasExtraFace = (d: MkDevice, slots: Slots): boolean => slots.extra !== undefined || d.id === 'painting_machine'

/** 機械の面の設定（MK-ITEM-SIDES） */
function machineStore(ctx: DeviceContext, d: MkDevice, facing: Direction): Store {
  const data = ctx.bp.blockEntityAt(d.pos)
  const slots = slotsFor(d)
  const component = nbtCompound(data, 'componentConfig')
  const config = nbtCompound(component, 'config6')
  // 太陽の光で動く機械の初期の設定は違うが、物の枠には入れ物だけが入る
  const initial = (side: Side): number => (side === 'right' ? OUTPUT! : side === 'back' ? ENERGY! : side === 'bottom' && hasExtraFace(d, slots) ? EXTRA! : INPUT!)
  const types = new Map(SIDES.map((side, i) => [directionOf(side, facing), { type: nbtNumber(config, `side${i}`) ?? initial(side), index: i }]))
  const typeAt = (side: Direction): number => types.get(side)!.type
  const stacks = readStacks(data)
  const ejector = nbtCompound(data, 'componentEjector')
  const strict = nbtNumber(ejector, 'strictInput') === 1
  // できる物は、動いているレシピの物と、もう入っている物
  const made = [...new Set([...slots.output.flatMap((s) => stacks.get(s)?.id ?? []), ...resultsOf(d)])]
  const gives = (type: number): boolean => type === OUTPUT || type === BOTH
  const on = (nbtNumber(component, 'eject6') ?? 0) !== 0
  return {
    pos: d.pos,
    color: nbtNumber(ejector, 'color') ?? PLAIN_COLOR,
    period: EJECT_PERIOD!,
    takes: (side, item, color) => {
      const want = strict ? (nbtNumber(ejector, `color${types.get(side)!.index}`) ?? PLAIN_COLOR) : PLAIN_COLOR
      if (want !== PLAIN_COLOR && want !== color) return false
      const type = typeAt(side)
      if (type === INPUT || type === BOTH) return slots.input.some((s) => roomIn(stacks.get(s), item)) && isMaterial(ctx.book, d, item, slots, stacks, data)
      return type === EXTRA && slots.extra !== undefined && roomIn(stacks.get(slots.extra), item) && isExtra(ctx.book, d, item, slots, stacks, data)
    },
    extraAt: (side) => typeAt(side) === EXTRA,
    holds: (side) => (gives(typeAt(side)) ? made : []),
    ejects: on && made.length > 0 ? [...types].flatMap(([side, { type }]) => (gives(type) ? [{ side, items: made }] : [])) : [],
  }
}

const resultsOf = (d: MkDevice): string[] => {
  const recipes: readonly ProcessingRecipe[] = d.process ? d.process.found.jobs.map((j) => j.recipe) : d.flux!.found.recipe ? [d.flux!.found.recipe] : []
  return recipes.flatMap((r) => [...r.results.map((x) => x.item), ...(r.measured?.secondary ? [r.measured.secondary.item] : [])])
}

const one = (id: string): Stack => ({ id, count: MAX_STACK, tagged: false })
type Data = Parameters<typeof readStacks>[0]
const typeOf = (d: MkDevice): string => (d.process ? PROCESSES[d.process.machine.process].recipe : d.flux!.machine.recipe)
const recipesOf = (book: RecipeBook, d: MkDevice): readonly ProcessingRecipe[] => {
  const type = typeOf(d)
  return book.recipes.filter((r) => r.type === type)
}

/** 材料の枠に入るか。数は見ない。レシピがなければ、何でも入るとみなす */
function isMaterial(book: RecipeBook | null, d: MkDevice, item: string, slots: Slots, stacks: ReadonlyMap<number, Stack>, data: Data): boolean {
  if (!book || unknownFood(typeOf(d), item)) return true
  const other = d.process?.machine.process === 'combining' && d.process.machine.lanes === null ? stacks.get(slots.extra!) : undefined
  const tank = d.process?.machine.lanes === null && PROCESSES[d.process.machine.process].tank ? readTank(data, PROCESSES[d.process.machine.process].tank!)?.id : undefined
  return recipesOf(book, d).some((r) => accepts(book, ingredientOf(r, 0), 0, one(item), r.measured?.except) && (!other || accepts(book, ingredientOf(r, 1), 0, other)) && (tank === undefined || takesChemical(r, tank)))
}

/** 2 つ目の材料の枠に入るか。気体・注入物の枠には、それに変わる物が入る */
function isExtra(book: RecipeBook | null, d: MkDevice, item: string, slots: Slots, stacks: ReadonlyMap<number, Stack>, data: Data): boolean {
  if (!book) return true
  if (d.process?.machine.process === 'combining') {
    const main = d.process.machine.lanes === null ? stacks.get(slots.input[0]!) : undefined
    return recipesOf(book, d).some((r) => accepts(book, ingredientOf(r, 1), 0, one(item)) && (!main || accepts(book, ingredientOf(r, 0), 0, main)))
  }
  const spec = d.process ? PROCESSES[d.process.machine.process] : null
  const inside = readTank(data, spec?.tank ?? 'gas')?.id
  const used = (id: string): boolean => recipesOf(book, d).some((r) => (spec ? takesChemical(r, id) : r.flux!.inputs.some((i) => i.id === id)))
  return book.recipes.some((r) => r.type === (spec?.conversion ?? 'mekanism:gas_conversion') && accepts(book, r.ingredients![0]!, 0, one(item)) && (inside === undefined ? used(r.measured!.chemical!.id) : inside === r.measured!.chemical!.id))
}
