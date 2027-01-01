// Yttr の計算プラグイン（docs/yttr.md。#466）。
// 出すのは、機械が動くか、速さ、物の行き先と、止まる理由。

import type { Blueprint } from '../../domain/blueprint'
import { directionVector, isDirection, oppositeDirection } from '../../domain/direction'
import { addVec3, type Vec3 } from '../../domain/vec3'
import type { ProcessingRecipe, RecipeBook } from '../../io/modpack/recipes'
import { AssumptionLog } from '../assumptionLog'
import type { CalcContext, CalcIssue, CalcPlugin, CalcProbe, CalcResult, CalcSummaryItem } from '../calcPlugin'
import { nbtNumber, nbtString } from '../nbtValues'
import { resolved } from '../provenance'
import { gameRecipeOrder, orderChoiceText } from '../recipeOrder'
import { chuteDirection, chuteEnd, clockwiseOf, dsuOrigin, findYtBlocks, hasInventory, hasStorage, hopperPorts, horizontal, readYtItems, sorterFrame, type ChuteEnd, type YtBlock, type YtItem } from './ytBlocks'

export const YT_PLUGIN_ID = 'yttr'
const TICKS_PER_MINUTE = 1200
/** 中身を積める数の上限。レシピのできる物がこれを超えると作れない */
const STACK = 64
/** 遠心分離機の枠（YT-CENTRIFUGE-SIDES） */
const FUEL_SLOT = 5
/** 充填機の枠と数（YT-FILLER・YT-FILLER-SHOTS） */
const CAN_CAPACITY = 1024
const SHOTS: Readonly<Record<string, readonly [mode: string, shots: number]>> = {
  'minecraft:redstone': ['DAMAGE', 18],
  'minecraft:gunpowder': ['EXPLODE', 2],
  'minecraft:chorus_fruit': ['TELEPORT', 5],
  'minecraft:blaze_powder': ['FIRE', 3],
  'yttr:void_bucket': ['VOID', 2],
  'minecraft:glowstone_dust': ['LIGHT', 12],
}
/** 弾の種類を使えなくする設定（YT-CONFIG）。書いていなければ使える */
export const YT_CONFIG = 'config/yttr.css'
const MODE_KEYS: Readonly<Record<string, string>> = { VOID: 'allow-void', EXPLODE: 'allow-explode', FIRE: 'allow-fire' }

export function readOffModes(text: string | null): ReadonlySet<string> {
  const rifle = /#rifle\s*\{([^}]*)\}/.exec((text ?? '').replace(/\/\*[^]*?\*\//g, ''))?.[1] ?? ''
  return new Set(Object.entries(MODE_KEYS).flatMap(([mode, key]) => (new RegExp(`(^|[\\s;])${key}\\s*:\\s*off\\b`).test(rifle) ? [mode] : [])))
}

const GAS = 'yttr:glowing_gas'
const EMPTY_CAN = 'yttr:empty_ammo_can'
const CAN = 'yttr:ammo_can'
/** SSD の枠ごとの上限（YT-SSD）と、DSU の枠（YT-DSU） */
const SSD_LIMITS = [4, 4, 8, 16, 32, 64, 64, 64]
const DSU_SLOTS = 45
const TABLE_SLOTS = 27
/** 意識のあるホッパーが 1 回作る時間と、できた物を 1 個送る間隔（YT-AWARE-TICK） */
const AWARE_TICKS = 120
const SEND_TICKS = 8
/** 仕分け屋が 1 回にかける時間と、持つ数（YT-SORTER-TICK） */
const SORTER_TICKS = 46
const SORTER_HAND = 8
/** 浮上室が 1 個送る間隔（YT-LEVITATE） */
const LEVITATE_TICKS = 5

const AIR = /^minecraft:(.+_)?air$/
const CREATE_CHUTE = /^create:(smart_)?chute$/
const KNOWN = new Set(['minecraft', 'yttr', 'create', 'extended_drawers'])

const number = (v: number): string => v.toLocaleString('ja-JP', { maximumFractionDigits: 2 })
const perMinute = (ticks: number, count = 1): string => `1 分に ${number((TICKS_PER_MINUTE / ticks) * count)} 個`

function contents(items: readonly YtItem[]): string {
  const total = new Map<string, number>()
  for (const i of items) total.set(i.id, (total.get(i.id) ?? 0) + i.count)
  return total.size === 0 ? 'なし' : [...total].map(([id, n]) => `${id} ${number(n)} 個`).join('、')
}

interface Env {
  readonly bp: Blueprint
  readonly book: RecipeBook | null
  readonly log: AssumptionLog
  /** 設定で使えない弾の種類（YT-CONFIG） */
  readonly offModes: ReadonlySet<string>
  /** Lithium が入っている（YT-FLOPPER・YT-DOPPER） */
  readonly lithium: boolean
  warn(b: YtBlock, message: string): void
}

const value = (label: string, text: string, source: 'blueprint' | 'builtin' | 'modpack' = 'blueprint'): CalcSummaryItem => ({ label, value: resolved(text, source) })
/** 相手が入れ物か。生データがあるだけで入れ物とみなした Mod は、仮定に載せる（YT-INVENTORY） */
function holds(env: Env, pos: Vec3, test: (bp: Blueprint, pos: Vec3) => boolean = hasInventory): boolean {
  const found = test(env.bp, pos)
  const id = env.bp.get(pos)?.id
  if (found && !KNOWN.has(id!.namespace)) env.log.add(`${id!.toString()} を、物を出し入れできる入れ物とみなした`, pos)
  return found
}
const idAt = (env: Env, pos: Vec3): string => env.bp.get(pos)?.id.toString() ?? '何もない'

/** 遠心分離機（YT-CENTRIFUGE・YT-CENTRIFUGE-FUEL・YT-CENTRIFUGE-FULL） */
function centrifuge(env: Env, b: YtBlock): CalcSummaryItem[] {
  const items = readYtItems(b.data)
  const at = (slot: number): YtItem | undefined => items.find((i) => i.slot === slot)
  const input = at(0)
  const burning = (nbtNumber(b.data, 'FuelTime') ?? 0) > 0
  const values = [value('材料', contents(input ? [input] : [])), value('燃料', burning && !at(FUEL_SLOT) ? '燃えている分だけ' : contents(at(FUEL_SLOT) ? [at(FUEL_SLOT)!] : [])), value('できた物', contents(items.filter((i) => i.slot > 0 && i.slot < FUEL_SLOT)))]
  if (!input) return values
  if (!env.book) {
    env.log.add('Modpack のレシピがないので、遠心分離機でできる物は計算していない')
    return values
  }
  const { book } = env
  const fits = book.recipes.filter((r) => r.type === 'yttr:centrifuging' && (r.items.includes(input.id) || r.tags.some((t) => book.itemTags[t]?.includes(input.id))))
  const usable = fits.filter((r) => input.count >= r.batch!.count)
  if (usable.length === 0) {
    const need = Math.min(...fits.map((r) => r.batch!.count))
    env.warn(b, fits.length > 0 ? `遠心分離機の ${input.id} が ${input.count} 個しかありません。1 回に ${need} 個使うので、${need} 個以上入れてください。` : `遠心分離機に入れた ${input.id} に合うレシピがありません。ほかの材料を入れてください。`)
    return values
  }
  const room = (r: ProcessingRecipe): boolean => r.results.every((o, i) => at(i + 1) === undefined || (at(i + 1)!.id === o.item && at(i + 1)!.tag === null && at(i + 1)!.count + o.count <= STACK))
  const open = usable.filter(room)
  const order = gameRecipeOrder(book, open.length > 0 ? open : usable)
  const recipe = order.recipes[0]!
  if (order.recipes.length > 1) env.log.add(`遠心分離機の材料 ${input.id} に合うレシピが ${order.recipes.length} つあるので、${orderChoiceText(order)}`, b.pos)
  const fueled = burning || at(FUEL_SLOT) !== undefined
  if (open.length === 0) env.warn(b, '遠心分離機の、できた物の枠に空きがありません。下から取り出すまで、次を作れません。')
  else if (!fueled) env.warn(b, '遠心分離機に燃料がありません。かまどの燃料を、横から入れてください。')
  const runs = open.length > 0 && fueled
  return [
    ...values,
    value('作る物', `${recipe.results.map((o) => `${o.item} ${o.count} 個`).join('、')}（${input.id} ${recipe.batch!.count} 個から）`, 'modpack'),
    value('速さ', runs ? `1 分に ${number(TICKS_PER_MINUTE / Math.max(1, recipe.duration))} 回（1 回 ${number(recipe.duration / 20)} 秒）` : '止まっている', 'modpack'),
  ]
}

/** 充填機が止まる理由（YT-FILLER）。動けば null */
function fillerStop(at: (slot: number) => YtItem | undefined, offModes: ReadonlySet<string>): string | null {
  const [ammo, gas, can, done, rest] = [0, 1, 2, 3, 4].map(at)
  const kind = ammo && Object.hasOwn(SHOTS, ammo.id) ? SHOTS[ammo.id]! : null
  const shots = nbtNumber(can?.tag ?? null, 'Shots') ?? 0
  const mode = nbtString(can?.tag ?? null, 'Mode')
  if (!kind) return '弾の材料がない'
  if (offModes.has(kind[0])) return `設定（${YT_CONFIG}）でこの弾を使えない`
  if (gas?.id !== GAS) return `${GAS} がない`
  if (!can || (can.id !== CAN && can.id !== EMPTY_CAN)) return '缶がない'
  if (can.id === CAN && shots >= CAN_CAPACITY) return '缶がいっぱい'
  if (can.id === CAN && mode !== null && mode !== kind[0]) return '缶に、別の種類の弾が入っている'
  if (ammo!.id === 'yttr:void_bucket' && ammo!.count > 1) return 'バケツが 2 個以上重なっている'
  if (done) return 'できた缶が残っている'
  if (rest && rest.id !== 'minecraft:glass_bottle') return '空き瓶の枠に、別の物が残っている'
  return null
}

function canFiller(env: Env, b: YtBlock): CalcSummaryItem[] {
  const items = readYtItems(b.data)
  const at = (slot: number): YtItem | undefined => items.find((i) => i.slot === slot)
  const stop = fillerStop(at, env.offModes)
  const values = [value('中身', contents(items))]
  if (stop !== null) {
    if (items.length > 0) env.warn(b, `充填機は動きません。${stop}ためです。`)
    return [...values, value('動き', items.length === 0 ? '空' : `止まっている（${stop}）`, 'builtin')]
  }
  const can = at(2)!
  const full = can.id === EMPTY_CAN ? 160 : 80
  const ticks = can.count === 1 ? (full * 3) / 4 : full + 1
  return [...values, value('動き', `1 回 ${number(ticks / 20)} 秒で、缶に ${SHOTS[at(0)!.id]![1]} 発入る（${CAN_CAPACITY} 発まで）`, 'builtin')]
}

/** 虚無のろ過器（YT-VOID-FILTER） */
function voidFilter(env: Env, b: YtBlock): CalcSummaryItem[] {
  env.warn(b, 'Yttr 7.626（1.18.2）の虚無のろ過器は、置いても動きません。ゲームで時間を進めても、物はできませんでした。')
  return [value('動き', '止まっている（この版では動かない）', 'builtin'), value('中身', contents(readYtItems(b.data)))]
}

function endText(env: Env, end: ChuteEnd): string {
  if (end.kind === 'into') return `${idAt(env, end.pos)} に入る`
  return end.kind === 'drop' ? '外へ出る' : `${idAt(env, end.pos)} で詰まる`
}

/** シュート（YT-CHUTE-MODE・YT-CHUTE-PATH）。先の同じ列では、詰まりの注意を 1 回だけ出す */
function chute(env: Env, b: YtBlock): CalcSummaryItem[] {
  const dir = chuteDirection(b.state)
  const above = idAt(env, addVec3(b.pos, [0, 1, 0]))
  if (dir === 'down' && CREATE_CHUTE.test(above)) env.warn(b, `${above} から Yttr のシュートに物を入れると、ゲームでは物が増えます（試した設計図では 5 倍）。数は増えないとして計算しています。ふつうのホッパーから入れると増えません。`)
  return [value('運ぶ向き', dir === null ? '詰まっている' : dir === 'up' ? '上' : '下'), value('先', dir ? endText(env, chuteEnd(env.bp, b.pos, dir)) : 'なし')]
}

/** 浮上室（YT-LEVITATE） */
function levitation(env: Env, b: YtBlock): CalcSummaryItem[] {
  const end = chuteEnd(env.bp, b.pos, 'up')
  const items = readYtItems(b.data)
  if (end.kind === 'blocked') env.warn(b, `浮上室の上が ${idAt(env, end.pos)} で詰まっているので、物を送れません。入れ物につなぐか、上を空けてください。`)
  return [value('中身', contents(items)), value('先', endText(env, end)), value('速さ', end.kind === 'blocked' ? '止まっている' : `${perMinute(LEVITATE_TICKS)}まで`, 'builtin')]
}

/** ホッパー 2 種（YT-FLOPPER・YT-DOPPER） */
function hopper(env: Env, b: YtBlock): CalcSummaryItem[] {
  const facing = b.state.properties.facing ?? ''
  if (!isDirection(facing)) return []
  const ports = hopperPorts(b.id, b.pos, facing)
  const off = b.state.properties.enabled === 'false'
  if (b.id === 'yttr:dopper' && facing === 'down' && !off) env.warn(b, '下向きの dopper は、物を 1 回動かすと、ゲームが異常終了します。横向きに置き直してください。')
  if (env.lithium && !off) {
    const result = b.id === 'yttr:flopper' ? '入れ物から吸い込まない' : '反対側にだけ送る'
    env.warn(b, `Lithium が入っているので、このホッパーは${result}ことがあります。計算のとおりに動かすときは、config/lithium.properties に mixin.block.hopper=false と mixin.world.block_entity_ticking.sleeping.hopper=false を書いてください。`)
  }
  // 横のホッパーは、向いている側に入れ物がないと、上の入れ物から吸い込む
  const above = addVec3(b.pos, [0, 1, 0])
  const from = !holds(env, ports.from) && hasStorage(env.bp, above) ? above : ports.from
  const sends = ports.to.map((p) => holds(env, p, hasStorage))
  if (sends.length === 2 && sends[0] !== sends[1]) env.warn(b, '両向きのホッパーの片側に入れ物がありません。中がいっぱいになると、もう片側へも送れなくなります。両側に入れ物を置いてください。')
  return [
    value('吸い込む所', `${idAt(env, from)}${holds(env, from, hasStorage) ? '' : '（入れ物ではない。落ちた物だけを拾う）'}`),
    value('送る所', ports.to.map((p, i) => `${idAt(env, p)}${sends[i] ? '' : '（送れない）'}`).join('、')),
    ...(sends.length === 2 ? [value('中身', '保存されない（設計図を置くと空になる）', 'builtin')] : []),
    value('速さ', off ? '赤石の信号で止まっている' : `${perMinute(SEND_TICKS)}まで`, 'builtin'),
  ]
}

/** 意識のあるホッパー（YT-AWARE・YT-AWARE-TICK） */
function awareHopper(env: Env, b: YtBlock): CalcSummaryItem[] {
  const id = nbtString(b.data, 'Recipe')
  const items = readYtItems(b.data)
  const values = [value('覚えたレシピ', id ?? 'なし'), value('中身', contents(items))]
  if (!id) {
    env.warn(b, '意識のあるホッパーが、レシピを覚えていません。そばの作業台で、作りたい物を 1 回作って見せてください。')
    return values
  }
  const facing = b.state.properties.facing ?? ''
  const to = isDirection(facing) ? addVec3(b.pos, directionVector(facing)) : b.pos
  if (!holds(env, to)) env.warn(b, `意識のあるホッパーの送る先（${idAt(env, to)}）が入れ物ではありません。できた物が出ないので、1 回で止まります。`)
  if (items.some((i) => i.slot >= 9 && i.slot < 18)) env.warn(b, '意識のあるホッパーに、空き瓶などの残り物がたまっています。横から取り出すまで、次を作れません。')
  const head = addVec3(b.pos, [0, 1, 0])
  if (env.bp.get(head) && !AIR.test(idAt(env, head)) && !hasInventory(env.bp, head)) env.log.add(`意識のあるホッパーの上の ${idAt(env, head)} は、頭をふさがないとみなした。中の詰まったブロックなら止まる`, b.pos)
  const recipe = env.book?.recipes.find((r) => r.id === id)
  const result = recipe?.results[0]
  if (!result) {
    env.log.add(`意識のあるホッパーが覚えたレシピ ${id} の中身が分からないので、速さは計算していない`, b.pos)
    return values
  }
  const ticks = AWARE_TICKS + (result.count - 1) * SEND_TICKS
  return [...values, value('作る物', `${result.item} ${result.count} 個`, 'modpack'), value('速さ', `${perMinute(ticks, result.count)}まで`, 'builtin')]
}

/** 仕分け屋（YT-SORTER・YT-SORTER-FRAME・YT-SORTER-TICK） */
function sorter(env: Env, b: YtBlock): CalcSummaryItem[] {
  const facing = horizontal(b.state)
  if (!facing) return []
  const clockwise = clockwiseOf(facing)
  const main = b.state.properties.main_hand === 'left' ? oppositeDirection(clockwise) : clockwise
  const sides = { 前: facing, 利き手の側: main, 反対の手の側: oppositeDirection(main) }
  const at = Object.entries(sides).map(([name, d]) => ({ name, pos: addVec3(b.pos, directionVector(d)) }))
  const missing = at.filter((s) => !holds(env, s.pos)).map((s) => s.name)
  const frame = sorterFrame(env.bp, b.pos, facing)
  if (missing.length > 0) env.warn(b, `仕分け屋は動きません。${missing.join('と')}に入れ物がないためです。前と左右の 3 つに入れ物を置いてください。`)
  if (frame === null) env.warn(b, '仕分け屋は動きません。前の入れ物の上に、物を入れた額縁がないためです。')
  const runs = missing.length === 0 && frame !== null
  return [
    ...at.map((s) => value(s.name, `${idAt(env, s.pos)}（${s.pos.join(', ')}）`)),
    value('額縁の物', frame ?? 'なし'),
    value('速さ', runs ? `${perMinute(SORTER_TICKS, SORTER_HAND)}まで（1 回 ${SORTER_HAND} 個まで）` : '止まっている', 'builtin'),
  ]
}

/** 入れ物（YT-SSD・YT-DSU・YT-TABLE） */
function storage(size: number, key: string) {
  return (env: Env, b: YtBlock): CalcSummaryItem[] => {
    const slots = b.id === 'yttr:ssd' ? Math.min(SSD_LIMITS.length, Math.max(1, nbtNumber(b.data, 'Slots') ?? SSD_LIMITS.length)) : size
    const items = readYtItems(b.data, key).filter((i) => i.slot < slots)
    const above = idAt(env, addVec3(b.pos, [0, 1, 0]))
    if (b.id === 'yttr:ssd' && CREATE_CHUTE.test(above)) env.warn(b, `${above} から SSD に物を入れると、ゲームでは枠ごとの上限を超えて入ります。`)
    const limit = b.id === 'yttr:ssd' ? [value('枠ごとの上限', SSD_LIMITS.slice(0, slots).join('・'), 'builtin')] : []
    return [value('枠', `${slots} 枠（空き ${slots - items.length} 枠）`, 'builtin'), ...limit, value('中身', contents(items))]
  }
}

const KINDS: Readonly<Record<string, (env: Env, b: YtBlock) => CalcSummaryItem[]>> = {
  centrifuge,
  can_filler: canFiller,
  void_filter: voidFilter,
  chute,
  levitation_chamber: levitation,
  flopper: hopper,
  dopper: hopper,
  aware_hopper: awareHopper,
  skeletal_sorter: sorter,
  ssd: storage(SSD_LIMITS.length, 'Inventory'),
  dsu: storage(DSU_SLOTS, 'Contents'),
  project_table: storage(TABLE_SLOTS, 'Inventory'),
  dyed_project_table: storage(TABLE_SLOTS, 'Inventory'),
}
const NAMES: ReadonlySet<string> = new Set(Object.keys(KINDS))

/** dsu は、中身を持つ角の 1 つだけを数える */
const counted = (bp: Blueprint): YtBlock[] => findYtBlocks(bp, NAMES).filter((b) => b.state.id.path !== 'dsu' || dsuOrigin(b.pos, b.state).join() === b.pos.join())

export function yttrPlugin(): CalcPlugin {
  return { id: YT_PLUGIN_ID, label: 'Yttr', portKinds: [], supports: (bp) => bp.namespaces.has('yttr') && counted(bp).length > 0, run: runYttr }
}

export async function runYttr(bp: Blueprint, ctx: CalcContext): Promise<CalcResult> {
  const issues: CalcIssue[] = []
  const probes: CalcProbe[] = []
  const env: Env = {
    bp,
    book: (await ctx.pack?.recipeBook?.()) ?? null,
    log: new AssumptionLog(),
    offModes: readOffModes((await ctx.pack?.config(YT_CONFIG)) ?? null),
    lithium: ctx.pack?.modIds?.().includes('lithium') ?? false,
    warn: (b, message) => void issues.push({ pos: b.pos, severity: 'warning', message }),
  }
  const found = counted(bp)
  for (const b of found) probes.push({ pos: b.pos, values: KINDS[b.state.id.path]!(env, b) })
  return { summary: [value('Yttr の機械と入れ物', `${found.length} 個`)], issues, probes, assumptions: env.log.list() }
}
