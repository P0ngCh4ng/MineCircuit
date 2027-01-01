// Ad Astra の機械 1 台ずつの動き（docs/ad-astra.md）。電気が届くかは asPower.ts が決める。

import type { Blueprint } from '../../domain/blueprint'
import type { BlockState } from '../../domain/blockState'
import { directionVector, isDirection, type Direction } from '../../domain/direction'
import type { RawNbt } from '../../domain/nbt'
import { addVec3, type Vec3 } from '../../domain/vec3'
import type { ProcessingRecipe, RecipeBook } from '../../io/modpack/recipes'
import type { AssumptionLog } from '../assumptionLog'
import { nbtCompound, nbtNumber, nbtString } from '../nbtValues'
import { gameRecipeOrder, orderChoiceText } from '../recipeOrder'
import { fillOxygen } from './asOxygen'
import type { AsValues } from './asValues'

export const NAMESPACE = 'ad_astra'
export const BUCKET = 81_000
const MB = 81
const TICKS_PER_MINUTE = 1200
const STACK = 64
/** 太陽光パネルが、地球で作る量（AS-SOLAR） */
const EARTH_SUN = 15
/** 冷凍機が 1 個にかける時間（AS-CRYO） */
const CRYO_TICKS = 25
/** 材料を見つける tick と、できた物を出す tick（AS-COMPRESS-TICK） */
const EXTRA_TICKS = 2
/** 燃える時間が分かる燃料（tick） */
const FUEL_TICKS: Readonly<Record<string, number>> = { 'minecraft:coal': 1600, 'minecraft:charcoal': 1600, 'minecraft:coal_block': 16_000, 'minecraft:blaze_rod': 2400 }

export interface AsContext {
  readonly bp: Blueprint
  readonly values: AsValues
  readonly book: RecipeBook | null
  readonly log: AssumptionLog
}

export interface Line {
  readonly label: string
  readonly text: string
}

export interface AsDevice {
  readonly pos: Vec3
  readonly path: string
  readonly state: BlockState
  readonly energy: number
  readonly capacity: number
  /** 1 tick に作る電気と、動いている間に 1 tick に使う電気 */
  readonly make: number
  readonly use: number
  /** 1 回に出せる・受け取れる電気の上限。0 は出さない・受け取らない */
  readonly gives: number
  readonly takes: number
  readonly tank: boolean
  readonly lines: readonly Line[]
  /** 止まる理由と、気をつけること */
  readonly issues: readonly string[]
}

interface Item {
  readonly id: string
  readonly count: number
}

const number = (v: number): string => v.toLocaleString('ja-JP', { maximumFractionDigits: 2 })
export const mb = (droplets: number): string => `${number(droplets / MB)} mB`

function itemAt(data: RawNbt | null, slot: number): Item | null {
  const list = data?.value.get('Items')
  if (list?.type !== 'list') return null
  for (const e of list.value) {
    if (e.type !== 'compound' || (nbtNumber(e, 'Slot') ?? 0) !== slot) continue
    const id = nbtString(e, 'id')
    const count = nbtNumber(e, 'Count') ?? 0
    if (id && count > 0) return { id, count }
  }
  return null
}

interface Tank {
  readonly fluid: string | null
  readonly amount: number
}

function tankOf(data: RawNbt | null, key: 'input' | 'output'): Tank {
  const amount = nbtNumber(data, `${key}Amount`) ?? 0
  return amount > 0 ? { fluid: nbtString(nbtCompound(data, `${key}Fluid`), 'fluid'), amount } : { fluid: null, amount: 0 }
}
const tankText = (t: Tank, buckets: number): string => `${t.fluid ?? '空'}${t.fluid ? ` ${mb(t.amount)}` : ''}（${number(buckets * 1000)} mB まで）`
const itemText = (i: Item | null): string => (i ? `${i.id} ${i.count} 個` : 'なし')

interface Job {
  readonly use: number
  readonly lines: readonly Line[]
  readonly issues: readonly string[]
  readonly make?: number
}

interface Block {
  readonly pos: Vec3
  readonly state: BlockState
  readonly data: RawNbt | null
}

const idle = (lines: readonly Line[], ...issues: string[]): Job => ({ use: 0, lines, issues })

/** 材料に合うレシピ。2 つ以上なら、ゲームが先に見つけるものを仮定に載せる */
function pick(ctx: AsContext, b: Block, recipes: readonly ProcessingRecipe[]): ProcessingRecipe {
  const order = gameRecipeOrder(ctx.book, recipes)
  if (order.recipes.length > 1) ctx.log.add(`${b.state.id.path} の材料に合うレシピが ${order.recipes.length} つあるので、${orderChoiceText(order)}`, b.pos)
  return order.recipes[0]!
}

function withBook(ctx: AsContext, type: string): readonly ProcessingRecipe[] | null {
  if (!ctx.book) ctx.log.add('Modpack のレシピがないので、Ad Astra の機械でできる物は計算していない')
  return ctx.book?.recipes.filter((r) => r.type === `${NAMESPACE}:${type}`) ?? null
}

/** 石炭発電機（AS-COAL） */
function coalGenerator(ctx: AsContext, b: Block): Job {
  const fuel = itemAt(b.data, 0)
  const burning = Math.max(0, nbtNumber(b.data, 'cookTime') ?? 0)
  const make = ctx.values.get('coalGenerator.energyPerTick')
  const lines: Line[] = [{ label: '燃料', text: fuel ? itemText(fuel) : burning > 0 ? '燃えている分だけ' : 'なし' }]
  const bucket = fuel !== null && fuel.id.endsWith('_bucket')
  if (burning === 0 && (!fuel || bucket)) return idle(lines, bucket ? '石炭発電機は、バケツの燃料を使えません。石炭などを入れてください。' : '石炭発電機に燃料がありません。石炭などを入れてください。')
  const ticks = fuel && !bucket ? FUEL_TICKS[fuel.id] : 0
  if (ticks === undefined) ctx.log.add(`石炭発電機に入れた ${fuel!.id} を、燃料とみなした`, b.pos)
  else lines.push({ label: '動く時間', text: `${number((burning + (fuel && !bucket ? fuel.count : 0) * ticks) / 20)} 秒` })
  return { use: 0, make, lines, issues: [] }
}

/** 太陽光パネル（AS-SOLAR・AS-SOLAR-SKY） */
function solarPanel(ctx: AsContext, b: Block): Job {
  const top = Math.max(...ctx.bp.regions.map((r) => r.offset[1] + r.size[1]))
  for (let y = b.pos[1] + 1; y < top; y++) {
    const above = ctx.bp.get([b.pos[0], y, b.pos[2]])
    if (above && !/(^|_)(air|glass|glass_pane)$/.test(above.id.path)) return idle([], `太陽光パネルの上に ${above.id.toString()} があり、空が見えないので発電しません。上を空けてください。`)
  }
  ctx.log.add('太陽光パネルは、地球の昼で、雨が降っていないときの量で計算した。夜と雨の間は発電しない')
  return { use: 0, make: Math.floor(EARTH_SUN * ctx.values.get('solarPanel.energyMultiplier')), lines: [], issues: [] }
}

/** 圧縮機（AS-COMPRESS・AS-COMPRESS-TICK・AS-COMPRESS-FULL） */
function compressor(ctx: AsContext, b: Block): Job {
  const [input, done] = [itemAt(b.data, 0), itemAt(b.data, 1)]
  const lines: Line[] = [{ label: '材料', text: itemText(input) }, { label: 'できた物', text: itemText(done) }]
  if (!input) return idle(lines)
  const recipes = withBook(ctx, 'compressing')
  if (!recipes) return idle(lines)
  const fits = recipes.filter((r) => r.items.includes(input.id) || r.tags.some((t) => ctx.book!.itemTags[t]?.includes(input.id)))
  if (fits.length === 0) return idle(lines, `圧縮機に入れた ${input.id} に合うレシピがありません。ほかの材料を入れてください。`)
  const recipe = pick(ctx, b, fits)
  const made = recipe.results[0]!
  const ticks = recipe.duration + EXTRA_TICKS
  lines.push({ label: '作る物', text: `${made.item} ${made.count} 個（${input.id} 1 個から）` })
  if (done && (done.id !== made.item || done.count + made.count > STACK)) return idle(lines, '圧縮機の、できた物の枠に空きがありません。取り出すまで、次を作れません。')
  lines.push({ label: '速さ', text: `1 分に ${number(TICKS_PER_MINUTE / ticks)} 回（1 回 ${number(ticks / 20)} 秒）` })
  return { use: ctx.values.get('compressor.energyPerTick'), lines, issues: [] }
}

/** 液体を変える動き（AS-CONVERT）。perTick は 1 tick に使う材料の上限（mB） */
function convert(ctx: AsContext, b: Block, type: string, buckets: number, outBuckets: number, perTick: number): { readonly lines: Line[]; readonly issues: string[]; readonly runs: boolean } {
  const [input, output] = [tankOf(b.data, 'input'), tankOf(b.data, 'output')]
  const lines: Line[] = [{ label: '材料の液体', text: tankText(input, buckets) }, { label: 'できた液体', text: tankText(output, outBuckets) }]
  const stop = (...issues: string[]) => ({ lines, issues, runs: false })
  if (!input.fluid) return stop()
  const recipes = withBook(ctx, type)
  if (!recipes) return stop()
  const fits = recipes.filter((r) => r.fluids![0] === input.fluid)
  if (fits.length === 0) return stop(`材料の液体 ${input.fluid} に合うレシピがありません。ほかの液体を入れてください。`)
  const room = outBuckets * BUCKET - output.amount
  const open = fits.filter((r) => output.fluid === null || output.fluid === r.fluidResults![0])
  if (open.length === 0 || room <= 0) return stop('できた液体のタンクに空きがないか、別の液体が入っています。タンクを空けるまで動きません。')
  const recipe = pick(ctx, b, open)
  const ratio = recipe.ratio!
  const made = Math.floor(perTick * MB * ratio)
  if (made <= 0) return stop(`${recipe.id} は、できる液体が 1 tick に 1 より少ないので動きません。`)
  lines.push({ label: '速さ', text: `1 秒に ${input.fluid} ${mb(Math.trunc(made / ratio) * 20)} から ${recipe.fluidResults![0]} ${mb(made * 20)}` })
  return { lines, issues: [], runs: true }
}

/** 燃料精製機と酸素充填機（AS-CONVERT・AS-CONVERT-OUT） */
function converter(type: string, name: string, key: 'fuelRefinery' | 'oxygenLoader') {
  return (ctx: AsContext, b: Block): Job => {
    const buckets = ctx.values.get(`${key}.tankBuckets`)
    const r = convert(ctx, b, type, buckets, buckets, 10)
    if (tankOf(b.data, 'output').fluid) r.lines.push({ label: '取り出し方', text: 'できた液体は、管で取り出せない。空の入れ物を枠に入れて取り出す' })
    return { use: r.runs ? ctx.values.get(`${key}.energyPerTick`) : 0, lines: r.lines, issues: [...r.issues.map((i) => `${name}：${i}`)] }
  }
}

/** 水ポンプ（AS-PUMP・AS-PUMP-SOURCE・AS-PUMP-SEND） */
function waterPump(ctx: AsContext, b: Block): Job {
  const tank = tankOf(b.data, 'input')
  const buckets = ctx.values.get('waterPump.tankBuckets')
  const perTick = ctx.values.get('waterPump.transferPerTick')
  const lines: Line[] = [{ label: 'タンク', text: tankText(tank, buckets) }]
  const below = ctx.bp.get(addVec3(b.pos, [0, -1, 0]))
  if (below?.id.toString() !== 'minecraft:water' || (below.properties.level ?? '0') !== '0') return idle(lines, '水ポンプの真下に、水源がありません。真下に水源を置いてください。')
  if (b.state.properties.powered === 'true') return idle(lines, '水ポンプは、赤石の信号で止まっています。')
  if (tank.amount >= buckets * BUCKET) ctx.log.add('水ポンプのタンクがいっぱいなので、水を送った分だけくみ上げるとした', b.pos)
  lines.push({ label: '速さ', text: `1 秒に ${mb(perTick * 20)} まで` })
  if (ctx.values.get('waterPump.deleteWaterBelowWaterPump') !== 0) lines.push({ label: '下の水', text: `${number(Math.ceil(BUCKET / perTick) / 20)} 秒ごとに 1 マスなくなる（隣の水源 2 つで戻る）` })
  return { use: ctx.values.get('waterPump.energyPerTick'), lines, issues: [] }
}

/** 水ポンプが、管なしで送る先（AS-PUMP-SEND） */
export function pumpTargets(d: AsDevice): Vec3[] {
  const facing = d.state.properties.facing ?? ''
  const dirs: Direction[] = ['up', ...(isDirection(facing) ? [facing] : [])]
  return d.path === 'water_pump' ? dirs.map((x) => addVec3(d.pos, directionVector(x))) : []
}

/** 冷凍機（AS-CRYO） */
function cryoFreezer(ctx: AsContext, b: Block): Job {
  const input = itemAt(b.data, 0)
  const tank = tankOf(b.data, 'input')
  const buckets = ctx.values.get('cryoFreezer.tankBuckets')
  const lines: Line[] = [{ label: '材料', text: itemText(input) }, { label: 'タンク', text: tankText(tank, buckets) }]
  if (!input) return idle(lines)
  const recipes = withBook(ctx, 'cryo_fuel_conversion')
  if (!recipes) return idle(lines)
  const fits = recipes.filter((r) => r.items[0] === input.id)
  if (fits.length === 0) return idle(lines, `冷凍機に入れた ${input.id} に合うレシピがありません。ほかの材料を入れてください。`)
  if (tank.amount >= buckets * BUCKET) return idle(lines, '冷凍機のタンクがいっぱいです。液体を取り出すまで動きません。')
  const recipe = pick(ctx, b, fits)
  const made = Math.floor(1000 * recipe.ratio!)
  const others = [...new Set(fits.map((r) => r.fluidResults![0]))].filter((f) => f !== recipe.fluidResults![0])
  if (others.length > 0) ctx.log.add(`冷凍機の ${input.id} からは、${others.join('、')} ができることもある。合うレシピが ${fits.length} つあるため`, b.pos)
  if (tank.fluid !== null && tank.fluid !== recipe.fluidResults![0]) return idle(lines, '冷凍機のタンクに別の液体が入っています。材料だけが減って、液体はできません。タンクを空けてください。')
  const ticks = CRYO_TICKS + EXTRA_TICKS
  lines.push({ label: '速さ', text: `1 分に ${number(TICKS_PER_MINUTE / ticks)} 個（1 個から ${recipe.fluidResults![0]} ${number(made)} mB）` })
  return { use: ctx.values.get('cryoFreezer.energyPerTick'), lines, issues: [] }
}

/** 酸素供給機（AS-OXYGEN・AS-OXYGEN-USE・AS-OXYGEN-FILL） */
function oxygenDistributor(ctx: AsContext, b: Block): Job {
  const { values } = ctx
  const buckets = values.get('oxygenDistributor.tankBuckets')
  const r = convert(ctx, b, 'oxygen_conversion', buckets, buckets * 2, 50)
  const max = values.get('oxygenDistributor.maxBlockChecks')
  const fill = fillOxygen(ctx.bp, b.pos, max)
  if (fill.assumed.length > 0) ctx.log.add(`酸素の広がりでは、${fill.assumed.join('、')} を、1 ブロック全部をふさぐブロックとみなした`, b.pos)
  const convertUse = r.runs ? values.get('oxygenDistributor.fluidConversionEnergyPerTick') : 0
  const lines = [...r.lines]
  if (fill.count === 0) return { use: convertUse, lines, issues: [...r.issues, '酸素供給機の上のマスがふさがっていて、酸素が広がりません。上を空けてください。'] }
  const oxygen = Math.max(1, Math.floor((fill.count * values.get('oxygenDistributor.oxygenMultiplier')) / 40))
  const energy = Math.max(1, Math.floor((fill.count * values.get('oxygenDistributor.energyMultiplier')) / 75))
  lines.push({ label: '酸素の入る広さ', text: fill.capped ? `${number(fill.count)} マス（上限）` : `${number(fill.count)} マス` })
  lines.push({ label: '酸素を使う量', text: `1 秒に ${mb(oxygen * 20)}` })
  const issues = [...r.issues]
  if (fill.leaks) issues.push(`酸素が設計図の外へ漏れます。外が空気なら、上限の ${number(max)} マスまで広がります。壁とドアのすき間をふさいでください。`)
  else if (fill.capped) issues.push(`部屋が広すぎて、酸素が上限の ${number(max)} マスまでしか届きません。部屋を狭くするか、酸素供給機を増やしてください。`)
  if (b.state.properties.powered === 'true') return { use: convertUse, lines, issues: [...issues, '酸素供給機は、赤石の信号で止まっています。'] }
  const has = tankOf(b.data, 'output').amount >= oxygen
  if (!has && !r.runs) return { use: convertUse, lines, issues: [...issues, '酸素供給機に酸素がありません。酸素か、酸素にできる液体を入れてください。'] }
  return { use: convertUse + energy, lines, issues }
}

/** 充電機（AS-ENERGIZER） */
function energizer(ctx: AsContext, b: Block): Job {
  const item = itemAt(b.data, 0)
  const lines: Line[] = [{ label: '充電する物', text: itemText(item) }]
  if (item && b.state.properties.powered === 'true') return idle(lines, '充電機は、赤石の信号で止まっています。')
  if (item) ctx.log.add('充電機に入れた物に、あとどれだけ電気が入るかは分からないので、充電に使う電気は数えていない', b.pos)
  return idle(lines)
}

interface Spec {
  readonly key: 'coalGenerator' | 'compressor' | 'fuelRefinery' | 'oxygenLoader' | 'oxygenDistributor' | 'solarPanel' | 'waterPump' | 'energizer' | 'cryoFreezer'
  readonly job: (ctx: AsContext, b: Block) => Job
  /** 1 回に受け取る・出す電気の、1 tick に使う（作る）電気に対する倍率（AS-POWER-LIMIT） */
  readonly takes?: number
  readonly gives?: number
  readonly tank?: true
}

const SPECS: Readonly<Record<string, Spec>> = {
  coal_generator: { key: 'coalGenerator', job: coalGenerator, gives: 2 },
  solar_panel: { key: 'solarPanel', job: solarPanel, gives: EARTH_SUN },
  compressor: { key: 'compressor', job: compressor, takes: 32 },
  fuel_refinery: { key: 'fuelRefinery', job: converter('fuel_conversion', '燃料精製機', 'fuelRefinery'), takes: 32, tank: true },
  oxygen_loader: { key: 'oxygenLoader', job: converter('oxygen_conversion', '酸素充填機', 'oxygenLoader'), takes: 32, tank: true },
  water_pump: { key: 'waterPump', job: waterPump, takes: 32, tank: true },
  cryo_freezer: { key: 'cryoFreezer', job: cryoFreezer, takes: 32, tank: true },
  oxygen_distributor: { key: 'oxygenDistributor', job: oxygenDistributor, takes: 512, tank: true },
  energizer: { key: 'energizer', job: energizer, takes: 8, gives: 12 },
}
export const isMachine = (path: string): boolean => Object.hasOwn(SPECS, path)

function unit(values: AsValues, key: Spec['key']): number {
  if (key === 'solarPanel') return values.get('solarPanel.energyMultiplier')
  return values.get(key === 'oxygenDistributor' ? 'oxygenDistributor.fluidConversionEnergyPerTick' : `${key}.energyPerTick`)
}

export function readDevice(ctx: AsContext, pos: Vec3, state: BlockState, data: RawNbt | null): AsDevice {
  const { path } = state.id
  const spec = SPECS[path]!
  const job = spec.job(ctx, { pos, state, data })
  const per = unit(ctx.values, spec.key)
  return {
    pos,
    path,
    state,
    energy: nbtNumber(data, 'energy') ?? 0,
    capacity: ctx.values.get(`${spec.key}.maxEnergy`),
    make: job.make ?? 0,
    use: job.use,
    gives: Math.floor(per * (spec.gives ?? 0)),
    takes: per * (spec.takes ?? 0),
    tank: spec.tank ?? false,
    lines: job.lines,
    issues: job.issues,
  }
}
