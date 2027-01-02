// 機械の中身から、1 回の仕事で使う物とできる物を決める（docs/industrial-foregoing.md「電気で動く機械」）。

import type { BlockState } from '../../domain/blockState'
import type { Blueprint } from '../../domain/blueprint'
import { DIRECTIONS } from '../../domain/direction'
import type { RawNbt } from '../../domain/nbt'
import type { Vec3 } from '../../domain/vec3'
import { FALLBACK } from '../../io/modpack/recipes/industrialForegoingRecipes'
import type { CraftingIngredient, ProcessingRecipe, RecipeBook } from '../../io/modpack/recipes'
import type { AssumptionLog } from '../assumptionLog'
import type { CalcMode } from '../calcPlugin'
import { nbtBoolean, nbtCompound, nbtNumber, nbtString } from '../nbtValues'
import { gameRecipeOrder } from '../recipeOrder'
import type { IfMachine } from './ifBlocks'
import { cellsOf, type Box } from './ifRange'
import { enchantmentsOf } from './ifFuels'
import { faceModes, readSlots, readTank, SIDES, type IfStack } from './ifStores'
import type { IfValues } from './ifValues'

export interface Amount {
  /** アイテムか液体の ID か、`#` の付いたタグか、画面に出す言葉 */
  readonly what: string
  readonly amount: number
  readonly unit: '個' | 'mB'
}

/** 動かない理由 */
export type Idle = 'materials' | 'noRecipe' | 'noBook' | 'full' | 'seal' | 'water' | 'target'

export interface Plan {
  readonly uses: readonly Amount[]
  readonly makes: readonly Amount[]
  /** 今の中身だけで続く回数。減る物がなければ Infinity */
  readonly runs: number
  readonly idle?: Idle
  /** 1 回の長さ（アドオンの前）。書かなければ設定の数 */
  readonly ticks?: number
  readonly recipe?: ProcessingRecipe
  /** 合うレシピが 2 つ以上あり、ゲームがどれを使うか分からない */
  readonly uncertain?: true
  /** 電気がないときにできる物と、待ち時間の割合 */
  readonly unpowered?: { readonly makes: readonly Amount[]; readonly wait: number }
  /** 動くかどうかを決められない */
  readonly unsure?: true
}

export interface PlanContext {
  readonly bp: Blueprint
  readonly values: IfValues
  readonly book: RecipeBook | null
  readonly mode: CalcMode
  readonly log: AssumptionLog
}

interface Here extends PlanContext {
  readonly pos: Vec3
  readonly data: RawNbt | null
  readonly spec: IfMachine
  readonly area: Box | null
  /** 仮の入出力で選んだ、作る物 */
  readonly made: string | undefined
}

const idle = (why: Idle): Plan => ({ uses: [], makes: [], runs: 0, idle: why })
const items = (what: string, amount: number): Amount => ({ what, amount, unit: '個' })
const fluid = (what: string, amount: number): Amount => ({ what, amount, unit: 'mB' })

const inTags = (book: RecipeBook, tags: readonly string[], id: string): boolean => tags.some((t) => book.itemTags[t]?.includes(id))
const accepts = (book: RecipeBook, want: CraftingIngredient, id: string): boolean => want.items.includes(id) || inTags(book, want.tags, id)
const MAX_STACK = 64

/** できる物が、あと何回入るか（IF-OUTPUT）。自分から押し出す面があれば、いつも入る */
function room({ data }: Here, key: string, slots: number, result: { readonly item: string; readonly count: number }): number {
  if (pushes(data, key)) return Infinity
  const own = readSlots(data, key)
  const free = Array.from({ length: slots }, (_, i) => own.get(i)).reduce((n, s) => n + (!s ? MAX_STACK : s.id === result.item && !s.tag ? MAX_STACK - s.count : 0), 0)
  return Math.floor(free / result.count)
}
const pushes = (data: RawNbt | null, key: string): boolean => {
  const modes = faceModes(data, key)
  return SIDES.some((s) => modes[s] === 'PUSH')
}
/** できる液体が、あと何回入るか */
function space(here: Here, key: string, capacity: number, out: { readonly id: string; readonly amount: number; readonly ore?: string }): number {
  if (pushes(here.data, key)) return Infinity
  const now = readTank(here.data, key)
  if (now && (now.id !== out.id || (out.ore ?? null) !== now.ore)) return 0
  return Math.floor((capacity - (now?.amount ?? 0)) / out.amount)
}
/** 液体が何回分あるか */
function held({ data }: Here, key: string, id: string, amount: number): number {
  const tank = readTank(data, key)
  return tank?.id === id ? Math.floor(tank.amount / amount) : 0
}
const count = (slots: ReadonlyMap<number, IfStack>): number => [...slots.values()].reduce((n, s) => n + s.count, 0)
const first = (slots: ReadonlyMap<number, IfStack>): IfStack | undefined => [...slots].sort(([a], [b]) => a - b)[0]?.[1]

/** 材料と、出口の空きから、動くかを決める */
function decide({ mode, log }: Here, plan: Omit<Plan, 'runs'>, supply: number, free = Infinity): Plan {
  if (free < 1) return { ...plan, runs: 0, idle: 'full' }
  if (supply >= 1) return { ...plan, runs: Math.min(supply, free) }
  if (mode === 'saved') return { ...plan, runs: 0, idle: 'materials' }
  log.add('材料の足りない機械（Industrial Foregoing）に、足りるだけ入るとみなした')
  return { ...plan, runs: free }
}

const limit = (here: Here, key: string): number => here.values.get(here.spec, key)
const IF = (name: string): string => `industrialforegoing:${name}`
const WATER = 'minecraft:water'

/** 溶解室（IF-DISSOLUTION） */
function dissolution(here: Here): Plan {
  const { book, data, made } = here
  if (!book) return idle('noBook')
  const list = book.recipes.filter((r) => r.type === IF('dissolution_chamber'))
  const own = [...readSlots(data, 'input')].sort(([a], [b]) => a - b).map(([, s]) => s)
  const tank = readTank(data, 'inputFluid')
  const has = (r: ProcessingRecipe): boolean => tank !== null && r.fluids!.includes(tank.id) && tank.amount >= r.fluidAmount!
  const fitting = list.filter((r) => (made ? r.results[0]!.item === made : has(r) && uses(book, r.ingredients!, own)))
  if (fitting.length === 0) return idle(!made && own.length === 0 ? 'materials' : 'noRecipe')
  const order = gameRecipeOrder(book, fitting)
  const recipe = order.recipes[0]!
  const [out, wet] = [recipe.results[0]!, recipe.fluidResults?.[0]]
  const free = Math.min(room(here, 'output', 3, out), wet ? space(here, 'outputFluid', limit(here, 'maxOutputTankSize'), { id: wet, amount: recipe.fluidResultAmount! }) : Infinity)
  const plan = {
    uses: [...recipe.ingredients!.map((i) => items(i.items[0] ?? `#${i.tags[0]}`, 1)), fluid(recipe.fluids![0]!, recipe.fluidAmount!)],
    makes: [items(out.item, out.count), ...(wet ? [fluid(wet, recipe.fluidResultAmount!)] : [])],
    ticks: recipe.duration,
    recipe,
    ...(order.known || fitting.length === 1 ? {} : { uncertain: true as const }),
  }
  return decide(here, plan, made ? Infinity : Math.min(Math.floor(tank!.amount / recipe.fluidAmount!), ...own.map((s) => s.count)), free)
}

/** 材料を順に当て、枠の物が 1 つも余らないか。NBT の付いた物は合わない */
function uses(book: RecipeBook, wants: readonly CraftingIngredient[], own: readonly IfStack[]): boolean {
  const left = own.map((s) => (s.tag ? '' : s.id))
  for (const want of wants) {
    const candidates = [...want.items, ...want.tags.flatMap((t) => book.itemTags[t] ?? [])]
    const id = candidates.find((c) => left.includes(c))
    if (id === undefined) return false
    left.splice(left.indexOf(id), 1)
  }
  return left.length === 0
}

/** ラテックス加工機（IF-LATEX） */
function latex(here: Here): Plan {
  const plan = { uses: [fluid(IF('latex'), 750), fluid(WATER, 500)], makes: [items(IF('dryrubber'), 1)] }
  return decide(here, plan, Math.min(held(here, 'latex', IF('latex'), 750), held(here, 'water', WATER, 500)), room(here, 'output', 9, { item: IF('dryrubber'), count: 1 }))
}

/** 汚水コンポスター（IF-COMPOSTER） */
function composter(here: Here): Plan {
  const plan = { uses: [fluid(IF('sewage'), 1000)], makes: [items(IF('fertilizer'), 1)] }
  return decide(here, plan, held(here, 'sewage', IF('sewage'), 1000), room(here, 'fertilizerOutput', 12, { item: IF('fertilizer'), count: 1 }))
}

/** 汚泥の精製機（IF-SLUDGE）。できる物は、タグの中から同じ確率で 1 つ */
function sludge(here: Here): Plan {
  const plan = { uses: [fluid(IF('sludge'), 500)], makes: [items(`#${IF('sludge')}`, 1)] }
  return decide(here, plan, held(here, 'sludge', IF('sludge'), 500))
}

const NETHER_FUNGI = ['minecraft:crimson_fungus', 'minecraft:warped_fungus']
/** 胞子の再生機（IF-SPORES）。タグのあるきのこは水、ほかは溶岩 */
function spores(here: Here): Plan {
  const own = readSlots(here.data, 'input')
  const item = first(own)
  if (!item) return idle('materials')
  const wet = here.book ? inTags(here.book, ['forge:mushrooms'], item.id) : !NETHER_FUNGI.includes(item.id)
  const liquid = wet ? WATER : 'minecraft:lava'
  const plan = { uses: [items(item.id, 1), fluid(liquid, 100)], makes: [items(item.id, 2)] }
  return decide(here, plan, Math.min(item.count, held(here, 'tank', liquid, 100)), room(here, 'output', 9, { item: item.id, count: 2 }))
}

/** 資源かまど（IF-FURNACE）。3 つの枠を、1 回でまとめて焼く */
function furnace(here: Here): Plan {
  const { book, data } = here
  const own = [...readSlots(data, 'input').values()]
  if (own.length === 0) return idle('materials')
  if (!book) return idle('noBook')
  const jobs = own.flatMap((s) => {
    const order = gameRecipeOrder(book, book.recipes.filter((r) => r.type === 'minecraft:smelting' && accepts(book, r, s.id)))
    return order.recipes.length === 0 ? [] : [{ item: s.id, order, out: order.recipes[0]!.results[0]! }]
  })
  if (jobs.length === 0) return idle('noRecipe')
  const fitting = jobs.filter((j) => room(here, 'output', 3, j.out) >= 1)
  const plan = { uses: fitting.map((j) => items(j.item, 1)), makes: fitting.map((j) => items(j.out.item, j.out.count)), ...(jobs.every((j) => j.order.known || j.order.recipes.length === 1) ? {} : { uncertain: true as const }) }
  return decide(here, plan, 1, fitting.length)
}

const RAW = 'forge:raw_materials/'
const DUST = 'forge:dusts/'
/** 洗浄工場（IF-WASH）。粉のタグのある鉱石だけ */
function washing(here: Here): Plan {
  const { book, data } = here
  const item = first(readSlots(data, 'input'))
  if (!item) return idle('materials')
  if (!book) return idle('noBook')
  const ore = Object.keys(book.itemTags).find((t) => t.startsWith(RAW) && book.itemTags[t]!.includes(item.id) && (book.itemTags[t.replace(RAW, DUST)] ?? []).length > 0)
  if (!ore) return idle('noRecipe')
  const out = { id: IF('raw_ore_meat'), amount: 100, ore }
  const plan = { uses: [items(item.id, 1), fluid(IF('meat'), 100)], makes: [fluid(out.id, 100)] }
  return decide(here, plan, Math.min(item.count, held(here, 'meatInput', IF('meat'), 100)), space(here, 'meatOutput', limit(here, 'maxOutputSize'), out))
}

/** 液体のふるい（IF-SIEVE） */
function sieving(here: Here): Plan {
  const { book, data } = here
  const tank = readTank(data, 'input')
  if (!tank?.ore) return idle('materials')
  const dust = tank.ore.replace(RAW, DUST)
  if (book && (book.itemTags[dust] ?? []).length === 0) return idle('noRecipe')
  const plan = { uses: [fluid(tank.id, 100), items('#minecraft:sand', 1)], makes: [items(`#${dust}`, 1)] }
  const out = readSlots(data, 'output').get(0)
  const free = pushes(data, 'output') ? Infinity : out ? (book?.itemTags[dust]?.includes(out.id) ? MAX_STACK - out.count : 0) : MAX_STACK
  return decide(here, plan, Math.min(Math.floor(tank.amount / 100), count(readSlots(data, 'sand'))), free)
}

const FERMENTER = { input: 4000, output: 32_000 } as const
/** 増える倍率と、設定の項目と、材料 100 mB ごとに要る液体 */
const PRODUCTIONS = [
  { times: 2, ticks: 'ticksFor2XProduction' },
  { times: 3, ticks: 'ticksFor3XProduction' },
  { times: 4, ticks: 'ticksFor4XProduction', catalyst: { id: IF('pink_slime'), amount: 2 } },
  { times: 5, ticks: 'ticksFor5XProduction', catalyst: { id: IF('ether_gas'), amount: 1 } },
] as const
/** 始めるのに要る量。多いときも、1 回に使うのはこの量まで */
const SEALS = [FERMENTER.input, FERMENTER.input / 2, 1000]

/** 発酵機（IF-FERMENT） */
function fermentation(here: Here): Plan {
  const { data } = here
  const how = PRODUCTIONS[nbtNumber(data, 'production') ?? 0] ?? PRODUCTIONS[0]
  const seal = SEALS[nbtNumber(data, 'seal') ?? 0] ?? SEALS[0]!
  const tank = readTank(data, 'input')
  const ticks = limit(here, how.ticks)
  if (!tank?.ore) return { ...idle('materials'), ticks }
  const makes = [fluid(IF('fermented_ore_meat'), seal * how.times)]
  const needs = 'catalyst' in how ? how.catalyst : null
  const plan = { uses: [fluid(tank.id, seal), ...(needs ? [fluid(needs.id, (needs.amount * seal) / 100)] : [])], makes, ticks }
  if (tank.amount < seal) return { ...plan, runs: 0, idle: 'seal' }
  const ready = needs ? held(here, 'catalyst', needs.id, Math.max(1, Math.trunc((needs.amount * tank.amount) / 100))) : Infinity
  const out = { id: IF('fermented_ore_meat'), amount: tank.amount * how.times, ore: tank.ore }
  return decide(here, plan, Math.min(ready, Math.floor(tank.amount / seal)), space(here, 'output', FERMENTER.output, out))
}

/** 番号ごとの染料と、使う赤・緑・青 */
const DYES = [
  ['white', 1, 1, 1], ['orange', 1, 1, 1], ['magenta', 1, 0, 1], ['light_blue', 0, 0, 1], ['yellow', 0, 1, 1], ['lime', 0, 1, 0], ['pink', 1, 0, 0], ['gray', 1, 1, 1],
  ['light_gray', 1, 1, 1], ['cyan', 0, 0, 1], ['purple', 1, 0, 1], ['blue', 0, 0, 3], ['brown', 1, 1, 1], ['green', 0, 3, 0], ['red', 3, 0, 0], ['black', 1, 1, 1],
] as const
const PRIMARY = ['red', 'green', 'blue'] as const
/** 染料 1 個で増える色の量 */
const PER_DYE = 3

/** 染料の混合機（IF-DYE） */
function dyes(here: Here): Plan {
  const { data } = here
  const [name, ...costs] = DYES[nbtNumber(data, 'dye') ?? 0] ?? DYES[0]
  const need = PRIMARY.map((color, i) => ({ color, cost: costs[i]! })).filter((n) => n.cost > 0)
  const made = `minecraft:${name}_dye`
  const supply = need.map(({ color, cost }) => {
    const slot = count(readSlots(data, `input${color[0]!.toUpperCase()}${color.slice(1)}`))
    return Math.floor(((nbtNumber(nbtCompound(data, color), 'Tick') ?? 0) + slot * PER_DYE) / cost)
  })
  const plan = { uses: need.map(({ color, cost }) => items(`minecraft:${color}_dye`, cost / PER_DYE)), makes: [items(made, 1)] }
  return decide(here, plan, Math.min(...supply), room(here, 'output', 1, { item: made, count: 1 }))
}

/** 石工工場の段の番号。4 は何もしない */
const [SMELT, CRUSH, SMALL, NOTHING] = [0, 1, 2, 4]
const STAGES = ['first', 'second', 'third', 'fourth'].map((s) => `${s}RecipeId`)
interface Step {
  readonly need: number
  readonly item: string
  readonly count: number
}

/** 段 1 つ分（IF-STONEWORK-STAGE） */
function stageOf(book: RecipeBook, action: number, id: string): Step | null {
  const pick = (list: readonly ProcessingRecipe[], need: number): Step | null => {
    const out = gameRecipeOrder(book, list).recipes[0]?.results[0]
    return out ? { need, item: out.item, count: out.count } : null
  }
  if (action === NOTHING) return null
  if (action === SMELT || action === CRUSH) {
    const type = action === SMELT ? 'minecraft:smelting' : IF('crusher')
    return pick(book.recipes.filter((r) => r.type === type && accepts(book, r, id)), 1)
  }
  const size = action === SMALL ? 2 : 3
  const full = (r: ProcessingRecipe): boolean => {
    if (!r.type.startsWith('minecraft:crafting') || !r.grid) return false
    const { rows, ingredients } = r.grid
    const cells = rows ? rows.flat() : ingredients
    return cells.length === size * size && (!rows || rows.length === size) && cells.every((c) => c !== null && accepts(book, c, id))
  }
  return pick(book.recipes.filter(full), size * size)
}

/** 石工工場（IF-STONEWORK）。1 回に、後ろの段から見て 1 つだけ進む */
function stonework(here: Here): Plan {
  const { book, data } = here
  if (!book) return idle('noBook')
  const list = book.recipes.filter((r) => r.type === IF('stonework_generate'))
  const wanted = nbtString(data, 'generatorRecipe')
  const recipe = list.find((r) => r.id === wanted) ?? list.find((r) => r.id === IF('stonework_generate/cobblestone'))
  if (!recipe) return idle('noRecipe')
  const { water, lava } = recipe.stonework!
  const supply = ([['water', WATER, water], ['lava', 'minecraft:lava', lava]] as const).map(([key, id, { need, uses: each }]) => {
    const tank = readTank(data, key)
    const amount = tank?.id === id ? tank.amount : 0
    return amount < need ? 0 : each === 0 ? Infinity : Math.floor((amount - need) / each) + 1
  })
  // 石 1 回分を最後の段まで進めるのに、何回分の仕事が要るか
  let [item, each, work] = [recipe.results[0]!.item, recipe.results[0]!.count, 1]
  for (const key of STAGES) {
    const step = stageOf(book, nbtNumber(data, key) ?? SMELT, item)
    if (!step) break
    work += each / step.need
    each = (each / step.need) * step.count
    item = step.item
  }
  const plan = { uses: [fluid(WATER, water.uses / work), fluid('minecraft:lava', lava.uses / work)].filter((u) => u.amount > 0), makes: [items(item, each / work)], recipe }
  return decide(here, plan, Math.min(...supply) * work)
}

/** エンチャント工場（IF-ENCHANT）。レベル 30 分の経験値を使う */
const ESSENCE = 1410 * 20
function enchantFactory(here: Here): Plan {
  const item = first(readSlots(here.data, 'inputFirst'))
  const plan = { uses: [fluid(IF('essence'), ESSENCE), ...(item ? [items(item.id, 1)] : [])], makes: [items('エンチャントした物', 1)] }
  return decide(here, plan, item ? held(here, 'tank', IF('essence'), ESSENCE) && 1 : 0, readSlots(here.data, 'output').size > 0 ? 0 : 1)
}

/** エンチャントの仕分け機（IF-SORTER）。1 回に 1 山 */
function sorter(here: Here): Plan {
  const item = first(readSlots(here.data, 'input'))
  if (!item) return idle('materials')
  const key = enchantmentsOf(item).length > 0 ? 'enchantedItems' : 'noEnchanted'
  const own = readSlots(here.data, key)
  const free = own.size < 4 || pushes(here.data, key) || (!item.tag && room(here, key, 4, { item: item.id, count: item.count }) >= 1)
  return decide(here, { uses: [items(item.id, item.count)], makes: [] }, 1, free ? 1 : 0)
}

/** 枠に物があれば、動くかもしれない機械 */
const maybe = (...keys: readonly string[]) => ({ data, mode }: Here): Plan => {
  const ready = keys.every((k) => readSlots(data, k).size > 0)
  return { uses: [], makes: [], runs: ready ? Infinity : 0, unsure: true, ...(ready || mode === 'running' ? {} : { idle: 'materials' as const }) }
}

/** バイオリアクター（IF-BIOREACTOR）。枠の数が多いほど、1 個からできる量が増える */
function bioreactor(here: Here): Plan {
  const own = [...readSlots(here.data, 'input').values()]
  const e = own.length
  if (e === 0) return idle('materials')
  const amount = ((e - 1) * 18 + 93) * e + 2
  const out = { id: IF('biofuel'), amount }
  const plan = { uses: [...own.map((s) => items(s.id, 1)), fluid(WATER, amount)], makes: [fluid(out.id, amount)] }
  return decide(here, plan, Math.min(held(here, 'water', WATER, amount), ...own.map((s) => s.count)), space(here, 'biofuel', limit(here, 'maxBioFuelTankStorage'), out))
}

const isSource = (s: BlockState | null): boolean => s !== null && ((s.id.toString() === WATER && (s.properties.level ?? '0') === '0') || s.properties.waterlogged === 'true')

/** 凝縮器（IF-CONDENSATOR）。隣の水源が 2 つ以上。満ちていても電気を使う */
function condensator({ bp, pos }: Here): Plan {
  const n = DIRECTIONS.filter((d) => isSource(bp.neighbor(pos, d))).length
  if (n < 2) return idle('water')
  return { uses: [], makes: [fluid(WATER, n * 100)], runs: Infinity, unpowered: { makes: [fluid(WATER, n * 50)], wait: 0.5 } }
}

/** 液体抽出機（IF-EXTRACTOR） */
function extractor(here: Here): Plan {
  const { bp, book, area, data } = here
  const block = bp.get(area!.from)?.id.toString()
  if (!block) return idle('target')
  if (!book) return idle('noBook')
  const fitting = gameRecipeOrder(book, book.recipes.filter((r) => r.type === IF('fluid_extractor') && accepts(book, r, block))).recipes
  const recipe = fitting.find((r) => r.group !== FALLBACK) ?? fitting[0]
  if (!recipe) return idle('target')
  const [id, amount] = [recipe.fluidResults![0]!, recipe.fluidResultAmount!]
  const tank = readTank(data, 'tank')
  const full = !pushes(data, 'tank') && tank !== null && (tank.amount >= limit(here, 'maxLatexTankSize') || tank.id !== id)
  // 電気で量が増えるのは、ラテックスだけ
  const more = id === IF('latex') ? 3 : 1
  return { uses: [], makes: [fluid(id, amount * more)], runs: Infinity, recipe, unpowered: { makes: [fluid(id, amount)], wait: 1 }, ...(full ? { idle: 'full' as const } : {}) }
}

/** 海洋漁の機械（IF-FISHER）。下の 3×3 が全部、水源 */
function fisher({ bp, area }: Here): Plan {
  return cellsOf(area!).every((p) => isSource(bp.get(p))) ? { uses: [], makes: [items('釣れた物', 1)], runs: Infinity } : idle('water')
}

const always = (): Plan => ({ uses: [], makes: [], runs: Infinity })

const PLANS: Readonly<Record<string, (here: Here) => Plan>> = {
  dissolution_chamber: dissolution,
  latex_processing_unit: latex,
  sewage_composter: composter,
  sludge_refiner: sludge,
  spores_recreator: spores,
  resourceful_furnace: furnace,
  washing_factory: washing,
  fluid_sieving_machine: sieving,
  fermentation_station: fermentation,
  dye_mixer: dyes,
  material_stonework_factory: stonework,
  enchantment_factory: enchantFactory,
  enchantment_sorter: sorter,
  enchantment_extractor: (h) => maybe('inputEnchantedItem', ...(nbtBoolean(h.data, 'extractEnchants') ? ['inputBook'] : []))(h),
  enchantment_applicator: maybe('inputFirst', 'inputSecond'),
  potion_brewer: maybe('bottleInput'),
  bioreactor,
  water_condensator: condensator,
  fluid_extractor: extractor,
  marine_fisher: fisher,
}

/** 1 回の仕事。レーザードリルは、先に基部があるかを調べてから使う */
export const planOf = (id: string, here: Here): Plan => (here.spec.needs && !PLANS[id] ? { ...always(), unsure: true } : (PLANS[id] ?? always)(here))
