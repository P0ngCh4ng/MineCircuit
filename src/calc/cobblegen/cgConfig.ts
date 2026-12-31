// 溶岩が固まってできるブロックと割合（docs/cobblegen.md。#458）。
// CobbleGen があればその設定、なければ Minecraft の決まりで答える。

import type { CalcModpack } from '../calcPlugin'
import { parseJson5, type Json5Value } from '../json5Subset'

export const CONFIG_PATH = 'config/cobblegen.json5'
export const META_PATH = 'config/cobblegen-meta.json5'

/** 固まり方（CG-MEET）。cobble は溶岩の横か上に水、stone は溶岩が上から水に入る、block は溶岩の横か上に決まったブロック */
export type HardenKind = 'cobble' | 'stone' | 'block'

/** できるブロックの候補 1 つ（CG-WEIGHT） */
interface Weighted {
  readonly id: string
  readonly weight: number
  readonly dimensions: readonly string[] | null
  readonly excluded: readonly string[] | null
  readonly minY: number | null
  readonly maxY: number | null
}
/** 下のブロックの ID か `*` → 候補（CG-BELOW） */
type ByBelow = ReadonlyMap<string, readonly Weighted[]>

interface Generator {
  readonly kind: HardenKind
  /** kind が block のとき、隣にあるブロック */
  readonly beside: string | null
  readonly results: ByBelow
}

export interface HardenRules {
  /** 試す順。CobbleGen がなければ空 */
  readonly generators: readonly Generator[]
  /** CobbleGen があるか */
  readonly modded: boolean
  readonly fromPack: boolean
  readonly notes: readonly string[]
}

const weighted = (id: string, weight: number, more: Partial<Weighted> = {}): Weighted => ({ id: `minecraft:${id}`, weight, dimensions: null, excluded: null, minY: null, maxY: null, ...more })

/** 設定ファイルがないときの初期値（CG-CONFIG） */
const DEFAULTS: Readonly<Record<'cobbleGen' | 'stoneGen' | 'basaltGen', ByBelow>> = {
  cobbleGen: new Map([
    ['minecraft:bedrock', [weighted('emerald_ore', 2), weighted('diamond_ore', 5), weighted('lapis_ore', 8), weighted('gold_ore', 10), weighted('iron_ore', 15), weighted('coal_ore', 20), weighted('cobblestone', 80)]],
    ['*', [weighted('cobblestone', 100, { minY: 0 }), weighted('cobbled_deepslate', 100, { maxY: 0 })]],
  ]),
  stoneGen: new Map([
    ['minecraft:bedrock', [weighted('stone', 40), weighted('diorite', 20), weighted('andesite', 20), weighted('granite', 20)]],
    ['*', [weighted('stone', 100)]],
  ]),
  basaltGen: new Map([
    ['minecraft:bedrock', [weighted('end_stone', 100, { dimensions: ['minecraft:the_end'] }), weighted('blackstone', 100, { excluded: ['minecraft:overworld'] })]],
    ['minecraft:soul_soil', [weighted('basalt', 100)]],
  ]),
}

const field = (v: Json5Value | undefined, key: string): Json5Value | undefined => (typeof v === 'object' && v !== null && !Array.isArray(v) ? (v as Readonly<Record<string, Json5Value>>)[key] : undefined)
const entries = (v: Json5Value | undefined): [string, Json5Value][] => (typeof v === 'object' && v !== null && !Array.isArray(v) ? Object.entries(v as Readonly<Record<string, Json5Value>>) : [])
const words = (v: Json5Value | undefined): readonly string[] | null => (Array.isArray(v) ? v.map(String) : null)
const whole = (v: Json5Value | undefined): number | null => (typeof v === 'number' ? Math.trunc(v) : null)

function readList(v: Json5Value | undefined): Weighted[] {
  if (!Array.isArray(v)) return []
  return v.flatMap((e: Json5Value) => {
    const id = field(e, 'id')
    const weight = field(e, 'weight')
    if (typeof id !== 'string') return []
    return [{ id, weight: typeof weight === 'number' ? weight : 0, dimensions: words(field(e, 'dimensions')), excluded: words(field(e, 'excludedDimensions')), minY: whole(field(e, 'minY')), maxY: whole(field(e, 'maxY')) }]
  })
}

const readMap = (v: Json5Value | undefined, first: readonly (readonly [string, readonly Weighted[]])[] = []): Map<string, readonly Weighted[]> =>
  new Map([...entries(v).filter(([, list]) => Array.isArray(list)).map(([below, list]) => [below, readList(list)] as const), ...first])

export async function loadHardenRules(pack: CalcModpack | null): Promise<HardenRules> {
  const [text, meta] = await Promise.all([pack?.config(CONFIG_PATH), pack?.config(META_PATH)])
  const modded = text != null || (pack?.modIds?.().includes('cobblegen') ?? pack?.hasNamespace('cobblegen') ?? false)
  if (!modded) return { generators: [], modded, fromPack: false, notes: [] }
  const config = text == null ? null : parseJson5(text)
  const notes = [
    ...(text == null ? ['CobbleGen の設定ファイルがないので、できるブロックは Mod の初期値で計算した'] : config === null ? ['CobbleGen の設定ファイルを読めないので、できるブロックは Mod の初期値で計算した'] : []),
    ...(field(parseJson5(meta ?? ''), 'enableExperimentalFeatures') === true ? ['CobbleGen の設定で、溶岩の水源からできるブロックを変えられる（enableExperimentalFeatures）。計算では黒曜石とした'] : []),
  ]
  const custom = field(config ?? undefined, 'customGen')
  // 書き方のとおりに、下のブロックを選ばない一覧を後から足す。基本の basaltGen は、Mod がファイルから読まない（CG-CONFIG）
  const base = config
    ? {
        cobbleGen: readMap(field(custom, 'cobbleGen'), [['*', readList(field(config, 'cobbleGen'))]]),
        stoneGen: readMap(field(custom, 'stoneGen'), [['*', readList(field(config, 'stoneGen'))]]),
        basaltGen: readMap(field(custom, 'basaltGen'), [['minecraft:soul_soil', []]]),
      }
    : DEFAULTS
  const advanced: Generator[] = []
  for (const [fluid, pairs] of entries(field(config ?? undefined, 'advanced'))) {
    for (const [other, gen] of entries(pairs)) {
      const beside = other.startsWith('b:') ? other.slice(2) : null
      if (fluid !== 'minecraft:lava' || (beside === null && other !== 'minecraft:water')) {
        notes.push(`CobbleGen の設定の ${fluid} と ${other} の組み合わせは計算しない`)
        continue
      }
      const [top, side] = [readMap(field(gen, 'resultsFromTop')), readMap(field(gen, 'results'))]
      if (top.size > 0 && beside === null) advanced.push({ kind: 'stone', beside: null, results: top })
      if (side.size > 0) advanced.push({ kind: beside === null ? 'cobble' : 'block', beside, results: side })
    }
  }
  return {
    generators: [...advanced, { kind: 'stone', beside: null, results: base.stoneGen }, { kind: 'cobble', beside: null, results: base.cobbleGen }, { kind: 'block', beside: 'minecraft:blue_ice', results: base.basaltGen }],
    modded,
    fromPack: config !== null,
    notes,
  }
}

/** 溶岩が触れると固まるブロック（水のほか） */
export const solidTriggers = (rules: HardenRules): readonly string[] => ['minecraft:blue_ice', ...rules.generators.flatMap((g) => g.beside ?? [])]

/** できるブロック 1 つ */
export interface Outcome {
  readonly id: string
  /** 0〜1 */
  readonly chance: number
}

/** 溶岩のまわり。beside は溶岩の上と横のブロックの ID、water は上か横に水があるか */
export interface Surroundings {
  /** 触れたときの溶岩。top は、溶岩が上から水に入った */
  readonly kind: 'source' | 'flowing' | 'top'
  readonly water: boolean
  /** 上・北・南・西・東の順に見て、水より先に青氷があるか */
  readonly iceFirst: boolean
  readonly beside: ReadonlySet<string>
  readonly below: string
}

const allowed = (w: Weighted, y: number, dimension: string): boolean =>
  (w.dimensions?.includes(dimension) ?? true) && !w.excluded?.includes(dimension) && (w.maxY === null || w.maxY > y) && (w.minY === null || w.minY < y)

/** 1 つの決まりでできるブロック。候補がなければ null（次の決まりを試す） */
function pick(results: ByBelow, below: string, y: number, dimension: string): Outcome[] | null {
  const list = (results.get(below) ?? results.get('*') ?? []).filter((w) => allowed(w, y, dimension))
  if (list.length === 0) return null
  const total = list.reduce((sum, w) => sum + w.weight, 0)
  const chance = new Map<string, number>()
  // 重みの合計が 0 なら、いつも先頭
  list.forEach((w, i) => void chance.set(w.id, (chance.get(w.id) ?? 0) + (total > 0 ? w.weight / total : i === 0 ? 1 : 0)))
  return [...chance].filter(([, c]) => c > 0).map(([id, c]) => ({ id, chance: c })).sort((a, b) => b.chance - a.chance)
}

const only = (id: string): Outcome[] => [{ id: `minecraft:${id}`, chance: 1 }]

/** Minecraft の決まり（CG-VANILLA）。固まらなければ null */
function vanilla(s: Surroundings): Outcome[] | null {
  if (s.kind === 'top') return only('stone')
  if (s.below === 'minecraft:soul_soil' && s.iceFirst) return only('basalt')
  return s.water ? only(s.kind === 'source' ? 'obsidian' : 'cobblestone') : null
}

/** 溶岩が固まってできるブロック。固まらなければ null */
export function outcomes(rules: HardenRules, s: Surroundings, y: number, dimension: string): Outcome[] | null {
  for (const g of rules.generators) {
    const meets = g.kind === 'stone' ? s.kind === 'top' : s.kind !== 'top' && (g.beside === null ? s.water : s.beside.has(g.beside))
    if (!meets) continue
    // 水源の溶岩は、水なら設定によらず黒曜石（CG-SOURCE）
    if (g.kind === 'cobble' && s.kind === 'source') return only('obsidian')
    const result = pick(g.results, s.below, y, dimension)
    if (result) return result
  }
  return vanilla(s)
}

const OVERWORLD = 'minecraft:overworld'
export const NETHER = 'minecraft:the_nether'

/** 答えを出すディメンション。設定に名前が出なければオーバーワールドだけ、出れば Minecraft の 3 つと、出てきた全部 */
export function dimensionsOf(rules: HardenRules): string[] {
  const named = all(rules).flatMap((w) => [...(w.dimensions ?? []), ...(w.excluded ?? [])])
  return named.length === 0 ? [OVERWORLD] : [...new Set([OVERWORLD, NETHER, 'minecraft:the_end', ...named])]
}

/** 高さの区切り。返すのは、答えが同じになる範囲 */
export function heightsOf(rules: HardenRules): { readonly from: number; readonly to: number }[] {
  const edges = [...new Set(all(rules).flatMap((w) => [...(w.minY === null ? [] : [w.minY + 1]), ...(w.maxY === null ? [] : [w.maxY])]))].sort((a, b) => a - b)
  const starts = [-Infinity, ...edges]
  return starts.map((from, i) => ({ from, to: (starts[i + 1] ?? Infinity) - 1 }))
}

const all = (rules: HardenRules): Weighted[] => rules.generators.flatMap((g) => [...g.results.values()].flat())

/** 溶岩が固まってできることがあるブロックの全部 */
export const possibleBlocks = (rules: HardenRules): ReadonlySet<string> => new Set(['minecraft:cobblestone', 'minecraft:stone', 'minecraft:basalt', ...all(rules).map((w) => w.id)])
